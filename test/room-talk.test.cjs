const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');
const { aside } = require('../src/aside.cjs');
const { heardOver } = require('../src/echo.cjs');
const { parseCommand } = require('../src/local-commands.cjs');
const { Meaning } = require('../src/meaning.cjs');
const { elsewhere, quiet, WHOSE } = require('../src/pc-words.cjs');
const { asksProgress } = require('../src/progress.cjs');
const { Remarks } = require('../src/remarks.cjs');
const { placeOf, parseTaskTalk } = require('../src/side-tasks.cjs');
const { parseFollowUp, parseSignal } = require('../src/wake-phrase.cjs');

const built = path.join(__dirname, '..', 'build', 'meaning');
const meaning = fs.existsSync(path.join(built, 'deeds.bin')) ? new Meaning(built, path.join(built, 'none.json')) : null;
const near = (text, examples) => !!meaning?.near(text, examples);
const RUNNING = 'play this game and win every round';

// Where words go that are said without the name while a task runs, or have just ended one.
function goes(text, own) {
  const said = aside(text);
  if (said) return 'dropped';
  const heard = parseFollowUp(text, 'WormDive', 'during', true);
  if (heard.kind !== 'command') return heard.kind;
  if (parseSignal(text)) return 'signal';
  const steps = parseCommand(text);
  if (parseTaskTalk(text, [{ text: RUNNING, state: 'screen' }]) && !steps) return 'tasks';
  if (quiet(steps) && !elsewhere(steps, text, own)) return 'here';
  const meant = meaning?.understand(text, []);
  if (!steps && meant && quiet(parseCommand(meant.say)) && !elsewhere(parseCommand(meant.say), text, own)) return 'here by meaning';
  if (asksProgress(text, meaning)) return 'progress';
  return heard.unsure ? 'task' : { change: 'task' }[placeOf(text, RUNNING, near).where] ?? 'other task';
}

const EXPECTED = { aside: ['dropped'], meant: ['task', 'signal'], theirs: ['task', 'progress'], ours: ['here', 'here by meaning'], advice: ['task'] };
const wrong = (set) => Object.entries(set).flatMap(([kind, list]) => list.filter((text) => !EXPECTED[kind].includes(goes(text))).map((text) => kind + ': ' + text + ' (' + goes(text) + ')'));
const { built: known, separate, later } = require('./fixtures/room-talk.json');

test('Words for others, words about the game, and advice go where they belong', () => assert.deepEqual(wrong(known), []));

test('So do nearly all wordings that the rules were not written for', { skip: !meaning && 'Run "npm run setup:voice" first.' }, (t) => {
  const missed = [...wrong(separate), ...wrong(later)], count = [separate, later].flatMap((set) => Object.values(set)).flat().length;
  t.diagnostic(count - missed.length + ' of ' + count + (missed.length ? '. Missed: ' + missed.join(' | ') : ''));
  assert.ok(missed.length <= count * 0.1, missed.join('\n'));
});

test('No request is taken for a word to somebody else', () => {
  for (const { meant, theirs, ours, advice } of [known, separate, later]) for (const text of [...meant, ...theirs, ...ours, ...advice]) assert.equal(aside(text), null, text);
});

test('What follows "not you" still counts', () => {
  assert.deepEqual(['Not for you. Not you, continue.', 'Not you. Open Discord.', 'I was talking to Jake, stop.', 'Not you, the other guy.'].map((text) => aside(text)?.rest), ['continue', 'Open Discord', 'stop', '']);
  assert.deepEqual(aside('Sam, I was not talking to you', 'Sam'), { rest: '' });
  assert.equal(heardOver('I was not talking to you', 'Here is what I found about Rome', 'WormDive').ends, true);
});

test('A timer or a recording that is ours is still answered here', () => {
  for (const [text, own] of [['stop the timer', { kinds: ['timer'] }], ['cancel the alarm', { kinds: ['alarm'] }], ['how much time is left on the timer', { kinds: ['timer'] }], ['stop recording', { recording: true }], ['what are you waiting for', { watching: true }]]) {
    assert.ok(!elsewhere(parseCommand(text), text, own), text);
    assert.ok(elsewhere(parseCommand(text), text), text);
  }
  assert.ok(elsewhere(parseCommand('stop the timer'), 'stop the timer', { kinds: ['alarm', 'reminder'] }));
  assert.ok(WHOSE.test('what timers do I have') && !WHOSE.test('check the timer'));
});

// The part of the main process that drops what was taken wrongly.
function main(session) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8').replaceAll('\r\n', '\n');
  const part = 'let taken = null;\n' + source.slice(source.indexOf('function takeBack('), source.indexOf('// unsure: heard without the name'));
  const removed = [], stopped = [], controller = { session, messages: [{ role: 'user', text: 'Play' }, { role: 'user', text: 'Pass the salt' }], chat: { remove: (text) => removed.push(text) }, message() {}, snapshot: () => ({}), stop: () => stopped.push('task') };
  const side = { tasks: ['wash up'], stop: ([task]) => stopped.push(task) }, world = { controller, side, run: { prompts: ['Play', 'told: Pass the salt'] }, renewControl() {}, renderState() {}, Date, TAKEN_BACK: 60_000 };
  runInNewContext(part + '\nfunction take(what) { taken = what; }', world);
  return { world, controller, removed, stopped };
}

test('What was taken wrongly is dropped, and the task goes on', () => {
  const remarks = Object.assign(new Remarks(), { open: true }), session = { request: 'Play\nPass the salt', remarks };
  const { world, controller, removed, stopped } = main(session), last = { said: 'Pass the salt', at: Date.now(), session, instruction: 'told: Pass the salt', request: 'Play', standing: null };
  world.take(last);
  world.takeBack(false);
  assert.deepEqual([session.request, [...world.run.prompts], removed, stopped], ['Play', ['Play'], ['Pass the salt'], []]);
  assert.deepEqual(controller.messages.map(({ text }) => text), ['Play']);
  assert.match(remarks.said[0], /“Pass the salt”, was meant for someone else/);
  world.takeBack(false);
  world.take({ ...last, at: Date.now() - 90_000 });
  world.takeBack(false);
  assert.equal(remarks.said.length, 1, 'Nothing, or something long ago, disturbs no task');
});

test('A task that began with words for somebody else ends, unless it is to go on', () => {
  const session = { request: 'Pass the salt' }, { world, stopped } = main(session), last = { said: 'Pass the salt', at: Date.now(), session, began: true };
  world.take(last);
  world.takeBack(true);
  assert.deepEqual(stopped, []);
  world.take(last);
  world.takeBack(false);
  world.take({ said: 'Wash up', at: Date.now(), task: 'wash up' });
  world.takeBack(false);
  assert.deepEqual(stopped, ['task', 'wash up']);
});
