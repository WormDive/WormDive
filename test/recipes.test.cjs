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

test('small differences in the wording do not matter', async (t) => {
  const { recipes } = await store(t);
  await recipes.learn({ request: 'Open Krita and export the picture as a PDF', done: done(open('Krita'), click('Export')) });
  for (const text of ['launch krita and export my picture as PDF', 'Please open up Krita and export the picture as a pdf now', 'Can you start Krita and just export picture as a PDF?', 'open krita and exprot the picture as a pdf', 'Open Krita and export the pictur as a PDF'])
    assert.equal(!!recipes.match(text), text !== 'open krita and exprot the picture as a pdf', text);
  for (const text of ['Open Krita and export the picture as a PNG', 'Open Krita and import the picture as a PDF', 'Open Krita and do not export the picture as a PDF', 'Close Krita and export the picture as a PDF']) assert.equal(recipes.match(text), null, text);
  await recipes.learn(message('Text Dan that I am late', 'Dan', 'I am late'));
  assert.equal(recipes.match('tell Sam that the soup is hot').steps.at(-1).text, 'The soup is hot');
});

test('after a failed step, the steps count once they worked without one', async (t) => {
  const { recipes } = await store(t), steps = done(open('Krita'), click('File', 'menu item'), click('Export')), task = { request: 'Export the drawing', done: steps };
  assert.equal((await recipes.learn({ ...task, detourAt: 1 })).ready, false);
  assert.match(recipes.hint('export the drawing in Krita'), /Export/, 'The AI can still use them');
  assert.equal((await recipes.learn({ ...task, detourAt: 1 })).ready, false, 'The same wrong turn again proves nothing');
  assert.equal((await recipes.learn(task)).ready, true);
  assert.equal(recipes.match(task.request).steps.length, 3);
  assert.equal((await recipes.learn({ request: 'Print the drawing', done: done(open('Krita'), click('Edit'), { do: 'press', keys: ['Escape'] }, click('Print')), detourAt: 1 })).ready, false);
});

test('a task that ended with a failed step is no recipe', async (t) => {
  const { recipes } = await store(t), task = { request: 'Archive my old notes', done: done(open('Krita')) };
  assert.equal(await recipes.learn({ ...task, detourAt: 1 }), null);
  assert.equal(await recipes.learn({ ...task, detourAt: 1 }), null);
  assert.deepEqual([recipes.match(task.request), recipes.hint(task.request)], [null, '']);
});

test('what the user called wrong stays off until it is done in another way', async (t) => {
  const { recipes, again } = await store(t), task = { request: 'Clean up my sketches', done: done(open('Krita'), click('Archive')) };
  const { id } = await recipes.learn(task), match = recipes.match(task.request);
  await recipes.result(match, true, 100);
  await recipes.wrong(match.id);
  for (let i = 0; i < 3; i++) {
    const now = again();
    assert.equal(await now.learn(task), null, 'The same steps again are as wrong as before');
    assert.deepEqual([now.match(task.request), now.hint(task.request)], [null, '']);
  }
  const other = { ...task, done: done(open('Krita'), click('Sort')) }, later = again();
  assert.deepEqual([(await later.learn(other)).id, later.match(task.request).steps[1].target], [id, 'Sort']);
  assert.equal(await later.learn(task), null);
  assert.equal(again().match(task.request).steps[1].target, 'Sort', 'The wrong way does not replace the good one');
});

test('recipes of an older version are still used', async (t) => {
  const { recipes, again, file } = await store(t), task = { request: 'Export the plan', done: done(open('Krita'), click('Export')) };
  await recipes.learn(task);
  const [item] = JSON.parse(await readFile(file, 'utf8'));
  assert.ok(!('wrong' in item));
  for (const wrong of [undefined, null, 'x', {}]) { await writeFile(file, JSON.stringify([{ ...item, wrong }])); assert.ok(again().match(task.request)); }
});

test('clicks and drawings by position are kept too', async (t) => {
  const { recipes, again } = await store(t), look = { width: 28, height: 28, step: 2, x: 28, y: 28, data: 'AAAA' }, window = { width: 1600, height: 900 };
  const place = { do: 'hand', action: 'click', x: 0.5, y: 0.5, window, look };
  const picture = { do: 'hand', action: 'picture', window, picture: { width: 400, height: 300, area: { x: 0.1, y: 0.2, toX: 0.6, toY: 0.9 }, shapes: [{ path: 'M0 0H100V100Z', color: '#ff0000', fill: true }] } };
  await recipes.learn({ request: 'Draw me a house in Paint', done: done(open('Paint'), place, picture) });
  assert.deepEqual(again().match('draw a house in Paint').steps.slice(1), [place, picture]);
  assert.ok(!recipes.hint('draw a house in Paint').includes('AAAA'));
  assert.equal(await recipes.learn({ request: 'Draw a huge thing', done: done(open('Paint'), { ...picture, picture: { ...picture.picture, shapes: Array(40).fill({ path: 'M' + '1 '.repeat(1400) }) } }) }), null, 'Too long to keep');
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

test('the place may be said first or last, as long as nothing else changes', async (t) => {
  const { recipes } = await store(t), steps = (task) => recipes.match(task)?.steps.map(({ target }) => target);
  await recipes.learn({ request: 'Open the server Rust Builders on Discord', done: done(open('Discord'), click('Rust Builders', 'item')) });
  await recipes.learn({ request: 'In Krita export the picture', done: done(open('Krita'), click('Export')) });
  assert.deepEqual(steps('On Discord, open the server Rust Builders'), ['Discord', 'Rust Builders']);
  assert.deepEqual(steps('Please pull up the server Rust Builders on Discord'), ['Discord', 'Rust Builders']);
  assert.deepEqual(steps('Hey, can you export the picture in Krita please'), ['Krita', 'Export']);
  for (const text of ['On Discord, open the server', 'On Slack, open the server Rust Builders', 'Do not export the picture in Krita', 'Export the picture in Krita and in Paint', 'On Discord and Slack open the server Rust Builders'])
    assert.equal(recipes.match(text), null, text);
  // Here the order says who gets what.
  await recipes.learn({ request: 'Put Chrome left and Notepad right', done: done({ do: 'window', target: 'Chrome', change: 'left' }, { do: 'window', target: 'Notepad', change: 'right' }) });
  assert.equal(recipes.match('Put Notepad left and Chrome right'), null);
  // Free text is never cut apart.
  await recipes.learn(message('Send Dan a message saying hello', 'Dan', 'hello'));
  assert.equal(recipes.match('On Slack send Dan a message saying hello'), null);
});
