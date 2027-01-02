const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { Improver } = require('./improve.cjs');
const { gameOf } = require('./game-setups.cjs');
const { ShotLearner } = require('./shot-learning.cjs');
const { Restarts } = require('./restarts.cjs');
const { ForegroundBudget } = require('./perception.cjs');
const { whatItSays } = require('./round-words.cjs');
const { SYSTEM, questionFor, adviceIn } = require('./game-coach.cjs');
const { GameReader, linesOf, numbersFrom, valuesAt, gainsOf, pointsAmong, clearNumber } = require('./game-words.cjs');

// Gets better at a game by playing it. Every stretch of play is scored, by the points on the screen where there are any, and otherwise by
// hits, aim, or how long a round lasts. Small changes to how it plays are tried in turns with the best way so far, and stay if they do better.
// The aim is learned from single shots, which is much quicker. The AI is asked for one idea after some rounds, if the user wants that.
const DIALS = {
  ahead: { least: -60, most: 120, step: 20, start: 0 }, near: { least: 0.4, most: 1.5, step: 0.2, start: 1 }, pause: { least: 0, most: 400, step: 40, start: 0 },
  room: { least: 0.05, most: 2, step: 0.2, start: 0.4 }, calm: { least: 0.05, most: 3, step: 0.3, start: 0.5 }, early: { least: -150, most: 250, step: 30, start: 0 },
  strafe: { least: 0, most: 1, step: 0.4, start: 0 }, close: { least: 0, most: 0.7, step: 0.15, start: 0 }, big: { least: -1, most: 1, step: 0.4, start: 0 }, retreat: { least: 0, most: 0.9, step: 0.3, start: 0 }, reload: { least: 200, most: 4000, step: 600, start: 1200 },
  field: { least: 0.1, most: 1, step: 0.3, start: 0.35 }, smooth: { least: 0, most: 120, step: 20, start: 20 }, patience: { least: 300, most: 8000, step: 600, start: 600 },
};
const RATE = 30, STRETCH = 10, LONGEST = 40, LOOKS = 40, MOST = 80, ROUNDS_KEPT = 12, TURN = 90, HISTORY = 120, LARGEST = 20_000;
// When the coach is asked: after so many rounds, or so many seconds of play in a game without rounds.
const OTHER_SIZE = 3;
const COACH_ROUNDS = 10, COACH_TIME = 600, REHEARSE = 60;
// The small learned player sees a picture of 32 cells. It can hardly aim better than the play by the goal, so with a mouse it is only tried where
// that play aims badly. POOR: the share of shots or time on the target below that. MEASURED: whole rounds that are needed to say so, and to compare.
// WATCHED: seconds of recording at most. AGAIN: rounds after which it may be tried once more. SLOWER: how much of its looks the play must keep.
const POOR = 0.35, MEASURED = 3, WATCHED = 240, AGAIN = 100, SLOWER = 0.85, FAILURES = 3, HAND_TURNS = 6, HAND_TURN = 45;

// Tactics are only tried with what the game has: keys to walk, a bar that shows the health, a key to reload.
const dialsFor = ({ how, fire, keys = {}, avoid = [], me, health, targetsFrom }) => {
  const across = !!(keys.left && keys.right), along = !!(keys.up && keys.down);
  const names = how !== 'keys' ? ['ahead', ...(across || along && how === 'cursor' ? ['strafe'] : []), ...(fire === 'none' ? [] : ['near', 'big']), ...(fire === 'tap' ? ['pause'] : []), ...(along && (how === 'camera' || me) ? ['close', ...(health ? ['retreat'] : [])] : []), ...(keys.reload ? ['reload'] : []), 'field', 'smooth', ...(how === 'camera' && targetsFrom !== 'ahead' ? ['patience'] : [])] : [...(keys.quick && avoid.length ? ['early'] : []), ...(Object.keys(keys).some((key) => key !== 'quick') ? [...(avoid.length ? ['room'] : []), 'calm'] : [])];
  return Object.fromEntries(names.map((name) => [name, DIALS[name]]));
};

// A game can have several mechanics. Only transfer a tested tuning suggestion between matching capabilities, never its controls, objects or view.
const mechanicsOf = (goal) => JSON.stringify([goal.how, goal.fire ?? null, !!goal.runs, !!goal.actions, !!goal.me, !!goal.health, !!goal.avoid?.length, goal.targetsFrom ?? null, Object.keys(goal.keys ?? {}).sort(), Object.keys(dialsFor(goal)).sort()]);

// What a saved way to play knows in its settings. An old one does not say more about what it was for.
const fitsOld = (saved, goal) => { const dials = dialsFor(goal); return Object.keys(saved.improver?.best ?? {}).every((name) => name in dials || !DIALS[name]); };
// Which way of playing a game it is. Only what makes its scores incomparable counts. Which keys, bars, and abilities the AI names differs from
// call to call, and if each of them began anew, nothing would ever be played often enough to learn from it.
const modeOf = (goal) => modeIn(mechanicsOf(goal));
const modeIn = (mechanics) => { try { const [how, fire, runs, actions, , , , from] = JSON.parse(mechanics); return JSON.stringify([how, how === 'keys' ? null : fire, runs, actions, from]); } catch { return null; } };

const gameIn = (key) => key.split('|').slice(0, -2).join('|');

const round = (value, places = 1) => Math.round(value * 10 ** places) / 10 ** places;
const mean = (list) => list.reduce((sum, value) => sum + value, 0) / (list.length || 1);

