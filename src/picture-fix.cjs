// Puts small mistakes in a picture right, and finds what the AI did not say: the empty canvas, the drawing scale, the tools, and the
// palette. Every refused picture costs the AI many seconds, so only what really cannot be drawn is reported, and the rest is drawn.
const { flatten, box, hexOf, MIXER } = require('./drawing.cjs');
const { colorOf } = require('./tidy-input.cjs');
const { largest } = require('./shapes.cjs');

// The path as it is, or as much of it as can be read. Throws when too little of it makes sense.
function pathOf(given) {
  let problem = new Error('its path draws nothing');
  try { if (flatten(given).length) return { path: given }; } catch (error) { problem = error; }
  let text = (/\bd\s*=\s*["']([^"']+)/i.exec(given)?.[1] ?? given).replace(/[\u2212\u2013\u2014]/g, '-').replace(/[;|()[\]{}"'`:]/g, ' ').trim();
  // A list of points is a line through them, and a path that begins with a line begins at its first point.
  if (/^[-+.\d]/.test(text)) text = 'M' + text;
  text = text.replace(/^[Ll]/, 'M');
  if (!/^[Mm]/.test(text)) throw problem;
  // Words behind the path do not belong to it.
  text = /^(?:[MLHVCSQTAZ\s,.\d+-]|e(?=[-+\d]))*/i.exec(text)[0].replace(/(?:[MLHVCSQTA]\s*)+$/i, '');
  const parts = text.match(/[MLHVCSQTAZ][^MLHVCSQTAZ]*/gi), fits = (part) => { try { flatten(/^m/i.test(part) ? part : 'M0 0' + part); return true; } catch { return false; } };
  let broken = 0;
  const kept = parts.map((part) => {
    if (fits(part)) return part;
    broken++;
    // A command that breaks off keeps the points that are whole.
    const numbers = part.slice(1).match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
    for (let count = Math.min(numbers.length, 400); count >= 0; count--) { const shorter = part[0] + numbers.slice(0, count).join(' '); if (fits(shorter)) return shorter; }
    return '';
  });
  if (broken > Math.max(1, parts.length / 4) || !kept[0]) throw problem;
  const path = kept.join('');
  if (!flatten(path).length) throw problem;
  return { path, mended: broken ? 'a part of its path could not be read and was left out' : '' };
}

const sorted = ({ x, y, toX, toY }) => ({ x: Math.min(x, toX), y: Math.min(y, toY), toX: Math.max(x, toX), toY: Math.max(y, toY) });
// A color in any usual form. “Forest green” is a green.
const colorFor = (said) => hexOf(said) ? said : colorOf(said) ?? (hexOf(said.trim().split(/[\s-]+/).at(-1)) ? '#' + hexOf(said.trim().split(/[\s-]+/).at(-1)) : said);

// good: the shapes that can be drawn, each with its number. wrong: the others, with the reason. mended: what was changed, in words.
function checked(asked) {
  const good = [], wrong = [], mended = [];
  let last;
  for (const [index, given] of asked.entries()) {
    const number = index + 1, shape = { ...given, number }, { text, tool } = shape;
    // A shape without a color has the one before, also when that one is left out.
    shape.color = last = shape.color ?? last;
    if (!shape.color) delete shape.color;
    try {
      if (shape.box) {
        shape.box = sorted(shape.box);
        if (!(shape.box.toX > shape.box.x && shape.box.toY > shape.box.y)) {
          if (!shape.path) throw new Error('its box is empty. toX and toY are its lower right corner');
          delete shape.box;
        }
      }
      if (text && !shape.box) {
        if (!shape.path) throw new Error('a text needs a box');
        delete shape.text;
      }
      if (shape.text) {
        if (shape.toColor) {
          if (shape.color) shape.color = colorFor(shape.color);
          shape.toColor = colorFor(shape.toColor);
          if (!hexOf(shape.color ?? '') || !hexOf(shape.toColor)) { delete shape.toColor; mended.push('Shape ' + number + ' has one color, because a gradient needs color and toColor.'); }
        }
      } else if (shape.path) {
        const { path, mended: how } = pathOf(shape.path);
        shape.path = path;
        if (how) mended.push('Shape ' + number + ': ' + how + '.');
      } else if (shape.box) {
        const { x, y, toX, toY } = shape.box;
        // A box alone is a rectangle.
        Object.assign(shape, { path: 'M' + x + ' ' + y + 'H' + toX + 'V' + toY + 'H' + x + 'Z' }, tool && { stamp: true });
      } else throw new Error('it needs a path, a text, or a tool with a box');
      good.push(shape);
    } catch (error) { wrong.push({ number, why: error.message.replace(/\.$/, '') }); }
  }
  return { good, wrong, mended };
}

const reasons = (wrong) => wrong.map(({ number, why }) => 'Shape ' + number + ': ' + why + '.').join(' ');

// How large the AI's own drawing scale is when it did not say so: as far as its shapes reach, with the same margin on both sides.
function scaleOf(asked) {
  const corners = checked(asked).good.flatMap((shape) => {
    if (shape.box) return [[{ x: shape.box.x, y: shape.box.y }, { x: shape.box.toX, y: shape.box.toY }]];
    return flatten(shape.path);
  });
  if (!corners.length) return null;
  const { left, right, top, bottom } = box(corners);
  return { width: Math.max(10, Math.ceil(right + Math.max(0, left))), height: Math.max(10, Math.ceil(bottom + Math.max(0, top))) };
}

const first = (buttons, ...patterns) => patterns.map((pattern) => buttons.find(({ name }) => pattern.test((name ?? '').trim()))).find(Boolean) ?? null;
// The usual names of drawing tools.
const toolsIn = (buttons) => ({
  pencil: first(buttons, /^(?:pencil|pen)(?: tool)?$/i, /\bpencil\b/i),
  brush: first(buttons, /^(?:paint ?)?brush(?:es)?(?: tool)?$/i),
  bucket: first(buttons, /^(?:flood |bucket |paint )?fill(?: with colou?r| tool)?$/i, /\bbucket\b/i),
  mixer: first(buttons, MIXER),
});

// The empty canvas in a window, on the 0 to 1000 scale of the screen, or null. part: where the window is, in points of the screen.
const ACROSS = 80, DOWN = 50;
async function findCanvas(native, display, { width, height, x: left, y: top }, part) {
  const points = Array.from({ length: ACROSS * DOWN }, (_, index) => ({ x: Math.round((index % ACROSS + 0.5) * width / ACROSS), y: Math.round((Math.floor(index / ACROSS) + 0.5) * height / DOWN) }));
  const colors = await native.request('colors', { display, points });
  const within = ({ x, y }) => !part || x + left >= part.x && x + left < part.x + part.width && y + top >= part.y && y + top < part.y + part.height;
  const room = largest(Array.from({ length: DOWN }, (_, row) => Array.from({ length: ACROSS }, (_, column) => { const at = row * ACROSS + column; return /ffffff$/i.test(colors[at]) && within(points[at]); })));
  // Half a cell on each side can already lie beside the canvas.
  const spot = { x: (room.x + 0.5) * width / ACROSS, y: (room.y + 0.5) * height / DOWN, width: (room.width - 1) * width / ACROSS, height: (room.height - 1) * height / DOWN };
  if (Math.min(spot.width, spot.height) < Math.min(width, height) * 0.25) return null;
  const across = (value) => value * 1000 / (width - 1), down = (value) => value * 1000 / (height - 1);
  return { x: across(spot.x), y: down(spot.y), toX: across(spot.x + spot.width), toY: down(spot.y + spot.height) };
}

// The color boxes beside the canvas: many small places of one size, close together, in several colors. A single one is only an icon.
// room: the drawing area. All places are in points from the corner of the screen.
async function findPalette(look, room, part) {
  const right = part.x + part.width, bottom = part.y + part.height, strips = [
    { x: part.x, y: part.y, width: part.width, height: room.y - part.y }, { x: part.x, y: room.y, width: room.x - part.x, height: room.height },
    { x: room.x + room.width, y: room.y, width: right - room.x - room.width, height: room.height }, { x: part.x, y: room.y + room.height, width: part.width, height: bottom - room.y - room.height },
  ];
  let best = [];
  for (const strip of strips) {
    if (strip.width < 8 || strip.height < 8) continue;
    const all = await look(strip);
    for (const one of all) {
      const group = all.filter((other) => Math.abs(one.width - other.width) < 4 && Math.abs(one.height - other.height) < 4 && Math.abs(one.x - other.x) < one.width * 14 && Math.abs(one.y - other.y) < one.height * 8);
      if (new Set(group.map(({ name }) => name)).size >= 5 && group.length >= 6 && group.length > best.length) best = group;
    }
  }
  return best;
}

module.exports = { pathOf, checked, reasons, sorted, colorFor, scaleOf, toolsIn, findCanvas, findPalette };
