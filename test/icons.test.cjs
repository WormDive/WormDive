const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, readFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { Controller } = require('../src/controller.cjs');
const { IconSense } = require('../src/icon-sense.cjs');
const { Icons, cleaned } = require('../src/icons.cjs');
const { look, SIDE } = require('../src/icon-look.js');

const sense = new IconSense();
// Icons from sets that were kept out of the training: gray pictures of 28 × 28 points, dark on light.
const PICTURES = JSON.parse(readFileSync(path.join(__dirname, 'fixtures', 'icons.json'), 'utf8'));
const piece = (name, x, y, { back = [40, 42, 48], front = [220, 221, 225], edge = 6 } = {}) => {
  const gray = Buffer.from(PICTURES[name], 'base64'), side = Math.sqrt(gray.length), size = side + edge * 2, out = Buffer.alloc(size * size * 3);
  for (let i = 0; i < size * size; i++) {
    const u = i % size - edge, v = Math.floor(i / size) - edge, share = u < 0 || v < 0 || u >= side || v >= side ? 0 : gray[v * side + u] / 255;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = back[c] + (front[c] - back[c]) * share;
  }
  return { x, y, width: size, height: size, data: out.toString('base64') };
};
const bare = ({ x, y, width, height }, more) => ({ kind: 'button', name: '', id: '', x, y, width, height, hidden: false, on: null, ...more });

// An app with these pieces in its picture. described: which of them it tells about, without a name.
function app({ pieces = [], described = pieces, named = [], colors = [], name = 'chatter', tips = {}, file } = {}) {
  const calls = [], bounds = { x: 0, y: 0, width: 1000, height: 1000 }, state = { foreground: '9', process: 4, own: false, here: true, title: 'Window', app: name, display: 'main', bounds };
  let pointer = null;
  const native = Object.assign(new EventEmitter(), { arm() {}, request: async (method, input = {}) => {
    calls.push({ method, input });
    if (method === 'icons') return { items: input.colors ? colors : input.boxes ? pieces.filter((one) => input.boxes.some(([x, y]) => x === one.x && y === one.y)) : pieces };
    if (method === 'controls') return { ...state, controls: named, rest: described.map((one) => bare(one)), text: '' };
    if (method === 'state') return { ...state };
    if (['browsers', 'findWindows', 'apps'].includes(method)) return [];
    if (method === 'action' && input.action.type === 'move') pointer = pieces.find((one) => Math.abs(one.x + one.width / 2 - input.action.x) < 5);
    if (method === 'tip') return tips[pieces.indexOf(pointer)] ?? null;
    return method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : true;
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'never' }), { display: 'main', pump: async () => {} }), { plan } = controller;
  plan.icons = new Icons({ native, sense, file: file ?? path.join(os.tmpdir(), 'wormdive-no-icons-' + process.pid + '.json') });
  plan.installed = [];
  return { plan, controller, calls, clicks: () => calls.filter(({ method, input }) => method === 'action' && input.action.type === 'click').map(({ input }) => [Math.round(input.action.x), Math.round(input.action.y)]) };
}
const meant = async (plan, text) => {
  const found = (await plan.meantHere(text))?.found;
  return !found ? null : found.probe ? 'probe' : found.several ? 'several' : (found.already ? 'already ' : '') + (found.control.name || found.control.called || found.control.looks);
};

test('icons from sets it never saw are recognized, in light and dark and in a colored button', () => {
  const known = Object.keys(PICTURES).filter((name) => !name.startsWith('unusual'));
  let right = 0, wrong = 0;
  for (const name of known) for (const colors of [{}, { back: [255, 255, 255], front: [60, 60, 60] }, { back: [30, 90, 220], front: [255, 255, 255], edge: 9 }]) {
    const { data, width, height } = piece(name, 0, 0, colors), [best] = sense.see(Buffer.from(data, 'base64'), width, height).guesses;
    if (best.sure < 0.75 || best.label === 'other') continue;
    if (best.label === name) right++; else wrong++;
  }
  assert.ok(right >= known.length * 3 * 0.8, right + ' right');
  assert.ok(wrong <= 3, wrong + ' wrong');
});

test('an empty place, one color, and noise are no icon', () => {
  const flat = Buffer.alloc(30 * 30 * 3, 90), seen = sense.see(flat, 30, 30);
  assert.deepEqual([seen.view, seen.solid.map(Math.round)], [null, [90, 90, 90]]);
  assert.equal(look(flat, 3, 3), null);
  for (let seed = 1; seed < 12; seed++) {
    const noise = Buffer.from({ length: 30 * 30 * 3 }, (_, i) => (Math.sin(i * seed * 12.9898) * 43758.5453 % 1 + 1) % 1 * 255), found = sense.see(noise, 30, 30);
    assert.ok(!found.view || found.view.length === SIDE * SIDE && (found.guesses[0].label === 'other' || found.guesses[0].sure < 0.88), 'noise ' + seed);
  }
});