// One play, from the first round to the last.
class Learner {
  constructor(owner, { saved, goal, window }) {
    if (saved.number && !clearNumber(saved.number)) saved.number = null;
    Object.assign(this, { owner, saved, goal, window, native: owner.native, shots: new ShotLearner(goal, saved.shots), veto: new Set(), restarts: new Restarts(saved.restarts), hands: goal.how !== 'keys', live: false, current: true, number: saved.number ?? null, readings: [], looked: 0, unread: 0, from: null, last: null, mine: (Array.isArray(saved.mine) ? saved.mine : []).filter((one) => Number.isFinite(one?.seconds)).slice(-ROUNDS_KEPT), failures: 0, slow: 0, recorded: false, began: performance.now(), asked: 0, played: 0, tried: [] });
    this.improver = new Improver(dialsFor(goal), saved.improver, { hint: owner.relatedTo(saved, goal) ?? owner.hintFor(saved, goal), skip: (name, value) => this.shots.settles(name) && !this.improver.refused[name] || value !== undefined && this.veto.has(name + (value > this.improver.best[name] ? '+' : '-')) });
    // Two ways to play that are worth something together: by the goal, and by what was learned from the rounds.
    this.game = saved.game ? owner.games?.items.get(saved.game) ?? null : null;
  }

  style() { return this.styled(this.improver.next()); }
  styled(way) { return this.hands ? { ...way, vary: this.shots.vary } : way; }
  // What earlier rounds found out about this game, each under its name: the view, looks, jumps, and whatever else native says in learned.
  // It goes to native under the same names, is only a beginning there, and is checked at once.
  known() {
    const kept = this.saved.kept ?? {}, view = this.goal.how === 'camera' ? kept.view ?? this.owner.viewOf(this.saved) : null;
    return { ...kept, ...(view && { view }) };
  }

  // What this round found out. What it says nothing about stays as it was. wrong: the names of what did not fit any more.
  saw({ counts: _, colors: __, wrong, ...found } = {}) {
    if (this.forgotten) return;
    const kept = { ...this.saved.kept };
    for (const name of wrong ?? []) delete kept[name];
    // The view was noted for another way to play this game too.
    if (wrong?.includes('view')) this.owner.dropViews(this.saved);
    for (const [name, value] of Object.entries(found)) if (value !== null && value !== undefined && JSON.stringify(value).length < LARGEST) kept[name] = value;
    if (Object.keys(kept).length) this.saved.kept = kept; else delete this.saved.kept;
  }

  // In moments of a thirtieth of a second. clock: how much faster everything goes in a test.
  tick() { return Math.round((performance.now() - this.began) * this.owner.clock * RATE / 1000); }
  wait(time) { return delay(time / this.owner.clock); }

  // A round begins. It is followed until done, beside the play.
  begin() {
    Object.assign(this, { live: true, over: false, behind: false, from: null, last: null, rests: null, stretched: false, mixed: false, started: this.tick() });
    this.roundFrom = this.started;
    this.reach?.begins(this.started / RATE);
    this.recorded = this.costs = this.mayRecord();
    // What was recorded in between belongs together. A part of it says nothing later.
    if (this.recorded) this.parts ??= []; else Object.assign(this, { parts: null, ends: null, taughtAt: undefined });
    this.reading = this.read().catch(() => {});
    if (this.recorded) this.recording = this.record().catch(() => {});
    this.watching = this.watch().catch(() => {});
  }

  // Words are only needed as long as the learned player does not know yet when a round is over.
  get needsWords() { return this.recorded && !!this.parts && !this.game?.model && (this.over || !this.full); }
  get full() { return this.parts?.length >= (this.hands ? WATCHED : 600) * RATE; }

  // Whether the learned player has a chance here. It costs the game time, so with a mouse that has to be shown first: there are points to compare
  // whole rounds with, and the play by the goal misses most of the time. Nothing asks what kind of game it is.
  mayRecord() {
    if (!this.owner.games || this.game?.model || this.failures >= FAILURES) return false;
    return !this.hands || !this.unfit && !this.pointsAndClicks && !!this.number && this.struggles();
  }

  // Trying things out with a cursor that clicks could press any button in the window, also one that buys something.
  get pointsAndClicks() { return this.goal.how === 'cursor' && this.goal.fire !== 'none' && /^(?:[LRM]Button)?$/.test(this.goal.fireWith ?? ''); }

  get unfit() { const { unfit, rounds = 0 } = this.saved; return !!unfit && rounds - unfit.at < AGAIN; }
  unfitFor(why) { Object.assign(this.saved, { unfit: { why, at: this.saved.rounds ?? 0 }, player: 'goal', turns: 0 }); this.owner.save(); }

  struggles() {
    const aims = this.mine.map(({ aim }) => aim).filter(Number.isFinite);
    return aims.length >= MEASURED && mean(aims) < POOR;
  }

