const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { Improver } = require('./improve.cjs');
const { gameOf } = require('./game-setups.cjs');
const { GameReader, linesOf, numbersFrom, valuesAt, gainsOf, pointsAmong } = require('./game-words.cjs');

// Gets better at a game by playing it. Every stretch of play is scored, by the points on the screen where there are any, and otherwise by
// hits, aim, or how long a round lasts. Small changes to how it plays are tried in turns with the best way so far, and stay if they do better.
// The game is not asked for anything, and neither is the AI.
const DIALS = {
  ahead: { least: -60, most: 120, step: 20, start: 0 }, near: { least: 0.4, most: 1.5, step: 0.2, start: 1 }, pause: { least: 0, most: 400, step: 40, start: 0 },
  room: { least: 0.05, most: 2, step: 0.2, start: 0.4 }, calm: { least: 0.05, most: 3, step: 0.3, start: 0.5 }, early: { least: -150, most: 250, step: 30, start: 0 },
};
const RATE = 30, STRETCH = 10, LONGEST = 40, LOOKS = 40, MOST = 80, ROUNDS_KEPT = 12, TURN = 90, HISTORY = 120;

const dialsFor = ({ how, fire, keys = {}, avoid = [] }) => {
  const names = how !== 'keys' ? ['ahead', ...(fire === 'none' ? [] : ['near']), ...(fire === 'tap' ? ['pause'] : [])] : [...(keys.quick && avoid.length ? ['early'] : []), ...(Object.keys(keys).some((key) => key !== 'quick') ? [...(avoid.length ? ['room'] : []), 'calm'] : [])];
  return Object.fromEntries(names.map((name) => [name, DIALS[name]]));
};

const round = (value, places = 1) => Math.round(value * 10 ** places) / 10 ** places;
const mean = (list) => list.reduce((sum, value) => sum + value, 0) / (list.length || 1);

// One play, from the first round to the last.
class Learner {
  constructor(owner, { saved, goal, window }) {
    Object.assign(this, { owner, saved, goal, window, native: owner.native, improver: new Improver(dialsFor(goal), saved.improver), live: false, current: true, number: saved.number ?? null, readings: [], looked: 0, unread: 0, from: null, mine: [], began: performance.now() });
    // Two ways to play that are worth something together: by the goal, and by what was learned from the rounds.
    this.game = goal.how === 'keys' && saved.game ? owner.games?.items.get(saved.game) ?? null : null;
  }

  style() { return this.improver.next(); }
  // In moments of a thirtieth of a second. clock: how much faster everything goes in a test.
  tick() { return Math.round((performance.now() - this.began) * this.owner.clock * RATE / 1000); }
  wait(time) { return delay(time / this.owner.clock); }

  // A round begins. It is followed until done, beside the play.
  begin() {
    Object.assign(this, { live: true, over: false, from: null, rests: null, started: this.tick() });
    if (this.goal.how === 'keys' && this.owner.games && !this.game?.model) this.parts ??= [];
    this.reading = this.read().catch(() => {});
    if (this.goal.how === 'keys') this.recording = this.record().catch(() => {});
    this.watching = this.watch().catch(() => {});
  }

  // Words are only needed as long as the learned player does not know yet when a round is over.
  get needsWords() { return !!this.parts && !this.game?.model; }

