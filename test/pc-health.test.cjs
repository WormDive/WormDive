const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const test = require('node:test');
const { parseCommand } = require('../src/local-commands.cjs');
const { quiet } = require('../src/pc-words.cjs');
const { Pc } = require('../src/pc.cjs');
const { DiskUse } = require('../src/disk-use.cjs');
const { words } = require('../src/pc-health.cjs');

const helper = path.join(__dirname, '..', 'build', 'WormDiveNative.exe');
const GB = 1e9, HOME = 'C:\\Users\\Sam';

test('Questions about how the PC is need no AI, however they are put', () => {
  const cases = {
    'graphics card': ['What graphics card do I have?', 'which GPU is in this PC', 'how much VRAM do I have', 'how busy is my GPU right now', 'what’s using my graphics card', 'GPU usage'],
    'windows version': ['What version of Windows do I have?', 'which Windows version is this', 'am I on Windows 10 or 11', 'is this Windows 11', 'what Windows am I running'],
    'windows updates': ['When was Windows last updated?', 'when did my PC last update', 'does my PC need a restart', 'is a restart pending', 'do I need to restart my PC for updates'],
    'disk health': ['Is my disk healthy?', 'how healthy is my SSD', 'is my hard drive failing', 'check the health of my drive', 'SSD health'],
    temperature: ['How hot is my PC?', 'what’s the temperature of my CPU', 'CPU temp', 'is my graphics card overheating', 'how hot does my GPU get'],
    'battery wear': ['How worn is my battery?', 'battery health', 'is my battery still good', 'do I need a new battery'],
    'disk use': ['What takes up my disk space?', 'what is using up all my storage', 'why is my C drive so full', 'what’s filling up my downloads', 'find the three biggest files in my downloads', 'which folders take up the most space on my PC', 'where did all my disk space go', 'stop counting'],
  };
  for (const [target, texts] of Object.entries(cases)) for (const text of texts) {
    const steps = parseCommand(text);
    assert.deepEqual(steps?.map((step) => step.target), [target], text);
    assert.ok(quiet(steps), text);
  }
  const one = (text) => { const [{ do: _, target: __, sure: ___, ...rest }] = parseCommand(text); return rest; };
  assert.deepEqual(one('find the three biggest files in my downloads'), { text: 'downloads', act: 'files', amount: 3 });
  assert.deepEqual(one('what takes up space on drive D'), { text: 'd:' });
  assert.deepEqual(one('what is the largest folder on my PC'), { act: 'folders', amount: 1 });
  for (const text of ['free up disk space', 'clean up my C drive', 'open disk cleanup']) assert.deepEqual(parseCommand(text)?.map(({ target, text: page }) => [target, page]), [['settings', 'storagesense']], text);
});

test('What only looks like it goes to the AI', () => {
  for (const text of ['which graphics card should I buy', 'update my graphics driver', 'how hot is it outside', 'what is the temperature in Rome', 'is oatmeal healthy', 'what takes up space on this page', 'what is taking up my time', 'find the biggest file in this folder',
    'show me the biggest files', 'delete the biggest files in my downloads', 'what is the largest country', 'how do I upgrade to Windows 11', 'update Windows', 'should I restart my computer?', 'do I need to restart', 'why does Windows keep updating', 'how do I make my battery last longer', 'is my phone battery healthy', 'clean up this folder', 'why is my inbox full'])
    assert.equal(parseCommand(text), null, text);
});

test('Each fact is told as it is, and what is not known is said', () => {
  const card = { name: 'Card X', memory: 8 * 2 ** 30, load: 37, used: 1.5 * 2 ** 30, apps: [{ name: 'Game', amount: 30 }] };
  assert.equal(words.graphics([card]), 'Your graphics card is Card X with 8 GB of memory. It’s at 37%, mostly for Game (30%), and 1.5 GB of memory is in use.');
  assert.match(words.graphics([{ ...card, memory: 128 * 2 ** 20, load: null }]), /shares the memory of the PC\.$/);
  assert.match(words.version({ name: 'Windows 10 Pro', release: '24H2', build: 26100, patch: 5 }), /Windows 11 Pro, version 24H2 \(build 26100\.5\)/);
  assert.match(words.updates({ updated: new Date(2026, 11, 26, 12).getTime(), restart: false }), /^Windows was last updated on Saturday, December 26, 2026\. No restart/);
  assert.match(words.updates({ updated: null, restart: true }, 'restart'), /^A restart is waiting/);
  const disk = { name: 'Disk Y', size: 1e12, solid: true, outside: false, health: 'good', worn: 8, alarm: false, hours: 1200 };
  assert.equal(words.disks([disk]), 'Your SSD Disk Y (1.0 TB) is healthy, has used 8% of its planned life and has run for 1,200 hours.');
  assert.match(words.disks([{ ...disk, alarm: true }]), /reports a problem.*Copy what matters/);
  assert.match(words.disks([{ ...disk, health: null, worn: null, alarm: null, hours: null }]), /does not tell how healthy it is\.$/);
  const warm = { graphics: [{ name: 'Card X', heat: 50 }], disks: [{ name: 'Disk Y', heat: 40 }], board: null };
  assert.match(words.heat(warm), /^The graphics card is at 50 °C and the disk is at 40 °C\. None of that is too hot\. The processor’s own/);
  assert.match(words.heat({ ...warm, disks: [{ name: 'Disk Y', heat: 75 }] }), /That is hot/);
  assert.match(words.heat({ graphics: [], disks: [], board: null }), /does not tell any temperature/);
  assert.match(words.wear({ battery: true, made: 50000, holds: 43000 }), /86%.*43 of 50 watt-hours\.$/);
  assert.match(words.wear({ battery: true, made: null, holds: null }), /does not tell/);
  assert.equal(words.wear({ battery: false }), 'This PC has no battery.');
});

