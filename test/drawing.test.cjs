const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { Controller } = require('../src/controller.cjs');
const { figure, flatten, inside, outside, rows, shade, colorControl } = require('../src/drawing.cjs');

const near = (a, b, slack = 0.6) => assert.ok(Math.abs(a - b) <= slack, a + ' is not ' + b);

test('SVG paths become points on the true curve', () => {
  assert.deepEqual(flatten('M0 0h10v10H0z'), [[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 0 }]]);
  assert.deepEqual(flatten('m1,1 2-2 3.5.5')[0], [{ x: 1, y: 1 }, { x: 3, y: -1 }, { x: 6.5, y: -0.5 }]);
  const circles = ['M100 0A100 100 0 1 1 -100 0A100 100 0 1 1 100 0Z', 'M100 0a100 100 0 11-200 0a100 100 0 11200 0'];
  for (const path of circles) {
    const [circle] = flatten(path);
    for (const { x, y } of circle) near(Math.hypot(x, y), 100, 1e-6);
    assert.ok(circle.length > 15 && circle.length < 60, String(circle.length));
  }
  const [wave] = flatten('M0 0C0 50 100 50 100 0S200 -50 200 0');
  near(Math.max(...wave.map(({ y }) => y)), 37.5);
  near(Math.min(...wave.map(({ y }) => y)), -37.5);
  near(Math.max(...flatten('M0 0Q50 100 100 0T200 0')[0].map(({ y }) => y)), 50);
  assert.equal(flatten('M0 0L5 5M20 20L30 30').length, 2);
  for (const bad of ['L0 0', 'M0', 'M0 0C1 2 3', 'M0 0 hello', '']) assert.throws(() => flatten(bad), undefined, bad);
});

test('Paint is poured inside a shape, never in its hole', () => {
  const ring = flatten('M100 0A100 100 0 1 1 -100 0A100 100 0 1 1 100 0ZM60 0A60 60 0 1 1 -60 0A60 60 0 1 1 60 0Z');
  const [spot] = inside(ring), far = Math.hypot(spot.x, spot.y);
  assert.ok(far > 65 && far < 95 && spot.room > 12, JSON.stringify(spot));
  for (const { x, y } of shade(rows(ring, 4), 8).flat()) assert.ok(Math.hypot(x, y) > 58 && Math.hypot(x, y) < 102);
  const around = outside(ring, { x: -200, y: -200, width: 400, height: 400 }, true);
  assert.ok(around.some(({ x, y }) => Math.hypot(x, y) < 50) && around.every(({ x, y }) => Math.hypot(x, y) < 53 || Math.hypot(x, y) > 107));
  assert.equal(shade(rows(flatten('M0 0H50V50H0Z'), 5), 10).length, 1, 'A plain shape is one stroke');
});

test('Colors are found by name or by the nearest shade', () => {
  const controls = ['Black', 'Red', 'Dark red', 'Gray-50%', 'Light turquoise', 'Gold', 'Save'].map((name) => ({ name, kind: 'button' }));
  for (const [wanted, name] of [['red', 'Red'], ['dark red', 'Dark red'], ['#f01010', 'Red'], ['#111111', 'Black'], ['#808080', 'Gray-50%'], ['#a0e0f0', 'Light turquoise'], ['#ffcc00', 'Gold']])
    assert.equal(colorControl(wanted, controls)?.name, name, wanted);
  assert.equal(colorControl('red', [{ name: '#ee2020', kind: 'button' }, { name: '#2020ee', kind: 'button' }]).name, '#ee2020');
  assert.equal(colorControl('#ff0000', [{ name: 'Save', kind: 'button' }]), null);
});

