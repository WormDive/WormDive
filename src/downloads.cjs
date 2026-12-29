const fs = require('node:fs/promises');
const path = require('node:path');
const { PARTIAL } = require('./file-work.cjs');

// Tells when the downloads that run now are done. Browsers keep an unfinished download under another ending.
class Downloads {
  constructor({ folder, ring, every = 2000 }) { Object.assign(this, { folder, ring, every }); }

  async look() {
    const names = (await fs.readdir(this.folder, { withFileTypes: true })).filter((entry) => entry.isFile()).map(({ name }) => name);
    return { running: names.filter((name) => PARTIAL.test(name)), whole: names.filter((name) => !PARTIAL.test(name)) };
  }

  async watch() {
    const { running, whole } = await this.look();
    if (!running.length) return 'No download is running in your Downloads folder. I can only watch that folder, not a game launcher or a store.';
    clearTimeout(this.timer);
    // Some browsers keep an empty file under the final name meanwhile.
    const sizes = new Map(await Promise.all(whole.map(async (name) => [name, await this.size(name)])));
    const until = Date.now() + 24 * 3_600_000;
    const check = async () => {
      try {
        const now = await this.look();
        if (now.running.some((name) => running.includes(name))) { if (Date.now() < until) this.timer = setTimeout(check, this.every); return; }
        const done = [];
        for (const name of now.whole) if (!sizes.has(name) || !sizes.get(name) && await this.size(name)) done.push(name);
        this.ring({ title: 'Download', text: done.length ? 'Your download is done: ' + done.slice(0, 3).join(', ') + '.' : 'The download ended without a file. It may have been cancelled.' });
      } catch { if (Date.now() < until) this.timer = setTimeout(check, this.every); }
    };
    this.timer = setTimeout(check, this.every);
    return 'I’ll tell you when ' + (running.length === 1 ? 'the download is' : 'all ' + running.length + ' downloads are') + ' done.';
  }

  size(name) { return fs.stat(path.join(this.folder, name)).then(({ size }) => size, () => 0); }
  dispose() { clearTimeout(this.timer); }
}

module.exports = { Downloads };
