const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { lasting } = require('./when.cjs');

// Watches the screen on this PC without an AI. It does two things: it waits for something that the user wants to hear about,
// and, if the user turned it on, it keeps a diary of the words on the screen in memory.
// web finds and reads tabs through the browser extension, if it is there.
// peek({ window, text }) is the only part that belongs to the system: it gives { window, title, app, full, text, stuck, web, page }, { gone }, or { own }.

const MOST = 10, KEPT = [10, 30, 60], STEP = 2000, LONGEST = 12 * 60;
// Names of browsers' private windows in the languages of most users, and apps that hold secrets.
const PRIVATE = /in[ck]ogni|inprivate|private (?:brows|window|tab)|privat(?:er|es)? (?:modus|fenster|tab)|navigation priv|navegaci[oó]n (?:privada|de inc)|navega[cç][aã]o (?:privada|an[oô]n)|navigazione (?:anonima|in inc)|приват|инкогнито|シークレット|プライベート|无痕|無痕|隐私|시크릿/i;
const SECRETS = /1password|bitwarden|keepass|lastpass|dashlane|nordpass|proton ?pass|keeper|roboform|enpass|authenticator|credential|consent|lockapp|logonui|securityhealth/i;
const BROWSERS = /^(?:chrome|msedge|firefox|brave|opera|vivaldi|chromium|arc|zen|librewolf|waterfox|safari)$/i;

// The words for it differ by language. The brackets that Chromium adds and the missing end of Firefox's titles do not.
// A browser that has not said it yet counts as private too.
const CHROMIUM = /^(?:chrome|msedge|brave|opera|vivaldi|chromium|thorium)$/i;
const isPrivate = ({ title, app, full }) => PRIVATE.test(title) || PRIVATE.test(full) || (CHROMIUM.test(app) && !full) ||
  (full !== title && /[)）]\s*$/.test(full) && !/[)）]\s*$/.test(title)) || (/^firefox$/i.test(app) && !/(?:firefox|nightly|developer edition)\s*$/i.test(title));

// Only the buttons of the browser so far, not the page.
const unread = ({ web, page }) => web && !page;

const plain = (text) => String(text).toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
const letter = /[\p{L}\p{N}]/u;
// Whole words only, so that "done" is not found in "abandoned".
function has(text, wanted) {
  for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + 1)) {
    const before = text[at - 1], after = text[at + wanted.length];
    if (!(before && letter.test(before) && letter.test(wanted[0])) && !(after && letter.test(after) && letter.test(wanted.at(-1)))) return true;
  }
  return false;
}
// Clocks and counters move all the time and are no news.
const steady = (text) => plain(text).replace(/\p{N}+/gu, '#');

// Numbers of cards never go into the diary.
function withoutCards(text) {
  return text.replace(/\b\d(?:[ -]?\d){12,18}\b/g, (found) => {
    const digits = found.replace(/\D/g, '').split('').reverse().map(Number);
    const sum = digits.reduce((all, digit, i) => all + (i % 2 ? (digit * 2 > 9 ? digit * 2 - 9 : digit * 2) : digit), 0);
    return sum % 10 ? found : '[hidden]';
  });
}

class Watcher {
  // tell: says to the user what happened. diary, minutes, skip: what the user chose. away: the PC is locked or asleep. slow: it runs on battery.
  constructor({ peek, find, tell, web, changed = () => {}, diary = () => false, minutes = () => 30, skip = () => '', away = () => false, slow = () => false, turn = () => {}, now = Date.now, pause = 500 }) {
    Object.assign(this, { peek, find, tell, web, changed, isOn: diary, minutes, skip, away, slow, turn, now, pause });
    this.watches = [];
    this.entries = [];
    this.seen = new Map();
  }

  get on() { return this.isOn(); }
  get active() { return this.on || this.watches.length > 0; }
  view() { return { diary: this.on, minutes: this.minutes(), skip: this.skip(), watches: this.watches.map(({ id, say, until }) => ({ id, say, until })) }; }

  hidden({ title = '', app = '', full = '' }) {
    const names = this.skip().split(/[,\n]/).map(plain).filter(Boolean), said = plain(app + ' ' + title);
    return SECRETS.test(app) || isPrivate({ title, app, full }) || names.some((name) => said.includes(name));
  }

  // Goes on as long as there is something to watch.
  start() {
    if (this.closed || this.timer || !this.active) return;
    const next = () => { this.timer = setTimeout(async () => { await this.tick().catch(() => {}); this.timer = null; this.start(); }, this.slow() ? STEP * 3 : STEP); };
    next();
  }

  // The settings changed.
  refresh() {
    if (!this.on) this.forget();
    this.start();
    this.changed();
  }

  forget() { this.entries = []; this.seen.clear(); this.last = ''; }

