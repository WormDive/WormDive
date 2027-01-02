const fs = require('node:fs/promises');
const { AppMaps, understand } = require('./app-map.cjs');
const { gameOf } = require('./game-setups.cjs');
const { SECRET } = require('./memory.cjs');
const { agrees, controlRisk, questionRisk } = require('./risk.cjs');
const { nearest, search, theSense } = require('./nearest.cjs');
const { score } = require('./match.cjs');

// Screens that an app or a game draws by itself. Windows knows no controls there, so app-map.cjs sees nothing in them. Only the words that were
// read from the picture say where somebody is. Each screen is known by the words that stay, and where they stand in the window, and by what was
// pressed to get there. So the way to a bag or to an export page is known the next time. Nothing here knows what kind of app it is.
const SCREENS = 40, WORDS = 40, WAYS = 6, STEPS = 5, SHOWN = 12;
// A press counts as the reason for a new screen for this long. Some screens take a while to open.
const OPENS = 8000;
// How much of its steady words have to be there, and how much is enough right after the press that opened it before.
const SAME = 0.6, OPENED = 0.2;
// Seen this often without being there in half of them, a word is no part of the screen.
const PROVEN = 2, JUDGED = 3, HALF = 10;
const LEAVES = /^(?:back|close|exit|leave|return|cancel|done|x|zurück|schließen|schliessen|verlassen|abbrechen|atrás|volver|cerrar|salir|retour|fermer|quitter)$/i;

// What buys, sends, or deletes is no way to anywhere, and neither is what ends the app. The door to a shop is one.
const harms = (text) => !!controlRisk({ kind: 'button', name: String(text).trim() }) || /[$€£¥₩₽]\s?\d|\d\s?[$€£¥₩₽]|\b(?:quit|log ?out|sign ?out|log off|(?:exit|leave) (?:the )?(?:game|match|app)|(?:exit|back) to (?:the )?desktop)\b/i.test(text);

// Numbers change all the time, so a word counts without them: “Gold 1,250” is “Gold”, and a clock is nothing.
const named = (text) => String(text ?? '').normalize('NFKC').split(/\s+/).map((part) => part.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/^\p{N}{2,}[.,:/%]*|[.,:/%x×]*\p{N}[\p{N}.,:/%]*$/gu, ''))
  .filter((part) => (part.match(/\p{L}/gu) ?? []).length > (/\p{N}/u.test(part) ? 1 : 0)).join(' ').trim();
// Letters that are often read for each other become the same, as in picture-words.cjs.
const fold = (text) => named(text).toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '').replace(/0/g, 'o').replace(/[1|!i]/g, 'l').replace(/5/g, 's').replace(/[^\p{L}\p{N}]+/gu, '');
// One letter read wrong in a long word is still the same word.
function near(a, b) {
  if (a === b) return true;
  if (a.length < 6 || Math.abs(a.length - b.length) > 1) return false;
  let at = 0;
  while (at < a.length && a[at] === b[at]) at++;
  return a.slice(at + 1) === b.slice(at + 1) || a.slice(at) === b.slice(at + 1) || a.slice(at + 1) === b.slice(at);
}
// Labels are short. Sentences, addresses, and what somebody writes to somebody else are content, and nobody finds a way by them.
const label = (text) => { const name = named(text), key = fold(name); return key.length > 1 && name.length <= 24 && name.split(' ').length <= 3 && !/[@\\/]|\.\w{2,4}\b/.test(name) && !/\p{L}:\s*\p{L}/u.test(String(text)) && !SECRET.test(String(text)) ? { name, key } : null; };

// What somebody sees of another PC is not about this one, and no screen in it is a place to find again. An app that shows one mostly says so in its name or title.
// The caller can know more: remote and hidden of the window.
const REMOTE = /remote|\b(?:rdp|vnc|ssh)\b|vnc|fern(?:steuer|wart|zugriff)|à distance|a distanza|удал[её]нн|リモート|远程|遠端|원격|virtual (?:machine|desktop|pc)|\bvirtuelle|hypervisor/i;
const keepsOut = ({ app = '', title = '', about = '', remote = false, hidden = false }) => remote || hidden || REMOTE.test(app + ' ' + title + ' ' + about);
// The desktop of a PC inside of a window: its trash, its search, or the clock with the date in the corner.
const DESKTOP = /^(?:recycle bin|this pc|type here to search|papierkorb|dieser pc|papelera(?: de reciclaje)?|este equipo|corbeille|ce pc|cestino|questo pc|lixeira|ごみ箱|回收站|휴지통)$/i;
function showsDesktop(lines, { x, y, width, height }) {
  const texts = lines.map((line) => ({ text: String(line?.name ?? line?.text ?? '').trim(), right: (line?.x - x) / width > 0.85 && (line?.y - y) / height > 0.9 }));
  return texts.some(({ text }) => DESKTOP.test(text)) || texts.some(({ text, right }) => right && /\b\d{1,2}[:.]\d{2}\b/.test(text)) && texts.some(({ text, right }) => right && /\b\d{1,4}[./-]\d{1,2}[./-]\d{1,4}\b/.test(text));
}