  async read() {
    let reader = null;
    while (this.live && (this.number || this.needsWords || this.looked < LOOKS)) {
      const began = performance.now(), at = this.tick(), part = this.parts?.length ?? 0;
      try {
        if (this.number && !this.needsWords) {
          reader ??= new GameReader(this.native, { number: this.number });
          const values = valuesAt(await reader.lines(this.window.handle, reader.numberArea), this.number);
          if (values.length) this.readings.push({ at, values });
          await this.tellGain();
          await this.checkReach(at);
        } else {
          this.looked++;
          const lines = linesOf(await this.native.request('view', { window: this.window.handle, read: this.over ? 'all' : 'some', keep: null, send: null, places: true })), values = this.number ? valuesAt(lines, this.number) : [];
          this.readings.push({ at, part, lines, ...(values.length && { values }) });
          if (!this.number && this.looked >= 8 && this.looked % 4 === 0) {
            const found = pointsAmong(numbersFrom(this.readings.filter(({ lines: read }) => read)));
            if (found) { const { falls: _, ...number } = found; this.number = this.saved.number = number; for (const one of this.readings) if (one.lines) { const known = valuesAt(one.lines, number); if (known.length) one.values = known; } }
          }
        }
        if (this.readings.length > 2000) this.readings.splice(0, 500);
      } catch { /* One failed look is only a gap. */ }
      // At least two thirds of the time belong to the game.
      // Aiming with the mouse needs the time more than a figure that walks. Words that end a round have to be seen twice within a second and a half.
      await this.wait(this.hands && this.needsWords && !this.over ? Math.max(1100, (performance.now() - began) * 4) : Math.max(this.number && !this.needsWords ? 400 : 700, (performance.now() - began) * 2));
    }
  }

  // Points that came since the last look, for what learns from them which action helps.
  async tellGain() {
    if (!this.goal.actions || !this.live) return;
    const [before, now] = this.readings.filter(({ at, values }) => values && at >= this.started).slice(-2);
    if (!now || now.at === this.gainAt) return;
    this.gainAt = now.at;
    const { total } = gainsOf([{ at: 0, values: before.values }, { at: now.at - before.at, values: now.values }], now.at - before.at + 1, { ...this.number, better: 'more' });
    if (total) await this.native.request('playGain', { gain: Math.max(-5, Math.min(5, total / (this.number.usual || 1))), late: Math.min(1500, (now.at - before.at) * 1000 / RATE) }).catch(() => {});
  }

  // Ends a round that cannot reach any more what the user wants, so that no time is lost with it.
  async checkReach(at) {
    const { reach, native, window } = this;
    if (!reach || !this.live || this.whole) return;
    const lines = reach.place ? await (this.clockReader ??= new GameReader(native, { number: { box: reach.place } })).lines(window.handle, this.clockReader.numberArea)
      : linesOf(await native.request('view', { window: window.handle, read: 'some', keep: null, send: null, places: true }));
    reach.look(at / RATE, lines);
    const read = this.readings.filter(({ at: when, values }) => values && when >= this.started).map(({ at: when, values }) => ({ at: when / RATE, values }));
    if (!reach.hopeless(at / RATE, read) || !this.live) return;
    this.behind = true;
    await native.request('quit', { why: 'this round could not reach ' + reach.beat + ' any more' }).catch(() => {});
  }

  points(from, to) {
    if (!this.number) return null;
    const read = this.readings.filter(({ at, values }) => values && at >= from - RATE && at <= to + RATE).map(({ at, values }) => ({ at: Math.max(0, at - from), values }));
    const { total, read: count } = gainsOf(read, Math.max(1, to - from + RATE), { ...this.number, better: 'more' });
    return count < 2 ? undefined : total;
  }

  // What a stretch between two looks was worth. Null when it says nothing.
  worth(from, to) {
    const seconds = (to.tick - from.tick) / RATE, points = this.points(from.tick, to.tick);
    if (points === undefined) {
      // The number is gone, for example because the window has another size.
      if (++this.unread >= 6) { this.number = this.saved.number = null; this.looked = 0; this.readings = []; this.unread = 0; }
      return null;
    }
    this.unread = 0;
    // What abilities brought says more about a fight than how long it took.
    const brought = (state) => (state.abilities ?? []).reduce((sum, one) => sum + (one.gained ?? 0), 0);
    if (this.goal.how === 'keys' && points === null && brought(to) > 0 && to.abilities && from.abilities) return { score: Math.max(0, brought(to) - brought(from)) * 60 * (1 - 0.5 * Math.min(1, (to.hurt ?? 0) - (from.hurt ?? 0))) / seconds, unit: 'gains' };
    if (this.goal.how === 'keys') return points === null ? { score: Math.min(LONGEST, seconds), unit: 'seconds' } : { score: points, unit: 'round points' };
    const of = (name) => (to[name] ?? 0) - (from[name] ?? 0), { fire } = this.goal;
    // Health that was lost counts against it. Otherwise nothing would speak for getting out of the way.
    const left = 1 - 0.5 * Math.min(1, of('hurt'));
    if (points !== null) return { score: points * 60 * left / seconds, unit: 'points' };
    if (fire === 'tap') return of('shots') ? { score: Math.max(0, of('hits') - 0.3 * of('misses')) * 60 * left / seconds, unit: 'hits' } : null;
    return of('aiming') > seconds * 250 ? { score: of('onTarget') * 100 * left / of('aiming'), unit: 'aim' } : null;
  }

