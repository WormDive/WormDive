// Turns a picture made of SVG paths into mouse strokes: true curves, places to pour paint, and close lines where an app has no fill tool.
const { compact, rank } = require('./match.cjs');

const NUMBERS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

function parsePath(path) {
  const commands = [];
  const scan = /([MLHVCSQTAZ])|([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)|([\s,]+)|(.)/gi;
  for (const [, letter, number, , other] of path.matchAll(scan)) {
    if (other) throw new Error('“' + other + '” does not belong in an SVG path.');
    if (letter) commands.push({ letter, values: [] });
    else if (number) {
      if (!commands.length) throw new Error('An SVG path starts with M.');
      const last = commands.at(-1), place = last.values.length % 7;
      // The two flags of an arc may be written together with the next number, as in "a5 5 0 0110 10".
      if (last.letter.toUpperCase() === 'A' && (place === 3 || place === 4) && /^[01]./.test(number)) {
        const flags = place === 3 && /^[01][01]/.test(number) ? 2 : 1;
        last.values.push(...[...number.slice(0, flags)].map(Number));
        if (number.length > flags) last.values.push(Number(number.slice(flags)));
      } else last.values.push(Number(number));
    }
  }
  if (commands[0]?.letter.toUpperCase() !== 'M') throw new Error('An SVG path starts with M.');
  return commands.flatMap(({ letter, values }) => {
    const count = NUMBERS[letter.toUpperCase()];
    if (count ? !values.length || values.length % count : values.length) throw new Error('“' + letter + '” in an SVG path needs ' + (count || 'no') + ' numbers at a time.');
    if (!count) return [{ letter, values }];
    return Array.from({ length: values.length / count }, (_, index) => ({
      // More points after a move are lines.
      letter: index && letter === 'M' ? 'L' : index && letter === 'm' ? 'l' : letter, values: values.slice(index * count, (index + 1) * count),
    }));
  });
}

// Each part of the path becomes a list of points no further than "slack" from the true curve.
function flatten(path, scale = 1, slack = 0.4) {
  const lines = [];
  let line, x = 0, y = 0, startX = 0, startY = 0, handle = null, before = '';
  const to = (nextX, nextY) => {
    if (!line) lines.push(line = [{ x, y }]);
    line.push({ x: nextX, y: nextY });
    [x, y] = [nextX, nextY];
  };
  const curve = (a, b, c, d, e, f) => {
    const bend = Math.max(Math.hypot(x - 2 * a + c, y - 2 * b + d), Math.hypot(a - 2 * c + e, b - 2 * d + f)) * scale;
    const parts = Math.max(1, Math.min(60, Math.ceil(Math.sqrt(0.75 * bend / slack))));
    const [fromX, fromY] = [x, y];
    for (let part = 1; part <= parts; part++) {
      const t = part / parts, u = 1 - t;
      to(u ** 3 * fromX + 3 * u * u * t * a + 3 * u * t * t * c + t ** 3 * e, u ** 3 * fromY + 3 * u * u * t * b + 3 * u * t * t * d + t ** 3 * f);
    }
  };
  const arc = (rx, ry, turn, large, sweep, endX, endY) => {
    [rx, ry] = [Math.abs(rx), Math.abs(ry)];
    if (!rx || !ry || (x === endX && y === endY)) return to(endX, endY);
    const angle = turn * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
    const px = cos * (x - endX) / 2 + sin * (y - endY) / 2, py = -sin * (x - endX) / 2 + cos * (y - endY) / 2;
    const grow = Math.sqrt(Math.max(1, (px / rx) ** 2 + (py / ry) ** 2));
    [rx, ry] = [rx * grow, ry * grow];
    const under = (rx * py) ** 2 + (ry * px) ** 2;
    const factor = (!!large === !!sweep ? -1 : 1) * Math.sqrt(Math.max(0, ((rx * ry) ** 2 - under) / under));
    const cx = factor * rx * py / ry, cy = -factor * ry * px / rx;
    const middleX = cos * cx - sin * cy + (x + endX) / 2, middleY = sin * cx + cos * cy + (y + endY) / 2;
    const first = Math.atan2((py - cy) / ry, (px - cx) / rx);
    let swing = Math.atan2((-py - cy) / ry, (-px - cx) / rx) - first;
    if (sweep && swing < 0) swing += 2 * Math.PI;
    if (!sweep && swing > 0) swing -= 2 * Math.PI;
    const parts = Math.max(2, Math.min(90, Math.ceil(Math.abs(swing) / (2 * Math.acos(Math.max(0, 1 - slack / Math.max(slack, Math.max(rx, ry) * scale)))))));
    for (let part = 1; part < parts; part++) {
      const at = first + swing * part / parts, along = rx * Math.cos(at), across = ry * Math.sin(at);
      to(cos * along - sin * across + middleX, sin * along + cos * across + middleY);
    }
    to(endX, endY);
  };
  for (const { letter, values } of parsePath(path)) {
    const kind = letter.toUpperCase(), relative = letter !== kind;
    const [dx, dy] = relative ? [x, y] : [0, 0];
    // Where a smooth curve gets its first handle: the last one, mirrored.
    const mirrored = (kinds) => handle && kinds.includes(before) ? [2 * x - handle[0], 2 * y - handle[1]] : [x, y];
    const v = kind === 'A' ? values : values.map((value, index) => value + (kind === 'V' || (kind !== 'H' && index % 2) ? dy : dx));
    let next = null;
    if (kind === 'M') { [x, y] = v; [startX, startY] = v; line = null; }
    else if (kind === 'L') to(v[0], v[1]);
    else if (kind === 'H') to(v[0], y);
    else if (kind === 'V') to(x, v[0]);
    else if (kind === 'Z') { if (x !== startX || y !== startY) to(startX, startY); line = null; }
    else if (kind === 'A') arc(v[0], v[1], v[2], v[3], v[4], v[5] + dx, v[6] + dy);
    else if (kind === 'C' || kind === 'S') {
      const [a, b] = kind === 'C' ? v : mirrored('CS'), [c, d, e, f] = kind === 'C' ? v.slice(2) : v;
      curve(a, b, c, d, e, f);
      next = [c, d];
    } else {
      const [a, b] = kind === 'Q' ? v : mirrored('QT'), [e, f] = kind === 'Q' ? v.slice(2) : v;
      curve(x + (a - x) * 2 / 3, y + (b - y) * 2 / 3, e + (a - e) * 2 / 3, f + (b - f) * 2 / 3, e, f);
      next = [a, b];
    }
    handle = next;
    before = kind;
  }
  return lines;
}

const edges = (lines) => lines.flatMap((line) => line.map((from, index) => [from, line[(index + 1) % line.length]]));

// How far a point is from the outline.
const distance = (sides, x, y) => Math.min(...sides.map(([a, b]) => {
  const length = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  const t = length ? Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / length)) : 0;
  return Math.hypot(x - a.x - t * (b.x - a.x), y - a.y - t * (b.y - a.y));
}));

