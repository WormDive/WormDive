const fs = require('node:fs');

// WormDive speaks up first: it notices what somebody asks for again and again and offers to take that over, and it warns before something
// goes wrong. It is always an offer, it is rare, and what was turned down twice is not offered again. All of it is found on this PC, from the
// history of requests and the names of open apps. Nobody's typing is watched, and no AI is asked.
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const REST = 2 * HOUR, MOST_A_DAY = 3, TIMES = 3, SPAN = 21 * DAY, NEAR = 40, TOGETHER = 6 * MINUTE;
const YES = 'Yes', LATER = 'Not now', NEVER = 'Never offer this';

const plain = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const dayOf = (time) => new Date(time).toDateString(), minuteOf = (time) => { const at = new Date(time); return at.getHours() * 60 + at.getMinutes(); };
// Ten to midnight and ten past are close to each other.
const apart = (a, b) => { const gap = Math.abs(a - b); return Math.min(gap, 1440 - gap); };
const clock = (minute) => String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
const spoken = (minute) => new Date(2000, 0, 1, 0, minute).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const quote = (text) => '“' + (text.length > 70 ? text.slice(0, 67).trimEnd() + '…' : text) + '”';
const listed = (names) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1);

// Only what stands on its own can be done again at another time. “Make it bigger” and “undo that” cannot, and neither can words typed once.
const LEANS = /\b(?:it|that|this|these|those|them|there|here|again|another|same|other one|undo|redo|continue|go on|go back|next|stop|cancel|pause)\b|^(?:yes|no|ok|okay|thanks?|and|but|so|then|hi|hey|hello)\b|^(?:type|write|say|tell|reply|send|message|remind|timer|set (?:a|an) (?:timer|alarm))\b|^.{0,5}$/i;
// Shutting down the PC by itself, or paying for something, is never a good idea of anybody but the user.
const RISKY = /\b(?:delete|erase|remove|empty|wipe|format|uninstall|buy|order|pay|purchase|transfer|shut ?down|restart|reboot|log ?(?:off|out)|sign ?out|sleep|hibernate|post|publish)\b/i;
const stands = ({ request, status, source, mode }) => typeof request === 'string' && !request.includes('\n') && request.length <= 160 && status === 'Finished' && source !== 'MCP client' && mode !== 'guide' && !LEANS.test(request.trim()) && !RISKY.test(request);

// What is asked for at about the same time on several days. entries: newest first. same(text): one form for all wordings of a request.
function habitAt(entries, now, same = plain) {
  const groups = new Map();
  for (const entry of entries) {
    const time = Date.parse(entry.time);
    if (!(now - time < SPAN) || !stands(entry)) continue;
    const key = same(entry.request);
    groups.set(key, [...groups.get(key) ?? [], { time, text: entry.request.trim() }]);
  }
  let best = null;
  for (const [key, all] of groups) for (const { time } of all) {
    const minute = minuteOf(time), near = all.filter((one) => apart(minuteOf(one.time), minute) <= NEAR), days = new Map(near.map((one) => [dayOf(one.time), one.time]));
    if (days.size < TIMES || best && days.size <= best.days) continue;
    // What is asked for all day long has no time of its own.
    if (new Set(all.map((one) => dayOf(one.time))).size > days.size * 1.5 || all.length > near.length * 1.5) continue;
    const week = [...days.values()].map((one) => new Date(one).getDay()), work = week.every((day) => day > 0 && day < 6) && days.size >= TIMES, one = new Set(week).size === 1;
    best = { kind: 'habit', key: 'at ' + key, text: near[0].text, at: clock(minute), minute, days: days.size, on: one ? [week[0]] : work ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6] };
  }
  return best;
}

// Requests that follow each other each time, in the same order.
function rowOf(entries, now, same = plain) {
  const all = entries.filter((entry) => now - Date.parse(entry.time) < SPAN).map((entry) => ({ time: Date.parse(entry.time), key: same(entry.request ?? ''), text: (entry.request ?? '').trim(), fine: stands(entry) })).sort((a, b) => a.time - b.time);
  const rows = new Map();
  for (let size = 4; size >= 2; size--) {
    rows.clear();
    for (let i = 0; i + size <= all.length; i++) {
      const part = all.slice(i, i + size);
      if (!part.every(({ fine }) => fine) || new Set(part.map(({ key }) => key)).size < size || part.some(({ time }, j) => j && time - part[j - 1].time > TOGETHER)) continue;
      const key = part.map(({ key }) => key).join(' > '), row = rows.get(key) ?? { times: 0, last: -Infinity };
      if (part[0].time - row.last > TOGETHER) rows.set(key, { times: row.times + 1, last: part.at(-1).time, steps: part.map(({ text }) => text) });
    }
    const found = [...rows].filter(([, { times }]) => times >= TIMES).sort((a, b) => b[1].times - a[1].times)[0];
    if (found) return { kind: 'row', key: 'row ' + found[0], steps: found[1].steps, times: found[1].times };
  }
  return null;
}

