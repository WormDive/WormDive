// Plain shapes that need no AI to draw. Each is described on a square of 100 by 100.
const around = (count, radius, inner = radius, turn = -90) => 'M' + Array.from({ length: inner === radius ? count : count * 2 }, (_, index) => {
  const angle = (turn + index * 360 / (inner === radius ? count : count * 2)) * Math.PI / 180, far = inner !== radius && index % 2 ? inner : radius;
  return (50 + far * Math.cos(angle)).toFixed(1) + ' ' + (50 + far * Math.sin(angle)).toFixed(1);
}).join('L') + 'Z';
const disc = (x, y, r) => `M${x + r} ${y}A${r} ${r} 0 1 1 ${x - r} ${y}A${r} ${r} 0 1 1 ${x + r} ${y}Z`;
const SHAPES = {
  heart: ['red', 'M50 92C5 58 2 34 8 21C16 5 40 5 50 26C60 5 84 5 92 21C98 34 95 58 50 92Z'], circle: ['blue', disc(50, 50, 46)], oval: ['blue', 'M96 50A46 30 0 1 1 4 50A46 30 0 1 1 96 50Z'], square: ['blue', 'M8 8H92V92H8Z'],
  rectangle: ['blue', 'M4 22H96V78H4Z'], triangle: ['green', 'M50 8L94 90H6Z'], diamond: ['turquoise', 'M50 4L90 50L50 96L10 50Z'], star: ['gold', around(5, 48, 19)], pentagon: ['purple', around(5, 47)], hexagon: ['orange', around(6, 47)], octagon: ['red', around(8, 47, 47, -67.5)],
  moon: ['gold', 'M62 6A46 46 0 1 0 94 72A38 38 0 0 1 62 6Z'], cross: ['red', 'M36 6H64V36H94V64H64V94H36V64H6V36H36Z'],
  smiley: ['gold', disc(50, 50, 46), [disc(34, 38, 6), disc(66, 38, 6), 'M24 58C30 84 70 84 76 58C68 72 32 72 24 58Z']],
};
const SAME = { ellipse: 'oval', 'crescent moon': 'moon', crescent: 'moon', 'smiley face': 'smiley', 'smile face': 'smiley', 'happy face': 'smiley', 'love heart': 'heart' };
const NAMES = [...Object.keys(SHAPES), ...Object.keys(SAME)].sort((a, b) => b.length - a.length).join('|');
const COLOR = '(?:light |dark )?(?:red|orange|yellow|green|blue|purple|pink|brown|black|gray|grey|gold|turquoise|cyan|teal|navy|violet|magenta|lime)';
const ASK = new RegExp(`^(?:draw|paint|sketch|doodle)(?: (?:me|us))? (?:a|an|one) (?:simple |plain )?(?:(small|little|tiny|big|large|huge|giant) )?(?:(${COLOR}) )?(${NAMES})(?: shape)?(?: in (${COLOR}))?(?: (?:in|on|with|using) (?:ms |microsoft )?(paint))?$`, 'i');

// Anything more than one plain shape is a picture, and the AI plans those.
function shapeOf(text) {
  const match = ASK.exec(text.trim().replace(/[.!]+$/, ''));
  if (!match) return undefined;
  const [, size = '', color, name, other, app] = match;
  if (color && other) return undefined;
  const shape = SAME[name.toLowerCase()] ?? name.toLowerCase();
  return { shape, color: (color ?? other ?? SHAPES[shape][0]).toLowerCase(), size: /small|little|tiny/i.test(size) ? 0.35 : /./.test(size) ? 0.95 : 0.7, ...(app && { app: 'Paint' }) };
}

const figures = ({ shape, color }, hex) => [{ path: SHAPES[shape][1], color: '#' + hex(color), fill: true }, ...(SHAPES[shape][2] ?? []).map((path) => ({ path, color: '#000000', fill: true }))];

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

// The app's own tool gives cleaner edges than drawing the outline. Circles and boxes are recognized by their path.
const TOOLS = { heart: 'Heart', star: 'Five-point star', triangle: 'Triangle', diamond: 'Diamond', pentagon: 'Pentagon', hexagon: 'Hexagon' };
const stamped = ({ shape, color }, hex) => TOOLS[shape] ? [{ tool: TOOLS[shape], box: { x: 4, y: 4, toX: 96, toY: 96 }, color: '#' + hex(color), fill: true }] : null;

module.exports = { shapeOf, figures, stamped, largest };