// Where a level line is inside the shape. Holes stay empty.
function spans(sides, y) {
  const cuts = sides.filter(([a, b]) => (a.y > y) !== (b.y > y)).map(([a, b]) => a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y)).sort((a, b) => a - b);
  return cuts.flatMap((from, index) => index % 2 || cuts[index + 1] === undefined ? [] : [[from, cuts[index + 1]]]);
}

function box(lines) {
  const points = lines.flat(), xs = points.map(({ x }) => x), ys = points.map(({ y }) => y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

// Places inside the shape, the one furthest from its outline first, so poured paint lands inside.
function inside(lines) {
  const sides = edges(lines), { top, bottom } = box(lines);
  const spots = [];
  for (let row = 0; row < 28; row++) {
    const y = top + (bottom - top) * (row + 0.5) / 28;
    for (const [from, to] of spans(sides, y)) {
      for (const share of [0.5, 0.05, 0.2, 0.35, 0.65, 0.8, 0.95]) {
        const x = from + (to - from) * share;
        spots.push({ x, y, room: distance(sides, x, y) });
      }
    }
  }
  return spots.sort((a, b) => b.room - a.room);
}

// Points all over the drawing that this shape must leave alone. Without a fill, its inside counts too.
function outside(lines, area, filled) {
  const sides = edges(lines), points = [];
  for (let row = 0; row < 24; row++) {
    const y = area.y + area.height * (row + 0.5) / 24, within = filled ? spans(sides, y) : [];
    for (let column = 0; column < 24; column++) {
      const x = area.x + area.width * (column + 0.5) / 24;
      if (!within.some(([from, to]) => x >= from && x <= to) && distance(sides, x, y) > 8) points.push({ x, y });
    }
  }
  return points;
}

// Level lines through the whole shape.
function rows(lines, gap) {
  const sides = edges(lines), { top, bottom } = box(lines), found = [];
  for (let y = top + gap / 2; y < bottom; y += gap) for (const [from, to] of spans(sides, y)) if (to - from >= gap / 2) found.push({ y, from, to });
  return found;
}

// Joins level lines into strokes that go back and forth. A stroke goes on as long as the next line lies under the last one.
function shade(found, slack = 0) {
  const done = [];
  let open = [];
  for (const y of new Set(found.map((row) => row.y))) {
    const next = [];
    for (const { from, to } of found.filter((row) => row.y === y)) {
      const above = open.find((stroke) => !stroke.taken && y - stroke.y <= slack && stroke.from < to + slack && stroke.to > from - slack);
      const stroke = above ?? { points: [], back: true };
      if (above) above.taken = true;
      const back = !stroke.back;
      stroke.points.push(...(back ? [{ x: to, y }, { x: from, y }] : [{ x: from, y }, { x: to, y }]));
      next.push({ points: stroke.points, y, from, to, back });
      if (!above) done.push(stroke.points);
    }
    open = next;
  }
  return done;
}

// Shapes that apps have tools for, by what the tools are usually called. Corners are shares of the box around the shape.
const FIGURES = [
  { names: ['rectangle', 'square'], corners: [[0, 0], [1, 0], [1, 1], [0, 1]] },
  { names: ['diamond', 'rhombus'], corners: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]] },
  { names: ['triangle'], corners: [[0.5, 0], [1, 1], [0, 1]] },
  { names: ['right triangle'], corners: [[0, 0], [1, 1], [0, 1]] },
];

