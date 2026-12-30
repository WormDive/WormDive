const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { Controller } = require('../src/controller.cjs');
const { SideTasks, placeOf, parseTaskTalk, usesScreen } = require('../src/side-tasks.cjs');

function setup({ limit = 3, approvals = 'important', work } = {}) {
  const native = Object.assign(new EventEmitter(), { request: async () => ({}), arm() {} });
  const controller = new Controller(native, { approvals });
  controller.display = 'one';
  controller.pump = () => {};
  const reports = [], shown = [], ends = new Map();
  const side = controller.sideTasks = new SideTasks({
    controller, limit: () => limit, busy: () => !!controller.session, free: () => !controller.session, show: (task) => shown.push(task.text), report: (task, session, result) => reports.push([task.text, result]),
    work: work ?? ((desk, task, signal) => new Promise((resolve, reject) => { ends.set(task.text, resolve); signal.addEventListener('abort', () => reject(signal.reason)); })),
  });
  return { controller, side, reports, shown, ends };
}

test('What is said during a task changes it, unless it is plainly another job', () => {
  const running = 'draw a cat with a hat in Paint';
  for (const text of ['make it bigger', 'add a sun and some clouds', 'no, a dog', 'after that, save it as a png', 'write hello under the cat', 'what are you doing?', 'use a thicker brush', "while you're at it, make the hat red", 'how much is left?'])
    assert.equal(placeOf(text, running).where, 'change', text);
  for (const text of ['meanwhile find the biggest files in my downloads', 'while you do that, check my email', 'in the background, look up flight prices to Rome', 'how many calories are in an avocado?', 'separately: rename my photos by date'])
    assert.equal(placeOf(text, running).where, 'beside', text);
  for (const text of ['when you are done, play some music', 'after that open Spotify', 'once that is finished email Sam the results']) assert.equal(placeOf(text, running).where, 'after', text);
  assert.deepEqual(placeOf('oh and in the meantime, check my email', running), { where: 'beside', text: 'check my email' });
  assert.equal(placeOf('convert the report in my documents to pdf', running).where, 'ask');
  assert.ok(usesScreen('open the calculator') && usesScreen('write a poem in Obsidian', ['Obsidian']) && !usesScreen('find the biggest files in my downloads', ['Obsidian']));
  const reads = 'look up the price on the website of the shop in Chrome';
  assert.deepEqual([usesScreen(reads, ['Google Chrome', 'Chrome']), usesScreen(reads, ['Google Chrome', 'Chrome'], true), usesScreen('play a song on YouTube', [], true), usesScreen('open the pricing page', [], true)], [true, false, true, true]);
});

test('Tasks can be counted, listed, and stopped by what they are about', () => {
  const tasks = [{ text: 'find the biggest files in my downloads', state: 'working' }, { text: 'play some music', state: 'waiting' }], what = (text) => parseTaskTalk(text, tasks);
  assert.deepEqual([what('run up to 5 tasks at once'), what('only do one task at a time')], [{ what: 'limit', count: 1 + 4 }, { what: 'limit', count: 1 }]);
  assert.equal(what('do two things at once: draw and sing'), null);
  for (const text of ['what is running right now?', 'what are you working on', 'how many tasks are running']) assert.equal(what(text)?.what, 'list', text);
  for (const text of ['stop everything', 'cancel all tasks']) assert.equal(what(text)?.what, 'stop-all', text);
  assert.deepEqual(what('stop the download task').tasks, [tasks[0]]);
  assert.equal(what('stop the music').sure, false);
  assert.equal(what('stop'), null);
  assert.equal(parseTaskTalk('what is running right now?', []), null);
});

