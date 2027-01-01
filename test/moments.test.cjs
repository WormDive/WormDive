const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { Moments: Kept, Stillness } = require('../src/ui/moments.js');
const { Moments } = require('../src/moments.cjs');
const { toMp4 } = require('../src/mp4.cjs');
const { parseCommand } = require('../src/local-commands.cjs');
const { quiet, needsName, pastOf } = require('../src/pc-words.cjs');

const S = 1e6;
// Ten pictures a second, a whole one every two seconds, and a piece of sound for each. Each holds its own number.
function filled(seconds, keep = 30) {
  const kept = new Kept(keep);
  for (let i = 0; i < seconds * 10; i++) {
    kept.sound.push({ time: i * S / 10 + 5000, data: Uint8Array.of(i & 255, 9) });
    kept.picture({ time: i * S / 10, key: i % 20 === 0, data: Uint8Array.of(i & 255, 1, 2) });
  }
  return kept;
}
const look = { width: 640, height: 360, description: Uint8Array.of(1, 100, 0, 51) };
const clip = (seconds = 4) => { const taken = filled(seconds).take(30, seconds * S); return { ...taken, video: { ...taken.video, ...look }, sound: { ...taken.sound, description: Uint8Array.of(17, 144) } }; };

async function made(t, { on = true, length = 30, answer = clip(), hearing } = {}) {
  const folder = join(await fs.mkdtemp(join(tmpdir(), 'wormdive-clips-')), 'clips'), asked = [], opened = [], turned = [];
  t.after(() => fs.rm(join(folder, '..'), { recursive: true, force: true }));
  const moments = new Moments({ folder: () => folder, hearing: () => hearing, on: () => on, length: () => length, turn: (...args) => { turned.push(args); [on] = args; }, open: async (place) => { opened.push(place); },
    ask(order) { asked.push(order); setImmediate(() => moments.got(order.id, answer)); } });
  return { moments, folder, asked, opened, turned };
}

test('Only the last moments stay, and they begin at a whole picture', () => {
  const kept = filled(300);
  assert.ok(kept.pictures[0].key);
  assert.ok(kept.pictures.length <= 341 && kept.pictures.length >= 300, String(kept.pictures.length));
  assert.ok(kept.sound[0].time >= kept.pictures[0].time);
  const all = kept.take(30, 300 * S), few = kept.take(5, 300 * S);
  assert.equal(all.video.times[0], 270 * S);
  assert.equal(few.video.times[0], 294 * S);
  assert.deepEqual(few.video.keys, [0, 20, 40]);
  assert.equal(few.video.data.length, 60 * 3);
  assert.equal(new Kept(30).take(30, S), null);
  assert.equal(filled(1).take(30, S).video.times[0], 0, 'Less than was asked for is better than nothing');
});

test('A clip is one file whose list points at every picture and piece of sound', () => {
  const given = clip(), file = Buffer.concat(toMp4(given)), at = (name, from = 0) => file.indexOf(name, from, 'latin1');
  assert.ok(at('moov') < at('mdat'), 'It can play while it loads');
  assert.equal(file.length, at('mdat') - 8 + Number(file.readBigUInt64BE(at('mdat') + 4)) + 4);
  let from = 0;
  for (const [track, size] of [[given.video, 3], [given.sound, 2]]) {
    const sizes = at('stsz', from), starts = at('co64', from), groups = at('stsc', from);
    assert.equal(file.readUInt32BE(sizes + 12), track.sizes.length);
    let n = 0;
    for (let i = 0; i < file.readUInt32BE(starts + 8); i++) {
      let place = Number(file.readBigUInt64BE(starts + 12 + i * 8));
      for (let j = 0; j < file.readUInt32BE(groups + 12 + i * 12 + 4); j++, n++, place += size) assert.equal(file[place], n);
    }
    assert.equal(n, track.sizes.length);
    from = starts + 4;
  }
  assert.equal(file.readUInt32BE(at('stss') + 8), 2);
  assert.ok(Buffer.concat(toMp4({ ...given, sound: null })).indexOf('soun') < 0);
});

test('A clip is saved with its length, and the user can have less of it', async (t) => {
  const { moments, folder, asked } = await made(t);
  assert.match(await moments.do('save'), /^Saved 4 seconds as “Clip .*\.mp4” in .* › clips\.$/);
  assert.match(await moments.do('save', { seconds: 10 }), /^Saved/);
  assert.match(await moments.do('save', { seconds: 120 }), /I keep only the last 30 seconds\.$/);
  assert.deepEqual(asked.map(({ seconds }) => seconds), [30, 10, 30]);
  const names = await fs.readdir(folder);
  assert.equal(names.length, 3);
  assert.ok(names.every((name) => name.endsWith('.mp4')), names.join());
});

