const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { lasting } = require('./when.cjs');
const { plainWords } = require('./pronounce.cjs');
const { EVENTS, describe, lacks } = require('./events.cjs');

// Watches the screen on this PC. It waits for something that the user wants to hear about, and, if the user turned it on,
// keeps a diary of the words on the screen in memory.
// How to watch is chosen once, when a watch starts, from a quick look at the window: its own text, a tab through the browser
// extension, the words in its picture (games, videos), the sound of this PC, notifications, or an AI that looks now and then.
// After that only the chosen way runs. It is chosen again only when the window begins to behave differently.
// These parts belong to the system:
// peek({ window, text }) gives { window, title, app, full, text, stuck, web, page }, { gone }, or { own }.
// view({ window, read, keep, send }) gives { process, covered, black, sign, text, image }, { minimized }, or { gone }.
// view({ picture, name, read, keep }) does the same with a picture of a video that the browser extension took.
// notices() gives { allowed, items: [{ id, app, text }] }.
// events: what happens without anything to see, such as the end of a download. See events.cjs.
// objects.watch(window, name, alone) gives { name, look(image) } for something that WormDive learned to recognize in a game.

const MOST = 10, KEPT = [10, 30, 60], LONGEST = 12 * 60;
// The PC rests at least this many times longer than a check took, so quick checks come often and slow ones do not load it.
// Words in a game are gone again after a few seconds, so its picture is read more often.
const REST = 20, SOONEST = 700, LATEST = 3000, REST_PICTURE = 5, LATEST_PICTURE = 1500;
const WAYS = { sound: 'listening', notices: 'reading new notifications', picture: 'reading its picture', both: 'reading its text and its picture', ai: 'your AI looks now and then', tab: 'reading the text of the page', text: 'reading its text', window: 'watching the window', object: 'recognizing it in the picture of the game' };
// How often the ways that need no quick answer look. The words that were heard have to overlap a little, so that none is cut in two.
const GAPS = { sound: 4000, object: 1500 }, SLOWER = { sound: 3 }, OVERLAP = 2;
// A thing in a game counts at once if it is this sure, and else when it is seen twice in a row. It is gone after three looks without it.
const CLEAR = 0.6, GONE = 3;
const NO_READER = 'Windows cannot read words in pictures on this PC, because none of its languages has a text reader. The user can add one in the Windows settings under Time & language, Language, “Add a language”, for example English (United States), and then try again.';
const big = (text) => text[0].toUpperCase() + text.slice(1);
// How often an AI may look for one watch. A long watch spreads them out.
const LOOKS = 120, NEAREST = 10_000;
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

const plain = (text) => String(text).toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').replace(/(\d) %/g, '$1%').trim();
// Whole words only, so that "done" is not found in "abandoned". Some languages write without spaces.
const letter = /(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}\p{Script=Myanmar}])[\p{L}\p{N}]/u;
function has(text, wanted) {
  for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + 1)) {
    const before = text[at - 1], after = text[at + wanted.length];
    if (!(before && letter.test(before) && letter.test(wanted[0])) && !(after && letter.test(after) && letter.test(wanted.at(-1)))) return true;
  }
  return false;
}
// Recognized letters are easily mixed up, and titles in games are often spaced out: "V I C T 0 R Y".
const alike = (text) => plain(text).replace(/0/g, 'o').replace(/[1|!i]/g, 'l').replace(/5/g, 's').replace(/[^\p{L}\p{N}%]+/gu, ' ').trim()
  .replace(/(?<!\p{L})\p{L}(?: \p{L}){2,}(?!\p{L})/gu, (spaced) => spaced.replace(/ /g, ''));
