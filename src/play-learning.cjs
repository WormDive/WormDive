const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { Improver } = require('./improve.cjs');
const { gameOf } = require('./game-setups.cjs');
const { allowed } = require('./play-keys.cjs');
const { ShotLearner } = require('./shot-learning.cjs');
const { Restarts } = require('./restarts.cjs');
const { ForegroundBudget } = require('./perception.cjs');
const { whatItSays } = require('./round-words.cjs');
const { inVain, triedWords } = require('./playing.cjs');
const { SYSTEM, questionFor, adviceIn } = require('./game-coach.cjs');
const { Amounts } = require('./amounts.cjs');
const { GameReader, linesOf, numbersFrom, valuesAt, gainsOf, pointsAmong, clearNumber, isStock } = require('./game-words.cjs');

// Gets better at a game by playing it. Every stretch of play is scored by everything that the game shows: what was gained, such as points, hits,
// and health of targets, against what was lost, such as the own health, falls, and rounds. Where nothing is gained, it counts how long a round lasts.
// Small changes to how it plays are tried in turns with the best way so far, and stay if they do better.
// The aim is learned from single shots, which is much quicker. The AI is asked for one idea after some rounds, if the user wants that.
const DIALS = {
  ahead: { least: -60, most: 120, step: 20, start: 0 }, near: { least: 0.4, most: 1.5, step: 0.2, start: 1 }, pause: { least: 0, most: 400, step: 40, start: 0 },
  room: { least: 0.05, most: 2, step: 0.2, start: 0.4 }, calm: { least: 0.05, most: 3, step: 0.3, start: 0.5 }, early: { least: -150, most: 250, step: 30, start: 0 },
  strafe: { least: 0, most: 1, step: 0.4, start: 0 }, close: { least: 0, most: 0.7, step: 0.15, start: 0 }, big: { least: -1, most: 1, step: 0.4, start: 0 }, retreat: { least: 0, most: 0.9, step: 0.3, start: 0 }, reload: { least: 200, most: 4000, step: 600, start: 1200 },
  field: { least: 0.1, most: 1, step: 0.3, start: 0.35 }, smooth: { least: 0, most: 120, step: 20, start: 20 }, patience: { least: 300, most: 8000, step: 600, start: 600 },
  // For a figure that fights with keys, with or without a bar for the health: a game that shows who is hit tells which of them help.
  stretch: { least: 0.5, most: 1.8, step: 0.25, start: 1 }, beat: { least: 0, most: 800, step: 150, start: 0 }, backs: { least: 0, most: 0.9, step: 0.3, start: 0 },
};
const RATE = 30, STRETCH = 10, LONGEST = 40, LOOKS = 40, MOST = 80, ROUNDS_KEPT = 12, TURN = 90, HISTORY = 120, LARGEST = 20_000;
// When the coach is asked: after so many rounds, or so many seconds of play in a game without rounds.
const OTHER_SIZE = 3;
// Numbers beside the points: how often they are looked for everywhere and then only at their places, in milliseconds, and how much longer than one look
// the game goes on alone. UNASKED: how often in one play the AI hears of a number that it did not ask for. OTHER_LOOKS: looks that do not find a number it named.
const EVERYWHERE = 30_000, AT_PLACES = 1500, MUCH_LONGER = 6, UNASKED = 3, OTHER_LOOKS = 3;
const COACH_ROUNDS = 10, COACH_TIME = 600, REHEARSE = 60;
// The small learned player sees a picture of 32 cells. It can hardly aim better than the play by the goal, so with a mouse it is only tried where
// that play aims badly. POOR: the share of shots or time on the target below that. MEASURED: whole rounds that are needed to say so, and to compare.
// WATCHED: seconds of recording at most. AGAIN: rounds after which it may be tried once more. SLOWER: how much of its looks the play must keep.
const POOR = 0.35, MEASURED = 3, WATCHED = 240, AGAIN = 100, SLOWER = 0.85, FAILURES = 3, HAND_TURNS = 6, HAND_TURN = 45;

// What the score is made of. Every gain is counted in things that helped: a usual step of the points, a hit, an ability that worked, or a whole bar
// of a target. The losses are added up, and the gain is divided by one and that sum, so each further loss makes it worse and none makes it nothing.
// A whole bar of the own health counts as one. BARELY: what a stretch without any gain is worth, so that its losses can still be compared. It is
// far below a single gain, or hiding would pay. SWITCHED: a target cannot lose more percent between two looks, so that is another one.
const LOSSES = { health: 1, falls: 0.5, rounds: 0.5, points: 0.5, taken: 0.15 }, BARELY = 0.05, SWITCHED = 40, ASPECTS = 12;
// A fight that shows who was hit is scored by that. DOWN: how many hits a knockout is worth.
const DOWN = 3, BOUT = ['landed', 'taken', 'downs'];
// Ways to play that were tried in a game: how many are kept, how many the AI hears of, and how long one has to last to say anything.
const PLANS = 8, PLANS_TOLD = 4, PLAN_TIME = 5;
// How often what the keys do is handed on while it plays, in seconds
const KEYS_EVERY = 20;
// How hits are counted. In the first way an opponent who only moved fast counted as one who was hit.
const COUNTS = 2;
// What is tried, in a few words for the AI
const TRIED = { ahead: 'how far ahead it aims', near: 'how close to a target it shoots', pause: 'the pause between shots', room: 'how far it stays away from danger', calm: 'how slowly it changes direction', early: 'how early it jumps', strafe: 'how much it steps sideways', close: 'the distance it keeps', big: 'which target goes first',
  retreat: 'when it backs off', reload: 'when it reloads', field: 'how wide it looks around the aim', smooth: 'how softly it aims', patience: 'when it looks elsewhere', stretch: 'from how far it strikes', beat: 'the pause between strikes', backs: 'how often it steps back between strikes' };
