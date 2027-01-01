const fs = require('node:fs/promises');
const { LATER } = require('./meaning.cjs');
const { SECRET } = require('./memory.cjs');
const { words, score, compact, withoutOpening } = require('./match.cjs');
const { likeness } = require('./word-sense.cjs');

// An app is a map, and its controls are the places on it. A request about the app in front is matched with these places on this PC, by
// what they are called, what they mean, whether they are on, and where they are. Only what stays unclear goes to the AI.
// Nothing here knows about particular apps. The words below are those that people use for buttons in any app.

// The same thing under several names: what it does, and what its icon looks like.
const THINGS = [
  'settings setting preferences preference options configuration config gear cog cogwheel',
  'microphone mic mike', 'camera cam webcam', 'sound audio speaker speakers volume headphones headphone headset',
  'notifications notification bell alerts', 'search find lookup magnifier', 'delete trash bin garbage remove erase wastebasket',
  'more dots ellipsis kebab overflow', 'menu hamburger', 'add new create plus insert', 'edit pencil', 'send airplane', 'home house',
  'like heart', 'save floppy diskette', 'attach attachment paperclip clip', 'emoji smiley emoticon emojis', 'favorite star favourite bookmark',
  'profile account avatar', 'eraser rubber', 'fill bucket', 'close cross dismiss', 'members people participants users member',
  'sidebar sidepanel navigation', 'screen display monitor', 'share sharing', 'record recording', 'refresh reload', 'enlarge bigger larger increase grow',
  'shrink smaller decrease reduce', 'color colour colors colours', 'picture image photo pictures images photos', 'call phone handset', 'download downloads',
  'upload uploads', 'eye visibility visible', 'expand unfold', 'collapse fold', 'pointer cursor', 'selection marquee', 'eyedropper pipette', 'palette swatches', 'pin thumbtack pushpin', 'shield protection', 'trophy cup', 'gamepad joystick', 'gift present', 'globe planet', 'print printer', 'help support', 'undo revert', 'fullscreen', 'calendar', 'chat chats', 'message messages', 'reply respond', 'next forward', 'back previous',
];
const THING = new Map(THINGS.flatMap((line) => { const list = line.split(' '); return list.map((word) => [word, list[0]]); }));
// Names of two words, and words that say what is on or off without naming it.
const PHRASES = [
  [/\bun-?mut(?:e|ed|ing)?\b/g, ' turn on microphone '], [/\bmut(?:e|ed|ing)\b/g, ' turn off microphone '],
  [/\bun-?deafen(?:ed)?\b/g, ' turn on sound '], [/\bdeafen(?:ed)?\b/g, ' turn off sound '],
  [/\bmagnifying glass\b/g, ' search '], [/\b(?:three|3) (?:little |small )?(?:dots|points)\b/g, ' more '], [/\b(?:three|3) (?:little |small )?(?:lines|bars|stripes)\b/g, ' menu '],
  [/\bpaper (?:air)?plane\b/g, ' send '], [/\b(?:trash|garbage|waste|recycle) (?:can|bin|basket)\b/g, ' delete '], [/\bfloppy disk\b/g, ' save '],
  [/\b(?:left arrow|arrow (?:to the |pointing )?left)\b/g, ' back '], [/\b(?:right arrow|arrow (?:to the |pointing )?right)\b/g, ' next '], [/\bhang(?:ing)? up\b/g, ' end call '],
  [/\bfull[ -]screen\b/g, ' fullscreen '], [/\bside[ -](?:bar|panel)\b/g, ' sidebar '], [/\b(?:navigation|nav) (?:pane|bar|panel)\b/g, ' sidebar '],
  [/\b(?:thumbs? up)\b/g, ' like '], [/\bpaint bucket\b/g, ' fill '],
];
// Which way something is set. 1 is on, -1 is off.
const SIGNS = [
  [/\b(?:turn|switch|put|flip|power) (?:back )?on\b|\b(?:turn|switch|put|flip)\b(?=.{1,40}\b(?:back )?on$)|\b(?:enable|activate|start|show|unhide|join|resume|begin)\b|\bback on$/g, 1],
  [/\b(?:turn|switch|flip|power) (?:back )?off\b|\b(?:turn|switch|put|flip|shut)\b(?=.{1,40}\boff$)|\b(?:disable|deactivate|stop|hide|kill|cut|leave|end|shut off)\b/g, -1],
];
// Words that ask for a click and say nothing about where.
const PRESSES = /^(?:(?:click|press|hit|tap|push|use|select|choose|pick|open|show|go|take|bring|switch|get|give|grab|jump|move|head|find)\b(?: (?:on|to|into|me|us|up|over|over to|me to|us to|back to))*(?= |$) ?)+/;
const CLICKS = /^(?:click|press|hit|tap|push|select|choose|pick)\b/;
const EMPTY = new Set(('the a an my me myself i am im for now please on off to of in at with and just your button buttons icon icons tab field box control key symbol sign thing one app window screen current').split(' '));
// These add nothing to a name: User settings are the settings.
const GENERIC = new Set('user general main application options page view show toggle size quick'.split(' '));
const VAGUE = new Set(['thing', 'one', 'button', 'icon', 'symbol', 'control', 'sign']);
// What these stand for is not in the words, so somebody has to think.
const POINTS = /\b(?:it|its|this|that|these|those|him|her|them|they|he|she|his|hers|their|both|all|every|everyone|everything|somebody|someone|same|other|another|again|last|latest|newest|first|second|third|instead)\b/;
const ASKS = /^(?:what|who|whose|whom|when|where|why|how|which|is|are|am|was|were|does|did|has|have|should|do (?:you|we|i|they)|tell|explain|describe|read|summari[sz]e|translate|write|type|say|draw|paint|play|remind|if|once|don.?t|do not|never|not)\b/;
const LEAD = /^(?:(?:um+|uh+|oh|hey|hi|okay|ok|so|well|yo|yeah|yes|alright|all right|please|just|now|then|and|also|quickly|quick)[\s,.!]+)+/;
const ASKED = /^(?:(?:can|could|would|will) you|(?:why don.?t|how about) (?:you|we)|i(?:.d)? (?:want|need|like) you to|go ahead and|let.?s|i (?:want|need|wanna) to|i wanna)\s+(?:(?:please|just|maybe|quickly)\s+)*/;
const TAIL = /(?:[\s,]+(?:please|thanks|thank you|for me|real quick|quickly|right now|now|then|bro|man|dude))+$/;
const PLACE = /\b(?:(?:at|in|on|to|from|down at|up at|down in|up in|over at|over on)\s+)?(?:the\s+)?(?:very\s+)?(?:(top|upper|bottom|lower)(?:[ -]?(?:hand[ -]?)?(left|right|middle|center|centre))?|(?<=\b(?:at|in|on|to|from) the (?:very )?)(left|right|middle|center|centre))(?:[ -]?hand)?(?:\s+(?:corner|side|edge|part|area))?(?:\s+(?:of|in) (?:the |this |my )?(?:screen|window|app|page))?\b/;
const NEAR = /\b(?:right )?(?:next to|beside|besides|by|close to|near)\s+(?:the\s+)?(.+)$/;
const LISTED = new Set(['item', 'link', 'document', 'image', 'text']);
const FIELDS = new Set(['field', 'dropdown']);
const KINDS = new Set(['tool', 'shape', 'color', 'mode', 'option', 'section', 'page', 'panel', 'view'].map((word) => THING.get(word) ?? word));
// Doing these to something else than what was meant would be bad, so nothing may be left over in the name.
const DEEDS = new Set(['delete', 'send', 'close', 'save', 'add', 'edit', 'more', 'share', 'call', 'record', 'upload', 'download', 'print', 'undo', 'reply', 'next', 'back', 'microphone', 'camera', 'sound']);

