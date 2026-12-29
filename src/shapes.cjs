const { words, compact } = require('./match.cjs');
const { hexOf } = require('./drawing.cjs');

// Plain shapes that need no AI to draw. The drawing app's own shape tools come first, whatever they are called and whichever app
// it is. A shape it has no tool for is calculated here, on a square of 100 by 100. Everything else is a picture for the AI.
const around = (count, radius, inner = radius) => 'M' + Array.from({ length: inner === radius ? count : count * 2 }, (_, index, all = inner === radius ? count : count * 2) => {
  // An even number of sides stands on a side, as people draw it.
  const angle = (-90 + (inner === radius && count % 2 === 0 ? 180 / count : 0) + index * 360 / all) * Math.PI / 180, far = inner !== radius && index % 2 ? inner : radius;
  return (50 + far * Math.cos(angle)).toFixed(1) + ' ' + (50 + far * Math.sin(angle)).toFixed(1);
}).join('L') + 'Z';
const disc = (x, y, r) => `M${x + r} ${y}A${r} ${r} 0 1 1 ${x - r} ${y}A${r} ${r} 0 1 1 ${x + r} ${y}Z`;
const SIDES = { triangle: 3, pentagon: 5, hexagon: 6, heptagon: 7, octagon: 8, nonagon: 9, decagon: 10, hendecagon: 11, dodecagon: 12 };
const PATHS = {
  circle: disc(50, 50, 48), oval: 'M98 50A48 30 0 1 1 2 50A48 30 0 1 1 98 50Z', square: 'M4 4H96V96H4Z', rectangle: 'M2 20H98V80H2Z', diamond: 'M50 2L90 50L50 98L10 50Z',
  heart: 'M50 94C5 60 2 36 8 23C16 7 40 7 50 28C60 7 84 7 92 23C98 36 95 60 50 94Z', trapezoid: 'M24 20H76L98 80H2Z', parallelogram: 'M26 20H98L74 80H2Z', semicircle: 'M2 74A48 48 0 0 1 98 74Z',
  moon: 'M62 6A46 46 0 1 0 94 72A38 38 0 0 1 62 6Z', cross: 'M36 6H64V36H94V64H64V94H36V64H6V36H36Z', arrow: 'M2 36H58V14L98 50L58 86V64H2Z', lightning: 'M58 2L16 56H44L34 98L84 38H54L74 2Z',
};
const MORE = { smiley: [disc(34, 38, 6), disc(66, 38, 6), 'M24 58C30 84 70 84 76 58C68 72 32 72 24 58Z'] };
PATHS.smiley = PATHS.circle;
// Other words for the same thing. The right side is also how apps call their tools.
const SAME = { ellipse: 'oval', crescent: 'moon', 'crescent moon': 'moon', 'smiley face': 'smiley', 'smile face': 'smiley', 'happy face': 'smiley', 'love heart': 'heart', rhombus: 'diamond', plus: 'cross', 'plus sign': 'cross', box: 'square',
  'half circle': 'semicircle', 'lightning bolt': 'lightning', bolt: 'lightning', 'speech bubble': 'callout', 'thought bubble': 'cloud callout', 'arrow pointing left': 'left arrow', 'arrow pointing up': 'up arrow', 'arrow pointing down': 'down arrow' };
const TOOL = { circle: ['oval', 'ellipse', 'circle'], square: ['rectangle', 'square'], oval: ['oval', 'ellipse'], rectangle: ['rectangle'] };
const COLORS = { heart: 'red', star: 'gold', moon: 'gold', smiley: 'gold', lightning: 'gold', triangle: 'green' };
const COUNT = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const number = (word) => /^\d{1,2}$/.test(word) ? Number(word) : COUNT.indexOf(word);
// What the drawing apps on this PC have turned out to offer: the names of their shape tools by app.
const known = new Map();
const plainName = (name) => name.toLowerCase().replace(/[\u200e\u200f]/g, '').replace(/\s+(?:tool|shape)$/, '').trim();
const single = (name) => name.replace(/(?<=ch|sh|x|ss)es$|(?<=[a-z])s$/, (end, at) => name.endsWith('ss') || name.endsWith('cross') ? end : '');

