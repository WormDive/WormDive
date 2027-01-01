const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { Controller } = require('../src/controller.cjs');
const { SideTasks, pauseFor, parseTaskTalk, needsFront } = require('../src/side-tasks.cjs');

function setup(t, { work, limit = 3, ...more } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-jobs-')), file = path.join(folder, 'jobs.json');
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const native = Object.assign(new EventEmitter(), { request: async (method) => method === 'idle' ? 0 : {}, arm() {} });
  const make = (how = work) => {
    const controller = Object.assign(new Controller(native, { approvals: 'important' }), { display: 'one', pump() {} }), reports = [], shown = [];
    const side = controller.sideTasks = new SideTasks({ controller, file, limit: () => limit, busy: () => false, free: () => !controller.session, show: (task) => shown.push(task), report: (task, _session, result) => reports.push([task.text, result]), work: how, ...more });
    return { controller, side, reports, shown };
  };
  return { ...make(), make, file, saved: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}
const begin = (desk) => desk.session.progress = { effects: [], remaining: 48 };
const forever = (_desk, _task, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));

test('a job goes on after a restart with what was done and its own notes', async (t) => {
  const seen = [], first = setup(t, { work: async (desk, task, signal) => {
    begin(desk).effects.push('Renamed 40 files.');
    await desk.withExit({ tools: [], run() {} }).run('job_notes', { notes: 'Folder A is done, B is next.' });
    return forever(desk, task, signal);
  } });
  first.side.add({ text: 'sort all my photos' });
  await delay(20);
  first.side.close();
  await delay(10);
  const again = first.make(async (_desk, task) => { seen.push(task); return 'All sorted.'; }), jobs = again.side.restore();
  assert.equal(jobs.length, 1);
  await delay(20);
  assert.deepEqual([seen[0].text, seen[0].notes, seen[0].done, seen[0].resumed], ['sort all my photos', 'Folder A is done, B is next.', ['Renamed 40 files.'], true]);
  assert.deepEqual(again.reports, [['sort all my photos', { answer: 'All sorted.' }]]);
  assert.deepEqual(first.saved(), [], 'What is done does not come back');
});

test('stopping a job for good takes it out of the file, and a broken file stops nothing', async (t) => {
  const { side, saved, file, make } = setup(t, { work: forever });
  side.add({ text: 'watch the prices' });
  await delay(10);
  assert.equal(saved().length, 1);
  side.stopAll();
  await delay(10);
  assert.deepEqual(saved(), []);
  for (const broken of ['{', '5', '[{"id":4},null,{"id":"a","text":""}]']) { fs.writeFileSync(file, broken); assert.deepEqual(make().side.restore(), []); }
});

test('after a restart, the mouse does not start moving by itself', async (t) => {
  const { side, file, make } = setup(t, { work: forever });
  side.held = true;
  fs.writeFileSync(file, JSON.stringify([{ id: 'a', text: 'draw a cat', screen: true }]));
  const again = make();
  again.side.restore();
  await delay(20);
  assert.equal(again.shown.length, 0);
  again.side.goOn();
  assert.equal(again.shown[0].text, 'draw a cat');
});

test('a used up plan and a lost connection only pause it, and one word starts it sooner', async (t) => {
  let fails = 2;
  const { side, reports } = setup(t, { work: async (desk) => { begin(desk).effects.push('step'); if (fails-- > 0) throw Object.assign(new Error('You have hit your limit'), { retryAt: Date.now() + 3_600_000 }); return 'Done.'; } });
  side.add({ text: 'check every invoice' });
  await delay(10);
  assert.equal(side.view()[0].state, 'paused');
  assert.match(side.said(), /Going on later by themselves/);
  assert.equal(parseTaskTalk('go on with the next one', side.list()).what, 'go-on');
  side.goOn();
  await delay(10);
  side.goOn();
  await delay(10);
  assert.deepEqual(reports.map(([, { paused, answer }]) => paused?.why ?? answer), ['limit', 'Done.'], 'It is told once');
});

test('only what passes by itself is waited for', () => {
  const why = (message, more) => pauseFor(Object.assign(new Error(message), more), 0, 1000)?.why ?? null;
  for (const message of ['Every account is waiting for its limit to reset.', 'You’ve hit your limit · resets 3pm', '429 Too Many Requests', 'Claude usage limit reached']) assert.equal(why(message), 'limit', message);
  for (const message of ['fetch failed', 'getaddrinfo ENOTFOUND api.openai.com', 'read ECONNRESET']) assert.equal(why(message), 'internet', message);
  for (const message of ['Your credit balance is too low', '401 invalid api key', 'The file was not found.', 'The AI got nothing done in 48 steps']) assert.equal(why(message), null, message);
  assert.equal(pauseFor(Object.assign(new Error('rate limit'), { retryAt: 9000 }), 0, 1000).until, 9000);
  assert.ok(pauseFor(new Error('fetch failed'), 20, 0).until <= 15 * 60_000);
});

test('a full conversation goes on in a new one, but not for ever', async (t) => {
  let runs = 0;
  const { side, reports } = setup(t, { work: async (desk, task) => {
    begin(desk).effects.push(...task.done, ...(++runs < 3 ? ['part ' + runs] : []));
    throw new Error('This model’s maximum context length is 200000 tokens');
  } });
  side.add({ text: 'read all the books' });
  await delay(40);
  assert.equal(runs, 3);
  assert.match(reports[0][1].error.message, /maximum context/);
});

test('a question waits for its answer while other jobs go on', async (t) => {
  const waits = [], { controller, side, reports } = setup(t, { limit: 1, wait: (ms, _value, { signal }) => new Promise((resolve, reject) => { waits.push(ms); signal.addEventListener('abort', () => reject(signal.reason)); }),
    work: async (desk, task, signal) => task.text === 'other job' ? 'Other done.' : await desk.askReview(desk.session, 'Delete the old copies?', signal) ? 'Deleted.' : 'Kept.' });
  side.add({ text: 'clean up my backups' });
  await delay(5);
  const { id } = controller.review;
  controller.answerReview(id, 'later');
  await delay(5);
  assert.equal(side.view()[0].state, 'asks');
  assert.match(side.said(), /Waiting for your answer: “clean up my backups”: Delete the old copies\?/);
  side.add({ text: 'other job' });
  await delay(5);
  assert.deepEqual(reports, [['other job', { answer: 'Other done.' }]]);
  side.goOn();
  await delay(5);
  assert.notEqual(controller.review.id, id, 'It asks again');
  controller.answerReview(controller.review.id, true);
  await delay(5);
  assert.deepEqual(reports[1], ['clean up my backups', { answer: 'Deleted.' }]);
  assert.deepEqual(waits, [300_000]);
});

test('apps are used behind, unless the work has to be seen', () => {
  for (const text of ['fill in the table in Excel', 'rename the layers in Photoshop', 'open my mail and sort it']) assert.equal(needsFront(text), false, text);
  for (const text of ['draw a cat in Paint', 'play this level', 'show me the biggest files']) assert.equal(needsFront(text), true, text);
});
