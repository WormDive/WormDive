const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, mkdir, writeFile, readFile, readdir, rm } = require('node:fs/promises');
const { copyFileSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { tmpdir } = require('node:os');
const { Updater, isNewer, keepLooking } = require('../src/updater.cjs');

const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
const release = (tag, zip, change = {}) => ({
  tag_name: tag, body: 'Faster.', html_url: 'https://github.com/page', published_at: '2027-01-01T00:00:00Z',
  assets: [{ name: 'notes.txt', size: 1 }, { name: 'WormDive-win.zip', size: zip.length, browser_download_url: 'https://github.com/file', digest: 'sha256:' + createHash('sha256').update(zip).digest('hex'), ...change }],
});

// A pretend install whose program is a Windows program that closes at once.
async function install(name = "Wörm Dive's (test) & more") {
  const root = await mkdtemp(join(tmpdir(), 'wormdive-update-')), folder = join(root, name), next = join(root, 'next', 'win-unpacked');
  for (const [place, text] of [[folder, 'old'], [next, 'new']]) {
    await mkdir(join(place, 'resources'), { recursive: true });
    copyFileSync(join(system, 'where.exe'), join(place, 'WormDive.exe'));
    await writeFile(join(place, 'resources', 'app.txt'), text);
  }
  await writeFile(join(folder, 'my own file.txt'), 'mine');
  await writeFile(join(next, 'added.txt'), 'new');
  execFileSync(join(system, 'tar.exe'), ['-a', '-cf', join(root, 'next.zip'), '-C', join(root, 'next'), 'win-unpacked']);
  return { root, folder, zip: await readFile(join(root, 'next.zip')) };
}
const make = (folder, answer, zip, more) => new Updater({ version: '1.2.0', source: 'https://api/latest', program: join(folder, 'WormDive.exe'), packaged: true,
  fetcher: async (url) => url === 'https://api/latest' ? Response.json(answer) : new Response(zip), ...more });

async function swapped(folder) {
  for (let left = 400; !existsSync(join(folder, '.update', 'result.json')); left--) { assert.ok(left, 'The swap finishes'); await delay(100); }
  await delay(300);
}

test('while it is open, it looks every hour and offers each version once, in a quiet moment', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const minute = 60_000, offers = [];
  let newest = '1.2.0', checks = 0, online = true, free = false, wanted = true;
  const updater = { view: { available: false, packaged: true, phase: 'idle', latest: null }, check: async () => {
    checks++;
    updater.view = { ...updater.view, error: online ? '' : 'Could not reach GitHub.', ...(online && { available: newest !== '1.2.0', latest: { version: newest, ready: true } }) };
  } };
  const pass = async (minutes) => { for (let i = 0; i < minutes * 3; i++) { t.mock.timers.tick(20_000); await new Promise(setImmediate); } };
  const looking = keepLooking(updater, { wanted: () => wanted, free: () => free, offer: (atStart) => offers.push([updater.view.latest.version, atStart]) });
  try {
    await looking.first;
    assert.equal(checks, 1);
    newest = '1.3.0';
    await pass(59);
    assert.equal(checks, 1);
    await pass(2);
    assert.deepEqual([checks, offers], [2, []], 'Found, but it waits for a break');
    free = true;
    await pass(1);
    assert.deepEqual(offers, [['1.3.0', false]]);
    await pass(180);
    assert.equal(offers.length, 1, 'The same version is offered once');
    newest = '1.4.0'; online = false;
    await pass(61);
    const before = checks;
    online = true;
    await pass(11);
    assert.ok(checks > before, 'After a failure it tries again soon');
    assert.deepEqual(offers.at(-1), ['1.4.0', false]);
    wanted = false; newest = '1.5.0';
    const last = checks;
    t.mock.timers.setTime(Date.now() + 300 * minute);
    await pass(5);
    assert.deepEqual([checks, offers.length], [last, 2], 'Turned off means off');
  } finally { looking.stop(); }
});

test('a version found at the start is offered at once', async () => {
  const offers = [], view = { available: true, packaged: true, phase: 'idle', latest: { version: '1.3.0', ready: true } };
  const looking = keepLooking({ view, check: async () => {} }, { wanted: () => true, free: () => false, offer: (atStart) => offers.push(atStart) });
  await looking.first;
  looking.stop();
  assert.deepEqual(offers, [true]);
});

