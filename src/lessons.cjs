const fs = require('node:fs/promises');
const path = require('node:path');
const { SECRET } = require('./memory.cjs');

const MOST = 300, SHOWN = 4;
const COMMON = new Set('a an and are as at be by can could do for from get go have how i in into is it its let make me my new of on one open or please put set so that the then there this to up use want was what when with you your'.split(' '));
const clean = (text) => String(text ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
const plain = (text) => clean(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// "Exporting" and "exported" count as the same word.
const wordsOf = (text) => new Set(plain(text).split(' ').filter((word) => word.length > 1 && !COMMON.has(word)).map((word) => word.length > 4 ? word.replace(/(?:ing|ed|es|s|e)$/, '') : word));

// What WormDive found out about getting things done in the apps on this PC, in one file. Only the few that fit a request go to the AI.
class Lessons {
  constructor(file) {
    this.file = file;
    this.queue = Promise.resolve();
  }

  serial(work) {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }

  async read() {
    let source;
    try { source = await fs.readFile(this.file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    try {
      const items = JSON.parse(source);
      return Array.isArray(items) ? items.filter((item) => Number.isInteger(item?.id) && ['task', 'app', 'way'].every((key) => typeof item[key] === 'string')) : [];
    } catch { return []; }
  }

  async write(items) {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file + '.tmp', JSON.stringify(items, null, 2), { mode: 0o600 });
    await fs.rename(this.file + '.tmp', this.file);
  }

  list() { return this.serial(() => this.read()); }

  add({ task, app, way, instead }) {
    return this.serial(async () => {
      const item = { task: clean(task), app: clean(app), way: clean(way) };
      if (!item.task || !item.way) throw new Error('Say what the task was and what works.');
      if (item.task.length > 120 || item.app.length > 60 || item.way.length > 400) throw new Error('That is too long. Keep only what will help the next time.');
      if (SECRET.test(item.task + ' ' + item.way)) throw new Error('WormDive does not keep passwords, codes, keys, or card numbers.');
      const items = await this.read(), next = Math.max(0, ...items.map(({ id }) => id)) + 1;
      // The same task in the same app has one best way, and the newer one is it.
      const kept = items.filter((old) => old.id !== instead && !(plain(old.task) === plain(item.task) && plain(old.app) === plain(item.app)));
      // What has not helped for the longest time makes way.
      while (kept.length >= MOST) kept.splice(kept.reduce((worst, old, index) => (old.helped ?? old.added) < (kept[worst].helped ?? kept[worst].added) ? index : worst, 0), 1);
      const saved = { id: next, ...item, added: new Date().toISOString() };
      await this.write([...kept, saved]);
      return saved;
    });
  }

  // The few that share the most words with a request. A rare word says more than one that many of them have.
  fitting(request) {
    return this.serial(async () => {
      const items = await this.read(), wanted = wordsOf(request);
      if (!items.length || !wanted.size) return [];
      const known = items.map((item) => ({ item, task: wordsOf(item.task), app: wordsOf(item.app) }));
      const weight = (word) => Math.log(1 + items.length / known.filter(({ task, app }) => task.has(word) || app.has(word)).length);
      const found = known.map(({ item, task, app }) => {
        const shared = [...task].filter((word) => wanted.has(word)), named = [...app].some((word) => wanted.has(word));
        const enough = shared.length >= 2 || shared.length && (named || shared.length === task.size);
        return { item, score: enough ? [...shared, ...(named ? app : [])].reduce((sum, word) => sum + weight(word), 0) : 0 };
      }).filter(({ score }) => score).sort((a, b) => b.score - a.score || b.item.id - a.item.id).slice(0, SHOWN).map(({ item }) => item);
      if (found.length) {
        for (const item of found) item.helped = new Date().toISOString();
        await this.write(items);
      }
      return found;
    });
  }

  remove(id) {
    return this.serial(async () => {
      const items = await this.read(), item = items.find((entry) => entry.id === id);
      if (!item) throw new Error('Nothing was learned under that number.');
      await this.write(items.filter((entry) => entry !== item));
      return item;
    });
  }

  clear() { return this.serial(() => fs.rm(this.file, { force: true })); }
}

module.exports = { Lessons, wordsOf };