test('No more AI tasks run than allowed, and the one on the screen counts', async () => {
  const { controller, side, reports, ends } = setup({ limit: 2 });
  controller.start('AI', 'on the screen', 'control');
  for (const text of ['one', 'two']) side.add({ text });
  assert.deepEqual(side.view().map(({ state }) => state), ['working', 'waiting']);
  ends.get('one')('first answer');
  await delay(5);
  assert.deepEqual(reports, [['one', { answer: 'first answer' }]]);
  assert.deepEqual(side.view().map(({ title, state }) => [title, state]), [['two', 'working']]);
  assert.equal(controller.session.title, 'on the screen');
  side.stopAll();
  await delay(5);
  assert.equal(side.tasks.length, 0);
  assert.equal(reports.length, 1, 'A stopped task reports nothing');
  assert.ok(controller.session, 'The task on the screen goes on');
});

test('What needs the screen waits for it, and not after the user stopped', () => {
  const { controller, side, shown } = setup();
  const session = controller.start('AI', 'on the screen', 'control');
  side.add({ text: 'open Spotify', screen: true });
  assert.deepEqual(shown, []);
  side.hold();
  controller.end(session, 'Stopped');
  side.next();
  assert.deepEqual([shown, side.view()[0].state], [[], 'held']);
  side.goOn();
  assert.deepEqual([shown, side.tasks.length], [['open Spotify'], 0]);
});

test('A task without the screen cannot reach it, and goes into the line when it needs it', async () => {
  const refused = [];
  const { controller, side, reports } = setup({ work: async (desk, task, signal) => {
    for (const name of ['observe', 'click', 'run_plan', 'open_item']) await desk.runTool(desk.session, name, {}, signal).catch((error) => refused.push(error.message));
    await assert.rejects(desk.observe(desk.session));
    desk.session.progress = { effects: ['Saved the file a.txt.'] };
    await desk.withExit({ tools: [], run: async () => ({}) }).run('needs_screen', { left: 'click the button' });
    signal.throwIfAborted();
  } });
  const session = controller.start('AI', 'on the screen', 'control');
  side.add({ text: 'do both' });
  await delay(10);
  assert.equal(refused.length, 4);
  assert.ok(refused.every((text) => /without the screen/.test(text)));
  assert.deepEqual(reports, [['do both', { moved: true }]]);
  assert.deepEqual([side.tasks[0].screen, side.tasks[0].done, side.tasks[0].left], [true, ['Saved the file a.txt.'], 'click the button']);
  assert.equal(controller.session, session);
  side.stopAll();
});

test('Questions of several tasks come one after another, and each answer reaches its own task', async () => {
  const answers = {};
  const { controller, side } = setup({ work: async (desk, task, signal) => { answers[task.text] = await desk.askReview(desk.session, 'Delete ' + task.text + '?', signal, { must: true }); return 'ok'; } });
  const session = controller.start('AI', 'on the screen', 'control');
  const main = controller.askReview(session, 'Send it?');
  for (const text of ['one', 'two', 'three']) side.add({ text });
  await delay(5);
  assert.equal(controller.review.reason, 'Send it?');
  controller.answerReview(controller.review.id, true);
  assert.equal(await main, true);
  assert.equal(controller.review.reason, 'For “one”: Delete one?');
  // The end of the task on the screen answers nothing for the others.
  controller.end(session, 'Finished');
  assert.equal(controller.review.reason, 'For “one”: Delete one?');
  controller.answerReview(controller.review.id, false);
  await delay(5);
  assert.equal(controller.review.reason, 'For “two”: Delete two?');
  side.stop(side.tasks.filter(({ text }) => text === 'two'));
  await delay(5);
  assert.equal(controller.review?.reason, 'For “three”: Delete three?');
  controller.answerReview(controller.review.id, true);
  await delay(5);
  assert.deepEqual([answers.one, answers.two, answers.three], [false, undefined, true]);
});

test('Full access asks nothing except what cannot be undone, as on the screen', async () => {
  const seen = [];
  const { controller, side } = setup({ approvals: 'never', work: async (desk, task, signal) => { seen.push(await desk.askReview(desk.session, 'Run it?', signal)); await desk.askReview(desk.session, 'Delete it?', signal, { must: true }); } });
  side.add({ text: 'one' });
  await delay(5);
  assert.deepEqual([seen, controller.review?.reason], [[true], 'For “one”: Delete it?']);
  side.stopAll();
});