// A small paint program: a pencil that covers 1 pixel, a brush that covers 3, and a fill that spreads like the real one.
// With own, it also has shapes, which are filled with the second color, or with the first one by the right button.
function paintProgram({ lose = () => false, own = false, broken = false } = {}) {
  const size = 240, white = '#ffffff';
  const bounds = { x: 0, y: 0, width: size, height: size };
  const names = ['Pencil', 'Brush', 'Fill', '#24407a', '#f2b84b', '#aa2222'];
  const controls = names.map((name, index) => ({ name, kind: 'button', x: index * 20, y: 0, width: 16, height: 16 }));
  const extra = (list, y) => list.map((name, index) => ({ name, kind: 'item', x: index * 30, y, width: 26, height: 3 }));
  if (own) controls.push(...extra(['Oval', 'Rectangle', 'Triangle', 'Heart', 'Outline', 'Shape fill', 'Color 2'], 16));
  const settings = { Outline: 'Solid color', 'Shape fill': 'No fill' };
  let menu = null;
  const inForm = { Oval: (x, y) => (x * 2 - 1) ** 2 + (y * 2 - 1) ** 2 <= 1, Rectangle: () => true, Triangle: (x, y) => Math.abs(x - 0.5) <= y / 2, Heart: (x, y) => Math.abs(x - 0.5) <= (1 - y) / 2 };
  let pixels = Array(size * size).fill(white), tool = 'Pencil', color = '#000000', count = 0;
  const undo = [], used = { undone: 0, poured: 0 };
  const dot = (x, y, reach) => {
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++)
      if (x + dx >= 0 && x + dx < size && y + dy >= 20 && y + dy < size) pixels[(y + dy) * size + x + dx] = color;
  };
  const at = ({ x, y }) => ({ x: Math.round(x * (size - 1) / 1000), y: Math.round(y * (size - 1) / 1000) });
  const act = (action) => {
    if (action.type === 'press') { used.undone++; pixels = undo.pop() ?? pixels; return; }
    if (action.type === 'click') {
      const { x, y } = at(action);
      if (y < 20) {
        const { name } = [...menu?.entries ?? [], ...controls].find((control) => x >= control.x && x <= control.x + control.width && y >= control.y && y <= control.y + control.height);
        if (menu) { settings[menu.name] = name; menu = null; return; }
        if (name in settings && own) { menu = { name, entries: extra([name === 'Outline' ? 'No outline' : 'No fill', 'Solid color'], 8).map((entry) => ({ ...entry, x: entry.x + 150 })) }; return; }
        if (name.startsWith('#')) color = name; else tool = name;
        return;
      }
      used.poured++;
      undo.push([...pixels]);
      const from = pixels[y * size + x], open = [[x, y]];
      while (from !== color && open.length) {
        const [px, py] = open.pop();
        if (px < 0 || py < 20 || px >= size || py >= size || pixels[py * size + px] !== from) continue;
        pixels[py * size + px] = color;
        open.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]);
      }
      return;
    }
    for (const stroke of action.strokes) {
      if (inForm[tool]) {
        undo.push([...pixels]);
        used.stamped = (used.stamped ?? 0) + 1;
        const [from, to] = stroke.map(at), shade = action.button === 'right' ? color : white;
        for (let y = from.y; y <= to.y; y++) for (let x = from.x; x <= to.x; x++)
          if (settings['Shape fill'] === 'Solid color' && inForm[tool]((x - from.x) / (to.x - from.x), (y - from.y) / (to.y - from.y))) pixels[y * size + x] = broken ? '#123456' : shade;
        continue;
      }
      if (tool === 'Pencil' && lose(++count)) continue;
      undo.push([...pixels]);
      stroke.map(at).forEach((point, index, line) => {
        const before = line[Math.max(0, index - 1)], steps = Math.max(1, Math.abs(point.x - before.x), Math.abs(point.y - before.y));
        for (let step = 0; step <= steps; step++)
          dot(Math.round(before.x + (point.x - before.x) * step / steps), Math.round(before.y + (point.y - before.y) * step / steps), tool === 'Brush' ? 1 : 0);
      });
    }
  };
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    async request(method, fields) {
      if (method === 'displays') return [{ id: '1', name: 'Test', primary: true, bounds, scale: 1 }];
      if (method === 'state') return { foreground: menu ? '8' : '7', process: 70, title: 'Paint', app: 'paint', bounds, display: '1' };
      if (method === 'controls') return { foreground: '7', title: 'Paint', app: 'paint', bounds, controls: [...controls, ...menu?.entries ?? []], display: '1', text: '' };
      if (method === 'colors') return fields.points.map(({ x, y }) => pixels[Math.round(y) * size + Math.round(x)]);
      if (method === 'unpainted') return fields.rows.flatMap(({ y, from, to }) => {
        const missed = [];
        for (let x = from; x <= to; x++) if (pixels[y * size + x] !== fields.color) missed.push({ y, from: x, to: x });
        return missed;
      });
      if (method === 'action') act(fields.action);
      return method === 'idle' ? 60_000 : true;
    },
  });
  return { native, bounds, used, settings, color: (x, y) => pixels[y * size + x] };
}