test('Versions are compared by number', () => {
  assert.ok(isNewer('v1.10.0', '1.9.9'));
  assert.ok(isNewer('2.0.0', '1.99.99'));
  for (const [a, b] of [['1.2.0', '1.2.0'], ['1.1.9', '1.2.0'], ['latest', '1.0.0'], ['v1.3', '1.2.0']]) assert.equal(isNewer(a, b), false, a);
});

test('A check reports the newest release, no release, and a lost connection', async () => {
  const found = await make('C:\\x', release('v1.3.0', Buffer.from('z'))).check();
  assert.deepEqual([found.available, found.version, found.latest.version, found.latest.notes, found.latest.ready], [true, '1.2.0', '1.3.0', 'Faster.', true]);
  assert.equal((await make('C:\\x', release('v1.2.0', Buffer.from('z'))).check()).available, false);
  const none = await make('C:\\x', null, null, { fetcher: async () => new Response('{}', { status: 404 }) }).check();
  assert.deepEqual([none.latest, none.available, none.error], [null, false, '']);
  const offline = await make('C:\\x', null, null, { fetcher: async () => { throw new TypeError('fetch failed'); } }).check();
  assert.match(offline.error, /internet connection/);
});

test('An update replaces the program, keeps other files, and cleans up', async () => {
  const { root, folder, zip } = await install();
  try {
    const seen = [];
    const updater = make(folder, release('v1.3.0', zip), zip, { onChange: ({ phase }) => seen.push(phase) });
    await updater.check();
    await updater.prepare();
    assert.ok(['downloading', 'unpacking', 'ready'].every((phase) => seen.includes(phase)));
    assert.equal(await readFile(join(folder, 'resources', 'app.txt'), 'utf8'), 'old', 'Nothing changes before the restart');
    const app = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 2500)']);
    await updater.apply(app.pid);
    await swapped(folder);
    assert.notEqual(app.exitCode, null, 'It waits for the app to close');
    assert.equal(await readFile(join(folder, 'resources', 'app.txt'), 'utf8'), 'new');
    assert.deepEqual(await updater.finish(), { ok: true, error: '' });
    assert.deepEqual((await readdir(folder)).sort(), ['WormDive.exe', 'added.txt', 'my own file.txt', 'resources']);
    assert.equal(await updater.finish(), null);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5 }); }
});

test('A damaged, unchecked, or wrong download changes nothing', async () => {
  const { root, folder, zip } = await install('app');
  try {
    const before = await readdir(folder);
    for (const [answer, reason] of [
      [release('v1.3.0', zip, { digest: 'sha256:' + '0'.repeat(64) }), /damaged/], [release('v1.3.0', zip, { digest: undefined }), /checksum/],
      [release('v1.2.0', zip), /no newer version/], [release('v1.3.0', zip, { size: 10 }), /larger/],
    ]) {
      const updater = make(folder, answer, zip);
      await updater.check();
      await assert.rejects(updater.prepare(), reason);
      assert.deepEqual(await readdir(folder), before);
    }
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5 }); }
});

test('A file that stays locked puts the old version back', { timeout: 60_000 }, async () => {
  const { root, folder, zip } = await install('app');
  let lock;
  try {
    const updater = make(folder, release('v1.3.0', zip), zip);
    await updater.check();
    await updater.prepare();
    // Another program that keeps a file open without sharing it.
    lock = spawn(join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-Command',
      '$f=[IO.File]::Open($env:LOCKED,"Open","Read","None"); "locked"; Start-Sleep 60'], { env: { ...process.env, LOCKED: join(folder, 'resources', 'app.txt') } });
    await once(lock.stdout, 'data');
    await updater.apply(2 ** 30);
    await swapped(folder);
    lock.kill();
    await once(lock, 'exit');
    const result = await updater.finish();
    assert.equal(result.ok, false);
    assert.equal(await readFile(join(folder, 'resources', 'app.txt'), 'utf8'), 'old');
    assert.deepEqual((await readdir(folder)).sort(), ['WormDive.exe', 'my own file.txt', 'resources']);
    assert.ok(existsSync(join(folder, 'WormDive.exe')));
  } finally { lock?.kill(); await rm(root, { recursive: true, force: true, maxRetries: 5 }); }
});
