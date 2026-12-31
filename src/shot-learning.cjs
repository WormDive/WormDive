// What single shots teach. Hundreds of them say more, and sooner, than a few rounds with one setting and a few with another.
// A shot is [lead, off, pace, hit]: how much further ahead it aimed in milliseconds, how far beside the middle in halves of the target, how many
// halves of itself the target went in 100 milliseconds, and whether it hit.
const LEAST = -60, MOST = 120, KEPT = 400;
const mean = (list) => list.reduce((sum, value) => sum + value, 0) / (list.length || 1);

// How far ahead to aim so that shots arrive where the target is. Each shot tells on which side of that it was, or that it was near enough: the
// faster and the smaller the target, the more exactly. Gives { lead, sure } in milliseconds, sure being how far off it can be, or null.
// now: how far ahead it aims so far. proven: whether that explains the hits and misses clearly better than chance and than now.
function leadFrom(shots, now = 0) {
  // On something slow every lead hits, so it says nothing.
  const telling = shots.filter(([,, pace]) => pace >= 1);
  if (telling.length < 12 || !telling.some(([,,, hit]) => hit) ) return null;
  const places = [];
  for (let at = LEAST - 40; at <= MOST + 80; at += 2) places.push(at);
  const likely = places.map((at) => telling.reduce((sum, [lead,, pace, hit]) => {
    // Something else can stop a shot too, and one can hit by luck.
    const chance = 0.06 + 0.86 / (1 + Math.exp((Math.abs(lead - at) * pace / 100 - 1) * 6));
    return sum + Math.log(hit ? chance : 1 - chance);
  }, 0)), top = Math.max(...likely), weights = likely.map((value) => Math.exp(value - top)), all = weights.reduce((sum, value) => sum + value, 0);
  const lead = places.reduce((sum, at, i) => sum + at * weights[i], 0) / all, sure = Math.sqrt(places.reduce((sum, at, i) => sum + (at - lead) ** 2 * weights[i], 0) / all);
  const rate = Math.max(0.02, Math.min(0.98, mean(telling.map(([,,, hit]) => hit)))), chance = telling.length * (rate * Math.log(rate) + (1 - rate) * Math.log(1 - rate));
  const here = likely[places.reduce((best, at, i) => Math.abs(at - now) < Math.abs(places[best] - now) ? i : best, 0)];
  return { lead, sure, proven: top - chance > 4 && top - here > 3 };
}

// The same from where moving targets stood while it was aimed at them. It cannot know how long a shot flies.
function leadSeen(leads) {
  if (leads.length < 150) return null;
  const sorted = [...leads].sort((a, b) => a - b), part = sorted.slice(Math.floor(sorted.length * 0.2), Math.ceil(sorted.length * 0.8));
  return { lead: mean(part), sure: 4, proven: true };
}

// How near to the middle is near enough: 1 to shoot from further out, -1 to wait for a better aim, 0 to stay. Waiting costs time, so an outer shot
// has to miss clearly more often.
function nearFrom(shots) {
  const list = [...shots].sort((a, b) => a[1] - b[1]), third = Math.floor(list.length / 3);
  if (third < 15) return 0;
  const inner = mean(list.slice(0, third).map(([,,, hit]) => hit)), outer = mean(list.slice(-third).map(([,,, hit]) => hit)), doubt = Math.sqrt((inner * (1 - inner) + outer * (1 - outer) + 0.05) / third);
  if (inner - outer > 0.25 + doubt) return -1;
  return outer > 0.8 && inner - outer < 0.05 ? 1 : 0;
}

class ShotLearner {
  constructor({ fire, how }, saved = {}) { Object.assign(this, { fire, how, shots: [], leads: [], sure: saved.sure ?? null, count: saved.count ?? 0, fresh: 0 }); }

  // A different aim from target to target only as long as there is something to learn from it.
  get vary() {
    if (this.fire !== 'tap') return 0;
    // When what moves fast is hardly ever hit, the right place is further off.
    const fast = this.shots.slice(-60).filter(([,, pace]) => pace >= 1);
    if ((this.sure === null || this.sure >= 14) && fast.length >= 6 && mean(fast.map(([,,, hit]) => hit)) < 0.5) return 40;
    return this.sure === null || this.sure > 6 ? 15 : 5;
  }

  // more: what came in since the last time. best: how it plays now. Gives what should change, such as { ahead: 24 }, or null.
  tell({ shots = [], leads = [] }, best) {
    this.shots = [...this.shots, ...shots].slice(-KEPT);
    this.leads = [...this.leads, ...leads].slice(-2000);
    this.count += shots.length;
    this.fresh += shots.length + leads.length / 40;
    if (this.fresh < 12) return null;
    this.fresh = 0;
    const found = this.fire === 'tap' ? leadFrom(this.shots, best.ahead) : leadSeen(this.leads), change = {};
    if (found) {
      this.sure = found.sure;
      const lead = Math.round(Math.max(LEAST, Math.min(MOST, found.lead)));
      if (found.proven && found.sure < 14 && Math.abs(lead - best.ahead) > Math.max(4, found.sure)) change.ahead = lead;
    }
    // Where it aims comes first. Until that is right, the outer shots miss for another reason.
    if (this.fire === 'tap' && best.near !== undefined && change.ahead === undefined && this.count >= 45) {
      const way = nearFrom(this.shots.slice(-150)), near = Math.round(Math.max(0.4, Math.min(1.5, best.near + way * 0.15)) * 100) / 100;
      if (way && near !== best.near) { change.near = near; this.shots = this.shots.slice(-20); }
    }
    if (change.ahead !== undefined && this.fire !== 'tap') this.leads = [];
    return Object.keys(change).length ? change : null;
  }

  // Whether the shots settle this alone, so that no rounds have to be spent on it.
  settles(name) { return this.fire === 'tap' && this.count >= 40 && (name === 'near' || name === 'ahead' && this.sure !== null && this.sure < 14); }
  state() { return { sure: this.sure, count: this.count }; }
}

module.exports = { ShotLearner, leadFrom, leadSeen, nearFrom };
