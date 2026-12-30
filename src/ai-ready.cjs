const fs = require('node:fs');
const os = require('node:os');

const STAY = 4 * 60_000, MOST = 2, TASKS = 20, ROOM = 700 * 1024 * 1024, OFTEN = 90_000;

// What the sign-in and the settings of a program look like from outside: only when they were changed and how long they are.
const marksOf = (files) => files.map((file) => { try { const { mtimeMs, size } = fs.statSync(file); return mtimeMs + ':' + size; } catch { return '-'; } }).join(' ');

// Programs of the user's AI that already run, so that a task does not have to wait until one has started. Each works on one task at a time
// and begins a new conversation for the next one. They end after some minutes without work.
// how: { key, files, open }. key: everything the program was started with. Only one that was started in the very same way is used again.
class Ready {
  constructor({ stay = STAY, room = () => os.freemem() > ROOM } = {}) {
    Object.assign(this, { stay, room });
    this.idle = new Set();
    this.busy = new Set();
    this.used = new Map();
  }

  open({ key, files, open }) {
    const marks = marksOf(files), link = open();
    Object.assign(link, { key, files, marks, tasks: 0 });
    link.closed.catch(() => { this.forget(link); this.busy.delete(link); });
    return link;
  }

  forget(link) {
    clearTimeout(link.leaves);
    this.idle.delete(link);
  }

  find(key) {
    for (const link of [...this.idle]) {
      if (link.key !== key) continue;
      // Somebody signed in to another account, or changed the settings.
      if (link.marks === marksOf(link.files)) return link;
      link.close();
      this.forget(link);
    }
    return null;
  }

  take(how) {
    const link = this.find(how.key) ?? this.open(how);
    this.forget(link);
    link.tasks++;
    this.busy.add(link);
    const now = Date.now(), before = this.used.get(how.key) ?? 0;
    for (const [key, at] of this.used) if (now - at > OFTEN) this.used.delete(key);
    link.often = now - before < OFTEN;
    this.used.set(how.key, now);
    return link;
  }

  // The task is over, and the program waits for the next one.
  give(link) {
    this.busy.delete(link);
    if (link.gone || link.tasks >= TASKS || !this.room()) return link.close();
    this.rest(link);
  }

  // Starts one ahead.
  warm(how) {
    const known = this.find(how.key);
    if (known) return this.rest(known), known;
    if (!this.room()) return null;
    const link = this.open(how);
    this.rest(link);
    return link;
  }

  rest(link) {
    this.forget(link);
    link.rest();
    this.idle.add(link);
    link.leaves = setTimeout(() => link.close(), this.stay);
    link.leaves.unref();
    for (const old of [...this.idle].slice(0, -MOST)) { old.close(); this.forget(old); }
  }

  // Those that wait, after the settings were changed. all: also those at work, because WormDive ends.
  close(all = false) {
    for (const link of [...this.idle, ...(all ? this.busy : [])]) { link.close(); this.forget(link); }
  }
}

module.exports = { Ready };