  async watch() {
    for (; this.live; await this.wait(400)) {
      const state = await this.native.request('playing').catch(() => null);
      if (!state || !this.live) continue;
      const now = { tick: this.tick(), ...state, ...state.learned?.counts }, { last } = this;
      // A round in which the user played too says nothing about either way to play.
      if (last && now.theirs !== last.theirs) this.mixed = true;
      if (this.goal.how === 'keys' && (now.lostRounds ?? 0) > (last?.lostRounds ?? 0)) this.wholeRound(now.tick, true);
      if (this.hands && this.recorded) this.keepsPace(now);
      if (state.resting && this.hands) await this.shortRound();
      this.last = now;
      // Whatever was not played by it says nothing: a replay, the user at the mouse, or a view that is being looked for.
      // A round may be over when the hands rest. Then it counts up to there.
      if (state.resting && this.goal.how === 'keys' && this.from) { this.rests = now.tick - Math.round((now.rested ?? 0) * RATE / 1000); continue; }
      if (this.hands && now.tick - (this.shotAt ?? 0) > 3 * RATE) { this.shotAt = now.tick; await this.learnShots(); }
      if (this.rests || state.resting || state.lookingAround || this.from && now.theirs !== this.from.theirs) { this.from = this.rests = null; continue; }
      this.from ??= now;
      const seconds = (now.tick - this.from.tick) / RATE;
      if (this.goal.how === 'keys') {
        if ((now.lostRounds ?? 0) > (this.from.lostRounds ?? 0)) await this.scored(this.from, now, true);
        else if (seconds >= LONGEST) await this.scored(this.from, now, false);
      } else if (seconds >= STRETCH || seconds >= STRETCH * 0.4 && !this.number && this.improver.trying && now.shots - this.from.shots >= 4 && this.improver.hopeless(this.worth(this.from, now)?.score ?? NaN)) {
        await this.scored(this.from, now, false);
        await this.rehearse(now);
      }
    }
  }

  // What the last shots and the last pictures say about the aim.
  async learnShots() {
    const seen = await this.native.request('playShots').catch(() => null), change = seen && this.shots.tell(seen, this.improver.best);
    if (!change || !this.improver.set(change)) return;
    this.saved.fromShots = (this.saved.fromShots ?? 0) + 1;
    this.from = null;
    this.owner.save();
    await this.change();
  }

  change() { return this.native.request('playStyle', { style: this.style() }).catch(() => {}); }

  // Tries changes of the aim on what moved a moment ago. What does well there is tried next in the game, and what does badly is not tried at all.
  async rehearse(now) {
    if (now.tick - (this.rehearsedAt ?? 0) < REHEARSE * RATE || this.rehearsing) return;
    this.rehearsedAt = now.tick;
    const { best, dials } = this.improver, names = ['near', 'big', 'pause'].filter((name) => dials[name]), ways = [];
    for (const name of names) for (const [sign, by] of [['+', 1], ['-', -1], ['+', 2], ['-', -2]]) {
      const value = this.improver.within(name, best[name] + by * dials[name].step);
      if (value !== best[name]) ways.push({ name, sign, by, way: { ...best, [name]: value } });
    }
    if (!ways.length) return;
    this.rehearsing = this.native.request('rehearse', { styles: [best, ...ways.map(({ way }) => way)], lead: this.goal.fire === 'tap' ? best.ahead : 0 }).then((scores) => {
      if (!scores || !(scores[0] > 0) || best !== this.improver.best) return;
      this.veto.clear();
      let top = null;
      ways.forEach(({ name, sign, by, way }, i) => {
        const score = scores[i + 1];
        if (Math.abs(by) === 1 && score < scores[0] * 0.8) this.veto.add(name + sign);
        if (score > scores[0] * 1.08 && score > (top?.score ?? 0)) top = { score, way: { [name]: way[name] } };
      });
      if (top && !this.improver.asked.length) this.improver.suggest(top.way, 'recording');
    }, () => {}).finally(() => { this.rehearsing = null; });
  }

  // Rounds can be shorter than a stretch. Then what there was of them counts, or nothing would ever be compared.
  async shortRound() {
    const { from, last } = this;
    if (!from || !last || this.stretched || last.theirs !== from.theirs || (last.tick - from.tick) / RATE < STRETCH / 2) return;
    await this.scored(from, last, false);
  }

  // A round by the goal from its beginning to its end, which is what the learned player is compared with. ended: the game ended it. One that was
  // stopped only counts when it was already better than usual, because leaving it out would make long rounds look rare.
  wholeRound(at, ended) {
    const from = this.roundFrom, seconds = (at - from) / RATE, { mixed, last } = this;
    Object.assign(this, { roundFrom: at, mixed: false });
    if (mixed || this.behind || seconds < 1) return;
    const points = this.points(from, at) ?? null, usual = this.usual(), shots = last?.shots ?? 0;
    if (!ended && !(usual !== null && (this.inPoints ? points : seconds) > usual)) return;
    const aim = this.hands ? shots >= 8 ? (last.hits ?? 0) / shots : last?.aiming > 2000 ? last.onTarget / last.aiming : null : null;
    this.mine = this.saved.mine = [...this.mine, { seconds: round(seconds), points, ...(this.hands && { aim: aim === null ? null : round(aim, 2), looks: last?.looksPerSecond ?? null, recorded: this.costs }) }].slice(-ROUNDS_KEPT);
  }

  // The recording takes the picture of the screen again and again. When the aim gets fewer looks for that, it ends for this round, and the second time for good.
  keepsPace({ looksPerSecond: looks, seconds }) {
    if (!this.pace) { const before = this.mine.filter((one) => !one.recorded && one.looks > 0).map((one) => one.looks); this.pace = before.length ? mean(before) : null; }
    if (!(looks >= 0) || seconds < 6 || !this.pace) return;
    this.lagging = looks < this.pace * SLOWER ? (this.lagging ?? 0) + 1 : 0;
    if (this.lagging >= 5) this.tooSlow();
  }

