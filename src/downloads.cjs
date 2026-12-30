const fs = require('node:fs/promises');
const path = require('node:path');
const { PARTIAL } = require('./file-work.cjs');

// Tells which downloads run now, and when they are done. Browsers keep an unfinished download under another ending.
// It only looks when it is asked. The watcher decides when.
class Downloads {
  constructor({ folder }) { this.folder = folder; }

  async look() {
    const names = (await fs.readdir(this.folder, { withFileTypes: true })).filter((entry) => entry.isFile()).map(({ name }) => name);
    return { running: names.filter((name) => PARTIAL.test(name)), whole: names.filter((name) => !PARTIAL.test(name)) };
  }

  // Some browsers keep an empty file under the final name meanwhile, so the sizes count too.
  async begin() {
    const { running, whole } = await this.look();
    return { running, known: new Set(running), sizes: new Map(await Promise.all(whole.map(async (name) => [name, await this.size(name)]))), growing: new Map() };
  }

  // The names of the files that are whole now. None: they ended without a file. Null: not yet.
  // every: each download, also those that begin later. Otherwise all that ran at the beginning together.
  async check(state, every) {
    const now = await this.look(), done = [];
    for (const name of now.whole) if (!state.sizes.get(name)) { const size = await this.size(name); if (size) done.push([name, size]); }
    if (every) {
      // A file that another program still writes grows from one look to the next.
      const ready = done.filter(([name, size]) => state.growing.get(name) === size && !now.running.some((part) => part.startsWith(name)));
      state.growing = new Map(done);
      for (const [name, size] of ready) state.sizes.set(name, size);
      for (const name of state.sizes.keys()) if (!now.whole.includes(name)) state.sizes.delete(name);
      return ready.length ? ready.map(([name]) => name) : null;
    }
    // Browsers give an unfinished download its real name once they know it.
    const fresh = now.running.filter((name) => !state.known.has(name)), gone = state.running.filter((name) => !now.running.includes(name)), more = done.length - (state.done ?? 0);
    state.done = done.length;
    for (const name of fresh) state.known.add(name);
    state.running = [...state.running.filter((name) => !gone.includes(name)), ...fresh.slice(0, Math.max(0, gone.length - more))];
    if (state.running.length) return null;
    // A moment can lie between the end of the one file and the beginning of the other.
    if (!done.length && !state.empty) { state.empty = true; return null; }
    return done.map(([name]) => name);
  }

  size(name) { return fs.stat(path.join(this.folder, name)).then(({ size }) => size, () => 0); }
}

module.exports = { Downloads };
