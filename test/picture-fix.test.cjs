const assert = require('node:assert/strict');
const test = require('node:test');
const { pathOf, checked, scaleOf, toolsIn, findCanvas, findPalette, colorFor } = require('../src/picture-fix.cjs');
const { flatten } = require('../src/drawing.cjs');
const { fitted } = require('../src/tidy-input.cjs');
const { desktopTools } = require('../src/protocol.cjs');

test('paths with small slips are read, and nonsense is not', () => {
  const same = (given, right) => assert.deepEqual(flatten(pathOf(given).path), flatten(right), given);
  same('M0 0L10 0L10 10Z', 'M0 0L10 0L10 10Z');
  same('10,10 20,20 30,10', 'M10 10L20 20L30 10');
  same('L5 5L9 9', 'M5 5L9 9');
  same('<path d="M0 0H9V9Z" fill="red"/>', 'M0 0H9V9Z');
  same('M0 0L\u22125 5L9 9Z', 'M0 0L-5 5L9 9Z');
  same('M0 0L10 10L20 0C1 2 3', 'M0 0L10 10L20 0');
  same('M0 0H9V9Z; closed', 'M0 0H9V9Z');
  assert.match(pathOf('M0 0L10 10L20 0C1 2 3').mended, /left out/);
  assert.equal(pathOf('M0 0L10 10').mended, undefined);
  for (const bad of ['broken', 'M0', 'M0 0', 'hello there', 'C1 2 3 4 5 6', 'M0 0 hello', 'M1 2L3C4Q5A6L7']) assert.throws(() => pathOf(bad), undefined, bad);
});

test('good shapes stay, and only the wrong ones are named', () => {
  const { good, wrong, mended } = checked([
    { path: 'M0 0H9V9Z', color: 'red' }, { path: 'broken', color: 'blue' }, { text: 'Hi' }, { box: { x: 9, y: 9, toX: 1, toY: 1 } }, {}, { tool: 'Heart', box: { x: 0, y: 0, toX: 5, toY: 5 } },
    { text: 'Hi', box: { x: 0, y: 0, toX: 5, toY: 5 }, toColor: 'blurple' }, { tool: 'Star', box: { x: 3, y: 3, toX: 3, toY: 3 } },
  ]);
  assert.deepEqual(good.map(({ number }) => number), [1, 4, 6, 7]);
  assert.deepEqual(wrong.map(({ number }) => number), [2, 3, 5, 8]);
  assert.deepEqual(good[1].box, { x: 1, y: 1, toX: 9, toY: 9 });
  assert.equal(good[1].color, 'blue', 'The color before stays, also when its shape is left out');
  assert.ok(good[2].stamp && !good[1].stamp && !good[3].toColor && mended.length === 1);
});

test('colors, the drawing scale, and the tools are understood without the AI', () => {
  for (const [said, hex] of [['#abc', '#aabbcc'], ['rgb(1, 2, 3)', '#010203'], ['#11223344', '#112233'], ['crimson', '#dc143c'], ['forest green', '#22b14c'], ['#123456', '#123456'], ['blurple', 'blurple']]) assert.equal(colorFor(said), hex, said);
  assert.deepEqual(scaleOf([{ path: 'M0 0H800V600H0Z' }, { path: 'M10 10H20V20Z' }]), { width: 800, height: 600 });
  assert.deepEqual(scaleOf([{ path: 'M50 20H350V180Z' }, { path: 'broken' }]), { width: 400, height: 200 });
  assert.equal(scaleOf([{ path: 'broken' }]), null);
  const found = toolsIn(['Brush size', 'Shape fill', 'Pencil', 'Brushes', 'Fill with color', 'Color picker', 'Edit colors'].map((name) => ({ name })));
  assert.deepEqual(Object.values(found).map(({ name }) => name), ['Pencil', 'Brushes', 'Fill with color', 'Edit colors']);
  assert.deepEqual(Object.values(toolsIn([{ name: 'Save' }, {}])), [null, null, null, null]);
});

test('the canvas is the large white place in the window itself', async () => {
  const bounds = { x: 100, y: 0, width: 1000, height: 800 }, white = (from, to, top, end) => ({ request: async (_, { points }) => points.map(({ x, y }) => x >= from && x < to && y >= top && y < end ? '#ffffff' : '#303030') });
  const spot = await findCanvas(white(200, 900, 200, 700), '1', bounds, null);
  assert.ok(spot.x >= 200 && spot.x < 225 && spot.toX > 875 && spot.toX <= 901 && spot.y >= 250 && spot.toY <= 877, JSON.stringify(spot));
  // A white page beside the window does not count.
  assert.ok((await findCanvas(white(0, 1000, 0, 800), '1', bounds, { x: 100, y: 0, width: 500, height: 800 })).toX <= 501);
  assert.equal(await findCanvas(white(200, 300, 200, 260), '1', bounds, null), null);
});

test('color boxes are told apart from colorful icons', async () => {
  const room = { x: 100, y: 100, width: 800, height: 600 }, part = { x: 0, y: 0, width: 1000, height: 800 };
  const boxes = Array.from({ length: 12 }, (_, index) => ({ name: '#' + String(index).padStart(6, '0'), kind: 'button', x: 300 + index % 6 * 22, y: 20 + (index > 5 ? 22 : 0), width: 18, height: 18 }));
  const icons = [{ name: '#ff0000', x: 20, y: 20, width: 30, height: 9 }, { name: '#00ff00', x: 70, y: 20, width: 9, height: 30 }];
  const look = (found) => async ({ y }) => y === 0 ? found : [];
  assert.deepEqual(await findPalette(look([...icons, ...boxes]), room, part), boxes);
  assert.deepEqual(await findPalette(look(icons), room, part), []);
  assert.deepEqual(await findPalette(look(boxes.map((one) => ({ ...one, name: '#000000' }))), room, part), [], 'Many boxes of one color are no palette');
});

test('one unreadable shape does not refuse the call', () => {
  const good = { path: 'M0 0H9V9Z' }, fit = (shapes) => fitted(desktopTools.draw_picture, { frameId: 'f', shapes }, 'draw_picture');
  // The failure with a brush width of more than 4
  const wide = fit([good, { ...good, tool: 'Airbrush', size: 12 }]);
  assert.equal(wide.input.shapes[1].size, 4);
  assert.deepEqual(fit([{ d: 'M0 0H9V9Z' }]).input.shapes, [good]);
  const { input, changed } = fit([good, { text: 'Hi', box: { x: 1, y: 'left', toX: 3, toY: 4 } }, good]);
  assert.deepEqual(input.shapes, [good, {}, good]);
  assert.match(changed.join(), /left out a shape: shapes 2 box y/);
  assert.throws(() => fit([{ path: 5 > 4 ? ['x'] : '' }]), /shapes 1 path/);
});