const plain = (text) => String(text ?? '').normalize('NFKC').replace(/[’‘]/g, "'").toLowerCase().replace(/\s+/g, ' ').trim();
const stem = (word) => word.length > 4 ? word.replace(/(?:ing|ed|es|s)$/, '').replace(/([^aeiouls])\1$/, '$1') : word;
const canon = (word) => THING.get(word) ?? THING.get(stem(word)) ?? stem(word);
// Shortcuts in a name, such as Save (Ctrl+S), and counts such as Inbox 3.
const bare = (name) => plain(name).replace(/\((?:(?:ctrl|alt|shift|win|cmd)\b[^)]*|[a-z]|f\d{1,2})\)|\b(?:ctrl|alt|shift)\+\S+/g, ' ').replace(/[,.]? \d+ (?:new|unread)\b.*$/, ' ').trim();
// btnMicMute and mic_mute_button are names too, when an app gives no better one. Long numbers are none.
const fromId = (id) => /\d{3,}|[{}:]/.test(id ?? '') ? '' : words(String(id ?? '').replace(/(\p{Ll})(?=\p{Lu})|(\p{L})(?=\d)/gu, '$& ').replace(/[_\-.]+/g, ' ')).filter((word) => word.length > 2 && !/^(?:btn|button|img|icon|ctl|control|cmd|pnl|panel|item|widget|part)$/.test(word)).slice(0, 5).join(' ');

