const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { NativeDesktop } = require('../src/native.cjs');

const root = path.resolve(__dirname, '..'), helper = path.join(root, 'build', 'WormDiveNative.exe');

// A window beside the screen that never comes to the front. The mouse and the keyboard are not used.
test('slow controls are used once, and only the one that was meant', { skip: process.platform !== 'win32' || !fs.existsSync(helper) }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-slow-')), program = path.join(folder, 'slow.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Core.dll', '/out:' + program, path.join(root, 'test', 'fixtures', 'slow-controls.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const world = spawn(program, { windowsHide: true }), native = new NativeDesktop(helper), heard = [];
  t.after(async () => { native.close(); world.kill(); await once(world, 'exit').catch(() => {}); fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  world.stdout.setEncoding('utf8').on('data', (text) => heard.push(...text.trim().split(/\r?\n/)));
  const until = async (words) => { for (let i = 0; i < 100 && !heard.some((line) => line.startsWith(words)); i++) await delay(50); return heard.find((line) => line.startsWith(words)); };
  const [, window, ...places] = (await until('ready')).split(' ');
  const at = (name) => { const [x, y, width, height] = places[['Late', 'Sleepy', 'Next', 'With these'].indexOf(name)].split(',').map(Number); return { name, x, y, width, height }; };
  native.arm(1, true);
  // Somebody may be using this PC right now, and then it waits for them, as it should.
  const use = async (fields) => {
    for (let i = 0; ; i++) {
      try { return await native.request('operate', { window, generation: 1, ...fields }); }
      catch (error) { if (i > 40 || !/Paused for user input/.test(error.message)) throw error; await delay(700); }
    }
  };
  await t.test('a switch that shows its state late is turned once', async () => {
    const used = await use({ how: 'switch', ...at('Late'), on: true });
    await delay(700);
    assert.equal(heard.filter((line) => line === 'turned').length, 1);
    assert.equal(used.on, true);
    assert.equal(heard.findLast((line) => line.startsWith('late ')), 'late True');
  });
  await t.test('another button that took its place is not pressed', async () => {
    await use({ how: 'press', ...at('Next'), control: 'next' });
    await delay(200);
    assert.equal(heard.includes('installed'), false);
  });
  await t.test('an entry that only begins like the words is told before it is chosen', async () => {
    const used = await use({ how: 'choose', ...at('With these'), option: 'Remove' });
    assert.deepEqual([used.sent, used.like], [false, 'Remove permanently']);
    assert.equal(heard.some((line) => line.startsWith('chose')), false);
    assert.equal((await use({ how: 'choose', ...at('With these'), option: used.like })).chosen, 'Remove permanently');
    assert.ok(await until('chose Remove permanently'));
  });
  await t.test('what was given up is not pressed later', async () => {
    world.stdin.write('tired\n');
    assert.ok(await until('tired'));
    const used = await use({ how: 'press', ...at('Sleepy') });
    await delay(3000);
    assert.equal(heard.includes('pressed'), !!used.sent, 'It says that nothing was sent, and then it was pressed');
  });
  await t.test('a plan can go on after it was held up, because nothing was sent', async () => {
    native.arm(2, false);
    await assert.rejects(native.request('operate', { window, generation: 1, how: 'press', ...at('Sleepy') }), /stopped\. Nothing was sent/);
  });
});