async function paint(program, shapes) {
  const controller = new Controller(program.native, { speed: 'fast' });
  await controller.refreshDisplays();
  const session = controller.start('Test', 'Test', 'control');
  const frame = { id: 'x', bounds: program.bounds, foreground: '7', process: 70, display: '1' };
  try {
    return await controller.drawPicture(session, frame, {
      area: { x: 0, y: 100, toX: 1000, toY: 1000 }, width: 240, height: 216, pencil: 'Pencil', brush: 'Brush', bucket: 'Fill', shapes,
    });
  } finally { controller.stop('Done'); }
}

const PICTURE = [
  { path: 'M20 20H220V120H20Z', color: '#24407a', fill: true },
  { path: 'M20 110C90 90 150 140 220 110V200H20Z', color: '#aa2222', fill: true },
  // Lies over both, so its fill has to cross the edge between them.
  { path: 'M170 110A50 50 0 1 1 70 110A50 50 0 1 1 170 110Z', color: '#f2b84b', fill: true },
];

function checkPicture(program) {
  for (let y = -46; y <= 46; y++) for (let x = -46; x <= 46; x++)
    if (Math.hypot(x, y) < 46) assert.equal(program.color(120 + x, 134 + y), '#f2b84b', 'Nothing inside the circle is missed: ' + x + ',' + y);
  assert.equal(program.color(40, 60), '#24407a');
  assert.equal(program.color(40, 200), '#aa2222');
  assert.equal(program.color(8, 230), '#ffffff');
}

test('A filled shape covers everything behind it', async () => {
  const program = paintProgram();
  assert.deepEqual(await paint(program, PICTURE), { performed: true, shapes: 3 });
  checkPicture(program);
  assert.equal(program.used.undone, 0);
});

test('Paint that spills out of a shape is taken back, and the shape is drawn again', async () => {
  const program = paintProgram({ lose: (stroke) => stroke === 3 });
  assert.deepEqual(await paint(program, PICTURE), { performed: true, shapes: 3 });
  assert.ok(program.used.undone > 0);
  checkPicture(program);
});

test('Letters are grouped with their holes and dots', () => {
  const { letterGroups } = require('../src/drawing.cjs');
  const square = (x, y, size) => [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }];
  const ring = [square(0, 0, 10), square(3, 3, 4)], dotted = [square(20, 0, 10), square(24, -4, 2)], last = [square(40, 0, 10)];
  const groups = letterGroups([...last, ...dotted, ...ring], 1);
  assert.deepEqual(groups.map((group) => group.length), [2, 2, 1]);
  assert.equal(letterGroups([...last, ...dotted, ...ring]).length, 1);
});

test('The button for exact colors is told apart from the eyedropper', () => {
  const { MIXER } = require('../src/drawing.cjs');
  for (const name of ['Edit colors', 'More colors...', 'Custom color', 'Define Custom Colours']) assert.ok(MIXER.test(name), name);
  for (const name of ['Color picker', 'Pick color', 'Color 1', 'Fill with color']) assert.ok(!MIXER.test(name), name);
});