// What a text is about and which way: “turn off my mic” and “Mute” are both the microphone, off.
function gist(text, own = false) {
  let left = ' ' + text + ' ', sign = 0;
  for (const [pattern, means] of PHRASES) left = left.replace(pattern, means);
  left = left.replace(/\s+/g, ' ').trim();
  for (const [pattern, way] of SIGNS) left = left.replace(pattern, () => { sign ||= way; return ' '; });
  const all = words(left), topics = [...new Set(all.filter((word) => !EMPTY.has(word) || own && VAGUE.has(word)).map(canon))];
  return { sign, topics, said: all };
}

const names = new Map();
function gistOf(name) {
  let one = names.get(name);
  if (!one) {
    if (names.size > 6000) names.clear();
    const text = bare(name);
    names.set(name, one = { ...gist(text), text, whole: compact(text) });
  }
  return one;
}

// The parts of a request, or null when it asks for something that no single control does.
function understand(raw) {
  // Somebody who has not finished the sentence may still say something else.
  if (/(?:\.\.|…|[,:-])\s*$/.test(String(raw ?? ''))) return null;
  let text = plain(withoutOpening(raw)).replace(LEAD, '').replace(/[.!?\s]+$/, '');
  for (let before = ''; before !== text;) { before = text; text = text.replace(ASKED, '').replace(LEAD, '').replace(TAIL, ''); }
  if (!text || /["“”\n;]|[.!?] /.test(text) || ASKS.test(text) || LATER.test(text) || words(text).length > 14 || /\b(?:and|then|or|but|unless|except|because|until)\b/.test(text)) return null;
  // “Make it bold” is about what is selected.
  text = text.replace(/^(?:make|turn|set) (?:(?:it|this|that|these|those|them) (?=\p{L}+$)|(?:the |my )?(?=.+ (?:bigger|smaller|larger|bold|italic|underlined)$))/u, '');
  const clicks = CLICKS.test(text), verb = PRESSES.exec(text)?.[0] ?? '';
  let near = '', where = null, rest = text;
  const beside = NEAR.exec(rest);
  if (beside) { near = beside[1]; rest = rest.slice(0, beside.index).trim(); }
  const place = PLACE.exec(rest);
  if (place) {
    const [found, upright, across, alone] = place, side = across ?? alone;
    where = { y: /top|upper/.test(upright) ? 'top' : upright ? 'bottom' : null, x: /left|right/.test(side) ? side : side ? 'middle' : null };
    rest = (rest.slice(0, place.index) + ' ' + rest.slice(place.index + found.length)).replace(/\s+/g, ' ').trim();
  }
  if (POINTS.test(rest)) return null;
  // “Show the sidebar” is on, “open the settings” is only a click.
  const { sign, topics } = gist(rest), pressed = rest.replace(PRESSES, '').trim();
  const about = gist(pressed);
  const kind = /\b(tab|checkbox|field|box|dropdown|slider|menu item)\b/.exec(rest)?.[1];
  const wanted = { text, words: pressed.replace(/^(?:the|my|a|an) /, ''), sign: /^(?:show|start|join|begin)\b/.test(rest) ? sign : about.sign, topics: about.topics, where, near, clicks, asks: !!verb, kind, vague: words(pressed).some((word) => VAGUE.has(word)) };
  if (!wanted.topics.length && !wanted.words && !wanted.sign) return null;
  if (!wanted.topics.length && !(where || near)) wanted.only = true;
  if (!topics.length && !where && !near && !wanted.words) return null;
  return wanted;
}

// The area of the window that its controls fill.
function extent(controls) {
  const shown = controls.filter(({ hidden, width, height }) => !hidden && width > 0 && height > 0);
  if (!shown.length) return null;
  const x = Math.min(...shown.map((one) => one.x)), y = Math.min(...shown.map((one) => one.y));
  return { x, y, width: Math.max(...shown.map((one) => one.x + one.width)) - x, height: Math.max(...shown.map((one) => one.y + one.height)) - y };
}
const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
function isAt(control, { x, y }, area) {
  const [cx, cy] = middle(control), across = (cx - area.x) / Math.max(1, area.width), down = (cy - area.y) / Math.max(1, area.height);
  return (!x || (x === 'left' ? across < 0.36 : x === 'right' ? across > 0.64 : across > 0.3 && across < 0.7)) && (!y || (y === 'top' ? down < 0.25 : down > 0.75));
}

// How well one name fits: 0 is the same, more is a longer name, and null is something else.
function fit(wanted, name, sense) {
  const have = gistOf(name);
  if (have.whole && have.whole === compact(wanted.words)) return 0;
  if (!wanted.topics.length || !have.topics.length) return null;
  const same = (topic, other) => topic === other || Math.min(topic.length, other.length) > 4 && (topic.startsWith(other) || other.startsWith(topic)) || !THING.has(topic) && !THING.has(other) && !!sense && topic.length > 3 && other.length > 3 && alike(sense, topic, other);
  const left = [...have.topics];
  for (const topic of wanted.topics) {
    const i = left.findIndex((other) => same(topic, other));
    if (i < 0) return null;
    left.splice(i, 1);
  }
  // “Edit with Paint” does more than what “paint” says.
  if (!wanted.clicks && left.some((topic) => DEEDS.has(topic))) return null;
  if (left.length > (wanted.topics.every((topic) => DEEDS.has(topic)) ? 0 : 2)) return null;
  return left.filter((topic) => !GENERIC.has(topic)).length + left.length / 10 + 0.1;
}
const near = new Map();
function alike(sense, a, b) {
  const key = a + ' ~ ' + b;
  if (!near.has(key)) {
    if (near.size > 20_000) near.clear();
    const one = sense.of(a), other = sense.of(b);
    near.set(key, !!one && !!other && likeness(one, other) >= 0.68);
  }
  return near.get(key);
}

const touches = (a, b) => Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width) <= 3 && Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height) <= 3;
// An app that gives no name can still give its button a telling id. Without one, it is what it was called before, or what its icon shows.
const telling = (id) => { const name = fromId(id); return name && gistOf(name).topics.some((topic) => THING.has(topic)) ? name : ''; };
const nameOf = (control) => control.name || control.called || telling(control.id) || control.looks || fromId(control.id);
const usable = (controls) => controls.filter((control) => !control.hidden && !LISTED.has(control.kind) && control.width > 0);

