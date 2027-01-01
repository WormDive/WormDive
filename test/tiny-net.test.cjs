const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { TinyNet, Adam, randomFrom, encode, LIMITS } = require('../src/tiny-net.cjs');
const { NativeDesktop } = require('../src/native.cjs');
const { Trainer, Player, playFields, readModel } = require('../src/trainer.cjs');

const copy = (value) => JSON.parse(JSON.stringify(value));
const helper = process.env.WORMDIVE_HELPER ?? join(__dirname, '..', 'build', 'WormDiveNative.exe');
const HELPER = { skip: process.platform !== 'win32' || !existsSync(helper) ? 'Needs the Windows helper: npm run postinstall' : false };

test('Backward steps agree with measured slopes', () => {
  const random = randomFrom(3), net = new TinyNet([6, 7, 5, 3], random), adam = new Adam(net);
  const input = Float32Array.from({ length: 6 }, () => random() * 2 - 1), aim = [0.4, -0.2, 0.9];
  const error = () => net.forward(input).reduce((sum, value, i) => sum + (value - aim[i]) ** 2 / 2, 0);
  adam.add(input, Float32Array.from(net.forward(input), (value, i) => value - aim[i]));
  let checked = 0;
  net.layers.forEach((layer, n) => [layer.weights, layer.biases].forEach((values, kind) => {
    for (let i = 0; i < values.length; i += 3) {
      const old = values[i];
      values[i] = old + 0.004; const up = error();
      values[i] = old - 0.004; const down = error();
      values[i] = old;
      assert.ok(Math.abs((up - down) / 0.008 - adam.parts[n * 2 + kind].sum[i]) < 2e-3);
      checked++;
    }
  }));
  assert.ok(checked > 30);
});

test('A net learns something that no single layer can', () => {
  const random = randomFrom(1), net = new TinyNet([2, 16, 1], random), adam = new Adam(net, { rate: 0.01 }), input = new Float32Array(2);
  for (let i = 0; i < 6000; i++) {
    input[0] = random() < 0.5 ? -1 : 1; input[1] = random() < 0.5 ? -1 : 1;
    adam.add(input, [net.forward(input)[0] - input[0] * input[1]]);
    if (i % 16 === 15) adam.step();
  }
  for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) assert.ok(Math.abs(net.forward(Float32Array.of(a, b))[0] - a * b) < 0.1);
});

test('A net comes back from its file, exactly or small', () => {
  const random = randomFrom(5), net = new TinyNet([2048, 64, 32, 6], random), input = Float32Array.from({ length: 2048 }, () => random() - 0.5);
  const answer = [...net.forward(input)], text = JSON.stringify(net.toFile());
  assert.deepEqual([...TinyNet.fromFile(JSON.parse(text)).forward(input)], answer);
  const small = JSON.stringify(net.toFile({ encoding: 'int8' }));
  TinyNet.fromFile(JSON.parse(small)).forward(input).forEach((value, i) => assert.ok(Math.abs(value - answer[i]) < 0.05));
  assert.ok(text.length < 750_000 && small.length < 200_000, text.length + ' and ' + small.length);
});

test('Damaged or hostile files are turned down', () => {
  const good = new TinyNet([4, 3, 2]).toFile(), tiny = new TinyNet([4, 3, 2]).toFile({ encoding: 'int8' });
  const floats = (...values) => encode(Float32Array.from(values));
  const bad = [
    null, 'text', [], {}, { ...good, extra: 1 }, { ...good, format: 'other' }, { ...good, version: 2 }, { ...good, encoding: 'eval' },
    { ...good, sizes: [4] }, { ...good, sizes: [4, 3, 3] }, { ...good, sizes: [4, 1e9, 2] }, { ...good, sizes: [4, 2.5, 2] }, { ...good, sizes: [4, '3', 2] }, { ...good, sizes: { length: 3 } },
    { ...good, sizes: [LIMITS.inputs, 256, 2] }, { ...good, layers: good.layers.slice(1) }, { ...good, layers: null },
    { ...good, layers: [{ ...good.layers[0], biases: floats(1, 2) }, good.layers[1]] },
    { ...good, layers: [{ ...good.layers[0], biases: floats(1, NaN, 2) }, good.layers[1]] },
    { ...good, layers: [{ ...good.layers[0], biases: floats(1, Infinity, 2) }, good.layers[1]] },
    { ...good, layers: [{ ...good.layers[0], biases: floats(1, 1e20, 2) }, good.layers[1]] },
    { ...good, layers: [{ ...good.layers[0], biases: '!'.repeat(16) }, good.layers[1]] },
    { ...good, layers: [{ ...good.layers[0], code: 'x' }, good.layers[1]] },
    { ...tiny, layers: [{ ...tiny.layers[0], scale: 0 }, tiny.layers[1]] }, { ...tiny, layers: [{ ...tiny.layers[0], scale: null }, tiny.layers[1]] },
    { ...tiny, layers: [{ ...tiny.layers[0], scale: 1e30 }, tiny.layers[1]] },
  ];
  assert.ok(TinyNet.fromFile(copy(good)) && TinyNet.fromFile(copy(tiny)));
  bad.forEach((file, i) => assert.throws(() => TinyNet.fromFile(file === null ? null : copy(file)), Error, 'File ' + i));
});