  async read() {
    let reader = null;
    while (this.live && (this.number || this.needsWords || this.looked < LOOKS)) {
      const began = performance.now(), at = this.tick(), part = this.parts?.length ?? 0;
      try {
        if (this.number && !this.needsWords) {
          reader ??= new GameReader(this.native, { number: this.number });
          const values = valuesAt(await reader.lines(this.window.handle, reader.numberArea), this.number);
          if (values.length) this.readings.push({ at, values });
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
      await this.wait(Math.max(this.number && !this.needsWords ? 400 : 700, (performance.now() - began) * 2));
    }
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
    if (this.goal.how === 'keys') return points === null ? { score: Math.min(LONGEST, seconds), unit: 'seconds' } : { score: points, unit: 'round points' };
    if (points !== null) return { score: points * 60 / seconds, unit: 'points' };
    const of = (name) => (to[name] ?? 0) - (from[name] ?? 0), { fire } = this.goal;
    if (fire === 'tap') return of('shots') ? { score: (of('hits') - 0.3 * of('misses')) * 60 / seconds, unit: 'hits' } : null;
    return of('aiming') > seconds * 250 ? { score: of('onTarget') * 100 / of('aiming'), unit: 'aim' } : null;
  }

  async watch() {
    for (; this.live; await this.wait(400)) {
      const state = await this.native.request('playing').catch(() => null);
      if (!state || !this.live) continue;
      const now = { tick: this.tick(), ...state, ...state.learned?.counts };
      // Whatever was not played by it says nothing: a replay, the user at the mouse, or a view that is being looked for.
      // A round may be over when the hands rest. Then it counts up to there.
      if (state.resting && this.goal.how === 'keys' && this.from) { this.rests = now.tick - Math.round((now.rested ?? 0) * RATE / 1000); continue; }
      if (this.rests || state.resting || state.lookingAround || this.from && now.theirs !== this.from.theirs) { this.from = this.rests = null; continue; }
      this.from ??= now;
      const seconds = (now.tick - this.from.tick) / RATE;
      if (this.goal.how === 'keys') {
        if ((now.lostRounds ?? 0) > (this.from.lostRounds ?? 0)) await this.scored(this.from, now, true);
        else if (seconds >= LONGEST) await this.scored(this.from, now, false);
      } else if (seconds >= STRETCH) await this.scored(this.from, now, false);
    }
  }

  async scored(from, to, lost) {
    this.from = null;
    const worth = this.worth(from, to);
    if (!worth) return;
    const { saved, improver } = this, unit = improver.unit, verdict = improver.tell(worth.score, worth.unit);
    if (this.goal.how === 'keys' && lost !== null) this.mine = [...this.mine, { seconds: (to.tick - from.tick) / RATE, points: worth.unit === 'round points' ? worth.score : null }].slice(-ROUNDS_KEPT);
    if (unit !== improver.unit) saved.history = [];
    saved.stretches = (saved.stretches ?? 0) + 1;
    this.sum = [...this.sum ?? [], worth.score];
    if (this.sum.length === 4 || verdict) { saved.history = [...saved.history ?? [], round(mean(this.sum))].slice(-HISTORY); this.sum = []; }
    if (verdict) this.owner.save();
    // The next stretch, with the change or without it.
    await this.native.request('playStyle', { style: improver.next() }).catch(() => {});
    await this.wait(300);
  }

  // The round is over. over: the game ended it, and not the user or the AI.
  async end(over) {
    const from = this.from;
    if (from && over && this.goal.how === 'keys') {
      await this.wait(350);
      const until = this.rests ?? this.tick();
      if (until - from.tick > RATE) await this.scored(from, { ...from, tick: until }, true).catch(() => {});
    }
    // The picture of the end belongs to what is learned from.
    if (over && this.parts) { (this.ends ??= []).push(this.parts.length); this.over = true; await this.wait(1500); }
    this.live = false;
    await Promise.all([this.reading, this.watching, this.recording]);
    this.saved.rounds = (this.saved.rounds ?? 0) + 1;
    this.owner.save();
  }

  // ---- The learned player, for games with keys ----

  // Small gray pictures with the keys that were down, whether WormDive pressed them or the user.
  async record() {
    const { games } = this.owner;
    if (!games || this.game?.model) return;
    const { shape, fields, moment } = games.shapeFor(this.window, this.session);
    this.shape = shape;
    for (let next = performance.now(), start = true; this.live && this.parts.length < 600 * RATE;) {
      const seen = await this.native.request('glance', { ...fields, keys: this.keyNames(), clicks: true }).catch(() => null);
      if (seen?.held) { this.parts.push(moment(seen, start, this.keyNames())); start = false; }
      else start = true;
      next = Math.max(next + 1000 / RATE, performance.now());
      await this.wait(Math.max(1, next - performance.now()));
    }
  }

  keyNames() { return this.keyed ??= [...new Set([...Object.values(this.goal.keys ?? {}).flat(), 'Space', 'Return'])]; }

  // Once enough rounds were seen, a small net learns from them beside the play. Nothing waits for it.
  teach() {
    const { games } = this.owner, ends = this.ends ?? [];
    if (!games || this.teaching || this.game?.model || ends.length < 3 || (this.parts?.length ?? 0) < 60 * RATE || ends.length === this.taughtAt) return;
    this.taughtAt = ends.length;
    this.teaching = games.fromPlay({ window: this.window, shape: this.shape, keys: this.keyNames(), parts: this.parts, ends, words: this.readings.filter(({ lines }) => lines).map(({ part, lines }) => ({ at: part, lines })), restart: this.saved.restart, had: this.game })
      .then((game) => { if (game) { this.game = game; this.saved.game = game.id; this.parts = null; for (const one of this.readings) delete one.lines; this.owner.save(); } }, () => { /* More rounds may show what is missing. */ })
      .finally(() => { this.teaching = null; });
  }

  // How long or how well a round goes by the goal, in what the learned player is measured in.
  usual() {
    const points = this.game?.unit === 'points', list = this.mine.map((one) => points ? one.points : one.seconds).filter((value) => value !== null);
    return list.length < 3 ? null : mean(list);
  }

  // Who plays next: 'goal' or 'learned'. alone: only one round is played, so it is no time to try.
  who(alone) {
    if (!this.game?.model || !this.game.restart) return 'goal';
    const mine = this.usual(), theirs = this.game.score, { turns = 0 } = this.saved;
    if (mine !== null && theirs !== undefined) this.saved.player = theirs > mine * 1.1 ? 'learned' : 'goal';
    const better = this.saved.player === 'learned';
    if (alone) return better ? 'learned' : 'goal';
    if (mine === null) return 'goal';
    // It is given up when it does not come near after a long time.
    if (!better && turns > 20 && theirs < mine * 0.5) return 'goal';
    this.turn = (this.turn ?? 0) + 1;
    return better ? this.turn % 5 ? 'learned' : 'goal' : this.turn % 4 === 3 ? 'learned' : 'goal';
  }

  // The learned player plays for a while and learns from each round. alone: one round, as well as it can.
  async play(session, signal, alone) {
    const { games } = this.owner;
    if (alone) return games.once(this.game, session, signal);
    this.practice ??= await games.practicing(this.game, session, signal);
    this.saved.turns = (this.saved.turns ?? 0) + 1;
    const result = await this.practice.turn(TURN);
    this.owner.save();
    return result;
  }

  // In a few words, for the AI and the user. Null when there is nothing to say yet.
  told() { return this.improver.tries || this.saved.player === 'learned' ? describe(this.saved, this.improver) : null; }

  async close() {
    this.live = false;
    this.owner.save();
    this.current = false;
    await this.practice?.close().catch(() => {});
    this.practice = null;
  }
}

const UNITS = { points: 'points a minute', 'round points': 'points a round', hits: 'hits a minute', aim: '% on target', seconds: 'seconds a round' };
function describe(saved, improver) {
  const { unit, first, now, tries, kept } = improver, count = tries + (tries === 1 ? ' change tried, ' : ' changes tried, ') + kept + ' kept';
  return { text: count + (first && now && UNITS[unit] ? ': from ' + round(first) + ' to ' + round(now) + ' ' + UNITS[unit] : '') + (saved.player === 'learned' ? '. Its learned player does it now, because that lasts longer or gets more points' : '') };
}

class PlayLearning {
  constructor({ file, native, games = null, on = () => true, onChange = () => {}, clock = 1 }) {
    Object.assign(this, { file, native, games, on, onChange, clock });
    try { this.items = JSON.parse(fs.readFileSync(file, 'utf8')).filter((one) => typeof one?.key === 'string'); } catch { this.items = []; }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    for (const one of this.items) if (one.learner?.current) one.improver = one.learner.improver.state();
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.items), { mode: 0o600 });
    fs.renameSync(this.file + '.tmp', this.file);
    this.onChange();
  }

