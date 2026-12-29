const fs = require('node:fs/promises');
const path = require('node:path');
const { toM4a } = require('./m4a.cjs');
const { lasting } = require('./when.cjs');

const WAIT = 12_000;
const SOURCES = ['both', 'pc', 'microphone'];
const FROM = { both: 'the sound of this PC and your microphone', pc: 'the sound of this PC', microphone: 'your microphone' };
const NAME = /^Recording \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.\d{2}(?: \(\d+\))?\.aac$/;
const two = (number) => String(number).padStart(2, '0');
const stamp = (date) => [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join('-') + ' ' + [date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join('.');

// A name in this folder that is free with each of these endings. Gives the file with the first one.
async function freeName(folder, name, ...endings) {
  for (let copy = 1; ; copy++) {
    const file = path.join(folder, name + (copy > 1 ? ' (' + copy + ')' : ''));
    const taken = await Promise.all(endings.map((ending) => fs.access(file + ending).then(() => true, () => false)));
    if (!taken.includes(true)) return file + endings[0];
  }
}

// Saves what is heard as a sound file. The page sends the sound every moment and it is written at once, so a crash loses next to nothing.
// listen: tells the page to begin with { id, source }, or to stop with null. folder: where the files go.
class Recorder {
  constructor({ folder, listen, changed = () => {}, problem = () => {} }) { Object.assign(this, { folder, listen, changed, problem, now: null, ending: null, next: 0 }); }

  get since() { return this.now?.since ?? 0; }

  // Resolves once it really records.
  async start(source = 'both') {
    if (this.now) throw new Error('A recording is already running.');
    const now = this.now = { id: ++this.next, since: 0, source, queue: Promise.resolve(), missing: '' };
    try {
      now.file = await this.create();
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('WormDive could not start recording. Try again.')), WAIT);
        now.ready = ({ error, missing = '' }) => { clearTimeout(timer); now.missing = missing; if (error) reject(new Error(error)); else resolve(); };
        this.listen({ id: now.id, source });
      });
      now.since = Date.now();
    } catch (error) {
      this.listen(null);
      this.now = null;
      await now.queue;
      if (now.file) await fs.rm(now.file, { force: true }).catch(() => {});
      throw error;
    } finally { this.changed(); }
    return 'Recording ' + FROM[now.missing === 'pc' ? 'microphone' : now.missing === 'microphone' ? 'pc' : source] + '.' +
      (now.missing ? ' ' + (now.missing === 'pc' ? 'The sound of this PC' : 'The microphone') + ' does not work right now.' : '');
  }

  async create() {
    const folder = this.folder();
    await fs.mkdir(folder, { recursive: true });
    const file = await freeName(folder, 'Recording ' + stamp(new Date()), '.aac', '.m4a');
    await (await fs.open(file, 'wx')).close();
    return file;
  }

  // From the page
  answered(id, answer) { if (this.now && this.now.id === id) this.now.ready?.(answer); }
  finished(id) { if (this.now && this.now.id === id) this.now.finish?.(); }

  data(id, chunk) {
    const now = this.now;
    if (now?.id !== id || now.failed) return;
    now.queue = now.queue.then(() => fs.appendFile(now.file, chunk)).catch((error) => {
      if (now.failed) return;
      now.failed = true;
      this.problem(new Error('The recording stopped. ' + (error.code === 'ENOSPC' ? 'The disk is full.' : error.message)));
      setImmediate(() => this.stop().catch(this.problem));
    });
  }

  // The page lost its sound for good.
  broke(id, message) {
    if (this.now?.id !== id) return;
    this.problem(new Error('The recording stopped. ' + message));
    this.stop().catch(this.problem);
  }

  // { file, ms }, or null when nothing is recorded.
  stop() {
    const { now } = this;
    if (!now?.since) return this.ending ?? Promise.resolve(null);
    return this.ending ??= (async () => {
      try {
        await new Promise((resolve) => { const timer = setTimeout(resolve, 5000); now.finish = () => { clearTimeout(timer); resolve(); }; this.listen(null); });
        await now.queue;
        return await this.finish(now.file);
      } finally { this.now = this.ending = null; this.changed(); }
    })();
  }

  async finish(raw) {
    const file = raw.replace(/aac$/, 'm4a'), part = file + '.part';
    try {
      const ms = await toM4a(raw, part);
      if (!ms) { await fs.rm(part, { force: true }); await fs.rm(raw, { force: true }); throw Object.assign(new Error('No sound arrived, so nothing was saved.'), { empty: true }); }
      await fs.rename(part, file);
      await fs.rm(raw, { force: true });
      return { file, ms };
    } catch (error) {
      if (error.empty) throw error;
      await fs.rm(part, { force: true }).catch(() => {});
      // What was recorded is all there, and most players open it.
      if (await fs.stat(raw).then(({ size }) => size, () => 0)) return { file: raw, ms: 0 };
      throw error;
    }
  }

  // Finishes what was still running when WormDive or the PC went off.
  async recover() {
    const files = await fs.readdir(this.folder()).catch(() => []);
    for (const name of files) if (NAME.test(name) && path.join(this.folder(), name) !== this.now?.file) await this.finish(path.join(this.folder(), name)).catch(() => {});
  }
}

const saved = ({ file, ms }) => 'Saved ' + (ms ? lasting(Math.max(1000, ms)) + ' ' : '') + 'as “' + path.basename(file) + '” in ' + path.basename(path.dirname(path.dirname(file))) + ' › ' + path.basename(path.dirname(file)) + '.';

module.exports = { Recorder, SOURCES, saved, stamp, freeName };
