const { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { z } = require('zod');
const { rank } = require('./match.cjs');
const { STARTS, describe, lacks } = require('./events.cjs');

const MINUTE = 60_000;
const TICK = 15_000;
// A scheduled time seen later than this was missed, because the app was closed or the PC was asleep.
const GRACE = MINUTE;
const WAIT_LIMIT = 10 * MINUTE;
const IDLE_LIMIT = 10_000;
const ORIGINS = 5000;
// A macro can bring about what starts it. After this many runs in an hour it is paused.
const MOST_RUNS = 20, HOUR = 60 * MINUTE;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// What can start a macro. Only the user sets this, so a plugin cannot bring it along.
const trigger = z.strictObject({
  until: z.enum(STARTS), text: z.string().trim().min(2).max(120).optional(), window: z.string().trim().min(1).max(120).optional(), level: z.number().int().min(1).max(100).optional(),
}).superRefine((on, context) => { const message = lacks(on); if (message) context.addIssue({ code: 'custom', message }); });
const times = [
  z.strictObject({ every: z.number().int().min(1).max(43_200) }),
  z.strictObject({
    at: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time such as 09:30.'),
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7).transform((days) => [...new Set(days)].sort()),
  }),
], WRONG = 'Choose a number of minutes, or a time and at least one day.';
const schedule = z.union(times, WRONG).nullable();
const macroFields = {
  name: z.string().trim().min(1).max(60),
  steps: z.array(z.string().trim().min(1).max(2000)).min(1).max(50),
  // 0: until the user stops it.
  repeat: z.number().int().min(0).max(1_000_000).default(1),
  schedule: schedule.default(null),
};
const macroInput = z.object({ ...macroFields, schedule: z.union([...times, z.strictObject({ on: trigger })], WRONG).nullable().default(null), enabled: z.boolean().default(true) });
const savedMacro = macroInput.extend({
  id: z.uuid(),
  since: z.number(),
  lastRun: z.number().nullable(),
  lastResult: z.object({ ok: z.boolean(), message: z.string() }).nullable(),
});

const dayOf = (now, offset) => { const day = new Date(now); return new Date(day.getFullYear(), day.getMonth(), day.getDate() + offset, 12); };

// Date turns a time that daylight saving skips into the same moment one hour on, and uses the first of a repeated hour.
function timeOn(day, at) {
  const [hour, minute] = at.split(':').map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute).getTime();
}

// The nearest scheduled moment up to now (direction -1) or after it (direction 1).
function occurrence({ schedule, since }, now, direction) {
  if (schedule.on) return null;
  if (schedule.every) {
    const length = schedule.every * MINUTE;
    const count = Math.floor((now - since) / length) + (direction > 0 ? 1 : 0);
    return count >= 1 ? { time: since + count * length } : direction > 0 ? { time: since + length } : null;
  }
  for (let i = 0; i <= 8; i++) {
    const day = dayOf(now, i * direction);
    const time = timeOn(day, schedule.at);
    if (schedule.days.includes(day.getDay()) && (direction > 0 ? time > now : time <= now)) return { time, day: day.toDateString() };
  }
  return null;
}

function scheduleText(value) {
  if (!value) return 'only when you start it';
  if (value.on) return 'each time ' + describe(value.on);
  if (value.every) return value.every === 1 ? 'every minute' : 'every ' + value.every + ' minutes';
  return (value.days.length === 7 ? 'every day' : value.days.map((day) => DAYS[day]).join(', ')) + ' at ' + value.at;
}

const plain = (error) => error instanceof z.ZodError
  ? new Error(error.issues.map(({ path, message }) => (path.length ? path.join('.') + ': ' : '') + message).join(' '))
  : error;

class Macros {
  // follow({ id, name, on }, fire): waits for what starts a macro and calls fire each time. leave(id): ends that.
  constructor({ file, now = Date.now, isIdle = async () => true, run, onChange = () => {}, follow = null, leave = () => {} }) {
    Object.assign(this, { file, now, isIdle, run, onChange, follow, leave });
    this.followed = new Map();
    this.runs = new Map();
    this.items = [];
    this.origins = [];
    this.problem = '';
    this.waiting = [];
    this.ranOn = new Map();
    this.active = null;
    this.load();
  }