// { control, already } when one control is clearly meant, { several } when a few could be, or null.
function pick(wanted, controls, sense) {
  const area = extent(controls);
  if (!area) return null;
  // Entries of lists are content, so they only count by their whole name.
  let list = [...usable(controls), ...(wanted.asks && wanted.topics.length ? controls.filter(({ kind, hidden, width }) => kind === 'item' && !hidden && width > 0) : [])].filter((control) => !FIELDS.has(control.kind) || wanted.clicks || wanted.asks);
  if (wanted.where) list = list.filter((control) => isAt(control, wanted.where, area));
  if (wanted.near) {
    const [mark] = controls.filter(({ hidden }) => !hidden).map((control) => ({ control, score: score(wanted.near, nameOf(control)) })).filter(({ score }) => score >= 72).sort((a, b) => b.score - a.score);
    if (!mark) return null;
    const [mx, my] = middle(mark.control), far = (control) => { const [x, y] = middle(control); return Math.max(0, Math.abs(x - mx) - mark.control.width / 2 - control.width / 2) + Math.abs(y - my) * 2; };
    list = list.filter((control) => control !== mark.control).sort((a, b) => far(a) - far(b)).slice(0, wanted.topics.length ? 6 : 2);
    if (!wanted.topics.length) return list.length === 1 || list[1] && far(list[0]) * 2 < far(list[1]) ? { control: list[0] } : { several: list };
  }
  if (!wanted.topics.length && !wanted.only) return !list.length ? null : list.length === 1 ? { control: list[0] } : { several: list.slice(0, 6) };
  const found = list.map((control) => ({ control, name: nameOf(control) })).filter(({ name }) => name && name.length <= 80)
    .map((entry) => ({ ...entry, rest: fit(wanted, entry.name, sense) })).filter(({ rest, control }) => rest !== null && (control.kind !== 'item' || rest < 0.2)).sort((a, b) => a.rest - b.rest || !!a.control.off - !!b.control.off);
  if (!found.length) {
    // “The text tool” can just be called Text, and “the color red” Red.
    const [kind] = wanted.topics.filter((topic) => KINDS.has(topic)), topics = wanted.topics.filter((topic) => topic !== kind);
    return kind && topics.length ? pick({ ...wanted, topics, words: wanted.words.replace(/\b(?:tools?|shapes?|colou?rs?|modes?|options?|sections?|pages?|panels?|views?)\b/, '').trim() }, controls, sense) : null;
  }
  // What can be used beats what is grayed out, also under a slightly longer name.
  if (found[0].control.off) { const ready = found.filter(({ control, rest }) => !control.off && rest <= found[0].rest + 1.2); if (ready.length) found.splice(0, found.length, ...ready); }
  let best = found.filter(({ rest }) => rest === found[0].rest);
  // One that goes the wanted way beats one that goes the other way.
  const way = best.filter(({ name }) => gistOf(name).sign === wanted.sign);
  if (way.length) best = way;
  const solid = best.filter(({ control }) => !FIELDS.has(control.kind) && control.kind !== 'item');
  if (solid.length) best = solid;
  // The same control can be described twice, one inside the other.
  best = best.filter(({ control }, i) => !best.slice(0, i).some(({ control: other }) => Math.abs(middle(other)[0] - middle(control)[0]) < 6 && Math.abs(middle(other)[1] - middle(control)[1]) < 6));
  // A button and the small arrow that belongs to it have the same name. The button is meant.
  if (best.length === 2 && best[0].name === best[1].name && touches(best[0].control, best[1].control)) best = best[0].control.y + best[0].control.x <= best[1].control.y + best[1].control.x ? best.slice(0, 1) : best.slice(1);
  if (best.length > 1) return { several: best.slice(0, 6).map(({ control }) => control) };
  const [{ control, name, rest }] = best, own = gistOf(name).sign;
  if (control.off) return { control, off: true };
  // “The call” is no reason to end it.
  if (!wanted.clicks && !wanted.sign && own === -1 && typeof control.on !== 'boolean') return null;
  if (wanted.clicks || !wanted.sign || rest === 0 && typeof control.on !== 'boolean') return { control };
  if (typeof control.on === 'boolean') {
    const now = control.on ? own || 1 : -(own || 1);
    return { control, ...(now === wanted.sign && { already: true }) };
  }
  // Nobody can say which way it is set, or whether its name says what it does or how it is.
  return own === wanted.sign ? { control } : null;
}