  tooSlow() {
    if (!this.recorded) return;
    Object.assign(this, { recorded: false, lagging: 0 });
    if (++this.slow >= 2) this.unfitFor('it took time from the game');
  }

  async scored(from, to, lost) {
    this.from = null;
    const worth = this.worth(from, to);
    if (!worth) return;
    const { saved, improver } = this, unit = improver.unit;
    // Some programs have many exercises with points of very different sizes.
    if (!this.sum && unit === worth.unit && improver.now > 0 && worth.score > 0 && Math.max(worth.score / improver.now, improver.now / worth.score) > OTHER_SIZE) improver.elsewhere();
    const verdict = improver.tell(worth.score, worth.unit);
    this.stretched = true;
    if (unit !== improver.unit) saved.history = [];
    saved.stretches = (saved.stretches ?? 0) + 1;
    this.sum = [...this.sum ?? [], worth.score];
    if (this.sum.length === 4 || verdict) { saved.history = [...saved.history ?? [], round(mean(this.sum))].slice(-HISTORY); this.sum = []; }
    this.played += (to.tick - from.tick) / RATE;
    this.facts = { seconds: Math.round((to.tick - from.tick) / RATE), shots: to.shots, hits: to.hits, onTargetPercent: to.onTargetPercent, health: to.health };
    if (verdict) this.decided(verdict);
    // It really was a round, so what the AI did to begin it is worth keeping.
    if (this.opened) { this.restarts.learn(this.opened); this.saved.restarts = this.restarts.steps; this.opened = null; this.owner.save(); }
    // The next stretch, with the change or without it.
    await this.change();
    await this.wait(300);
  }

  decided(verdict) {
    const { last, best } = this.improver, { saved } = this;
    for (const [name, value] of Object.entries(last.way)) if (last.better ? this.improver.versions.at(-1)?.way[name] !== value : best[name] !== value) this.tried = [...this.tried, { name, value, better: last.better }].slice(-12);
    if (last.from === 'coach' && saved.advice) saved.advice.better = verdict === 'better';
    this.owner.save();
  }

  // One question to the AI after some rounds. Nothing waits for the answer.
  coach() {
    const { ask } = this.owner, rounds = (this.saved.rounds ?? 0) - (this.saved.coachedAt ?? 0);
    if (!ask || !this.owner.coaches() || this.coaching || rounds < COACH_ROUNDS && this.played < COACH_TIME || !Object.keys(this.improver.dials).length || !this.improver.unit) return;
    this.saved.coachedAt = this.saved.rounds ?? 0;
    this.played = 0;
    const { improver, saved } = this, { dials, best, unit } = improver;
    this.coaching = ask({ system: SYSTEM, text: questionFor({ name: saved.name, how: this.goal.how, dials, best, unit: UNITS[unit], scores: saved.history ?? [], tried: this.tried, facts: this.facts }), ...(this.loss && { image: this.loss, mime: 'image/jpeg' }) }).then((text) => {
      const advice = adviceIn(text, dials);
      if (advice && improver.suggest(advice.change, 'coach')) { saved.advice = { why: advice.why, better: null }; this.owner.save(); }
    }, () => { /* Without an answer it goes on as before. */ }).finally(() => { this.coaching = null; });
  }

  // The round is over. over: the game ended it, and not the user or the AI.
  async end(over) {
    const { from, last } = this, stopped = this.tick();
    if (over && this.reach) { this.saved.clock = this.reach.ended(this.tick() / RATE); this.clockReader = null; }
    if (from && over && this.goal.how === 'keys') {
      await this.wait(350);
      const until = this.rests ?? this.tick();
      if (until - from.tick > RATE) await this.scored(from, { ...from, tick: until }, true).catch(() => {});
    } else {
      // The last points come on the screen a moment later.
      if (over && this.number) await this.wait(350);
      if (this.hands) await this.shortRound().catch(() => {});
    }
    // Losses in a game that begins again by itself were counted when they happened.
    if (last) this.wholeRound(this.rests ?? stopped, over);
    // The picture of the end belongs to what is learned from.
    if (over && this.recorded && this.parts) { (this.ends ??= []).push(this.parts.length); this.over = true; await this.wait(1500); }
    this.live = false;
    if (over && this.owner.ask && this.owner.coaches()) this.loss = await this.native.request('moments', { since: 6000 }).then((picture) => typeof picture === 'string' ? picture : null, () => null) ?? this.loss;
    await Promise.all([this.reading, this.watching, this.recording]);
    this.saved.rounds = (this.saved.rounds ?? 0) + 1;
    this.owner.save();
    this.coach();
  }

  // ---- The learned player ----