  async tick() {
    if (this.away()) return;
    for (const watch of [...this.watches]) await this.check(watch).catch(() => {});
    if (this.on) await this.note().catch(() => {});
  }

  // until: appears, disappears, closes, or changes. text: the words it is about.
  async add({ until, text, window: named, minutes = 60, say }) {
    if (this.watches.length >= MOST) throw new Error('WormDive already watches for ' + MOST + ' things. Stop one first.');
    if (['appears', 'disappears'].includes(until) && !text) throw new Error('Give the words that should appear or disappear.');
    let window;
    if (named) {
      const found = await this.find(named);
      // It may be a tab behind others.
      const place = !found.length && until !== 'closes' && await this.web?.locate({ named });
      if (place) return this.addTab(place, { until, text, minutes, say });
      if (!found.length) throw new Error('No open window fits “' + named + '”. Use find_windows, or leave window out for the one in front.');
      // The dialog of a window has the same app, so the one in front of the others is taken.
      window = found[0].handle;
    }
    const look = () => this.peek({ ...(window && { window }), text: until !== 'closes' });
    let seen = await look();
    const place = until !== 'closes' && BROWSERS.test(seen.app) && await this.web?.locate({ title: seen.title, app: seen.app });
    if (place) return this.addTab(place, { until, text, minutes, say });
    // A browser starts to describe its page only when it is asked, which takes some seconds.
    for (let i = 0; i < 16 && (CHROMIUM.test(seen.app) && !seen.full || until !== 'closes' && unread(seen)); i++) { await delay(this.pause); seen = await look(); }
    if (seen.gone || seen.own) throw new Error('No window is there to watch.');
    if (this.hidden(seen)) throw new Error('WormDive does not watch private windows, password managers, or apps that the user left out.');
    if (seen.stuck && until !== 'closes') throw new Error('That window does not say what is in it. Try again when it answers.');
    return this.begin(seen, { until, text, minutes, say });
  }

  async addTab(place, about) {
    if (this.hidden({ title: place.title, app: place.browser })) throw new Error('The user left out this page, so WormDive does not watch it.');
    const seen = await this.web.glance(place);
    if (!seen || seen.gone) throw new Error('That page cannot be read now. Try again.');
    return this.begin({ ...seen, app: place.browser, full: '' }, about, place);
  }

  begin(seen, { until, text, minutes, say }, place) {
    const wanted = text && plain(text), words = plain(seen.title + '\n' + seen.text);
    if (until === 'appears' && has(words, wanted)) return { already: true, note: '“' + text + '” is there already.' };
    if (until === 'disappears' && !has(words, wanted)) return { already: true, note: '“' + text + '” is not there. Give the words exactly as the window shows them.' };
    if (until !== 'closes' && (unread(seen) || !seen.text.trim())) throw new Error('That window shows a picture without readable words, so WormDive cannot tell when it changes. It can only tell when it closes.');
    const watch = { id: randomUUID(), until, wanted, say, place, window: seen.window, app: seen.app, process: seen.process, title: seen.title, start: steady(seen.text), ends: this.now() + Math.min(LONGEST, minutes) * 60_000 };
    this.watches.push(watch);
    this.start();
    this.changed();
    return { watching: true, in: seen.title || seen.app, for: lasting(watch.ends - this.now()),
      ...(place ? { note: 'It works in the background, as long as that tab stays open.' }
        : seen.web && until !== 'closes' && { note: 'Tell the user this: a part of that window must stay in view, not minimized or fully covered, because it stops updating then.' + (BROWSERS.test(seen.app) ? ' That tab must stay the open one. With the browser extension, under Connections, Browser, neither is needed.' : '') }) };
  }

  async check(watch) {
    const done = (text) => { this.drop(watch); this.tell(text); };
    if (this.now() >= watch.ends) return done('I stopped watching, because it did not happen in time: ' + watch.say);
    if (watch.place) {
      const seen = await this.web.glance(watch.place);
      if (!seen) return;
      if (seen.gone) return done('The page I was watching has closed: ' + watch.title + '.');
      return this.compare(watch, seen, done);
    }
    const seen = await this.peek({ window: watch.window, text: watch.until !== 'closes' });
    // Windows gives the number of a closed window to another one some day.
    if (seen.gone || seen.process !== watch.process) return done(watch.until === 'closes' ? watch.say : 'The window I was watching has closed: ' + (watch.title || watch.app) + '.');
    if (watch.until === 'closes' || seen.stuck || unread(seen) || !seen.text.trim()) { watch.hint = null; return; }
    // Another tab is open there now, and its words say nothing about this one.
    if (BROWSERS.test(seen.app) && steady(seen.title) !== steady(watch.title) && watch.until !== 'appears') { watch.hint = null; return; }
    this.compare(watch, seen, done);
  }