// What was counted up since an earlier look. It begins again at zero when the bar or the abilities change in the middle of a play.
const since = (from, to) => Math.max(0, (to ?? 0) < (from ?? 0) ? to ?? 0 : (to ?? 0) - (from ?? 0));
const brought = (state) => (state.abilities ?? []).reduce((sum, one) => sum + (one.gained ?? 0), 0);

// With abilities that attack, native keeps a distance by other rules. Those know when to back off, and neither room nor calm.
const strikes = ({ fire, abilities }) => (fire ?? 'none') !== 'none' || !!abilities?.some(({ when }) => when === 'close' || when === 'far');
const fights = ({ how, fire, runs, actions, abilities }) => how === 'keys' && !runs && !actions && !!abilities?.length && strikes({ fire, abilities });
const BACKS_OFF = { ...DIALS.retreat, least: 0.1, step: 0.15, start: 0.35 };

// Who has to walk up to something must not be told to keep no distance of its own, which is what 0 means.
const approaches = ({ how, approach }) => how !== 'keys' && approach === true;
const COMES_CLOSE = { ...DIALS.close, least: 0.3, start: 0.4 };

const FIGHTING = ['stretch', 'beat', 'backs'];
// Tactics are only tried with what the game has: keys to walk, a bar that shows the health, a key to reload.
const dialsFor = (goal) => {
  const { how, fire, keys = {}, avoid = [], me, health, targetsFrom } = goal, fighting = fights(goal);
  const across = !!(keys.left && keys.right), along = !!(keys.up && keys.down);
  const names = how !== 'keys' ? ['ahead', ...(across || along && how === 'cursor' ? ['strafe'] : []), ...(fire === 'none' ? [] : ['near', 'big']), ...(fire === 'tap' ? ['pause'] : []), ...(along && (how === 'camera' || me) ? ['close', ...(health ? ['retreat'] : [])] : []), ...(keys.reload ? ['reload'] : []), 'field', 'smooth', ...(how === 'camera' && targetsFrom !== 'ahead' ? ['patience'] : [])] : [...(keys.quick && avoid.length ? ['early'] : []), ...(Object.keys(keys).some((key) => key !== 'quick') ? fighting ? [...(health ? ['retreat'] : []), ...FIGHTING] : [...(avoid.length ? ['room'] : []), 'calm', ...(strikes(goal) && !goal.runs && !goal.actions ? FIGHTING : [])] : [])];
  return Object.fromEntries(names.map((name) => [name, fighting && name === 'retreat' ? BACKS_OFF : name === 'close' && approaches(goal) ? COMES_CLOSE : DIALS[name]]));
};

// A game can have several mechanics. Only transfer a tested tuning suggestion between matching capabilities, never its controls, objects or view.
const mechanicsOf = (goal) => JSON.stringify([goal.how, goal.fire ?? null, !!goal.runs, !!goal.actions, !!goal.me, !!goal.health, !!goal.avoid?.length, goal.targetsFrom ?? null, Object.keys(goal.keys ?? {}).sort(), Object.keys(dialsFor(goal)).sort()]);

// What a saved way to play knows in its settings. An old one does not say more about what it was for.
const fitsOld = (saved, goal) => { const dials = dialsFor(goal); return Object.keys(saved.improver?.best ?? {}).every((name) => name in dials || !DIALS[name]); };
// Which way of playing a game it is. Only what makes its scores incomparable counts. Which keys, bars, and abilities the AI names differs from
// call to call, and if each of them began anew, nothing would ever be played often enough to learn from it.
const modeOf = (goal) => modeIn(mechanicsOf(goal));
const modeIn = (mechanics) => { try { const [how, fire, runs, actions, , , , from] = JSON.parse(mechanics); return JSON.stringify([how, how === 'keys' ? null : fire, runs, actions, from]); } catch { return null; } };

// What native found out that is true however a game is played
const ANY_WAY = ['side', 'care', 'leap', 'figure', 'jump', 'kit', 'fight', 'moments', 'steers', 'finds'];
const gameIn = (key) => key.split('|').slice(0, -2).join('|');

const round = (value, places = 1) => Math.round(value * 10 ** places) / 10 ** places;
const mean = (list) => list.reduce((sum, value) => sum + value, 0) / (list.length || 1);

// What was saved can be damaged: a file that somebody edited, or a version that wrote something else. One wrong part must not take the rest with it, and
// even less end the play. So each part has to look as it should, and what does not is left out.
const isMap = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const LISTS = ['restarts', 'history', 'mine', 'midway', 'always', 'plans'];
const only = (source, names, fits) => { for (const name of names) if (source[name] !== undefined && source[name] !== null && !fits(source[name])) delete source[name]; };
function sound(saved) {
  only(saved, ['shots', 'improver', 'kept', 'shows', 'unfit', 'number', 'advice', 'prompts', 'amounts'], isMap);
  only(saved, LISTS, Array.isArray);
  only(saved, ['rounds', 'stretches', 'turns', 'id'], Number.isFinite);
  only(saved, ['mechanics', 'name', 'player', 'game'], (value) => typeof value === 'string');
  for (const name of ['shots', 'improver', 'kept', 'shows']) if (saved[name] === null) delete saved[name];
  for (const name of LISTS) if (saved[name]) saved[name] = saved[name].filter((one) => one !== null && one !== undefined);
  if (saved.plans) saved.plans = saved.plans.filter((one) => typeof one.way === 'string' && one.way && Number.isFinite(one.seconds)).slice(-PLANS).map((one) => ({ way: one.way.slice(0, 200), ...Object.fromEntries(['at', 'seconds', ...BOUT, 'falls'].filter((name) => one[name] >= 0 && Number.isFinite(one[name])).map((name) => [name, one[name]])) }));
  const { improver, shots } = saved;
  if (improver) {
    only(improver, ['best', 'steps', 'trial', 'proof', 'refused', 'others'], isMap);
    only(improver, ['versions', 'recent', 'asked'], Array.isArray);
    only(improver, ['at', 'tries', 'kept', 'turn', 'dropped', 'first', 'now', 'noise', 'checked'], Number.isFinite);
    for (const name of ['versions', 'asked']) if (improver[name]) improver[name] = improver[name].filter((one) => isMap(one?.way));
    for (const name of ['refused', 'others', 'steps']) if (improver[name]) improver[name] = Object.fromEntries(Object.entries(improver[name]).filter(([, one]) => isMap(one)));
    if (improver.trial && !(isMap(improver.trial.way) && isMap(improver.trial.base))) delete improver.trial;
  }
  if (shots) only(shots, ['sure', 'count'], Number.isFinite);
  return saved;
}

