const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { NativeDesktop } = require('../src/native.cjs');

const root = path.resolve(__dirname, '..'), helper = process.env.WORMDIVE_HELPER ?? path.join(root, 'build', 'WormDiveNative.exe');
const WANTED = { skip: process.platform !== 'win32' || !fs.existsSync(helper) ? 'Needs the Windows helper' : !process.env.WORMDIVE_DESKTOP_TESTS && 'Uses the real mouse and keyboard. Set WORMDIVE_DESKTOP_TESTS to run it, and leave the PC alone', timeout: 180_000 };
const floats = (...values) => Buffer.from(Float32Array.from(values).buffer).toString('base64');

// This one uses the real mouse and keyboard, in a window of its own. The made-up Windows of play-mouse.test.cjs cannot show what Windows really sends.
test('real mouse moves, clicks, and keys in a game are recorded, played, and let go', WANTED, async (t) => {
  const koffi = require('koffi'), user32 = koffi.load('user32.dll');
  koffi.struct('MousePoint', { x: 'int32', y: 'int32' });
  const windows = {
    mouse: user32.func('void __stdcall mouse_event(uint32_t flags, int32_t x, int32_t y, uint32_t data, uintptr_t extra)'),
    place: user32.func('int __stdcall SetCursorPos(int x, int y)'), cursor: user32.func('int __stdcall GetCursorPos(_Out_ MousePoint *point)'),
    down: user32.func('int16_t __stdcall GetAsyncKeyState(int key)'), front: user32.func('uintptr_t __stdcall GetForegroundWindow()'),
    bring: user32.func('int __stdcall SetForegroundWindow(uintptr_t window)'), dpi: user32.func('intptr_t __stdcall SetThreadDpiAwarenessContext(intptr_t context)'),
    area: user32.func('int __stdcall GetWindowRect(uintptr_t window, _Out_ int32_t *area)'),
  };
  windows.dpi(-4);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-mouse-')), program = path.join(folder, 'mouse.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + program, path.join(root, 'test', 'fixtures', 'mouse-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const native = new NativeDesktop(helper), started = {};
  windows.cursor(started);
  let world;
  t.after(async () => {
    native.close();
    for (const [key, flag] of [[1, 4], [2, 16], [4, 64]]) if (windows.down(key) < 0) windows.mouse(flag, 0, 0, 0, 0);
    if (world) { world.kill(); await once(world, 'exit').catch(() => {}); }
    windows.place(started.x, started.y);
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  // Somebody who uses this PC right now is not disturbed.
  await native.request('displays');
  await delay(3000);
  if (await native.request('idle', { any: true }) < 3000) return t.skip('Somebody is using this PC.');

  const heard = [];
  world = spawn(program);
  world.stdout.setEncoding('utf8').on('data', (text) => heard.push(...text.trim().split(/\r?\n/)));
  const until = async (fits, what) => { for (let i = 0; i < 150; i++) { const line = heard.find(fits); if (line) return line; await delay(20); } assert.fail('Nothing heard of: ' + what + '. Heard: ' + heard.slice(-20).join(' | ')); };
  const tell = async (what) => { heard.length = 0; world.stdin.write(what + '\n'); await until((line) => line === 'did ' + what, what); await delay(60); heard.length = 0; };
  const window = (await until((line) => line.startsWith('ready'), 'ready')).split(' ')[1];
  const box = [0, 0, 0, 0]; windows.area(Number(window), box);
  const [left, top, right, bottom] = box, middle = { x: (left + right) >> 1, y: (top + bottom) >> 1 };
  const focus = async () => {
    windows.bring(Number(window));
    await delay(150);
    if (String(windows.front()) !== window) { windows.place(middle.x, middle.y); windows.mouse(2, 0, 0, 0, 0); windows.mouse(4, 0, 0, 0, 0); await delay(200); }
    assert.equal(String(windows.front()), window, 'The test window is not in front.');
  };
  await focus();

  const display = (await native.request('displays')).find(({ bounds: b }) => middle.x >= b.x && middle.x < b.x + b.width && middle.y >= b.y && middle.y < b.y + b.height), { bounds } = display;
  const across = (x) => Math.round((x - bounds.x) * 1000 / (bounds.width - 1)), along = (y) => Math.round((y - bounds.y) * 1000 / (bounds.height - 1));
  const shape = { columns: 8, rows: 8 }, area = { x: across(left), y: along(top), toX: across(right - 1), toY: along(bottom - 1) };
  let generation = 0;
  // The input of the test itself counts as a person, so it has to be over for a while.
  const ready = async () => { await delay(900); await focus(); native.arm(++generation, true); return { generation, foreground: window, display: display.id, bounds, protectedWindows: [], area }; };
  const glance = (fields, more) => native.request('glance', { ...fields, ...shape, keys: ['W'], clicks: true, mouseCapture: true, ...more });
  // What a person does is given in small steps, as a real mouse sends it.
  const hand = async (x, y, steps = 5) => { for (let i = 0; i < steps; i++) { windows.mouse(1, x, y, 0, 0); await delay(4); } };
  const near = (value, wanted, far, what) => assert.ok(value !== null && Math.abs(value - wanted) <= far, what + ': ' + value + ' and not ' + wanted);
  const nothingDown = async (what) => { await delay(60); for (const [key, name] of [[1, 'left'], [2, 'right'], [4, 'middle'], [0x57, 'W'], [0x10, 'Shift']]) assert.ok(windows.down(key) >= 0, name + ' is still down after ' + what); };

  // ---- Recording a person ----
  for (const mode of ['hidden', 'putback']) {
    await tell(mode);
    const fields = await ready();
    assert.equal((await glance(fields)).mouse.raw, true, 'Windows gives no raw counts');
    // A few looks show how the cursor follows.
    for (let i = 0; i < 3; i++) { await hand(12, 4); await delay(20); await glance(fields); }
    await hand(6, -3); await delay(20);
    const { mouse } = await glance(fields);
    assert.deepEqual([mouse.dx, mouse.dy], [30, -15], mode);
    assert.equal(mouse.x >= 0, mode === 'putback');
  }
  await tell('free');
  let fields = await ready();
  windows.place(middle.x, middle.y);
  await glance(fields);
  const before = {}, after = {};
  windows.cursor(before); await hand(8, 0); windows.cursor(after);
  let seen = await glance(fields);
  assert.equal(seen.mouse.dx, after.x - before.x);
  windows.mouse(2, 0, 0, 0, 0); windows.mouse(4, 0, 0, 0, 0);
  await delay(15);
  seen = await glance(fields);
  assert.deepEqual(seen.mouse.buttons, ['left'], 'A short click between two looks');
  near(seen.click.x, (after.x - left) * 1000 / (right - left), 3, 'Where it was');
  assert.deepEqual((await glance(fields)).mouse.buttons, []);
  // Counts come again after a rest, in which the helper does not listen to the mouse.
  await delay(1800);
  await glance(fields); await hand(5, 0);
  assert.equal((await glance(fields)).mouse.raw, true);
  // Another window is never recorded.
  await tell('aside');
  await hand(5, 0);
  seen = await glance(fields);
  assert.deepEqual([seen.held, seen.mouse, seen.click], [null, null, null]);
  await tell('close aside');

  // ---- Playing ----
  // The weights are nothing, so every picture leads to the second move.
  const cells = shape.columns * shape.rows, net = { sizes: [cells, 2], layers: [{ weights: floats(...Array(cells * 2).fill(0)), biases: floats(0, 1) }] };
  const play = (fields, move, more) => native.request('play', { ...fields, ...shape, frames: 1, rate: 30, base: Buffer.alloc(cells).toString('base64'), net, moves: [[], { keys: [], dx: 0, dy: 0, buttons: [], ...move }], duration: 300, record: true, ...more });
  const sum = () => heard.filter((line) => line.startsWith('raw')).reduce((all, line) => { const [, x, y] = line.split(' ').map(Number); return [all[0] + x, all[1] + y]; }, [0, 0]);

  await tell('hidden');
  fields = await ready(); heard.length = 0;
  let round = await play(fields, { dx: 10, dy: -4 });
  await delay(100);
  assert.equal(round.ended, 'time');
  let [x, y] = sum();
  near(x, round.ticks * 10, 10, 'Counts to the right'); near(y, round.ticks * -4, 4, 'Counts up');

  // Recorded while it plays, and counted once.
  fields = await ready(); heard.length = 0;
  let recorded = 0, going = true;
  const watching = (async () => { while (going) { recorded += (await glance(fields, { recordInjected: true })).mouse?.dx ?? 0; await delay(20); } recorded += (await glance(fields, { recordInjected: true })).mouse?.dx ?? 0; })();
  await play(fields, { dx: 10 }); going = false; await watching; await delay(50);
  near(recorded, sum()[0], 12, 'Its own counts in a recording');

  await tell('putback');
  fields = await ready(); heard.length = 0;
  round = await play(fields, { dx: 12 }, { duration: 600 });
  await delay(100);
  assert.ok(sum()[0] > round.ticks * 12 * 0.6, 'A cursor that is put back is not moved by counts: ' + sum()[0] + ' in ' + round.ticks);

  await tell('free');
  fields = await ready(); windows.place(left + 60, middle.y); await delay(900); heard.length = 0;
  round = await play(fields, { dx: 6 });
  const end = {}; windows.cursor(end);
  near(end.x, left + 60 + round.ticks * 6, 8, 'Exact pixels'); assert.equal(end.y, middle.y);

  // Keys, a movement, and a button together. It is a drag, because every decision holds the button.
  windows.place(left + 60, middle.y);
  fields = await ready(); heard.length = 0;
  round = await play(fields, { keys: ['W', 'ShiftKey'], dx: 6, buttons: ['left'] });
  await nothingDown('a round');
  await until((line) => line === 'up Left', 'the button that is let go'); await until((line) => line === 'keyup W', 'the key that is let go');
  assert.equal(heard.filter((line) => line.startsWith('down Left')).length, 1, 'One drag');
  assert.ok(heard.indexOf('key W') >= 0 && heard.indexOf('up Left') < heard.indexOf('keyup W'));
  near(Number(heard.find((line) => line.startsWith('down Left')).split(' ')[2]), left + 66, 2, 'The button goes down where the first move ends');

  // A pointer beside the game comes in by itself.
  windows.place(left - 60, middle.y);
  fields = await ready(); windows.place(left - 60, middle.y); await delay(900);
  round = await play(fields, { dx: 3, buttons: ['right'] });
  assert.equal(round.ended, 'time', round.reason);
  await nothingDown('a pointer that began outside');

  // ---- Every other way to end ----
  const ends = {
    'another window': { act: () => world.stdin.write('aside\n'), ended: 'window', after: () => tell('close aside') },
    'a game that moves': { act: () => world.stdin.write('shift\n'), ended: 'window', after: () => tell('back') },
    'the user': { act: () => hand(15, 0, 2), ended: 'stopped' },
    'a stop': { act: () => native.arm(++generation, false), ended: 'stopped' },
  };
  for (const [what, { act, ended, after }] of Object.entries(ends)) {
    windows.place(middle.x, middle.y);
    fields = await ready(); heard.length = 0;
    const playing = play(fields, { keys: ['W'], dx: 2, buttons: ['left'] }, { duration: 5000 });
    await until((line) => line.startsWith('down Left'), 'the button that goes down');
    await delay(150);
    await act();
    const result = await playing;
    assert.equal(result.ended, ended, what + ': ' + result.reason);
    assert.ok(result.ticks >= 3 && Buffer.from(result.moves, 'base64').length >= 3, 'What was recorded is kept after ' + what);
    await nothingDown(what);
    assert.ok(!heard.includes('aside down') && !heard.includes('aside key'), 'Nothing is pressed in another window');
    await after?.();
  }

  // The app goes away in the middle of a round.
  windows.place(middle.x, middle.y);
  fields = await ready(); heard.length = 0;
  play(fields, { keys: ['W'], dx: 2, buttons: ['left'] }, { duration: 5000 }).catch(() => {});
  await until((line) => line.startsWith('down Left'), 'the button that goes down');
  const { child } = native; native.closing = true;
  child.stdin.end();
  await once(child, 'exit');
  await nothingDown('the end of the app');
});
