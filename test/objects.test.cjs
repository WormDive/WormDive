const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const sense = require('../src/ui/object-sense.js');
const { Objects } = require('../src/objects.cjs');
const { desktopTools } = require('../src/protocol.cjs');

const WIDTH = 24 * sense.SIDE, HEIGHT = 14 * sense.SIDE;
// A pretend model: each kind of thing points in a direction of its own, with some noise.
function scene(things, seed = 1) {
  let value = seed;
  const random = () => (value = (value * 16807) % 2147483647) / 2147483647;
  const pixels = new Uint8Array(WIDTH * HEIGHT * 3), deep = new Float32Array(24 * 14 * sense.DEEP);
  for (let y = 0; y < 14; y++) for (let x = 0; x < 24; x++) {
    const thing = things.find((one) => x >= one.x && x < one.x + 3 && y >= one.y && y < one.y + 3), square = y * 24 + x;
    for (let i = 0; i < sense.DEEP; i++) deep[square * sense.DEEP + i] = (random() - 0.5) * 0.4;
    deep[square * sense.DEEP + (thing ? thing.kind : 0)] += 3;
    const color = thing?.color ?? [90, 120, 70];
    for (let b = 0; b < sense.SIDE; b++) for (let a = 0; a < sense.SIDE; a++) pixels.set(color, ((y * sense.SIDE + b) * WIDTH + x * sense.SIDE + a) * 3);
  }
  return sense.describe({ pixels, width: WIDTH, height: HEIGHT, deep });
}
const RED = [200, 30, 30], BLUE = [30, 60, 210];
const boxOf = ({ x, y }) => ({ left: x / 24, top: y / 14, right: (x + 3) / 24, bottom: (y + 3) / 14 });

test('an object learned from one box is found elsewhere, and nothing else is taken for it', () => {
  const first = { kind: 5, x: 3, y: 4, color: RED }, other = { kind: 9, x: 12, y: 8, color: BLUE };
  const view = scene([first, other]);
  const known = [sense.learn('Barrel', [sense.example(view, [boxOf(first)])]), sense.learn('Chest', [sense.example(view, [boxOf(other)])])];
  const found = sense.find(scene([{ ...first, x: 18, y: 2 }, { ...other, x: 6, y: 10 }], 7), known);
  assert.deepEqual(found.map(({ name }) => name).sort(), ['Barrel', 'Chest']);
  const barrel = found.find(({ name }) => name === 'Barrel');
  assert.ok(Math.abs(barrel.x - 19.5 / 24) < 0.02 && Math.abs(barrel.y - 3.5 / 14) < 0.03);
  assert.deepEqual(sense.find(scene([], 9), known), []);
  assert.deepEqual(sense.find(scene([first, other], 3), known, ['Chest']).map(({ name }) => name), ['Chest']);
});

test('the same shape in another color is something else', () => {
  const first = { kind: 5, x: 3, y: 4, color: RED }, known = [sense.learn('Enemy', [sense.example(scene([first]), [boxOf(first)])])];
  assert.equal(sense.find(scene([{ ...first, x: 10 }], 2), known).length, 1);
  assert.equal(sense.find(scene([{ ...first, x: 10, color: BLUE }], 2), known).length, 0);
});

test('a box outside of the picture and an object without an example are refused', () => {
  const view = scene([]);
  assert.throws(() => sense.example(view, [{ left: 2, top: 2, right: 3, bottom: 3 }]), /outside/);
  assert.throws(() => sense.learn('Coin', []), /no example/);
  assert.throws(() => sense.learn('Coin', [sense.example(view, [], [{ left: 0, top: 0, right: 0.5, bottom: 0.5 }])]), /no example/);
});

test('pictures of every shape are looked at with about as many squares', () => {
  for (const [width, height] of [[1920, 1080], [3440, 1440], [1080, 1920], [640, 480]]) {
    const size = sense.sizeFor(width, height, 1296), squares = size.width * size.height / sense.SIDE ** 2;
    assert.ok(size.width % 14 === 0 && size.height % 14 === 0 && Math.abs(squares - 1296) < 80, width + 'x' + height + ' gives ' + squares);
  }
});

async function setup(t, { app = 'Yard Walk', title = 'Yard', installed = true, browsers = [] } = {}) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'wormdive-objects-')), asked = [], sent = [];
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const window = { handle: '7', app, title, process: 1, area: { x: 0, y: 0, width: 1280, height: 720 } };
  const native = { request: async (what, value) => { asked.push(what); return { findWindows: [window], browsers, see: value && { data: 'AAAA', at: 5, area: value.area } }[what]; } };
  const objects = new Objects({ folder: path.join(home, 'objects'), model: home, native, page: async () => ({
    send: (id, what, value) => { sent.push([what, value]); setImmediate(() => objects.answer({ id, value: {
      example: { example: { own: new Int8Array([1, -2]), others: new Int8Array([3]), wrong: new Int8Array(), colors: Array(13).fill(0.1) }, picture: 'data:image/png;base64,AA==' },
      spot: { things: [{ name: 'Coin', sure: 0.8, x: 0.5, y: 0.5 }], took: 10 },
      find: { things: [{ name: 'Coin', sure: 1, x: 0.5, y: 0.25, left: 0.4, top: 0.2, right: 0.6, bottom: 0.3 }], took: 10 },
    }[what] ?? true })); },
    close: () => sent.push(['closed']),
  }) });
  Object.defineProperty(objects.model, 'installed', { get: () => installed });
  await fs.mkdir(path.join(home, 'onnx'), { recursive: true });
  await fs.writeFile(path.join(home, 'onnx', 'model.onnx'), 'x');
  t.after(() => objects.dispose());
  return { objects, home, asked, sent };
}