// The corners of "five-point star" and "7 pointed star", or the sides of "a 9-sided polygon".
function counted(name) {
  const [, count, what] = /^(\w+)[ -](point(?:ed)?|sided?) (?:star|polygon|shape)$/.exec(name) ?? [];
  const many = what && number(count);
  return many >= 3 && many <= 30 ? { many, star: what.startsWith('point') } : null;
}

function pathOf(name) {
  const more = counted(name);
  if (more) return more.star ? around(more.many, 48, more.many < 5 ? 17 : more.many === 5 ? 19 : 28) : around(more.many, 48);
  if (name === 'star') return around(5, 48, 19);
  return SIDES[name] ? around(SIDES[name], 48) : PATHS[name] ?? null;
}

// The tool that fits a word best. "Star" is the one with five points, and "arrow" the one that points right.
function toolFor(name, tools) {
  for (const wanted of TOOL[name] ?? [name]) {
    const exact = tools.find((tool) => compact(plainName(tool)) === compact(wanted));
    if (exact) return exact;
  }
  const more = counted(name);
  if (more?.star) return tools.find((tool) => /star/i.test(tool) && words(tool).some((word) => number(word) === more.many)) ?? null;
  if (TOOL[name] || more) return null;
  const parts = words(name), usual = (tool) => /^(?:five|5|right)\b/i.test(tool) ? 0 : 1;
  return tools.filter((tool) => parts.every((part) => words(plainName(tool)).includes(part))).sort((a, b) => usual(a) - usual(b) || a.length - b.length)[0] ?? null;
}

const SIZES = [[/^(?:small|little|tiny|mini)$/, 0.4], [/^(?:big|large|huge|giant)$/, 1]], STYLE = [[/^(?:empty|hollow|outlined|unfilled)$/, false], [/^(?:filled|solid|simple|plain|basic|normal|regular)$/, true]];
// These make it more than plain shapes next to each other.
const MORE_THAN = /\b(?:with|of|on|in|at|to|from|around|over|under|inside|that|which|who|like|my|your|his|her|their|the|this|better|another|next|near|by|for|and)\b/;

const degrees = (amount, way) => (amount ? Number(amount) : 90) * (/^(?:left|counter|anti)/i.test(way ?? '') ? -1 : 1);
// How far a shape is turned, in degrees to the right, and the words without that.
function turned(text) {
  let turn = 0;
  const rest = text.replace(/\bupside[ -]?down\b/, () => { turn = 180; return ''; }).replace(/\bsideways\b/, () => { turn = 90; return ''; })
    .replace(/\b(?:(?:rotated|turned|tilted) )?(?:by )?(\d{1,3}) ?(?:degrees?|°)(?: (?:to the )?(left|right|clockwise|counter-?clockwise|anti-?clockwise))?(?: (?:rotated|turned|tilted))?/, (_, amount, way) => { turn = degrees(amount, way); return ''; })
    .replace(/\b(?:tilted|slanted|crooked)(?: to the (left|right))?\b/, (_, way) => { turn = degrees(20, way); return ''; }).replace(/\b(?:rotated|turned)\b/, () => { turn ||= 45; return ''; });
  return { turn, rest: turn ? rest.replace(/\s+/g, ' ').replace(/ ,|,$/g, '').trim() : text };
}

