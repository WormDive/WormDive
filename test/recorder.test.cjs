const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { toM4a } = require('../src/m4a.cjs');
const { Recorder, saved } = require('../src/recorder.cjs');
const { parseCommand } = require('../src/local-commands.cjs');
const { desktopTools } = require('../src/protocol.cjs');
const { needsName, quiet } = require('../src/pc-words.cjs');

// AAC frames with a header each, 48 kHz in stereo. What is in them does not matter here.
function frame(size, fill) {
  const whole = size + 7;
  return Buffer.concat([Buffer.from([0xff, 0xf9, 0x4c, 0x80 | whole >> 11, whole >> 3 & 255, (whole & 7) << 5 | 0x1f, 0xfc]), Buffer.alloc(size, fill)]);
}
const frames = (count) => Buffer.concat(Array.from({ length: count }, (_, i) => frame(20 + i % 7, i % 200)));
async function folder(t) {
  const made = await fs.mkdtemp(join(tmpdir(), 'wormdive-recorder-'));
  t.after(() => fs.rm(made, { recursive: true, force: true }));
  return made;
}
function recorder(place, answer = {}) {
  const problems = [], orders = [];
  const made = new Recorder({
    folder: () => place, problem: (error) => problems.push(error.message),
    listen(order) { orders.push(order); setImmediate(() => order ? made.answered(order.id, answer) : made.finished(made.now?.id)); },
  });
  return { made, problems, orders };
}

test('Sound frames become an .m4a file that lists every one of them', async (t) => {
  const place = await folder(t), from = join(place, 'a.aac'), to = join(place, 'a.m4a');
  // Cut off in the middle of the last frame, as after a power cut.
  await fs.writeFile(from, Buffer.concat([frames(100), frame(30, 1).subarray(0, 12)]));
  assert.equal(await toM4a(from, to), 100 * 1024 / 48000 * 1000);
  const made = await fs.readFile(to), at = made.indexOf('mdat') - 4, length = Number(made.readBigUInt64BE(at + 8)), sizes = made.indexOf('stsz');
  assert.equal(made.toString('latin1', at + length + 4, at + length + 8), 'moov');
  assert.equal(made.readUInt32BE(sizes + 12), 100);
  assert.equal(made.readUInt32BE(sizes + 16 + 4 * 8), 21);
  const starts = made.indexOf('co64');
  assert.equal(made.readUInt32BE(starts + 8), 3);
  assert.equal(made[Number(made.readBigUInt64BE(starts + 12 + 8))], 48);
  await fs.writeFile(from, 'no sound');
  assert.equal(await toM4a(from, to), 0);
});

test('A recording is written while it runs, and is one file at the end', async (t) => {
  const place = join(await folder(t), 'new'), { made, orders } = recorder(place);
  assert.match(await made.start('both'), /this PC and your microphone/);
  await assert.rejects(made.start(), /already running/);
  assert.ok(made.since);
  made.data(orders[0].id, frames(50));
  made.data(orders[0].id + 1, frames(50));
  await made.now.queue;
  assert.equal((await fs.stat(join(place, (await fs.readdir(place))[0]))).size, frames(50).length);
  const [done, same] = await Promise.all([made.stop(), made.stop()]);
  assert.equal(done.file, same.file);
  assert.deepEqual((await fs.readdir(place)).map((name) => name.replace(/[\d. -]+/, ' ')), ['Recording m4a']);
  assert.match(saved(done), /^Saved 1 second as “Recording .*\.m4a” in .* › new\.$/);
  assert.equal(await made.stop(), null);
  assert.equal(made.since, 0);
});

test('A failed start leaves nothing behind, and a missing microphone is said', async (t) => {
  const place = await folder(t), bad = recorder(place, { error: 'No microphone is connected.' });
  await assert.rejects(bad.made.start('microphone'), /No microphone/);
  assert.deepEqual([await fs.readdir(place), bad.made.now, bad.orders.at(-1)], [[], null, null]);
  const half = recorder(place, { missing: 'microphone' });
  assert.equal(await half.made.start('both'), 'Recording the sound of this PC. The microphone does not work right now.');
  await assert.rejects(half.made.stop(), /nothing was saved/);
  assert.deepEqual(await fs.readdir(place), []);
  assert.equal(half.made.now, null);
});

test('What was cut off is finished at the next start, and other files are left alone', async (t) => {
  const place = await folder(t), { made } = recorder(place);
  await fs.writeFile(join(place, 'Recording 2026-01-02 03.04.05.aac'), frames(60));
  await fs.writeFile(join(place, 'song.aac'), frames(60));
  await made.recover();
  assert.deepEqual((await fs.readdir(place)).sort(), ['Recording 2026-01-02 03.04.05.m4a', 'song.aac']);
});

test('A full disk ends the recording and says so', async (t) => {
  const place = await folder(t), { made, problems, orders } = recorder(place);
  await made.start('pc');
  made.data(orders[0].id, frames(10));
  await made.now.queue;
  const { file } = made.now;
  made.now.file = join(place, 'gone', 'x.aac');
  made.data(orders[0].id, frames(10));
  await made.now.queue;
  made.now.file = file;
  for (let i = 0; i < 100 && made.now; i++) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(made.now, null);
  assert.match(problems[0], /recording stopped/);
  assert.equal((await fs.readdir(place)).length, 1);
});

test('Recording is started by clear words only', () => {
  const step = (text) => parseCommand(text)?.[0];
  assert.deepEqual([step('start recording').act, step('record this call').act, step('stop the recording').act, step('open my recordings').act], ['start', 'start', 'stop', 'folder']);
  assert.deepEqual([step('record my voice').source, step('record the sound of my PC').source, step('start recording').source], ['microphone', 'pc', undefined]);
  for (const text of ['record my screen', 'start recording in OBS', 'record a video', 'delete the recording', 'stop']) assert.notEqual(step(text)?.target, 'record', text);
  // An AI has no way to ask for it.
  assert.equal(desktopTools.run_plan.schema.safeParse({ steps: [step('start recording')] }).success, false);
  assert.ok(needsName(parseCommand('start recording')) && quiet(parseCommand('stop recording')));
});