test('what was learned about a game stays', async (t) => {
  const { objects, home, sent } = await setup(t);
  const { game } = await objects.allow('7');
  await objects.learn(game, { name: 'Coin', image: Buffer.from('x'), area: {}, boxes: [{}] });
  const again = await objects.allow('7');
  await objects.learn(again.game, { name: 'coin', image: Buffer.from('x'), area: {}, boxes: [{}] });
  assert.deepEqual(objects.view().games.map(({ name, objects: known }) => [name, known.map((one) => [one.name, one.examples])]), [['Yard', [['Coin', 2]]]]);
  assert.deepEqual(['grab the coins!', 'Where is the COIN?', 'open Coinbase'].map((said) => objects.mentioned(said)), [true, true, false]);
  const { game: now } = await objects.allow('7');
  assert.deepEqual(objects.named(now, ['COIN']), ['Coin']);
  assert.throws(() => objects.named(now, ['Dragon']), /Known: Coin/);
  const area = { x: 100, y: 0, width: 640, height: 360 }, found = await objects.find(now, ['Coin'], { display: '1', foreground: '7', generation: 1, window: { width: 1280, height: 720 } }, area);
  assert.deepEqual([found.at, found.things[0].x, found.things[0].y], [5, 420, 90]);
  assert.deepEqual([...sent.find(([what]) => what === 'use')[1].objects[0].examples[0].own], [1, -2]);
  const later = new Objects({ folder: path.join(home, 'objects'), model: home, native: objects.native });
  await later.load();
  assert.equal(later.view().games[0].objects[0].examples, 2);
  await later.forget(later.view().games[0].id, 'Coin');
  assert.deepEqual([later.view().games, await fs.readdir(path.join(home, 'objects'))], [[], []]);
});

test('games in a browser are told apart by their title, and a missing model is explained first', async (t) => {
  const { objects } = await setup(t, { app: 'Browser', title: 'Snake', browsers: [{ name: 'Browser' }] });
  assert.equal((await objects.gameOf('7')).game.title, 'Snake');
  await assert.rejects((await setup(t, { installed: false })).objects.allow('7'), /download it .* 89 MB/);
});

test('rules can name an object, and boxes have to be complete', () => {
  const rule = { when: 'object_appears', object: 'Coin', do: 'click', x: 0, y: 0, toX: 1000, toY: 1000 };
  assert.ok(desktopTools.react.schema.safeParse({ frameId: '4d31ccd6-61d6-4fa5-a1be-f66e2a736c0a', seconds: 3, rules: [rule] }).success);
  assert.ok(!desktopTools.learn_object.schema.safeParse({ frameId: '4d31ccd6-61d6-4fa5-a1be-f66e2a736c0a', name: 'Coin', boxes: [{ x: 1, y: 1, toX: 5 }] }).success);
});

test('the watcher sees one object in a picture of the window', async (t) => {
  const { objects, sent } = await setup(t);
  const { game } = await objects.allow('7');
  await objects.learn(game, { name: 'Coin', image: 'AAAA', area: { left: 0, top: 0, right: 1, bottom: 1 }, boxes: [{ left: 0.1, top: 0.1, right: 0.3, bottom: 0.3 }] });
  await assert.rejects(objects.watch('7', 'Dragon'), /Known: Coin/);
  const coin = await objects.watch('7', 'coin');
  assert.equal(coin.name, 'Coin');
  assert.deepEqual(await coin.look('AAAA'), [{ name: 'Coin', sure: 0.8 }]);
  await coin.look('AAAA');
  // What is known of the game is handed over only once.
  assert.equal(sent.filter(([what]) => what === 'use').length, 1);
  await objects.forget(objects.view().games[0].id, 'Coin');
  await assert.rejects(coin.look('AAAA'), /not known any more/);
});

test('a page that was closed while it opened does not stay behind', async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'wormdive-objects-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  await fs.mkdir(path.join(folder, 'model', 'onnx'), { recursive: true });
  await fs.writeFile(path.join(folder, 'model', 'onnx', 'model.onnx'), 'x');
  const pages = new Set(), slow = [];
  const objects = new Objects({ folder: path.join(folder, 'objects'), model: path.join(folder, 'model'), native: {}, onChange() {}, page: async () => {
    const page = { close: () => pages.delete(page), send: (id) => setImmediate(() => objects.waiting.get(id)?.resolve({})) };
    pages.add(page);
    await new Promise((resolve) => slow.push(resolve));
    return page;
  } });
  const until = async (count) => { while (slow.length < count) await new Promise((resolve) => setTimeout(resolve, 5)); };
  const first = objects.request('look', {});
  await until(1);
  objects.close();
  const second = objects.request('look', {});
  await until(2);
  slow.forEach((go) => go());
  await assert.rejects(first, /stopped/);
  await second;
  assert.equal(pages.size, 1);
  objects.close();
  assert.equal(pages.size, 0);
});
