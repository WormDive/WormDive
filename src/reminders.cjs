const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { at, lasting } = require('./when.cjs');

// Timers, alarms, and reminders. They are kept in a file, so they survive a restart of WormDive.
const LIMIT = 200;
const name = ({ kind, text, length, join = 'to' }) => kind === 'timer' ? (length ? lasting(length).replace(/s\b/g, '') + ' timer' : 'timer') + (text ? ' for ' + text : '') : kind === 'alarm' ? 'alarm' : 'reminder ' + join + ' ' + text;
const spoken = (item) => item.kind === 'reminder' ? 'Reminder: ' + item.text + '.' : item.kind === 'alarm' ? 'It’s ' + at(item.when, item.when).slice(3) + '. This is your alarm.' : 'Time’s up' + (item.text ? ' for ' + item.text : '') + '.';

class Reminders {
  // hush: stops the sound of one that rings, and tells its kind. ring: tells the user. late: how long ago it should have been, for one that came up while WormDive was closed.
  constructor({ file, ring, hush = () => null, now = Date.now, onProblem = () => {} }) {
    Object.assign(this, { file, ring, hush, now, onProblem });
    this.items = [];
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(saved)) this.items = saved.filter((item) => Number.isFinite(item?.when) && ['timer', 'alarm', 'reminder'].includes(item.kind) && typeof item.text === 'string').slice(0, LIMIT);
    } catch (error) { if (error.code !== 'ENOENT') onProblem('The saved reminders could not be read. ' + error.message); }
  }

  save() {
    try {
      fs.writeFileSync(this.file + '.new', JSON.stringify(this.items));
      fs.renameSync(this.file + '.new', this.file);
    } catch (error) { throw new Error('The reminder could not be saved. ' + error.message); }
  }

  start() { this.tick(); }

  add({ kind = 'reminder', text = '', when, length, join }) {
    if (!(when > this.now())) throw new Error('That time has already passed.');
    if (this.items.length >= LIMIT) throw new Error('There are too many reminders already. Cancel some first.');
    const item = { id: randomUUID(), kind, text, when, ...(length && { length }), ...(join && { join }) };
    this.items = [...this.items, item].sort((a, b) => a.when - b.when);
    try { this.save(); } catch (error) { this.items = this.items.filter((other) => other !== item); throw error; }
    this.tick();
    return kind === 'timer' ? 'Your ' + name(item) + ' is running. It ends ' + at(when, this.now()) + '.'
      : kind === 'alarm' ? 'Your alarm is set for ' + at(when, this.now()).slice(3) + '.' : 'I’ll remind you ' + at(when, this.now()) + ' ' + (join ?? 'to') + ' ' + text + '.';
  }

  list() {
    if (!this.items.length) return 'You have no timers or reminders.';
    const now = this.now();
    const lines = this.items.slice(0, 10).map((item) => name(item) + (item.kind === 'timer' ? ', ' + lasting(item.when - now) + ' left' : ' ' + at(item.when, now)));
    return 'You have ' + (this.items.length === 1 ? 'one: ' + lines[0] : this.items.length + ': ' + lines.join('; ')) + '.' + (this.items.length > 10 ? ' There are more after that.' : '');
  }

  // Only one that is clearly meant is taken away.
  // By its id, for what was only just set. False when it is gone.
  drop(id) {
    const left = this.items.filter((item) => item.id !== id), had = left.length < this.items.length;
    this.items = left;
    if (had) this.save();
    return had;
  }

  cancel(said, every) {
    const rang = this.hush();
    let [, all, kind, more] = /^(?:(all) )?(?:my |the )?(timer|alarm|reminder)(s)?$/i.exec(said.trim()) ?? [];
    every ||= !!(all || more);
    // "Stop the timer" while it rings means the sound. "Cancel my reminder" does not.
    if (rang && (!kind || kind.toLowerCase() === rang)) return 'I stopped it.';
    if (!kind) {
      // An AI names one by its words.
      const fits = this.items.filter((item) => said.trim() && name(item).toLowerCase().includes(said.trim().toLowerCase()));
      if (fits.length !== 1) throw new Error('It is not clear which one to cancel. ' + this.list());
      this.items = this.items.filter((item) => item !== fits[0]);
      this.save();
      return 'I cancelled the ' + name(fits[0]) + '.';
    }
    kind = kind.toLowerCase();
    const meant = this.items.filter((item) => item.kind === kind);
    if (!meant.length) return 'You have no ' + kind + ' set.';
    if (meant.length > 1 && !every) return 'You have ' + meant.length + ' ' + kind + 's. Say “cancel all my ' + kind + 's”, or name the one you mean: ' + meant.slice(0, 6).map((item) => name(item) + ' ' + at(item.when, this.now())).join('; ') + '.';
    this.items = this.items.filter((item) => !meant.includes(item));
    this.save();
    this.tick();
    return 'I cancelled ' + (meant.length > 1 ? 'all ' + meant.length + ' ' + kind + 's' : 'the ' + name(meant[0])) + '.';
  }

  tick() {
    clearTimeout(this.timer);
    if (this.closed) return;
    const now = this.now(), due = this.items.filter(({ when }) => when <= now);
    if (due.length) {
      this.items = this.items.filter(({ when }) => when > now);
      try { this.save(); } catch (error) { this.onProblem(error.message); }
      for (const item of due) {
        const late = now - item.when;
        try { this.ring({ title: item.kind === 'timer' ? 'Timer' : item.kind === 'alarm' ? 'Alarm' : 'Reminder', text: spoken(item) + (late > 90_000 ? ' That was due ' + lasting(late) + ' ago.' : '') }); }
        catch (error) { this.onProblem(error.message); }
      }
    }
    // Looked at again now and then, because a PC that slept does not count the time.
    if (this.items.length) this.timer = setTimeout(() => this.tick(), Math.max(20, Math.min(15_000, this.items[0].when - this.now())));
  }

  dispose() { this.closed = true; clearTimeout(this.timer); }
}

module.exports = { Reminders };
