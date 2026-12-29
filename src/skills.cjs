const fs = require('node:fs');
const path = require('node:path');

const MOST = 300, KEPT = 3;

// Everything WormDive can do again without working it out anew: steps that worked (recipes) and small trained models.
// All of them have a score and earlier versions, so the best one is used and a worse one can be taken back.
class Skills {
  constructor(file, check = () => true) {
    this.file = file;
    this.check = check;
    this.queue = Promise.resolve();
  }

  // Read once. A request must not wait for the disk.
  get items() {
    if (this.known) return this.known;
    let saved = [];
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* Nothing was saved yet, or it cannot be read. */ }
    this.known = (Array.isArray(saved) ? saved : []).filter((item) => Number.isInteger(item?.id) && typeof item.kind === 'string' && item.score && this.check(item)).slice(-MOST);
    return this.known;
  }

  save() {
    const text = JSON.stringify(this.items, null, 1);
    const work = this.queue.then(async () => {
      await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
      await fs.promises.writeFile(this.file + '.tmp', text, { mode: 0o600 });
      await fs.promises.rename(this.file + '.tmp', this.file);
    });
    this.queue = work.catch(() => {});
    return work;
  }

  list(kind) { return this.items.filter((item) => !kind || item.kind === kind); }

  get(id) {
    const item = this.items.find((entry) => entry.id === id);
    if (!item) throw new Error('WormDive no longer has that skill.');
    return item;
  }

  add(kind, content) {
    const items = this.items, now = new Date().toISOString();
    // What has not been used for the longest time makes way.
    if (items.length >= MOST) items.splice(items.reduce((worst, item, index) => (item.used ?? item.added) < (items[worst].used ?? items[worst].added) ? index : worst, 0), 1);
    const item = { id: Math.max(0, ...items.map(({ id }) => id)) + 1, kind, ...content, score: { tries: 0, wins: 0, fails: 0 }, added: now };
    items.push(item);
    return item;
  }

  // The version before stays, so that a change for the worse can be taken back.
  improve(item, content) {
    const old = Object.fromEntries(Object.keys(content).map((key) => [key, item[key]]));
    item.versions = [...(item.versions ?? []), { ...old, score: item.score, until: new Date().toISOString() }].slice(-KEPT);
    Object.assign(item, content, { score: { tries: 0, wins: 0, fails: 0 } });
    return item;
  }

  back(id) {
    const item = this.get(id), before = item.versions?.pop();
    if (!before) throw new Error('There is no earlier version.');
    const { until, ...content } = before;
    Object.assign(item, content);
    return item;
  }

  // How a try went. ms is how long it took.
  result(id, worked, ms) {
    const item = this.items.find((entry) => entry.id === id);
    if (!item) return;
    const { score } = item;
    score.tries++;
    if (worked) { score.wins++; score.fails = 0; score.ms = Math.round(score.ms ? score.ms * 0.7 + ms * 0.3 : ms); }
    else score.fails++;
    item.used = new Date().toISOString();
  }

  remove(id) { this.known = this.items.filter((item) => item !== this.get(id)); }

  clear(kind) { this.known = this.items.filter((item) => item.kind !== kind); }
}

module.exports = { Skills };
