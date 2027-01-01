const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { NativeDesktop } = require('../src/native.cjs');

const helper = path.resolve(__dirname, '..', 'build', 'WormDiveNative.exe');

// A small window in the corner of the screen for a few seconds. It never takes the keyboard or the mouse.
test('changes, short messages, and things that move are noticed between two looks', { skip: process.platform !== 'win32' || !fs.existsSync(helper) }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-sight-')), program = path.join(folder, 'sight.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + program, path.join(__dirname, 'fixtures', 'sight-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const world = spawn(program, { windowsHide: true }), native = new NativeDesktop(helper), heard = [];
  t.after(async () => { native.close(); world.kill(); await once(world, 'exit').catch(() => {}); fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  world.stdout.setEncoding('utf8').on('data', (text) => heard.push(...text.trim().split(/\r?\n/)));
  const line = async () => { for (let i = 0; i < 200 && !heard.length; i++) await delay(25); return heard.shift(); };
  const tell = async (words) => { world.stdin.write(words + '\n'); assert.equal(await line(), 'done'); };
  const [, window, x, y] = (await line()).split(' ');
  const [display] = await native.request('displays'), at = (left, top) => ({ x: (+x + left - display.bounds.x) * 1000 / (display.bounds.width - 1), y: (+y + top - display.bounds.y) * 1000 / (display.bounds.height - 1) });
  const main = (await native.request('displays')).find(({ bounds }) => bounds.x <= +x && bounds.y <= +y && bounds.x + bounds.width > +x && bounds.y + bounds.height > +y);
  assert.ok(main);
  const place = (left, top) => main === display ? at(left, top) : { x: (+x + left - main.bounds.x) * 1000 / (main.bounds.width - 1), y: (+y + top - main.bounds.y) * 1000 / (main.bounds.height - 1) };
  native.arm(1, true, true, false, { window });
  for (let i = 0; i < 40 && !(await native.request('noticed')).following; i++) await delay(50);
  const begun = await native.request('noticed');
  assert.equal(begun.following, true);

  const look = async (fields) => { const began = performance.now(), seen = await native.request('controls', { display: main.id, text: false, links: false, window, ...fields }); return { seen, took: performance.now() - began }; };
  await delay(300);
  const first = await look(), again = await look();
  assert.ok(first.seen.controls.some(({ name }) => name === 'Button 7'));
  assert.deepEqual(again.seen, first.seen);
  t.diagnostic('read ' + first.took.toFixed(0) + ' ms, again ' + again.took.toFixed(0) + ' ms');
  await tell('change Second');
  const changed = await look({ text: true });
  assert.match(changed.seen.text, /Second/, 'What changed is read again');
  assert.ok((await native.request('noticed')).changes > begun.changes);

  const before = await native.request('noticed');
  await tell('message The file could not be saved');
  await delay(900);
  const { messages } = await native.request('noticed', { since: before.now });
  assert.equal(messages.length, 1);
  assert.match(messages[0].text, /The file could not be saved/);
  assert.equal(messages[0].gone, true);
  assert.ok(messages[0].lasted > 100 && messages[0].lasted < 900, String(messages[0].lasted));

  // The picture from before, and the thing somewhere else by now
  const picture = (await native.request('capture', { display: main.id, maxWidth: 2400, pixels: 1600 * 900 })).data, spot = place(180, 242), track = () => native.request('track', { display: main.id, ...spot, picture });
  assert.deepEqual(await track(), { same: true });
  await tell('move 120');
  const moved = await track(), down = (moved.y - spot.y) * (main.bounds.height - 1) / 1000;
  assert.ok(Math.abs(down - 120) < 4 && Math.abs(moved.x - spot.x) < 3, JSON.stringify(moved));
  assert.equal(moved.down, 0);
  await tell('move -120');
  await tell('glide 300');
  await delay(300);
  const going = await track();
  const speed = going.down * (main.bounds.height - 1) / 1000;
  assert.ok(speed > 200 && speed < 400, JSON.stringify(going));
  await tell('glide 0');
  await tell('move 900');
  assert.deepEqual(await track(), { lost: true });
});