function mistakes(a, b, most) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let k = 1; k <= b.length; k++) next[k] = Math.min(row[k] + 1, next[k - 1] + 1, row[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
    if (Math.min(...next) > most) return most + 1;
    row = next;
  }
  return row[b.length];
}
// The same, for words that were read from a picture. Long ones may have a wrong letter, numbers may not.
function sees(text, wanted) {
  if (has(plain(text), wanted)) return true;
  const want = alike(wanted), all = alike(text);
  if (!want) return false;
  if (/\p{N}/u.test(wanted)) return want.length > 2 && has(all, want) && [...wanted.matchAll(/\p{N}+/gu)].every(([number]) => has(plain(text), number));
  if (has(all, want)) return true;
  // "GOAL!" is often read as "GOALI".
  if (has(alike(text.replace(/(\p{Lu})[I!|1]+(?!\S)/gu, '$1')), want)) return true;
  const most = Math.floor(want.length / 7), words = all.split(' '), count = want.split(' ').length;
  return most > 0 && words.some((_, i) => want.split(' ').every((one, k) => mistakes(words[i + k] ?? '', one, Math.floor(one.length / 7)) <= Math.floor(one.length / 7)));
}
const COUNT = '(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred|thousand|million|billion)';
const NUMBER = new RegExp('\\b' + COUNT + '(?:[ -]+(?:and )?' + COUNT + ')+\\b', 'g');
// Words that sound the same are written in several ways: "Jon" and "John", "Caitlyn" and "Caitlin", "42" and "forty-two".
const heard = (text) => plainWords(String(text)).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(NUMBER, (number) => number.replace(/[ -]|and /g, ''))
  .replace(/'s\b/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  .replace(/ph/g, 'f').replace(/ck|c(?=[aou])/g, 'k').replace(/(?<=[aeiou])h(?=[^aeiou\s])/g, '')
  .replace(/(?<=[aeiou]\S*[^aeiou\s])(?:ey|ie|ee|y)\b/g, 'i').replace(/(?<=[^aeiou\s])y(?=\S)/g, 'i').replace(/(\p{L})\1+/gu, '$1');
// Whether one of these was said. A speech program writes real words, so a wrong letter is another word here, not a mistake.
function hears(text, ways) {
  const all = heard(text);
  return ways.some((way) => { const want = heard(way); return !!want && has(all, want); });
}
// Whether two tiny gray pictures differ in more than a clock or a cursor. A small video moves only a small part.
const LITTLE = 0.006;
function moved(a, b, part = 0.03) {
  if (!a || !b || a === b) return false;
  const one = Buffer.from(a, 'base64'), two = Buffer.from(b, 'base64');
  let count = 0;
  for (let i = 0; i < one.length; i++) if (Math.abs(one[i] - two[i]) > 10) count++;
  return count > one.length * part;
}

// Clocks and counters move all the time and are no news.
const steady = (text) => plain(text).replace(/\p{N}+/gu, '#');
// Pages put the number of new messages before their title.
const named = (title) => steady(title).replace(/^[([]#\+?[)\]] ?/, '');

// Numbers of cards never go into the diary.
function withoutCards(text) {
  return text.replace(/\b\d(?:[ -]?\d){12,18}\b/g, (found) => {
    const digits = found.replace(/\D/g, '').split('').reverse().map(Number);
    const sum = digits.reduce((all, digit, i) => all + (i % 2 ? (digit * 2 > 9 ? digit * 2 - 9 : digit * 2) : digit), 0);
    return sum % 10 ? found : '[hidden]';
  });
}

const pausedWords = (macros) => macros.length ? ' ' + (macros.length === 1 ? 'Your macro “' + macros[0].macro.name + '” is' : 'Your macros ' + macros.map(({ macro }) => '“' + macro.name + '”').join(', ') + ' are') + ' paused. You can go on with ' + (macros.length === 1 ? 'it' : 'them') + ' under Plugins, Macros.' : '';

class Watcher {
  // tell: says to the user what happened. diary, minutes, skip: what the user chose. away: the PC is locked or asleep. slow: it runs on battery.
  // paused(id): the user ended what a macro waits for.
  // hear(seconds): the words of the last seconds. judge({ image, what }): whether an AI sees it. act: starts a task.
  constructor({ peek, view, notices, hear, judge, act, stops = () => 0, canSee = () => true, find, tell, web, events, objects = () => null, paused = () => {}, awake = async () => {}, covered = () => false, changed = () => {}, diary = () => false, minutes = () => 30, skip = () => '', away = () => false, slow = () => false, turn = () => {}, now = Date.now, pause = 500 }) {
    Object.assign(this, { peek, view, notices, hear, judge, act, stops, canSee, find, tell, web, events, objects, paused, changed, isOn: diary, awake, covered, minutes, skip, away, slow, turn, now, pause });
    this.watches = [];
    // Several watches on one window share one look at it.
    this.shared = new Map();
    // What is to be done as soon as no other task runs.
    this.queue = [];
    this.entries = [];
    this.seen = new Map();
  }

  get on() { return this.isOn(); }
  get active() { return this.on || this.watches.length > 0 || this.queue.length > 0; }
  // The sound of this PC is kept as long as somebody waits for a word in it.
  get hears() { return this.watches.some(({ way }) => way === 'sound'); }
  state() { return { diary: this.on, covered: this.covered(), minutes: this.minutes(), skip: this.skip(), watches: this.watches.map((watch) => ({ id: watch.id, say: watch.say, until: watch.ends, where: (watch.title || watch.app || '').slice(0, 120), how: this.how(watch), then: watch.macro ? 'run your macro “' + watch.macro.name + '”' : watch.then, macro: !!watch.macro, again: !!watch.again, ...(watch.way === 'ai' && { looks: { asked: watch.asked, most: watch.looks } }), lost: watch.out > 1 })) }; }

  how({ way, pictured }) { return (this.events?.[way]?.how ?? WAYS[way]) + (pictured ? ' and the picture of its video' : ''); }

  // What the user left out, by the name of the app or anything in the title
  leftOut({ title = '', app = '' }) {
    const names = this.skip().split(/[,\n]/).map(plain).filter(Boolean), said = plain(app + ' ' + title);
    return SECRETS.test(app) || names.some((name) => said.includes(name));
  }

  hidden({ title = '', app = '', full = '' }) { return this.leftOut({ title, app }) || isPrivate({ title, app, full }); }

  wait() {
    const picture = this.watches.some(({ way, pictured }) => ['picture', 'both'].includes(way) || pictured), took = this.took ?? 0;
    const usual = Math.max(SOONEST, picture ? Math.min(LATEST_PICTURE, took * REST_PICTURE) : Math.min(LATEST, took * REST)) * (this.slow() ? 3 : 1);
    // With nothing but slow ways, there is no reason to wake up in between.
    return this.on || this.queue.length || !this.watches.length ? usual : Math.max(usual, Math.min(...this.watches.map((watch) => this.gap(watch))));
  }

  gap({ way }) { return (this.events?.[way]?.gap ?? GAPS[way] ?? 0) * (this.slow() ? SLOWER[way] ?? 2 : 1); }

  // Goes on as long as there is something to watch.
  start() {
    if (this.closed || this.timer || !this.active) return;
    this.timer = setTimeout(async () => { const began = performance.now(); this.ticking = true; await this.tick().catch(() => {}); this.took = performance.now() - began; this.ticking = false; this.timer = null; this.start(); }, this.wait());
  }

  // Something new may need the next look sooner than what was there before.
  hurry() {
    if (this.timer && !this.ticking) { clearTimeout(this.timer); this.timer = null; }
    this.start();
  }

  // The settings changed.
  refresh() {
    if (!this.on) this.forget();
    this.hurry();
    this.changed();
  }

  forget() { this.entries = []; this.seen.clear(); this.last = ''; }

  async tick() {
    // What happened while the PC was locked is still looked for. Only an AI does not look late.
    const away = this.away(), looks = ({ way }) => !away || this.events?.[way]?.locked;
    for (const watch of [...this.watches]) if (this.now() >= watch.ends && (watch.way === 'ai' || looks(watch) && (watch.late = (watch.late ?? 0) + 1) > (this.events?.[watch.way] ? 1 : 5))) this.done(watch, watch.again ? 'I stopped watching, because the time is over: ' + watch.say : 'I stopped watching, because it did not happen in time: ' + watch.say);
    await this.refreshCovered().catch(() => {});
    this.shared.clear();
    if (!away) await this.goOn().catch(() => {});
    // Side by side, so that a slow one holds up no other.
    await Promise.all(this.watches.filter(looks).map((watch) => {
      if (watch.busy) return null;
      watch.busy = true;
      const work = this.check(watch).catch(() => {}).finally(() => { watch.busy = false; });
      return Promise.race([work, delay(2000, null, { ref: false })]);
    }));
    if (this.on && !away) await this.note().catch(() => {});
  }

  // Whether covered windows have to go on drawing for this one. The extension sees pages without it.
  awakeFor({ way, web, window, place, film, pictured }) { return this.covered() && web && !!window && ['text', 'both', 'picture', 'ai', 'object'].includes(way) && !place || !!(this.covered() && place && pictured && !film); }

  // Said again at every check, and ended as soon as nothing needs it.
  async refreshCovered() {
    const need = !this.closed && !this.away() && this.watches.some((watch) => this.awakeFor(watch));
    if (!need && !this.awakeNow) return;
    this.awakeNow = need;
    await this.awake(need);
  }

  // until: appears, disappears, closes, changes, seen, said, notified, object_appears, object_gone, or one of EVENTS. text: the words it is about.
  // alone(name): whether the user plays that game alone. what: for an AI that looks.
  // then: what to do afterwards. again: go on and tell every time. agree({ title, every, most }): whether an AI may look.
  async add({ until, text, alike, what, window: named, picture, level, job, minutes = until === 'seen' ? 20 : EVENTS[until] ? LONGEST : 60, say, then, again }, agree = async () => true, asked = '', alone = async () => false) {
    if (this.watches.filter(({ macro }) => !macro).length >= MOST) throw new Error('WormDive already watches for ' + MOST + ' things. Stop one first.');
    if (['appears', 'disappears', 'said', 'object_appears', 'object_gone'].includes(until) && !text) throw new Error('Give the words in text.');
    if (until === 'seen' && !what) throw new Error('Say in what how it looks when it happens.');
    const about = { until, text, alike, what, picture, minutes, say, then, again, asked };
    const declined = { declined: true, note: 'The user does not want that. Do not ask again.' };
    if (EVENTS[until]) return await this.addEvent({ ...about, window: named, level, job }, agree) ?? declined;
    if (then && until !== 'seen' && !await agree({})) return declined;
    if (until === 'said') {
      if (!this.hear) throw new Error('The sound of this PC cannot be heard here.');
      return this.begin({ title: 'the sound of this PC' }, about, { way: 'sound', began: this.now(), heardAt: this.now() });
    }
    if (until === 'notified') {
      return this.beginNotices(about, named);
    }
    let window;
    if (named) {
      const found = await this.find(named);
      // It may be a tab behind others.
      const place = !found.length && !['closes', 'seen'].includes(until) && await this.web?.locate({ named });
      if (place) return this.addTab(place, about);
      if (!found.length) throw new Error('No open window fits “' + named + '”. Use find_windows, or leave window out for the one in front.');
      // The dialog of a window has the same app, so the one in front of the others is taken.
      window = found[0].handle;
    }
    const look = (words) => this.peek({ ...(window && { window }), text: words });
    let seen = await look(!['closes', 'seen', 'object_appears', 'object_gone'].includes(until));
    // What a browser shows says only after a moment whether it is private.
    for (let i = 0; i < 16 && CHROMIUM.test(seen.app) && !seen.full; i++) { await delay(this.pause); seen = await look(false); }
    if (seen.gone || seen.own) throw new Error('No window is there to watch.');
    if (this.hidden(seen)) throw new Error('WormDive does not watch private windows, password managers, or apps that the user left out.');
    if (until === 'closes') return this.begin(seen, about, { way: 'window' });
    if (/^object/.test(until)) return this.addObject(seen, about, alone);
    if (until === 'seen') {
      if (!this.view || !this.judge || !this.canSee()) throw new Error('The AI the user chose cannot look at pictures. It needs a model that can see.');
      const every = Math.max(NEAREST, Math.min(LONGEST, minutes) * 60_000 / LOOKS);
      // Through the extension a video is seen also behind other tabs and windows.
      const place = BROWSERS.test(seen.app) ? await this.web?.locate({ title: seen.title, app: seen.app }) : null, film = place && await this.web.film?.(place);
      if (!await agree({ title: seen.title || seen.app, every: lasting(every), most: Math.min(LOOKS, Math.ceil(minutes * 60_000 / every)) })) return declined;
      return this.begin(seen, about, { way: 'ai', every, looks: LOOKS, askAt: this.now() + 3000, ...(film?.image && { place }) });
    }
    if (until === 'appears' && !again && has(plain(seen.title + '\n' + seen.text), plain(text))) return this.begin(seen, about, { way: 'text' });
    // One quick look at everything at once decides how to go on.
    const [place, ...views] = await Promise.all([BROWSERS.test(seen.app) && this.web?.locate({ title: seen.title, app: seen.app }), ...this.glances(seen.window)]);
    const [first, second, third] = views, moving = moved(first?.sign, second?.sign) || moved(second?.sign, third?.sign) || moved(first?.sign, second?.sign, LITTLE) && moved(second?.sign, third?.sign, LITTLE);
    const poor = unread(seen) || seen.text.trim().length < 40, drawn = !!first?.sign && !first.black;
    // Words of a game or a video are only in its picture. The other text of a page says nothing about them.
    let pictured = drawn && until !== 'changes' && (picture || poor || moving);
    const blind = pictured && first.ocr === false;
    if (blind && (picture || poor && !place)) throw new Error(NO_READER);
    if (blind) pictured = false;
    if (place && !(picture && pictured)) return this.addTab(place, about, { shown: seen, first, pictured: pictured && moving, blind });
    if (!pictured && until !== 'changes' || until === 'changes' && !drawn) for (let i = 0; i < 16 && unread(seen); i++) { await delay(this.pause); seen = await look(true); }
    if (seen.stuck && !pictured) throw new Error('That window does not say what is in it. Try again when it answers.');
    if (until === 'changes' && (unread(seen) || !seen.text.trim())) {
      if (!drawn) throw new Error('Nothing in that window can be read or seen now. Bring it into view and try again.');
      if (moving) throw new Error('That picture moves all the time, so “changes” means nothing there. Use until seen and say in what how it looks when it happens.');
      return this.begin(seen, about, { way: 'picture', sign: third?.sign ?? first.sign });
    }
    if (!pictured && !seen.text.trim()) throw new Error('Nothing in that window can be read or seen now. Bring it into view and try again.');
    return this.begin({ ...seen, seen: first?.text }, about, { blind, way: pictured ? (picture || !seen.text.trim() && !seen.web ? 'picture' : 'both') : 'text' });
  }

  async beginNotices(about, named, more) {
    const now = await this.notices?.();
    if (!now?.allowed) throw new Error('Windows does not let WormDive see notifications. The user can allow it in the Windows settings under Privacy, Notifications.');
    return this.begin({ title: named ? 'notifications of ' + named : 'notifications' }, about, { way: 'notices', from: named && plain(named), known: new Set(now.items.map(({ id }) => id)), ...more });
  }

  // What needs no window. Null: the user does not want what should be done then.
  async addEvent(wish, agree, more) {
    const { until, window, then, again } = wish, source = this.events?.[EVENTS[until]], missing = lacks(wish);
    if (!source) throw new Error('That cannot be watched here.');
    if (missing) throw new Error(missing);
    if (window && this.leftOut({ app: window })) throw new Error('WormDive does not watch password managers or apps that the user left out.');
    const { on, already, note, met = on, ...begun } = await source.begin({ ...wish, always: !!more });
    if (already || on && !again) return { already: true, note: (note ?? big(describe(wish)) + ' already.') + (then && met ? ' Do now what the user wanted afterwards.' : '') };
    if (then && !await agree({})) return null;
    return this.begin({ title: begun.title }, wish, { way: EVENTS[until], level: wish.level, ...begun, met: !!on, ...more });
  }

  // A macro that starts by itself. fire: starts it. It goes on until the user pauses it, and it starts again with WormDive.
  async follow({ id, name, on }, fire) {
    const about = { ...on, say: big(describe(on)), again: true, minutes: LONGEST }, more = { macro: { id, name }, fire, ends: Infinity };
    return on.until === 'notified' ? this.beginNotices(about, on.window, more) : this.addEvent(about, async () => true, more);
  }
  leave(id) { for (const watch of this.watches.filter(({ macro }) => macro?.id === id)) this.drop(watch); }

  // For plain words without an AI. Gives what is said to the user.
  async quick({ until = 'downloaded', amount: level, text: window }) {
    try {
      if (until === 'battery') until = await this.events.power.toward(level);
      const wish = { until, level, window }, what = describe(wish);
      if (this.watches.some((watch) => watch.own && watch.until === until && watch.level === level && (!window || plain(watch.title) === plain(window)))) return 'I’m already watching for that.';
      const { already, note, count } = await this.add({ ...wish, say: until === 'app_starts' ? big(window) + ' is open now.' : until === 'app_ends' ? big(window) + ' has ended.' : big(what) + '.' });
      if (already) return note;
      const watch = this.watches.at(-1);
      watch.own = true;
      return 'I’ll tell you when ' + (until !== 'downloaded' ? what : watch.count === 1 ? 'the download is done' : 'all ' + watch.count + ' downloads are done') + '.';
    } catch (error) { if (error.told) return error.message; throw error; }
  }

  // Only in games that the user plays alone, and only on this PC. No AI sees the picture.
  async addObject(seen, about, alone) {
    const objects = this.objects();
    if (!objects || !this.view) throw new Error('Recognizing objects is unavailable.');
    const thing = await objects.watch(seen.window, about.text, alone), now = await this.view({ window: seen.window, send: 'one' });
    if (!now.image || now.black) throw new Error('Nothing in that window can be seen now. Bring it into view and try again.');
    const there = (await thing.look(now.image)).some(({ name }) => name === thing.name), gone = about.until === 'object_gone';
    if (gone ? !there : there && !about.again) return { already: true, note: '“' + thing.name + '” is ' + (gone ? 'not there. Look at the game, and teach it again with learn_object if it is.' : 'there already.' + (about.then ? ' Do now what the user wanted afterwards.' : '')) };
    return this.begin(seen, about, { way: 'object', thing, sign: now.sign, met: !gone && there });
  }

  // The picture now with its words, and two more to see whether it moves.
  glances(window) {
    if (!this.view) return [];
    const later = (ms) => delay(Math.min(ms, this.pause)).then(() => this.view({ window })).catch(() => null);
    return [this.view({ window, read: 'all' }).catch(() => null), later(250), later(500)];
  }

  async addTab(place, about, { shown, first, pictured = false, blind = false } = {}) {
    if (this.leftOut({ title: place.title, app: place.browser })) throw new Error('The user left out this page, so WormDive does not watch it.');
    const [seen, film] = await Promise.all([this.web.glance(place), about.until === 'changes' ? null : this.web.film?.(place)]);
    if (!seen || seen.gone) throw new Error('That page cannot be read now. Try again.');
    // A video in the page is watched too. The extension sees most of them everywhere, others only while their tab is the open one.
    if (film?.image && !film.paused) {
      first = await this.view({ picture: film.image, name: place.browser + place.tab, read: 'all' }).catch(() => null) ?? first;
      blind = first?.ocr === false;
      pictured = !blind;
      if (blind && about.picture) throw new Error(NO_READER);
    }
    return this.begin({ ...seen, app: place.browser, full: '', window: shown?.window, process: shown?.process, seen: pictured ? first?.text : undefined }, about, { way: 'tab', blind, place, pictured, film: !!film?.image });
  }

  begin(seen, { until, text, alike, what, minutes, say, then, again, asked: request }, how) {
    const wanted = text && plain(text), looksAt = !/^object/.test(until), page = plain((seen.title ?? '') + '\n' + (seen.text ?? '')), there = text && looksAt && (has(page, wanted) || seen.seen && sees(seen.seen, wanted));
    if (until === 'appears' && there && !again) return { already: true, note: '“' + text + '” is there already.' + (then ? ' Do now what the user wanted afterwards.' : '') };
    if (until === 'disappears' && !there) return { already: true, note: '“' + text + '” is not there. Give the words exactly as the window shows them.' };
    const watch = { id: randomUUID(), until, wanted, alike, what, say, then, again, request, runs: 0, met: !!there && until === 'appears', window: seen.window, app: seen.app, process: seen.process, web: seen.web || !!how.place, title: seen.title, start: steady(seen.text ?? ''), ends: this.now() + Math.min(LONGEST, minutes) * 60_000, turn: 0, asked: 0, ...how };
    if (!how.macro && this.watches.filter(({ macro }) => !macro).length >= MOST) throw new Error('WormDive already watches for ' + MOST + ' things. Stop one first.');
    this.watches.push(watch);
    this.hurry();
    this.changed();
    const web = seen.web && ['text', 'both', 'picture', 'ai', 'object'].includes(watch.way);
    if (watch.blind) return { watching: true, in: seen.title || seen.app, for: lasting(watch.ends - this.now()), how: this.how(watch), note: 'Tell the user this: only the text there is watched, not the words in its picture or video. ' + NO_READER };
    return { watching: true, in: seen.title || seen.app, for: lasting(watch.ends - this.now()), how: this.how(watch),
      ...(watch.way === 'tab' ? { note: 'It works in the background, as long as that tab stays open.' + (watch.pictured && !watch.film ? ' What a video shows is seen only while its tab is in view.' : '') }
        : web && { note: 'Tell the user this: ' + (this.covered() ? 'that window may be covered, but not minimized, because it stops updating then.' : 'a part of that window must stay in view, not minimized or fully covered, because it stops updating then. The user can let covered windows go on under Personal, Memory.') + (BROWSERS.test(seen.app) ? ' That tab must stay the open one. With the browser extension, under Connections, Browser, the text of a page needs neither.' : ' For a message in a chat app, until notified works without that.') }) };
  }

  // It happened, or it did not and never will.
  done(watch, text, happened = false) {
    if (!this.watches.includes(watch)) return;
    if (!happened || !watch.again) this.drop(watch, happened);
    // The macro has its own place where it says how it went.
    if (watch.fire && happened) return watch.fire();
    this.tell(text);
    // What it does can bring the same thing about again, so there is one at a time, and an end to it.
    if (happened && watch.then && this.doing !== watch.id && !this.queue.some(({ id }) => id === watch.id) && watch.runs++ < 20) {
      this.queue.push({ id: watch.id, text: watch.then, asked: watch.request, stops: this.stops(), until: this.now() + 30 * 60_000 });
      this.changed();
      this.hurry();
    }
  }

  // Starts what is to be done next, if nothing else runs.
  async goOn() {
    const [next] = this.queue;
    if (!next || this.doing) return;
    if (this.now() < next.until) {
      this.doing = next.id;
      if (!await this.act(next, () => { this.doing = null; })) { this.doing = null; return; }
      if (next.stops !== this.stops()) this.doing = null;
    } else this.tell('I did not do what you wanted afterwards, because the PC was locked or another task was still running.');
    this.queue = this.queue.filter((other) => other !== next);
    this.changed();
  }

  // on: whether it is so now. Told once each time it begins.
  met(watch, on) {
    if (on && !watch.met) { watch.met = true; this.done(watch, watch.say, true); }
    else if (!on) watch.met = false;
  }

  async check(watch) {
    if (!this.watches.includes(watch)) return;
    // A timer may ring a little early.
    const now = this.now(), gap = this.gap(watch);
    // Listening has a beat of its own, which all words share.
    if (gap && watch.way !== 'sound' && watch.nextAt > now && watch.nextAt <= now + gap && now < watch.ends) return;
    watch.nextAt = now + gap * 0.9;
    watch.turn++;
    if (this.events?.[watch.way]) return this.happens(watch, this.events[watch.way]);
    if (watch.way === 'object') return this.spot(watch);
    if (watch.way === 'sound') return this.listen(watch);
    if (watch.way === 'notices') return this.notified(watch);
    if (watch.way === 'ai') return this.look(watch);
    if (watch.way === 'tab') {
      const seen = await this.once('tab ' + watch.place.browser + watch.place.tab, () => this.web.glance(watch.place));
      if (seen?.gone) return this.done(watch, 'The page I was watching has closed: ' + watch.title + '.');
      watch.silent = seen ? 0 : (watch.silent ?? 0) + 1;
      if (watch.silent === 20 && !watch.warned) { watch.warned = true; this.tell('The browser with “' + watch.title.slice(0, 60) + '” does not answer. I’ll go on when it does.'); }
      const read = watch.pictured ? await this.filmed(watch) ?? await this.pictureOf(watch, plain(seen?.title || watch.place.title)) : null;
      if (!watch.pictured && !watch.blind && watch.until === 'appears' && this.view && watch.turn % 5 === 0) if ((await this.web.film?.(watch.place))?.paused === false) watch.pictured = true; else if (watch.window) await this.begins(watch, plain(seen?.title || watch.place.title));
      if (seen || read) this.compare(watch, { title: seen?.title ?? '', text: seen?.text ?? '', seen: read?.text });
      return;
    }
    if (watch.way === 'picture') {
      if (BROWSERS.test(watch.app)) {
        const front = await this.peek({ window: watch.window, text: false });
        if (!front.gone && named(front.title) !== named(watch.title)) { watch.hint = null; return; }
      }
      const read = await this.pictureOf(watch);
      if (!read) return;
      if (watch.until === 'changes') {
        // Twice, so that a passing shadow or a tooltip is not the news.
        const now = moved(watch.sign, read.sign);
        if (now && watch.hint) { watch.sign = read.sign; watch.hint = false; this.done(watch, watch.say, true); } else watch.hint = now;
      } else this.compare(watch, { title: '', text: '', seen: read.text });
      return;
    }
    const words = watch.until !== 'closes', seen = await this.once((words ? 'text ' : 'title ') + watch.window, () => this.peek({ window: watch.window, text: words }));
    // Windows gives the number of a closed window to another one some day.
    if (seen.gone || seen.process !== watch.process) return watch.until === 'closes' ? this.done(watch, watch.say, true) : this.lost(watch);
    if (watch.until === 'closes') return;
    // Another tab is open there now, and its words say nothing about this one.
    const other = BROWSERS.test(seen.app) && named(seen.title) !== named(watch.title) && watch.until !== 'appears';
    if (other) { watch.hint = null; return; }
    // A video that begins later is noticed at every fifth look.
    if (watch.way === 'text' && !watch.blind && watch.until === 'appears' && this.view && watch.turn % 5 === 0) {
      const now = await this.begins(watch);
      if (seen.web) this.outOfView(watch, now);
    }
    const read = watch.way === 'both' ? await this.pictureOf(watch) : null, text = seen.stuck || unread(seen) ? '' : seen.text;
    this.compare(watch, { title: seen.title, text, seen: read?.text });
  }

  async happens(watch, source) {
    const { on, happened, text, over } = await source.look(watch, (work) => this.once(source.key, work));
    if (over) this.done(watch, over + (watch.own ? '' : ' I stopped watching for this: ' + watch.say));
    else if (happened) this.done(watch, watch.own && text || watch.say, true);
    else if (on !== undefined) this.met(watch, on);
  }

  async spot(watch) {
    if (BROWSERS.test(watch.app)) {
      const front = await this.peek({ window: watch.window, text: false });
      if (!front.gone && named(front.title) !== named(watch.title)) return;
    }
    const seen = await this.once('one ' + watch.window, () => this.view({ window: watch.window, send: 'one' })).catch(() => null);
    if (!seen) return;
    if (seen.gone || seen.process !== undefined && seen.process !== watch.process) return this.lost(watch);
    this.outOfView(watch, seen);
    if (seen.minimized || seen.black || !seen.image) return;
    // The same picture shows the same things. Something tiny may not change its small copy, so now and then it is looked at anyway.
    if (!watch.hint && seen.sign === watch.sign && (watch.same = (watch.same ?? 0) + 1) < 5) return;
    watch.sign = seen.sign;
    watch.same = 0;
    const began = performance.now();
    let things;
    try { things = await this.once('things ' + watch.window, () => watch.thing.look(seen.image)); watch.failed = 0; }
    catch (error) { if ((watch.failed = (watch.failed ?? 0) + 1) > 3) this.done(watch, 'I stopped watching, because I could not recognize anything. ' + error.message); return; }
    // Where recognizing takes long, it rests longer.
    watch.nextAt = Math.max(watch.nextAt, this.now() + (performance.now() - began) * REST_PICTURE);
    const sure = Math.max(0, ...things.filter(({ name }) => name === watch.thing.name).map((one) => one.sure)), appears = watch.until === 'object_appears';
    watch.times = sure ? (watch.times > 0 ? watch.times : 0) + 1 : (watch.times < 0 ? watch.times : 0) - 1;
    const there = sure >= CLEAR || watch.times > 1, gone = watch.times <= -GONE;
    watch.hint = !there && !gone;
    if (there || gone) this.met(watch, appears ? there : gone);
  }

  // Whether a video plays there now. title: only while the window shows that page.
  async begins(watch, title) {
    const front = title && await this.peek({ window: watch.window, text: false }).catch(() => null);
    const now = title && !plain(front?.title ?? '').startsWith(title) ? null : await this.view({ window: watch.window }).catch(() => null);
    watch.moves = moved(watch.sign, now?.sign, LITTLE) ? (watch.moves ?? 0) + 1 : 0;
    watch.sign = now?.sign;
    if (watch.moves > 2) { if (watch.way === 'tab') watch.pictured = true; else watch.way = 'both'; }
    return now;
  }

  lost(watch) { this.done(watch, 'The window I was watching has closed: ' + (watch.title || watch.app) + '.'); }

  once(key, work) {
    if (!this.shared.has(key)) this.shared.set(key, work());
    return this.shared.get(key);
  }

  // The words in the video of a tab, from the picture that the extension gives.
  async filmed(watch) {
    const film = await this.once('film ' + watch.place.browser + watch.place.tab, () => this.web.film?.(watch.place));
    watch.film = !!film?.image;
    if (!film?.image) return null;
    const seen = await this.once('read ' + watch.place.browser + watch.place.tab, () => this.view({ picture: film.image, name: watch.place.browser + watch.place.tab, read: this.slow() ? 'next' : 'all' })).catch(() => null);
    if (seen?.ocr === false) return this.unreadable(watch);
    return seen && this.together(watch, seen);
  }

  // The words in the picture of the window. title: only while it shows that page.
  async pictureOf(watch, title) {
    if (title) {
      const now = await this.once('title ' + watch.window, () => this.peek({ window: watch.window, text: false }));
      if (now.gone || !plain(now.title).startsWith(title)) return null;
    }
    const reads = this.watches.some((other) => other.window === watch.window && other.way !== 'ai' && other.until !== 'changes');
    const seen = await this.once('picture ' + watch.window, () => this.view({ window: watch.window, read: reads ? this.slow() ? 'next' : 'all' : null })).catch(() => null);
    if (!seen) return null;
    if (seen.gone || seen.process !== undefined && seen.process !== watch.process) { if (!watch.place) this.lost(watch); return null; }
    this.outOfView(watch, seen);
    if (seen.minimized || seen.black) return null;
    if (seen.ocr === false && watch.until !== 'changes') return this.unreadable(watch);
    return this.together(watch, seen);
  }

  // The words in the picture cannot be read here. What has other text goes on with that.
  unreadable(watch) {
    if (watch.way === 'picture') { this.done(watch, 'I stopped watching for this: ' + watch.say + ' ' + NO_READER.replace('The user', 'You')); return null; }
    watch.blind = true;
    watch.pictured = false;
    if (watch.way === 'both') watch.way = 'text';
    this.tell('I can only watch the text there, not the words in the picture. ' + NO_READER.replace('The user', 'You'));
    this.changed();
    return null;
  }

  together(watch, seen) {
    // On battery, one check reads only some kinds of letters, the next ones the others. Together they are what is there.
    const text = this.slow() ? (seen.text ?? '') + '\n' + (watch.read ?? '') + '\n' + (watch.older ?? '') : seen.text ?? '';
    watch.older = watch.read;
    watch.read = seen.text ?? '';
    return { ...seen, text };
  }

  // Told once, so that the user does not wait for something that cannot be seen.
  outOfView(watch, seen) {
    const out = seen && (seen.minimized || seen.black || seen.covered && watch.web && !this.awakeFor(watch));
    const before = watch.out > 1;
    watch.out = out ? (watch.out ?? 0) + 1 : 0;
    if (before !== watch.out > 1) this.changed();
    if (watch.out === 2 && !watch.warned) { watch.warned = true; this.tell('I can’t see “' + (watch.title || watch.app).slice(0, 60) + '” while it is ' + (seen.minimized ? 'minimized' : seen.covered ? 'covered' : 'dark') + '. I’ll go on when it is back.'); }
  }

  // All watches listen at the same moments, so that the sound is turned into words once for all of them.
  async listen(watch) {
    const now = this.now(), gap = this.gap(watch), first = watch.heardAt === watch.began;
    if (Math.floor(now / gap) === Math.floor(watch.heardAt / gap)) return;
    // Everything since the last time, and a little more, so that no word is lost at the cut. The first time only what was said since the watch began.
    const seconds = first ? Math.max(1, (now - watch.began) / 1000) : Math.min(35, Math.abs(now - watch.heardAt) / 1000 + OVERLAP);
    watch.heardAt = now;
    const words = await this.once('sound ' + (first ? watch.id : ''), () => this.hear(seconds, first ? watch.began : Math.min(...this.watches.filter(({ way }) => way === 'sound').map(({ began }) => began))));
    this.met(watch, hears(words, [watch.wanted, ...watch.alike ?? []]));
  }

  async notified(watch) {
    const now = await this.notices();
    if (!now?.allowed) return;
    const fresh = now.items.filter(({ id }) => !watch.known.has(id));
    watch.known = new Set(now.items.map(({ id }) => id));
    if (fresh.some(({ app, text }) => !this.leftOut({ app, title: text }) && (!watch.from || plain(app).includes(watch.from) || BROWSERS.test(app.replace(/^(?:google|microsoft|mozilla) /i, '').replace(/^edge$/i, 'msedge')) && plain(text).includes(watch.from)) && (!watch.wanted || has(plain(text), watch.wanted)))) this.done(watch, watch.say, true);
  }

  // An AI gets the last nine moments in one small picture, and only when something moved since it looked last.
  async look(watch) {
    if (watch.thinking) return;
    const now = this.now(), due = now >= watch.askAt;
    if (!due && now < (watch.keptAt ?? 0) + watch.every / 9) return;
    watch.keptAt = now;
    // The user agreed to this page or window, not to what else may be open in it by now. Looked at before and after each picture.
    const film = watch.place && await this.web.film(watch.place);
    const other = async () => {
      const front = film?.image ? { title: film.title, app: watch.app, full: film.title } : await this.peek({ window: watch.window, text: false });
      if (!front.gone && !this.hidden(front) && !(BROWSERS.test(watch.app) && named(front.title) !== named(film?.image ? watch.place.title : watch.title))) { watch.elsewhere = false; return false; }
      watch.new = false;
      await this.view({ window: watch.window, end: watch.id });
      if (!front.gone && !watch.elsewhere) { watch.elsewhere = true; if (!watch.told) { watch.told = true; this.tell('Another page is open where I was looking, so I wait until “' + watch.title.slice(0, 60) + '” is back.'); } }
      return true;
    };
    if (await other()) return;
    const seen = await this.view(film?.image ? { picture: film.image, name: watch.id, keep: watch.id } : { window: watch.window, keep: watch.id });
    if (seen.gone || seen.process !== undefined && seen.process !== watch.process) return this.lost(watch);
    this.outOfView(watch, seen);
    if (seen.minimized || seen.black || !due || watch.asked && !watch.new && !moved(watch.sign, seen.sign)) { watch.new ||= moved(watch.sign, seen.sign); return; }
    watch.sign = seen.sign;
    watch.new = false;
    watch.askAt = now + watch.every;
    if (watch.asked >= watch.looks) return this.done(watch, 'I stopped watching, because the AI has looked ' + watch.looks + ' times and it did not happen: ' + watch.say);
    if (await other() || !this.watches.includes(watch)) return;
    const { image } = await this.view({ window: watch.window, keep: watch.id, send: 'kept' });
    if (!image) return;
    watch.asked++;
    this.changed();
    // The other watches go on while the AI thinks.
    watch.thinking = this.judge({ image, what: watch.what }).then((on) => { watch.failed = 0; this.met(watch, on); }, (error) => {
      watch.failed = (watch.failed ?? 0) + 1;
      if (watch.failed > 2) this.done(watch, 'I stopped watching, because the AI could not look. ' + error.message);
    }).finally(() => { watch.thinking = null; });
  }

  compare(watch, { title, text, seen }) {
    // Without one of its sources nothing can be said to be gone.
    const picture = ['picture', 'both'].includes(watch.way) || watch.pictured, whole = (watch.way === 'picture' || !!text.trim()) && (!picture || seen !== undefined);
    const words = plain(title + '\n' + text), now = steady(text), there = watch.wanted && (has(words, watch.wanted) || !!seen && sees(seen, watch.wanted));
    if (!there && !whole) { if (watch.until !== 'appears') watch.hint = null; return; }
    if (watch.until === 'appears') {
      watch.missed = there ? 0 : (watch.missed ?? 0) + 1;
      if (there || watch.missed >= (picture ? 4 : 2)) this.met(watch, there);
      return;
    }
    const gone = watch.until === 'disappears' ? !there : now !== watch.start;
    // A window that is being drawn anew is empty for a moment, so this has to hold twice. Letters in a picture are missed more often.
    const mark = 'gone', times = seen !== undefined ? 4 : 2;
    watch.times = gone && watch.hint === mark ? watch.times + 1 : 1;
    watch.hint = gone ? mark : null;
    if (gone && watch.times >= times) { watch.start = now; this.met(watch, true); if (watch.until === 'changes') watch.met = false; } else if (!gone) watch.met = false;
  }

  // Gives whether it happened, when the watch is over.
  ended(watch, signal) {
    if (!this.watches.includes(watch)) return Promise.resolve(!!watch.happened);
    if (signal?.aborted) { this.drop(watch); return Promise.resolve(false); }
    signal?.addEventListener('abort', () => this.drop(watch), { once: true });
    return new Promise((resolve) => { watch.onEnd = resolve; });
  }

  // For a step of a macro: waits for all that it began to watch for, and for what is to be done then. Gives the first that did not happen.
  // before: what was watched already. mine: gets the ids. waits(then): whether the next step has to wait for that.
  async through(before, signal, { mine = [], waits = () => true } = {}) {
    const all = this.watches.filter((one) => !before.has(one) && !one.again);
    mine.push(...all.map(({ id }) => id));
    for (const watch of all) {
      if (!await this.ended(watch, signal)) return watch;
      if (watch.then && waits(watch.then)) while (!signal?.aborted && (this.doing === watch.id || this.queue.some(({ id }) => id === watch.id))) await delay(this.pause);
    }
    if (signal?.aborted) this.queue = this.queue.filter(({ id }) => !mine.includes(id));
    return null;
  }

  drop(watch, happened = false) {
    this.watches = this.watches.filter((other) => other !== watch);
    watch.happened = happened;
    if (this.awakeNow) this.refreshCovered().catch(() => {});
    watch.onEnd?.(happened);
    if (watch.way === 'ai') this.view({ window: watch.window, end: watch.id }).catch(() => {});
    this.changed();
  }

  // The user ended it. What a macro waits for would otherwise begin again.
  end(watch) {
    this.queue = this.queue.filter(({ id }) => id !== watch.id);
    this.drop(watch);
    if (watch.macro) this.paused(watch.macro.id);
  }

  what({ macro, ...watch }) {
    const { until, wanted, what, title, app, thing } = watch;
    if (macro || EVENTS[until]) return describe({ ...watch, text: wanted, window: watch.from ?? title }) + (macro ? ', to run your macro “' + macro.name + '”' : '');
    return ({ seen: '“' + what + '”', said: '“' + wanted + '” to be said', notified: wanted ? '“' + wanted + '”' : 'a new one', appears: '“' + wanted + '” to appear', disappears: '“' + wanted + '” to go away', object_appears: '“' + thing?.name + '” to appear', object_gone: '“' + thing?.name + '” to go away', closes: 'the window to close', changes: 'something to change' })[until] + ' in ' + (title || app).slice(0, 60);
  }

  list() {
    const next = this.queue.length ? ' As soon as nothing else runs, I’ll do this: ' + this.queue.map(({ text }) => '“' + text.slice(0, 80) + '”').join(', ') + '.' : '';
    if (!this.watches.length) return next.trim() || 'I’m not watching for anything.';
    return 'I’m watching for ' + (this.watches.length === 1 ? 'one thing' : this.watches.length + ' things') + ': ' + this.watches.map((watch) => this.what(watch)).join('; ') + '.' + next;
  }

  // text: only what is about this
  stop(text) {
    if (text) {
      const about = this.watches.filter((watch) => plain([watch.wanted, watch.what, watch.say, watch.title, this.what(watch)].join('\n')).includes(plain(text))), macros = about.filter(({ macro }) => macro);
      if (!about.length) return 'Nothing like that. ' + this.list();
      for (const watch of about) this.end(watch);
      return 'Okay, I stopped watching for that.' + pausedWords(macros) + (this.watches.length ? ' ' + this.list() : '');
    }
    const count = this.watches.length + this.queue.length, macros = this.watches.filter(({ macro }) => macro);
    this.queue = [];
    for (const watch of this.watches) this.end(watch);
    this.changed();
    return count ? 'Okay, I stopped watching for ' + (count === 1 ? 'that' : 'all ' + count + ' things') + '.' + pausedWords(macros) : 'I wasn’t watching for anything.';
  }

  // The user wants nothing heard any more.
  deafen() { for (const watch of [...this.watches]) if (watch.way === 'sound') this.done(watch, 'I stopped listening, so I also stopped waiting for this: ' + watch.say); }

  // One entry for each window, page, or change, with only the words that were not there before.
  async note() {
    const front = await this.peek({ text: false }), at = this.now();
    if (!this.on || front.gone || front.own || front.stuck || !front.title) return;
    if (this.hidden(front)) { this.last = ''; return; }
    const place = front.window + '\n' + front.title, moved = place !== this.last;
    // The same page is read again only now and then. That is what costs the PC the most.
    if (!moved && Math.abs(at - this.read) < (this.slow() ? 30_000 : 8000)) return;
    this.last = place;
    this.read = at;
    // The extension reads a page with less work for the browser.
    const tab = BROWSERS.test(front.app) && await this.web?.locate({ title: front.title, app: front.app }), page = tab && await this.web.glance(tab);
    const seen = page?.text ? { ...front, ...page, title: front.title, page: true } : await this.peek({ window: front.window, text: true });
    // It may have been turned off, or the window may show another page by now.
    if (!this.on || seen.gone || seen.stuck || this.hidden(seen)) return;
    if (unread(seen)) { this.last = ''; return; }
    // A game or a full-screen video has no text of its own, so its picture is read.
    if (this.view && seen.text.trim().length < 40) {
      const shown = await this.view({ window: front.window, read: 'all' }).catch(() => null);
      if (!this.on || this.hidden(await this.peek({ window: front.window, text: false }))) return;
      if (shown?.text) seen.text += '\n' + shown.text;
    }
    // Letters in a picture are read a little differently each time, so the readings before count too.
    const before = this.seen.get(front.window) ?? [], known = new Set(before.flat()), lines = seen.text.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter((line) => line.length > 1);
    const fresh = lines.filter((line) => !known.has(steady(line)));
    this.seen.delete(front.window);
    this.seen.set(front.window, [lines.map(steady), ...before].slice(0, 3));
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

  close() { this.closed = true; clearTimeout(this.timer); this.refreshCovered().catch(() => {}); this.forget(); }
}

module.exports = { Watcher, KEPT, sees, hears, moved };