  // Small gray pictures with the keys that were down, and with the mouse where the goal needs it, whether WormDive or the user did it. In a game with
  // keys a hand that only brushes the mouse would otherwise pass for a part of the play.
  async record() {
    const { games } = this.owner;
    if (!games || this.game?.model) return;
    const { shape, fields, moment } = games.shapeFor(this.window, this.session), keys = this.keyNames();
    this.shape = shape;
    const budget = new ForegroundBudget();
    let looks = 0, late = 0, spent = 0;
    for (let next = performance.now(), start = true; this.live && this.recorded && this.parts && !this.full;) {
      const began = performance.now();
      // The number changes when the user has taken over for a moment. With the old one nothing more would be seen.
      const seen = await this.native.request('glance', { ...fields, ...(this.session && { generation: this.session.generation }), keys, clicks: true, ...(this.hands && { mouseCapture: true, recordInjected: true }) }).catch(() => null);
      if (!this.parts) break;
      if (seen?.held) { this.parts.push(moment(this.withoutStray(seen), start, keys)); start = false; }
      else start = true;
      if (this.hands) {
        const took = performance.now() - began;
        looks++; spent += took; late += took > 1000 / RATE ? 1 : 0;
        if (looks === RATE) {
          budget.observe({ ticks: looks, late, milliseconds: spent / looks }, RATE);
          this.strained = budget.level === 2 ? (this.strained ?? 0) + 1 : 0;
          looks = late = spent = 0;
          if (this.strained >= 3) { this.strained = 0; this.tooSlow(); }
        }
      }
      next = Math.max(next + 1000 / RATE, performance.now());
      await this.wait(Math.max(1, next - performance.now()));
    }
  }

  // A cursor that only points never needs a button, so none is learned from a click that the user made meanwhile.
  withoutStray(seen) { return this.goal.how === 'cursor' && seen.mouse ? { ...seen, mouse: { ...seen.mouse, buttons: [] } } : seen; }

  // Each key is a place in what was recorded. Those that the saved game already has keep theirs, and new ones come after them.
  keyNames() { return this.keyed ??= [...new Set([...this.game?.keys ?? [], ...Object.values(this.goal.keys ?? {}).flat(), ...this.actionKeys ?? [], ...this.goal.fire !== 'none' && this.goal.fireWith ? [this.goal.fireWith] : [], 'Space', 'Return'])].filter((key) => !/^[LRM]Button$/.test(key)).slice(0, 32); }

  // Once enough rounds were seen, a small net learns from them beside the play. Nothing waits for it.
  teach() {
    const { owner } = this, { games } = owner, ends = this.ends ?? [];
    if (this.hands && this.full && ends.length < 3) this.stopRecording('its rounds are too long to learn from');
    if (!games || this.teaching || owner.teaching || this.game?.model || ends.length < 3 || (this.parts?.length ?? 0) < 60 * RATE || ends.length === this.taughtAt) return;
    this.taughtAt = ends.length;
    const keys = this.keyNames();
    // The next round is added to the lists while this is read, so it gets what there is now.
    this.teaching = owner.teaching = games.fromPlay({ window: this.window, shape: this.shape, keys, parts: this.parts.slice(), ends: ends.slice(), words: this.readings.filter(({ lines }) => lines).map(({ part, lines }) => ({ at: part, lines })), restart: this.saved.restart, had: this.game })
      .then((game) => {
        if (!game) return;
        if (this.forgotten) return games.remove?.(game.id);
        this.game = game; this.saved.game = game.id; this.parts = this.ends = null; this.recorded = false;
        for (const one of this.readings) delete one.lines;
        // Hits and aim cannot be counted for it, so without points nobody could ever say that it is better.
        if (this.hands && game.unit !== 'points') this.unfitFor('there are no points to compare it with');
        owner.save();
      }, () => { /* More rounds may show what is missing, but not for ever. */ if (++this.failures >= FAILURES) this.stopRecording('its rounds do not show how to play'); })
      .catch(() => {}).finally(() => { this.teaching = owner.teaching = null; });
  }

  stopRecording(why) {
    Object.assign(this, { recorded: false, parts: null, ends: null, failures: FAILURES });
    for (const one of this.readings) delete one.lines;
    if (this.hands) this.unfitFor(why);
  }

  get inPoints() { return this.hands || (this.game ? this.game.unit === 'points' : !!this.number); }

  // How long or how well a whole round goes by the goal, in what the learned player is measured in.
  rounds() { return this.hands && this.game && this.game.unit !== 'points' ? [] : this.mine.map((one) => this.inPoints ? one.points : one.seconds).filter(Number.isFinite); }
  usual() { const list = this.rounds(); return list.length < MEASURED ? null : mean(list); }

  // How well the learned player does. Rounds that it played alone count too, where they can be measured.
  learnedScore() {
    const { score, unit } = this.game, alone = unit === 'points' ? [] : this.saved.alone ?? [];
    return score !== undefined && alone.length >= MEASURED ? Math.min(score, mean(alone)) : score;
  }

  // Who plays next: 'goal' or 'learned'. alone: only one round is played, so it is no time to try.
  who(alone) {
    if (!this.game?.model || !this.game.restart || this.mistakes >= 2 || this.hands && (this.unfit || this.pointsAndClicks)) return 'goal';
    const list = this.rounds(), mine = this.usual(), theirs = this.learnedScore(), { turns = 0 } = this.saved, judged = this.game.state?.best?.rounds ?? MEASURED;
    if (mine !== null && theirs !== undefined) {
      // A tenth more, and more than luck explains. A few good rounds are no proof.
      const luck = Math.sqrt(list.reduce((sum, one) => sum + (one - mine) ** 2, 0) / (list.length - 1) / list.length);
      this.saved.player = judged >= MEASURED && theirs > mine + Math.max(Math.abs(mine) * 0.1, luck) ? 'learned' : 'goal';
    }
    const better = this.saved.player === 'learned';
    if (alone) return better ? 'learned' : 'goal';
    if (mine === null) return 'goal';
    // It is given up when it does not come near after a long time. With a mouse that time is short, because each turn costs the user a round.
    if (!better && this.hands) {
      if (turns >= HAND_TURNS) { this.unfitFor('it did not play better'); return 'goal'; }
      if (!this.struggles()) return 'goal';
    }
    if (!better && turns > 20 && theirs < mine - Math.abs(mine) * 0.5) return 'goal';
    this.turn = (this.turn ?? 0) + 1;
    return better ? this.turn % 5 ? 'learned' : 'goal' : this.turn % (this.hands ? 6 : 4) === 3 ? 'learned' : 'goal';
  }