const share = (value, from, size) => Math.round((value - from) / Math.max(1, size) * 1000);
// The labels of a picture with their places in thousandths of the window, so that its size does not matter. lines: see listed in picture-words.cjs.
function labels(lines, bounds) {
  const found = [];
  for (const line of Array.isArray(lines) ? lines : []) {
    const text = line?.name ?? line?.text, one = label(text);
    if (!one || !bounds || found.some(({ key }) => key === one.key)) continue;
    found.push({ ...one, x: share(line.x + line.width / 2, bounds.x, bounds.width), y: share(line.y + line.height / 2, bounds.y, bounds.height), tall: share(line.height, 0, bounds.height) });
  }
  return found;
}

// All lines with their edges, also those that are no labels: a price, or the button that buys.
const linesIn = (lines, bounds) => (Array.isArray(lines) && bounds ? lines : []).map((line) => ({ text: String(line?.name ?? line?.text ?? '').trim(), left: share(line.x, bounds.x, bounds.width), top: share(line.y, bounds.y, bounds.height), right: share(line.x + line.width, bounds.x, bounds.width), bottom: share(line.y + line.height, bounds.y, bounds.height) })).filter(({ text }) => text);
// What stands at a place, and whether something around it buys, sells, sends, deletes, or quits. A button is larger than its words.
function around(lines, { x, y }) {
  const by = (wide, tall) => lines.filter((one) => x >= one.left - wide && x <= one.right + wide && y >= one.top - tall && y <= one.bottom + tall);
  return { text: by(12, 12)[0]?.text ?? '', harms: by(50, 45).some(({ text }) => harms(text)) };
}
// “Buy this for 50?”: whatever is pressed there can be the yes to it.
const asksForMore = (lines) => !!questionRisk(lines.map(({ text }) => text).join(' '), 'yes');

