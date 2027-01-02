const { layout, largest, told, known, shapeEdit } = require('./shapes.cjs');
const { setTimeout: delay } = require('node:timers/promises');
const { rank, score, compact, keyLabel, words: wordsOf } = require('./match.cjs');
const { start, choose } = require('./browsers.cjs');
const { colorControl, colorFields, hexOf, MIXER } = require('./drawing.cjs');
const pictureWords = require('./picture-words.cjs');
const appMap = require('./app-map.cjs');
const { likely } = require('./icons.cjs');
const { sees, BROWSERS } = require('./watcher.cjs');
const { controlRisk } = require('./risk.cjs');
const { knowApps } = require('./mixer.cjs');
const scene = require('./scene.cjs');
const path = require('node:path');
const { loadError, there, unsavedMark } = require('./proof.cjs');
const { appOf, brief } = require('./setbacks.cjs');
const { changed, counted, told: toldText } = require('./text-work.cjs');
const { OtherWays, once, left, appsIn } = require('./other-ways.cjs');
const { LookOver } = require('./look-over.cjs');

const SETUP = /\b(?:uninstall|help|readme|documentation|website|release notes|license|repair)\b/i;
const DISCARDS = /\b(?:without saving|(?:don.?t|do not|no need to) save|discard|throw (?:it|them|that) away)\b/i;
// With "always ask", these ask where they press. Looking and waiting change nothing.
const ASKS_ITSELF = new Set(['yours', 'hand', 'use', 'click', 'turn', 'choose', 'drag', 'press', 'wait', 'send']);
// Search boxes that search the web, and pages of search engines.
const WEB_BOX = /address|google|bing|duckduckgo|the web/i, ENGINE = /(?:^|\/\/|\.)(?:google|bing|duckduckgo|ecosia|startpage|yahoo|brave)\.[a-z.]+\/(?:search|\?q)/i;
const PLACED = /^(?:left|right|top|bottom|center|bigger|smaller|shift)\b/;
const placedText = (change, name) => change === 'bigger' || change === 'smaller' ? 'made ' + name + ' ' + change :
  change === 'center' ? 'centered ' + name : change.startsWith('shift ') ? 'moved ' + name + ' ' + change.slice(6) + ' a little' : 'put ' + name + (change.includes(' ') ? ' in the ' : ' on the ') + change + (change.includes(' ') ? ' corner' : '');
// The desktop itself is a window too.
const SHELL = /^Program Manager$/;
const { sendMessage } = require('./messages.cjs');
const FIELDS = new Set(['field', 'document', 'dropdown']);
const LISTED = new Set(['item', 'option', 'menu item']);
const quote = (text) => '“' + text + '”';
const typedText = (text) => text.length <= 40 && !/\n/.test(text) ? quote(text) : text.length + ' characters';
const listNames = (items, count = 8) => items.slice(0, count).map(({ name, kind }) => (kind ? kind + ' ' : '') + quote(name)).join(', ');
const same = (a, b) => a.name === b.name && Math.abs(a.x + a.width / 2 - b.x - b.width / 2) < 14 && Math.abs(a.y + a.height / 2 - b.y - b.height / 2) < 14;

// A step in words, for the question whether it may be done.
function stepText({ do: what, target, text, keys, amount, change, to }) {
  const on = target ? ' ' + quote(target.slice(0, 60)) : '';
  return {
    open_app: 'Open' + on, open_site: 'Open' + on, search_web: 'Search the web for' + on, type: 'Type ' + quote((text ?? '').slice(0, 60) + ((text ?? '').length > 60 ? '…' : '')) + (target ? ' in' + on : ''),
    send: 'Send ' + quote((text ?? '').slice(0, 60)), press: 'Press ' + keyLabel(keys ?? []), turn: 'Turn ' + text + on, choose: 'Choose ' + quote(text ?? '') + (on && ' in' + on), scroll: 'Scroll ' + (to ? 'to the ' + to : amount > 0 ? 'up' : 'down'), set: 'Set' + on + ' to ' + amount + '%', color: 'Set the color to ' + quote(text ?? ''),
    pc: what === 'pc' && ('Use the PC for ' + quote([target, change ?? text ?? amount, change && text].filter((part) => part !== undefined && part !== '').join(' ').slice(0, 80))),
    undo: 'Undo the last change', redo: 'Redo the last change', save: 'Save' + (target ? ' as' + on : ' this document'), unsaved: text === 'save' ? 'Save the changes' : 'Close without saving',
    window: ({ minimize: 'Minimize', maximize: 'Maximize', restore: 'Restore', close: 'Close', move: 'Move', bigger: 'Enlarge', smaller: 'Shrink' }[change ?? 'move'] ?? 'Move') + (on || ' the active window'),
  }[what] ?? 'Do the next step';
}

function visible(controls) {
  const kept = [];
  for (const control of controls) if (!control.hidden && !kept.some((other) => same(control, other))) kept.push(control);
  return kept;
}

// The color that “select dark red” is about, or null.
const colorMeant = ({ words }) => hexOf(words.replace(/\b(?:the|a|colou?rs?|paint|swatch|square|one)\b/g, ' ').trim());
function nearestColor(hex, palette, name) {
  const goal = [0, 2, 4].map((from) => parseInt(hex.slice(from, from + 2), 16)), far = ({ color: [r, g, b] }) => 2 * (r - goal[0]) ** 2 + 4 * (g - goal[1]) ** 2 + 3 * (b - goal[2]) ** 2;
  const [best] = palette.map((control) => ({ control, off: far(control) })).sort((a, b) => a.off - b.off);
  // About 50 of 255 steps away in each of the three is another color.
  return best && best.off < 22_000 ? { control: { ...best.control, kind: 'button', name, hidden: false } } : null;
}

// Long pages are read in parts, so that a look at one does not fill the whole request.
function textPart(text, offset, size = 6000) {
  let end = Math.min(text.length, offset + size);
  // Stop between two lines or words.
  if (end < text.length) end = Math.max(text.lastIndexOf('\n', end), text.lastIndexOf(' ', end), offset + size / 2);
  return { pageText: text.slice(offset, end), ...(end < text.length && { nextOffset: end, totalLength: text.length }) };
}

// The places in a page that mention something, with the lines around them.
function findText(text, wanted) {
  const lines = text.split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);
  const plain = (value) => value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '');
  const whole = plain(wanted), words = whole.split(/\s+/);
  let hits = lines.flatMap((line, index) => plain(line).includes(whole) ? [index] : []);
  if (!hits.length) hits = lines.flatMap((line, index) => words.every((word) => plain(line).includes(word)) ? [index] : []);
  const found = [];
  let last = -1, size = 0, shown = 0;
  for (const hit of hits) {
    if (size > 5000) break;
    const part = lines.slice(Math.max(last + 1, hit - 1), hit + 3).map((line) => {
      const place = Math.max(0, plain(line).indexOf(whole));
      return line.length > 600 ? '…' + line.slice(Math.max(0, place - 250), place + 350) + '…' : line;
    }).join('\n');
    last = Math.max(last, hit + 2);
    shown++;
    if (part) { found.push(part); size += part.length; }
  }
  return { matches: hits.length, found, ...(shown < hits.length && { more: hits.length - shown }) };
}

const at = (control, bounds) => ({
  x: Math.round((control.x + control.width / 2 - bounds.x) * 1000 / (bounds.width - 1)),
  y: Math.round((control.y + control.height / 2 - bounds.y) * 1000 / (bounds.height - 1)),
});

const clip = (area, bounds) => {
  const x = Math.max(area.x, bounds.x), y = Math.max(area.y, bounds.y);
  return { x, y, width: Math.min(area.x + area.width, bounds.x + bounds.width) - x, height: Math.min(area.y + area.height, bounds.y + bounds.height) - y };
};
// A place on the screen in the 0 to 1000 measure that marks use.
const share = (area, bounds) => {
  const part = (value, side, size) => Math.round((value - bounds[side]) * 100_000 / bounds[size]) / 100;
  return { x: part(area.x, 'x', 'width'), y: part(area.y, 'y', 'height'), toX: part(area.x + area.width, 'x', 'width'), toY: part(area.y + area.height, 'y', 'height') };
};
// A place on the screen as a part of the inside of a window, from 0 to 1. Null when it lies outside.
function part(area, inside) {
  const { x, y, width, height } = clip(area, inside);
  return width > 0 && height > 0 ? { x: (x - inside.x) / inside.width, y: (y - inside.y) / inside.height, width: width / inside.width, height: height / inside.height } : null;
}
const sameBounds = (a, b) => ['x', 'y', 'width', 'height'].every((side) => a?.[side] === b?.[side]);

// Name each display by where it is from the main one: main, left, right, above, below.
function placeDisplays(displays) {
  const main = displays.find(({ primary }) => primary) ?? displays[0];
  const groups = {};
  const placed = displays.map((display) => {
    const { bounds: b } = display, m = main.bounds;
    const [side, distance] = display === main ? ['main', 0] :
      b.x >= m.x + m.width ? ['right', b.x - m.x] : b.x + b.width <= m.x ? ['left', m.x - b.x - b.width] :
        b.y + b.height <= m.y ? ['above', m.y - b.y - b.height] : ['below', b.y - m.y];
    const entry = { display, side, distance };
    (groups[side] ??= []).push(entry);
    return entry;
  });
  for (const [side, group] of Object.entries(groups)) {
    const [a, b] = group.map(({ display }) => display.bounds);
    const stacked = group.length === 2 && ['left', 'right'].includes(side) && a.x < b.x + b.width && b.x < a.x + a.width;
    group.sort((one, two) => stacked ? one.display.bounds.y - two.display.bounds.y : one.distance - two.distance);
    group.forEach((entry, index) => {
      entry.position = stacked ? ['upper ', 'lower '][index] + side : index === 0 ? side : index === 1 ? 'far ' + side : side + ' ' + (index + 1);
    });
  }
  return placed.map(({ display, position }) => ({ ...display, position }));
}

// Find the display a person or the model means. "Left" and "right" also work when that one is the main display.
function chooseDisplay(displays, wanted, current) {
  const exact = displays.find(({ id }) => id === wanted);
  if (exact) return exact;
  const placed = placeDisplays(displays);
  const name = String(wanted).toLowerCase().replace(/\b(?:the|my|display|monitor|screen)\b/g, ' ').trim().replace(/\s+/g, ' ')
    .replace(/^primary$/, 'main').replace(/^(?:top|up|upper)$/, 'above').replace(/^(?:bottom|down|lower)$/, 'below').replace(/^(left|right) ?most$/, '$1');
  const found = placed.find(({ position }) => position === name);
  let chosen = found?.id;
  const number = { first: 1, second: 2, third: 3, fourth: 4 }[name] ?? (/^\d+$/.test(name) ? Number(name) : 0);
  if (!chosen && number) chosen = displays[number - 1]?.id;
  if (!chosen && ['other', 'next', 'another'].includes(name) && displays.length > 1 && (name === 'next' || displays.length === 2)) {
    const order = [...displays].sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
    chosen = order[(order.findIndex(({ id }) => id === current) + 1) % order.length].id;
  }
  const axis = { left: ['x', 'width', 1], right: ['x', 'width', -1], above: ['y', 'height', 1], below: ['y', 'height', -1] }[name];
  if (!chosen && axis) {
    const [side, size, direction] = axis;
    const middle = ({ bounds }) => (bounds[side] + bounds[size] / 2) * direction;
    const order = [...displays].sort((a, b) => middle(a) - middle(b));
    const [first, second] = order;
    // Only when it is clearly beside the next one, not a taller display next to a shorter one.
    if (second) {
      const a = first.bounds, b = second.bounds;
      const shared = Math.min(a[side] + a[size], b[side] + b[size]) - Math.max(a[side], b[side]);
      if (shared < Math.min(a[size], b[size]) / 2) chosen = first.id;
    }
  }
  if (chosen) return displays.find(({ id }) => id === chosen);
  throw new Error(displays.length < 2 ? 'Only one display is connected.' :
    'No single display matches ' + quote(String(wanted)) + '. Displays: ' + placed.map(({ position }) => position).join(', ') + '.');
}

// Scripts such as Chinese, Japanese, and Thai do not put spaces between words.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const CODE_FILE = /\.(?:[cm]?[jt]sx?|py|cs|c|cc|cpp|h|hpp|java|kt|go|rs|rb|php|lua|luau|sh|bash|ps1|psm1|bat|cmd|sql|json|ya?ml|toml|ini|cfg|conf|env|xml|html?|s?css|vue|svelte|swift|r|pl|reg|csv|log)\b/i;

// Separate typing commands should read as separate words.
function needsSpace(before, text) {
  const last = [...(before ?? '')].at(-1), [first] = text;
  if (!last || !first || UNSPACED.test(last) || UNSPACED.test(first) || /^['’](?:s|t|re|ve|ll|d|m)\b/i.test(text)) return false;
  return /[\p{L}\p{M}\p{N}.,!?;:)\]}”’»…%]/u.test(last) && /[\p{L}\p{N}"'“‘«([{]/u.test(first);
}

const within = (item, area) => item.x + item.width / 2 >= area.x && item.x + item.width / 2 < area.x + area.width && item.y + item.height / 2 >= area.y && item.y + item.height / 2 < area.y + area.height;
const lettered = (text) => /[\p{L}\p{N}]/u.test(text ?? '');
// Endings are written onto Korean words. What of an unusual sign lies in two halves counts as joined too.
const ATTACHED = new RegExp(UNSPACED.source + '|[\\p{Script=Hangul}\\p{Surrogate}]', 'u');
// Whether words stand in a text that an app gives, as whole words: “OK” is not in “Facebook”. How they are divided does not count, so “Sign in” is in “Sign-in”.
// Words in a picture can be read wrong, and picture-words.cjs looks for those.
function mentions(text, wanted) {
  const want = compact(wanted), all = String(text ?? '');
  if (!want) return all.includes(wanted);
  // “Inbox12 unread” is an inbox with a number.
  const parts = wordsOf(all.replace(/(\p{L})(?=\p{N})/gu, '$1 ')), joined = parts.join('');
  let at = joined.indexOf(want);
  if (at < 0) return false;
  const edges = new Set([0]);
  let end = 0;
  for (const part of parts) edges.add(end += part.length);
  const free = (place) => edges.has(place) || ATTACHED.test(joined.slice(place - 1, place)) || ATTACHED.test(joined.slice(place, place + 1));
  for (; at >= 0; at = joined.indexOf(want, at + 1)) if (free(at) && free(at + want.length)) return true;
  return false;
}

// How well a window fits the name of an app: 3 by its title, 2 by its program, 1 or less when only a part of it does, 0 when nothing says so.
// others: the names of the other apps here. What is called like one of them belongs to that one.
function windowFits({ app, title = '' }, name, others = []) {
  const wanted = compact(name), process = compact(app), last = title.trim().split(/\s[-–—|]\s/).at(-1), ending = compact(last);
  if (compact(title) === wanted || ending === wanted) return 3;
  if (process === wanted) return 2;
  if (process.length > 3 && wanted.includes(process) && !others.includes(process)) return 1;
  // Programs and their windows often carry only a part of the name, or more than it. Both have to agree then, because “Studio” is not “Studio Code”.
  if (wanted.length < 4 || !process.startsWith(wanted) || /^\d/.test(process.slice(wanted.length)) || others.some((other) => other !== wanted && (other === process || other === ending || other === compact(title)))) return 0;
  const own = wordsOf(name), part = (said) => {
    const have = wordsOf(said), same = Math.min(own.length, have.length);
    // A second part of something is another thing.
    return same > 0 && own.slice(0, same).every((word, i) => word === have[i]) && !/^(?:\d+|i{2,3}|i?v|vi{1,3})$/.test(have[same] ?? '') && !/^\d+$/.test(own[same] ?? '');
  };
  return part(title) || part(last) ? 0.5 : 0;
}
// A link that is handed to another program, as a store does for what it has installed. That program shows a window of its own first.
const HANDED_ON = /^(?!https?:|file:)[a-z][a-z\d+.-]*:\/\//i;
// How long something that was started may take to show a window before it may be started again.
const STARTS = 120_000;
// What breaks down so soon after its first window has still been starting. That window was often only a picture to wait with.
const SETTLES = 20_000;
// What only starts, updates, or watches over an app. Its window is not the one that is meant.
const BESIDE = /launch|bootstrap|updat|patch|crash|report|setup|install|unins|helper|webhelper/i;
// What Windows puts in front when an app broke down
const BROKE = /^werfault$/i;
// A game without its name: the one that is open.
const SOME_GAME = /^(?:(?:the|this|that|my|our|current|open|running|same|das|dieses|mein|el|este|mi|le|ce|mon|o|meu|il|questo)\s+)*(?:(?:video ?)?game|spiel|juego|jeu|jogo|gioco|it|this|that)(?:\s+(?:here|again|(?:that(?:.?s| is) |which is )?(?:already |currently )?(?:open|running|on)|(?:that )?(?:i.?m|i am|we.?re|we are) (?:in|on|playing)))*$/i;
// The user wants one more of something that is open. An AI can also ask for that by itself, and two of the same game are hardly ever meant.
const ANOTHER = /\b(?:another|(?:a|the) (?:second|2nd|third)|one more|two|both|three|several|multiple|extra|additional|separate|twice|side by side|new (?:window|instance|copy|client|one)|\d+ (?:copies|windows|instances|clients|of)|noch ein\w*|zweite\w*|weitere\w*|zusätzlich\w*|neues fenster|zwei|beide|otr[ao]|segund[ao]|dos|amb[ao]s|nueva ventana|autre|deuxième|deux|nouvelle fenêtre|outr[ao]|du[ao]s|dois|nova janela|altr[ao]|second[ao]|due|nuova finestra)\b(?! (?:round|match|try|go|turn|level|time|run|player|minutes?|seconds?|hours?|runde|ronda|partida)s?\b)|ещ[её] од|втор|もう(?:一つ|ひとつ|1つ)|二つ|再开一个|另一个|第二个|하나 더|두 개/iu;

// What a new window shows first can be empty. Only one that stays so is read from its picture.
const SETTLED = 700;

// Everything in this class runs on the PC. It works from the names Windows reports for any app or web page.
// Whether this is something else than the control, and not a part of it or around it. Without places nobody knows.
function elsewhere(a, b) {
  if (!(a?.width > 0 && a.height > 0 && b?.width > 0 && b.height > 0)) return false;
  const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x), down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  // An entry of a list over the control is not part of it.
  if (LISTED.has(a.kind) && a.kind !== b.kind) return true;
  return across <= 0 || down <= 0 || across * down < Math.min(a.width * a.height, b.width * b.height) / 2;
}