  // It rests for this play after two mistakes.
  failed(error) {
    this.mistakes = (this.mistakes ?? 0) + 1;
    this.saved.mistake = String(error?.message ?? error).slice(0, 200);
    this.practice?.close().catch(() => {});
    this.practice = null;
  }

  // Whether a round may go on right now. If it does not after all, the play finds out by itself.
  async goesOn() {
    const lines = linesOf(await this.native.request('view', { window: this.window.handle, read: 'all', keep: null, send: null, places: true }));
    return whatItSays(lines.map(({ text }) => text).join('\n'))?.kind !== 'over';
  }

  // The learned player plays for a while and learns from each round. alone: one round, as well as it can.
  async play(session, signal, alone) {
    const { games } = this.owner;
    if (alone) {
      const result = await games.once(this.game, session, signal);
      if (result.over && result.seconds > 0) this.saved.alone = [...this.saved.alone ?? [], result.seconds].slice(-MEASURED);
      return result;
    }
    this.practice ??= await games.practicing(this.game, session, signal);
    this.saved.turns = (this.saved.turns ?? 0) + 1;
    const result = await this.practice.turn(this.hands ? HAND_TURN : TURN);
    // It was judged anew.
    delete this.saved.alone;
    this.owner.save();
    return result;
  }

  // In a few words, for the AI and the user. Null when there is nothing to say yet.
  told() { return this.improver.tries || this.saved.fromShots || this.saved.player === 'learned' ? describe(this.saved, this.improver) : null; }

  async close() {
    this.live = false;
    this.owner.save();
    this.current = false;
    await this.practice?.close().catch(() => {});
    this.practice = null;
  }
}

const UNITS = { gains: 'effects a minute', points: 'points a minute', 'round points': 'points a round', hits: 'hits a minute', aim: '% on target', seconds: 'seconds a round' };
function describe(saved, improver) {
  const { unit, first, now, tries, kept } = improver, count = tries + (tries === 1 ? ' change tried, ' : ' changes tried, ') + kept + ' kept' + (saved.fromShots ? ', aim corrected ' + (saved.fromShots === 1 ? 'once' : saved.fromShots + ' times') + ' from its shots' : '');
  return { text: count + (first && now && UNITS[unit] ? ': from ' + round(first) + ' to ' + round(now) + ' ' + UNITS[unit] : '') + (saved.player === 'learned' ? '. Its learned player does it now, because that lasts longer or gets more points' : '') };
}

