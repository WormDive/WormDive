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
  constructor(dials, saved = null) {
    Object.assign(this, { dials, names: Object.keys(dials) });
    const start = Object.fromEntries(this.names.map((name) => [name, dials[name].start]));
    const known = (way) => Object.fromEntries(this.names.map((name) => [name, Number.isFinite(way?.[name]) ? this.within(name, way[name]) : start[name]]));
    this.best = known(saved?.best);
    this.versions = (Array.isArray(saved?.versions) ? saved.versions : []).slice(-KEPT).map(({ way, score }) => ({ way: known(way), score: Number(score) || 0 }));
    this.steps = Object.fromEntries(this.names.map((name) => [name, { size: Number(saved?.steps?.[name]?.size) || dials[name].step, way: saved?.steps?.[name]?.way === -1 ? -1 : 1 }]));
    Object.assign(this, { at: saved?.at ?? 0, tries: saved?.tries ?? 0, kept: saved?.kept ?? 0, unit: saved?.unit ?? null, first: saved?.first ?? null, now: saved?.now ?? null, trial: null, turn: 0, flipped: false });
  }

  within(name, value) { const { least, most } = this.dials[name]; return Math.round(Math.max(least, Math.min(most, value)) * 1000) / 1000; }

  // The next change to try. Now and then that is an earlier version, because a lucky one may have taken its place.
  propose() {
    const last = this.versions.at(-1);
    if (last && this.tries && this.tries % CHECK === 0 && this.checked !== this.tries) { this.checked = this.tries; return { way: { ...last.way }, before: [], after: [], back: true }; }
    for (let i = 0; i < this.names.length * 2; i++) {
      const name = this.names[this.at % this.names.length], step = this.steps[name], value = this.within(name, this.best[name] + step.way * step.size);
      if (Math.abs(value - this.best[name]) > this.dials[name].step * 0.1) return { way: { ...this.best, [name]: value }, name, before: [], after: [] };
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
    const { before, after, name, back } = this.trial;
    if (before.length < 2 || after.length < 2) return null;
    if (this.first === null) this.first = mean(before);
    const sure = surer(before, after), enough = Math.min(before.length, after.length);
    const better = enough >= LEAST && sure > 1.7 || enough >= MOST && sure > 1, worse = sure < -1 || enough >= MOST;
    if (!better && !worse) return null;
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

  state() { const { best, versions, steps, at, tries, kept, unit, first, now } = this; return { best, versions, steps, at, tries, kept, unit, first, now }; }
}

module.exports = { Improver, surer };