// Takes out once what was learned from hits that were none. The keys and their moments are the same for every way to play a game, so they go in all of them.
// Everything else stays, and so does what is learned from now on.
function withoutFalseHits(items) {
  const old = items.filter(({ counts }) => counts !== COUNTS), games = new Set(old.filter(({ shows }) => shows?.bout).map(({ key }) => gameIn(key)));
  for (const saved of old) {
    saved.counts = COUNTS;
    if (!games.has(gameIn(saved.key))) continue;
    const { shows, kept, improver, plans } = saved, isBout = (unit) => /^bout\b/.test(String(unit)) || /^[a-z+]*\+bout\b/.test(String(unit));
    if (shows) { delete shows.bout; delete shows.effects; }
    if (kept) {
      delete kept.moments;
      if (isMap(kept.kit)) for (const one of Object.values(kept.kit).filter(isMap)) for (const name of ['gained', 'luck', 'reach', 'measured', 'places', 'wait', 'waits']) delete one[name];
    }
    if (plans) { saved.plans = plans.filter((one) => !BOUT.some((name) => name in one)); if (!saved.plans.length) delete saved.plans; }
    if (!improver) continue;
    const others = Object.entries(improver.others ?? {}), right = Object.fromEntries(others.filter(([unit]) => !isBout(unit)));
    if (isBout(improver.unit)) {
      // It goes on from where the comparison stood before hits were counted.
      const [unit, before] = Object.entries(right).findLast(([, one]) => isMap(one.best)) ?? [];
      if (unit) { delete right[unit]; saved.improver = { ...before, unit, others: right, versions: [] }; } else delete saved.improver;
      for (const name of ['history', 'aspects', 'size', 'advice']) delete saved[name];
    } else if (others.length > Object.keys(right).length) {
      // Nobody knows any more which of the changes came from hits.
      if (improver.kept > 0) delete saved.improver; else improver.others = right;
    }
  }
  return items;
}

// One play, from the first round to the last.
class Learner {
  constructor(owner, { saved, goal, window }) {
    if (saved.number && !clearNumber(saved.number)) saved.number = null;
    Object.assign(this, { owner, saved, goal, window, native: owner.native, shots: new ShotLearner(goal, saved.shots), veto: new Set(), restarts: new Restarts(saved.restarts), hands: goal.how !== 'keys', live: false, current: true, number: saved.number ?? null, readings: [], looked: 0, unread: 0, from: null, last: null, mine: (Array.isArray(saved.mine) ? saved.mine : []).filter((one) => Number.isFinite(one?.seconds)).slice(-ROUNDS_KEPT), failures: 0, slow: 0, recorded: false, began: performance.now(), asked: 0, played: 0, tried: [] });
    this.ownDistance();
    this.improver = new Improver(dialsFor(goal), saved.improver, { hint: owner.relatedTo(saved, goal) ?? owner.hintFor(saved, goal), skip: (name, value) => this.shots.settles(name) && !this.improver.refused[name] || value !== undefined && this.veto.has(name + (value > this.improver.best[name] ? '+' : '-')) });
    this.amounts = new Amounts({ saved: saved.amounts, learned: true });
    Object.assign(this, { unnamed: [], unasked: 0, everyAt: -Infinity, heldBack: '' });
    // Two ways to play that are worth something together: by the goal, and by what was learned from the rounds.
    this.game = saved.game ? owner.games?.items.get(saved.game) ?? null : null;
  }

  style() { return this.styled(this.improver.next()); }
  styled(way) { return this.hands ? { ...way, ...(approaches(this.goal) && !(way.close >= COMES_CLOSE.least) && { close: COMES_CLOSE.start }), vary: this.shots.vary } : way; }

  // The same game can be played with and without walking up to things. Each keeps the distance that it learned, and everything else is shared.
  ownDistance() {
    const { saved, goal } = this, now = approaches(goal), best = saved.improver?.best;
    if (best && !!saved.approach !== now) {
      const other = saved.distance;
      if (Number.isFinite(best.close)) saved.distance = best.close; else delete saved.distance;
      if (Number.isFinite(other)) best.close = other; else delete best.close;
    }
    if (now && best?.close < COMES_CLOSE.least) delete best.close;
    if (now) saved.approach = true; else delete saved.approach;
  }

  // What earlier rounds found out about this game, each under its name: the view, looks, jumps, and whatever else native says in learned.
  // It goes to native under the same names, is only a beginning there, and is checked at once.
  known() {
    const kept = this.saved.kept ?? {}, view = this.goal.how === 'camera' ? kept.view ?? this.owner.viewOf(this.saved) : null;
    return { ...kept, ...(view && { view }) };
  }