// Only playCheck is sent, which neither looks at the screen nor presses anything.
test('The helper answers exactly like the net here, and refuses keys that are not for games', HELPER, async (t) => {
  const native = new NativeDesktop(helper);
  t.after(() => native.close());
  const random = randomFrom(11);
  for (const [columns, rows, frames, hidden] of [[32, 32, 2, [64, 32]], [16, 12, 3, [20]], [5, 4, 1, []]]) {
    const moves = [[], ['Left'], ['Right', 'Space']], cells = columns * rows, count = 40;
    const trainer = new Trainer({ columns, rows, frames, moves, hidden, seed: 7 });
    trainer.base = Uint8Array.from({ length: cells }, () => random() * 256);
    // Mostly the base itself, as in a game where only a few things move.
    const grids = Uint8Array.from({ length: cells * count }, (_, i) => random() < 0.7 ? trainer.base[i % cells] : random() * 256);
    const model = readModel(copy(trainer.model({ encoding: 'float32' }))), player = new Player(model), fields = playFields(model);
    const { outputs, microseconds } = await native.request('playCheck', { ...fields, grids: encode(grids) });
    assert.equal(outputs.length, count);
    for (let i = 0; i < count; i++) {
      player.choose(grids.subarray(i * cells, (i + 1) * cells));
      assert.deepEqual(outputs[i].map(Math.fround), [...player.net.layers.at(-1).values]);
    }
    t.diagnostic([columns, rows, frames].join(' x ') + ': ' + Math.round(microseconds) + ' microseconds a decision in the helper');
    const input = Float32Array.from({ length: cells * frames }, () => random() * 4 - 2);
    const direct = await native.request('playCheck', { net: fields.net, input: encode(input) });
    assert.deepEqual(direct.outputs.map(Math.fround), [...model.net.forward(input)]);
  }
  const fields = playFields(readModel(copy(Object.assign(new Trainer({ columns: 2, rows: 2, moves: [[], ['Up']] }), { base: new Uint8Array(4) }).model()))), grids = encode(new Uint8Array(8));
  assert.ok(await native.request('playCheck', { ...fields, moves: [['ControlKey'], ['Menu']], grids }));
  for (const moves of [[[], ['LWin']], [[], ['RWin']], [[], ['Menu', 'F4']], [[], ['W', 'ControlKey']], [[], ['LControlKey', 'W']], [[], ['left']], [[], ['91']], [[], ['Left', 'Left']], [[], ['A', 'B', 'C', 'D', 'E']], [[]], [[], [5]]])
    await assert.rejects(native.request('playCheck', { ...fields, moves, grids }), /key|move/i, JSON.stringify(moves));
  // Keys together with the mouse. Everything is checked here again, because this is where it is pressed.
  const mixed = (more) => ({ keys: ['W'], dx: 24, dy: -8, buttons: ['left'], ...more }), { dy: _, ...short } = mixed();
  for (const moves of [[[], mixed()], [mixed({ keys: [], dx: 0, dy: 0, buttons: [] }), mixed({ dx: 512, dy: -512, buttons: ['left', 'right', 'middle'] })], [mixed(), mixed({ dx: 25 })], [mixed(), mixed({ buttons: [] })], [mixed(), mixed({ keys: ['W', 'ShiftKey', 'A', 'Space'] })], [[], mixed({ keys: ['ControlKey'], dx: 0, dy: 0, buttons: [] })]])
    assert.ok(await native.request('playCheck', { ...fields, moves, grids }), JSON.stringify(moves));
  for (const wrong of [
    mixed({ dx: 513 }), mixed({ dy: -513 }), mixed({ dx: 1.5 }), mixed({ dx: '24' }), mixed({ dx: null }), mixed({ dx: 1e12 }), short, mixed({ wheel: 1 }), { ...short, wheel: 1 },
    mixed({ buttons: ['left', 'left'] }), mixed({ buttons: ['x1'] }), mixed({ buttons: 'left' }), mixed({ buttons: null }), mixed({ buttons: [1] }), mixed({ buttons: { 0: 'left' } }),
    mixed({ keys: 'W' }), mixed({ keys: null }), mixed({ keys: ['W', 'W'] }), mixed({ keys: ['LWin'] }), mixed({ keys: ['W', 'A', 'S', 'D', 'Space'] }),
    mixed({ keys: ['ControlKey'] }), mixed({ keys: ['Menu'], buttons: [] }), mixed({ keys: ['ControlKey'], dx: 0, dy: 0 }), mixed({ keys: ['ControlKey', 'W'], dx: 0, dy: 0, buttons: [] }),
  ]) await assert.rejects(native.request('playCheck', { ...fields, moves: [[], wrong], grids }), /key|move|shortcut/i, JSON.stringify(wrong));
  for (const moves of [[mixed(), mixed()], [mixed({ keys: ['W', 'A'] }), mixed({ keys: ['A', 'W'] })], [[], mixed({ keys: [], dx: 0, dy: 0, buttons: [] })], [[], 'W'], [[], null], [mixed()]])
    await assert.rejects(native.request('playCheck', { ...fields, moves, grids }), /move/i, JSON.stringify(moves));
  await assert.rejects(native.request('playCheck', { ...fields, net: { ...fields.net, sizes: [8, 256, 2] }, grids }));
  // Without permission to control the PC, neither works.
  const place = { generation: 1, foreground: '0', display: 'none', area: { x: 0, y: 0, toX: 9, toY: 9 } };
  await assert.rejects(native.request('play', { ...fields, ...place, duration: 100 }), /stopped/);
  await assert.rejects(native.request('glance', { ...place, columns: 8, rows: 8 }), /stopped/);
});
