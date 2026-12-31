// Gets better at anything that can be done again and again and gives a number for how well it went. It tries one small change at a time,
// takes turns between the best way so far and the changed one, and keeps the change only if it does better by more than luck explains.
// Nothing here knows games. dials: { name: { least, most, step, start } }.
const LEAST = 3, MOST = 8, KEPT = 12, CHECK = 6;

const mean = (list) => list.reduce((sum, value) => sum + value, 0) / (list.length || 1);
const spread = (list) => { const middle = mean(list); return list.length < 2 ? 0 : list.reduce((sum, value) => sum + (value - middle) ** 2, 0) / (list.length - 1); };

// How sure it is that the second list is better, in standard errors.
function surer(before, after) {
  // A few equal results in a row are no proof that nothing ever varies.
  const floor = (0.04 * Math.max(Math.abs(mean(before)), Math.abs(mean(after)), 1e-9)) ** 2, both = Math.max(floor, (spread(before) * (before.length - 1) + spread(after) * (after.length - 1)) / Math.max(1, before.length + after.length - 2));
  return (mean(after) - mean(before)) / Math.sqrt(both * (1 / before.length + 1 / after.length));
}

class Improver {
  // hint: what did well for something similar. It is only tried first, and has to prove itself like everything else.
  // skip: says which dials need no trying now, and which changes are not worth it, as skip(name, value).
  constructor(dials, saved = null, { hint = null, skip = () => false } = {}) {
    Object.assign(this, { dials, names: Object.keys(dials), skip, asked: [] });
    const start = Object.fromEntries(this.names.map((name) => [name, dials[name].start]));
    const known = (way) => Object.fromEntries(this.names.map((name) => [name, Number.isFinite(way?.[name]) ? this.within(name, way[name]) : start[name]]));
    this.best = known(saved?.best);
    this.versions = (Array.isArray(saved?.versions) ? saved.versions : []).slice(-KEPT).map(({ way, score }) => ({ way: known(way), score: Number(score) || 0 }));
    this.steps = Object.fromEntries(this.names.map((name) => [name, { size: Number(saved?.steps?.[name]?.size) || dials[name].step, way: saved?.steps?.[name]?.way === -1 ? -1 : 1 }]));
    Object.assign(this, { at: saved?.at ?? 0, tries: saved?.tries ?? 0, kept: saved?.kept ?? 0, unit: saved?.unit ?? null, first: saved?.first ?? null, now: saved?.now ?? null, noise: saved?.noise ?? null, trial: null, turn: 0, flipped: false });
    if (hint && !saved?.tries) this.suggest(hint, 'similar');
  }

  // Something to try next, from somebody who may know better. from: who that is.
  suggest(way, from) {
    const whole = Object.fromEntries(this.names.map((name) => [name, Number.isFinite(way[name]) ? this.within(name, way[name]) : this.best[name]]));
    if (this.names.every((name) => whole[name] === this.best[name]) || this.asked.length >= 3) return false;
    this.asked.push({ way: Object.fromEntries(this.names.filter((name) => whole[name] !== this.best[name]).map((name) => [name, whole[name]])), from });
    return true;
  }

  // Known from elsewhere to be right, so it is not tried first. What runs is compared again from here.
  set(change) {
    const way = { ...this.best };
    for (const [name, value] of Object.entries(change)) if (this.names.includes(name)) way[name] = this.within(name, value);
    if (this.names.every((name) => way[name] === this.best[name])) return false;
    this.versions = [...this.versions, { way: this.best, score: this.now ?? 0 }].slice(-KEPT);
    this.best = way;
    // Scores from before cannot be compared with those from now on. Good advice waits for its turn.
    if (this.trial?.from) this.asked.unshift({ way: this.trial.asked, from: this.trial.from });
    Object.assign(this, { trial: null, turn: 0 });
    return true;
  }

  within(name, value) { const { least, most } = this.dials[name]; return Math.round(Math.max(least, Math.min(most, value)) * 1000) / 1000; }

  // The next change to try. Now and then that is an earlier version, because a lucky one may have taken its place.
  propose() {
    const asked = this.asked.shift();
    if (asked) return { way: { ...this.best, ...asked.way }, asked: asked.way, from: asked.from, before: [], after: [] };
    const last = this.versions.at(-1);
    if (last && this.tries && this.tries % CHECK === 0 && this.checked !== this.tries) { this.checked = this.tries; return { way: { ...last.way }, before: [], after: [], back: true }; }
    for (let i = 0; i < this.names.length * 2; i++) {
      const name = this.names[this.at % this.names.length], step = this.steps[name], value = this.within(name, this.best[name] + step.way * step.size);
      if (this.skip(name)) { this.at++; this.flipped = false; continue; }
      if (Math.abs(value - this.best[name]) > this.dials[name].step * 0.1 && !this.skip(name, value)) return { way: { ...this.best, [name]: value }, name, before: [], after: [] };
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

  // How well it went. unit: what the number counts. Other units cannot be compared, so then the trial begins again.
  tell(score, unit = null) {
    if (!Number.isFinite(score)) return null;
    if (unit !== this.unit) { Object.assign(this, { unit, trial: null, turn: 0, first: null, now: null, versions: this.versions.map((one) => ({ ...one, score: 0 })) }); return null; }
    this.turn++;
    if (!this.trial) { this.now = score; return null; }
    this.trial[this.trying ? 'after' : 'before'].push(score);
    const { before, after, name, back, from } = this.trial;
    // How much it varies by itself is known from before, so one very bad try is enough to drop it.
    const awful = this.trying && this.hopeless(mean(after));
    if (!awful && (before.length < 2 || after.length < 2)) return null;
    if (this.first === null) this.first = mean(before);
    const sure = surer(before, after), enough = Math.min(before.length, after.length);
    const better = enough >= LEAST && sure > 1.7 || enough >= MOST && sure > 1, worse = awful || sure < -1 || enough >= MOST;
    if (!better && !worse) return null;
    if (before.length > 1 && after.length > 1) { const own = Math.sqrt((spread(before) + spread(after)) / 2) / Math.max(1e-9, Math.abs(mean([...before, ...after]))); this.noise = this.noise === null ? own : this.noise + 0.25 * (own - this.noise); }
    this.last = { way: this.trial.way, from: from ?? null, better };
    this.tries++;
    this.now = mean(better ? after : before);
    if (better) {
      if (back) this.versions.pop();
      else this.versions = [...this.versions, { way: this.best, score: mean(before) }].slice(-KEPT);
      this.best = this.trial.way;
      this.kept++;
      if (name) { this.flipped = false; this.steps[name].size = Math.min((this.dials[name].most - this.dials[name].least) / 2, this.steps[name].size * 1.5); }
    } else if (name) this.turned(name);
    Object.assign(this, { trial: null, turn: 0 });
    return better ? 'better' : 'worse';
  }

  // What the user asks for when it got worse in their eyes.
  back() {
    const last = this.versions.pop();
    if (!last) return false;
    Object.assign(this, { best: last.way, now: last.score || null, trial: null, turn: 0 });
    return true;
  }

  state() { const { best, versions, steps, at, tries, kept, unit, first, now, noise } = this; return { best, versions, steps, at, tries, kept, unit, first, now, noise }; }
}

module.exports = { Improver, surer };