  // What this round found out. What it says nothing about stays as it was. wrong: the names of what did not fit any more.
  saw({ counts: _, colors: __, inside: ___, wrong, ...found } = {}) {
    if (this.forgotten) return;
    const kept = { ...this.saved.kept };
    for (const name of wrong ?? []) delete kept[name];
    // The view was noted for another way to play this game too.
    if (wrong?.includes('view')) this.owner.dropViews(this.saved);
    for (const [name, value] of Object.entries(found)) if (value !== null && value !== undefined && JSON.stringify(value).length < LARGEST) kept[name] = value;
    if (Object.keys(kept).length) this.saved.kept = kept; else delete this.saved.kept;
  }

  // In moments of a thirtieth of a second. clock: how much faster everything goes in a test.
  // The time in which a bag or a shop lies over the game does not count.
  tick() { return Math.round(((this.awayAt ?? performance.now()) - this.began - (this.awayTime ?? 0)) * this.owner.clock * RATE / 1000); }
  isAway(away) {
    if (away) this.awayAt ??= performance.now();
    else if (this.awayAt) { this.awayTime = (this.awayTime ?? 0) + performance.now() - this.awayAt; this.awayAt = null; }
    return away;
  }
  wait(time) { return delay(time / this.owner.clock); }

  // A round begins. It is followed until done, beside the play.
  begin() {
    Object.assign(this, { live: true, over: false, behind: false, from: null, last: null, bar: null, rests: null, stretched: false, mixed: false, started: this.tick() });
    this.roundFrom = this.started;
    this.reach?.begins(this.started / RATE);
    this.recorded = this.costs = this.mayRecord();
    // What was recorded in between belongs together. A part of it says nothing later.
    if (this.recorded) this.parts ??= []; else Object.assign(this, { parts: null, ends: null, taughtAt: undefined });
    this.reading = this.read().catch(() => {});
    if (this.recorded) this.recording = this.record().catch(() => {});
    this.watching = this.watch().catch(() => {});
    this.amounts.round(this.now());
    this.heldBack = '';
    this.counting = this.count().catch(() => {});
  }

  // ---- The other numbers ----

  now() { return this.tick() * 1000 / RATE; }

  // Gold, energy, or the room in a bag. They are read beside the play and seldom, so that it looks as often as without them.
  async count() {
    while (this.live) {
      const began = performance.now();
      if (!this.awayAt) try {
        const abilities = !!this.goal.abilities?.length, now = this.now(), places = this.amounts.watched(abilities), wide = this.unnamed.length || now - this.everyAt > EVERYWHERE;
        // As long as the points are not found, whole looks are taken anyway, and read() hands them on.
        if (wide && !(this.readsAll && !this.unnamed.length)) {
          this.everyAt = now;
          this.numbers(linesOf(await this.native.request('view', { window: this.window.handle, read: 'some', keep: null, send: null, places: true })), now, true);
        } else if (places.length) {
          const reader = this.amountReader ??= new GameReader(this.native, {}), lines = [];
          // Room for more digits on both sides
          for (const { x, y, width, height } of places.slice(0, 3)) { const side = Math.min(x, height * 1.5), top = Math.min(y, height * 0.4); lines.push(...await reader.lines(this.window.handle, { x: x - side, y: y - top, width: Math.min(1 - x, width + height * 1.5) + side, height: Math.min(1 - y, height * 1.4) + top })); }
          this.numbers(lines, now);
        }
      } catch { /* One failed look is only a gap. */ }
      await this.pause(Math.max(AT_PLACES, (performance.now() - began) * MUCH_LONGER));
    }
  }

  // A round that ends does not wait for the next look.
  async pause(time) { for (const until = performance.now() + time / this.owner.clock; this.live && performance.now() < until;) await this.wait(Math.min(200, time)); }

  // One look at the screen, wherever it came from
  numbers(lines, at, wide = false) {
    if (!Array.isArray(lines) || !this.live || this.awayAt) return;
    const { calls } = this.amounts.look(lines, at);
    if (wide && this.unnamed.length) {
      const left = new Set(this.amounts.tell(this.unnamed.map(({ text }) => text)));
      this.unnamed = this.unnamed.filter((one) => left.has(one.text) && ++one.looks <= OTHER_LOOKS || left.has(one.text) && void this.says?.('The number in “' + one.text + '” was not found on the screen, or is there more than once.'));
    }
    for (const call of calls) if (call.name && (call.asked || this.unasked++ < UNASKED)) this.says?.(inShort(call));
  }

  // What the AI says about numbers. Where it gives what a number shows now, the next look has to find it.
  name(texts) { this.unnamed = [...this.unnamed.filter(({ text }) => !texts.includes(text)), ...this.amounts.tell(texts).map((text) => ({ text, looks: 0 }))].slice(-12); this.keepAmounts(); }

  keepAmounts() {
    if (this.forgotten) return;
    const kept = this.amounts.kept();
    if (!kept.amounts.length && !kept.costs.length) return;
    // They are the same however the game is played.
    for (const one of this.owner.sameGame(this.saved)) one.amounts = kept;
  }