  compare(watch, seen, done) {
    if (!seen.text.trim()) { watch.hint = null; return; }
    const words = plain(seen.title + '\n' + seen.text), now = steady(seen.text);
    if (watch.until === 'appears') { if (has(words, watch.wanted)) done(watch.say); return; }
    const met = watch.until === 'disappears' ? !has(words, watch.wanted) : now !== watch.start;
    // A window that is being drawn anew is empty for a moment, so this has to hold twice.
    if (!met) watch.hint = null;
    else if (watch.hint === (watch.until === 'changes' ? now : 'gone')) done(watch.say);
    else watch.hint = watch.until === 'changes' ? now : 'gone';
  }

  drop(watch) {
    this.watches = this.watches.filter((other) => other !== watch);
    this.changed();
  }

  list() {
    if (!this.watches.length) return 'I’m not watching for anything.';
    return 'I’m watching for ' + (this.watches.length === 1 ? 'one thing' : this.watches.length + ' things') + ': ' + this.watches.map(({ until, wanted, title, app }) =>
      ({ appears: '“' + wanted + '” to appear', disappears: '“' + wanted + '” to go away', closes: 'the window to close', changes: 'something to change' })[until] + ' in ' + (title || app).slice(0, 60)).join('; ') + '.';
  }

  stop() {
    const count = this.watches.length;
    this.watches = [];
    this.changed();
    return count ? 'Okay, I stopped watching for ' + (count === 1 ? 'that' : 'all ' + count + ' things') + '.' : 'I wasn’t watching for anything.';
  }

  // One entry for each window, page, or change, with only the words that were not there before.
  async note() {
    const front = await this.peek({ text: false }), at = this.now();
    if (!this.on || front.gone || front.own || front.stuck || !front.title) return;
    if (this.hidden(front)) { this.last = ''; return; }
    const place = front.window + '\n' + front.title, moved = place !== this.last;
    // The same page is read again only now and then. That is what costs the PC the most.
    if (!moved && at - this.read < (this.slow() ? 30_000 : 8000)) return;
    this.last = place;
    this.read = at;
    // The extension reads a page with less work for the browser.
    const tab = BROWSERS.test(front.app) && await this.web?.locate({ title: front.title, app: front.app }), page = tab && await this.web.glance(tab);
    const seen = page?.text ? { ...front, ...page, title: front.title, page: true } : await this.peek({ window: front.window, text: true });
    // It may have been turned off, or the window may show another page by now.
    if (!this.on || seen.gone || seen.stuck || this.hidden(seen)) return;
    if (unread(seen)) { this.last = ''; return; }
    const known = this.seen.get(front.window) ?? new Set(), lines = seen.text.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter((line) => line.length > 1);
    const fresh = lines.filter((line) => !known.has(steady(line)));
    this.seen.delete(front.window);
    this.seen.set(front.window, new Set(lines.map(steady)));
    if (this.seen.size > 20) this.seen.delete(this.seen.keys().next().value);
    if (moved || fresh.length) this.entries.push({ at, app: seen.app, title: seen.title, text: withoutCards([...new Set(fresh)].join('\n').slice(0, 3000)) });
    const oldest = at - this.minutes() * 60_000;
    this.entries = this.entries.filter((entry) => entry.at >= oldest).slice(-600);
  }

  // The diary for an AI, the newest last. find: only what has these words.
  recall({ minutes = this.minutes(), find } = {}) {
    const from = this.now() - minutes * 60_000, wanted = find && plain(find);
    const all = this.entries.filter((entry) => entry.at >= from && (!wanted || has(plain(entry.title + '\n' + entry.text), wanted)));
    const lines = [];
    let left = 12_000;
    for (const entry of all.reverse()) {
      // What was on the screen last matters most, so it gets the most room.
      const text = entry.text.slice(0, lines.length < 4 ? 2500 : 500), line = lasting(Math.max(1000, this.now() - entry.at)) + ' ago, ' + entry.app + ', ' + entry.title + (text ? '\n' + text : '');
      if (line.length > left) break;
      left -= line.length;
      lines.push(line);
    }
    return lines.reverse().join('\n\n');
  }

  do(act) {
    switch (act) {
      case 'on': this.turn(true); return 'Okay, from now on I keep the words on your screen in memory for ' + lasting(this.minutes() * 60_000) + '. Ask me “what did I miss?” or “what was that page?” any time.';
      case 'off': { const was = this.on; this.turn(false); return was ? 'Okay, I stopped, and what I had kept is gone.' : 'I wasn’t keeping what is on your screen.'; }
      case 'list': return this.list();
      case 'stop': return this.stop();
      default: throw new Error('Only the user can do this with the screen diary.');
    }
  }

  close() { this.closed = true; clearTimeout(this.timer); this.forget(); }
}

module.exports = { Watcher, KEPT };
