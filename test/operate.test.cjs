const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { NativeDesktop } = require('../src/native.cjs');
const { Behind } = require('../src/behind.cjs');
const { DesktopPlan } = require('../src/desktop-plan.cjs');

const operate = (plan, ...rest) => DesktopPlan.prototype.operate.call(plan, ...rest);

const root = path.resolve(__dirname, '..'), helper = path.join(root, 'build', 'WormDiveNative.exe');

// A real window beside the screen that never comes to the front, so the mouse and the keyboard of whoever uses this PC stay theirs.
test('controls are used directly, without the mouse and without the window in front', { skip: process.platform !== 'win32' || !fs.existsSync(helper) }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-controls-')), program = path.join(folder, 'controls.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Core.dll', '/out:' + program, path.join(root, 'test', 'fixtures', 'controls-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const world = spawn(program, { windowsHide: true }), native = new NativeDesktop(helper), heard = [];
  t.after(async () => { native.close(); world.kill(); await once(world, 'exit').catch(() => {}); fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  world.stdout.setEncoding('utf8').on('data', (text) => heard.push(...text.trim().split(/\r?\n/)));
  const until = async (words) => { for (let i = 0; i < 100 && !heard.includes(words) && !heard.some((line) => line.startsWith(words + ' ')); i++) await delay(50); return heard.find((line) => line === words || line.startsWith(words + ' ')); };
  const [, window, x, y, second, ...places] = (await until('ready')).split(' ');
  const at = (name) => { const [x, y, width, height] = places[['Gray', 'Notifications', 'Language', 'Ask'].indexOf(name)].split(',').map(Number); return { name, x, y, width, height }; };
  native.arm(1, true);
  // Somebody may be using this PC right now, and then it waits for them, as it should.
  // Asked for in the way that a plan does it, so that nothing it sends along can get in the way of the answer.
  const use = async ({ how, name, x, y, width, height, ...fields }) => {
    const control = { name, x, y, width, height };
    for (let i = 0; ; i++) {
      try { return await operate({ native }, { generation: 1 }, { control: { ...control, id: 'numbered by the app' }, seen: { foreground: window } }, { how, window, ...fields }); }
      catch (error) { if (i > 40 || !/Paused for user input/.test(error.message)) throw error; await delay(700); }
    }
  };
  const save = { name: 'Save', width: 80, height: 30 };
  // Two have the same name, and the place tells them apart.
  assert.equal((await use({ how: 'press', ...save, x: +x, y: +y })).sent, true);
  assert.ok(await until('saved'));
  await use({ how: 'press', ...save, x: +second, y: +y });
  assert.ok(await until('saved other'));
  assert.equal((await use({ how: 'press', ...at('Gray') })).offered, false);
  assert.equal((await use({ how: 'press', ...at('Gray'), name: 'Nothing like this' })).offered, false);
  // It is switched to what is wanted, and left alone when it is that way.
  assert.deepEqual(await use({ how: 'switch', ...at('Notifications'), on: true }), { offered: true, sent: true, on: true });
  assert.deepEqual(await use({ how: 'switch', ...at('Notifications'), on: true }), { offered: true, sent: false, on: true });
  // The whole name beats one that only begins like it.
  assert.equal((await use({ how: 'choose', ...at('Language'), option: 'french' })).chosen, 'French');
  assert.ok(await until('language French'));
  const none = await use({ how: 'choose', ...at('Language'), option: 'Klingon' });
  assert.equal(none.sent, false);
  assert.ok(none.options.includes('German'));
  // A slider tells where it was and where it is, so that nobody has to believe that it moved.
  const level = async (fields) => { for (let i = 0; ; i++) try { return await native.request('setValue', { window, name: 'Size', generation: 1, ...fields }); } catch (error) { if (i > 40 || !/Paused for user input/.test(error.message)) throw error; await delay(700); } };
  const rounded = ({ percent, before }) => [Math.round(percent), Math.round(before)];
  assert.deepEqual(rounded(await level({})), [10, 10]);
  assert.deepEqual(rounded(await level({ percent: 60 })), [60, 10]);
  assert.deepEqual(rounded(await level({})), [60, 60]);
  assert.equal(await native.request('setValue', { window, name: 'Nothing like this', generation: 1 }), false);
  // A button that opens a dialog does not hold WormDive up.
  const began = Date.now();
  assert.equal((await use({ how: 'press', ...at('Ask') })).sent, true);
  assert.ok(Date.now() - began < 8000 && await until('asked'));
  await delay(2500);
  const table = await native.request('table', { window, from: 0 });
  assert.deepEqual(table.columns, ['Name', 'Town']);
  assert.equal(table.rows, 60);
  assert.deepEqual(table.lines.at(-1), ['Person 60', 'Rome']);
  // Work in the background: no task has the mouse and the keyboard, and everything still goes through the app itself.
  native.arm(2, false);
  const behind = new Behind({ native }), log = [], ways = { ask: async () => assert.fail('Nothing here needs a question'), log: (what) => log.push(what) };
  // This one stays out of every list of windows, so that nobody using the PC comes across it.
  behind.windows = async () => [{ handle: window, title: 'Controls', app: 'controls' }];
  await delay(3000);
  const work = async (steps, more = {}) => (await behind.use({}, { window, steps, ...more }, ways)).text;
  const all = await work([{ do: 'write', name: 'Note', text: 'hello' }, { do: 'write', name: 'Note', text: ' there', add: true }, { do: 'switch', name: 'Notifications', on: false }, { do: 'choose', name: 'Language', option: 'German' }, { do: 'set', name: 'Size', percent: 20 }]);
  assert.equal(all.stopped, undefined);
  assert.equal(all.done.length, 5);
  for (const words of ['note hello there', 'notifications False', 'language German']) assert.ok(await until(words), words);
  assert.match((await work([{ do: 'write', name: 'Password', text: 'x' }])).stopped, /does not let anybody|no “Password”/);
  assert.ok(!heard.includes('secret'));
  await assert.rejects(native.request('operate', { window, generation: 1, how: 'press', name: 'Ask' }), /stopped/);
});
