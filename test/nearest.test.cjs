const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { WordSense } = require('../src/word-sense.cjs');
const { useSense, nearest, opposed, meant, mended } = require('../src/nearest.cjs');
const { Lessons } = require('../src/lessons.cjs');
const { Recipes, valid } = require('../src/recipes.cjs');
const { Skills } = require('../src/skills.cjs');
const { ChatMemory } = require('../src/chat-memory.cjs');
const { fitting } = require('../src/connect-mcp.cjs');
const known = require('./fixtures/by-meaning.cjs');

const built = path.join(__dirname, '..', 'build', 'meaning');
const skip = !fs.existsSync(path.join(built, 'words.bin')) && 'Run "npm run setup:voice" first.';
const sense = skip ? null : new WordSense(built);
const open = (target) => ({ step: { do: 'open_app', target } });

async function stores(t) {
  useSense(sense);
  t.after(() => useSense(null));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-nearest-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const names = {}, lessons = new Lessons(path.join(root, 'lessons.json')), recipes = new Recipes(new Skills(path.join(root, 'skills.json'), valid)), chat = new ChatMemory();
  fs.writeFileSync(lessons.file, JSON.stringify(Object.entries(known.lessons).map(([key, [app, task]], i) => { names[task] = key; return { id: i + 1, app, task, way: 'Use the menu.', added: '2026-01-01T00:00:00Z' }; })));
  for (const [key, [request, app]] of Object.entries(known.recipes)) assert.ok(await recipes.learn({ request, done: [open(app), { step: { do: 'click', target: 'Go ' + key }, kind: 'button' }] }), key);
  for (const [user, model] of [...Object.values(known.chat), ...Array(4).fill(['Next slide', 'Done.'])]) { chat.add({ role: 'user', text: user }); chat.add({ role: 'model', text: model }); }
  const tools = Object.entries(known.tools).map(([name, description]) => ({ name, description }));
  return {
    lessons, recipes, chat, tools,
    ask: {
      lessons: async (text) => (await lessons.fitting(text)).map(({ task }) => names[task]),
      recipes: async (text) => [...recipes.hint(text).matchAll(/"Go (\w+)"/g)].map(([, key]) => key),
      chat: async (text) => { const shown = chat.context(text).split(/\n(?:Other earlier|Newest)/)[0]; return Object.keys(known.chat).filter((key) => shown.includes('user: ' + known.chat[key][0])); },
      tools: async (text) => { const found = fitting(tools, text); return found.map(({ name }) => name); },
    },
  };
}

test('What fits comes back in other words, and look-alikes mostly do not', { skip }, async (t) => {
  const { ask } = await stores(t), requests = Object.values(known.requests).flat();
  assert.ok(requests.length >= 120);
  // The numbers were tuned on every other subject (even). The rest was only counted. Shared words alone found 9 of 32 notes there, 0 of 10 steps, 8 of 13 messages, and 5 of 8 tools.
  const least = { lessons: [[33, 15], [21, 16]], recipes: [[9, 7], [8, 6]], chat: [[14, 4], [9, 2]], tools: [[14, 4], [6, 3]] };
  for (const [kind, list] of Object.entries(known.requests)) {
    const subjects = Object.keys(known[kind]), right = [[0, 0], [0, 0]];
    for (const [subject, text, fits] of list) if ((await ask[kind](text)).includes(subject) === fits) right[subjects.indexOf(subject) % 2][fits ? 0 : 1]++;
    right.forEach((half, i) => half.forEach((count, j) => assert.ok(count >= least[kind][i][j], kind + ' ' + JSON.stringify(right))));
  }
  for (const text of known.unrelated) assert.deepEqual([await ask.lessons(text), await ask.recipes(text)], [[], []], text);
});

test('An opposite, another app, and removing something are told apart, although their words are alike', { skip }, async (t) => {
  const { ask } = await stores(t);
  for (const [text, key] of [['turn off push to talk', 'ptt'], ['unmute the channel', 'mute'], ['Abwesenheitsnotiz ausschalten', 'abwesend'], ['stop sharing the screen', 'share'], ['delete the top row', 'freeze'], ['mute the channel in Slack', 'mute'], ['blur the background in Zoom', 'blur'], ['make the picture bigger', 'small']])
    assert.ok(!(await ask.lessons(text)).includes(key), text);
  const against = (a, b) => opposed(meant(a), meant(b));
  assert.ok(against('disconnect the headset', 'connect a headset') && against('turn the volume down', 'raise the volume'));
  // The same word in both is no opposite of itself, and neither is "display" one of "play".
  for (const [a, b] of [['the default browser', 'change the default browser'], ['display the video', 'play the video'], ['disable the alerts', 'turn off notifications']]) assert.ok(!against(a, b), a);
  // An app that is written small counts when it is on the PC, and only where a place is said.
  const list = [{ text: 'mute a channel', app: 'Discord' }, { text: 'attach photos to a message', app: 'Signal' }], best = (text, apps) => nearest(text, list, { apps }).map(({ entry }) => entry.app);
  assert.deepEqual([best('mute the channel in slack', ['Slack']), best('mute the channel in slack', []), best('send a message with photos', ['Photos'])], [[], ['Discord'], ['Signal']]);
});

