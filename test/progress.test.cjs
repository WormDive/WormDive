const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const os = require('node:os');
const { asksProgress, progress } = require('../src/progress.cjs');
const { Turns } = require('../src/ai-turns.cjs');
const { Meaning } = require('../src/meaning.cjs');
const { pauseFor } = require('../src/turn-end.cjs');
const { kindOf } = require('../src/app-choice.cjs');

const meaning = new Meaning(path.join(__dirname, '..', 'build', 'meaning'), path.join(os.tmpdir(), 'wormdive-none.json'));

test('a question about how far a task is does not go to the AI, and a wish for a change does', () => {
  for (const text of ['Why is it taking so long?', 'dude how long', 'how come it takes this long', 'are you still there', 'are you done yet', 'where are we at', 'what is the status', 'is this thing stuck', 'man this takes ages', 'any progress?', 'how many more minutes'])
    assert.equal(asksProgress(text, meaning), true, text);
  for (const text of ['But it’s taking so long you don’t have to make it crazy quality', 'It does look like you missed a couple spots on the trees', 'why did you click that', 'how long is the video', 'is my upload finished', 'how far is Berlin', 'any news from Dan',
    'what is happening on this page', 'what is he doing', 'do it faster', 'now draw a house', 'are you sure', 'did you find it', 'you should dodge the obstacles']) assert.equal(asksProgress(text, meaning), false, text);
  assert.equal(asksProgress('Why is it taking so long?', null), false);
});

test('the answer says what goes on', () => {
  assert.equal(progress({ status: 'Drawing, 40%', seconds: 33, last: 'switched to “Paint”' }), 'Still on it, for 35 seconds now. Right now: drawing, 40%. Last step: switched to “Paint”.');
  assert.equal(progress({ status: 'Thinking', seconds: 130, ai: 'ChatGPT' }), 'Still on it, for about 2 minutes now. I’m waiting for ChatGPT to say what comes next.');
});

test('a complete sentence is not waited for as long, and half of one still is', () => {
  for (const text of ['Okay, I just want you to draw me a quick picture of a forest.', 'What does this error mean?']) assert.equal(pauseFor(text), 1.1, text);
  for (const text of ['I want you to go to the', 'So I was thinking.', 'I need to']) assert.ok(pauseFor(text) >= 3, text);
  assert.ok(pauseFor('Tell Dan I am late.') > 2, 'A message can go on');
});

test('drawing is recognized however it is asked for', () => {
  for (const text of ['Okay, I just want you to draw me a quick picture of a forest.', 'Why don’t you draw us a castle?', 'I really need you to sketch a car', 'how about you paint me a sunset', 'maybe draw a boat']) assert.equal(kindOf(text), 'draw', text);
  for (const text of ['how do I draw a fox?', 'why don’t you like drawing?', 'i want to draw a conclusion']) assert.equal(kindOf(text), null, text);
});

test('a turn is over before the next one begins, and one that does not stop is told', async () => {
  const seen = [], turns = new Turns(() => { seen.push('stop'); setTimeout(() => turns.ended(), 20); }), stop = new AbortController();
  setTimeout(() => stop.abort(), 10);
  await assert.rejects(turns.run(async () => { seen.push('one'); }, stop.signal), { name: 'AbortError' });
  assert.equal(await turns.run(async (turn) => { seen.push('two'); turn.resolve('yes'); }), 'yes');
  // It has its answer, but the program is still at it.
  assert.equal(await turns.run(async () => { seen.push('three'); turns.ended().resolve('done'); }), 'done');
  assert.deepEqual(seen, ['one', 'stop', 'two', 'stop', 'three']);
  const deaf = new Turns(() => {}, 30), leave = new AbortController();
  setTimeout(() => leave.abort(), 10);
  await assert.rejects(deaf.run(async () => {}, leave.signal), /did not stop in time/);
});
