// Gets better at anything that can be done again and again and gives a number for how well it went. It tries one small change at a time,
// takes turns between the best way so far and the changed one, and keeps the change only if it does better by more than luck explains.
// Nothing here knows games. dials: { name: { least, most, step, start } }.
// FUTILE: after so many of each, one that is no better so far is dropped, because the time is better spent on the next.
const LEAST = 3, FUTILE = 5, MOST = 8, KEPT = 12, CHECK = 6;
// RESTARTS: how often a change from outside may begin a comparison again before it has to wait for the end of one.
// MOVES: how many changes from outside are taken over before one comparison has to end. Small ones that come faster than a score does would
// otherwise wander back and forth for ever, and nothing would show whether they help.
const RESTARTS = 2, REFUSED = 10, MOVES = 6;

const mean = (list) => list.reduce((sum, value) => sum + value, 0) / (list.length || 1);
const spread = (list) => { const middle = mean(list); return list.length < 2 ? 0 : list.reduce((sum, value) => sum + (value - middle) ** 2, 0) / (list.length - 1); };

// How sure it is that the second list is better, in standard errors.
function surer(before, after) {
  // A few equal results in a row are no proof that nothing ever varies.
  const floor = (0.04 * Math.max(Math.abs(mean(before)), Math.abs(mean(after)), 1e-9)) ** 2, both = Math.max(floor, (spread(before) * (before.length - 1) + spread(after) * (after.length - 1)) / Math.max(1, before.length + after.length - 2));
  return (mean(after) - mean(before)) / Math.sqrt(both * (1 / before.length + 1 / after.length));
}

const numbers = (list) => (Array.isArray(list) ? list : []).filter(Number.isFinite).slice(-MOST);

const without = (source, names) => Object.fromEntries(Object.entries(source ?? {}).filter(([name]) => !names.includes(name)));

class Improver {
  // hint: what did well for something similar. It is only tried first, and has to prove itself like everything else.
  // skip: says which dials need no trying now, and which changes are not worth it, as skip(name, value).
  constructor(dials, saved = null, { hint = null, skip = () => false } = {}) {
    Object.assign(this, { dials, names: Object.keys(dials), skip, asked: [] });
    const start = Object.fromEntries(this.names.map((name) => [name, dials[name].start]));
    const known = (way) => Object.fromEntries(this.names.map((name) => [name, Number.isFinite(way?.[name]) ? this.within(name, way[name]) : start[name]]));
    // A dial that cannot be used this time, such as backing off where no health bar is known now, keeps what it had learned.
    this.spare = { best: without(saved?.best, this.names), steps: without(saved?.steps, this.names) };
    this.best = known(saved?.best);
    this.versions = (Array.isArray(saved?.versions) ? saved.versions : []).slice(-KEPT).map(({ way, score }) => ({ way: known(way), score: Number.isFinite(score) ? score : null }));
    this.steps = Object.fromEntries(this.names.map((name) => [name, { size: Number(saved?.steps?.[name]?.size) || dials[name].step, way: saved?.steps?.[name]?.way === -1 ? -1 : 1 }]));
    Object.assign(this, { at: saved?.at ?? 0, tries: saved?.tries ?? 0, kept: saved?.kept ?? 0, unit: saved?.unit ?? null, first: saved?.first ?? null, now: saved?.now ?? null, noise: saved?.noise ?? null, trial: null, turn: 0, flipped: false });
    // recent: the last scores of the best way. proof: a change that was taken over from outside and still has to show that it does no harm.
    // refused: such changes that did harm. others: where the comparison stood in another unit.
    Object.assign(this, { recent: numbers(saved?.recent), proof: this.proofFrom(saved?.proof), refused: { ...saved?.refused }, others: { ...saved?.others }, dropped: saved?.dropped ?? 0, checked: saved?.checked ?? null });
    // A game is often played for one round at a time. A comparison that began again with each play would never end.
    this.resume(saved);
    for (const one of Array.isArray(saved?.asked) ? saved.asked : []) if (one?.way) this.suggest(one.way, one.from);
    if (hint && !saved?.tries && !this.trial && !this.asked.length) this.suggest(hint, 'similar');
  }

  same(a, b) { return this.names.every((name) => a[name] === b[name]); }

  // Goes on with a comparison that was saved, if it still compares with the best way so far.
  resume(saved) {
    // What was compared with a dial that is new since then was played with its usual value.
    const full = (way) => way && { ...Object.fromEntries(this.names.map((name) => [name, this.best[name]])), ...way };
    const trial = saved?.trial && { ...saved.trial, way: full(saved.trial.way), base: full(saved.trial.base) }, whole = (way) => way && this.names.every((name) => Number.isFinite(way[name]));
    if (!whole(trial?.way) || !whole(trial.base) || !this.same(trial.base, this.best) || trial.name && !this.names.includes(trial.name)) return;
    const way = Object.fromEntries(this.names.map((name) => [name, this.within(name, trial.way[name])]));
    if (this.same(way, this.best)) return;
    this.trial = { ...trial, way, base: { ...this.best }, before: numbers(trial.before), after: numbers(trial.after) };
    this.turn = Number.isInteger(saved.turn) && saved.turn >= 0 ? saved.turn : 0;
  }