test('Words in a picture are drawn inside their box', async () => {
  const program = paintProgram(), request = program.native.request;
  program.native.request = async (method, fields) => method === 'letters'
    ? { path: 'M0 0L40 0L40 40L0 40Z', found: false } : request(method, fields);
  const box = { x: 80, y: 60, toX: 160, toY: 140 };
  const result = await paint(program, [{ text: 'I', font: 'Unknown', box, color: '#24407a' }]);
  assert.equal(result.shapes, 1);
  assert.match(result.note, /Unknown/);
  assert.equal(program.color(120, 124), '#24407a');
  assert.equal(program.color(60, 124), '#ffffff');
  await assert.rejects(paint(paintProgram(), [{ text: 'I', color: '#24407a' }]), /needs a box/);
  await assert.rejects(paint(paintProgram(), [{ color: '#24407a' }]), /needs a path, a text, or a tool with a box/);
});

test('A drawing area beyond the canvas is reported instead of painted again and again', async () => {
  const program = paintProgram(), request = program.native.request;
  program.native.request = async (method, fields) => method === 'action' && fields.action.type === 'click' && fields.action.y > 100
    ? (program.used.poured++, true) : request(method, fields);
  const result = await paint(program, [PICTURE[0]]);
  assert.match(result.warning, /canvas/);
  assert.ok(program.used.poured <= 4, String(program.used.poured));
});

test('Undo takes back a whole picture, but not after something else was changed', async () => {
  const program = paintProgram();
  const controller = new Controller(program.native, { speed: 'fast' });
  await controller.refreshDisplays();
  const session = controller.start('Test', 'Test', 'control');
  const frame = { id: 'x', bounds: program.bounds, foreground: '7', process: 70, display: '1' };
  const draw = () => controller.drawPicture(session, frame, { area: { x: 0, y: 100, toX: 1000, toY: 1000 }, width: 240, height: 216, pencil: 'Pencil', brush: 'Brush', bucket: 'Fill', shapes: PICTURE });
  await draw();
  assert.equal(await controller.undoPicture(session, frame), 'undid the whole picture');
  for (const [x, y] of [[40, 60], [120, 134], [40, 200], [20, 44]]) assert.equal(program.color(x, y), '#ffffff');
  assert.equal(await controller.undoPicture(session, frame), null);
  await draw();
  await controller.input(session, frame, { type: 'click', x: 167, y: 251, count: 1, control: { name: 'canvas', kind: 'document' } });
  assert.equal(await controller.undoPicture(session, frame), null);
  controller.stop('Done');
});

test('Undo takes back all parts of a picture', async () => {
  const program = paintProgram(), controller = new Controller(program.native, { speed: 'fast', approvals: 'important' });
  await controller.refreshDisplays();
  const session = controller.start('Test', 'Test', 'control'), frame = { id: 'x', time: Date.now(), bounds: program.bounds, foreground: '7', process: 70, display: '1' };
  const draw = async (input) => { session.frame = { ...frame, time: Date.now() }; return controller.runTool(session, 'draw_picture', { frameId: 'x', ...input }); };
  await draw({ area: { x: 0, y: 100, toX: 1000, toY: 1000 }, width: 240, height: 216, pencil: 'Pencil', brush: 'Brush', bucket: 'Fill', shapes: PICTURE.slice(0, 1), more: true });
  await draw({ shapes: PICTURE.slice(1, 2), more: true });
  await draw({ shapes: PICTURE.slice(2) });
  checkPicture(program);
  assert.equal(await controller.undoPicture(session, frame), 'undid the whole picture');
  for (const [x, y] of [[40, 60], [120, 134], [40, 200], [20, 44]]) assert.equal(program.color(x, y), '#ffffff');
  controller.stop('Done');
});