// One of several controls with the same name: the one that belongs to something else, or by its number from top to bottom.
function oneOf(found, controls, near, which) {
  const row = found.toSorted(({ item: a }, { item: b }) => Math.abs(a.y - b.y) > Math.min(a.height, b.height) / 2 ? a.y - b.y : a.x - b.x);
  if (!near) return row[which - 1] ? [row[which - 1]] : found;
  const named = rank(near, visible(controls).filter((control) => control.kind !== 'document' && !found.some(({ item }) => item === control)));
  return named[0]?.score >= 60 ? nearest(row, named.filter(({ score }) => score === named[0].score).map(({ item }) => item)) : found;
}

// The one that is closest to one of these areas, or all when two are equally close.
function nearest(found, marks) {
  const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
  // How far apart two areas are. What is in the same line belongs together more than what is above or below it.
  const gap = (a, b) => {
    const [ax, ay] = middle(a), [bx, by] = middle(b), across = Math.max(0, Math.abs(ax - bx) - (a.width + b.width) / 2), down = Math.max(0, Math.abs(ay - by) - (a.height + b.height) / 2);
    return across + down * 4 + Math.abs(ay - by) / 100;
  };
  const order = found.map((entry) => ({ entry, far: Math.min(...marks.map((mark) => gap(entry.item, mark))) })).sort((a, b) => a.far - b.far);
  return order[0].far < order[1].far ? [order[0].entry] : found;
}

const windowlessQuestion = (name) => name + ' runs already, but shows no window. Start it again?';
const brokeTwice = (name) => name + ' ended twice while it was starting, so it is not started again. Tell the user that plainly. It may need an update, a repair, or a restart of the PC, or show its own message when the user starts it.';

class DesktopPlan {
  constructor(controller, { openAddress, beforeLaunch } = {}) {
    this.controller = controller;
    this.openAddress = openAddress;
    // Windows WormDive opened itself, in this task or an earlier one. Windows can give an old number to a new window, so the process counts too.
    this.owned = new Map();
    // What was started and has shown no window of its own yet, and the program that an app turned out to be, both by the id of the app.
    this.starting = new Map();
    this.ran = new Map();
    // How often an app ended before it showed a window, by its id: { times, session, at }.
    this.broke = new Map();
    this.beforeLaunch = beforeLaunch;
  }

  get native() { return this.controller.native; }
  state() { return this.native.request('state', { display: this.controller.display }); }

  // Positions only mean something on the display that shows the window.
  async controls(text = false, follow = true, links = false) {
    const ask = () => this.native.request('controls', { display: this.controller.display, text, links });
    // A page or window that is still being built can fail to answer once.
    const read = () => ask().catch(() => delay(300).then(ask));
    const seen = await read();
    const now = follow && await this.controller.followDisplay(this.controller.session, seen.display) ? await read() : seen;
    if (!this.controller.watcher?.hidden?.(now)) this.controller.session?.helps?.sees(now);
    this.maps?.see(now, { web: this.isWeb(now) || !!this.controller.watcher?.hidden?.(now) });
    return now;
  }