// "two small blue stars" as { name, count, size, color, fill, turn }.
function item(text) {
  const { turn, rest: said } = turned(text.toLowerCase().replace(/['’]/g, '').replace(/\bthat(?:s| is) (?=upside|sideways|rotated|turned|tilted)/, '').trim());
  let rest = said.replace(/^an (?=[^aeiou])/, 'a '), count = 1, size = 0.7, fill = true, color = null;
  rest = rest.replace(/^(?:the )?outline of (?=an? )/, () => { fill = false; return ''; });
  const tail = /^(.+) in ([a-z ]+)$/.exec(rest);
  if (tail && hexOf(tail[2])) { rest = tail[1]; color = tail[2]; }
  const first = /^(an?|one|\w+) /.exec(rest);
  const many = first && (/^(?:an?|one)$/.test(first[1]) ? 1 : number(first[1]));
  if (!(many >= 1 && many <= 12)) return null;
  count = many;
  let left = rest.slice(first[0].length).split(/[\s,]+/);
  // Size, style, and color can come in any order.
  for (let changed = true; changed && left.length > 1;) {
    changed = false;
    const big = SIZES.find(([pattern]) => pattern.test(left[0])), style = STYLE.find(([pattern]) => pattern.test(left[0]));
    if (big) size = big[1];
    if (style) fill = style[1];
    if (big || style) { left = left.slice(1); changed = true; continue; }
    for (const length of [2, 1]) if (!color && left.length > length && hexOf(left.slice(0, length).join(' '))) { color = left.slice(0, length).join(' '); left = left.slice(length); changed = true; break; }
  }
  let name = left.join(' ').replace(/ shape$/, '');
  if (count > 1) name = single(name);
  name = SAME[name] ?? name;
  if (!name || left.length > 4 || MORE_THAN.test(name)) return null;
  const drawable = pathOf(name) || name.endsWith('callout') || /^(?:right|left|up|down) arrow$/.test(name) || [...known.values()].some((tools) => toolFor(name, tools));
  return drawable ? { name, count, size, fill, color: color ?? COLORS[name.split(' ').at(-1)] ?? 'blue', ...(turn && { turn }) } : null;
}

const ASK = /^(?:draw|paint|sketch|doodle|make)(?: (?:me|us))? (.+?)(?: (?:in|on|with|using) (?:ms |microsoft )?((?!(?:that|this|it|an?|the|my|your|some|lots?|one|two|three|\d+)\b)(?:(?! in )[\w.+ ]){2,30}))?$/i;

// The plain shapes a request asks for and the app it names, or undefined when it is anything more.
function shapeOf(text) {
  const said = text.trim().replace(/[.!]+$/, ''), match = ASK.exec(said);
  if (!match) return undefined;
  let [, what, app] = match;
  // "In red" is a color and "in Paint" an app.
  if (app && hexOf(app.toLowerCase())) { what += ' in ' + app; app = undefined; }
  const items = what.split(/\s*,\s*(?:and )?|\s+and\s+(?=(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b)/i).map(item);
  if (items.some((entry) => !entry) || /^make\b/i.test(said) && !app) return undefined;
  if (items.reduce((sum, { count }) => sum + count, 0) > 12) return undefined;
  return { items, ...(app && { app }) };
}

const STYLED = [[/^bold(?:ed)?$/, 'bold'], [/^italics?$/, 'italic'], [/^underlined?$/, 'underline'], [/^(?:strike ?through|crossed out)$/, 'strike']];
// "in big bold red letters, size 40" as { size, bold, color, points }. Null when some of it means something else.
function look(text) {
  const found = {};
  let rest = ' ' + text.replace(/[,.!]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  const take = (pattern, use) => { rest = rest.replace(pattern, (...parts) => { const kept = use(...parts); return kept === false ? parts[0] : ' '; }); };
  const two = (_, from, to) => { if (!hexOf(from.toLowerCase()) || !hexOf(to.toLowerCase())) return false; found.color = from.toLowerCase(); found.toColor = to.toLowerCase(); };
  take(/ (?:with |in |as )?(?:an? )?(?:color |colour )?(?:gradient|fade|fading|faded) (?:from )?([a-z]+(?: [a-z]+)?) (?:to|into) ([a-z]+(?: [a-z]+)?)(?= )/i, two);
  take(/ (?:with |in |as )?an? ([a-z]+(?: [a-z]+)?) to ([a-z]+(?: [a-z]+)?) gradient(?= )/i, two);
  take(/ (?:at |in |with )?(?:a )?(?:font )?size (?:of )?(\d{1,3})(?: ?(?:points?|pt|px))?(?= )/i, (_, points) => { found.points = Number(points); });
  take(/ (?:at |in )?(\d{1,3})[ -]?(?:points?|pt)(?= )/i, (_, points) => { found.points = Number(points); });
  take(/ (?:in|with|using) (?:the )?font ([\p{L}\d][\p{L}\d ]{1,40}?)(?= (?:in|with|and|at|size) | $)/iu, (_, font) => { found.font = font; });
  take(/ (?:in|with|using) (?:the |an? )?([\p{L}\d][\p{L}\d ]{1,40}?) font(?= )/iu, (_, font) => { found.font = font; });
  let left = rest.trim().split(' ').filter(Boolean);
  const other = [];
  while (left.length) {
    const two = left.slice(0, 2).join(' ').toLowerCase(), one = left[0].toLowerCase(), size = SIZES.find(([pattern]) => pattern.test(one));
    const style = STYLED.find(([pattern]) => pattern.test(one)) ?? (left.length > 1 && STYLED.find(([pattern]) => pattern.test(two)));
    if (style) { found[style[1]] = true; left = left.slice(style[0].test(one) ? 1 : 2); }
    else if (size) { found.size = size[1]; left = left.slice(1); }
    else if (left.length > 1 && hexOf(two)) { found.color = two; left = left.slice(2); }
    else if (hexOf(one)) { found.color = one; left = left.slice(1); }
    else { if (!/^(?:in|with|and|as|letters?|text|writing|font|color|colour|colou?red)$/.test(one)) other.push(left[0]); left = left.slice(1); }
  }
  // "In Comic Sans" names a font. The app or Windows says whether there is one.
  if (other.length && !found.font && other.length < 5 && other.every((word) => /^[A-Z\d]/.test(word)) && rest.includes(' ' + other.join(' ') + ' ')) found.font = other.splice(0).join(' ');
  if (other.length || found.points === 0 || found.points > 500 || found.points < 4) return null;
  return found;
}

const drawsIn = (app) => { const { KINDS: { draw } } = require('./app-choice.cjs'); return draw.named.test(app) || draw.apps.some((name) => compact(name) === compact(app)); };
// Words for a picture: 'write "Happy Birthday" in big red letters in Paint'. Undefined when they are for a text field, null when they need the AI.
function textOf(text) {
  let said = text.trim().replace(/[.!]+$/, ''), app, here = false;
  const verb = /^(write|type|add|put|draw|paint|insert|letter)(?: (?:me|us))? (?:in )?/i.exec(said);
  if (!verb) return undefined;
  said = said.slice(verb[0].length);
  const where = / (?:in|on|onto|to|into|using|with) (?:(?:the|my|this) (?:picture|drawing|canvas|image|painting)|(?:ms |microsoft )?([\p{L}\d](?:(?! (?:in|on|to|with|using) )[\p{L}\d. ]){1,30}))$/iu;
  for (let match; (match = where.exec(said)) && (!match[1] || drawsIn(match[1]));) {
    if (match[1]) app = match[1]; else here = true;
    said = said.slice(0, match.index);
  }
  // "Add bold red text saying hi" has the look in front.
  const noun = /^(?:the |an? |some )?((?:[\w-]+ ){0,4}?)(?:words?|text|title|caption|phrase|heading)(?: (?:saying|that says|reading|called))? /i.exec(said);
  if (!app && !here && !(noun && /^(?:draw|paint|letter)$/i.test(verb[1]))) return undefined;
  const front = noun ? look(noun[1]) : {};
  if (!front) return null;
  if (noun) said = said.slice(noun[0].length);
  const quoted = /^["“']([^"”]+?)["”'](?=$|[ ,])(.*)$/.exec(said);
  let words = quoted?.[1], rest = quoted?.[2] ?? '';
  if (!quoted) {
    if (!noun && !/^(?:write|type)$/i.test(verb[1])) return undefined;
    // "Write a poem" means to think of one.
    if (!noun && /^(?:an?|the|some|my|your|something) /i.test(said)) return null;
    // Without quotation marks, the look begins at the first "in" or "with" after which everything is one.
    const cut = [...said.matchAll(/,? (?:in|with|using|at|size) /gi)].find(({ index }) => { const found = look(said.slice(index)); return found && Object.keys(found).length; });
    words = cut ? said.slice(0, cut.index) : said;
    rest = cut ? said.slice(cut.index) : '';
    if (words.split(/\s+/).length > 12) return null;
  }
  const style = look(rest);
  if (!style || !words.trim() || words.length > 120) return null;
  return { items: [{ name: 'text', text: words.trim(), count: 1, size: 0.7, fill: true, color: 'black', ...front, ...style }], ...(app && { app }), ...(here && { here }) };
}

// "Change the font to Impact", "make it size 40", "make it say goodbye". Null when it is about something else.
function textEdit(raw, items) {
  if (!items.some(({ text }) => text)) return null;
  const said = raw.trim().replace(/^(?:(?:now|okay|ok|and|then|can you|could you|please|actually|no)[\s,]+)+/i, '').replace(/[\s,]*(?:please)?[.!?]*$/i, '');
  const change = (what) => items.map((entry) => entry.text ? { ...entry, ...what } : entry), IT = '(?:it|this|that|them|the (?:text|words?|letters|writing|title|caption))';
  const is = (source) => new RegExp('^' + source + '$', 'iu').exec(said);
  let found;
  if (found = is('(?:make ' + IT + ' say|(?:change|edit|update) (?:it|the (?:text|words?|title|caption)) to(?: say)?) ["“]?(.{1,120}?)["”]?')) return hexOf(found[1].toLowerCase()) ? null : change({ text: found[1] });
  if (found = is('(?:change|set|switch|make) (?:the |its )?font(?: style)? (?:to |into )?(?!size|bigger|smaller|larger)([\\p{L}\\d][\\p{L}\\d ]{1,40})')) return change({ font: found[1] });
  if (found = is('(?:(?:change|set|make) (?:the |its )?(?:font |text )?size (?:to |of )?|(?:make|set) ' + IT + ' (?:to )?(?:font )?size )(\\d{1,3})(?: ?(?:points?|pt|px))?')) return found[1] >= 4 && found[1] <= 500 ? change({ points: Number(found[1]) }) : null;
  if (found = is('make (?:the |its )?font (bigger|larger|smaller)')) return textEdit('make it ' + found[1], items) ?? change(resized(items.find(({ text }) => text), found[1] === 'smaller' ? 1 / 1.35 : 1.35));
  if (found = is('(?:(?:make|put) ' + IT + ' (?:not|no longer) |(?:remove|take off|turn off|undo) (?:the )?|un)(bold|italics?|underlined?|strike ?through)(?: ' + IT + ')?')) return change({ [STYLED.find(([pattern]) => pattern.test(found[1].toLowerCase()))[1]]: false });
  if (found = is('(?:bold|italicize|underline|strike through|cross out) ' + IT)) return change({ [/^b/i.test(said) ? 'bold' : /^i/i.test(said) ? 'italic' : /^u/i.test(said) ? 'underline' : 'strike']: true });
  if (found = is('(?:make|put|set|give|write) ' + IT + ' (?:in )?(.+)')) {
    const style = look(found[1]);
    // One plain color for a text that had two.
    if (style && Object.keys(style).length && !style.size) return change({ ...(style.color && { toColor: undefined }), ...style });
  }
  return null;
}
const resized = (entry, by) => entry.points ? { points: Math.max(4, Math.min(500, Math.round(entry.points * by))) } : { size: Math.max(0.08, Math.min(1, entry.size * by)) };

const told = ({ items }) => items.map(({ name, text, color, toColor, count, turn }) => {
  if (text) return 'the text “' + text + '” in ' + color + (toColor ? ' to ' + toColor : '');
  const one = (Math.abs(turn) === 180 ? 'upside-down ' : turn ? 'tilted ' : '') + color + ' ' + (name === 'smiley' ? 'smiley face' : name);
  return count > 1 ? COUNT[count] + ' ' + one + (/(?:s|x|sh|ch)$/.test(one) ? 'es' : 's') : (/^[aeiou]/.test(one) ? 'an ' : 'a ') + one;
}).join(', ').replace(/, ([^,]*)$/, ' and $1');

// Turns and mirrors one of the paths above around its middle.
function pose(path, turn = 0, flip) {
  if (!turn && !flip) return path;
  const angle = turn * Math.PI / 180, [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  let at = [0, 0];
  const put = (x, y) => {
    at = [x, y];
    const right = (flip === 'horizontal' ? 100 - x : x) - 50, down = (flip === 'vertical' ? 100 - y : y) - 50;
    return (50 + right * cos - down * sin).toFixed(2) + ' ' + (50 + right * sin + down * cos).toFixed(2);
  };
  return path.replace(/([MLHVCAZ])([^MLHVCAZ]*)/g, (_, letter, rest) => {
    const values = (rest.match(/-?[\d.]+/g) ?? []).map(Number);
    if (letter === 'H') return 'L' + put(values[0], at[1]);
    if (letter === 'V') return 'L' + put(at[0], values[0]);
    if (letter === 'A') return 'A' + [values[0], values[1], values[2] + turn, values[3], flip ? 1 - values[4] : values[4], put(values[5], values[6])].join(' ');
    const pairs = [];
    for (let index = 0; index < values.length; index += 2) pairs.push(put(values[index], values[index + 1]));
    return letter + pairs.join(' ');
  });
}

// Moves and scales one of the paths above.
const place = (path, x, y, side) => path.replace(/([MLHVCAZ])([^MLHVCAZ]*)/g, (_, letter, rest) => {
  const values = (rest.match(/-?[\d.]+/g) ?? []).map(Number), k = side / 100, across = (value) => (x + value * k).toFixed(1), down = (value) => (y + value * k).toFixed(1);
  if (letter === 'H') return 'H' + across(values[0]);
  if (letter === 'V') return 'V' + down(values[0]);
  if (letter === 'A') return 'A' + [values[0] * k, values[1] * k, values[2], values[3], values[4], across(values[5]), down(values[6])].join(' ');
  return letter + values.map((value, index) => index % 2 ? down(value) : across(value)).join(' ');
});

// How wide and high a tool is drawn inside its square.
const FLAT = /oval|ellipse|rectang|callout|^(?:right |left )?arrow/i, TALL = /^(?:up|down) arrow/i;

// Everything next to each other in a place of this size. tools: what the app offers. Null when it needs the AI.
function layout({ items }, width, height, tools) {
  const all = items.flatMap((entry) => Array(entry.count).fill(entry));
  const columns = Math.min(all.length, Math.max(1, Math.round(Math.sqrt(all.length * width / height)))), rows = Math.ceil(all.length / columns);
  const cell = Math.min(width / columns, height / rows), shapes = [];
  for (const [index, { name, text, size, fill, color, turn = 0, flip, right = 0, down = 0, ...type }] of all.entries()) {
    if (text) {
      if (turn % 360 || flip) return null;
      const row = Math.floor(index / columns), here = Math.min(columns, all.length - row * columns), wide = width / here * size, high = height / rows * size * 0.6;
      const x = Math.max(0, Math.min(width - wide, width * (index % columns + 0.5) / here - wide / 2 + right * cell)), y = Math.max(0, Math.min(height - high, height * (row + 0.5) / rows - high / 2 + down * cell));
      const { font, bold, italic, underline, strike, points, toColor } = type;
      shapes.push({ text, box: { x, y, toX: x + wide, toY: y + high }, font, bold, italic, underline, strike, points, color: '#' + hexOf(color), ...(toColor && { toColor: '#' + hexOf(toColor) }), fill: true });
      continue;
    }
    const side = cell * size * (all.length > 1 ? 0.9 : 1), row = Math.floor(index / columns), here = Math.min(columns, all.length - row * columns);
    const x = Math.max(0, Math.min(width - side, width * (index % columns + 0.5) / here - side / 2 + right * cell)), y = Math.max(0, Math.min(height - side, height * (row + 0.5) / rows - side / 2 + down * cell));
    const paint = { color: '#' + hexOf(color), fill }, own = MORE[name] ? null : toolFor(name, tools), path = pathOf(name);
    // A shape tool draws only upright. The app can turn the result by a quarter, and any other angle needs the outline.
    const posed = !!(turn % 360 || flip), tool = posed && path ? null : own;
    if (posed && !path && turn % 90) return null;
    if (tool) {
      const wide = TALL.test(tool) ? 0.62 : 1, high = FLAT.test(tool) && !['circle', 'square'].includes(name) ? 0.62 : 1;
      shapes.push({ tool, box: { x: x + side * (1 - wide) / 2, y: y + side * (1 - high) / 2, toX: x + side * (1 + wide) / 2, toY: y + side * (1 + high) / 2 }, ...paint, ...(posed && { after: { turn: turn % 360, flip } }) });
    } else if (path) shapes.push({ path: place(pose(path, turn, flip), x, y, side), ...paint }, ...(MORE[name] ?? []).map((part) => ({ path: place(pose(part, turn, flip), x, y, side), color: '#000000', fill: true })));
    else return null;
  }
  return shapes;
}

const LESS = /^(?:a (?:little|bit|tiny bit|little bit|touch)|slightly|some)$/, MUCH = /^(?:much|a lot|way|far|lots)$/;
// "Make it bigger", "rotate the star to the left", or "make it green", right after shapes were drawn. Null when it says anything else.
function shapeEdit(text, items) {
  const written = textEdit(text, items);
  if (written) return written;
  const said = text.toLowerCase().trim().replace(/['’]/g, '').replace(/^(?:(?:now|okay|ok|and|then|can you|could you|please|actually|no)[\s,]+)+/, '').replace(/[\s,]*(?:please)?[.!?]*$/, '');
  const names = [...new Set(items.flatMap(({ name }) => [name, name + 's', ...(name === 'text' ? ['words', 'letters', 'writing', 'font', 'title', 'caption'] : []), ...Object.keys(SAME).filter((other) => SAME[other] === name)]))].map((name) => name.replace(/[^\w -]/g, ''));
  const WHAT = '(?<what>it|this|that|them|these|those|(?:the|that|my) (?:shapes?|drawing|' + names.join('|') + '))';
  const is = (source) => new RegExp('^' + source + '$').exec(said)?.groups;
  const chosen = ({ what }) => items.map(({ name }) => ({ name, on: !/^(?:the|that|my) (?!shapes?$|drawing$)/.test(what) || name === 'text' && /(?:text|words|letters|writing|font|title|caption)$/.test(what) || single(what.replace(/^\w+ /, '')) === name || SAME[what.replace(/^\w+ /, '')] === name }));
  const HOW = '(?:(?<how>a little bit|a tiny bit|a little|a bit|a touch|slightly|some|much|a lot|way|far|lots) )?', LATE = '(?: (?<late>a little bit|a little|a bit|slightly|some|a lot))?';
  const amount = ({ how, late }, little, usual, much) => LESS.test(how ?? late ?? '') ? little : MUCH.test(how ?? late ?? '') ? much : usual;
  let found, change;
  if ((found = is('(?:make|draw) ' + WHAT + ' ' + HOW + '(?<way>bigger|larger|smaller|tinier)' + LATE)) || (found = is('(?<way>enlarge|shrink) ' + WHAT + LATE))) {
    const by = amount(found, 1.15, 1.35, 1.8);
    change = { size: /^(?:b|l|e)/.test(found.way) ? by : 1 / by };
  } else if (found = is('(?:make|draw) ' + WHAT + ' (?<way>twice|three times|half)(?: as| the)? (?:big|large|size)')) change = { size: { twice: 2, 'three times': 3, half: 0.5 }[found.way] };
  else if (found = is('(?:turn|flip) ' + WHAT + ' (?:upside[ -]?down)')) change = { turn: 180 };
  else if (found = is('(?:turn|lay|put) ' + WHAT + ' (?:sideways|on its side)')) change = { turn: 90 };
  else if (found = is('(?:rotate|turn|spin|tilt) ' + WHAT + LATE + '(?: by)?(?: (?<amount>\\d{1,3}) ?(?:degrees?|°))?(?: (?:to the )?(?<way>left|right|clockwise|counter-?clockwise|anti-?clockwise))?')) {
    // "Turn it" alone could mean many things.
    if (/^turn/.test(said) && !found.amount && !found.way) return null;
    change = { turn: degrees(found.amount ?? (/^tilt/.test(said) || found.late ? 20 : 90), found.way) };
  } else if (found = is('(?:flip|mirror) ' + WHAT + '(?: (?<way>horizontally|vertically|over|sideways))?')) change = { flip: /^v|^over/.test(found.way ?? '') ? 'vertical' : 'horizontal' };
  else if (found = is('move ' + WHAT + LATE + ' (?:to the |over to the )?(?<way>left|right|up|down)(?<more> a (?:little|bit|lot)| more| some)?')) {
    const by = /little|bit/.test((found.late ?? '') + found.more) ? 0.15 : /lot/.test((found.late ?? '') + found.more) ? 0.7 : 0.35;
    change = { [/left|right/.test(found.way) ? 'right' : 'down']: /left|up/.test(found.way) ? -by : by };
  } else if ((found = is('(?:make|paint|color|colour|turn) ' + WHAT + ' (?<color>[a-z ]+)')) && hexOf(found.color)) change = { color: found.color };
  else if ((found = is('change (?:the color|the colour|its color|(?:the )?color of ' + WHAT + ') to (?<color>[a-z ]+)')) && hexOf(found.color)) { change = { color: found.color }; found.what ??= 'it'; }
  else if (found = is('(?:make ' + WHAT + ' (?:an outline|hollow|empty)|(?:just|only) the outline)')) { change = { fill: false }; found.what ??= 'it'; }
  else if (found = is('(?:fill ' + WHAT + '(?: in)?|make ' + WHAT.replace('what', 'other') + ' (?:solid|filled))')) { change = { fill: true }; found.what ??= found.other; }
  else return null;
  const on = chosen(found);
  return items.map((entry, index) => !on[index].on ? entry : { ...entry,
    ...(change.size && resized(entry, change.size)), ...(change.turn && { turn: ((entry.turn ?? 0) + change.turn) % 360 }),
    ...(change.flip && { flip: entry.flip === change.flip ? undefined : change.flip }), ...(change.color && { color: change.color, ...(entry.toColor && { toColor: undefined }) }), ...(change.fill !== undefined && { fill: change.fill }),
    ...(change.right && { right: (entry.right ?? 0) + change.right }), ...(change.down && { down: (entry.down ?? 0) + change.down }) });
}

const PICTURE = '(?:the|this|my) (?:whole |entire )?(?:picture|image|photo|canvas|drawing|painting)';
// "Rotate this picture to the left" and "resize the image to 50%", which the app in front can do itself.
function pictureWork(text) {
  const said = text.toLowerCase().trim().replace(/[\s.!?]+$/, ''), is = (source) => { const match = new RegExp('^' + source.replaceAll('PICTURE', PICTURE) + '$').exec(said); return match && (match.groups ?? {}); };
  let found;
  if (is('(?:turn|flip|rotate) PICTURE upside[ -]?down')) return { turn: 180 };
  if (found = is('(?:rotate|turn) PICTURE(?: by)?(?: (?<amount>90|180|270) ?(?:degrees?|°))?(?: (?:to the )?(?<way>left|right|clockwise|counter-?clockwise|anti-?clockwise))?')) {
    const turn = degrees(found.amount, found.way);
    return { turn: Math.abs(turn) === 180 ? 180 : turn === 270 ? -90 : turn === -270 ? 90 : turn };
  }
  if (found = is('(?:flip|mirror) PICTURE(?: (?<way>horizontally|vertically|over))?')) return { flip: /^[vo]/.test(found.way ?? '') ? 'vertical' : 'horizontal' };
  if (found = is('(?:resize|scale|shrink|enlarge|make) PICTURE (?:down |up )?(?:to )?(?<percent>\\d{1,3}) ?(?:%|percent)')) return Number(found.percent) >= 1 && Number(found.percent) <= 500 ? { percent: Number(found.percent) } : null;
  if (is('(?:resize|scale|shrink|make) PICTURE (?:to )?half(?: (?:the|its|as)(?: size| big| large)?)?')) return { percent: 50 };
  if (is('(?:resize|scale|enlarge|make) PICTURE (?:to )?(?:double|twice)(?: (?:the|its|as)(?: size| big| large)?)?')) return { percent: 200 };
  if (found = is('(?:resize|scale|make) PICTURE (?:to )?(?<width>\\d{1,5}) ?(?:x|by|×) ?(?<height>\\d{1,5})(?: pixels)?')) return { width: Number(found.width), height: Number(found.height) };
  return null;
}

// The largest empty rectangle in rows of yes and no, in cells.
function largest(rows) {
  const heights = rows[0].map(() => 0);
  let best = { x: 0, y: 0, width: 0, height: 0 };
  rows.forEach((row, y) => {
    row.forEach((free, x) => { heights[x] = free ? heights[x] + 1 : 0; });
    for (let x = 0; x < row.length; x++) for (let end = x, height = Infinity; end < row.length && (height = Math.min(height, heights[end])); end++) {
      const width = end - x + 1;
      // The room for a square counts, not the area.
      if (Math.min(width, height) > Math.min(best.width, best.height) || Math.min(width, height) === Math.min(best.width, best.height) && width * height > best.width * best.height) best = { x, y: y - height + 1, width, height };
    }
  });
  return best;
}

module.exports = { shapeOf, textOf, shapeEdit, pictureWork, layout, largest, told, toolFor, known };