  // Null when learning is off or the window is gone.
  async begin(front, goal) {
    const game = gameOf(front);
    if (!this.on() || !game) return null;
    const list = await this.native.request('findWindows', { query: '' }), window = (Array.isArray(list) ? list : list?.matches ?? []).find(({ handle }) => handle === front.foreground);
    if (!window?.area) return null;
    const key = [game, goal.how, goal.how === 'keys' ? Object.keys(goal.keys ?? {}).sort().join() : goal.fire].join('|');
    let saved = this.items.find((one) => one.key === key);
    if (!saved) saved = { key, id: Math.max(0, ...this.items.map(({ id }) => id ?? 0)) + 1, name: game.includes('/') ? front.title : front.app };
    this.items = [saved, ...this.items.filter((one) => one !== saved)].slice(0, MOST);
    const learner = new Learner(this, { saved, goal, window });
    Object.defineProperty(saved, 'learner', { value: learner, enumerable: false, configurable: true, writable: true });
    return learner;
  }

  view() {
    return { on: this.on(), items: this.items.filter(({ improver, stretches }) => improver && stretches).map(({ id, name, improver, rounds = 0, history = [], player }) => ({
      id, name, rounds, history, unit: UNITS[improver.unit] ?? '', text: describe({ player }, improver).text, versions: improver.versions.length })) };
  }

  back(id) {
    const saved = this.items.find((one) => one.id === id), improver = saved && (saved.learner?.current ? saved.learner.improver : new Improver(dialsIn(saved.improver), saved.improver));
    if (!improver?.back()) throw new Error('There is no earlier version.');
    saved.improver = improver.state();
    this.save();
  }

  remove(id) { this.items = id === undefined ? [] : this.items.filter((one) => one.id !== id); this.save(); }
}

const dialsIn = (saved) => Object.fromEntries(Object.keys(saved?.best ?? {}).filter((name) => DIALS[name]).map((name) => [name, DIALS[name]]));

module.exports = { PlayLearning, dialsFor, DIALS };