  // An ability for which there is not enough is not tried, as long as others can be used.
  async spend(state, last) {
    const abilities = state.abilities ?? [], now = this.now();
    if (!abilities.length) return;
    for (const { name, used } of abilities) { const count = last ? since(last.abilities?.find((one) => one.name === name)?.used, used) : 0; if (count) this.amounts.used(name, now, count); }
    const held = this.amounts.withhold(abilities.map(({ name }) => name), now), mark = held.join('\n');
    if (mark === this.heldBack) return;
    this.heldBack = mark;
    await this.native.request('playStyle', { held }).catch(() => { this.heldBack = null; });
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
      if (this.awayAt) { await this.wait(400); continue; }
      const began = performance.now(), at = this.tick(), part = this.parts?.length ?? 0;
      this.readsAll = !this.number || this.needsWords;
      try {
        if (!this.readsAll) {
          reader ??= new GameReader(this.native, { number: this.number });
          const values = valuesAt(await reader.lines(this.window.handle, reader.numberArea), this.number);
          if (values.length) this.readings.push({ at, values });
          await this.tellGain();
          await this.checkReach(at);
        } else {
          this.looked++;
          const lines = linesOf(await this.native.request('view', { window: this.window.handle, read: this.over ? 'all' : 'some', keep: null, send: null, places: true })), values = this.number ? valuesAt(lines, this.number) : [];
          this.readings.push({ at, part, lines, ...(values.length && { values }) });
          if (Array.isArray(lines)) { this.everyAt = at * 1000 / RATE; this.numbers(lines, this.everyAt, true); }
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
    this.readsAll = false;
  }

  // Points that came since the last look, for what learns from them which action helps.
  async tellGain() {
    if (!this.goal.actions && !this.goal.abilities?.length || !this.live) return;
    const [before, now] = this.readings.filter(({ at, values }) => values && at >= this.started).slice(-2);
    if (!now || now.at === this.gainAt) return;
    this.gainAt = now.at;
    const { total } = gainsOf([{ at: 0, values: before.values }, { at: now.at - before.at, values: now.values }], now.at - before.at + 1, this.counted);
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

  // Less gold or ammunition is no loss, and a number without a name can be such a stock.
  // What the AI said, or how it behaved, counts more than its name.
  get counted() {
    const { label } = this.number, kind = label ? this.amounts.get(label)?.kind : null;
    return { ...this.number, better: 'more', spends: !label || kind === 'stock' || isStock(this.number) && kind !== 'points' };
  }

  points(from, to) {
    if (!this.number) return null;
    const read = this.readings.filter(({ at, values }) => values && at >= from - RATE && at <= to + RATE).map(({ at, values }) => ({ at: Math.max(0, at - from), values }));
    const { total, read: count } = gainsOf(read, Math.max(1, to - from + RATE), this.counted);
    return count < 2 ? undefined : total;
  }

  // What a stretch between two looks was worth. Null when it says nothing. lost: how much it lost the round, up to 1. won: the round was won with it.
  // unit names everything that could be seen, because a stretch in which falls or the own health cannot be seen only looks better.
  worth(from, to, lost = 0, won = false) {
    const seconds = (to.tick - from.tick) / RATE;
    // Who was hit shows better than anything else how a fight goes. Once a game has shown that, its absence counts too, and a number on the screen, which
    // comes and goes and can be a clock, says nothing more. With another unit each time no comparison would ever end.
    const bout = this.goal.how === 'keys' && !!this.saved.shows?.bout && Number.isFinite(to.landed), points = bout ? null : this.points(from.tick, to.tick);
    if (points === undefined) {
      // The number is gone, for example because the window has another size.
      if (++this.unread >= 6) { this.number = this.saved.number = null; this.looked = 0; this.readings = []; this.unread = 0; }
      return null;
    }
    this.unread = 0;
    const { how } = this.goal, fire = this.goal.fire ?? 'none', keys = how === 'keys', shows = this.saved.shows ?? {}, of = (name) => since(from[name], to[name]), usual = this.number?.usual || 1;
    const shots = of('shots'), aimed = of('aiming') > seconds * 250, gains = {}, losses = {};
    if (points !== null) gains.points = Math.max(0, points) / usual;
    if (!keys && fire === 'tap') gains.hits = Math.max(0, of('hits') - 0.3 * of('misses'));
    // Where nothing ever showed a gain, its absence says nothing.
    if (bout) gains.bout = of('landed') + DOWN * of('downs');
    else if (to.abilities && (shows.effects || brought(to))) gains.effects = since(brought(from), brought(to));
    if (!keys && (shows.dealt || to.dealt)) gains.dealt = of('dealt');
    // It only strikes at what is within reach. That is a weak sign, but without any, staying away would be the best way to play.
    const struck = to.struck ?? (fire === 'tap' ? to.attacks : null);
    if (!Object.keys(gains).length) {
      if (!keys) gains.aim = aimed ? of('onTarget') * 100 / of('aiming') : 0;
      // Who fights must not be told that hopping around for long is the best way.
      else if (strikes(this.goal) && typeof struck === 'number') gains.strikes = since(from.struck ?? from.attacks, struck);
      // Winning soon is better than lasting long.
      else gains.seconds = won ? LONGEST : Math.min(LONGEST, seconds);
    }
    if (typeof to.health === 'number') losses.health = of('hurt');
    // Falls are only told once there was one, but from the side they would be seen.
    if (to.seenFrom === 'side' || to.falls || keys && shows.falls) losses.falls = of('falls');
    if (bout) losses.taken = of('taken');
    if (keys) losses.rounds = won ? 0 : Math.max(Number(lost), of('lostRounds'));
    const names = Object.keys(gains), gain = Object.values(gains).reduce((sum, one) => sum + one, 0), unit = names.join('+') + Object.keys(losses).map((name) => '-' + name).join('');
    if (points < 0) losses.points = -points / usual;
    // With the mouse a stretch can be a little longer or shorter. With keys it ends with the round, so its length is a part of how well it went.
    const cost = Object.entries(losses).reduce((sum, [name, value]) => sum + value * LOSSES[name], 0) * (keys ? 1 : STRETCH / seconds), rate = 60 / seconds;
    // Nobody was there, and nothing happened.
    if (!keys && points === null && !shots && !aimed && !gain && !cost) return null;
    // Where one side of a fight was hardly seen, no hits say nothing either.
    // That the round was over says nothing either then: it may have been a menu, or nobody to fight was found.
    if (bout && Number.isFinite(to.foughtSeconds) && of('foughtSeconds') < 2 && !gain && !losses.taken && !losses.falls && !losses.health) return null;
    const made = gains.aim !== undefined ? Math.max(BARELY, gain) : keys ? Math.max(BARELY * Math.min(1, seconds / LONGEST), gain) : Math.max(BARELY, gain * rate);
    return { score: made * (names.join() === 'points' ? usual : 1) / (1 + cost), unit, size: gains.seconds !== undefined || bout || !gain ? null : gains.aim ?? gain * rate,
      aspects: { ...losses, ...(gains.seconds === undefined && { gain: gain > 0 ? 1 : 0 }), ...(shots && { missed: Math.min(1, of('misses') / shots) }), ...(aimed && { off: Math.max(0, 1 - of('onTarget') / of('aiming')) }) } };
  }

  // Counts what a target loses, and remembers which gains this game shows at all. A bar that fills up is another target, or one that recovered.
  // With another number in targetBarOf it is another target for sure, and the bars of two targets do not say what either of them lost.
  notices(now, last) {
    const { targetBar: bar, targetBarOf: whose } = now, shows = this.saved.shows ?? {};
    if (typeof bar === 'number') { if (whose !== this.barOf) this.bar = null; this.barOf = whose; }
    now.dealt = last?.dealt ?? 0;
    if (typeof bar !== 'number') this.bar = null;
    else {
      const drop = (this.bar ?? bar) - bar;
      if (drop > 2 && drop <= SWITCHED) now.dealt += drop / 100;
      // Smaller changes add up until they are more than a reading that is a little off.
      if (Math.abs(drop) > 2 || this.bar === null || this.bar === undefined) this.bar = bar;
    }
    const bout = BOUT.some((name) => now[name] > 0);
    if (now.falls && !shows.falls || now.dealt && !shows.dealt || brought(now) && !shows.effects || bout && !shows.bout) this.saved.shows = { ...shows, ...(now.falls && { falls: true }), ...(now.dealt && { dealt: true }), ...(brought(now) && { effects: true }), ...(bout && { bout: true }) };
    return now;
  }

  // ---- Ways that were tried ----

  // Adds up how the way that plays now does, over all its rounds. Each round counts from zero again.
  goes(now, last) {
    const went = this.went ??= { seconds: 0 };
    went.seconds += last ? Math.max(0, now.tick - last.tick) / RATE : 0;
    for (const name of [...BOUT, 'falls']) if (Number.isFinite(now[name])) went[name] = (went[name] ?? 0) + since(last?.[name], now[name]);
  }

  // Another way to play takes over, or the play has ended. way: the one until now, see wayOf in playing.cjs. The same one again only counts on.
  planned(way) {
    const { went, saved } = this, plans = saved.plans ?? [], had = plans.find((one) => one.way === way);
    this.went = null;
    if (this.forgotten || !way || !(went?.seconds >= PLAN_TIME)) return;
    const all = { way, at: Date.now() };
    for (const name of ['seconds', ...BOUT, 'falls']) if (Number.isFinite(went[name]) || had?.[name] !== undefined) all[name] = round((had?.[name] ?? 0) + (went[name] ?? 0));
    saved.plans = [...plans.filter((one) => one !== had), all].slice(-PLANS);
    this.owner.save();
  }

  // The last ways that were tried in this game, in words for the AI. least: says nothing before so many of them did not help.
  triedBefore(least = 0) {
    const plans = this.owner.sameGame(this.saved).flatMap((one) => one.plans ?? []).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    return plans.filter(inVain).length < least ? '' : triedWords(plans.slice(-PLANS_TOLD));
  }

  async watch() {
    for (; this.live; await this.wait(400)) {
      const state = await this.native.request('playing').catch(() => null);
      if (!state || !this.live) continue;
      // Nothing that is read or counted meanwhile belongs to the round, and the stretch goes on afterwards.
      if (this.isAway(!!state.resting?.startsWith?.('away: '))) continue;
      // A play that ends with an error must not lose what it found out.
      if (state.learned && this.tick() - (this.sawAt ?? 0) > 5 * RATE) { this.sawAt = this.tick(); this.saw(state.learned); }
      const { last } = this, now = this.notices({ tick: this.tick(), ...state, ...state.learned?.counts }, last);
      // A round in which the user played too says nothing about either way to play.
      if (last && now.theirs !== last.theirs) this.mixed = true;
      this.goes(now, last);
      if (now.keysDo?.length && now.tick - (this.keysAt ?? 0) > KEYS_EVERY * RATE) { this.keysAt = now.tick; this.tellKeys?.(now.keysDo); }
      await this.spend(now, last);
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

  async scored(from, to, lost, won = false) {
    this.from = null;
    const worth = this.worth(from, to, lost, won);
    if (!worth) return;
    const { saved, improver } = this, unit = improver.unit;
    // Some programs have many exercises with points of very different sizes.
    // Losses say nothing about that, and neither does a stretch without any gain.
    const before = unit === worth.unit ? saved.size ?? null : null;
    if (!this.sum && before && worth.size && Math.max(worth.size / before, before / worth.size) > OTHER_SIZE) { improver.elsewhere(); saved.size = worth.size; }
    else saved.size = before && worth.size ? before + 0.25 * (worth.size - before) : before ?? worth.size;
    const verdict = improver.tell(worth.score, worth.unit);
    this.stretched = true;
    if (unit !== improver.unit) saved.history = saved.aspects = [];
    saved.aspects = [...saved.aspects ?? [], Object.fromEntries(Object.entries(worth.aspects).map(([name, value]) => [name, round(value, 2)]))].slice(-ASPECTS);
    saved.stretches = (saved.stretches ?? 0) + 1;
    this.sum = [...this.sum ?? [], worth.score];
    if (this.sum.length === 4 || verdict) { saved.history = [...saved.history ?? [], round(mean(this.sum))].slice(-HISTORY); this.sum = []; }
    this.played += (to.tick - from.tick) / RATE;
    this.facts = { seconds: Math.round((to.tick - from.tick) / RATE), shots: to.shots, hits: to.hits, onTargetPercent: to.onTargetPercent, health: to.health, falls: to.falls ?? undefined, ...Object.fromEntries(BOUT.filter((name) => Number.isFinite(to[name])).map((name) => [name, to[name]])) };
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
    this.coaching = ask({ system: SYSTEM, text: questionFor({ name: saved.name, how: this.goal.how, dials, best, unit: wordsOf(unit), scores: saved.history ?? [], weakest: weakestOf(saved.aspects), tried: this.tried, facts: this.facts }), ...(this.loss && { image: this.loss, mime: 'image/jpeg' }) }).then((text) => {
      const advice = adviceIn(text, dials);
      if (advice && improver.suggest(advice.change, 'coach')) { saved.advice = { why: advice.why, better: null }; this.owner.save(); }
    }, () => { /* Without an answer it goes on as before. */ }).finally(() => { this.coaching = null; });
  }

  // The round is over. over: the game ended it, and not the user or the AI.
  // outcome: won, lost, or null when nothing said which. A round that only stopped counts half, because mostly that is no good sign.
  async end(over, outcome) {
    const { from, last } = this, stopped = this.tick();
    if (last?.keysDo?.length) this.tellKeys?.(last.keysDo);
    this.isAway(false);
    if (over && this.reach) { this.saved.clock = this.reach.ended(this.tick() / RATE); this.clockReader = null; }
    if (from && over && this.goal.how === 'keys') {
      await this.wait(350);
      const until = this.rests ?? this.tick();
      if (until - from.tick > RATE) await this.scored(from, { ...from, ...last, tick: until }, outcome === 'won' ? 0 : outcome === null ? 0.5 : 1, outcome === 'won').catch(() => {});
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
    await Promise.all([this.reading, this.watching, this.recording, this.counting]);
    this.keepAmounts();
    // In a fight where nobody was ever fought, such as in a menu or a lobby, there was no round.
    if (!(this.saved.shows?.bout && last?.foughtSeconds < 2)) this.saved.rounds = (this.saved.rounds ?? 0) + 1;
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
      if (this.awayAt) { start = true; await this.wait(200); continue; }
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
  // What was learned presses the keys that it was trained with, and cannot do without one of them.
  get mayPress() { return !this.never?.length || (this.game?.keys ?? []).every(allowed(this.never)); }

  who(alone) {
    if (!this.mayPress || !this.game?.model || !this.game.restart || this.mistakes >= 2 || this.hands && (this.unfit || this.pointsAndClicks)) return 'goal';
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

  // One short true sentence about what is learned in this game, for when the user asks whether it gets better.
  fact() {
    const { saved, improver } = this, { rounds = 0, fromShots, player } = saved, { tries, kept, trial } = improver, many = (count, what) => count + ' ' + what + (count === 1 ? '' : 's');
    const now = trial && Object.keys(trial.way).filter((name) => TRIED[name] && trial.way[name] !== trial.base[name]).slice(0, 2).map((name) => TRIED[name] + ' (' + trial.way[name] + ' instead of ' + trial.base[name] + ')').join(' and ');
    return 'WormDive learns this game on this PC from its own play: ' + (rounds ? many(rounds, 'round') : 'no round') + ' finished, ' + many(tries, 'change') + ' compared, ' + kept + ' kept' + (fromShots ? ', aim corrected ' + many(fromShots, 'time') : '') + (now ? ', now trying ' + now : '') + (player === 'learned' ? ', and its learned player plays' : '') + '.';
  }

  async close() {
    this.live = false;
    this.keepAmounts();
    this.owner.save();
    this.current = false;
    await this.practice?.close().catch(() => {});
    this.practice = null;
  }
}

// gains and round points are how earlier versions counted.
const UNITS = { gains: 'effects a minute', points: 'points a minute', 'round points': 'points a round', hits: 'hits a minute', aim: '% on target', seconds: 'seconds a round', effects: 'effects a minute', dealt: 'targets a minute' };
const ROUND_UNITS = { points: 'points a round', effects: 'effects a round', bout: 'hits landed a round', strikes: 'strikes a round', seconds: 'seconds a round' };
// In words for the user and the AI
function wordsOf(unit) {
  if (!unit) return '';
  const [gains, ...losses] = unit.split('-'), words = losses.includes('rounds') ? ROUND_UNITS : UNITS;
  return (gains.includes('+') ? 'gains a ' + (words === UNITS ? 'minute' : 'round') : words[gains] ?? '') + (losses.length ? ', less for losses' : '');
}

// The side of the play that costs the most, in a few words. Null when nothing stands out.
const WEAK = {
  health: (much) => 'the own health, ' + Math.round(much * 100) + '% of it lost each time', falls: (much) => 'falling down, ' + round(much) + ' times each time', rounds: (much) => 'losing the round, in ' + Math.round(much * 100) + '% of the times',
  taken: (much) => 'getting hit, ' + round(much) + ' times each time', points: () => 'losing points', gain: (much) => 'gaining anything at all, nothing in ' + Math.round((1 - much) * 100) + '% of the times', missed: (much) => 'missing, ' + Math.round(much * 100) + '% of the shots', off: (much) => 'aiming, ' + Math.round(much * 100) + '% of the time off the target',
};
function weakestOf(aspects = []) {
  let weakest = null;
  for (const name of Object.keys(WEAK)) {
    const list = aspects.map((one) => one[name]).filter(Number.isFinite), much = mean(list), cost = much * LOSSES[name];
    if (!list.length) continue;
    // A miss or a moment off the target matters less than what it leads to.
    const weight = name === 'gain' ? 1 - much : name in LOSSES ? cost / (1 + cost) : much * 0.4;
    if (weight > (weakest?.weight ?? 0.1)) weakest = { weight, words: WEAK[name](much) };
  }
  return weakest?.words ?? null;
}

function describe(saved, improver) {
  const { unit, first, now, tries, kept } = improver, count = tries + (tries === 1 ? ' change tried, ' : ' changes tried, ') + kept + ' kept' + (saved.fromShots ? ', aim corrected ' + (saved.fromShots === 1 ? 'once' : saved.fromShots + ' times') + ' from its shots' : '');
  return { text: count + (first && now && wordsOf(unit) ? ': from ' + round(first) + ' to ' + round(now) + ' ' + wordsOf(unit) : '') + (saved.player === 'learned' ? '. Its learned player does it now, because that lasts longer or gets more points' : '') };
}

// For the AI, when a number crosses its limit
const inShort = ({ name, what, value, limit }) => '“' + name + '” ' + ({ full: 'is full', low: 'is running low', up: 'went up', done: 'is complete', reached: 'has reached what you asked for' })[what] + ' (' + value + (limit === undefined ? '' : ' of ' + limit) + ').';

class PlayLearning {
  constructor({ file, native, games = null, on = () => true, onChange = () => {}, clock = 1, ask = null, coaches = () => true }) {
    // ask: one question to the AI of the user, with a picture. coaches: whether the user wants that.
    Object.assign(this, { file, native, games, on, onChange, clock, ask, coaches });
    try { this.items = JSON.parse(fs.readFileSync(file, 'utf8')).filter((one) => typeof one?.key === 'string').map(sound); } catch { this.items = []; }
    withoutFalseHits(this.items);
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
      saved = { key: original ? variant : base, counts: COUNTS, mechanics, id: Math.max(0, ...this.items.map(({ id }) => id ?? 0)) + 1, name: game.includes('/') ? front.title : front.app };
      // How a round begins and where the points stand is the same however the game is played.
      const other = this.sameGame(saved).find(({ restarts, restart, number }) => restarts?.length || restart || number);
      // The learned player only knows the picture and the keys, and both are the same here.
      if (original?.game && goal.how === 'keys') saved.game = original.game;
      if (other) Object.assign(saved, JSON.parse(JSON.stringify({ restarts: other.restarts, restart: other.restart, number: other.number ?? undefined })));
      // So are the figure, the ground, what hurts, and when a key helps.
      const found = this.sameGame(saved).reduce((all, { kept = {} }) => ({ ...Object.fromEntries(ANY_WAY.filter((name) => kept[name] !== undefined).map((name) => [name, kept[name]])), ...all }), {});
      if (Object.keys(found).length) saved.kept = JSON.parse(JSON.stringify(found));
      const amounts = this.sameGame(saved).find((one) => one.amounts)?.amounts;
      if (amounts) saved.amounts = JSON.parse(JSON.stringify(amounts));
    }
    this.items = [saved, ...this.items.filter((one) => one !== saved)].slice(0, MOST);
    const learner = this.learner({ saved, goal, window });
    if (this.opening && gameIn(this.opening.key) === gameIn(saved.key) && Date.now() < this.opening.until && this.opening.steps.some(Boolean)) learner.opened = this.opening.steps;
    this.opening = null;
    Object.defineProperty(saved, 'learner', { value: learner, enumerable: false, configurable: true, writable: true });
    return learner;
  }

  // Where something that was kept still cannot be read, only that part begins anew.
  learner(given) {
    const { saved } = given;
    try { return new Learner(this, given); } catch (error) {
      for (const part of ['improver', 'shots', 'restarts', 'number', 'mine', 'kept', 'amounts', 'game']) {
        if (saved[part] === undefined) continue;
        const had = saved[part];
        delete saved[part];
        try { return new Learner(this, given); } catch { saved[part] = had; }
      }
      throw error;
    }
  }

  view() {
    return { on: this.on(), items: this.items.filter(({ improver, stretches, kept }) => improver && (stretches || kept)).map(({ id, name, improver, rounds = 0, history = [], player, fromShots, advice, amounts }) => ({
      id, name, rounds, history, unit: wordsOf(improver.unit), advice: advice?.why ? { why: advice.why, better: advice.better } : null, text: describe({ player, fromShots }, improver).text + numbersIn(amounts), versions: improver.versions.length })) };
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
    if (gone?.length) { this.dropViews({ key: gone[0] + '||' }); for (const one of this.sameGame({ key: gone[0] + '||' })) delete one.amounts; }
    this.items = id === undefined ? [] : this.items.filter((one) => one.id !== id);
    this.save();
    return gone;
  }
}

// What is known about the numbers of a game, for the list that the user sees
function numbersIn({ amounts = [], costs = [] } = {}) {
  const names = (Array.isArray(amounts) ? amounts : []).map(({ name }) => name), prices = (Array.isArray(costs) ? costs : []).map(({ ability, of, much }) => ability + ' costs ' + much + ' ' + of);
  return names.length || prices.length ? '. Numbers it knows: ' + [...names, ...prices].join(', ') : '';
}

const dialsIn = (saved) => Object.fromEntries(Object.keys(saved?.best ?? {}).filter((name) => DIALS[name]).map((name) => [name, DIALS[name]]));

module.exports = { modeOf, PlayLearning, dialsFor, DIALS, mechanicsOf, weakestOf, wordsOf };