  load() {
    let source;
    try { source = readFileSync(this.file, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') return;
      this.locked = true;
      this.problem = 'Your macros could not be read: ' + error.message;
      return;
    }
    let entries = null;
    try {
      const saved = JSON.parse(source);
      entries = saved.macros;
      if (Array.isArray(saved.added)) this.origins = saved.added.filter((origin) => typeof origin === 'string' && origin.length <= 200).slice(-ORIGINS);
    } catch {}
    const good = Array.isArray(entries) ? entries.flatMap((entry) => savedMacro.safeParse(entry).data ?? []) : [];
    this.items = good.filter((item, i) => good.findIndex(({ id }) => id === item.id) === i);
    if (Array.isArray(entries) && this.items.length === entries.length) return;
    const kept = this.file + '.bad-' + randomUUID().slice(0, 8);
    try {
      writeFileSync(kept, source, { flag: 'wx', mode: 0o600 });
      this.problem = 'Some macros were damaged and could not be loaded. The old file was kept as ' + path.basename(kept) + '.';
      this.persist(this.items);
    } catch (error) {
      // Never write over the only copy.
      this.locked = true;
      this.problem = 'Your macros file is damaged and could not be set aside: ' + error.message;
    }
  }

  persist(items, added = this.origins) {
    if (this.locked) throw new Error(this.problem);
    mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = this.file + '.' + randomUUID() + '.tmp';
    try {
      writeFileSync(temporary, JSON.stringify({ macros: items, added }, null, 2), { mode: 0o600 });
      renameSync(temporary, this.file);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw error;
    }
    this.items = items;
    this.origins = added;
  }

  // Results are worth keeping in memory even when the disk refuses them.
  note(id, change) {
    const items = this.items.map((item) => item.id === id ? { ...item, ...change } : item);
    try { this.persist(items); } catch (error) { this.items = items; this.problem = 'Macro results could not be saved: ' + error.message; }
    this.onChange();
  }

  // Which plugin macros were already copied in, such as "macros/Save my work". It outlives the copy, so a deleted one stays deleted.
  added(origin) { return this.origins.includes(origin); }

  markAdded(origin) {
    if (typeof origin !== 'string' || !origin || origin.length > 200) throw new Error('A macro needs a short origin.');
    if (!this.added(origin)) this.persist(this.items, [...this.origins, origin].slice(-ORIGINS));
  }

  get(id) { return this.items.find((item) => item.id === id); }

  list() {
    return this.items.map(({ since, ...item }) => ({
      ...structuredClone(item),
      nextRun: item.enabled && item.schedule ? occurrence({ ...item, since }, this.now(), 1)?.time ?? null : null,
    }));
  }

  // With an id, only the given fields change.
  save(raw) {
    const old = raw?.id ? this.get(raw.id) : null;
    if (raw?.id && !old) throw new Error('That macro no longer exists.');
    let input;
    try { input = macroInput.parse({ ...old, ...raw }); } catch (error) { throw plain(error); }
    if (this.items.some((item) => item !== old && item.name.toLowerCase() === input.name.toLowerCase()))
      throw new Error('Another macro is already called ' + input.name + '.');
    if (!old && this.items.length >= 200) throw new Error('You can keep up to 200 macros. Remove one first.');
    const same = old && old.enabled === input.enabled && JSON.stringify(old.schedule) === JSON.stringify(input.schedule);
    const item = {
      id: old?.id ?? randomUUID(), ...input, since: same ? old.since : this.now(),
      lastRun: old?.lastRun ?? null, lastResult: old?.lastResult ?? null,
    };
    this.persist(old ? this.items.map((entry) => entry === old ? item : entry) : [...this.items, item]);
    if (!same) this.forget(item.id);
    this.sync();
    this.onChange();
    return this.list().find(({ id }) => id === item.id);
  }

  forget(id) {
    this.waiting = this.waiting.filter((entry) => entry.id !== id);
    this.ranOn.delete(id);
  }

  remove(id) {
    if (!this.get(id)) return false;
    this.persist(this.items.filter((item) => item.id !== id));
    this.forget(id);
    this.sync();
    if (this.active?.id === id) this.active.abort.abort();
    this.onChange();
    return true;
  }

  // on: whether macros may start by themselves at all.
  listen(on) { this.listening = on; return this.sync(); }

  // Waits for exactly what the macros that are not paused start by.
  sync() {
    const wanted = new Map(this.listening && !this.disposed && this.follow ? this.items.filter(({ enabled, schedule }) => enabled && schedule?.on).map((item) => [item.id, item]) : []);
    const mark = ({ name, schedule }) => JSON.stringify([name, schedule.on]);
    for (const [id, was] of this.followed) if (!wanted.has(id) || mark(wanted.get(id)) !== was) { this.followed.delete(id); this.leave(id); }
    return Promise.all([...wanted].filter(([id]) => !this.followed.has(id)).map(async ([id, item]) => {
      const was = mark(item);
      this.followed.set(id, was);
      try { await this.follow({ id, name: item.name, on: item.schedule.on }, () => { if (this.followed.get(id) === was) this.happened(id); }); }
      catch (error) { if (this.followed.get(id) === was) { this.followed.delete(id); this.note(id, { lastResult: { ok: false, message: 'It cannot start by itself now: ' + error.message } }); } return; }
      // It was changed or paused while that began.
      if (this.followed.get(id) !== was) { this.leave(id); this.followed.delete(id); await this.sync(); }
    }));
  }

  // It waits for its turn like one that starts at a time: until nobody uses the PC, and not for too long.
  happened(id) {
    const item = this.get(id), now = this.now();
    if (!item?.enabled || this.active?.id === id || this.waiting.some((entry) => entry.id === id)) return;
    const runs = [...(this.runs.get(id) ?? []).filter((at) => now - at < HOUR), now];
    this.runs.set(id, runs);
    if (runs.length > MOST_RUNS) {
      this.runs.delete(id);
      this.save({ id, enabled: false });
      this.note(id, { lastResult: { ok: false, message: 'Paused, because it started ' + MOST_RUNS + ' times within an hour. It may bring about what starts it.' } });
      return;
    }
    this.waiting.push({ id, until: now + WAIT_LIMIT });
    this.tick().catch((error) => { this.problem = error.message; });
  }

  // Null when nothing is close, or when two names fit equally well.
  find(spoken) {
    const items = this.list();
    const short = String(spoken ?? '').trim().replace(/^(?:(?:please|run|start|play|launch|do|my|the)\s+)+/i, '').replace(/\s+(?:macro|routine|workflow)[.!]?$/i, '');
    for (const query of [spoken, short]) {
      const [best, next] = rank(query, items);
      if (best) return next?.score === best.score ? null : best.item;
    }
    return null;
  }

  get running() {
    if (!this.active) return null;
    const { id, name, step, steps, round, repeat } = this.active;
    return { id, name, step, steps, round, repeat };
  }

  // Resolves with { ok, message } when the macro ends. A disabled macro can still be started by hand.
  async start(id) {
    const item = this.get(id);
    if (!item) throw new Error('That macro no longer exists.');
    if (this.disposed) throw new Error('WormDive is closing.');
    if (this.active) throw new Error(this.active.name + ' is still running. Stop it first.');
    return this.execute(item);
  }

  // Ends the running macro and forgets the ones waiting for their turn.
  stop() {
    const busy = !!this.active || this.waiting.length > 0;
    this.waiting = [];
    this.active?.abort.abort();
    return busy;
  }

  async execute({ id, name, steps, repeat }) {
    const abort = new AbortController();
    const active = this.active = { id, name, abort, step: 1, steps: steps.length, round: 1, repeat };
    const { signal } = abort;
    let result = { ok: true, message: 'Finished.' };
    try {
      this.note(id, { lastRun: this.now(), lastResult: null });
      rounds: for (let round = 1; !repeat || round <= repeat; round++) {
        for (const [i, text] of steps.entries()) {
          if (signal.aborted) break rounds;
          Object.assign(active, { step: i + 1, round });
          this.onChange();
          const done = await (async () => this.run(text, { signal }))().catch((error) => ({ ok: false, message: error?.message }));
          if (signal.aborted) break rounds;
          if (done?.ok) { if (done.message) result = { ok: true, message: String(done.message).slice(0, 2000) }; continue; }
          const where = 'Step ' + (i + 1) + ' of ' + steps.length + (repeat === 1 ? '' : ', round ' + round + (repeat ? ' of ' + repeat : ''));
          result = { ok: false, message: (where + ' did not work: ' + (done?.message || 'no reason was given.')).slice(0, 2000) };
          break rounds;
        }
      }
      if (signal.aborted) result = { ok: false, message: 'Stopped before it finished.' };
      return result;
    } finally {
      this.active = null;
      // Nothing is written for a macro that was removed while it ran.
      if (this.get(id)) this.note(id, { lastResult: result });
      else this.onChange();
    }
  }

  startScheduler() {
    if (this.timer || this.disposed) return;
    this.checked = this.now();
    this.timer = setInterval(() => this.tick().catch((error) => { this.problem = error.message; }), TICK);
    this.timer.unref?.();
  }

  // One look at the clock. The scheduler calls this every few seconds.
  async tick() {
    if (this.ticking || this.disposed) return;
    this.ticking = true;
    try {
      this.collect(this.now());
      if (this.active || !this.waiting.length || !await this.idle(this.get(this.waiting[0].id))) return;
      // The user may have started, changed, or removed something while we asked.
      if (this.active || this.disposed) return;
      const item = this.get(this.waiting.shift()?.id);
      if (item?.enabled && item.schedule) this.execute(item).catch((error) => { this.problem = error.message; });
    } finally { this.ticking = false; }
  }

  collect(now) {
    const last = this.checked ?? now;
    // When the clock was set back, intervals start over, and a daily time that already ran today does not run again.
    const back = last - now > MINUTE;
    this.checked = back ? now : Math.max(last, now);
    this.items = this.items.map((item) => item.since > now + MINUTE || (back && item.schedule?.every) ? { ...item, since: now } : item);
    for (const item of this.items) {
      if (!item.enabled || !item.schedule) continue;
      const due = occurrence(item, now, -1);
      if (!due || due.time <= Math.max(Math.min(last, now), item.since) || now - due.time > GRACE) continue;
      if (due.day && this.ranOn.get(item.id) === due.day) continue;
      if (due.day) this.ranOn.set(item.id, due.day);
      if (this.active?.id !== item.id && !this.waiting.some(({ id }) => id === item.id)) this.waiting.push({ id: item.id, until: now + WAIT_LIMIT });
    }
    const late = this.waiting.filter(({ until }) => now >= until);
    this.waiting = this.waiting.filter(({ until }) => now < until).map((entry) => ({ ...entry, until: Math.min(entry.until, now + WAIT_LIMIT) }));
    for (const { id } of late) this.note(id, { lastResult: { ok: false, message: 'Skipped because the PC stayed busy for ' + WAIT_LIMIT / MINUTE + ' minutes.' } });
  }

  async idle(item) {
    let timer;
    const limit = new Promise((resolve) => { timer = setTimeout(resolve, IDLE_LIMIT, false); });
    try { return await Promise.race([this.isIdle(item), limit]) === true; }
    catch { return false; }
    finally { clearTimeout(timer); }
  }

  dispose() {
    this.disposed = true;
    this.sync();
    clearInterval(this.timer);
    this.stop();
  }
}

module.exports = { Macros, macroFields, trigger, scheduleText, plain };