// What an app could draw better with a tool of its own: the names of that tool, and from where to where to drag. Null for freehand forms.
function figure(lines, filled) {
  if (lines.length !== 1) return null;
  const [line] = lines, first = line[0], last = line.at(-1);
  const closed = filled || Math.hypot(last.x - first.x, last.y - first.y) < 1;
  if (!closed) {
    const length = Math.hypot(last.x - first.x, last.y - first.y);
    return length >= 8 && line.every(({ x, y }) => distance([[first, last]], x, y) < 0.8) ? { names: ['line', 'straight line'], from: first, to: last } : null;
  }
  const { left, right, top, bottom } = box(lines), width = right - left, height = bottom - top;
  if (width < 8 || height < 8) return null;
  const drag = { from: { x: left, y: top }, to: { x: right, y: bottom } };
  const sides = edges(lines);
  const points = [...line, ...sides.map(([a, b]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }))];
  if (points.every(({ x, y }) => Math.abs(Math.hypot((x - left) / width * 2 - 1, (y - top) / height * 2 - 1) - 1) * Math.min(width, height) / 2 < 1.2)) return { names: ['oval', 'ellipse', 'circle'], ...drag };
  for (const { names, corners } of FIGURES) {
    const ideal = corners.map(([x, y]) => ({ x: left + x * width, y: top + y * height }));
    if (points.every(({ x, y }) => distance(edges([ideal]), x, y) < 1.2) && ideal.every((corner) => line.some(({ x, y }) => Math.hypot(x - corner.x, y - corner.y) < 1.5))) return { names, ...drag };
  }
  return null;
}

// Ordinary names of colors, as paint programs label them.
const rgbOf = (hex) => [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));