  // Every page of a browser is another place, so nothing about them is kept.
  // Browsers that are installed here count too, also ones that nobody has heard of.
  isWeb({ app = '' }) {
    this.webApps ??= this.native.request('browsers').then((list) => { this.webApps = Array.isArray(list) ? list.map(({ command }) => /([^\\/"]+)\.exe/i.exec(command)?.[1].toLowerCase()) : []; }, () => { this.webApps = []; });
    return BROWSERS.test(app) || Array.isArray(this.webApps) && this.webApps.includes(app.toLowerCase());
  }

  // What a request means in the window in front, without the AI: { wanted, found, seen }, or null.
  async meantHere(request) {
    const wanted = appMap.understand(request);
    if (!wanted) return null;
    const seen = await this.controls(false, false);
    if (seen.own) return null;
    const found = await this.place(wanted, seen);
    return found && { wanted, found, seen };
  }

  // Where that is: by its name, by the look of its icon, by the way that led to it before, and last in the picture of the window.
  async place(wanted, seen, probe = true) {
    const every = [...visible(seen.controls), ...(seen.rest ?? [])], sense = this.meaning?.sense, web = this.isWeb(seen);
    const clear = (found) => found && !found.several && !found.off;
    // What the user calls it, from an earlier correction, beats every guess.
    const called = !wanted.where && !wanted.near && this.words?.find(seen.app, wanted.words, every);
    if (called) return called.off ? { control: called, off: true } : { control: called, ...(wanted.sign && typeof called.on === 'boolean' && (called.on ? 1 : -1) === wanted.sign && { already: true }) };
    let found = appMap.pick(wanted, every, sense);
    if (clear(found) || !this.icons || !wanted.topics.length || this.controller.watcher?.hidden?.(seen)) return found ?? this.maps?.find(wanted, { ...seen, controls: every }, sense) ?? null;
    if (!found) {
      await this.icons.name(seen, every).catch(() => {});
      found = appMap.pick(wanted, every, sense) ?? appMap.pick(wanted, likely(every, 0.6), sense);
    }
    found ??= this.maps?.find(wanted, { ...seen, controls: every }, sense) ?? null;
    if (found) return found;
    const color = colorMeant(wanted);
    if (color && (wanted.asks || wanted.clicks)) return nearestColor(color, await this.icons.colors(seen).catch(() => []), wanted.words);
    // A page shows pictures of all kinds, so there somebody has to ask for a click. Elsewhere it has to be something that apps have buttons for.
    if (!wanted.clicks && (web || !appMap.common(wanted))) return null;
    const drawn = await this.icons.drawn(seen, every).catch(() => []), seenThere = appMap.pick(wanted, drawn, sense) ?? appMap.pick(wanted, likely(drawn, 0.75), sense);
    if (seenThere) return seenThere;
    // A few buttons that nobody knows yet. Their tips say what they are.
    const unknown = probe && !web ? every.filter((control) => !control.name && this.icons.fresh(seen.app, control) && (!wanted.where || appMap.isAt(control, wanted.where, seen.bounds))) : [];
    return unknown.length && unknown.length <= 3 ? { probe: unknown } : null;
  }

  // What the button at a position of the picture shows. A browser gets no names, because its pages change.
  async iconAt(frame, { x, y }, control) {
    const now = await this.state(), { bounds } = frame;
    if (now.own || now.foreground !== frame.foreground || this.controller.watcher?.hidden?.(now)) return null;
    const seen = await this.icons.at(now, [bounds.x + (bounds.width - 1) * x / 1000, bounds.y + (bounds.height - 1) * y / 1000], control);
    return seen && { ...seen, app: now.app, ...(this.isWeb(now) && { print: null }) };
  }

  // Rests the pointer on buttons without a name and reads what the app says about them. The one that is meant, or null.
  async probe(session, wanted, unknown, seen, signal) {
    let match = null;
    for (const control of unknown) {
      this.icons.tried(seen.app, control);
      await this.press(session, seen, { type: 'move', ...at(control, seen.bounds) }, signal, 0);
      let tip = null;
      for (const until = Date.now() + 1100; !tip && Date.now() < until;) {
        await this.pause(session, signal, 120);
        tip = await this.native.request('tip').catch(() => null);
      }
      if (typeof tip !== 'string' || !tip) continue;
      this.icons.learn(seen.app, control, tip.split('\n')[0]);
      const named = { ...control, name: tip.split('\n')[0].trim() };
      if (!match && appMap.pick({ ...wanted, where: null }, [named], this.meaning?.sense)?.control) { match = named; break; }
    }
    return match;
  }

  // The steps for a request about a control of the app in front, or of one that it names. Null: the AI decides.
  // understood: what the plain words were taken for. false: they were taken for something else than what is meant.
  // fresh: that app was opened while the user was still speaking, so it may not show everything yet.
  // before: the request right before this one, which this one may correct.
  async stepsFor(request, understood, fresh = false, before = null) {
    const [only] = understood ?? [], single = understood?.length === 1, clicks = single && only.do === 'click' && !only.near && !only.which && !(only.count > 1) && only.button !== 'right';
    const installed = await this.apps().catch(() => []), named = (name, least = 88) => installed.some((app) => score(name, app.name) >= least);
    const instead = before && appMap.corrected(request, before, named);
    if (instead) return this.stepsFor(instead, null);
    if (understood && !clicks && !(single && only.do === 'open_app' && !named(only.target))) return null;
    const within = appMap.appIn(request, (name) => named(name));
    if (within) {
      const wanted = appMap.understand(within.rest);
      if (!wanted) return null;
      if (appMap.common(wanted)) this.lastPlace = { app: within.app, topics: wanted.topics, at: Date.now() };
      const now = await this.state(), here = !now.own && Math.max(score(within.app, now.app), score(within.app, now.title)) >= 72;
      if (here && fresh && appMap.common(wanted)) return [{ do: 'use', request: within.rest, seconds: 3 }];
      if (here) return await this.meantHere(within.rest).then((found) => this.isClear(found)) || this.screens?.wants(within.rest, now) ? [{ do: 'use', request: within.rest, seconds: 1 }] : null;
      return appMap.common(wanted) ? [{ do: 'open_app', target: within.app }, { do: 'use', request: within.rest, seconds: 3 }] : null;
    }
    // “Open my bag” sounds like an app, and none is called so.
    if (understood && !clicks) return this.screens?.wants(request, await this.state()) ? [{ do: 'use', request, seconds: 1 }] : null;
    const wanted = appMap.understand(request);
    if (!wanted) return null;
    // “Open a Paint” is about the app, whatever the one in front has a button for.
    if (wanted.asks && !wanted.clicks && !wanted.where && !wanted.near && named(wanted.words)) return null;
    if (this.isClear(await this.meantHere(request))) return [{ do: 'use', request, seconds: 1 }];
    // A screen that the app draws by itself, and that was seen before.
    if (this.screens && !wanted.clicks && !wanted.where && !wanted.near && this.screens.wants(request, await this.state())) return [{ do: 'use', request, seconds: 1 }];
    // “Unmute me” a moment after “mute me on Discord” is about Discord, also with another app in front.
    const last = this.lastPlace;
    if (last && Date.now() - last.at < 180_000 && appMap.common(wanted) && wanted.topics.every((topic) => last.topics.includes(topic))) return [{ do: 'open_app', target: last.app }, { do: 'use', request, seconds: 3 }];
    // “Click the thing at the bottom left” is more than a click on “thing”.
    return clicks && (wanted.where || wanted.near) ? false : null;
  }

  // Whether words that were heard without the name plainly ask this PC for something: they name an app that is here, or a button that is in view.
  async isPlain(text, steps, before = null) {
    if (steps) {
      const installed = await this.apps().catch(() => []);
      return steps.length > 0 && steps.every((step) => step.do === 'open_app' && step.target && installed.some((app) => score(step.target, app.name) >= 88));
    }
    return Array.isArray(await this.stepsFor(text, undefined, false, before));
  }

  isClear(here) { return !!here && !here.found.several && !here.found.off; }

  // Does what a request means in this window. Several clicks when the way to it is known.
  async use(session, { request, seconds = 0 }, signal) {
    const done = [];
    let asked = !this.screens;
    for (const until = Date.now() + seconds * 1000; ;) {
      this.controller.require(session, signal);
      const here = await this.meantHere(request), found = here?.found;
      if (!found && !asked && !done.length) {
        asked = true;
        const went = this.screens.wants(request, await this.state()) && await this.screens.go(session, request, signal);
        if (went) return went;
      }
      if (found?.probe) {
        const control = await this.probe(session, here.wanted, found.probe, here.seen, signal);
        if (control) return [...done, await this.clickOn(session, { do: 'click' }, { control, seen: here.seen }, signal)].join(', then ');
        continue;
      }
      if (found?.off) throw new Error(quote(appMap.nameOf(found.control)) + ' is grayed out right now.');
      if (found?.already) return [...done, quote(appMap.nameOf(found.control)) + ' was already ' + (found.control.on ? 'on' : 'off')].join(', then ');
      if (found?.control) return [...done, await this.clickOn(session, { do: 'click', said: here.wanted.words }, { control: { ...found.control, name: appMap.nameOf(found.control) || 'a button without a name' }, seen: here.seen }, signal)].join(', then ');
      if (found?.path && done.length < 5) {
        const step = [...visible(here.seen.controls), ...(here.seen.rest ?? [])].find((control) => appMap.nameOf(control) === found.path[0]);
        done.push(await this.clickOn(session, { do: 'click' }, { control: { ...step, name: found.path[0] }, seen: here.seen }, signal));
        await this.news(session, signal, 350);
        seconds = 0;
        if (done.length > 1 && done.at(-1) === done.at(-2)) throw new Error('The way to it has changed. Done so far: ' + done.join(', ') + '.');
        continue;
      }
      if (Date.now() >= until && !done.length || done.length && Date.now() >= until + 2500) throw new Error((done.length ? 'Done so far: ' + done.join(', ') + '. ' : '') + (found?.several ? 'Several controls could be meant: ' + listNames(found.several, 6) + '.' : 'No control for this is in view.'));
      await this.news(session, signal, 250);
    }
  }

  // What an app shows that the request names and that is not in front. With its real names, the first plan can open it and go on, instead of
  // opening it only to see them. { app, now, names }, or null. front: also when it is in front by now. now: read from its window. Otherwise from what it had the last time.
  async knownIn(request, front = false) {
    const [installed, windows, now] = await Promise.all([this.apps(), this.allWindows(), this.state()]);
    const known = (name) => installed.some((app) => score(name, app.name) >= 88) || windows.some((window) => score(name, window.app) >= 88);
    for (const app of appsIn(request, known)) {
      const full = (await this.resolveApp(app)).best?.item.name ?? app, [window] = await this.openWindows(full);
      if (window && (!front && window.handle === now.foreground || this.isWeb(window))) continue;
      if (window) {
        const { watcher } = this.controller, look = watcher ? await this.native.request('peek', { window: window.handle, text: false }) : {};
        if (look.gone || look.own || look.stuck || watcher?.hidden(look)) continue;
        const seen = await this.native.request('controls', { display: window.display ?? this.controller.display, window: window.handle, text: false, links: false });
        const named = visible(seen.foreground === window.handle ? seen.controls : []).filter(({ name, kind }) => name && kind !== 'document');
        // The places are left out. They count only once it is in front.
        if (named.length) return { app: full, now: true, names: appMap.listed(named, { at, bounds: seen.bounds, most: 60, brief: true }).lines.map((line) => line.replace(/” -?\d+,-?\d+/, '”')) };
      }
      const names = this.maps?.names(window?.app ?? full) ?? [];
      if (names.length) return { app: full, now: false, names };
    }
    return null;
  }

  async follow(session, frame) {
    return !frame.own && await this.controller.followDisplay(session, frame.display) ? this.state() : frame;
  }

  // The app that keys are about to go to, checked again if the display had to change.
  async ready(session) {
    const frame = await this.state();
    await this.sameApp(session, frame);
    const now = await this.follow(session, frame);
    if (now !== frame) await this.sameApp(session, now);
    return now;
  }

  // A space before text that continues what is already there. Unknown places are left alone.
  async spaceBefore(frame, text) {
    if (!needsSpace('a', text) || CODE_FILE.test(frame.title)) return '';
    const before = await this.native.request('caret', { foreground: frame.foreground }).catch(() => null);
    return typeof before === 'string' && needsSpace(before, text) ? ' ' : '';
  }

  async apps(refresh) {
    if (!this.installed || refresh || Date.now() - this.listed > 600_000) {
      this.installed = await this.native.request('apps');
      if (Array.isArray(this.installed)) knowApps(this.installed.map(({ name }) => name));
      this.listed = Date.now();
      // The first look at where the apps are on the disk takes a second, so it is done before anybody waits for it.
      void this.whatRuns();
    }
    return this.installed;
  }

  async resolveApp(name) {
    const choose = (apps) => rank(name, apps.filter((app) => SETUP.test(name) || !SETUP.test(app.name)));
    let found = choose(await this.apps());
    if (!found.length) found = choose(await this.apps(true));
    const best = found.filter((entry) => entry.score === found[0].score);
    const names = [...new Set(best.map(({ item }) => compact(item.name)))];
    return { best: names.length === 1 ? best[0] : null, choices: found.map(({ item }) => item) };
  }

  async openWindows(name) {
    const listed = await this.allWindows(), here = (window) => window.display === this.controller.display;
    const others = this.otherApps();
    return listed.map((window) => {
      const score = windowFits(window, name, others);
      return { window, score };
    }).filter(({ score }) => score).sort((a, b) => b.score - a.score || b.window.focused - a.window.focused || a.window.minimized - b.window.minimized || here(b.window) - here(a.window))
      .map(({ window }) => window);
  }

  otherApps() { return Array.isArray(this.installed) ? this.installed.map((app) => compact(app.name)) : []; }

  allWindows() { return this.native.request('findWindows', { query: '' }); }

  mine(window) { return !!window && this.owned.get(window.handle)?.process === window.process; }

  // Text from an earlier task, or from the user, must not run together with new text.
  async holdsText(session, window, signal) {
    await this.controller.focusWindow(session, window, signal);
    await this.pause(session, signal, 150);
    const focused = await this.native.request('focused').catch(() => null);
    return FIELDS.has(focused?.kind) && await this.native.request('caret', { foreground: window.handle }).catch(() => null) !== '';
  }

  // "Go to my DMs" can mean a place in the app in front: a tab, a link, or a button with that name.
  async goInside(session, step, signal) {
    let spot;
    try { spot = await this.find(session, step.target, { sure: 82, seconds: step.inside ? 2 : 0, picture: null }, signal); }
    catch {
      this.controller.require(session, signal);
      // Under another name, or behind other controls whose way is known.
      const other = await this.meantHere('open ' + step.target).catch(() => null);
      return other && (other.found.control && !other.found.off || other.found.path) ? this.use(session, { request: 'open ' + step.target }, signal) : null;
    }
    return this.clickOn(session, step, spot, signal);
  }

  // Suggestions below a field that was just used can lie over the next one. A click would only close them, or choose one.
  async uncover(session, { control, seen }, signal) {
    const [held, top] = await Promise.all([this.native.request('focused').catch(() => null), this.controller.under(at(control, seen.bounds), seen).catch(() => null)]);
    if (!FIELDS.has(held?.kind) || !elsewhere(held, control) || !elsewhere(top, control)) return;
    await this.press(session, seen, { type: 'press', keys: ['Escape'] }, signal);
    this.controller.require(session, signal);
  }

  // Puts the cursor into a field, and makes sure that it is there before anything is typed.
  async enter(session, spot, signal) {
    const { control, seen } = spot;
    await this.uncover(session, spot, signal);
    for (let tries = 0; ; tries++) {
      await this.press(session, seen, { type: 'click', ...at(control, seen.bounds), count: 1, named: true, control }, signal);
      await this.pause(session, signal, 120);
      // Some apps do not say where the cursor is. Then the click has to be enough.
      const held = await this.native.request('focused').catch(() => null);
      if (!(FIELDS.has(held?.kind) || LISTED.has(held?.kind)) || !elsewhere(held, control)) return;
      if (tries) throw new Error('The cursor stayed in ' + quote(held.name || 'another field') + ' instead of ' + quote(control.name) + ', so nothing was typed.');
    }
  }

  async clickOn(session, step, { control, seen }, signal) {
    await this.uncover(session, { control, seen }, signal);
    this.maps?.click(seen, control);
    this.was = { name: control.name, kind: control.kind, on: control.on };
    await this.press(session, seen, { type: 'click', ...at(control, seen.bounds), count: Math.min(2, step.count ?? 1), ...(step.button === 'right' && { button: 'right' }), named: true, control }, signal);
    const answered = await this.settled(session, signal);
    if (!control.read) {
      const said = step.said ?? appMap.understand(session.request ?? '')?.words;
      this.words?.clicked({ app: seen.app, said, control, task: session, web: this.isWeb(seen) || !!this.controller.watcher?.hidden?.(seen) });
      if (!step.button && !(step.count > 1)) await this.secondWay(session, { control, seen, answered }, signal);
    }
    const lost = control.read && !step.button && !(step.count > 1) && !controlRisk(control) && await this.unheard(seen, control.read).catch(() => false);
    if (lost) {
      this.controller.require(session, signal);
      const still = await this.spot(control.read.target, control.read.picture, seen).catch(() => null);
      if (still && pictureWords.together(still, control)) {
        await this.press(session, seen, { type: 'click', ...at(still, seen.bounds), count: 1, named: true, control: still }, signal);
        await this.settled(session, signal);
        if (await this.unheard(seen, control.read).catch(() => false)) return this.doubt = 'clicked ' + quote(control.name) + ' twice, but nothing in the window changed';
      }
    }
    return (step.button === 'right' ? 'right-clicked ' : step.count > 1 ? 'double-clicked ' : 'clicked ') + quote(control.name);
  }

  // A click that a control did not take is done once more without the mouse, by asking the app itself. Only when it is certain that nothing
  // happened: a switch that still stands as before, or a window in which nothing at all is different. What sends, buys, or deletes is never repeated.
  async secondWay(session, { control, seen, answered }, signal) {
    const switches = typeof control.on === 'boolean' && ['button', 'checkbox'].includes(control.kind), web = this.isWeb(seen);
    if (!switches && answered?.changed !== false || FIELDS.has(control.kind) || control.on === true && !switches || web && !switches || controlRisk(control)) return;
    let news = null;
    // “Copied” or “Could not connect” for a moment is an answer too.
    if (await this.controller.saidSomething?.(session)) return;
    const unmoved = async () => {
      const now = await this.controls(false, false).catch(() => null);
      if (!now || now.foreground !== seen.foreground || now.slow) return false;
      const same = scene.again(control, now);
      news = scene.changes(seen, now);
      return switches ? !!same && same.on === control.on : scene.nothing(news);
    };
    // Some apps take a moment, above all when something in the picture has moved.
    for (const wait of [0, web || answered?.changed !== false ? 1500 : 400]) {
      if (wait) await this.pause(session, signal, wait);
      if (!await unmoved()) return;
    }
    // A page can still be waiting for its server, so there a second press could do it twice. So could one on a button that lies open under the
    // mouse, because “Next song” and “Copy” show nothing, and one on a switch whose app asks something first.
    const top = switches || web ? null : await this.controller.under(at(control, seen.bounds), seen).catch(() => null), reached = !!top && !elsewhere(top, control);
    const used = web || reached || switches && news?.came.length ? null : await this.operate(session, { control, seen }, switches ? { how: 'switch', on: !control.on } : { how: 'press' }).catch((error) => { this.controller.require(session, signal); if (/Paused for user input|stopped/.test(error.message)) throw error; return null; });
    if (used?.sent) session.passed = null;
    if (used?.sent) await this.settled(session, signal);
    if (!used?.sent || await unmoved()) this.doubt = switches ? 'clicked ' + quote(control.name) + ', but it is still ' + (control.on ? 'on' : 'off') : 'clicked ' + quote(control.name) + ', but nothing in the window changed';
  }

  // Uses a control without the mouse. { offered: false } when the app does not let anybody do that.
  operate(session, { control, seen }, { how, ...fields }) {
    return this.native.request('operate', { how, ...fields, name: control.called || control.looks ? '' : control.name ?? '', control: control.id ?? '', x: control.x, y: control.y, width: control.width, height: control.height,
      foreground: seen.foreground, generation: session.generation });
  }

  // Asks where a click would ask.
  async allowed(session, { control, seen }, signal) {
    session.passed = null;
    if (!await this.controller.guard(session, seen, { type: 'click', ...at(control, seen.bounds), control }, signal)) throw Object.assign(new Error('The user declined this step. Do not retry it.'), { declined: true });
    this.controller.require(session, signal);
    // One yes is enough, also when the mouse has to do it after all.
    session.granted = true;
    session.passed = { ...at(control, seen.bounds), until: Date.now() + 3000 };
  }

  async openApp(session, name, step, signal) {
    const { sure } = step;
    const { best: likely, choices } = await this.resolveApp(name);
    if (SOME_GAME.test(name) && !(likely?.score >= 100)) return this.openGame(session, name, signal);
    const best = sure && likely?.score < 72 ? null : likely;
    const broke = best && this.broke.get(best.item.id);
    if (broke?.times > 1 && broke.session === session && Date.now() - broke.at < 600_000) throw new Error(brokeTwice(best.item.name));
    // "Open" never touches a window the user opened. A window that WormDive opened before is used again.
    const [listed, runs] = await Promise.all([this.openWindows(best?.item.name ?? name), best && !step.launched ? this.whatRuns(best.item) : null]);
    const game = !!best && this.isGame(best.item, runs, listed), open = game ? listed.filter((window) => !this.isBeside(window, best.item.name, runs)) : listed;
    const current = (window) => this.mine(window) && this.owned.get(window.handle).session === session;
    const own = open.find(current) ?? open.find((window) => this.mine(window));
    let window = own ?? open[0];
    let begun = best && !step.launched ? this.begunBefore(best.item) : null;
    // A game runs once, and so does whatever fills the screen. Everything else gets a window of its own, as it always did.
    if (best && !step.launched && (game || !own) && !(step.new && (!game || ANOTHER.test(session.request ?? '')))) {
      const there = this.runningWindows(runs, open);
      const use = game ? there[0] : step.new === undefined && !runs?.files && there.find((one) => one.full && !this.isWeb(one)) || step.new === false && !open.length && there[0];
      if (use && !(begun && begun.known.has(use.handle))) { this.starting.delete(best.item.id); return this.useOpen(session, use, signal); }
      // It was started a moment ago, by the user or by its store, and is still loading.
      const loads = game && !use && !begun && runs?.processes.filter((one) => !one.beside && one.age < STARTS);
      if (loads?.length) this.starting.set(best.item.id, begun = { at: Date.now(), known: await this.openNow(), before: new Set(), seen: new Set(loads.map(({ id }) => id)) });
      if (game && !use && !begun && !step.agreed && this.windowless(runs)) {
        if (!await this.controller.askReview(session, windowlessQuestion(best.item.name), signal, { must: true })) throw Object.assign(new Error(best.item.name + ' runs without a window, and the user does not want it started again.'), { declined: true });
        step.agreed = true;
      }
    }
    if (begun) {
      // Starting it once more would give two of them, or a message that it runs already.
      const came = open.find(({ handle }) => !begun.known.has(handle));
      if (came && (!step.new || game)) { await this.controller.focusWindow(session, came, signal); return this.opened(session, await this.inFront(came), best.item, begun.known, signal); }
      // It is there, so another one is really another one.
      if (came) { begun = null; this.starting.delete(best.item.id); } else { step.launched = true; step.known = begun.known; }
    } else if (!window && step.new === false && best) {
      // Its window can be called anything. The program that it was before is still that app.
      const ran = this.ran.get(best.item.id);
      window = ran && (await this.allWindows()).find(({ process, app, owner }) => process === ran.process && app === ran.app && !owner);
    }
    const fresh = step.fresh ??= step.new ?? (!own || (this.typesNext && !current(own) && await this.holdsText(session, own, signal)));
    if (!window && !best) {
      // A document or page title is a fair way to name an open window.
      const titles = rank(name, await this.allWindows(), (entry) => entry.title);
      if (titles.length && (titles.length === 1 || titles[0].score > titles[1].score)) window = titles[0].item;
    }
    // If the user interrupts right after a launch, the same step continues with that window instead of opening another.
    const again = !!step.known;
    let { known } = step;
    if (!known) known = step.known = await this.openNow();
    if (window && (!fresh || !best) && !begun) {
      await this.controller.focusWindow(session, window, signal);
      return 'switched to ' + quote(window.title.slice(0, 80));
    }
    if (!best) throw new Error(choices.length
      ? 'Several apps match ' + quote(name) + ': ' + listNames(choices) + '. Name one exactly.'
      : 'No installed app or open window matches ' + quote(name) + '.');
    const before = await this.state();
    await this.beforeLaunch?.();
    this.controller.require(session, signal);
    if (!begun && (!again || !step.launched)) {
      await this.native.request('launch', { app: best.item.id, generation: session.generation });
      // What ran of it before, such as a service, says nothing about this start.
      this.starting.set(best.item.id, { at: Date.now(), known, before: new Set((runs?.processes ?? []).map(({ id }) => id)), seen: new Set() });
    }
    step.launched = true;
    const handed = HANDED_ON.test(best.item.id), others = this.otherApps(), start = Date.now();
    for (let until = start + 15_000; Date.now() < until;) {
      await this.pause(session, signal, 80);
      const now = await this.state(), record = this.starting.get(best.item.id);
      if (record) this.followStart(record, best.item);
      if (record?.ended && !(fresh && window)) {
        const times = (broke?.session === session ? broke.times : 0) + (step.broke = (step.broke ?? 0) + 1);
        this.broke.set(best.item.id, { times, session, at: Date.now() });
        this.starting.delete(best.item.id);
        if (times > 1) throw new Error(brokeTwice(best.item.name));
        this.controller.require(session, signal);
        await this.native.request('launch', { app: best.item.id, generation: session.generation });
        this.starting.set(best.item.id, { at: Date.now(), known, before: new Set([...record.before, ...record.seen]), seen: new Set() });
        until = Date.now() + 15_000;
        continue;
      }
      // Its window can have any name. The program tells whose it is.
      const its = record?.windows?.find((one) => !known.has(one.handle) && !one.hidden && !one.away && !one.beside);
      if (its && !(fresh && window)) {
        if (now.foreground !== its.handle) await this.controller.focusWindow(session, its, signal);
        return this.opened(session, await this.inFront(its), best.item, known, signal, true);
      }
      if (fresh && window) {
        const added = (await this.openWindows(best.item.name)).find(({ handle }) => !known.has(handle));
        if (added) {
          if (now.foreground !== added.handle) await this.controller.focusWindow(session, added, signal);
          return this.opened(session, await this.inFront(added), best.item, known, signal);
        }
        // Some apps only ever have one window, and bring that one forward when they are started again.
        const waited = Date.now() - start;
        const came = now.foreground === window.handle && before.foreground !== window.handle;
        if (waited < (came && !this.typesNext ? 1000 : 4000)) continue;
        if (this.typesNext && !this.mine(window)) throw new Error(best.item.name + ' did not open a new window, so nothing was typed into the one that was already open.');
        this.starting.delete(best.item.id);
        await this.controller.focusWindow(session, window, signal);
        return 'switched to ' + quote(window.title.slice(0, 80));
      }
      // The window of the program that only passes it on is not it. Without another one for a while, that is what there is to go on with.
      if (!now.own && now.foreground !== before.foreground && now.foreground !== '0' && now.app !== 'explorer' && !BROKE.test(now.app) && (!handed || windowFits(now, best.item.name, others) || Date.now() - start > 8000)) return this.opened(session, now, best.item, known, signal);
      const [started] = await this.openWindows(best.item.name);
      if (started) {
        if (!started.focused) await this.controller.focusWindow(session, started, signal);
        return this.opened(session, await this.inFront(started), best.item, known, signal);
      }
    }
    throw new Error(best.item.name + ' was started, but no window appeared yet. It may still be starting. open_app waits for it again and does not start it twice.' + (this.controller.laterHint?.(session) ?? ''));
  }

  // A window that was just brought forward can need a moment until Windows says that it is in front.
  async inFront({ handle, process, title, app }) {
    const now = await this.state();
    return now.foreground === handle ? now : { ...now, foreground: handle, process, title, app };
  }

  // What runs of an app, whatever its windows are called, or every game that is open. Null when nobody can tell soon.
  // record: an earlier start of it, to hear how that ended.
  async whatRuns(app, record) {
    const fields = app ? { app: app.id, name: app.name, ...(record && { seen: [...record.seen] }) } : {};
    const found = await Promise.race([this.native.request('machine', { act: 'running', ...fields }).catch(() => null), delay(2500, null, { ref: false })]).catch(() => null);
    return Array.isArray(found?.windows) && Array.isArray(found.processes) ? found : null;
  }

  // Every game that is open, the one that was used last first. Which ones these are is read ahead while the user types or talks, and again only after a new window
  // came. So where no game is open, nobody waits for it.
  async gamesOpen() {
    const all = await this.allWindows().catch(() => null);
    if (!Array.isArray(all)) return [];
    const read = this.readGames(all), found = this.gamesRead?.handles && all.every(({ handle }) => this.gamesRead.handles.has(handle)) ? this.gamesRead.found : await Promise.race([read, delay(600, null, { ref: false })]);
    return all.filter((window) => !BESIDE.test(window.app) && (found?.has(window.handle) || this.playedIn(window)));
  }

  async readGames(all) {
    all ??= await this.allWindows().catch(() => null);
    if (!Array.isArray(all) || this.gamesRead?.handles && all.every(({ handle }) => this.gamesRead.handles.has(handle))) return this.gamesRead?.found ?? null;
    return this.readingGames ??= this.whatRuns().then((runs) => {
      const found = new Set((runs?.windows ?? []).filter(({ beside }) => !beside).map(({ handle }) => handle));
      this.gamesRead = { handles: new Set(all.map(({ handle }) => handle)), found };
      return found;
    }).finally(() => { this.readingGames = null; });
  }

  async openNow() {
    const all = await this.allWindows();
    return Object.assign(new Set(all.map(({ handle }) => handle)), { programs: new Set(all.map(({ process }) => process)) });
  }

  // Windows and the stores know most games. Others were played with WormDive before, or look like one.
  isGame({ id, name }, runs, windows) {
    if (runs?.files) return false;
    return !!runs?.game || HANDED_ON.test(id) || [...runs?.windows ?? [], ...windows].some((window) => this.playedIn(window));
  }

  playedIn(window) {
    const { controller } = this, seen = controller.gameSeen;
    return !this.isWeb(window) && (!!seen?.is && seen.place === [window.handle, window.process].join() || !!controller.knowsGame?.({ ...window, foreground: window.handle }));
  }

  isBeside(window, name, runs) {
    return !!runs?.windows.find(({ handle }) => handle === window.handle)?.beside || BESIDE.test(window.app) && !BESIDE.test(name);
  }

  // Whether an app has run for a while and shows no window. One that does not answer any more, and what only belongs beside it, do not count.
  windowless(runs) { return !!runs?.processes.some((one) => !one.beside && !one.hung && one.age >= STARTS); }

  // For work behind the other windows: what is there of a game already, as { use, loads, windowless }. Null for everything that may be opened again.
  async openAlready(app, request) {
    const [listed, runs] = await Promise.all([this.openWindows(app.name), this.whatRuns(app)]);
    if (!this.isGame(app, runs, listed) || ANOTHER.test(request ?? '')) return null;
    const [use] = this.runningWindows(runs, listed.filter((window) => !this.isBeside(window, app.name, runs)));
    return { use, loads: !use && !!runs?.processes.some((one) => !one.beside && one.age < STARTS), windowless: !use && this.windowless(runs) };
  }

  // The windows of an app that are really its own, the one that was used last first. Those that are only known by their title come after the others.
  runningWindows(runs, open = []) {
    const own = (runs?.windows ?? []).filter(({ beside }) => !beside), order = (one) => one.focused ? 0 : one.hidden ? 4 : one.away ? 3 : one.minimized ? 2 : 1;
    return [...own, ...open.filter(({ handle, owner }) => !owner && !own.some((one) => one.handle === handle))].sort((a, b) => order(a) - order(b));
  }

  async useOpen(session, window, signal) {
    let use = window;
    if (window.hidden || window.away) {
      this.controller.require(session, signal);
      await this.native.request('allowForeground', { any: true });
      await this.native.request('machine', { act: 'show', window: window.handle, process: window.process });
      for (let tries = 0; ; tries++) {
        await this.pause(session, signal, 100);
        use = (await this.allWindows()).find(({ handle }) => handle === window.handle);
        if (use) break;
        if (tries > 20) throw new Error('It runs already, but its window ' + quote(window.title.slice(0, 80)) + ' is hidden and did not come back. It was not started a second time. Ask the user to bring it up.');
      }
    }
    await this.controller.focusWindow(session, use, signal);
    return 'switched to ' + quote(use.title.slice(0, 80));
  }

  // “Play this game”, without a name: the one that is open, and of several the one that was used last.
  async openGame(session, name, signal) {
    const [runs, all] = await Promise.all([this.whatRuns(), this.allWindows()]);
    const [use] = this.runningWindows(runs, all.filter((window) => !BESIDE.test(window.app) && this.playedIn(window)));
    if (!use) throw new Error('No open game was found for ' + quote(name) + '. If one is in front, go on with it. Otherwise open it by its name, or ask which one.');
    return this.useOpen(session, use, signal);
  }

  // Looks now and then whether what was started still runs. Nobody waits for it, so an app that opens at once is not held up.
  followStart(record, app) {
    if (record.asking || Date.now() - (record.asked ?? 0) < 500 || !record.seen) return;
    record.asking = true;
    record.asked = Date.now();
    void this.whatRuns(app, record).then((found) => {
      if (!found) return;
      const lives = found.processes.filter(({ id }) => !record.before.has(id)), now = Date.now();
      for (const { id } of lives) record.seen.add(id);
      record.windows = found.windows.filter(({ process }) => lives.some(({ id }) => id === process));
      for (const { id, code } of found.ended ?? []) if (record.seen.has(id)) record.failed = code !== 0;
      if (lives.length || !record.seen.size) { record.gone = null; return; }
      // One that ends well has often only passed it on to a store, which takes a moment to start the real one.
      record.gone ??= now;
      record.ended = now - record.gone >= (record.failed ? 1000 : 6000);
    }).finally(() => { record.asking = false; });
  }

  // An app that was started a moment ago and has not shown a window of its own yet: { at, known }, or null.
  begunBefore({ id }) {
    const begun = this.starting.get(id);
    if (begun && Date.now() - begun.at < STARTS) return begun;
    this.starting.delete(id);
    return null;
  }

  // sure: its program says that it is the one.
  async opened(session, state, { id, name }, known, signal, sure = false) {
    const fits = sure || !!windowFits(state, name, this.otherApps()), passes = !fits && HANDED_ON.test(id);
    // A window with another name can be that of something that only starts it, and then its own one comes later.
    this.awaited = fits ? null : { session, id, name, known, until: Date.now() + STARTS };
    if (!passes) { this.settles(session, { id, name }); this.noteProgram(id, state, known); }
    session.focusedWindow = state.foreground;
    session.focusedProcess = state.process;
    // A window that was there before still belongs to the user.
    if (!known.has(state.foreground)) this.owned.set(state.foreground, { process: state.process, session });
    // A step that looks for something in the new window waits for it anyway.
    await (this.looksNext ? this.pause(session, signal, 150) : this.calm(session, signal, 500, 200));
    await this.followActive(session);
    return passes ? 'started ' + name + ', and “' + state.title.slice(0, 60) + '” is in front so far' : 'opened ' + name;
  }

  // Its first window is there. For a while, somebody still looks whether it breaks down after all. Nothing waits for that.
  settles(session, { id, name }) {
    const record = this.starting.get(id);
    this.starting.delete(id);
    if (!record?.seen) { this.broke.delete(id); return; }
    const until = Date.now() + SETTLES, look = () => {
      if (record.ended && record.failed) {
        const before = this.broke.get(id);
        this.broke.set(id, { times: (before?.session === session ? before.times : 0) + 1, session, at: Date.now(), name, process: record.seen });
      } else if (Date.now() > until) this.broke.delete(id);
      else if (!record.ended) { this.followStart(record, { id, name }); setTimeout(look, 1000).unref(); }
    };
    look();
  }

  // A program that ran before is one that many things open in, such as a browser.
  noteProgram(id, { process, app }, { programs }) { if (!programs?.has(process)) this.ran.set(id, { process, app }); }

  // Whether this is the window of the app that was opened, which came after the one that started it.
  cameLater(session, frame) {
    const { awaited } = this;
    if (awaited?.session !== session || Date.now() > awaited.until || frame.own || awaited.known.has(frame.foreground) || !windowFits(frame, awaited.name, this.otherApps())) return false;
    this.awaited = null;
    this.settles(session, awaited);
    this.noteProgram(awaited.id, frame, awaited.known);
    this.owned.set(frame.foreground, { process: frame.process, session });
    Object.assign(session, { focusedWindow: frame.foreground, focusedProcess: frame.process });
    return true;
  }

  async openSite(session, address, signal, browser) {
    let url;
    try { url = new URL(/^[a-z][a-z\d+.-]*:/i.test(address) && !/^[^/]+:\d/.test(address) ? address : 'https://' + address); } catch { throw new Error(quote(address) + ' is not a web address.'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Only plain http and https addresses can be opened.');
    await this.showPage(session, signal, async () => {
      const program = browser && start(choose(await this.browsers(), browser).command, { url: url.href });
      if (browser && !program) throw new Error(quote(browser) + ' cannot be started from here. Open it as an app instead.');
      return program;
    }, url.href);
    const asked = /search/i.test(url.pathname) && url.searchParams.get('q');
    return asked ? 'searched ' + url.host.replace(/^www\./, '') + ' for ' + quote(asked) : 'opened ' + url.host;
  }

  browsers() { return this.controller.native.request('browsers'); }

  // In the default browser, with the search engine that is chosen there, unless the user named another browser.
  async searchWeb(session, query, signal, browser) {
    await this.showPage(session, signal, async () => start(choose(await this.browsers(), browser)?.command ?? '', { query }),
      // A browser that cannot be told to search gets an address.
      'https://www.google.com/search?q=' + encodeURIComponent(query));
    return 'searched the web for ' + quote(query);
  }

  // The new shapes when a request changes the ones that were just drawn. Nothing else may have happened since.
  shapeChange(text, last) {
    const { shape } = this;
    return shape && last === shape.request && Date.now() - shape.at < 900_000 ? shapeEdit(text, shape.items) : null;
  }

  // Turns, mirrors, or resizes the picture in front with the commands of its app.
  async changePicture(session, step, signal) {
    const { controller } = this, frame = await this.ready(session);
    if (step.turn || step.flip) {
      if (!await controller.ownTools(session, frame, signal).turn(step)) throw new Error('The app in front has no command by name for that.');
      this.presses++;
      return step.flip ? 'flipped the picture ' + (step.flip === 'vertical' ? 'vertically' : 'horizontally') : 'turned the picture ' + (step.turn === 180 ? 'upside down' : step.turn < 0 ? 'to the left' : 'to the right');
    }
    const listed = async () => (await this.controls(false, false)).controls.filter(({ hidden, elsewhere }) => !hidden && !elsewhere);
    const press = async (control) => { const now = await this.state(); await this.press(session, now, { type: 'click', ...at(control, now.bounds), count: 1, named: true, control }, signal); };
    const before = await listed(), opener = before.find(({ name, kind }) => /^(?:resize|scale|image size)\b/i.test(name) && kind !== 'document');
    if (!opener) throw new Error('The app in front has no button for the size of the picture.');
    await press(opener);
    const field = (list, pattern) => list.find(({ name, kind }) => kind === 'field' && pattern.test(name)), WIDTH = /^(?:horizontal|width)\b/i, HEIGHT = /^(?:vertical|height)\b/i;
    let now;
    for (const until = Date.now() + 3000; !field(now = await listed(), WIDTH);) {
      if (Date.now() > until) throw new Error('The app did not show where to enter the size.');
      await this.pause(session, signal, 100);
    }
    const unit = now.find(({ name, kind }) => ['option', 'button'].includes(kind) && (step.percent ? /^percent(?:age)?$/i : /^pixels?$/i).test(name));
    if (unit) await press(unit);
    const enter = async (pattern, value) => {
      await press(field(await listed(), pattern));
      await this.press(session, await this.state(), { type: 'press', keys: ['ControlKey', 'A'] }, signal);
      await this.press(session, await this.state(), { type: 'type', text: String(value) }, signal);
    };
    const wanted = step.percent ? [step.percent, step.percent] : [step.width, step.height];
    const both = async () => { await enter(WIDTH, wanted[0]); if (field(now, HEIGHT)) await enter(HEIGHT, wanted[1]); };
    const shows = (list, pattern, value) => { const { value: text } = field(list, pattern) ?? {}; return text === undefined || Number(text) === value; };
    await both();
    // While the proportions are locked, the second number changes the first one.
    if (!shows(await listed(), WIDTH, wanted[0])) {
      const lock = now.find(({ name, kind }) => kind === 'checkbox' && /aspect|proportion|constrain|ratio/i.test(name));
      if (!lock) throw new Error('The app keeps the proportions, so it cannot have exactly that size.');
      await press(lock);
      await both();
      if (!shows(await listed(), WIDTH, wanted[0])) throw new Error('The app did not take that size.');
    }
    const done = (await listed()).find(({ name, kind }) => kind === 'button' && /^(?:ok|apply|done|resize)$/i.test(name) && !before.some((old) => old.name === name));
    // A click on the button can go through to the canvas under it, so Enter comes first.
    await this.press(session, await this.state(), { type: 'press', keys: ['Return'] }, signal, 400);
    if (field(await listed(), WIDTH)) {
      if (!done) throw new Error('The size is entered, but there is no button to confirm it.');
      await press(done);
    }
    return 'resized the picture to ' + (step.percent ? step.percent + ' percent' : step.width + ' by ' + step.height);
  }

  // Plain shapes in the largest empty place of the canvas, in whichever drawing app the user has, without an AI.
  async drawShape(session, step, signal) {
    const { controller, shape: last } = this;
    const app = step.again || step.here && last ? last?.app : step.app ?? (await this.choices?.pick('draw'))?.app;
    if (!app) throw new Error('No drawing app was chosen.');
    if (step.here && !last) throw new Error('Which picture is meant can only be seen on the screen.');
    // The shapes that were just drawn make way for the changed ones, which stays sharper than stretching them.
    if (step.again) {
      const now = await this.ready(session);
      if (now.foreground !== last.window) throw new Error('Another window is in front now.');
      if (await controller.undoPicture(session, now, signal) !== 'undid the whole picture') throw new Error('The picture was changed since.');
    }
    for (const again of [false, true]) {
      if (!step.again) await this.openApp(session, app, again ? { sure: true, new: true } : { sure: true }, signal);
      session.opened = session.drawnIn = app;
      const front = await this.ready(session);
      if (!step.again) {
        await this.native.request('window', { window: front.foreground, change: 'maximize', generation: session.generation });
        await this.calm(session, signal, 500);
      }
      const { controls } = await this.controls(false, false);
      const named = (...patterns) => patterns.map((pattern) => controls.find(({ name, hidden, elsewhere }) => !hidden && !elsewhere && pattern.test(name.trim()))?.name).find(Boolean);
      const tools = { pencil: named(/^(?:pencil|pen)(?: tool)?$/i, /\bpencil\b/i), brush: named(/^(?:paint ?)?brush(?:es)?(?: tool)?$/i), bucket: named(/^(?:flood |bucket )?fill(?: with colou?r| tool)?$/i, /\bbucket\b/i), mixer: named(/^edit colou?rs?$/i) };
      if (!tools.pencil && !tools.brush) throw new Error(app + ' does not name its drawing tools.');
      const frame = await this.ready(session), across = 80, down = 50, { width, height } = frame.bounds;
      const points = Array.from({ length: across * down }, (_, index) => ({ x: Math.round((index % across + 0.5) * width / across), y: Math.round((Math.floor(index / across) + 0.5) * height / down) }));
      const colors = await this.native.request('colors', { display: controller.display, points });
      const room = largest(Array.from({ length: down }, (_, y) => colors.slice(y * across, (y + 1) * across).map((color) => /ffffff$/i.test(color))));
      // Half a cell on each side can already lie beside the canvas.
      const box = step.again ? last.box : { x: (room.x + 0.5) * width / across, y: (room.y + 0.5) * height / down, width: (room.width - 1) * width / across, height: (room.height - 1) * height / down };
      const words = step.items.every(({ text }) => text);
      if (!step.again && (words ? box.width < width * 0.12 || box.height < height * 0.06 : Math.min(box.width, box.height) < Math.min(width, height) * 0.25)) {
        // Words for a picture belong in that one, not on an empty canvas.
        if (step.here) break;
        continue;
      }
      let offered = known.get(frame.app);
      if (!offered) {
        offered = await controller.ownTools(session, frame, signal).names();
        this.choices?.learnShapes(frame.app, offered);
      }
      const x = (value) => value * 1000 / (width - 1), y = (value) => value * 1000 / (height - 1);
      const draw = (shapes) => controller.drawPicture(session, frame, { area: { x: x(box.x), y: y(box.y), toX: x(box.x + box.width), toY: y(box.y + box.height) }, width: box.width, height: box.height, shapes, ...tools }, signal);
      const shapes = layout(step, box.width, box.height, offered);
      if (!shapes) throw new Error(app + ' has no tool for that shape.');
      let drawn = await draw(shapes);
      if (drawn.absent) {
        // The app has changed since its tools were read. What is missing is drawn by its outline.
        this.choices?.learnShapes(frame.app, null);
        const outlines = layout(step, box.width, box.height, offered.filter((name) => !drawn.absent.includes(name)));
        const left = outlines?.filter((_, index) => drawn.absent.includes(shapes[index]?.tool));
        if (!left?.length || outlines.length !== shapes.length) throw new Error(app + ' has no usable tool for that shape.');
        drawn = await draw(left);
      }
      if (drawn.warning || drawn.leftOut) throw new Error(drawn.warning ?? drawn.note);
      for (const { after, box: part } of shapes) if (after) await this.turnPart(session, frame, { x: box.x + part.x, y: box.y + part.y, toX: box.x + part.toX, toY: box.y + part.toY }, after, signal);
      this.shape = { items: step.items, app, box, window: frame.foreground, request: session.request, at: Date.now() };
      return (step.again ? 'changed the drawing to ' : 'drew ') + told(step) + ' in ' + app;
    }
    throw new Error('No empty canvas was found in ' + app + '.');
  }

  // Selects one part of the picture and turns or mirrors it with the app's own command.
  async turnPart(session, frame, { x, y, toX, toY }, { turn, flip }, signal) {
    const own = this.controller.ownTools(session, frame, signal), { width, height } = frame.bounds, place = (right, down) => ({ x: right * 1000 / (width - 1), y: down * 1000 / (height - 1) });
    if (!await own.selects()) throw new Error('The app has no selection tool by name.');
    const from = place(x - 4, y - 4), to = place(toX + 4, toY + 4);
    await this.press(session, frame, { type: 'draw', strokes: [[from, to]], ...from }, signal, 150);
    for (const change of [turn && { turn: Math.abs(turn) === 180 ? 180 : Math.abs(turn) === 270 ? -turn / 3 : turn }, flip && { flip }]) if (change && !await own.turn(change)) throw new Error('The app has no command by name for that.');
    // More was done since the picture was drawn, so it can no longer be taken back as a whole.
    this.controller.picture = null;
  }

  // Spotify when it is installed, and else the first video that a search finds.
  async playMusic(session, { text, app }, signal) {
    if (!text) throw new Error('Name what to play.');
    const liked = await this.choices?.pick('music'), kept = this.choices?.of('music');
    if (!app && kept?.use && !/^spotify/i.test(liked?.app ?? '')) throw new Error('The user prefers ' + kept.use + ' for music. Play it there.');
    if (!app && (liked?.site || kept?.avoid.some((name) => /^spotify/i.test(name)))) app = 'youtube';
    const spotify = app !== 'youtube' && (await this.resolveApp('Spotify')).best?.score >= 88;
    if (app === 'spotify' && !spotify) throw new Error('The Spotify app is not installed.');
    // A backslash in front makes this search engine go straight to the first result.
    if (!spotify) { await this.openSite(session, 'https://duckduckgo.com/?q=' + encodeURIComponent('\\' + text + ' site:youtube.com/watch'), signal); return 'opened “' + text + '” on YouTube'; }
    await this.beforeLaunch?.();
    this.controller.require(session, signal);
    await this.pc.open('spotify:search:' + encodeURIComponent(text));
    for (const until = Date.now() + 15_000; (await this.state()).app !== 'spotify';) {
      if (Date.now() > until) throw new Error('Spotify did not come to the front.');
      await this.pause(session, signal, 300);
    }
    await this.clickOn(session, {}, await this.find(session, 'Play ' + text, { kind: 'button', sure: 72, seconds: 8 }, signal), signal);
    return 'started “' + text + '” in Spotify';
  }

  // "Search for tacos" on a page or in an app with a search box of its own can mean either, so the AI decides there.
  async searchHere(session, query, signal) {
    const front = await this.state();
    if (!front.own && front.foreground !== '0') {
      const { controls } = await this.controls(false, false);
      const fields = controls.filter(({ kind, hidden, elsewhere }) => kind === 'field' && !hidden && !elsewhere);
      const own = fields.filter(({ name }) => /\b(?:search|find|look)/i.test(name) && !WEB_BOX.test(name));
      if (own.length && !fields.some(({ name, value }) => /address/i.test(name) && ENGINE.test(value ?? '')))
        throw new Error('The window in front has a search box of its own, “' + own[0].name.slice(0, 60) + '”. Decide from the request whether to search there or on the web.');
    }
    return this.searchWeb(session, query, signal);
  }

  // Starts the given program, or opens the address in the default browser, and waits for the page to come to the front.
  async showPage(session, signal, find, address) {
    const program = await find();
    const before = await this.state();
    await this.beforeLaunch?.();
    this.controller.require(session, signal);
    if (program) await this.startProgram(program.file, program.args);
    else await this.openAddress(address);
    let after = before;
    for (const until = Date.now() + 8000; Date.now() < until;) {
      await this.pause(session, signal, 80);
      after = await this.state();
      if (!after.own && after.foreground !== '0' && (after.foreground !== before.foreground || after.title !== before.title)) break;
    }
    if (after.own) throw new Error('The browser did not come forward.');
    session.focusedWindow = after.foreground;
    session.focusedProcess = after.process;
    await this.calm(session, signal, 700, 200);
    await this.followActive(session);
    // A browser gives a page that it could not load the bare address as its title. Only then it is worth reading.
    const host = /^https?:\/\/([^/:?#]+)/i.exec(address)?.[1].toLowerCase(), { title } = host ? await this.state() : {};
    if (!title?.toLowerCase().startsWith(host) || !host) return;
    const code = loadError((await this.controls(true).catch(() => null))?.text);
    if (code) throw new Error(host + ' did not open. The browser says ' + code + '.');
  }

  async followActive(session) {
    if (this.controller.displays.length > 1) await this.follow(session, await this.state());
  }

  // The words in the picture of the window in front, when the app itself says nothing about what it shows. Null when it does.
  // It takes much longer than asking the app, so everything that rules it out comes first. read: seen was asked for its text.
  // drawn: the app describes other things, and something that it only draws is looked for.
  async picture(seen, read = false, drawn = false) {
    if (seen.own || !seen.foreground || seen.foreground === '0') return null;
    const shown = visible(seen.controls), named = shown.filter(({ name, kind }) => name && !['document', 'image'].includes(kind));
    // A game in a browser, a scan, or a remote desktop can lie in the middle of a window that describes the rest.
    const size = ({ width, height }) => width * height;
    const canvas = shown.filter((item) => ['document', 'image'].includes(item.kind) && !item.value && !named.some((other) => within(other, item))).sort((a, b) => size(b) - size(a))[0];
    if (!canvas && named.length > 6 && !drawn) return null;
    if (!read) seen = { ...seen, text: (await this.controls(true, false)).text };
    if (!drawn && (canvas?.kind === 'image' ? seen.text?.length > 200 : lettered(seen.text))) return null;
    const { watcher } = this.controller, window = seen.foreground;
    if (watcher) {
      const front = await this.native.request('peek', { window, text: false });
      if (front.gone || front.own || watcher.hidden(front)) return null;
    }
    const view = (more) => this.native.request('view', { window, read: null, keep: null, send: null, places: true, ...more });
    let area;
    if (!drawn && (named.length || canvas)) {
      const { inside } = await view() ?? {};
      if (!inside) return null;
      // The buttons of the title bar say nothing about the app.
      if (!canvas && named.some((item) => within(item, inside))) return null;
      if (canvas && size(canvas) < size(inside) * 0.4) return null;
      if (canvas) area = part(canvas, inside);
    }
    const got = await view({ read: 'all', area });
    if (!Array.isArray(got?.words)) return null;
    const words = got.words.filter((line) => within(line, seen.bounds));
    if (!area) this.lastWords = { window, words, time: Date.now() };
    if (words.length && !drawn) this.pictured = window;
    if (!drawn) this.screens?.saw(seen, words);
    // Reads what was hard to read as well. That takes longer, so only what is missing asks for it.
    const deeper = async () => {
      const more = await view({ read: 'deep', area });
      if (Array.isArray(more?.words)) picture.words = more.words.filter((line) => within(line, seen.bounds));
      picture.deeper = null;
    };
    const picture = { words, view, deeper, inside: got.inside, sign: got.sign };
    return picture;
  }

  // Whether it is time to look at the picture of a window that began to be looked at then.
  isStill(seen, began) { return seen.slow || this.pictured === seen.foreground || Date.now() - began > SETTLED; }

  // Whether a click did nothing at all: the same window, the same picture, and the same words, also a moment later. In a picture that
  // moves by itself nobody can tell, and then it counts as heard.
  async unheard(seen, { picture, text }) {
    if (!picture.sign) return false;
    for (const wait of [0, 450]) {
      if (wait) await delay(wait);
      const now = await this.state();
      if (now.foreground !== seen.foreground) return false;
      const look = await picture.view({ read: null });
      if (look?.sign !== picture.sign) return false;
    }
    const look = await picture.view({ read: picture.deeper ? 'all' : 'deep' });
    return Array.isArray(look?.words) && pictureWords.textOf(look.words) === text;
  }

  // The one place that reads like the target, as a control. It is read once more right before it is used, because pictures move.
  async spot(target, picture, seen, { near, which } = {}) {
    if (picture.deeper && !pictureWords.matches(target, picture.words).length) await picture.deeper();
    let found = pictureWords.matches(target, picture.words).map((item) => ({ item, score: item.score }));
    if (found.length > 1 && (near || which)) found = oneOf(found, pictureWords.listed(picture.words), near, which);
    if (found.length > 1) throw new Error(found.length + ' places in the picture read like ' + quote(target) + ': ' + found.slice(0, 6).map(({ item }) => {
      const { x, y } = at(item, seen.bounds);
      return quote(item.name) + ' at ' + x + ',' + y;
    }).join('; ') + '. Say which one: near with words that are close to it, or which with its number from top to bottom.');
    if (!found.length) return null;
    const [{ item }] = found, edge = Math.max(12, item.height);
    const area = part({ x: item.x - edge, y: item.y - edge, width: item.width + edge * 2, height: item.height + edge * 2 }, picture.inside);
    let now;
    for (const read of ['all', 'deep']) if (!now) [now] = pictureWords.matches(target, (await picture.view({ read, area }))?.words ?? []).filter((other) => pictureWords.together(item, other));
    if (!now) return null;
    // A risky name that only the first look saw still counts.
    const name = [item.name, now.name].find((text) => controlRisk({ kind: 'button', name: text })) ?? now.name;
    return { name, kind: 'button', x: now.x, y: now.y, width: now.width, height: now.height, hidden: false, read: { target, picture, text: pictureWords.textOf(picture.words) } };
  }

  // picture: words in the picture of the window count too, when the app describes nothing. Null: not even to say what is there.
  // or: other names it may have. do: the step it is for. Only the steps of an AI try other ways, because what was understood without one goes to the AI instead.
  async find(session, target, { do: what, or, optional, if: when, kind, fields, sure, near, which, picture = false, seconds = this.brisk ? 1.5 : 5 }, signal) {
    const names = [target, ...(or ?? [])], others = what && !sure && picture !== null ? new OtherWays(this, session, { names, what, kind, fields, near, which, optional, if: when }, signal) : null;
    const least = !sure ? 60 : sure === true ? 84 : sure;
    let revealed = false, across = false, behind = false, seen;
    for (let began = Date.now(), until = began + seconds * 1000; ;) {
      this.controller.require(session, signal);
      seen = await this.controls(false, !across);
      const usable = seen.controls.filter((control) => (fields ? FIELDS.has(control.kind) : control.kind !== 'document') && (!kind || control.kind === kind));
      const shown = visible(usable);
      if (or) target = names.find((name) => rank(name, shown)[0]?.score >= (Date.now() < until ? 84 : least)) ?? names[0];
      const called = !fields && !kind && !near && !which && this.words?.find(seen.app, target, shown);
      if (called) { this.hit = called.kind; return { control: called, seen }; }
      let found = rank(target, shown);
      // “Note field” is the field called Note, unless something really has the longer name.
      const short = target.replace(/^the\s+|\s+(?:(?:text|input|search|check) ?)?(?:field|box|button|link|tab|checkbox|option|dropdown|menu)$/gi, '');
      if (short && short !== target && !(found[0]?.score >= least)) found = rank(short, shown);
      // A gear is the settings and a mic can be called Mute, in any app.
      if (!fields && !kind && !near && !which && !(found[0]?.score >= 50)) {
        const wanted = appMap.understand('click ' + target), meant = wanted && appMap.pick(wanted, shown, this.meaning?.sense);
        if (meant?.control) found = [{ item: meant.control, score: 100 }];
        // Nor does every app say what its icons are. A name that is still to come gets a moment first.
        else if (wanted && picture && this.icons && this.isStill(seen, began)) {
          const place = await this.place(wanted, seen, false).catch(() => null);
          this.controller.require(session, signal);
          if (place?.control && !place.off) { this.hit = 'button'; return { control: { ...place.control, kind: 'button', name: appMap.nameOf(place.control) || target }, seen }; }
        }
      }
      // "Garbage" can be called Trash here. Only when nothing has the name, after it had time to appear, and one thing clearly means the same.
      const alike = !fields && !(found[0]?.score >= 50) && Date.now() - began > 700 && this.meaning?.alike(short || target, [...new Set(shown.map(({ name }) => name).filter(Boolean))]);
      if (alike) found = shown.filter(({ name }) => name === alike).map((item) => ({ item, score: 100 }));
      // A clickable control beats a picture or a field with the same name.
      const top = found.filter((entry) => entry.score === found[0].score);
      const solid = top.filter(({ item }) => !['image', 'field', 'dropdown'].includes(item.kind));
      let best = !fields && solid.length ? solid : top;
      if (best.length > 1 && !which) best = once(best);
      if (best.length > 1 && best[0].score >= least && (near || which)) {
        const all = best;
        best = oneOf(all, seen.controls, near, which);
        // What it belongs to is often plain text, such as a cell of a table, and no control.
        if (near && best.length > 1) {
          const text = await this.native.request('locate', { display: this.controller.display, text: near, scroll: false }).catch(() => null);
          if (text?.areas?.length && text.foreground === seen.foreground) best = nearest(all, text.areas);
        }
      }
      if (best.length === 1 && best[0].score >= least) this.hit = best[0].item.kind;
      if (best.length === 1 && best[0].score >= least) return { control: best[0].item, seen };
      if (best.length > 1) throw new Error(best.length + ' controls match ' + quote(target) + ': ' + best.slice(0, 6).map(({ item }) => {
        const { x, y } = at(item, seen.bounds);
        return item.kind + ' ' + quote(item.name) + ' at ' + x + ',' + y;
      }).join('; ') + '. Say which one: near with the name of what it belongs to, or which with its number from top to bottom. A click with a position works too.');
      // The window may lie across two displays, with this control on the other one.
      const [beside] = across ? [] : rank(target, usable.filter((control) => control.elsewhere));
      if (beside?.score >= least && await this.controller.followDisplay(session, beside.item.elsewhere)) { across = true; continue; }
      const [below] = rank(target, usable.filter((control) => control.hidden && !control.elsewhere));
      if (below?.score >= 80 && !revealed) {
        revealed = true;
        if (await this.native.request('reveal', { name: below.item.name }).catch(() => false)) { await this.pause(session, signal, 350); continue; }
      }
      // An app can put a small tip without a title in front of its own window. What is wanted is then in the window itself.
      if (!behind && !seen.title && Date.now() - began > 700) {
        behind = true;
        const now = await this.state(), main = (await this.allWindows()).find((window) => window.process === now.process && window.title && !window.minimized && window.handle !== now.foreground);
        if (main && !now.own) { await this.controller.focusWindow(session, main, signal); continue; }
      }
      const other = await others?.next(seen, Date.now() - began);
      if (other) {
        if (other.control) { this.hit = other.control.kind; return other; }
        // Something has changed, so what is wanted gets a moment to appear.
        until = Math.max(until, Date.now() + 1500);
        continue;
      }
      const last = Date.now() >= until, looked = Date.now();
      let read = null;
      if (picture !== null && last || picture && this.isStill(seen, began)) {
        read = await this.picture(seen).catch(() => null);
        this.controller.require(session, signal);
        if (read && or) target = names.find((name) => pictureWords.matches(name, read.words).length) ?? names[0];
        const control = read && picture && !FIELDS.has(kind) ? await this.spot(target, read, seen, { near, which }) : null;
        if (control) { this.hit = control.kind; return { control, seen }; }
        // Some apps describe most of what they show, and only draw the rest. What they do describe is no button just because it stands there.
        if (last && !read && picture && !FIELDS.has(kind) && !fields) {
          const drawn = await this.picture(seen, false, true).catch(() => null);
          this.controller.require(session, signal);
          const described = compact((await this.controls(true, false)).text ?? '').includes(compact(target));
          const button = drawn && !described ? await this.spot(target, drawn, seen, { near, which }) : null;
          if (button) { this.hit = button.kind; return { control: button, seen }; }
        }
      }
      if (last) {
        const near = rank(target, shown).map(({ item }) => item);
        const names = near.length ? near : shown.filter((control) => control.name && (!fields || FIELDS.has(control.kind)));
        throw new Error('No ' + (fields ? 'field' : 'control') + ' named ' + quote(target) + ' is on screen in ' + quote(seen.title.slice(0, 60)) + '.' +
          (read?.words.length ? ' This app does not describe its controls. ' + (fields ? 'Click where the text belongs, then type without a target. ' : '') + 'Words read in its picture: ' + listNames(pictureWords.listed(read.words), 20) + '.' :
            names.length ? ' Visible: ' + listNames(names, 12) + '.' : ' This app does not describe its controls, and no words could be read in its picture. Only the screen image shows more.') + (others?.report ?? ''));
      }
      if (read) await this.pause(session, signal, Math.max(350, (Date.now() - looked) * 2));
      else await this.news(session, signal, 350);
    }
  }

  // Where words or a control are, for a mark. Null when they are not in view.
  // A mark that is followed (known) is only looked for the way it was found, so it never moves to something similar.
  async locate({ text, style }, { scroll = false, display = false, known, seen } = {}) {
    const plain = (value) => value.trim().toLowerCase(), short = compact(text);
    const exact = (controls) => controls.find(({ name }) => plain(name) === plain(text)) ??
      (short.length > 2 ? controls.find(({ name }) => compact(name) === short) : undefined);
    const named = () => visible(seen.controls).filter(({ kind }) => kind !== 'document');
    const place = (areas, shape, found, window, index) => {
      const { bounds } = this.controller.displays.find(({ id }) => id === this.controller.display) ?? seen;
      const parts = areas.map((area) => share(area, bounds));
      return { shape: known?.shape ?? style ?? shape, window, found, ...(index !== undefined && { index }), areas: parts,
        x: Math.min(...parts.map(({ x }) => x)), y: Math.min(...parts.map(({ y }) => y)), toX: Math.max(...parts.map(({ toX }) => toX)), toY: Math.max(...parts.map(({ toY }) => toY)) };
    };
    const words = async () => {
      const found = await this.native.request('locate', { display: this.controller.display, text, scroll, ...(known && { index: known.index ?? 0 }) });
      return found?.areas?.length && (!known || found.foreground === known.window) ? place(found.areas, 'marker', 'words', found.foreground, found.index) : null;
    };
    if (known?.found === 'words') return words();
    if (known?.found === 'picture') return this.followPicture(text, known, place);
    seen ??= await this.controls(false, display);
    if (known) {
      const control = seen.foreground !== known.window ? null : known.found === 'near' ? named().find(({ name }) => name === known.name) : exact(named());
      return control ? { ...place([control], 'box', known.found, seen.foreground), name: known.name } : null;
    }
    let control = exact(named());
    if (control && style !== 'marker') return place([control], 'box', 'control', seen.foreground);
    const marked = await words().catch(() => null);
    if (marked) return marked;
    const hidden = seen.controls.filter(({ hidden, elsewhere, kind }) => hidden && !elsewhere && kind !== 'document');
    if (!control && scroll && exact(hidden) && await this.native.request('reveal', { name: exact(hidden).name }).catch(() => false)) {
      await delay(350);
      seen = await this.controls(false, false);
      control = exact(named());
    }
    if (control) return place([control], 'box', 'control', seen.foreground);
    const [near] = rank(text, named());
    if (near?.score >= 72) return { ...place([near.item], 'box', 'near', seen.foreground), name: near.item.name };
    const picture = await this.picture(seen).catch(() => null), found = () => picture ? pictureWords.matches(text, picture.words) : [];
    if (picture && !found().length) await picture.deeper?.();
    const [read] = found();
    return read ? place([read], 'box', 'picture', seen.foreground) : null;
  }

  // A mark on read words. Most stay where they are, so a look at that place is enough, and only then the whole window is read.
  async followPicture(text, known, place) {
    const view = (more) => this.native.request('view', { window: known.window, read: 'all', keep: null, send: null, places: true, ...more });
    const { bounds } = this.controller.displays.find(({ id }) => id === this.controller.display) ?? await this.state();
    const x = bounds.x + known.x * bounds.width / 1000, y = bounds.y + known.y * bounds.height / 1000, width = (known.toX - known.x) * bounds.width / 1000, height = (known.toY - known.y) * bounds.height / 1000;
    const { inside } = await view({ read: null }) ?? {};
    if (!inside) return null;
    for (const area of [part({ x: x - height, y: y - height, width: width + height * 2, height: height * 3 }, inside), undefined]) {
      if (area === null) continue;
      const [found] = pictureWords.matches(text, (await view({ area }))?.words ?? []);
      if (found) return place([found], 'box', 'picture', known.window);
    }
    return null;
  }

  // The area of a control in pixels of the screen, for a question about it.
  async areaOf(name) {
    const [best] = rank(name, visible((await this.controls(false, false)).controls).filter(({ kind }) => kind !== 'document'));
    return best?.score >= 60 ? best.item : null;
  }

  async pause(session, signal, time) {
    await delay(time, undefined, { signal: AbortSignal.any([session.abort.signal, ...(signal ? [signal] : [])]) });
    this.controller.require(session, signal);
  }

  // Goes on as soon as the window has answered and stands still. The time is the longest it can take, for a screen that never rests.
  async calm(session, signal, time, quiet = 90) {
    const began = Date.now();
    const answer = await this.native.request('calm', { limit: time, quiet }).catch(() => this.pause(session, signal, Math.max(0, time - (Date.now() - began))));
    signal?.throwIfAborted();
    this.controller.require(session, signal);
    return answer;
  }

  // Waits until the window in front shows something new, at most for the time given. Until then it would read the same again.
  async news(session, signal, time) {
    const began = Date.now(), seen = await this.native.request('calm', { limit: time, quiet: 60, change: true }).catch(() => null);
    // On a screen that never rests, reading it all the time would slow the app down.
    await this.pause(session, signal, Math.max(0, Math.min(time, seen ? 150 : time) - (Date.now() - began)));
  }

  // Whether an input has changed nothing at all. answered: what calm said after it. Only then it waits a little more, for an app that is slow.
  async still(answered) {
    return answered?.changed === false && (await this.native.request('calm', { limit: 1200, quiet: 60, change: true }).catch(() => null))?.changed === false;
  }

  async press(session, frame, action, signal, settle) {
    this.work = { handle: frame.foreground };
    if (!await this.controller.input(session, frame, action, signal, settle)) throw Object.assign(new Error('The user declined this step. Do not retry it.'), { declined: true });
    this.presses++;
  }

  async step(session, step, signal) {
    const { target } = step;
    const need = (...names) => {
      for (const name of names) if (step[name] === undefined) throw new Error('A ' + step.do + ' step needs ' + name + '.');
    };
    switch (step.do) {
      case 'open_app': {
        need('target');
        if (step.several && !((await this.resolveApp(target)).best?.score >= 88)) {
          const names = target.split(/,? and |, /).map((name) => name.trim()), found = await Promise.all(names.map((name) => this.resolveApp(name)));
          if (found.some(({ best }) => !(best?.score >= 80))) throw new Error('Not every one of these names an installed app: ' + names.join(', ') + '.');
          const opened = [];
          for (const name of names) opened.push(await this.openApp(session, name, (step.each ??= {})[name] ??= { sure: true }, signal));
          return opened.join(', ');
        }
        if (step.sure && step.new === false && !step.away) {
          const known = !step.inside && ((await this.openWindows(target)).length || (await this.resolveApp(target)).best?.score >= 88);
          const went = !known && await this.goInside(session, step, signal);
          if (went) return went;
        }
        return this.openApp(session, target, step, signal);
      }
      case 'open_site': need('target'); return this.openSite(session, target, signal, step.browser);
      case 'search_web': need('target');
        return this.searchWeb(session, target, signal, step.browser);
      case 'click': {
        need('target');
        await this.fits(step, await this.state());
        return this.clickOn(session, step, await this.find(session, target, { ...step, picture: true }, signal), signal);
      }
      case 'type': {
        need('text');
        let frame;
        if (target) {
          const { control, seen } = await this.find(session, target, { ...step, fields: true }, signal);
          await this.enter(session, { control, seen }, signal);
        }
        frame = await this.ready(session);
        if (!target && !step.replace && !step.joined) this.lead = await this.spaceBefore(frame, step.text);
        if (step.replace) {
          // Kept until the task is taken back or forgotten, and only on this PC.
          if (this.controller.takeBack) session.replacing = await this.native.request('written').catch(() => null);
          await this.press(session, frame, { type: 'press', keys: ['ControlKey', 'A'] }, signal);
        }
        await this.press(session, frame, { type: 'type', text: this.lead + step.text }, signal);
        if (this.controller.unseen) this.doubt = 'typed the text, but could not see it in the field. Look for it before you tell the user that it is there, and do not type it again if it is';
        return 'typed ' + typedText(step.text) + (target ? ' in ' + quote(target) : '');
      }
      case 'turn': {
        need('target', 'text');
        if (!/^(?:on|off)$/i.test(step.text)) throw new Error('A turn step needs text on or off.');
        const on = /^on$/i.test(step.text), spot = await this.find(session, target, step, signal), { control } = spot, name = quote(control.name);
        if (typeof control.on !== 'boolean') throw new Error(name + ' does not say whether it is on. Look at it, and click it if it is the wrong way.');
        if (control.on === on) return name + ' was already ' + step.text;
        await this.allowed(session, spot, signal);
        const used = await this.operate(session, spot, { how: 'switch', on });
        if (used?.sent) { this.presses++; await this.settled(session, signal); }
        // It can have changed since it was read, and a click would turn it the wrong way then.
        if (used?.offered && used.on === on) return used.sent ? 'turned ' + step.text + ' ' + name : name + ' was already ' + step.text;
        if (!used?.sent) await this.clickOn(session, { do: 'click' }, spot, signal);
        const now = scene.again(control, await this.controls(false, false));
        if (now && now.on !== on) throw new Error(name + ' is still ' + (on ? 'off' : 'on') + '.');
        return 'turned ' + step.text + ' ' + name;
      }
      case 'choose': {
        need('target', 'text');
        const spot = await this.find(session, target, step, signal), { control, seen } = spot, entry = { ...spot, control: { ...control, kind: 'button', name: step.text } };
        await this.allowed(session, entry, signal);
        this.was = control.value;
        let used = await this.operate(session, spot, { how: 'choose', option: step.text });
        if (used?.like) {
          // Its whole name can be one that has to be asked about.
          const whole = { ...entry, control: { ...entry.control, name: used.like } };
          if (controlRisk(whole.control)?.kind !== controlRisk(entry.control)?.kind) await this.allowed(session, whole, signal);
          used = await this.operate(session, spot, { how: 'choose', option: used.like });
        }
        if (used?.sent) {
          this.presses++;
          await this.settled(session, signal);
          if (used.failed || used.on === false) this.doubt = 'asked for ' + quote(used.chosen ?? step.text) + ' in ' + quote(control.name) + ', but the app does not say that it is chosen. Look before you go on';
          return 'chose ' + quote(used.chosen ?? step.text) + ' in ' + quote(control.name);
        }
        if (used?.options?.length) throw new Error(quote(control.name) + ' has no ' + quote(step.text) + '. It has: ' + used.options.slice(0, 40).map(quote).join(', ') + '.');
        await this.press(session, seen, { type: 'click', ...at(control, seen.bounds), count: 1, named: true, control }, signal);
        await this.settled(session, signal);
        await this.clickOn(session, { do: 'click' }, await this.find(session, step.text, { picture: true, sure: step.sure }, signal), signal);
        this.was = control.value;
        const now = scene.again(control, await this.controls(false, false));
        if (now?.value && now.value === control.value && !compact(now.value).includes(compact(step.text))) this.doubt = 'chose ' + quote(step.text) + ' in ' + quote(control.name) + ', but it still shows ' + quote(now.value.slice(0, 60));
        return 'chose ' + quote(step.text) + ' in ' + quote(control.name);
      }
      // Only WormDive itself uses this.
      case 'use': return this.use(session, step, signal);
      // A password or a code is never kept. The user enters it, and says when to go on.
      case 'yours': {
        const what = !target ? 'what belongs here' : target === 'code' ? 'the code' : quote(target.slice(0, 60));
        this.controller.pauseTask();
        this.controller.message('model', 'Enter ' + what + ' yourself, then say “continue”.');
        await this.controller.waitForFollowUp(session, signal);
        return 'let the user enter ' + what;
      }
      case 'hand': return this.controller.byHand.again(this, session, step, signal);
      case 'send': {
        need('text');
        this.sending = false;
        const { done, unsure } = await sendMessage(this, session, step, signal);
        if (unsure) this.doubt = done;
        return done;
      }
      case 'press': {
        need('keys');
        const frame = await this.ready(session);
        await this.fits(step, frame);
        // Firefox has private windows on another key, and N with it brings back a closed one.
        if (step.browser === true && step.keys.join() === 'ControlKey,ShiftKey,N' && /^(?:firefox|librewolf|waterfox|zen)$/i.test(frame.app)) step = { ...step, keys: ['ControlKey', 'ShiftKey', 'P'] };
        for (let i = 0; i < (step.count ?? 1); i++) await this.press(session, frame, { type: 'press', keys: step.keys }, signal, step.count > 1 ? 25 : undefined);
        const answered = await this.settled(session, signal);
        // These always do something that can be seen. Many others, such as the keys for copying, do not.
        if (!this.after && /^(?:Return|Enter|Delete)$/i.test(step.keys.join()) && await this.still(answered)) this.doubt = 'pressed ' + keyLabel(step.keys) + ', but nothing in the window changed';
        return 'pressed ' + keyLabel(step.keys) + (step.count > 1 ? ' ' + step.count + ' times' : '');
      }
      case 'pointer': return this.pointer(session, step, signal);
      case 'scroll': {
        if (step.to) step = { ...step, amount: step.to === 'top' ? 20 : -20 };
        need('amount');
        const seen = target ? await this.find(session, target, { ...step, picture: true }, signal) : null;
        const frame = seen?.seen ?? await this.follow(session, await this.state());
        const place = seen ? at(seen.control, frame.bounds) : await this.middle(frame);
        for (let i = 0; i < (step.to ? 8 : 1); i++)
          await this.press(session, frame, { type: 'scroll', ...place, vertical: Math.min(20, step.amount), horizontal: step.across ?? 0 }, signal);
        // Pages glide on for a moment.
        await this.settled(session, signal);
        if (step.to) return 'scrolled to the ' + step.to;
        if (step.across) return 'scrolled ' + (step.across > 0 ? 'right' : 'left');
        return 'scrolled ' + (step.amount > 0 ? 'up' : 'down');
      }
      case 'drag': {
        need('target', 'onto');
        await this.fits(step, await this.ready(session));
        await this.find(session, target, step, signal);
        const { control: onto, seen } = await this.find(session, step.onto, { sure: step.sure }, signal);
        // The list may have moved while the second name was found.
        const { control, seen: again } = await this.find(session, target, step, signal);
        if (!sameBounds(seen.bounds, again.bounds)) throw new Error('Those two are on different displays. Move them to one display first.');
        // In a list, only the name at the start of a wide row can be picked up or dropped on.
        const handle = (item) => item.width > item.height * 6 ? { ...item, width: item.height * 4 } : item;
        const start = at(handle(control), seen.bounds), end = at(handle(onto), seen.bounds);
        await this.press(session, seen, { type: 'drag', named: true, ...start, toX: end.x, toY: end.y }, signal);
        await this.settled(session, signal);
        // That the item is selected now does not mean that it went anywhere.
        const stayed = async () => {
          const now = await this.controls(false, false).catch(() => null), plain = (one) => ({ ...one, controls: one.controls.map(({ on, ...rest }) => rest), rest: (one.rest ?? []).map(({ on, ...rest }) => rest) });
          return !!now && !now.slow && now.foreground === again.foreground && scene.nothing(scene.changes(plain(again), plain(now)));
        };
        if (await stayed()) {
          await this.pause(session, signal, 700);
          if (await stayed()) this.doubt = 'dragged ' + quote(control.name) + ' onto ' + quote(onto.name) + ', but nothing in the window changed';
        }
        return 'dragged ' + quote(control.name) + ' onto ' + quote(onto.name);
      }
      case 'set': {
        need('target', 'amount');
        const { control, seen } = await this.find(session, target, { kind: 'slider', sure: step.sure }, signal);
        if (step.amount < 0) throw new Error('A slider position is 0 to 100 percent.');
        const level = (fields) => this.native.request('setValue', { name: control.name, ...fields, generation: session.generation }).catch((error) => { this.controller.require(session, signal); return false; });
        // A slider with few positions goes to the nearest one.
        const unmoved = (now) => typeof now?.percent === 'number' && Math.abs(now.percent - step.amount) > Math.max(3, now.step ?? 0) && Math.abs(now.percent - now.before) < 1;
        let now = await level({ percent: step.amount });
        this.was = now?.before;
        if (now) this.presses++;
        if (!now || unmoved(now)) {
          // Drag it along its track when the app does not accept a value.
          const across = control.width >= control.height;
          const { x, y } = at(control, seen.bounds);
          const spot = (share) => at({ ...control, ...(across ? { x: control.x + control.width * share, width: 0 } : { y: control.y + control.height * (1 - share), height: 0 }) }, seen.bounds);
          const end = spot(Math.min(0.99, Math.max(0.01, step.amount / 100)));
          await this.press(session, seen, { type: 'drag', named: true, x, y, toX: end.x, toY: end.y }, signal);
          const before = now?.before;
          now = await level({});
          if (now && before !== undefined && unmoved({ ...now, before })) throw new Error(quote(control.name) + ' did not move. It is still at ' + Math.round(now.percent) + '%.');
        }
        const reached = typeof now?.percent === 'number' && Math.abs(now.percent - step.amount) > 3 ? Math.round(now.percent) : step.amount;
        return 'set ' + quote(control.name) + ' to ' + reached + '%';
      }
      case 'color': {
        need('text');
        const hex = hexOf(step.text);
        const seen = await this.controls();
        await this.sameApp(session, seen);
        const buttons = visible(seen.controls).filter(({ kind }) => kind !== 'document');
        const { whole, parts } = colorFields(buttons), open = whole || !parts.includes(undefined);
        const opener = open ? null : target ? rank(target, buttons)[0]?.item : buttons.find(({ name }) => MIXER.test(name));
        this.work = { handle: seen.foreground };
        let problem = null;
        if (hex && (open || opener)) {
          const mixed = await this.controller.mixColor(session, seen, hex, opener, signal).catch((error) => { this.controller.require(session, signal); return error; });
          this.presses++;
          if (mixed === true) { await this.settled(session, signal); return 'set the color to ' + step.text; }
          // The window for colors was just opening. Nothing was sent, so it is safe to look again.
          if (!step.again && /window changed.*Nothing was sent/i.test(mixed.message)) {
            await this.settled(session, signal);
            return this.step(session, { ...step, again: true }, signal);
          }
          if (open) throw mixed;
          problem = mixed;
        }
        const near = colorControl(step.text, buttons);
        if (!near) throw problem ?? new Error('This app shows no button for the color ' + quote(step.text) + '. Name the button that opens its colors as target.');
        await this.press(session, seen, { type: 'click', ...at(near, seen.bounds), count: 1, named: true, control: near }, signal);
        return 'picked the color ' + quote(near.name);
      }
      case 'window': {
        const change = step.change ?? (step.display ? 'move' : undefined);
        if (!change) need('change');
        if (step.every) return this.everyWindow(session, step, signal);
        if (change === 'beside') return this.sideBySide(session, signal);
        if (change === 'back') return this.bringBack(session, signal);
        const windows = change === 'close' ? await this.allWindows() : [];
        let window;
        if (target) {
          [window] = await this.openWindows((await this.resolveApp(target)).best?.item.name ?? target);
          if (!window) {
            const [first, second] = rank(target, await this.allWindows(), (entry) => entry.title);
            if (first && !(second?.score === first.score) && (!step.sure || first.score >= 72)) window = first.item;
          }
          // What has no window can still run in the background.
          const ended = !window && change === 'close' && await this.pc?.programs?.end(target, (question, must) => this.controller.askReview(session, question, signal, { must }), { maybe: true });
          if (ended) return ended;
          if (!window) throw new Error('No open window matches ' + quote(target) + '.');
        } else {
          const now = await this.state();
          if (now.own || now.foreground === '0') throw new Error('No other window is active.');
          window = { handle: now.foreground, process: now.process, title: now.title, display: now.display };
        }
        if (change === 'move') return this.moveWindow(session, window, step.display ?? 'other', signal);
        if (change === 'close') return this.close(session, window, windows, step.unsaved, signal);
        if (change === 'full') return this.fullScreen(session, window, target, signal);
        // A window that gets a new place should also be seen.
        if (target && PLACED.test(change)) await this.controller.focusWindow(session, window, signal);
        await this.native.request('window', { window: window.handle, change, generation: session.generation });
        if (change === 'minimize') this.away = window;
        await this.calm(session, signal, PLACED.test(change) ? 250 : 450);
        if (!PLACED.test(change)) {
          const wrong = async () => {
            const now = (await this.allWindows()).find(({ handle }) => handle === window.handle);
            return change === 'minimize' ? now?.minimized === true ? '' : now?.minimized === false && 'is still open' : now?.minimized ? 'is still minimized' : change === 'maximize' && now?.maximized === false && 'did not fill the screen. Its app may not allow that';
          };
          if (await wrong()) {
            await this.pause(session, signal, 400);
            const still = await wrong();
            if (still) throw new Error(quote(window.title.slice(0, 60)) + ' ' + still + '.');
          }
        }
        if (PLACED.test(change)) return placedText(change, quote(window.title.slice(0, 60)));
        return { minimize: 'minimized ', maximize: 'maximized ', restore: 'restored ' }[change] + quote(window.title.slice(0, 60));
      }
      case 'undo':
      case 'redo': {
        // A task is taken back as a whole, over all its apps. While an AI works, a plain undo is about its own last step.
        const whole = step.text === 'task', back = this.controller.takeBack;
        if (step.do === 'undo' && !target && !step.amount && back && (whole || !session.progress?.calls)) {
          const picture = !whole && this.controller.picture?.after && !(await this.state()).own;
          if (!picture && await back.ready(session, whole)) {
            const said = await back.back(session, this, signal);
            if (said) return said;
          }
          if (whole) return 'There is no task left that I can take back.';
        }
        if (target) {
          const [window] = await this.openWindows((await this.resolveApp(target)).best?.item.name ?? target);
          if (!window) throw new Error('No open window matches ' + quote(target) + '.');
          await this.controller.focusWindow(session, window, signal);
        }
        const frame = await this.ready(session);
        if (step.do === 'undo' && !step.amount) {
          const whole = await this.controller.undoPicture(session, frame, signal);
          if (whole) { this.presses++; return whole; }
        }
        const times = Math.max(1, step.amount ?? 1);
        for (let i = 0; i < times; i++) await this.press(session, frame, { type: 'press', keys: ['ControlKey', step.do === 'undo' ? 'Z' : 'Y'] }, signal, 70);
        if (await this.still(await this.settled(session, signal))) this.doubt = (step.do === 'undo' ? 'tried to undo' : 'tried to redo') + ', but nothing in the window changed';
        return (step.do === 'undo' ? 'undid ' : 'redid ') + (times > 1 ? 'the last ' + times + ' changes' : 'the last change');
      }
      case 'unsaved': {
        need('text');
        const front = await this.state(), box = await this.unsavedBox();
        if (!box) throw new Error('No app is asking about unsaved changes right now.');
        const windows = await this.allWindows(), dialog = windows.find(({ handle }) => handle === front.foreground);
        const window = windows.find(({ handle }) => handle === dialog?.owner) ?? { handle: front.foreground, process: front.process, title: front.title };
        return this.close(session, window, windows, step.text === 'save' ? 'save' : 'discard', signal, box);
      }
      case 'save': {
        const before = await this.state();
        await this.sameApp(session, before);
        // "Save it" also answers an app that asks about unsaved changes before it closes.
        if (await this.unsavedBox()) return this.step(session, { ...step, do: 'unsaved', text: 'save' }, signal);
        await this.press(session, before, { type: 'press', keys: ['ControlKey', 'S'] }, signal);
        // A new document asks for a name in a dialog. An existing one is saved at once.
        const asks = (now) => now.foreground !== before.foreground && now.process === before.process;
        let dialog;
        for (const until = Date.now() + 1500; !dialog && Date.now() < until;) {
          await this.pause(session, signal, 60);
          let now = await this.state();
          // Many apps mark unsaved changes in the title. Once only that mark is gone, the file is saved and no dialog is on its way.
          const saved = now.foreground === before.foreground && now.title.length < before.title.length && compact(now.title) === compact(before.title);
          if (saved) { await this.calm(session, signal, 300); now = await this.state(); }
          if (asks(now)) dialog = now;
          else if (saved) break;
        }
        if (!dialog) {
          const open = async () => { const now = await this.state(); return now.foreground === before.foreground && unsavedMark(before.title) && unsavedMark(now.title) && compact(now.title) === compact(before.title); };
          // A large file takes a while.
          for (const until = Date.now() + 2500; await open();) {
            if (Date.now() > until) throw new Error('The app still marks ' + quote(before.title.slice(0, 60)) + ' as not saved.');
            await this.pause(session, signal, 150);
          }
          return 'saved ' + quote(before.title.slice(0, 60));
        }
        await this.settled(session, signal);
        if (!target) throw new Error('The app asks for a file name. Its save dialog is open.');
        await this.step(session, { do: 'type', target: 'File name', text: target, replace: true, sure: step.sure }, signal);
        await this.step(session, { do: 'press', keys: ['Return'] }, signal);
        await this.calm(session, signal, 500);
        const after = await this.state();
        if (after.foreground !== before.foreground) throw new Error('The save dialog is still open or asks a question: ' + quote(after.title.slice(0, 60)) + '.');
        if (path.isAbsolute(target)) {
          const until = Date.now() + 1500;
          while (!await there(target) && Date.now() < until) await this.pause(session, signal, 100);
          if (!await there(target)) this.doubt = 'saved as ' + quote(target) + ', but there is no such file yet';
        }
        return 'saved as ' + quote(target);
      }
      case 'pc': {
        need('target');
        if (target === 'search') return this.searchHere(session, step.text, signal);
        if (target === 'text') return this.changeText(session, step, signal);
        if (target === 'shape') return this.drawShape(session, step, signal);
        if (target === 'picture') return this.changePicture(session, step, signal);
        if (target === 'music') return this.playMusic(session, step, signal);
        if (target === 'relaunch') return this.pc.programs.relaunch(this, session, step, signal);
        if (target === 'close others') return this.everyWindow(session, { change: 'close', except: step.text ?? '' }, signal);
        // A program with a window is closed the normal way, so that it can ask about unsaved work.
        if (target === 'end program' && step.text && (await this.openWindows((await this.resolveApp(step.text)).best?.item.name ?? step.text)).length) return this.step(session, { do: 'window', change: 'close', target: step.text, sure: step.sure }, signal);
        if (target === 'earlier') {
          await this.pc.copies.use(step.amount ?? 1);
          await this.press(session, await this.ready(session), { type: 'press', keys: ['ControlKey', 'V'] }, signal);
          return 'pasted what you copied before';
        }
        if (target === 'heard' && session.source === 'MCP client') throw new Error('What was said on this PC is not given to other apps.');
        const ask = (question, must, { choices, signal: late } = {}) => this.controller.askReview(session, question, late ? AbortSignal.any([late, ...(signal ? [signal] : [])]) : signal, { must, ...(choices && { choices }) });
        // An AI names these with the few fields it has.
        const wanted = step.sure || step.change ? step : { ...step, ...(/^(?:on|off|up|down)$/i.test(step.text ?? '') && { change: step.text.toLowerCase(), amount: step.amount ?? 20 }) };
        if (target === 'remind' && !step.sure) {
          const when = Date.parse(step.when ?? '');
          if (!when || !step.text) throw new Error('A reminder needs text, and when as a local time such as 2027-01-31T17:00.');
          return this.pc.do({ ...step, kind: 'reminder', when }, ask);
        }
        return this.pc.do(wanted, ask);
      }
      case 'wait':
        if (!target) { await this.pause(session, signal, (step.seconds ?? 2) * 1000); return 'waited'; }
        const next = this.after?.target && ['click', 'type', 'turn', 'choose', 'set'].includes(this.after.do) && !controlRisk({ kind: 'button', name: this.after.target }) ? [this.after.target, ...(this.after.or ?? [])] : null;
        const came = await this.waitFor(session, target, step.seconds ?? 10, signal, { or: step.or, next }).catch((error) => { throw error.absent ? Object.assign(new Error(error.message + this.controller.laterHint(session)), { absent: true }) : error; });
        return came === 'next' ? 'went on without ' + quote(target) + ', because ' + quote(this.after.target) + ' appeared' : quote(target) + ' appeared';
      default: throw new Error('Unknown plan step.');
    }
  }

  // Changes the selected text by a fixed rule, such as its capitals or the order of its lines.
  async changeText(session, step, signal) {
    const frame = await this.ready(session), text = await this.native.request('selection').catch(() => null);
    this.controller.require(session, signal);
    if (typeof text !== 'string' || !text) throw new Error('No text is selected, or this app does not say which.');
    if (step.change === 'count') return 'It has ' + counted(text, step.what);
    const made = changed(text, step.change);
    if (made === text) return 'It was like that already.';
    if (!FIELDS.has((await this.native.request('focused').catch(() => null))?.kind)) throw new Error('The selected text cannot be changed here.');
    await this.press(session, frame, { type: 'type', text: made }, signal);
    return toldText(step.change);
  }

  // Keys for text must not reach a list of files, and keys for files must not reach a text.
  async fits(step, frame) {
    if (step.files && frame.app !== 'explorer') throw new Error('No folder is open in front.');
    if (step.browser === true) {
      const programs = (await this.native.request('browsers')).map(({ command }) => /([^\\/"]+)\.exe/i.exec(command)?.[1].toLowerCase());
      if (!programs.includes(frame.app?.toLowerCase())) throw new Error('No browser is in front.');
    }
    if (step.field && !FIELDS.has((await this.native.request('focused').catch(() => null))?.kind)) throw new Error('The cursor is not in a text field.');
    if (step.selected && !await this.native.request('selected').catch(() => false)) throw new Error('No text is selected.');
  }

  async everyWindow(session, { change, target, except }, signal) {
    const front = await this.state();
    const handles = async (name) => {
      const { best } = await this.resolveApp(name), names = name.split(/\s*,\s*(?:and\s+)?|\s+and\s+/i).filter(Boolean);
      // “Chrome and Discord” are two, and “Command and Conquer” is one when it is installed. Each of them must be found, or one that should stay would close.
      if (names.length > 1 && !(best?.score >= 88)) {
        const all = [];
        for (const one of names) { const found = await handles(one); if (!found.size) throw new Error('No open window matches ' + quote(one) + ', so nothing was ' + (change === 'close' ? 'closed' : 'minimized') + '.'); all.push(...found); }
        return new Set(all);
      }
      return new Set((await this.openWindows(best?.item.name ?? name)).map(({ handle }) => handle));
    };
    const only = target ? await handles(target) : null;
    // "Close everything else" keeps the window in front.
    const kept = except === undefined ? new Set() : except ? await handles(except) : new Set([front.foreground]);
    if (except && !kept.size) throw new Error('No open window matches ' + quote(except) + '.');
    const windows = (await this.allWindows()).filter((window) => !window.owner && !SHELL.test(window.title) && (!only || only.has(window.handle)) && !kept.has(window.handle) && !(change === 'minimize' && window.minimized));
    if (!windows.length) throw new Error(target ? 'No open window matches ' + quote(target) + '.' : 'There is no other open window.');
    if (change === 'close' && windows.length > 1) {
      const names = [...new Set(windows.map(({ title }) => quote(title.slice(0, 40))))];
      if (!await this.controller.askReview(session, 'Close ' + windows.length + ' windows? ' + names.slice(0, 6).join(', ') + (names.length > 6 ? ', and more' : ''), signal, { must: true })) throw Object.assign(new Error('The user declined this step. Do not retry it.'), { declined: true });
      this.controller.require(session, signal);
    }
    const left = [];
    for (const window of windows) {
      if (change === 'close') {
        const now = await this.allWindows();
        // Some apps close all of their windows with the first one.
        if (!now.some(({ handle, process }) => handle === window.handle && process === window.process)) continue;
        // One that stays open is no reason to keep the others.
        await this.close(session, window, now, undefined, signal).catch((error) => { if (windows.length < 2 || !/chose to keep it open|is still open\./.test(error.message)) throw error; left.push(window); });
      } else await this.native.request('window', { window: window.handle, change, generation: session.generation });
    }
    await this.calm(session, signal, 300);
    return (change === 'close' ? 'closed ' : 'minimized ') + (windows.length === 1 ? quote(windows[0].title.slice(0, 60)) : windows.length - left.length + ' windows') + (left.length ? ' and left ' + left.slice(0, 4).map(({ title }) => quote(title.slice(0, 40))).join(', ') + (left.length > 4 ? ', and more' : '') + ' open' : '');
  }

  async sideBySide(session, signal) {
    const windows = (await this.allWindows()).filter((window) => !window.minimized && !window.owner && !SHELL.test(window.title)).slice(0, 2);
    if (windows.length < 2) throw new Error('Two open windows are needed for that.');
    for (const [index, change] of [[1, 'right'], [0, 'left']]) {
      await this.controller.focusWindow(session, windows[index], signal);
      await this.native.request('window', { window: windows[index].handle, change, generation: session.generation });
      await this.calm(session, signal, 200);
    }
    return 'put ' + windows.map(({ title }) => quote(title.slice(0, 40))).join(' and ') + ' side by side';
  }

  // The window WormDive put away last, or else the last one in the row that is away.
  async bringBack(session, signal) {
    const hidden = (await this.allWindows()).filter(({ minimized }) => minimized);
    const window = hidden.find(({ handle, process }) => handle === this.away?.handle && process === this.away.process) ?? (hidden.length === 1 ? hidden[0] : null);
    if (!window) throw new Error('It is not clear which window to bring back.');
    await this.controller.focusWindow(session, window, signal);
    return 'brought back ' + quote(window.title.slice(0, 60));
  }

  // The app's own full screen where it has one, and otherwise the largest window.
  async fullScreen(session, window, named, signal) {
    if (named) await this.controller.focusWindow(session, window, signal);
    const covers = async () => {
      const { bounds, foreground } = await this.state(), area = (await this.allWindows()).find(({ handle }) => handle === foreground)?.area;
      return !!area && area.x <= bounds.x && area.y <= bounds.y && area.x + area.width >= bounds.x + bounds.width && area.y + area.height >= bounds.y + bounds.height;
    };
    const frame = await this.ready(session), before = await covers();
    await this.press(session, frame, { type: 'press', keys: ['F11'] }, signal);
    await this.calm(session, signal, 600);
    if (before !== await covers()) return before ? 'left full screen' : 'made ' + quote(window.title.slice(0, 60)) + ' full screen';
    await this.native.request('window', { window: window.handle, change: before ? 'restore' : 'maximize', generation: session.generation });
    await this.calm(session, signal, 300);
    return (before ? 'restored ' : 'maximized ') + quote(window.title.slice(0, 60));
  }

  // Works from where the mouse is now, or moves it onto something without a click.
  async pointer(session, step, signal) {
    const frame = await this.ready(session);
    if (step.target) {
      const { control, seen } = await this.find(session, step.target, { ...step, picture: true }, signal);
      await this.press(session, seen, { type: 'move', ...at(control, seen.bounds) }, signal);
      return 'pointed at ' + quote(control.name);
    }
    const now = await this.native.request('cursor');
    if (now.display !== this.controller.display) throw new Error('The mouse is on another display.');
    const { bounds } = frame, spot = { x: now.x, y: now.y, width: 0, height: 0 };
    if (step.act === 'move') {
      const far = step.far * bounds.width / 1920, [x, y] = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[step.way] ?? [0, 0];
      const to = step.way === 'middle' ? { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 } :
        { x: Math.min(bounds.x + bounds.width - 2, Math.max(bounds.x + 1, now.x + x * far)), y: Math.min(bounds.y + bounds.height - 2, Math.max(bounds.y + 1, now.y + y * far)) };
      await this.press(session, frame, { type: 'move', ...at({ ...to, width: 0, height: 0 }, bounds) }, signal);
      return 'moved the mouse';
    }
    await this.press(session, frame, { type: 'click', ...at(spot, bounds), count: step.act === 'double' ? 2 : 1, ...(step.act === 'right' && { button: 'right' }) }, signal);
    await this.settled(session, signal);
    return step.act === 'right' ? 'right-clicked there' : step.act === 'double' ? 'double-clicked there' : 'clicked there';
  }

  // The question an app asks before it closes with unsaved changes, or null. It is known by its buttons, whatever the app is.
  async unsavedBox() {
    const seen = await this.controls(true, false).catch(() => null);
    if (!seen) return null;
    const buttons = visible(seen.controls).filter(({ kind }) => ['button', 'link', 'option'].includes(kind));
    const named = (words) => buttons.find(({ name }) => words.test(name.replace(/&|…|\.\.\./g, '').trim()));
    const text = (seen.text ?? '').trim();
    const plain = text.length < 600 && /\b(?:save|unsaved)\b/i.test(text);
    const discard = named(/^(?:don.?t save|do not save|discard(?: (?:all|changes|draft|and close))*|close without saving|leave without saving)$/i) ?? (plain ? named(/^no$/i) : undefined);
    const save = named(/^(?:save(?: (?:all|changes|as|and close))*)$/i) ?? (plain ? named(/^yes$/i) : undefined);
    const cancel = named(/^cancel$/i);
    return discard && (save || cancel) ? { discard, save, cancel, seen } : null;
  }

  async close(session, window, windows, unsaved, signal, box = null) {
    // Its own dialog has the name of the app too, but it is the app that should close.
    const main = windows.find(({ handle }) => handle === windows.find((entry) => entry.handle === window.handle)?.owner) ?? window;
    const name = quote(main.title.slice(0, 60));
    // In front, a question it asks can be seen.
    if (!box) await this.controller.focusWindow(session, main, signal).catch(() => this.controller.require(session, signal));
    const asking = box ?? ((await this.state()).foreground !== main.handle ? await this.unsavedBox() : null);
    if (!asking) await this.native.request('window', { window: main.handle, change: 'close', generation: session.generation });
    let answered = false;
    for (let until = Date.now() + 5000, checks = 0; Date.now() < until;) {
      await this.pause(session, signal, 200);
      if (!(await this.allWindows()).some(({ handle }) => handle === main.handle)) return (unsaved === 'save' && answered ? 'saved and closed ' : 'closed ') + name;
      const now = await this.state();
      if (now.process !== main.process || ++checks < 2) continue;
      if (answered) {
        const field = unsaved === 'save' && now.foreground !== main.handle && (await this.controls(false, false)).controls.some(({ kind, name, hidden }) => !hidden && kind !== 'button' && /^file name/i.test(name));
        if (field) throw Object.assign(new Error('Saving needs a file name. The save window is open.'), { question: 'What should I call the file?' });
        continue;
      }
      const question = await this.unsavedBox();
      if (!question) continue;
      // The next step of the plan answers it.
      if (!unsaved && this.answersNext) { await this.settled(session, signal); return 'asked ' + name + ' to close'; }
      if (!unsaved) {
        const area = windows.length && (await this.allWindows()).find(({ handle }) => handle === now.foreground && handle !== main.handle)?.area;
        const answer = await this.controller.askReview(session, name + ' has changes that aren’t saved. What should I do with them?', signal,
          { area: area || question.discard, choices: [...(question.save ? ['Save'] : []), 'Don’t save', 'Cancel'] });
        this.controller.require(session, signal);
        if (answer) await this.pause(session, signal, 200);
        if (answer === 'Cancel') {
          session.focusedWindow = now.foreground;
          session.focusedProcess = now.process;
          await this.press(session, question.seen, question.cancel ? { type: 'click', ...at(question.cancel, question.seen.bounds), count: 1, named: true, control: question.cancel } : { type: 'press', keys: ['Escape'] }, signal);
          throw Object.assign(new Error('The user chose to keep it open. Do not close it.'), { question: 'Okay, I left it open.' });
        }
        if (answer) {
          unsaved = answer === 'Save' ? 'save' : 'discard';
          if (unsaved === 'discard') session.approval = { reason: 'discard without saving', until: Date.now() + 20_000 };
          until = Date.now() + 5000;
        }
      }
      if (!unsaved) throw Object.assign(new Error(name + ' has unsaved changes and asks what to do with them. Ask the user whether to save them or close without saving.'),
        { question: name + ' has changes that aren’t saved. Should I save them, or close it without saving?' });
      const control = question[unsaved];
      if (!control) throw new Error(name + ' asks about unsaved changes but has no button to ' + unsaved + ' them.');
      session.focusedWindow = now.foreground;
      session.focusedProcess = now.process;
      // The user's own words are the approval. If only the AI chose this, WormDive still asks.
      if (unsaved === 'discard' && DISCARDS.test(session.request ?? '')) session.approval = { reason: 'discard without saving', until: Date.now() + 20_000 };
      await this.press(session, question.seen, { type: 'click', ...at(control, question.seen.bounds), count: 1, named: true, control: { ...control, ...(unsaved === 'discard' && { discards: true }) } }, signal);
      answered = true;
      until = Date.now() + 5000;
    }
    throw new Error(name + ' is still open. It may be busy, or it may ask something.');
  }

  async moveWindow(session, window, wanted, signal) {
    const { controller } = this;
    await controller.refreshDisplays();
    this.controller.require(session, signal);
    const to = chooseDisplay(controller.displays, wanted, window.display);
    const name = quote(window.title.slice(0, 60)), place = 'the ' + to.position + ' display';
    if (window.display === to.id) return name + ' is already on ' + place;
    await this.native.request('window', { window: window.handle, change: 'move', display: to.id, generation: session.generation });
    await this.calm(session, signal, 450);
    const now = await this.state();
    if (now.foreground === window.handle) await this.follow(session, now);
    return 'moved ' + name + ' to ' + place;
  }

  // Scroll inside the active window, wherever it is, rather than whatever is at the middle of the screen.
  async middle(frame) {
    const window = (await this.allWindows()).find(({ handle }) => handle === frame.foreground);
    const area = window?.area && clip(window.area, frame.bounds);
    return area?.width > 0 && area.height > 0 ? at(area, frame.bounds) : { x: 500, y: 550 };
  }

  // or: other words that will do. next: what comes after it. When that was not there and has come to stay, the words were only guessed wrong.
  async waitFor(session, target, seconds, signal, { or = [], next = null } = {}) {
    const all = [target, ...or], has = (text) => all.some((one) => mentions(text, one));
    let before = null, came = 0, first = null, shown = null, since = 0;
    for (const began = Date.now(), until = began + seconds * 1000; ;) {
      this.controller.require(session, signal);
      const seen = await this.controls(true);
      if (has(seen.title) || has(seen.text) || visible(seen.controls).some(({ name }) => has(name))) return;
      if (next) {
        const there = next.some((name) => rank(name, visible(seen.controls))[0]?.score >= 84);
        before ??= there;
        came = there && !before ? came || Date.now() : 0;
        if (came && Date.now() - came > 2500) return 'next';
      }
      const last = Date.now() >= until, looked = Date.now();
      const picture = last || this.isStill(seen, began) ? await this.picture(seen, true).catch(() => null) : null;
      this.controller.require(session, signal);
      if (picture && all.some((text) => pictureWords.shows(picture.words, text))) return;
      if (last && picture?.deeper) { await picture.deeper(); if (all.some((text) => pictureWords.shows(picture.words, text))) return; }
      // Another screen than the one it began with has come and stays, such as the next menu of a game: the words were only guessed wrong, and
      // more waiting shows nothing else. What takes long by its nature is given more time than this.
      let other = false;
      if (picture?.words.length > 2 && seconds <= 15) {
        const words = pictureWords.listed(picture.words).map((name) => String(name?.name ?? name).replace(/\d+/g, '').trim().toLowerCase()).filter((name) => name.length > 2);
        first ??= words;
        if (!shown || !alike(shown, words)) { shown = words; since = Date.now(); }
        other = Date.now() - since > OTHER_STAYS && !alike(first, words) && !words.some((name) => LOADS.test(name));
      }
      if (last || other) throw Object.assign(new Error(quote(target) + ' did not appear' + (other ? ', and something else came instead.' : ' within ' + seconds + ' seconds.') + (picture?.words.length ? ' Words read in the picture of the window: ' + listNames(pictureWords.listed(picture.words), 20) + '.' : '')), { absent: true });
      // Reading a picture is work for the PC, so it rests longer than that took.
      if (picture) await this.pause(session, signal, Math.max(400, (Date.now() - looked) * 2));
      else await this.news(session, signal, Math.min(800, Math.max(50, until - Date.now())));
    }
  }

  // Whether the conditions of a step hold. What a step before it opens gets a moment to appear.
  // Whether some words or a control are in view right now
  async shows(session, text, signal) {
    return this.waitFor(session, text, 0.4, signal).then(() => true, (error) => { if (error.absent) return false; throw error; });
  }

  async applies(session, step, decided, signal) {
    for (const [text, wanted] of [[step.if, true], [step.unless, false]]) {
      if (!text) continue;
      const key = compact(text);
      if (!decided.has(key)) {
        decided.set(key, await this.waitFor(session, text, 1.2, signal).then(() => true, (error) => {
          if (error.absent) return false;
          throw error;
        }));
      }
      if (decided.get(key) !== wanted) return false;
    }
    return true;
  }

  // A click may open a dialog or another window. Keys must still go to the app this plan is using.
  async settled(session, signal) {
    const answer = await this.calm(session, signal, 250), now = await this.state();
    if (now.own || now.foreground === '0') return answer;
    session.focusedWindow = now.foreground;
    session.focusedProcess = now.process;
    await this.follow(session, now);
    return answer;
  }

  async sameApp(session, frame) {
    if (frame.own) throw new Error('No other app is active. Open or focus the intended app first.');
    if (session.focusedWindow && frame.foreground !== session.focusedWindow && frame.process !== session.focusedProcess && !this.cameLater(session, frame)) {
      const broke = [...this.broke.values()].find((one) => one.session === session && one.process?.has(session.focusedProcess));
      if (broke) throw new Error(broke.times > 1 ? brokeTwice(broke.name) : broke.name + ' ended by itself right after its first window came, so no keys were sent. open_app starts it once more.');
      throw new Error('Another window came forward (' + quote(frame.title.slice(0, 60)) + '), so no keys were sent.');
    }
  }

  // What is left of a step after the user stepped in, or null when repeating it could do something twice.
  async remaining(step, error, began) {
    const idle = await this.native.request('idle').catch(() => null);
    // Windows moves the windows of a display that goes away, so the step can continue where its window is now.
    const lost = /display (?:layout changed|is unavailable)/i.test(error.message);
    if (lost) await this.controller.refreshDisplays().catch(() => {});
    const interrupted = lost || this.controller.layoutChangedDuring(began) || error.message.includes('Paused for user input') || this.controller.pausedDuring(began) ||
      (/window changed|window came forward|other app is active|other window is active/i.test(error.message) && typeof idle === 'number' && idle < Date.now() - began + 700);
    if (!interrupted || error.declined || error.question) return null;
    // Before it goes out, a message can be started over. After that, never.
    if (step.do === 'send') return this.sending ? null : step;
    const typed = Number(/Characters typed: (\d+)/.exec(error.message)?.[1] ?? 0);
    if (typed) return { ...step, text: (this.lead + step.text).slice(typed), target: undefined, replace: false, joined: true };
    if (['type', 'scroll', 'open_app', 'open_site', 'window', 'wait'].includes(step.do) || step.target === 'relaunch') return step;
    return this.presses || !/Nothing was sent|came forward|is active|stopped|display is unavailable/.test(error.message) ? null : step;
  }

  // Wait until the user is done with the PC, then return to the window the plan was working in.
  async resume(session, work, signal, firm = false) {
    const status = session.paused ? session.doing : this.controller.status;
    await this.controller.waitForFollowUp(session, signal);
    this.controller.status = 'Paused while you use the PC';
    this.controller.update();
    await this.controller.waitForUser(session, signal, 10 * 60_000, 2000, firm);
    await this.controller.waitForFollowUp(session, signal);
    if (work && (await this.state()).foreground !== work.handle) {
      const window = (await this.allWindows()).find(({ handle }) => handle === work.handle);
      if (!window) throw new Error('The window I was working in was closed, so I stopped there.');
      await this.controller.focusWindow(session, window, signal);
    }
    this.controller.status = status;
    this.controller.update();
  }

  // feed: steps that are still being written. They are done as they come.
  async run(session, steps, signal, feed = null) {
    const completed = [];
    // What was decided about each condition. Steps that follow each other with the same one all go by the first look.
    let pauses = 0, decided = new Map();
    // The window being worked in. An interrupted step returns there and never continues in another one.
    const note = async () => {
      const now = await this.state().catch(() => null);
      if (now && !now.own && now.foreground !== '0') { this.work = { handle: now.foreground }; this.within = now.app ?? ''; }
    };
    this.work = null;
    this.within = '';
    this.doubt = '';
    // What could not be seen to work, for each step that left a doubt
    this.doubts = [];
    // A recipe that starts in the app in front has to bring it there the next time.
    if (session.done && !session.done.length && session.front === undefined) session.front = await this.state().then((now) => now.own ? null : now.app ?? null, () => null);
    if (!['open_app', 'open_site', 'search_web'].includes(steps[0]?.do)) await note();
    const plan = feed ? [] : steps.map((step) => ({ step, whole: step }));
    session.working = { completed, plan };
    // Something the user adds while this runs joins the end.
    const next = async () => {
      if (feed) {
        const ready = await feed.take(plan.length, [signal, session.abort.signal]);
        plan.push(...ready.map((step) => ({ step, whole: step })));
        if (!feed.complete) return plan.length;
      }
      plan.push(...(session.added ?? []).splice(0).map((step) => ({ step, whole: step })));
      return plan.length;
    };
    while (await next()) {
      const { step, whole } = plan[0];
      await this.controller.waitForFollowUp(session, signal, { looking: step.do === 'wait' });
      this.presses = 0;
      this.lead = '';
      const after = this.after = plan[1]?.step ?? feed?.peek();
      this.answersNext = ['click', 'unsaved', 'press'].includes(after?.do);
      this.typesNext = after?.do === 'type' && !after.target;
      this.looksNext = ['click', 'type', 'wait'].includes(after?.do) && !!after.target;
      const began = Date.now();
      try {
        if (!step.if && !step.unless) decided.clear();
        else if (!await this.applies(session, step, decided, signal)) {
          completed.push('left out “' + stepText(step) + '”, because ' + quote(step.if && !decided.get(compact(step.if)) ? step.if : step.unless) + ' is ' + (step.if && !decided.get(compact(step.if)) ? 'not ' : '') + 'in view');
          session.done?.push({ step: whole, kind: null });
          plan.shift();
          continue;
        }
        // A step that the user showed once asks before it sends, pays, or deletes, whatever the setting says. send asks itself, unless nothing else does.
        if (whole.ask && !whole.allowed && (step.do !== 'send' || this.controller.settings?.approvals === 'never')) {
          if (!await this.controller.askReview(session, (step.do === 'send' ? 'Send ' + quote(step.text) + (step.person ? ' to ' + step.person : '') : stepText(step)) + '? This may ' + whole.ask + '.', signal, { must: true })) throw Object.assign(new Error('The user declined this step. Do not retry it.'), { declined: true });
          whole.allowed = true;
          session.approval = { reason: whole.ask, until: Date.now() + 20_000 };
          await this.pause(session, signal, 200);
        }
        if (this.controller.settings?.approvals === 'always' && !ASKS_ITSELF.has(step.do) && !whole.allowed) {
          if (!await this.controller.askReview(session, stepText(step) + '?', signal)) throw Object.assign(new Error('The user declined this step. Do not retry it.'), { declined: true });
          whole.allowed = true;
          await this.pause(session, signal, 200);
        }
        session.granted = !!whole.allowed;
        // One yes is enough for a key that is pressed several times.
        session.once = step.do === 'press';
        this.hit = null;
        this.doubt = '';
        // When it is known what takes its place, nobody waits long for what was not there before either.
        this.brisk = !plan[0].for && !!this.setbacks?.instead(appOf(whole, this.within), whole);
        const noteBack = await this.controller.takeBack?.before(session, step, this).catch(() => null);
        const done = await this.step(session, step, signal);
        // What was waited for has come, so a click before it did work.
        if (step.do === 'wait' && done.endsWith('” appeared')) this.doubts = this.doubts.filter(({ why }) => !why.endsWith('nothing in the window changed'));
        if (step.do === 'click') await this.controller.sawKeys?.(session, step.target).catch(() => {});
        if (this.doubt) this.doubts.push({ at: completed.length, why: this.doubt });
        session.done?.push({ step: whole, kind: this.hit });
        if (!this.doubt) this.setbacks?.passed(appOf(whole, this.within), whole);
        completed.push(step.text === whole.text ? done : 'typed ' + typedText(whole.text));
        // The steps in history never include what was typed into an app. The request itself is kept.
        if (whole.do === 'pc' && ['clipboard', 'copies'].includes(whole.target)) session.log?.push('read the clipboard');
        else if (whole.do === 'pc' && whole.target === 'heard') { session.heard = true; session.log?.push('told what was said on this PC'); }
        else session.log?.push(whole.do === 'type' ? 'typed ' + whole.text.length + ' characters' : completed.at(-1));
        plan.shift();
        // The step is done. A problem here must not repeat it.
        await note();
        await noteBack?.(done).catch(() => {});
      } catch (error) {
        signal?.throwIfAborted();
        session.abort.signal.throwIfAborted();
        const rest = await this.remaining(step, error, began);
        if (rest && ++pauses <= 20) {
          try { await this.resume(session, this.work, signal, ['open_app', 'open_site', 'window'].includes(rest.do)); }
          catch (problem) {
            signal?.throwIfAborted();
            session.abort.signal.throwIfAborted();
            session.detourAt = session.done?.length;
            return { performed: completed.length > 0, completed, stopped: problem.message };
          }
          if (rest.do === 'type' && !rest.text) {
            completed.push('typed ' + typedText(whole.text));
            plan.shift();
          } else plan[0] = { step: rest, whole };
          continue;
        }
        // Only a step that has done nothing yet can be left out.
        if (step.optional && !this.presses && !error.declined && !error.question) {
          completed.push('could not do “' + stepText(step) + '” and went on: ' + error.message.slice(0, 160));
          plan.shift();
          continue;
        }
        const open = !error.declined && !error.question && !this.presses, last = plan[0].for, app = appOf(whole, this.within);
        // What took its place before, more than once, takes it again. Nobody waits for the AI then.
        const other = open && !last && !feed?.problem ? this.setbacks?.instead(app, whole) : null;
        if (other) {
          plan[0] = { step: other, whole: other, for: { whole, error } };
          continue;
        }
        if (last) this.setbacks.failed(appOf(last.whole, this.within), last.whole);
        const advice = open && !last ? this.setbacks?.advice(app, brief(whole)) : last ? 'This only took the place of the step before it, which failed first: ' + last.error.message : '';
        if (open && !last) (session.slips ??= []).push({ app, step: whole, rest: plan.slice(1).map((entry) => entry.whole), why: error.message, at: session.done?.length ?? 0 });
        // Where it failed last. When nothing was done after that, the task itself has failed. What follows may contain a wrong turn, so it is
        // no recipe until the same steps worked without one.
        session.detourAt = session.done?.length;
        if (error.declined) session.refused = true;
        return { performed: completed.length > 0, completed, stopped: 'Step ' + (completed.length + 1) + (feed ? '' : ' of ' + steps.length) + ' (' + step.do + '): ' + error.message + (step.do === 'send' && this.sending && !/^(?:The app says|The message is still)/.test(error.message) ? ' The message may have gone out. Look before anything is sent again.' : '') + (advice && ' ' + advice), ...(error.declined ? { declined: true } : left(plan, completed.length)), ...(error.question && { question: error.question }) };
      }
    }
    if (feed?.problem) session.detourAt = session.done?.length;
    if (feed?.problem) return { performed: completed.length > 0, completed, stopped: 'Step ' + (completed.length + 1) + ': ' + feed.problem };
    this.doubt = this.doubts.map(({ why }) => why).join('. It also ');
    // The last step seems to have done nothing. What the AI does next may show what it should have been.
    const idle = this.doubts.at(-1)?.at === completed.length - 1 ? session.done?.at(-1)?.step : null, advice = idle ? this.setbacks?.advice(appOf(idle, this.within), brief(idle)) : '';
    if (idle) (session.slips ??= []).push({ app: appOf(idle, this.within), step: idle, why: this.doubts.at(-1).why, at: session.done.length, doubt: true });
    return { performed: true, completed, ...(this.doubt && { note: 'WormDive ' + this.doubt + '.' + (advice && ' ' + advice) }) };
  }

  // Compares many things in the window in front with one decision of the AI. look-over.cjs has the work, and this is its way to the PC.
  async lookOver(session, frame, { goOn, ...input }, signal) {
    const { controller, native } = this, { watcher } = controller, { foreground } = frame, ends = AbortSignal.any([session.abort.signal, ...(signal ? [signal] : [])]);
    if (goOn && !session.looking) throw new Error('Nothing is left from before. Give places, or an area.');
    const front = await native.request('peek', { window: foreground, text: false });
    if (front?.gone || front?.own) throw new Error('That window is not there any more. Look again.');
    if (watcher?.hidden?.(front)) throw new Error('This window is private or was left out by the user, so nothing in it was read.');
    const from = await native.request('cursor').catch(() => null), put = async (point, more = { type: 'move' }) => {
      const { bounds } = frame;
      if (!await controller.input(session, frame, { ...more, ...at({ ...point, width: 0, height: 0 }, bounds) }, signal, 0)) throw new Error('The user declined this step. Do not retry it.');
    };
    const world = {
      state: async () => {
        const now = await this.state();
        // Another page in the same window can be one that is left out.
        if (now.foreground === foreground && watcher?.leftOut?.(now)) throw new Error('The user left out what is in this window now, so it is not read.');
        return { foreground: now.own ? '' : now.foreground, bounds: now.bounds ?? frame.bounds };
      },
      controls: () => this.controls(true, false),
      words: async () => {
        const seen = await native.request('view', { window: foreground, read: 'all', keep: null, send: null, places: true });
        if (seen?.gone || seen?.own || seen?.minimized) throw new Error('That window is not in view any more.');
        return seen?.ocr === false || !Array.isArray(seen?.words) ? null : { inside: seen.inside, words: seen.words.filter((line) => within(line, frame.bounds)) };
      },
      tip: () => native.request('tip').catch(() => null),
      still: (wait) => native.request('calm', wait).catch(() => this.pause(session, signal, wait.limit)),
      idle: () => native.request('idle'),
      paused: () => session.paused,
      wait: (time) => this.pause(session, signal, time),
      move: (point) => put(point),
      scroll: (point) => put(point, { type: 'scroll', vertical: -2, horizontal: 0 }),
      home: async () => { if (from && within({ ...from, width: 0, height: 0 }, frame.bounds)) await put(from); },
      pictures: async (boxes) => (await native.request('icons', { window: foreground, boxes: boxes.map(({ x, y, width, height }) => [x, y, width, height]) }))?.items,
      things: async () => this.icons && !watcher?.hidden?.(front) ? this.icons.drawn({ ...front, foreground, bounds: frame.bounds }).catch(() => []) : [],
    };
    // What it says about worn and locked things also counts when the user agrees to a whole job.
    const look = session.looked = session.looking = goOn ? Object.assign(session.looking, { world }) : Object.assign(new LookOver({ most: 40, ...input }, world), { window: { foreground, bounds: frame.bounds } });
    for (let tries = 0; ; tries++) {
      const told = await look.run(ends), why = look.stopped?.why;
      controller.require(session, signal);
      const interrupted = why === 'user' || why === 'paused';
      if (why === 'paused') await controller.waitForFollowUp(session, signal);
      else if (why === 'user') {
        controller.status = 'Paused while you use the PC';
        controller.update();
        await controller.waitForUser(session, signal);
      }
      // The rest needs no new decision of the AI. After a few times, or with another window in front, it has to look by itself.
      if (interrupted && tries < 3 && (await this.state()).foreground === foreground) {
        controller.status = 'Looking over them';
        controller.update();
        continue;
      }
      session.log?.push('looked over ' + told.read + ' things');
      if (!told.left && !told.next) session.looking = null;
      return told;
    }
  }

  // A text description costs a small fraction of a screenshot.
  // brief: only the beginning of long lists.
  // told: the AI gets this and keeps it, so the next time it hears only what is different since then.
  async read({ query, includeText, offset = 0, find, links, brief, table, told }) {
    if (table) {
      const { title: window, app } = await this.state(), rows = await this.native.request('table', { from: offset });
      if (!rows) throw new Error('No table in this window says what is in its cells. includeText can still have it.');
      const { lines, next, columns, ...rest } = rows;
      return { window, app, ...rest, ...(columns.length && { columns: columns.join(' | ') }), table: lines.map((line) => line.join(' | ')).join('\n'), ...(next && { nextOffset: next }) };
    }
    const wantText = !!includeText || !!find || offset > 0;
    const seen = await this.controls(wantText, true, !!links);
    const window = { window: seen.title, app: seen.app };
    if (links) {
      const all = seen.controls.filter(({ link, name }) => link && name).filter((entry, index, list) => index === list.findIndex(({ link, name }) => link === entry.link && name === entry.name));
      const chosen = query ? rank(query, all).map(({ item }) => item) : all;
      return { ...window, links: chosen.slice(offset, offset + 100).map(({ name, link }) => name.slice(0, 120) + ' ' + link.slice(0, 500)), ...(chosen.length > offset + 100 && { nextOffset: offset + 100 }) };
    }
    const hidden = !this.icons || !!this.controller.watcher?.hidden?.(seen);
    if (!hidden && !find && !offset) await this.icons.name(seen, seen.rest ?? []).catch(() => {});
    let shown = [...visible(seen.controls), ...(seen.rest ?? [])].map((control) => query && !control.name ? { ...control, name: appMap.nameOf(control) } : control).filter((control) => control.kind !== 'image' && (control.name || control.value || !query && control.kind !== 'document'));
    if (query) shown = rank(query, shown).map(({ item }) => item);
    const listed = appMap.listed(shown, { at, bounds: seen.bounds, most: brief ? 70 : 120, whole: !!query, brief }), listControls = () => listed.lines, places = query ? [] : this.maps?.hidden(seen) ?? [];
    const picture = await this.picture(seen, wantText).catch(() => null), read = picture ? pictureWords.listed(picture.words) : [];
    // An app that says nothing about itself can still show icons that everybody knows.
    if (picture && !hidden && !find && !offset && !query) {
      const drawn = await this.icons.drawn(seen, seen.controls).catch(() => []);
      listed.lines.push(...appMap.listed(drawn, { at, bounds: seen.bounds, most: 40 }).lines);
    }
    const knownWay = read.length && !find && !offset ? this.screens?.hint(this.controller.session, seen.foreground) : '';
    if (read.length) {
      const note = 'This app gives no text, so these words were read from its picture and can have wrong letters. run_plan can click them and wait for them by name.';
      if (find) {
        const lines = read.map(({ name }) => name), found = findText(lines.join('\n'), find);
        const close = found.matches ? [] : lines.filter((line) => sees(line, pictureWords.plain(find)));
        return { ...window, ...found, ...(close.length && { matches: close.length, found: close.slice(0, 20) }), note };
      }
      const chosen = query ? rank(query, read).map(({ item }) => item) : read, own = listControls(), text = read.map(({ name }) => name).join('\n');
      // A scanned page has too many words to give the place of each one.
      if (includeText && read.length > 60 || offset) return { ...window, ...(!offset && { controls: own.slice(0, 120) }), ...textPart(text, offset), note };
      return { ...window, controls: [...own.slice(0, 60), ...chosen.slice(0, 120).map((item) => { const { x, y } = at(item, seen.bounds); return 'words ' + quote(item.name.slice(0, 80)) + ' ' + x + ',' + y; })], ...(chosen.length > 120 && { more: chosen.length - 120 }), ...(knownWay && { knownWay }), note };
    }
    const last = this.told, whole = told ? { ...seen, controls: shown, rest: [] } : null;
    if (told) this.told = { session: this.controller.session, seen: whole, text: seen.text };
    const news = told && last?.session === this.controller.session && last.seen.foreground === seen.foreground ? scene.told(last.seen, whole, { at }) : null;
    if (news) return { ...window, sinceLastList: news, ...(includeText && seen.text !== last.text && textPart(seen.text, 0)) };
    if (find) return { ...window, ...findText(seen.text, find) };
    if (offset) return { ...window, ...textPart(seen.text, offset) };
    return {
      ...window,
      controls: listed.lines,
      ...(places.length && { notInView: places }),
      ...(listed.more && { more: listed.more }),
      ...(includeText && textPart(seen.text, 0)),
    };
  }
}

DesktopPlan.prototype.at = at;

// For a wait: how long another screen has to stay, and words of one that is still on its way
const OTHER_STAYS = 3000, LOADS = /\b(?:load|loading|connect|connecting|waiting|wait|searching|matchmaking|finding|joining|starting|preparing|downloading|installing|updating|laden|lädt|verbinden|suche|cargando|conectando|buscando|chargement)\b|…$|\.\.\.$/i;
const alike = (a, b) => a.filter((name) => b.includes(name)).length >= Math.max(a.length, b.length) * 0.7;

module.exports = { windowlessQuestion, at, DesktopPlan, textPart, findText, placeDisplays, chooseDisplay, sameBounds, needsSpace };
