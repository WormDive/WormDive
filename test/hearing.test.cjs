const assert = require('node:assert/strict');
const test = require('node:test');
const { Hearing, newest } = require('../src/hearing.cjs');
const { parseCommand } = require('../src/local-commands.cjs');
const { quiet, needsName } = require('../src/pc-words.cjs');
const { RecentSound } = require('../src/ui/recent-sound.js');

test('Only the newest sound is kept, in order', () => {
  const sound = new RecentSound(5);
  assert.deepEqual([...sound.take()], []);
  sound.push(Float32Array.of(1, 2, 3));
  assert.deepEqual([...sound.take()], [1, 2, 3]);
  sound.push(Float32Array.of(4, 5, 6, 7));
  assert.deepEqual([...sound.take()], [3, 4, 5, 6, 7]);
  sound.push(Float32Array.of(1, 2, 3, 4, 5, 6, 7, 8));
  assert.deepEqual([...sound.take()], [4, 5, 6, 7, 8]);
  sound.clear();
  assert.deepEqual([...sound.take()], []);
  assert.ok(sound.samples.every((value) => value === 0), 'Nothing is left behind');
});

test('The last part begins at a quiet moment', () => {
  const audio = new Float32Array(16000 * 35).fill(0.5);
  audio.fill(0, 16000 * 18, 16000 * 18 + 1600);
  assert.equal(newest(audio, 15).length, 16000 * 17);
  assert.equal(newest(audio, 35), audio);
});

function hearing({ on = true, audio = new Float32Array(16000 * 20), says = () => 'The meeting moves to Friday.' } = {}) {
  const turned = [], lengths = [];
  const made = new Hearing({ on: () => on, turn: (value) => turned.push(value), ask: (id) => setImmediate(() => made.got(id, audio)), transcribe: async (sound) => { lengths.push(sound.byteLength / 64000); return { text: says(lengths.length), sure: true }; } });
  return { made, turned, lengths };
}
const step = (text) => parseCommand(text)?.[0];

test('Questions about what was said are told from questions about messages', async () => {
  for (const text of ['What did that person say?', 'what did he just say', 'What was that guy saying?', 'what was just said', 'what did they say just now'])
    assert.equal(step(text)?.sure, true, text);
  assert.equal(step('what did she just say in the last 20 seconds?').seconds, 20);
  assert.equal(step('what was said in the last half a minute').seconds, 30);
  assert.equal(step('what did they say in the last 30 seconds').seconds, 30);
  assert.equal(step('what did he say?').sure, false);
  assert.equal(step('listen to this PC').turn, true);
  assert.equal(step('stop listening to my computer').turn, false);
  for (const text of ['what did Sam say about lunch?', 'what does the sign say', 'listen to jazz', 'what did you say?']) assert.notEqual(step(text)?.target, 'heard', text);
  assert.ok(quiet(parseCommand('what did he just say')) && needsName(parseCommand('listen to this PC')));
});

test('The answer is what was heard, and what cannot be known is said or left to the AI', async () => {
  const { made, lengths } = hearing();
  assert.equal(await made.answer({ sure: true }), 'I heard: “The meeting moves to Friday.”');
  assert.ok(lengths[0] < 20);
  const older = hearing({ says: (turn) => turn === 1 ? '' : 'Earlier words.' });
  assert.match(await older.made.answer({ sure: true }), /Earlier words/);
  const silent = hearing({ says: () => '' });
  assert.match(await silent.made.answer({ sure: true }), /nobody talk/);
  await assert.rejects(silent.made.answer({ sure: false }), /screen or in this conversation/);
  const off = hearing({ on: false });
  assert.match(await off.made.answer({ sure: true }), /listen to this PC/);
  await assert.rejects(off.made.answer({ sure: false }), /did not hear it/);
  await assert.rejects(off.made.words(), /not listening/);
  assert.equal(off.lengths.length, 0);
  await off.made.answer({ turn: true });
  assert.deepEqual(off.turned, [true]);
});

test('A watch hears only the newest sound, and does nothing in silence', async () => {
  const audio = new Float32Array(16000 * 30), { made, lengths } = hearing({ audio });
  audio.fill(0.1, 0, 16000 * 10);
  assert.equal(await made.words(6, true), '');
  assert.deepEqual(lengths, []);
  audio.fill(0.1);
  assert.equal(await made.words(6, true), 'The meeting moves to Friday.');
  assert.ok(lengths.length === 1 && lengths[0] <= 10);
});