test('Exact forms are told apart from freehand ones', () => {
  const name = (path, filled = true) => figure(flatten(path), filled)?.names[0] ?? null;
  assert.equal(name('M85 50A35 35 0 1 1 15 50A35 35 0 1 1 85 50Z'), 'oval');
  assert.equal(name('M0 0H100V60H0Z'), 'rectangle');
  assert.equal(name('M50 0L100 80H0Z'), 'triangle');
  assert.equal(name('M0 0L60 90H0Z'), 'right triangle');
  assert.equal(name('M50 0L100 50L50 100L0 50Z'), 'diamond');
  assert.equal(name('M0 0L90 40', false), 'line');
  for (const path of ['M0 50A50 50 0 0 1 100 50Z', 'M20 0L100 80H0Z', 'M0 10L50 0L100 10V60H0Z', 'M0 0H100V60H0ZM20 20H40V40H20Z', 'M0 0H4V4H0Z']) assert.equal(name(path), null, path);
  assert.equal(name('M0 0Q50 30 90 0', false), null);
});

test('A picture uses the shapes of the app, and leaves its settings as they were', async () => {
  const program = paintProgram({ own: true });
  const result = await paint(program, [
    { path: 'M20 20H220V200H20Z', color: '#24407a', fill: true },
    { path: 'M170 110A50 50 0 1 1 70 110A50 50 0 1 1 170 110Z', color: '#f2b84b', fill: true },
    { tool: 'Heart', box: { x: 180, y: 30, toX: 210, toY: 60 }, color: '#aa2222', fill: true },
    { tool: 'Cloud', box: { x: 30, y: 30, toX: 60, toY: 60 }, color: '#aa2222', fill: true },
  ]);
  assert.match(result.missing, /Cloud/);
  assert.equal(program.color(120, 134), '#f2b84b');
  assert.equal(program.color(30, 60), '#24407a');
  assert.equal(program.color(195, 60), '#aa2222');
  assert.equal(program.used.stamped, 3);
  assert.equal(program.used.poured, 0);
  assert.deepEqual(program.settings, { Outline: 'Solid color', 'Shape fill': 'No fill' });
});

test('A shape tool that draws something else is taken back, and the shape is drawn by hand', async () => {
  const program = paintProgram({ own: true, broken: true });
  await paint(program, PICTURE);
  checkPicture(program);
});

test('A gradient goes from the first letter to the last', async () => {
  // Every letter is a square with a gap behind it. Each outline is centered on its own middle, as those of Windows are.
  const outline = (text) => [...text].flatMap((letter, index) => { const left = index * 60 - text.length * 30, right = left + 40; return letter === ' ' ? [] : ['M' + left + ' 0L' + right + ' 0L' + right + ' 40L' + left + ' 40Z']; }).join('');
  const program = paintProgram(), request = program.native.request;
  program.native.request = async (method, fields) => method === 'letters' ? { path: outline(fields.text), found: true, name: 'Test' } : request(method, fields);
  await paint(program, [{ text: 'ab c', box: { x: 20, y: 80, toX: 220, toY: 120 }, color: '#aa2222', toColor: '#24407a' }]);
  const seen = [40, 200].map((x) => program.color(x, 140));
  assert.deepEqual(seen, ['#aa2222', '#24407a'], JSON.stringify(seen));
  // The gaps between the letters stay open.
  assert.deepEqual([70, 160].map((x) => program.color(x, 140)), ['#ffffff', '#ffffff']);
});

// Runs the tool as the AI calls it. The bar with the tools is not white.
async function call(program, input, { before = () => {}, second, mix } = {}) {
  const request = program.native.request;
  program.native.request = async (method, fields) => {
    const own = await before(method, fields);
    if (own !== undefined) return own;
    const result = await request(method, fields);
    return method === 'colors' ? result.map((color, index) => fields.points[index].y < 20 ? '#808080' : color) : method === 'swatches' ? [] : result;
  };
  const controller = new Controller(program.native, { speed: 'fast', approvals: 'important' });
  if (mix) controller.mixColor = mix;
  controller.activateWindow = (target, check, activate) => activate();
  await controller.refreshDisplays();
  const session = controller.start('Test', 'Test', 'control');
  const send = (more) => { session.frame = { id: 'x', time: Date.now(), bounds: program.bounds, foreground: '7', process: 70, display: '1' }; return controller.runTool(session, 'draw_picture', { frameId: 'x', ...more }); };
  try {
    const first = (await send(input)).text;
    return second ? [first, (await send(second)).text] : first;
  } finally { controller.stop('Done'); }
}
const SCALE = { area: { x: 0, y: 100, toX: 1000, toY: 1000 }, width: 240, height: 216 }, SQUARE = { path: 'M20 20H220V200H20Z', color: '#24407a', fill: true };