class Offers {
  // ask(words, choices): shows the offer and gives the answer, or null when nobody answered. free(): whether this is a good moment.
  constructor({ file, now = Date.now, on = () => true, free = async () => true, ask, tell = () => {}, entries = async () => [], same = plain, macros, run, checks = [] }) {
    Object.assign(this, { file, now, on, free, ask, tell, entries, same, macros, run, checks });
    this.state = { no: {}, given: [], starts: [], usual: [] };
    try {
      const { no, given, starts, usual } = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (no && typeof no === 'object' && !Array.isArray(no)) this.state.no = no;
      for (const [name, value] of Object.entries({ given, starts, usual })) if (Array.isArray(value)) this.state[name] = value;
    } catch { /* The first start, or not readable. It begins anew. */ }
  }

  save() {
    try {
      fs.writeFileSync(this.file + '.new', JSON.stringify(this.state), { mode: 0o600 });
      fs.renameSync(this.file + '.new', this.file);
    } catch { /* Then it is forgotten with the next start. */ }
  }

  // Something urgent may come between, and everything else waits for its turn.
  may({ key, urgent, again = 30 * DAY }) {
    const now = this.now(), { no, given } = this.state, said = no[key];
    if (said && (said.times >= 2 || now - said.at < (said.times ? Math.max(again, 3 * DAY) : again))) return false;
    const today = given.filter((time) => now - time < DAY);
    return urgent || today.length < MOST_A_DAY && !(now - Math.max(0, ...today) < REST);
  }

  // What can be offered now, the most pressing first
  async find(habits = true) {
    for (const check of this.checks) {
      const found = await check().catch(() => null);
      if (found && this.may(found)) return found;
    }
    if (!habits) return null;
    const entries = await this.entries(), now = this.now(), taken = new Set((this.macros?.list() ?? []).flatMap(({ steps, schedule }) => [schedule && steps.length === 1 ? 'at ' + this.same(steps[0]) : '', 'row ' + steps.map(this.same).join(' > ')]));
    for (const found of [rowOf(entries, now, this.same), habitAt(entries, now, this.same)]) if (found && !taken.has(found.key) && this.may(found)) return found;
    return null;
  }

  // habits: also what is asked for again and again. That is worth a look after a task, and the warnings are at any time.
  async look({ habits = true } = {}) {
    if (this.looking || !this.on()) return null;
    this.looking = true;
    try {
      if (!await this.free()) return null;
      const found = await this.find(habits);
      // A moment can pass while it was looked for.
      return found && this.on() && await this.free() ? await this.give(found) : null;
    } finally { this.looking = false; }
  }

  words(offer) {
    if (offer.kind === 'habit') return 'You ask for ' + quote(offer.text) + ' around ' + spoken(offer.minute) + (offer.on.length === 1 ? ' every ' + new Date(2000, 0, 2 + offer.on[0]).toLocaleDateString('en-US', { weekday: 'long' }) : offer.on.length === 5 ? ' on weekdays' : ' on most days') + '. Should I do it by myself from now on?';
    if (offer.kind === 'row') return 'You often ask for these one after the other: ' + listed(offer.steps.map(quote)) + '. Should I make them one step, so that you only have to say it once?';
    return offer.words;
  }

  async give(offer) {
    this.state.given = [...this.state.given.filter((time) => this.now() - time < DAY), this.now()];
    const { no } = this.state, choices = offer.choices ?? [YES, LATER, NEVER];
    // Noted first, so that a crash or a restart does not bring it up again at once.
    no[offer.key] = { times: no[offer.key]?.times ?? 0, at: this.now() };
    this.save();
    if (offer.only) { this.tell(offer.words); return { offer, answer: null }; }
    const answer = await this.ask(this.words(offer), choices);
    if (answer === NEVER) no[offer.key].times = 2;
    // No answer can mean that nobody was there, so it only waits.
    else if (answer === LATER) no[offer.key].times++;
    this.save();
    if (answer && ![LATER, NEVER].includes(answer)) await this.take(offer, answer);
    return { offer, answer };
  }