const split = (text) => String(text ?? '').split(/[^\p{L}\p{N}’']+/u).map(fold).filter((word) => word.length > 2);
const sameStep = (a, b) => a.keys || b.keys ? a.keys === b.keys : a.click && b.click ? near(fold(a.click), fold(b.click)) : !a.click && !b.click && Math.hypot(a.x - b.x, a.y - b.y) < 25;
// What opens a screen: { keys }, { click } with the words on it, or only the place of something without words. Null for what nobody may press again unasked.
function stepOf({ keys, click, x, y } = {}, bounds) {
  if (keys) { const text = (Array.isArray(keys) ? keys.join('+') : String(keys)).slice(0, 40); return /Delete|Return|F4|Win/.test(text) ? null : { keys: text }; }
  if (click) return harms(String(click)) || agrees(String(click)) ? null : label(click) && { click: label(click).name };
  const place = bounds && Number.isFinite(x) && Number.isFinite(y) ? { x: share(x, bounds.x, bounds.width), y: share(y, bounds.y, bounds.height), wide: Math.round(bounds.width / Math.max(1, bounds.height) * 100) } : null;
  return place && Math.min(place.x, place.y) >= 0 && Math.max(place.x, place.y) <= 1000 ? place : null;
}
const inWords = (step) => step.keys ?? (step.click ? '“' + step.click + '”' : 'a click at ' + Math.round(step.x / 10) + '% across and ' + Math.round(step.y / 10) + '% down');

const isNumber = Number.isFinite;
function readScreen(raw) {
  const words = (Array.isArray(raw?.words) ? raw.words : []).filter((one) => label(one?.name) && [one.x, one.y, one.n, one.of].every(isNumber)).slice(0, WORDS).map(({ name, x, y, n, of }) => ({ name, key: fold(name), x, y, n, of }));
  const ways = (Array.isArray(raw?.ways) ? raw.ways : []).filter((one) => typeof one?.from === 'string' && (one.step?.keys || one.step?.click || isNumber(one.step?.x))).slice(0, WAYS).map(({ from, step, worked, failed }) => ({ from, step, worked: worked || 0, failed: failed || 0 }));
  const out = raw?.out?.keys || raw?.out?.click || isNumber(raw?.out?.x) ? { out: raw.out } : {};
  return words.length ? { ...out, name: String(raw.name ?? '').slice(0, 60), use: String(raw.use ?? '').slice(0, 80), words, ways, other: isNumber(raw.other) ? raw.other : 0, day: String(raw.day ?? '') } : null;
}

// The file, its limits, and the switch are those of AppMaps. In place of the controls by name, each app has its screens by number.
class ScreenMaps extends AppMaps {
  constructor(file, { on, now = Date.now } = {}) {
    super(file, { on });
    Object.assign(this, { now, at: new Map(), pressed: null, out: new Set() });
  }

  load() {
    return this.ready ??= (async () => {
      const early = this.apps;
      this.apps = new Map();
      let saved = {};
      try { saved = JSON.parse(await fs.readFile(this.file, 'utf8')); } catch { /* None was kept, or it cannot be read. */ }
      for (const [app, screens] of Object.entries(saved && typeof saved === 'object' ? saved : {})) if (!this.out.has(app)) this.apps.set(app, new Map(Object.entries(screens ?? {}).map(([id, raw]) => [id, readScreen(raw)]).filter(([, screen]) => screen)));
      for (const [app, screens] of early) this.apps.set(app, screens);
    })();
  }

  // Every page of a browser is another place. Only for one that is played the caller says so with game.
  keyOf(front, game) { const key = front?.app && !front.own ? gameOf(front) : ''; return !key || this.out.has(key) || key.endsWith('/') || key.includes('/') && !game ? '' : key; }

  // Which screen these labels are, or null. by: the press that came just before, as { from, step }, and was: the labels that were there then.
  which(screens, seen, { by = null, was = null } = {}) {
    const all = [...screens], often = new Map();
    for (const [, { words }] of all) for (const { key } of words) often.set(key, (often.get(key) ?? 0) + 1);
    // What only one screen has says more than the tabs that all of them have.
    const weight = ({ key }) => Math.log(1 + all.length / often.get(key));
    let best = null;
    for (const [id, screen] of all) {
      const proven = screen.words.filter(({ n, of }) => of >= PROVEN && n * 2 > of), base = proven.length >= 3 ? proven : screen.words;
      const there = base.filter((word) => seen.some(({ key }) => near(key, word.key))), sum = (list) => list.reduce((total, word) => total + weight(word), 0), part = sum(there) / sum(base);
      const opened = !!by && screen.ways.some(({ from, step }) => from === by.from && sameStep(step, by.step));
      if (there.length < Math.min(opened ? 1 : 2, base.length) || part < (opened ? OPENED : SAME)) continue;
      const known = seen.filter(({ key }) => screen.words.some((word) => near(word.key, key))).length, more = seen.length - known;
      // Much more than this screen ever showed is another screen that has its words too, such as a menu that stays at the side.
      if (!opened && more > Math.max(4, screen.other * 2, base.length)) continue;
      // After a press, a screen with a lot of new words is not the one that was left.
      if (!opened && by?.from === id && was) { const fresh = seen.filter(({ key }) => !was.some((old) => near(old.key, key))).length; if (fresh >= 3 && fresh >= seen.length * 0.3) continue; }
      const still = there.filter((word) => seen.some(({ key, x, y }) => near(key, word.key) && Math.abs(x - word.x) < 60 && Math.abs(y - word.y) < 60)).length / there.length;
      const value = part + still * 0.2 + sum(there) * 0.1 + (opened ? 0.5 : 0);
      if (!best || value > best.value) best = { id, screen, value };
    }
    return best;
  }

  // What is on the screen now. lines: the words that were read, bounds: the window in the same pixels. Gives the screen it is, or null.
  // learn: false only looks. hidden: an app that the user hides, of which nothing is kept.
  see(front, lines, bounds, { game = false, hidden = false, learn = true } = {}) {
    const app = this.on() ? this.keyOf(front, game) : '';
    if (!app) return null;
    // Also what was kept before the user hid it, or before it was known what it shows.
    if (hidden || keepsOut(front) || Array.isArray(lines) && bounds && showsDesktop(lines, bounds)) { this.leaveOut(app); return null; }
    const seen = labels(lines, bounds), screens = this.apps.get(app) ?? new Map(), now = this.now(), before = this.at.get(app);
    const pressed = this.pressed?.app === app && now - this.pressed.when < OPENS ? this.pressed : null, by = pressed?.step ? { from: pressed.from, step: pressed.step } : null;
    const found = seen.length ? this.which(screens, seen, { by, was: pressed?.was }) : null;
    if (!learn) return found && this.view(found);
    let { id, screen } = found ?? {};
    // Still the picture from before the press. It may take a moment.
    const waits = pressed && id === pressed.from && !pressed.changes(seen);
    if (!screen) {
      // Without labels it is no screen to find again: the world of a game, or a picture.
      if (seen.length < 3) {
        const left = by?.from && screens.get(by.from);
        // That may only be the moment before the next screen. Then it is taken back below.
        if (left && !pressed.blank) { pressed.blank = { out: left.out }; left.out = by.step; this.save(); }
        this.at.set(app, { id: '', seen, lines: linesIn(lines, bounds) });
        return null;
      }
      id = String(Math.max(0, ...[...screens.keys()].map(Number)) + 1);
      screen = { name: '', use: '', words: [], ways: [], other: 0, day: '' };
    }
    if (pressed?.blank && screens.has(pressed.from)) screens.get(pressed.from).out = pressed.blank.out;
    const arrived = before?.id !== id;
    if (arrived || !screen.words.length) this.learn(screen, seen);
    if (arrived && by && by.from !== id) {
      this.came(screens, id, screen, by);
      // What opens it says what it is for, in the words of the app. What a key does is often known from elsewhere.
      if (!LEAVES.test(by.step.click ?? '') && (!screen.use || pressed.does)) screen.use = (pressed.does || by.step.click || screen.use).slice(0, 80);
    }
    screen.name ||= this.titleOf(seen);
    screen.day = new Date(now).toISOString().slice(0, 10);
    if (!waits && pressed) this.pressed = null;
    this.at.set(app, { id, seen, lines: linesIn(lines, bounds) });
    if (arrived) this.keepScreen(app, screens, id, screen);
    return this.view({ id, screen });
  }

  leaveOut(app) {
    this.at.delete(app);
    this.pressed = null;
    // Once is enough. It is looked at many times.
    if (this.out.has(app)) return;
    this.out.add(app);
    this.apps.delete(app);
    this.write().catch(() => {});
  }

  // One after the other, because they all use the same file beside it.
  write() { const work = (this.writing ?? Promise.resolve()).then(() => super.write()); this.writing = work.catch(() => {}); return work; }

  // One more visit: what is there again is steady, and what is missing again and again is not.
  learn(screen, seen) {
    for (const word of screen.words) {
      const there = seen.find(({ key }) => near(key, word.key));
      word.of++;
      if (there) { word.n++; Object.assign(word, { x: there.x, y: there.y }); }
      // An update of the app changes more than what was true for a long time should weigh.
      if (word.of > HALF) { word.of /= 2; word.n /= 2; }
    }
    const fresh = seen.filter(({ key }) => !screen.words.some((word) => near(word.key, key)));
    screen.words = screen.words.filter(({ n, of }) => of < JUDGED || n * 2 >= of);
    screen.other = Math.max(Math.round(screen.other * 0.8), screen.words.some(({ of }) => of > 1) ? fresh.length : 0);
    const room = [...screen.words, ...fresh.map(({ name, key, x, y }) => ({ name, key, x, y, n: 1, of: 1 }))];
    // The words that proved to be steady stay when there are too many.
    screen.words = room.length > WORDS ? room.sort((a, b) => (b.of > 1) * b.n / b.of - (a.of > 1) * a.n / a.of).slice(0, WORDS) : room;
  }

  // The way that was just taken. One that used to lead elsewhere from the same place is out of date.
  came(screens, id, screen, { from, step }) {
    for (const [other, { ways }] of screens) if (other !== id) for (const way of ways) if (way.from === from && sameStep(way.step, step)) way.failed++;
    const had = screen.ways.find((way) => way.from === from && sameStep(way.step, step));
    if (had) Object.assign(had, { worked: had.worked + 1, failed: 0, step });
    else screen.ways = [...screen.ways, { from, step, worked: 1, failed: 0 }].sort((a, b) => b.worked - a.worked).slice(0, WAYS);
    this.prune(screens);
  }
  prune(screens) { for (const [, screen] of screens) screen.ways = screen.ways.filter(({ from, failed }) => failed < 2 && (!from || screens.has(from))); }

  keepScreen(app, screens, id, screen) {
    // The one that was not seen for the longest time makes way.
    screens.delete(id);
    screens.set(id, screen);
    while (screens.size > SCREENS) screens.delete(screens.keys().next().value);
    this.prune(screens);
    this.apps.delete(app);
    this.apps.set(app, screens);
    while (this.apps.size > SCREENS) this.apps.delete(this.apps.keys().next().value);
    this.save();
  }

  // The largest words in the upper part are mostly the title.
  titleOf(seen) { const [first, second] = seen.filter(({ y }) => y < 300).sort((a, b) => b.tall - a.tall); return first && (!second || first.tall > second.tall * 1.25) ? first.name : ''; }
  view({ id, screen }) { return { id, name: screen.name || screen.use, use: screen.use }; }

  // Just before an input in this window: { keys }, { click: words on it }, or { x, y } in pixels. does: what it is known to do, such as “Inventory” for a key.
  // The press that buys, sends, or deletes is no way to anywhere.
  press(front, input, bounds, { game = false, does = '' } = {}) {
    const app = this.on() && !keepsOut(front ?? {}) ? this.keyOf(front, game) : '', here = app && this.at.get(app);
    this.pressed = null;
    if (!here) return;
    // A click on a place is one on the words that stand there, and nothing that costs something is near it.
    const place = Number.isFinite(input?.x) && !input.click && bounds ? around(here.lines ?? [], { x: share(input.x, bounds.x, bounds.width), y: share(input.y, bounds.y, bounds.height) }) : null;
    const safe = !(does && harms(does)) && !place?.harms && !asksForMore(here.lines ?? []), step = safe ? stepOf(place?.text && label(place.text) ? { click: place.text } : input, bounds) : null, was = here.seen, old = new Set(was.map(({ key }) => key));
    this.pressed = { app, from: here.id, step, was, when: this.now(), does: label(does)?.name ?? '', changes: (seen) => seen.length !== was.length || seen.some(({ key }) => !old.has(key)) };
  }

  // Nobody knows any more where this app is, because something was pressed without a look after it.
  lose(front, { game = false } = {}) { this.at.delete(this.keyOf(front, game)); this.pressed = null; }
  // The number of the screen in front, '' for one without words, or undefined.
  where(front, { game = false } = {}) { return this.at.get(this.keyOf(front, game))?.id; }
  // Whether a step is safe on what is in front right now.
  isSafe(front, step, { game = false } = {}) {
    const { lines = [] } = this.at.get(this.keyOf(front, game)) ?? {};
    return !asksForMore(lines) && !(step.click && harms(step.click)) && !(Number.isFinite(step.x) && around(lines, step).harms);
  }

  // A step of a known way that did not lead where it should. After the second time it is forgotten.
  missed(front, id, step, { game = false } = {}) {
    const screens = this.apps.get(this.keyOf(front, game)), way = screens?.get(id)?.ways.find((one) => one.from === step.from && sameStep(one.step, step));
    if (!way) return;
    way.failed++;
    this.prune(screens);
    this.save();
  }

  // The steps from where somebody is to a screen, the shortest first. Null when no way is known. Each one: { from, to, keys | click | x, y }.
  // may: whether a step is allowed, because the user can forbid keys.
  path(screens, from, to, may = () => true) {
    const queue = [[to, []]], been = new Set([to]);
    for (const [at, steps] of queue) {
      if (at === from) return steps;
      if (steps.length >= STEPS) continue;
      // What is behind all screens, such as the world of a game, is reached by leaving any of them.
      const ways = at ? screens.get(at)?.ways ?? [] : [...screens].filter(([, { out }]) => out).map(([id, { out }]) => ({ from: id, step: out, worked: 1, failed: 0 }));
      for (const { from: before, step } of [...ways].sort((a, b) => a.failed - b.failed || b.worked - a.worked)) if (!been.has(before) && may(step)) { been.add(before); queue.push([before, [{ from: before, to: at, ...step }, ...steps]]); }
    }
    return null;
  }

  // How to leave a screen: back to where it was opened from, if that is known.
  leave(screens, id) {
    const { out } = screens.get(id) ?? {};
    if (out) return { to: '', ...out };
    for (const { from } of screens.get(id)?.ways ?? []) { const way = [...from ? screens.get(from)?.ways ?? [] : []].find((one) => one.from === id); if (way) return { to: from, ...way.step }; }
    // Otherwise a button or key that is there to leave and was seen to do it.
    for (const [to, { ways }] of screens) { const way = ways.find((one) => one.from === id && LEAVES.test(one.step.click ?? '') || one.from === id && one.step.keys === 'Escape'); if (way) return { to, ...way.step }; }
    return null;
  }

  // The screen that a request is about, wherever somebody is now: { id, text }. No AI is needed for it. Null when it is not clear.
  wanted(request, front, { game = false } = {}) {
    const app = this.on() ? this.keyOf(front, game) : '', screens = this.apps.get(app);
    if (!screens) return null;
    // A question or an order for something else is no wish to go anywhere.
    request = understand(request)?.words;
    if (!request) return null;
    const entries = [...screens].flatMap(([id, { name, use }]) => [...new Set([name, use])].filter(Boolean).map((text) => ({ id, text })));
    const exact = entries.map((entry) => ({ entry, score: Math.max(score(entry.text, request), score(request, entry.text)) })).filter((one) => one.score >= 82).sort((a, b) => b.score - a.score);
    const found = exact.length ? exact : theSense() ? nearest(request, entries) ?? [] : [];
    const close = found.length || !theSense() || request.split(/\s+/).length > 3 ? found : (search(request, entries) ?? []).filter((one) => one.score >= 0.5);
    const best = close[0], rival = best && close.find(({ entry, score: other }) => entry.id !== best.entry.id && other >= best.score * 0.95);
    return !best || rival ? null : best.entry;
  }

  // The same with the way from here: { id, name, path }.
  find(request, front, { game = false, may } = {}) { return this.way(this.wanted(request, front, { game }), front, { game, may }); }
  way(entry, front, { game = false, may } = {}) {
    const app = this.keyOf(front, game), here = this.at.get(app)?.id, path = !entry || here === undefined ? null : this.path(this.apps.get(app), here, entry.id, may);
    return path && { id: entry.id, name: entry.text, path };
  }

  // For the AI, in a few words: the way to the screen that this request names or needs, such as “shop: Escape, then “Shop””. Nothing for any other request.
  hint(request, front, { game = false, may } = {}) {
    const app = this.on() ? this.keyOf(front, game) : '', screens = this.apps.get(app), said = split(request);
    if (!screens || !said.length) return '';
    const named = [...screens].filter(([, { name, use }]) => [name, use].some((text) => { const parts = split(text); return parts.length && parts.every((part) => said.some((word) => near(word, part))); }));
    const [id, screen] = named.length === 1 ? named[0] : [], entry = screen ? { id, text: screen.use || screen.name } : named.length ? null : this.wanted(request, front, { game }), found = this.way(entry, front, { game, may });
    return found?.path.length ? found.name + ': ' + found.path.map(inWords).join(', then ') : '';
  }

  // For the AI, beside the words that were read: where this is, how to leave, and what can be reached. Nothing when nothing is known.
  told(front, { game = false, most = SHOWN } = {}) {
    const app = this.on() ? this.keyOf(front, game) : '', screens = this.apps.get(app), here = this.at.get(app)?.id;
    if (!screens || here === undefined) return null;
    const now = screens.get(here), exit = here && this.leave(screens, here), ways = [];
    for (const [id, screen] of [...screens].reverse()) {
      const name = screen.use || screen.name, path = id !== here && name && ways.length < most ? this.path(screens, here, id) : null;
      if (path?.length) ways.push('“' + name + '” by ' + path.map(inWords).join(', then '));
    }
    const made = { ...(now && (now.use || now.name) && { screen: now.use || now.name }), ...(exit && { leaveBy: inWords(exit) }), ...(ways.length && { knownWays: ways }) };
    return Object.keys(made).length ? made : null;
  }

  // For the page
  list() { return [...this.apps].reverse().map(([app, screens]) => ({ app: app.slice(app.indexOf('/') + 1), key: app, screens: [...screens.values()].map(({ name, use }) => use || name).filter(Boolean) })); }
  remove(key) { this.apps.delete(key); this.at.delete(key); return this.write(); }
  clear() { this.at.clear(); this.pressed = null; return super.clear(); }
}

module.exports = { ScreenMaps, labels, keepsOut };