test('a picture without area, scale, and tool names finds them', async () => {
  const program = paintProgram(), [result, next] = await call(program, { shapes: [{ path: 'M0 0H240V216H0Z', color: '#24407a', fill: true }], more: true }, { second: { shapes: [{ path: 'M100 80H140V120H100Z', color: '#aa2222', fill: true }] } });
  assert.equal(result.performed, true);
  assert.match(result.mended.join(), /canvas.*240 by 216/);
  assert.equal(next.mended, undefined, 'The next part goes on with the same canvas and scale');
  assert.equal(program.color(40, 60), '#24407a');
  assert.equal(program.color(120, 130), '#aa2222');
  assert.ok(program.used.poured > 0, 'The fill tool was found by its name');
});

test('without an empty canvas the shapes are kept, so only the area is sent', async () => {
  const program = paintProgram(), request = program.native.request;
  program.native.request = async (method, fields) => method === 'colors' && fields.points.length === 4000 ? fields.points.map(() => '#303030') : request(method, fields);
  const controller = new Controller(program.native, { speed: 'fast', approvals: 'important' });
  await controller.refreshDisplays();
  const session = controller.start('Test', 'Test', 'control');
  const send = (input) => { session.frame = { id: 'x', time: Date.now(), bounds: program.bounds, foreground: '7', process: 70, display: '1' }; return controller.runTool(session, 'draw_picture', { frameId: 'x', ...input }); };
  await assert.rejects(send({ width: 240, height: 216, shapes: [SQUARE] }), /No empty canvas.*All 1 shapes are kept/);
  assert.equal((await send({ area: SCALE.area })).text.shapes, 1);
  controller.stop('Done');
});

test('corrections without a refused picture are drawn as new shapes', async () => {
  const program = paintProgram();
  assert.equal((await call(program, { ...SCALE, fix: [{ shape: 3, as: SQUARE }] })).shapes, 1);
  assert.equal(program.color(120, 134), '#24407a');
});

test('exact colors without a palette are found around the canvas', async () => {
  // The color boxes have no names here, and nobody said where they are.
  const colors = ['#24407a', '#f2b84b', '#aa2222', '#000000', '#00aa00', '#8800aa'];
  const program = paintProgram(), request = program.native.request;
  program.native.request = async (method, fields) => method === 'controls' ? { ...await request(method, fields), controls: (await request(method, fields)).controls.filter(({ name }) => !name.startsWith('#')) } : request(method, fields);
  const squares = colors.map((name, index) => ({ name, kind: 'button', x: 60 + index * 20, y: 0, width: 16, height: 16 }));
  const before = (method, { y, height } = {}) => method === 'swatches' ? y < 10 && height > 8 ? squares : [] : undefined;
  for (const palette of [undefined, { x: 400, y: 900, toX: 500, toY: 950 }]) {
    const result = await call(program, { ...SCALE, palette, shapes: [SQUARE, { ...SQUARE, path: 'M100 80H140V120H100Z', color: '#a02020' }] }, { before });
    assert.deepEqual([result.performed, result.note], [true, undefined]);
    assert.deepEqual([program.color(40, 60), program.color(120, 124)], ['#24407a', '#aa2222']);
  }
  await assert.rejects(call(program, { ...SCALE, shapes: [SQUARE] }, { before: (method) => method === 'swatches' ? [] : undefined }), /No color matches|no color matches.*Nothing was drawn/);
});