const COLORS = Object.entries({
  black: '000000', 'gray 50': '7f7f7f', gray: '7f7f7f', grey: '7f7f7f', 'dark gray': '464646', 'dark red': '880015', red: 'ed1c24', orange: 'ff7f27', yellow: 'fff200', green: '22b14c',
  turquoise: '00a2e8', indigo: '3f48cc', blue: '2050e0', purple: 'a349a4', white: 'ffffff', 'gray 25': 'c3c3c3', 'light gray': 'c3c3c3', brown: 'b97a57', rose: 'ffaec9', pink: 'ffaec9', gold: 'ffc90e',
  'light yellow': 'efe4b0', lime: 'b5e61d', 'light green': 'a8e61d', 'dark green': '0b6623', 'light turquoise': '99d9ea', 'light blue': '99d9ea', 'dark blue': '1a237e', navy: '000080', 'blue gray': '7092be',
  lavender: 'c8bfe7', cyan: '00ffff', teal: '008080', magenta: 'ff00ff', violet: '8f00ff', tan: 'd2b48c', beige: 'f5f5dc', maroon: '800000', olive: '808000',
}).map(([name, hex]) => ({ key: compact(name), hex, rgb: rgbOf(hex) }));

// "#ff8800" or an ordinary color name as six digits, or null.
const hexOf = (wanted) => /^#([0-9a-f]{6})$/i.exec(wanted)?.[1].toLowerCase() ?? COLORS.find(({ key }) => key === compact(wanted))?.hex ?? null;

// A color button by its name, or the one with the nearest color.
function colorControl(wanted, controls) {
  const named = !wanted.startsWith('#') && rank(wanted, controls)[0]?.item;
  const hex = hexOf(wanted);
  if (named || !hex) return named || null;
  const goal = rgbOf(hex);
  const far = ([r, g, b]) => 2 * (r - goal[0]) ** 2 + 4 * (g - goal[1]) ** 2 + 3 * (b - goal[2]) ** 2;
  return controls.flatMap((control) => {
    const known = hexOf(control.name);
    return known ? [{ control, off: far(rgbOf(known)) }] : [];
  }).sort((a, b) => a.off - b.off)[0]?.control ?? null;
}

// Letters whose outlines belong together, such as the ring and the hole of an "o", in groups small enough to be filled one by one.
function letterGroups(lines, most = 6) {
  const letters = [];
  for (const line of [...lines].sort((a, b) => box([a]).left - box([b]).left)) {
    const { left, right, top, bottom } = box([line]);
    // A dot stands above its letter, and a hole lies inside it.
    const own = letters.find((letter) => left < letter.right && right > letter.left && top < letter.bottom + letter.height && bottom > letter.top - letter.height);
    if (!own) { letters.push({ lines: [line], left, right, top, bottom, height: (bottom - top) / 2 }); continue; }
    own.lines.push(line);
    Object.assign(own, { left: Math.min(left, own.left), right: Math.max(right, own.right), top: Math.min(top, own.top), bottom: Math.max(bottom, own.bottom) });
  }
  const groups = [];
  for (let index = 0; index < letters.length; index += most) groups.push(letters.slice(index, index + most).flatMap((letter) => letter.lines));
  return groups;
}

// The button that opens a window for exact colors. A "color picker" is usually the eyedropper, so it does not count.
const MIXER = /^(?:edit|more|custom|other|define)\b.*\bcolou?rs?\b/i;

// The fields of a window for exact colors: one for red, green, and blue each, or one for all.
function colorFields(controls) {
  const fields = controls.filter(({ kind, hidden }) => kind === 'field' && !hidden);
  return { whole: fields.find(({ name }) => /^hex/i.test(name)), parts: ['red', 'green', 'blue'].map((name) => fields.find((entry) => entry.name.toLowerCase().startsWith(name))) };
}

// A color between two others. part: 0 is the first, 1 the second.
const blend = (from, to, part) => '#' + [0, 2, 4].map((at) => { const [a, b] = [from, to].map((color) => parseInt(hexOf(color).slice(at, at + 2), 16)); return Math.round(a + (b - a) * part).toString(16).padStart(2, '0'); }).join('');

module.exports = { blend, figure, colorFields, box, letterGroups, MIXER, flatten, inside, outside, rows, shade, colorControl, hexOf };