  async take(offer, answer) {
    if (offer.act) return offer.act(answer);
    const name = (words) => { const base = words.slice(0, 50).trim(), had = new Set(this.macros.list().map((macro) => macro.name.toLowerCase())); let made = base; for (let i = 2; had.has(made.toLowerCase()); i++) made = base + ' ' + i; return made; };
    if (offer.kind === 'habit') {
      this.macros.save({ name: name(offer.text), steps: [offer.text], schedule: { at: offer.at, days: offer.on } });
      this.tell('Okay. I do that by myself at ' + spoken(offer.minute) + ' from now on. You can change or remove it under Plugins, Macros.');
    } else {
      const called = name(offer.steps[0] + ' and the rest');
      this.macros.save({ name: called, steps: offer.steps });
      this.tell('Okay. Say “run ' + called + '” and I do them all. You can change or remove it under Plugins, Macros.');
    }
  }

  // The apps that somebody opens after each start of the PC. before: open from the start by themselves. after: open some minutes later.
  // Only their names are kept, for the last ten starts.
  noteStart(before, after) {
    const had = new Set(before), apps = [...new Set(after)].filter((app) => app && !had.has(app)).slice(0, 20), today = dayOf(this.now());
    this.state.starts = [...this.state.starts.filter((start) => start?.day !== today && Array.isArray(start?.apps)), { day: today, apps }].slice(-10);
    this.save();
  }

  // Those of at least four of the last five days
  usualApps(open) {
    const last = this.state.starts.filter(({ day }) => day !== dayOf(this.now())).slice(-5), now = new Set(open), count = new Map();
    for (const { apps } of last) for (const app of apps) count.set(app, (count.get(app) ?? 0) + 1);
    return [...count].filter(([app, times]) => times >= 4 && !now.has(app)).map(([app]) => app).slice(0, 6);
  }

  async started(open) {
    if (!this.on()) return;
    const apps = this.usualApps(open);
    if (!apps.length) return;
    if (this.state.usual.length) { const mine = this.state.usual.filter((app) => !open.includes(app)); return mine.length ? this.run(mine) : undefined; }
    const offer = { key: 'start apps', words: 'You usually open ' + listed(apps) + ' after you start your PC. Should I open ' + (apps.length > 1 ? 'them' : 'it') + '?', choices: ['Open now', 'Every time', LATER, NEVER], again: 20 * HOUR,
      act: (answer) => { if (answer === 'Every time') { this.state.usual = apps; this.save(); } return this.run(apps); } };
    if (this.may(offer) && await this.free()) return this.give(offer);
  }

  clear() { this.state = { no: {}, given: [], starts: [], usual: [] }; fs.rmSync(this.file, { force: true }); }
}

// What can be wrong soon. Each gives an offer, or nothing. They are quick to find out, and each has its own pace.
function warnings({ disk, disks, battery, front, busy, run, now = Date.now }) {
  const pace = (every, work) => { let at = -Infinity; return async () => { if (now() - at < every) return null; at = now(); return work(); }; };
  let stuck = null;
  return [
    async () => {
      const window = await front();
      if (!window?.stuck) { stuck = null; return null; }
      if (stuck?.handle !== window.handle) stuck = { handle: window.handle, since: now() };
      // Many apps hang for a moment and come back.
      if (now() - stuck.since < 45_000) return null;
      return { key: 'stuck ' + window.app, urgent: true, again: 10 * MINUTE, words: (window.app || 'The app in front') + ' has not answered for a while. Should I close it? What is not saved in it would be lost.', choices: ['Close it', LATER, NEVER], act: () => run('close the frozen app') };
    },
    async () => {
      const level = await battery();
      return level?.percent > 0 && !level.plugged && level.percent <= 15 && busy() ? { key: 'battery', urgent: true, only: true, again: HOUR, words: 'Your battery is at ' + level.percent + '%, and I’m still working on something. Plug the PC in, so that it can finish.' } : null;
    },
    pace(30 * MINUTE, async () => {
      const { free, total, name } = await disk();
      return total && free < total * 0.05 && free < 15 * 2 ** 30 ? { key: 'disk ' + name, again: 7 * DAY, words: 'Your drive ' + name + ' has only ' + Math.max(0, free / 2 ** 30).toFixed(1) + ' GB left. When it is full, apps and Windows begin to fail. Should I show what takes up the space?', act: () => run('what takes up my disk space?') } : null;
    }),
    pace(DAY, async () => {
      const bad = (await disks()).find(({ health, alarm }) => health === 'bad' || health === 'warning' || alarm);
      return bad ? { key: 'failing ' + (bad.name ?? ''), urgent: true, only: true, again: 7 * DAY, words: 'Your disk' + (bad.name ? ' ' + bad.name : '') + ' reports that something is wrong with it. Copy what matters to you to another place soon.' } : null;
    }),
  ];
}

module.exports = { Offers, warnings, habitAt, rowOf, YES, LATER, NEVER };