// “… in Discord” and “open Discord and …”: { app, rest }, or null. known: whether a name is an app here.
function appIn(raw, known) {
  const text = withoutOpening(raw).replace(/[.!?\s]+$/, '').replace(/[\s,]+(?:please|thanks|thank you|for me)$/i, '');
  const first = /^(?:(?:um+|uh+|hey|okay|ok|so|please|can you|could you|would you)[\s,]+)*(?:open(?: up)?|launch|start|go to|switch to|bring up|pull up|in|on)\s+(?:the\s+)?(.{2,40}?)(?:\s+app)?(?:\s*,\s*(?:and\s+)?(?:then\s+)?|\s+(?:and|then|and then)\s+)(.+)$/i.exec(text);
  if (first && known(first[1])) return { app: first[1], rest: first[2] };
  const last = /^(.+?)\s+(?:on|in|inside|inside of|within|for|from|of|using)\s+(?:the\s+|my\s+)?((?:[\p{L}\p{N}.+#-]+\s?){1,4}?)(?:\s+(?:app|window))?$/iu.exec(text);
  return last && known(last[2]) ? { app: last[2], rest: last[1] } : null;
}

// “No, I meant on Discord” after “unmute me” is “unmute me on Discord”. Null when it corrects no place.
const CORRECTS = /^(?:(?:no|nah|nope|wait|sorry|oh|actually|not (?:that|there|here|windows|the pc))[\s,.]+)*(?:i (?:meant|mean|said|was talking about)[\s,]+)?(?:(?:um+|uh+|like|to do (?:it|that)|do (?:it|that)|the one)[\s,]+)*(?:on|in|inside|for)\s+(?:the\s+|my\s+)?(.{2,40}?)(?:\s+app)?[.!\s]*$/i;
function corrected(raw, before, known) {
  const app = CORRECTS.exec(String(raw).trim())?.[1];
  if (!app || !before || !known(app)) return null;
  const request = appIn(before, known)?.rest ?? before.trim().replace(/[.!?\s]+$/, '');
  return common(understand(request)) ? request + ' on ' + app : null;
}

// What the AI is told: every control once, those that do something first, and long lists only by their beginning.
function listed(controls, { at, bounds, most = 120, whole = false, brief = false }) {
  const shown = controls.filter((control) => control.kind !== 'image' && (nameOf(control) || control.maybe || control.value || !LISTED.has(control.kind)));
  const runs = new Map(), kept = [], short = [];
  for (const control of shown) {
    if (!whole && LISTED.has(control.kind)) {
      const count = (runs.get(control.kind) ?? 0) + 1;
      runs.set(control.kind, count);
      if (count > 12) { short.push(control); continue; }
    }
    kept.push(control);
  }
  const order = whole ? kept : [...kept.filter(({ kind }) => !LISTED.has(kind)), ...kept.filter(({ kind }) => LISTED.has(kind))];
  // The rest of the long lists comes after everything else, as long as there is room.
  const all = brief ? order : [...order, ...short], state = ({ kind, on, off }) => off ? ' grayed out' : typeof on !== 'boolean' ? '' : ['button', 'checkbox'].includes(kind) ? on ? ' on' : ' off' : on ? ' chosen' : '';
  const line = (control) => {
    const { x, y } = at(control, bounds), id = control.name || control.called ? '' : fromId(control.id);
    return control.kind + ' ' + (control.name || control.called ? '“' + (control.name || control.called).slice(0, 80) + '”' : 'without a name' + (id ? ' (' + id + ')' : '') + (control.looks || control.maybe ? ', ' + (control.looks ? 'looks like ' : 'maybe ') + (control.looks || control.maybe) : '')) + ' ' + x + ',' + y + (control.value ? ' = ' + control.value : '') + state(control);
  };
  return { lines: all.slice(0, most).map(line), more: order.length + short.length - Math.min(most, all.length) };
}

// What was seen in each app, and which click leads to it. Only names of controls, never what is in lists, fields, and web pages.
const APPS = 80, PLACES = 400, STEPS = 4;
const KEPT = new Set(['button', 'tab', 'menu item', 'checkbox', 'option', 'dropdown', 'slider']);
const worth = ({ kind, name, hidden }) => !hidden && KEPT.has(kind) && name && name.length <= 40 && !/\d{3,}|[@\\/]|\.\w{2,4}\b/.test(name) && !SECRET.test(name);
class AppMaps {
  constructor(file, { on = () => true } = {}) {
    Object.assign(this, { file, on, apps: new Map(), clicked: null, ready: null, timer: null });
  }

  load() {
    return this.ready ??= fs.readFile(this.file, 'utf8').then((text) => {
      for (const [app, places] of Object.entries(JSON.parse(text))) this.apps.set(app, new Map(Object.entries(places)));
    }).catch(() => {});
  }

  // web: a browser shows a different page each time, so nothing in it is a fixed place.
  see(seen, { web = false } = {}) {
    if (!this.on() || web || !seen?.app || seen.own) return;
    const app = seen.app.toLowerCase(), places = this.apps.get(app) ?? new Map(), now = seen.controls.filter(worth), day = new Date().toISOString().slice(0, 10);
    const from = this.clicked?.app === app && Date.now() - this.clicked.at < 4000 ? this.clicked : null;
    let changed = false;
    for (const { name, kind } of now) {
      const old = places.get(name);
      // What was there before the click is not reached by it.
      const by = from && from.name !== name && !from.before.has(name) ? from.name : undefined;
      if (old?.day === day && (!by || old.by)) continue;
      places.delete(name);
      places.set(name, { kind, day, ...((old?.by ?? by) && { by: old?.by ?? by }) });
      changed = true;
    }
    if (!changed) return;
    while (places.size > PLACES) places.delete(places.keys().next().value);
    this.apps.delete(app);
    this.apps.set(app, places);
    while (this.apps.size > APPS) this.apps.delete(this.apps.keys().next().value);
    this.save();
  }

  // A click that may bring up something new.
  click(seen, control) {
    this.clicked = seen?.app && control?.name && KEPT.has(control.kind) ? { app: seen.app.toLowerCase(), name: control.name, at: Date.now(), before: new Set(seen.controls.filter(worth).map(({ name }) => name)) } : null;
  }

  // The clicks that lead to a place, from what is in view now. Null when no way is known.
  way(app, name, inView) {
    const places = this.apps.get(app?.toLowerCase()), path = [];
    for (let at = places?.get(name)?.by; at && path.length < STEPS && !path.includes(at); at = places.get(at)?.by) {
      path.unshift(at);
      if (inView.has(at)) return path;
    }
    return null;
  }

  // A place that is not in view but was seen before, with the way to it.
  find(wanted, seen, sense) {
    const places = this.on() && this.apps.get(seen?.app?.toLowerCase());
    if (!places || wanted.where || wanted.near) return null;
    const inView = new Set(usable(seen.controls).map(nameOf));
    const found = pick(wanted, [...places].filter(([name]) => !inView.has(name)).map(([name, { kind }], i) => ({ name, kind, x: 0, y: i * 40, width: 20, height: 20 })), sense);
    const path = found?.control && this.way(seen.app, found.control.name, inView);
    return path ? { name: found.control.name, path } : null;
  }

  // For the AI: what is not in view, with the way to it.
  hidden(seen, most = 24) {
    const places = this.on() && this.apps.get(seen?.app?.toLowerCase());
    if (!places) return [];
    const inView = new Set(usable(seen.controls).map(({ name }) => name)), found = [];
    for (const [name] of [...places].reverse()) {
      const path = !inView.has(name) && this.way(seen.app, name, inView);
      if (path) found.push('“' + name + '” by ' + path.map((step) => '“' + step + '”').join(', then '));
      if (found.length >= most) break;
    }
    return found;
  }

  // What an app had the last times it was in front, newest first.
  names(app, most = 60) {
    const key = this.on() && [...this.apps.keys()].find((name) => score(app, name) >= 88 || score(name, app) >= 88);
    return key ? [...this.apps.get(key)].reverse().slice(0, most).map(([name, { kind, by }]) => kind + ' “' + name + '”' + (by ? ' by “' + by + '”' : '')) : [];
  }

  clear() { this.apps.clear(); this.clicked = null; return this.write(); }

  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.write().catch(() => {}); }, 5000);
    this.timer.unref?.();
  }

  async write() {
    await this.load();
    const text = JSON.stringify(Object.fromEntries([...this.apps].map(([app, places]) => [app, Object.fromEntries(places)])));
    await fs.writeFile(this.file + '.tmp', text, { mode: 0o600 });
    await fs.rename(this.file + '.tmp', this.file);
  }
}

// Words that name a common kind of control, so that it is worth opening an app and looking for it there.
const common = (wanted) => !!wanted?.topics.length && wanted.topics.every((topic) => THING.has(topic));

module.exports = { corrected, isAt, understand, pick, appIn, listed, common, AppMaps, gistOf, fromId, nameOf };