class PlayLearning {
  constructor({ file, native, games = null, on = () => true, onChange = () => {}, clock = 1, ask = null, coaches = () => true }) {
    // ask: one question to the AI of the user, with a picture. coaches: whether the user wants that.
    Object.assign(this, { file, native, games, on, onChange, clock, ask, coaches });
    try { this.items = JSON.parse(fs.readFileSync(file, 'utf8')).filter((one) => typeof one?.key === 'string'); } catch { this.items = []; }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    for (const one of this.items) if (one.learner?.current) { one.improver = one.learner.improver.state(); one.shots = one.learner.shots.state(); }
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.items), { mode: 0o600 });
    fs.renameSync(this.file + '.tmp', this.file);
    this.onChange();
  }

  // What did well in games that are played the same way: the middle of all of them. Null when there are none.
  hintFor(saved, goal) {
    const game = gameIn, current = game(saved.key), kind = mechanicsOf(goal);
    const like = new Map();
    for (const one of this.items) if (one !== saved && game(one.key) !== current && one.mechanics === kind && one.improver?.kept > 0 && one.improver.best && !like.has(game(one.key))) like.set(game(one.key), one.improver.best);
    if (like.size < 2) return null;
    const hints = Object.fromEntries(Object.keys(dialsFor(goal)).map((name) => [name, [...like.values()].map((best) => best[name]).filter(Number.isFinite).sort((a, b) => a - b)]).filter(([, list]) => list.length >= 2).map(([name, list]) => [name, (list[Math.floor((list.length - 1) / 2)] + list[Math.floor(list.length / 2)]) / 2]));
    return Object.keys(hints).length ? hints : null;
  }

  // What did well for almost the same way to play this very game. Null when there is none, or when this one has its own experience.
  relatedTo(saved, goal) {
    if (saved.improver) return null;
    const kind = saved.key.split('|').slice(-2).join('|').replace(/:[0-9a-f]{16}$/, ''), like = this.sameGame(saved).find((one) => one !== saved && one.key.split('|').slice(-2).join('|').replace(/:[0-9a-f]{16}$/, '') === kind && (one.improver?.kept > 0 || one.fromShots));
    return like ? Object.fromEntries(Object.entries(like.improver?.best ?? {}).filter(([name]) => name in dialsFor(goal))) : null;
  }

  // A round is over, and nobody knows yet how the next one begins. What the AI does now is followed.
  open(learner, lines) { this.opening = { key: learner.saved.key, window: learner.window, lines, steps: [], until: Date.now() + 180_000 }; }

  // An input of the AI. x and y are from 0 to 1000 in the window. Called before it happens.
  async acted(foreground, way) {
    const { opening } = this;
    if (!opening || Date.now() > opening.until || opening.window.handle !== foreground || opening.steps.length > 6) return;
    if (opening.steps.length) opening.lines = linesOf(await this.native.request('view', { window: foreground, read: 'all', keep: null, send: null, places: true }).catch(() => null));
    opening.steps.push(new Restarts().step(opening.lines, way));
  }

  async windowOf(handle) {
    const list = await this.native.request('findWindows', { query: '' });
    return (Array.isArray(list) ? list : list?.matches ?? []).find((window) => window.handle === handle);
  }

  // The view of a game is the same however it is played.
  sameGame({ key }) { const game = gameIn(key); return this.items.filter((one) => gameIn(one.key) === game); }
  viewOf(saved) { return this.sameGame(saved).find(({ kept }) => kept?.view)?.kept.view ?? null; }
  dropViews(saved) { for (const { kept } of this.sameGame(saved)) delete kept?.view; }

  // Whether this game was played before.
  knows(front) { const game = gameOf(front); return !!game && this.items.some(({ key }) => key.startsWith(game + '|')); }

  // Null when learning is off or the window is gone.
  // window: from windowOf, looked up before the round began.
  async begin(front, goal, window) {
    const game = gameOf(front);
    if (!this.on() || !game) return null;
    window ??= await this.windowOf(front.foreground);
    if (!window?.area) return null;
    const base = [game, goal.how, goal.how === 'keys' ? '' : goal.fire].join('|'), mechanics = mechanicsOf(goal), mode = modeIn(mechanics);
    const variant = base + ':' + createHash('sha256').update(mode).digest('hex').slice(0, 16);
    const original = this.items.find((one) => one.key === base);
    // A second kind of play in the same game must not replace the first. An old one does not say which kind it was, so its settings have to fit, and
    // from then on it belongs to this kind. Another kind begins with what the old one knows, and leaves it as it is.
    // Of several that belong together, the one that was played most goes on.
    const way = ({ key }) => key.slice(game.length + 1).split('|'), old = (one) => !one.mechanics && way(one)[0] === goal.how && (goal.how === 'keys' || way(one)[1] === goal.fire) && fitsOld(one, goal);
    let saved = this.items.filter((one) => gameIn(one.key) === game && (one.mechanics ? modeIn(one.mechanics) === mode : old(one))).sort((a, b) => (b.improver?.tries ?? 0) - (a.improver?.tries ?? 0) || (b.stretches ?? 0) - (a.stretches ?? 0) || (b.rounds ?? 0) - (a.rounds ?? 0))[0];
    if (saved) saved.mechanics = mechanics;
    if (!saved) {
      saved = { key: original ? variant : base, mechanics, id: Math.max(0, ...this.items.map(({ id }) => id ?? 0)) + 1, name: game.includes('/') ? front.title : front.app };
      // How a round begins and where the points stand is the same however the game is played.
      const other = this.sameGame(saved).find(({ restarts, restart, number }) => restarts?.length || restart || number);
      // The learned player only knows the picture and the keys, and both are the same here.
      if (original?.game && goal.how === 'keys') saved.game = original.game;
      if (other) Object.assign(saved, JSON.parse(JSON.stringify({ restarts: other.restarts, restart: other.restart, number: other.number ?? undefined })));
    }
    this.items = [saved, ...this.items.filter((one) => one !== saved)].slice(0, MOST);
    const learner = new Learner(this, { saved, goal, window });
    if (this.opening && gameIn(this.opening.key) === gameIn(saved.key) && Date.now() < this.opening.until && this.opening.steps.some(Boolean)) learner.opened = this.opening.steps;
    this.opening = null;
    Object.defineProperty(saved, 'learner', { value: learner, enumerable: false, configurable: true, writable: true });
    return learner;
  }

  view() {
    return { on: this.on(), items: this.items.filter(({ improver, stretches, kept }) => improver && (stretches || kept)).map(({ id, name, improver, rounds = 0, history = [], player, fromShots, advice }) => ({
      id, name, rounds, history, unit: UNITS[improver.unit] ?? '', advice: advice?.why ? { why: advice.why, better: advice.better } : null, text: describe({ player, fromShots }, improver).text, versions: improver.versions.length })) };
  }

  back(id) {
    const saved = this.items.find((one) => one.id === id), improver = saved && (saved.learner?.current ? saved.learner.improver : new Improver(dialsIn(saved.improver), saved.improver));
    if (!improver?.back()) throw new Error('There is no earlier version.');
    saved.improver = improver.state();
    this.save();
  }

  // Gives back the names of the games that are forgotten, because the setups keep the view too. Undefined: all games.
  remove(id) {
    const gone = id === undefined ? undefined : this.items.filter((one) => one.id === id).map(({ key }) => gameIn(key));
    // A play that still runs must not hand it on either.
    for (const one of this.items) if (id === undefined || one.id === id) { delete one.kept; if (one.learner) one.learner.forgotten = true; }
    if (gone?.length) this.dropViews({ key: gone[0] + '||' });
    this.items = id === undefined ? [] : this.items.filter((one) => one.id !== id);
    this.save();
    return gone;
  }
}

const dialsIn = (saved) => Object.fromEntries(Object.keys(saved?.best ?? {}).filter((name) => DIALS[name]).map((name) => [name, DIALS[name]]));

module.exports = { modeOf, PlayLearning, dialsFor, DIALS, mechanicsOf };