test('Nothing is kept until the user turns it on', async (t) => {
  const { moments, folder, asked, turned, opened } = await made(t, { on: false });
  assert.match(await moments.do('play'), /no clips yet/);
  assert.match(await moments.do('save'), /that moment is gone.*“keep my last moments”/);
  assert.equal(asked.length, 0);
  await assert.rejects(fs.access(folder));
  assert.match(await moments.do('on', { seconds: 60 }), /in memory/);
  await moments.do('save');
  await moments.do('play');
  assert.match(opened[0], /Clip .*\.mp4$/);
  assert.match(await moments.do('off'), /gone/);
  assert.deepEqual(turned, [[true, 60], [false]]);
  await assert.rejects(moments.do(undefined), /Only the user/);
});

test('Only the sound, or only the picture, if the user says so', async (t) => {
  const { moments, folder } = await made(t);
  assert.match(await moments.do('save', { sound: true }), /^Saved 4 seconds as “Clip .*\.m4a”/);
  await moments.do('save', { silent: true });
  assert.match(await (await made(t)).moments.do('save', { sound: true, seconds: 3 }), /^Saved 3 seconds/);
  const [picture, sound] = await Promise.all((await fs.readdir(folder)).sort((a, b) => a.endsWith('m4a') - b.endsWith('m4a')).map((name) => fs.readFile(join(folder, name))));
  assert.deepEqual([picture.includes('soun'), picture.includes('vide'), sound.includes('soun'), sound.includes('vide')], [false, true, true, false]);
  // "Listen to this PC" keeps the sound alone.
  const heard = await made(t, { on: false, hearing: { on: true, sound: async () => new Float32Array(16000 * 35).fill(0.5) } });
  assert.match(await heard.moments.do('save', { sound: true, seconds: 10 }), /^Saved 10 seconds as “Clip .*\.wav”/);
  const [name] = await fs.readdir(heard.folder), file = await fs.readFile(join(heard.folder, name));
  assert.deepEqual([file.length, file.readUInt32LE(24), file.readInt16LE(44)], [44 + 320000, 16000, 16384]);
  assert.match(await heard.moments.do('save', { seconds: 10 }), /moment is gone/);
});

test('A clip that cannot be read or written says why and leaves nothing half done', async (t) => {
  const none = await made(t, { answer: { error: 'WormDive has only just begun to keep the screen.' } });
  await assert.rejects(none.moments.do('save'), /only just begun/);
  const { moments, folder } = await made(t);
  t.mock.method(fs, 'writeFile', async () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); });
  await assert.rejects(moments.do('save'), /disk is full/);
  assert.deepEqual(await fs.readdir(folder), []);
});

test('People ask for a clip in many ways, and "record this" is still about the sound', () => {
  const step = (text) => parseCommand(text)?.[0];
  for (const [text, act, seconds] of [['clip that', 'save'], ['Record that!', 'save'], ['save the last 20 seconds', 'save', 20], ['record what just happened', 'save'], ['record the last fifteen seconds', 'save', 15], ['can you clip the last 10', 'save', 10], ['clip that, only the last two minutes', 'save', 120], ['save the last half a minute of my screen as a video', 'save', 30], ['make a clip of that', 'save'],
    ['keep my last moments', 'on'], ['start keeping the last minute', 'on', 60], ['turn on instant replay', 'on'], ['stop keeping my last moments', 'off'], ['turn off clips', 'off'], ['show my clips', 'folder'], ['play the last clip', 'play']])
    assert.deepEqual(step(text), { do: 'pc', target: 'moments', act, ...(seconds && { seconds }) }, text);
  assert.equal(step('record this').target, 'record');
  assert.deepEqual(step('record the last 20 seconds of audio'), { do: 'pc', target: 'moments', act: 'save', seconds: 20, sound: true });
  assert.equal(step('clip that without sound').silent, true);
  assert.deepEqual(pastOf(parseCommand('clip that'), 'I need the last half minute on video'), [{ do: 'pc', target: 'moments', act: 'save', seconds: 30 }], 'Unusual words keep the length');
  for (const text of ['save the last document', 'clip the image', 'record my screen', 'record it', 'save that', 'stop the clip', 'save the last 0 seconds']) assert.notEqual(step(text)?.target, 'moments', text);
  assert.ok(quiet(parseCommand('clip that')));
  assert.ok(needsName(parseCommand('clip that')), 'Talk in the room saves nothing');
});

test('pictures that stay the same are left out, and the first that differs never is', async () => {
  const second = 1e6, still = new Stillness(), frame = (value) => ({ allocationSize: () => 6, copyTo: async (data) => { data.fill(1); data[5] = value; } });
  const run = async (values, from) => { const kept = []; for (const [i, value] of values.entries()) kept.push(await still.changed(frame(value), from + i * second / 30)); return kept; };
  assert.deepEqual(await run([1, 1, 1, 2, 2], 0), [true, false, false, true, false]);
  assert.ok((await run(Array.from({ length: 30 }, (_, i) => i + 3), second)).every(Boolean));
  assert.ok((await run(Array(30).fill(99), 2 * second)).lastIndexOf(true) < 16);
  assert.deepEqual(await run([99, 7], 4 * second), [false, true]);
  still.forget();
  assert.deepEqual(await run([7, 7], 5 * second), [true, false]);
});