test('buttons without a name are found by what their icon shows', async () => {
  const pieces = [piece('microphone', 100, 900), piece('settings', 150, 900), piece('delete', 700, 40), piece('search', 800, 40)], { plan, calls } = app({ pieces });
  for (const [text, name] of [['mute me', 'microphone'], ['turn off my mic', 'microphone'], ['click the gear', 'settings'], ['open the settings', 'settings'], ['hit the trash can', 'delete'], ['click the magnifying glass', 'search'], ['unmute me', 'already microphone']])
    assert.equal(await meant(plan, text), name, text);
  for (const text of ['click the heart', 'what does the trash can do?', 'delete my account']) assert.ok([null, 'probe'].includes(await meant(plan, text)), text);
  // The app itself was asked first, and one picture was enough for all of them.
  assert.equal(calls.find(({ method }) => ['controls', 'icons'].includes(method)).method, 'controls');
  const crossed = app({ pieces: [piece('microphone off', 100, 900)] });
  assert.equal(await meant(crossed.plan, 'mute me'), 'already microphone');
  assert.equal(await meant(crossed.plan, 'unmute me'), 'microphone');
});

test('an app that describes nothing is searched by its picture, and a web page only for a click', async () => {
  const pieces = [piece('microphone', 100, 900), piece('settings', 150, 900)];
  assert.equal(await meant(app({ pieces, described: [] }).plan, 'open the settings'), 'settings');
  assert.equal(await meant(app({ pieces, described: [], name: 'chrome' }).plan, 'open the settings'), null);
  assert.equal(await meant(app({ pieces, described: [], name: 'chrome' }).plan, 'click the settings icon'), 'settings');
});

test('a color of a palette is chosen by its color', async () => {
  const square = (color, i) => ({ x: 100 + i * 22, y: 50, width: 16, height: 16, color });
  const colors = [[0, 0, 0], [127, 127, 127], [136, 0, 21], [237, 28, 36], [255, 127, 39], [255, 242, 0], [34, 177, 76], [63, 72, 204]].map(square), { plan } = app({ colors });
  for (const [text, x] of [['select red', 166], ['pick the dark red color', 144], ['choose the color green', 232], ['click the yellow one', 210]]) assert.equal((await plan.meantHere(text))?.found.control.x, x, text);
  assert.equal(await meant(plan, 'paint it red'), null);
  // A few colored things are no palette.
  assert.equal(await meant(app({ colors: colors.slice(0, 4) }).plan, 'select red'), null);
});

test('what the AI calls a button is known the next time, also after a restart, and a wrong one is dropped', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-icons-')), file = path.join(folder, 'icons.json');
  try {
    const pieces = [piece('unusual', 300, 300), piece('settings', 150, 900)], { plan } = app({ pieces, file }), seen = { foreground: '9', app: 'chatter' };
    const one = await plan.icons.at(seen, [320, 320], null), other = await plan.icons.at(seen, [170, 920], null);
    assert.ok(plan.icons.learn('chatter', other, 'Soundboard'));
    assert.ok(plan.icons.learn('chatter', one, 'the Soundboard button'));
    assert.equal(await meant(plan, 'open the soundboard'), 'Soundboard');
    await plan.icons.write();
    const again = app({ pieces, file });
    assert.equal(await meant(again.plan, 'open the soundboard'), 'Soundboard');
    assert.equal(await meant(again.plan, 'open the settings'), 'settings');
    assert.equal(await meant(app({ pieces, file, name: 'other' }).plan, 'click the soundboard'), 'probe');
    await again.plan.icons.clear();
    assert.equal(readFileSync(file, 'utf8'), '{}');
  } finally { rmSync(folder, { recursive: true, force: true }); }
  for (const text of ['', 'x', 'sam@example.com', 'Order 123456', 'C:\\Users', 'a very long name that nobody would ever give to a button']) assert.equal(cleaned(text), null, text);
  assert.equal(cleaned('the Mute button'), 'Mute');
});

test('the tip of a button that nobody knows is read once, and then it is clicked', async () => {
  const pieces = [piece('unusual', 300, 300), piece('unusual two', 400, 300)], { plan, controller, clicks, calls } = app({ pieces, tips: { 0: 'Mixer', 1: 'Soundboard' } });
  const session = controller.start('Test', 'x', 'control');
  assert.equal(await meant(plan, 'click the soundboard'), 'probe');
  assert.match(await plan.use(session, { request: 'click the soundboard', seconds: 0 }), /clicked “Soundboard”/);
  assert.deepEqual(clicks(), [[420, 320]]);
  const moves = calls.filter(({ method, input }) => method === 'action' && input.action.type === 'move').length;
  assert.equal(await meant(plan, 'click the mixer'), 'Mixer');
  assert.equal(moves, 2);
  controller.stop('Done');
});