  proofFrom(saved) {
    const was = Object.fromEntries(Object.entries(saved?.was ?? {}).filter(([name, value]) => this.names.includes(name) && Number.isFinite(value)));
    return Object.keys(was).length ? { was, before: numbers(saved.before), after: numbers(saved.after) } : null;
  }

  // Something to try next, from somebody who may know better. from: who that is.
  suggest(way, from) {
    const whole = Object.fromEntries(this.names.map((name) => [name, Number.isFinite(way[name]) ? this.within(name, way[name]) : this.best[name]]));
    if (this.names.every((name) => whole[name] === this.best[name]) || this.asked.length >= 3) return false;
    this.asked.push({ way: Object.fromEntries(this.names.filter((name) => whole[name] !== this.best[name]).map((name) => [name, whole[name]])), from });
    return true;
  }

  // Known from elsewhere to be right, so it is used at once. Whether it really does no harm is looked at afterwards, against what was there
  // before the first of several such changes, because many small ones can lead far away. False when nothing changes now.
  set(change) {
    const way = { ...this.best };
    for (const [name, value] of Object.entries(change)) if (this.names.includes(name) && !this.refuses(name, value)) way[name] = this.within(name, value);
    if (this.same(way, this.best)) return false;
    // Each change begins the running comparison again. If they never end, nothing would ever be compared.
    if (this.moves >= MOVES) return false;
    this.moves = (this.moves ?? 0) + 1;
    const scored = !!this.trial && this.trial.before.length + this.trial.after.length > 0;
    if (scored && this.dropped >= RESTARTS) return false;
    if (scored) this.dropped++;
    if (!this.proof) {
      this.versions = [...this.versions, { way: this.best, score: this.recent.length ? mean(this.recent) : this.now }].slice(-KEPT);
      this.proof = { was: {}, before: this.recent, after: [] };
    }
    for (const name of this.names) if (way[name] !== this.best[name]) this.proof.was[name] ??= this.best[name];
    this.proof.after = [];
    this.recent = [];
    this.best = way;
    // Scores from before cannot be compared with those from now on. Good advice waits for its turn.
    if (this.trial?.from) this.asked.unshift({ way: this.trial.asked, from: this.trial.from });
    if (this.trial?.back) this.checked = null;
    Object.assign(this, { trial: null, turn: 0 });
    return true;
  }

  // What did harm is not taken over again for a while, and neither is more of it.
  refuses(name, value) {
    const known = this.refused[name];
    if (!known || this.tries >= known.tries + REFUSED) return false;
    return Math.sign(value - this.best[name]) === Math.sign(known.value - this.best[name]);
  }

  within(name, value) { const { least, most } = this.dials[name]; return Math.round(Math.max(least, Math.min(most, value)) * 1000) / 1000; }

  // The next change to try. Now and then that is an earlier version, because a lucky one may have taken its place.
  propose() { const trial = this.proposed(); return trial && { ...trial, base: { ...this.best }, before: [], after: [] }; }

  proposed() {
    const { proof } = this;
    // The way without the changes from outside is only played again when nothing speaks for them yet.
    if (proof?.before.length >= 2 && proof.after.length >= 2) {
      if (surer(proof.before, proof.after) <= 0) return { way: { ...this.best, ...proof.was }, undo: true };
      this.proof = null;
    }
    const asked = this.asked.shift();
    if (asked) return { way: { ...this.best, ...asked.way }, asked: asked.way, from: asked.from };
    if (proof && this.proof && proof.before.length < 2) return { way: { ...this.best, ...proof.was }, undo: true };
    const last = this.versions.at(-1);
    if (last && this.tries && this.tries % CHECK === 0 && this.checked !== this.tries) { this.checked = this.tries; if (!this.same(last.way, this.best)) return { way: { ...last.way }, back: true }; }
    for (let i = 0; i < this.names.length * 2; i++) {
      const name = this.names[this.at % this.names.length], step = this.steps[name], value = this.within(name, this.best[name] + step.way * step.size);
      if (this.skip(name)) { this.at++; this.flipped = false; continue; }
      if (Math.abs(value - this.best[name]) > this.dials[name].step * 0.1 && !this.skip(name, value)) return { way: { ...this.best, [name]: value }, name };
      this.turned(name);
    }
    return null;
  }

  // The other direction first, then the next dial with smaller steps, so that it settles.
  turned(name) {
    const step = this.steps[name];
    step.way = -step.way;
    if (!this.flipped) { this.flipped = true; return; }
    this.flipped = false;
    step.size = Math.max(this.dials[name].step * 0.25, step.size * 0.6);
    this.at++;
  }

  // Whether what was seen so far of a try is so bad that the rest of it can be saved.
  hopeless(score) {
    const { before = [], after = [] } = this.trial ?? {};
    if (!this.trying || !before.length || this.noise === null) return false;
    const usual = mean(before);
    return (usual - mean([...after, score])) / Math.max(1e-9, Math.abs(usual) * Math.max(0.05, this.noise) * Math.sqrt(1 / before.length + 1 / (after.length + 1))) > 2.2;
  }