test('The PC is asked once for each fact', async () => {
  const sent = [], pc = new Pc({ native: { request: async (method, fields) => { sent.push([method, fields.what]); return { battery: false }; } } });
  assert.equal(await pc.do({ target: 'battery wear' }), 'This PC has no battery.');
  assert.deepEqual(sent, [['about', 'wear']]);
});

// A count that says what it is told to
function counting(options) {
  const told = [], children = [];
  const use = new DiskUse({ executable: 'x', home: HOME, first: 20, tell: (text) => told.push(text), start: (_, args) => {
    const child = Object.assign(new EventEmitter(), { args, stdin: new PassThrough(), stdout: new PassThrough(), killed: false });
    const end = () => { child.stdout.end(); setImmediate(() => child.emit('close')); };
    Object.assign(child, { say: (fields) => child.stdout.write(JSON.stringify({ size: 0, files: 5, folders: 2, closed: 0, used: null, places: [], large: [], ...fields }) + '\n'), end, kill: () => { child.killed = true; end(); } });
    children.push(child);
    options?.(child);
    return child;
  } });
  return { use, told, children };
}
const places = [{ path: HOME + '\\Videos', size: 78 * GB }, { path: 'C:\\Program Files\\Games\\common', size: 64 * GB }], large = [{ path: HOME + '\\Videos\\trip.mp4', size: 19.6 * GB }];

test('What is known is told after a moment, and the whole count once it is there', async () => {
  const { use, told, children } = counting((child) => child.say({ done: false, size: 300 * GB, used: 560 * GB, places, large }));
  const first = await use.ask({ from: 'C:' });
  assert.match(first, /^Drive C: holds 560 GB, and I have counted 300 GB of it so far\. The most is in “Videos” \(78 GB\), and “common” in Program Files\\Games \(64 GB\)\. The largest file is “trip\.mp4” in Videos \(20 GB\)\. I’m still counting/);
  children[0].say({ done: true, size: 540 * GB, used: 560 * GB, places, large });
  children[0].end();
  await use.scan.end;
  assert.match(told[0], /^I’m done counting\. Drive C: holds 560 GB\. .*Another 20 GB .*open the storage settings”\.$/);
  await use.ask({ from: 'C:', kind: 'files' });
  assert.equal(children.length, 1, 'A fresh count is used again');
  assert.equal(told.length, 1);
});

test('A count can be stopped, and another place ends the first one', async () => {
  const { use, told, children } = counting((child) => child.say({ done: false, size: GB, places, large }));
  await use.ask({ from: 'C:' });
  await use.ask({ from: 'D:' });
  assert.ok(children[0].killed && !children[1].killed);
  assert.equal(await use.do({ act: 'stop' }), 'I stopped counting.');
  await use.scan.end;
  assert.ok(children[1].killed);
  assert.deepEqual(told, []);
  await assert.rejects(use.do({ act: 'stop' }), /Nothing is being counted/);
  await assert.rejects(use.do({ text: '..\\secret' }, () => HOME), /Name a drive/);
});

test('The real count adds up a folder, and follows no link', { skip: !fs.existsSync(helper) && 'Run "npm install" first.' }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-space-')), root = path.join(folder, 'counted'), outside = path.join(folder, 'outside');
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  for (const [file, size] of [['counted/a/b/big.bin', 3e6], ['counted/a/b/small.bin', 1e5], ['counted/é ü/two.bin', 2e6], ['counted/top.txt', 1000], ['outside/huge.bin', 9e6]]) { fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true }); fs.writeFileSync(path.join(folder, file), Buffer.alloc(size, 1)); }
  fs.symlinkSync(outside, path.join(root, 'link'), 'junction');
  fs.symlinkSync(root, path.join(root, 'a', 'round'), 'junction');
  const use = new DiskUse({ executable: helper, home: path.join(folder, 'nobody') });
  const text = await use.do({ text: root });
  assert.equal(use.scan.last.size, 5_101_000);
  assert.deepEqual([use.scan.last.files, use.scan.last.folders, use.scan.last.done], [4, 4, true]);
  assert.deepEqual(use.scan.last.places.map(({ path: one }) => path.relative(root, one)), [path.join('a', 'b'), 'é ü']);
  assert.match(text, /^“counted” holds 5 MB\. The most is in “b” in a \(3 MB\)/);
  await use.scan.end;
});
