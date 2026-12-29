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

// "two small blue stars" as { name, count, size, color, fill }.
function item(text) {
  let rest = text.toLowerCase().replace(/['’]/g, '').trim(), count = 1, size = 0.7, fill = true, color = null;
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
  return drawable ? { name, count, size, fill, color: color ?? COLORS[name.split(' ').at(-1)] ?? 'blue' } : null;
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

const told = ({ items }) => items.map(({ name, color, count }) => {
  const one = color + ' ' + (name === 'smiley' ? 'smiley face' : name);
  return count > 1 ? COUNT[count] + ' ' + one + (/(?:s|x|sh|ch)$/.test(one) ? 'es' : 's') : (/^[aeiou]/.test(one) ? 'an ' : 'a ') + one;
}).join(', ').replace(/, ([^,]*)$/, ' and $1');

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
  for (const [index, { name, size, fill, color }] of all.entries()) {
    const side = cell * size * (all.length > 1 ? 0.9 : 1), row = Math.floor(index / columns), here = Math.min(columns, all.length - row * columns);
    const x = width * (index % columns + 0.5) / here - side / 2, y = height * (row + 0.5) / rows - side / 2;
    const paint = { color: '#' + hexOf(color), fill }, tool = MORE[name] ? null : toolFor(name, tools), path = pathOf(name);
    if (tool) {
      const wide = TALL.test(tool) ? 0.62 : 1, high = FLAT.test(tool) && !['circle', 'square'].includes(name) ? 0.62 : 1;
      shapes.push({ tool, box: { x: x + side * (1 - wide) / 2, y: y + side * (1 - high) / 2, toX: x + side * (1 + wide) / 2, toY: y + side * (1 + high) / 2 }, ...paint });
    } else if (path) shapes.push({ path: place(path, x, y, side), ...paint }, ...(MORE[name] ?? []).map((part) => ({ path: place(part, x, y, side), color: '#000000', fill: true })));
    else return null;
  }
  return shapes;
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

module.exports = { shapeOf, layout, largest, told, toolFor, known };