  // How to do it the next time.
  next() {
    this.trial ??= this.propose();
    // A, B, B, A: what changes slowly, such as a game that gets harder, weighs on both alike.
    this.trying = !!this.trial && [false, true, true, false][this.turn % 4];
    return this.trying ? this.trial.way : this.best;
  }

  // It goes on somewhere where scores are of another size, such as another exercise or level. Scores from before say nothing about it, but what
  // did better until now stays.
  elsewhere() {
    Object.assign(this, { turn: 0, recent: [], first: null, now: null });
    if (this.trial) Object.assign(this.trial, { before: [], after: [] });
    if (this.proof) Object.assign(this.proof, { before: [], after: [] });
  }

  // Another unit cannot be compared. The comparison in the old one waits, because a number on the screen can be gone for a while.
  counts(unit) {
    const { first, now, noise, trial, turn, recent, unit: before } = this, other = this.others[unit];
    if (before !== null) this.others[before] = { first, now, noise, trial: trial?.from ? null : trial, turn, recent, best: { ...this.best } };
    delete this.others[unit];
    const fits = !!other?.best && this.same(other.best, this.best);
    Object.assign(this, { unit, trial: null, turn: 0, first: other?.first ?? null, now: other?.now ?? null, noise: other?.noise ?? noise, recent: fits ? numbers(other.recent) : [], versions: this.versions.map((one) => ({ ...one, score: null })) });
    if (this.proof) Object.assign(this.proof, { before: [], after: [] });
    if (trial?.from) this.asked.unshift({ way: trial.asked, from: trial.from });
    if (fits) this.resume(other);
  }

  // How well it went. unit: what the number counts.
  tell(score, unit = null) {
    if (!Number.isFinite(score)) return null;
    if (unit !== this.unit) { this.counts(unit); return null; }
    this.turn++;
    if (!this.trial || !this.trying) {
      this.recent = [...this.recent, score].slice(-MOST);
      this.now = mean(this.recent);
      if (this.proof) this.proof.after = [...this.proof.after, score].slice(-MOST);
    }
    if (!this.trial) return null;
    this.trial[this.trying ? 'after' : 'before'].push(score);
    const { before, after, name, back, from, undo } = this.trial;
    // How much it varies by itself is known from before, so one very bad try is enough to drop it.
    const awful = this.trying && this.hopeless(mean(after));
    if (!awful && (before.length < 2 || after.length < 2)) return null;
    if (this.first === null) this.first = mean(before);
    const sure = surer(before, after), enough = Math.min(before.length, after.length);
    const better = enough >= LEAST && sure > 1.7 || enough >= MOST && sure > 1, worse = awful || sure < -1 || enough >= FUTILE && sure < 0.2 || enough >= MOST;
    if (!better && !worse) return null;
    if (before.length > 1 && after.length > 1) { const own = Math.sqrt((spread(before) + spread(after)) / 2) / Math.max(1e-9, Math.abs(mean([...before, ...after]))); this.noise = this.noise === null ? own : this.noise + 0.25 * (own - this.noise); }
    this.last = { way: this.trial.way, from: from ?? null, better };
    this.tries++;
    this.dropped = this.moves = 0;
    this.now = mean(better ? after : before);
    if (better) this.recent = after.slice(-MOST);
    if (undo) {
      if (better) {
        for (const key of Object.keys(this.proof?.was ?? {})) this.refused[key] = { value: this.best[key], tries: this.tries };
        this.best = this.trial.way;
        this.versions = this.versions.filter(({ way }) => !this.same(way, this.best));
      }
      this.proof = null;
    } else if (better) {
      if (this.proof) this.proof.after = [];
      if (back) { this.versions.pop(); this.proof = null; }
      else this.versions = [...this.versions, { way: this.best, score: mean(before) }].slice(-KEPT);
      this.best = this.trial.way;
      this.kept++;
      if (name) { this.flipped = false; delete this.refused[name]; this.steps[name].size = Math.min((this.dials[name].most - this.dials[name].least) / 2, this.steps[name].size * 1.5); }
    } else if (name) this.turned(name);
    Object.assign(this, { trial: null, turn: 0 });
    return better ? 'better' : 'worse';
  }

  // What the user asks for when it got worse in their eyes.
  back() {
    const last = this.versions.pop();
    if (!last) return false;
    // What came from outside must not come right back either.
    for (const name of this.names) if (last.way[name] !== this.best[name]) this.refused[name] = { value: this.best[name], tries: this.tries };
    Object.assign(this, { best: last.way, now: last.score || null, trial: null, turn: 0, proof: null, recent: [] });
    return true;
  }

  state() {
    const { spare, versions, at, tries, kept, unit, first, now, noise, trial, turn, recent, proof, refused, others, dropped, checked, asked } = this;
    return { best: { ...spare.best, ...this.best }, versions, steps: { ...spare.steps, ...this.steps }, at, tries, kept, unit, first, now, noise, trial, turn, recent, proof, refused, others, dropped, checked, asked };
  }
}

module.exports = { Improver, surer };