test('the window for exact colors is used when nobody named it, and a color it does not take costs only its shape', async () => {
  const program = paintProgram(), request = program.native.request, mixed = [];
  program.native.request = async (method, fields) => {
    const result = await request(method, fields);
    return method === 'controls' ? { ...result, controls: [...result.controls.filter(({ name }) => !name.startsWith('#')), { name: 'Edit colors', kind: 'button', x: 200, y: 0, width: 16, height: 16 }] } : result;
  };
  const mix = async (session, frame, hex, opener) => { mixed.push(hex + ' ' + opener.name); if (hex === '010203') throw new Error('It has no OK button.'); return true; };
  const result = await call(program, { ...SCALE, shapes: [SQUARE, { ...SQUARE, color: '#010203' }] }, { mix });
  assert.deepEqual([result.performed, result.shapes, mixed[0]], [true, 1, '24407a Edit colors']);
  assert.match(result.note, /Shape 2: No color matches/);
});

test('wrong shapes are left out and named, and the others are drawn', async () => {
  const program = paintProgram(), result = await call(program, { ...SCALE, pencil: 'Wrong name', shapes: [SQUARE, { path: 'broken' }, { text: 'Hi' }, { path: 'M100 80H140V120H100Z', color: 'blurple' }] });
  assert.equal(result.shapes, 1);
  assert.match(result.note, /Shape 2: .*Shape 3: a text needs a box.*Shape 4: no color matches “blurple”/);
  assert.equal(program.color(120, 134), '#24407a');
  await assert.rejects(call(paintProgram(), { ...SCALE, shapes: [{ path: 'broken' }, { text: 'Hi' }] }), /Shape 1: .*Shape 2: .*Nothing was drawn\. All 2 shapes are kept/);
});

test('another window in front for a moment does not end the picture', async () => {
  for (const stays of [false, true]) {
    const program = paintProgram();
    let count = 0, other = false, back = 0;
    const before = (method, fields) => {
      if (method === 'action' && ++count === 9) { other = stays; throw new Error('The focused window changed. Observe again. Nothing was sent.'); }
      if (method === 'findWindows') return [{ handle: '7', process: 70, title: 'Paint', display: '1' }, { handle: '9', process: 99, title: 'Other', display: '1' }];
      if (method === 'state' && other) return { foreground: '9', process: 99, title: 'Other', app: 'other', bounds: program.bounds, display: '1' };
      if (method === 'activate') { other = false; back++; return true; }
    };
    const result = await call(program, { ...SCALE, pencil: 'Pencil', brush: 'Brush', bucket: 'Fill', shapes: PICTURE }, { before });
    assert.deepEqual([result.performed, result.shapes, back > 0], [true, 3, stays]);
    checkPicture(program);
  }
  // A window that always comes back is not fought.
  await assert.rejects(call(paintProgram(), { ...SCALE, shapes: PICTURE }, { before: (method) => { if (method === 'action') throw new Error('The focused window changed. Observe again. Nothing was sent.'); } }), /0 of 3 shapes are finished/);
});

test('a refused picture is kept, and only what was wrong is sent again', () => {
  const { sketched } = require('../src/controller.cjs'), { desktopTools } = require('../src/protocol.cjs');
  const area = { x: 0, y: 0, toX: 500, toY: 500 }, shapes = [{ path: 'M0 0H9V9Z' }, { path: 'broken' }, { text: 'Hi' }], session = {};
  assert.throws(() => sketched(session, { fix: [{ shape: 1 }] }), /No refused picture/);
  session.sketch = sketched(session, { area, width: 100, height: 100, shapes, mixer: 'Wrong' });
  const input = desktopTools.draw_picture.schema.parse({ frameId: '00000000-0000-4000-8000-000000000000', mixer: 'Edit colors', fix: [{ shape: 2, as: { path: 'M1 1H5V5Z' } }, { shape: 3 }] });
  const fixed = sketched(session, input);
  assert.deepEqual(fixed.shapes, [{ path: 'M0 0H9V9Z' }, { path: 'M1 1H5V5Z' }]);
  assert.deepEqual([fixed.mixer, fixed.width, fixed.fix], ['Edit colors', 100, undefined]);
  assert.throws(() => sketched(session, { fix: [{ shape: 4 }] }), /only 3 shapes/);
});
