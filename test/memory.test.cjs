const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const test = require('node:test');
const { Memory, parseMemory } = require('../src/memory.cjs');
const { Abilities } = require('../src/abilities.cjs');

async function folder(run) {
  const place = await mkdtemp(join(tmpdir(), 'wormdive-memory-'));
  try { await run(place); } finally { await rm(place, { recursive: true, force: true }); }
}

test('Memory keeps short facts, refuses secrets, and can be cleared', () => folder(async (place) => {
  const memory = new Memory(place);
  assert.deepEqual(await memory.list(), []);
  const [first, second] = await Promise.all([memory.add('My editor is  VS Code'), memory.add('I like short replies')]);
  assert.deepEqual([first.id, first.text, second.id], [1, 'My editor is VS Code', 2]);
  assert.equal((await memory.add('my editor is vs code.')).id, 1, 'The same fact is kept once');
  for (const secret of ['my password is hunter2', 'My card is 4111 1111 1111 1111', 'the API key is abc', 'my PIN is 1234']) await assert.rejects(memory.add(secret), /does not remember/, secret);
  await assert.rejects(memory.add('x'.repeat(301)), /too long/);
  await memory.remove(1);
  await assert.rejects(memory.remove(1), /Nothing is remembered/);
  assert.deepEqual((await new Memory(place).list()).map(({ text }) => text), ['I like short replies']);
  await assert.rejects((async () => { for (let i = 0; i < 20; i++) await memory.add(i + ' ' + 'y'.repeat(290)); })(), /full/);
  await memory.clear();
  assert.deepEqual(await memory.list(), []);
  await writeFile(memory.file, 'broken');
  assert.equal((await memory.add('I am here')).id, 1, 'A damaged file does not stop it');
}));

test('Plain requests to remember need no AI', () => {
  assert.deepEqual(parseMemory('Remember that my notes are in Documents.'), { what: 'add', text: 'my notes are in Documents' });
  assert.deepEqual(parseMemory('please remember I prefer Firefox'), { what: 'add', text: 'I prefer Firefox' });
  assert.deepEqual(parseMemory('What do you remember about me?'), { what: 'list' });
  for (const text of ['Remember to save the file', 'Do you remember my name?', 'Forget that', 'Type remember that my name is Sam', 'Remember this']) assert.equal(parseMemory(text), null, text);
});

test('The AI gets what is remembered, and nothing while memory is off', () => folder(async (place) => {
  const memory = new Memory(place);
  await memory.add('My name is Sam');
  let on = true;
  const abilities = new Abilities({ controller: { message() {} }, memory: () => on ? memory : null, folder: join(place, 'plugins'), bundled: join(place, 'none'), macroFile: join(place, 'macros.json'), isIdle: async () => false, runTask() {}, onChange() {} });
  const task = await abilities.forTask({}, AbortSignal.timeout(5000));
  assert.match(task.note, /1\. My name is Sam/);
  assert.deepEqual((await task.run('remember', { text: 'I use metric' })).text, { remembered: 'I use metric' });
  assert.deepEqual((await task.run('forget', { id: 1 })).text, { forgot: 'My name is Sam' });
  on = false;
  const off = await abilities.forTask({}, AbortSignal.timeout(5000));
  assert.deepEqual([off.tools.length, off.note], [0, '']);
  await abilities.dispose();
}));
