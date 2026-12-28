const assert = require('node:assert/strict');
const { mkdtemp, rm, readFile, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const test = require('node:test');
const { Personality, parsePersonality } = require('../src/personality.cjs');
const { Memory } = require('../src/memory.cjs');
const { Abilities } = require('../src/abilities.cjs');
const { textPart, findText } = require('../src/desktop-plan.cjs');

async function folder(run) {
  const place = await mkdtemp(join(tmpdir(), 'wormdive-personality-'));
  try { await run(place); } finally { await rm(place, { recursive: true, force: true }); }
}

test('WORMDIVE.md keeps one name and one way of talking, and leaves the user’s own text alone', () => folder(async (place) => {
  const file = new Personality(place);
  assert.equal(file.read(), '');
  assert.equal(file.name, '');
  file.add('call me Sam');
  file.add('talk like a pirate');
  file.add('keep answers short');
  file.add('Call me Captain Sam.');
  file.add('talk like a surfer');
  assert.equal(file.name, 'Captain Sam');
  assert.deepEqual((await readFile(file.file, 'utf8')).split('\n').filter((line) => line.startsWith('- ')), ['- Keep answers short.', '- Call me Captain Sam.', '- Talk like a surfer.']);
  assert.throws(() => file.add('my password is hunter2'), /does not keep/);
  assert.throws(() => file.removeLine('something else'), /no such line/);
  file.removeLine('keep answers short');
  await writeFile(file.file, '\uFEFF# Mine\r\n\r\nI like tea.\r\n* Call me Jo\r\n');
  assert.equal(file.name, 'Jo');
  file.add('call me Max');
  assert.match(file.read(), /^# Mine\n\nI like tea\.\n\n- Call me Max\.\n$/);
  await rm(file.file);
  assert.equal(file.open(), file.file);
  assert.match(file.read(), /^# WORMDIVE\.md/);
}));

test('Plain wishes about names and tone need no AI, and ordinary requests are left alone', () => {
  assert.deepEqual(parsePersonality('Call me Sam from now on.'), { what: 'name', text: 'Call me Sam', name: 'Sam' });
  assert.deepEqual(parsePersonality('From now on, call me Boss'), { what: 'name', text: 'Call me Boss', name: 'Boss' });
  assert.deepEqual(parsePersonality('Talk like a pirate'), { what: 'wish', text: 'Talk like a pirate' });
  assert.deepEqual(parsePersonality('From now on, keep answers short.'), { what: 'wish', text: 'keep answers short' });
  assert.deepEqual(parsePersonality('Stop calling me boss'), { what: 'no-name' });
  assert.deepEqual(parsePersonality('talk normally again'), { what: 'no-style' });
  for (const text of ['Call me a taxi', 'call me later', 'Call mom', 'What should I call me?', 'Open Notepad', 'Type call me Sam', 'Act on the first email']) assert.equal(parsePersonality(text), null, text);
});

test('What WormDive notices on its own makes way first and can be corrected', () => folder(async (place) => {
  const memory = new Memory(place);
  const asked = await memory.add('I use Firefox');
  const noticed = await memory.add('Sam prefers tabs', { learned: true });
  assert.equal(noticed.learned, true);
  assert.equal((await memory.add('sam prefers tabs')).learned, undefined, 'Asking for it makes it lasting');
  const wrong = await memory.add('The project is called Alpha', { learned: true });
  await memory.add('The project is called Beta', { learned: true, instead: wrong.id });
  assert.ok(!(await memory.list()).some(({ text }) => /Alpha/.test(text)));
  for (let i = 0; i < 20; i++) await memory.add(i + ' ' + 'y'.repeat(290), { learned: true });
  const left = await memory.list();
  assert.ok(left.some(({ id }) => id === asked.id) && left.some(({ text }) => text.startsWith('19 ')) && !left.some(({ text }) => /Beta|^0 /.test(text)));
}));

test('The AI follows WORMDIVE.md and can change it', () => folder(async (place) => {
  const personality = new Personality(place), said = [];
  personality.add('talk like a surfer');
  const memory = new Memory(place);
  const abilities = new Abilities({ controller: { message: (_role, text) => said.push(text) }, personality, memory: () => memory, folder: join(place, 'plugins'), macroFile: join(place, 'macros.json'), isIdle: () => true, runTask() {}, onChange() {} });
  try {
    const task = await abilities.forTask({}, new AbortController().signal);
    assert.match(task.note, /WORMDIVE\.md[\s\S]*Talk like a surfer\./);
    await task.run('change_personality', { add: 'use metric units', remove: 'Talk like a surfer.' });
    assert.match(personality.read(), /- Use metric units\.\n$/);
    assert.doesNotMatch(personality.read(), /surfer/);
    await task.run('remember', { text: 'My notes are in Documents', asked: false });
    assert.equal((await memory.list())[0].learned, true);
    assert.deepEqual(said, ['Remembered: My notes are in Documents']);
  } finally { await abilities.dispose(); }
}));

test('Long pages are read in parts and searched without reading everything', () => {
  const text = Array.from({ length: 900 }, (_, index) => 'Row ' + index + ' costs ' + index * 3 + ' euros').join('\n') + '\nCafé opening hours: 9 to 5';
  let whole = '', offset = 0;
  do { const part = textPart(text, offset); whole += part.pageText; assert.ok(part.pageText.length <= 6000); offset = part.nextOffset; } while (offset);
  assert.equal(whole, text);
  assert.deepEqual(findText(text, 'cafe opening'), { matches: 1, found: ['Row 899 costs 2697 euros\nCafé opening hours: 9 to 5'] });
  assert.equal(findText(text, 'hours opening').matches, 1, 'Words in another order');
  const many = findText(text, 'costs');
  assert.ok(many.matches === 900 && many.more > 0 && JSON.stringify(many).length < 7000);
  assert.deepEqual(findText(text, 'nowhere'), { matches: 0, found: [] });
});
