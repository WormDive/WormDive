const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { Skills } = require('../src/skills.cjs');
const { Recipes, valid } = require('../src/recipes.cjs');

const open = (target) => ({ step: { do: 'open_app', target } }), click = (target, kind = 'button') => ({ step: { do: 'click', target }, kind });
const done = (...steps) => steps.map((entry) => entry.step ? entry : { step: entry });

async function store(t) {
  const folder = await mkdtemp(join(tmpdir(), 'wormdive-skills-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'skills.json');
  return { file, recipes: new Recipes(new Skills(file, valid)), again: () => new Recipes(new Skills(file, valid)) };
}
const message = (request, person, text) => ({ request, done: done(open('Discord'), click('Find or start a conversation'), { do: 'type', text: person }, { do: 'press', keys: ['Return'] }, { do: 'send', person, text }) });

test('a task that worked once is done without the AI the next time, with other names and words', async (t) => {
  const { recipes, again, file } = await store(t);
  const made = await recipes.learn(message('Open Discord and send Dan a message saying I am on my way.', 'Dan', 'I am on my way.'));
  assert.equal(made.ready, true);
  assert.equal(again().list()[0].name, 'open discord and send {name} a message saying {text}');
  assert.ok(!(await readFile(file, 'utf8')).includes('on my way'), 'What was written is not kept');
  const steps = again().match('Hey WormDive, can you open discord and send Mary Ann a message saying are you there?', 'WormDive').steps;
  assert.deepEqual([steps[2].text, steps[4].person, steps[4].text], ['Mary Ann', 'Mary Ann', 'Are you there?']);
  assert.equal(again().match('open Discord and send Dan a message saying see you at 5').steps[4].text, 'See you at 5.');
});

test('it leaves to the AI what it is not certain about', async (t) => {
  const { recipes } = await store(t);
  await recipes.learn(message('Open Discord and send Dan a message saying hello', 'Dan', 'hello'));
  await recipes.learn(message('Tell Dan I am late', 'Dan', 'I am late'));
  for (const text of [
    'Open Slack and send Dan a message saying hello', 'Open Discord and send Dan a message', 'Open Discord and send Dan a message saying hi and then close Discord', 'Open Discord and send Dan a message saying hi on Slack',
    'Open Discord and send him a message saying hi', 'Open Discord and send Dan and Sam a message saying hi', 'Open Discord and send Dan a message saying he should call me', 'Open Discord and send Dan a message saying um hello',
    'Tell Dan that I am late', 'Tell Dan he is late', 'Tell Sam I am late', 'Tell Dan the answer', 'Tell me a joke', 'Tell Dan', 'Do not open Discord and send Dan a message saying hello', '',
  ]) assert.equal(recipes.match(text), null, text);
  await recipes.learn(message('Tell Dan that we leave at nine', 'Dan', 'We leave at nine'));
  assert.equal(recipes.match('Tell Dan that the soup is hot').steps.at(-1).text, 'The soup is hot');
  assert.deepEqual(recipes.match('Tell Dan I will be there at 7').steps.at(-1), { do: 'send', person: 'Dan', text: 'I will be there at 7' });
});

test('tasks that depend on the moment, on reading, or on words the AI made up are no recipes', async (t) => {
  const { recipes } = await store(t);
  for (const task of [
    { request: 'Open the newest email', done: done(open('Outlook'), click('Lunch on Friday', 'item')) }, { request: 'What is in my inbox', done: done(open('Outlook')) }, { request: 'Reply to him', done: done(open('Outlook'), click('Reply')) },
    { request: 'Open Notepad and add a poem about boats', done: done(open('Notepad'), { do: 'type', text: 'The sea is wide' }) }, { request: 'Send Dan a nice message', done: done(open('Discord'), { do: 'send', person: 'Dan', text: 'You are great' }) },
    { request: 'Log in with password hunter2', done: done(open('Steam'), { do: 'type', text: 'hunter2' }) }, { request: 'Press Save', done: done(click('Save')) }, { request: 'Open Paint', done: [] }, { request: 'Remind Dan', done: done({ do: 'pc', target: 'remind', when: '17:00' }) },
  ]) assert.equal(await recipes.learn(task), null, task.request);
  assert.equal((await recipes.learn({ request: 'Export the picture', front: 'krita', done: done(click('File', 'menu item'), click('Export', 'menu item')) })).steps[0].target, 'krita', 'It starts in the app that was in front');
});

test('something found on the screen counts only after the same steps worked twice', async (t) => {
  const { recipes } = await store(t), task = { request: 'Play my gym music on Spotify', done: done(open('Spotify'), click('Workout Beats', 'item'), click('Play')) };
  assert.equal((await recipes.learn(task)).ready, false);
  assert.equal(recipes.match(task.request), null);
  assert.match(recipes.hint('play the gym music with Spotify'), /Workout Beats/, 'The AI can still use the steps');
  await recipes.learn(task);
  assert.equal(recipes.match('Please play my gym music on Spotify').steps[1].target, 'Workout Beats');
  assert.equal(recipes.hint('Close the window'), '');
});

test('a name that the user says picks another thing in a list', async (t) => {
  const { recipes } = await store(t);
  await recipes.learn({ request: 'Open the server Rust Builders on Discord', done: done(open('Discord'), click('Rust Builders', 'item')) });
  assert.equal(recipes.match('Open the server Garden Club on Discord').steps[1].target, 'Garden Club');
});

test('steps that stop working are replaced, and the ones before can be taken back', async (t) => {
  const { recipes } = await store(t), first = { request: 'Export the plan as a PDF', done: done(open('Krita'), click('Export')) };
  await recipes.learn(first);
  const match = recipes.match(first.request);
  await recipes.result(match, true, 2000);
  assert.deepEqual([recipes.list()[0].wins, recipes.list()[0].ms], [1, 2000]);
  await recipes.result(match, false);
  assert.ok(recipes.match(first.request), 'Once can be bad luck');
  await recipes.result(match, false);
  assert.equal(recipes.match(first.request), null);
  await recipes.learn({ ...first, done: done(open('Krita'), click('Save as PDF')) });
  assert.equal(recipes.match(first.request).steps[1].target, 'Save as PDF');
  assert.equal(recipes.list()[0].earlier, 1);
  recipes.skills.back(recipes.list()[0].id);
  assert.equal(recipes.skills.list()[0].steps[1].target, 'Export');
});

test('a damaged or changed file never becomes steps, and matching is quick', async (t) => {
  const { recipes, again, file } = await store(t);
  await recipes.learn(message('Open Discord and send Dan a message saying hello', 'Dan', 'hello'));
  const [item] = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, JSON.stringify([{ ...item, steps: [{ do: 'format_disk' }], fills: [] }, { ...item, fills: [{ step: 9, field: 'text', slot: 0 }] }, { id: 3 }]));
  assert.deepEqual(again().list(), []);
  await writeFile(file, 'not json');
  assert.deepEqual(again().list(), []);
  for (let i = 0; i < 299; i++) recipes.skills.add('recipe', { ...item, say: ['open', 'app' + i, ...item.say.slice(2)] });
  const began = performance.now();
  for (let i = 0; i < 20; i++) recipes.match('Open Discord and send Dan a message saying ' + 'many words '.repeat(100));
  const took = (performance.now() - began) / 20;
  t.diagnostic(took.toFixed(2) + ' ms for one request with 300 recipes');
  assert.ok(took < 25);
});