test('A long request with several parts finds the note for each of them', { skip }, async (t) => {
  const { ask } = await stores(t);
  const found = await ask.lessons('Write a friendly letter to the landlord about the broken heating and the noise in the yard, use a formal tone, then save the letter as a pdf file. After that number the pages.');
  assert.ok(found.includes('pdf') && found.includes('pages'), String(found));
});

test('Meaning never runs steps by itself', { skip }, async (t) => {
  const { recipes } = await stores(t);
  for (const [, text] of known.requests.recipes) assert.equal(recipes.match(text), null, text);
  assert.equal(recipes.match('Turn on the night light')?.steps[1].target, 'Go night');
});

test('Older messages come back for a question in other words, with the sentence that answers it', { skip }, (t) => {
  useSense(sense);
  t.after(() => useSense(null));
  const chat = new ChatMemory(), say = (user, model) => { chat.add({ role: 'user', text: user }); chat.add({ role: 'model', text: model }); };
  const filler = 'The report has many pages and each of them was checked with care. '.repeat(20);
  say('Which present did we choose for my sister?', 'A starter set with clay costs 39 euros.');
  say('Read the contract for the flat to me', filler + 'The rent goes up by forty euros in May. ' + filler);
  say('Tell Lukas I will be ten minutes late', 'Sent.');
  for (let i = 0; i < 20; i++) say('Next slide ' + i, 'Done.');
  const older = (text) => chat.context(text).split('\nOther earlier')[0];
  assert.match(older('what gift was it'), /clay costs 39/);
  assert.match(older('what does the agreement for my apartment say about higher costs'), /rent goes up by forty/);
  assert.doesNotMatch(older('Tell Emma I will be there soon'), /Lukas/);
  // Told apart by what they mean although the chat was read back from a file.
  assert.match(ChatMemory.from(JSON.stringify(chat)).context('what gift was it'), /clay costs 39/);
});

test('A search in a server gives the few tools that fit, the best first', { skip }, async (t) => {
  const { tools } = await stores(t), names = (text) => fitting(tools, text).map(({ name }) => name);
  assert.equal(names('dollars to euros')[0], 'get_exchange_rate');
  assert.ok(names('make a new page in my workspace').length <= 12, 'The word "a" is in every tool');
  assert.ok(names('switch on the lamp').includes('turn_on_light') && !names('switch on the lamp').includes('turn_off_light'));
  assert.ok(names('star_repo').includes('star_repository'), 'Part of a name is enough');
  assert.equal(names('').length, tools.length);
});

test('Without the word list, and in other alphabets, the words decide as before', { skip }, async (t) => {
  const { lessons, ask } = await stores(t);
  await lessons.add({ task: 'Экспорт документа в PDF', app: 'Writer', way: 'File, Export.' });
  assert.deepEqual((await lessons.fitting('Экспорт документа')).map(({ app }) => app), ['Writer']);
  assert.deepEqual(await lessons.fitting('Закрыть все окна'), []);
  useSense(null);
  assert.deepEqual(await ask.lessons('Please export this document to PDF'), ['pdf']);
  assert.deepEqual(await ask.lessons('silence the news channel'), []);
});

test('A slip of a letter is mended only when the word is in no list', { skip }, () => {
  useSense(sense);
  const there = () => new Set(['export', 'document', 'house']);
  assert.equal(mended('exprot the documnet of the horse', there), 'export the document of the horse');
  useSense(null);
});

test('It is fast with many notes, and their meaning is worked out only once', { skip }, async (t) => {
  const { lessons } = await stores(t), words = [...sense.names.keys()].filter((word) => /^[a-z]{4,9}$/.test(word));
  fs.writeFileSync(lessons.file, JSON.stringify(Array.from({ length: 1000 }, (_, i) => ({ id: i + 1, app: words[i], task: Array.from({ length: 5 }, (_, j) => words[(i * 37 + j * 911) % words.length]).join(' '), way: 'w', added: '2026' }))));
  await lessons.ready();
  const { measure } = sense;
  let worked = 0;
  sense.measure = function (text) { worked++; return measure.call(this, text); };
  t.after(() => { delete sense.measure; });
  const times = [];
  for (let i = 0; i < 40; i++) { await lessons.list(); const start = performance.now(); await lessons.fitting(words[i * 3] + ' the ' + words[i * 7] + ' page'); times.push(performance.now() - start); }
  assert.ok(worked < 40 * 12, 'Only the request is new: ' + worked);
  assert.ok(times.sort((a, b) => a - b)[20] < 25, times[20].toFixed(1) + ' ms');
});
