const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { EventEmitter } = require('node:events');
const { Controller } = require('../src/controller.cjs');
const { Meetings } = require('../src/meeting.cjs');
const { MeetingListener } = require('../src/meeting-listener.cjs');

async function listener(t, { fail = '', transcribe = async () => 'We should ship it on Friday.' } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'wormdive-meeting-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const meetings = new Meetings(folder), told = [], closed = [];
  const meeting = new MeetingListener({
    meetings, look: async () => { await delay(5); return { window: '', samples: [] }; },
    speech: () => ({ transcribe, close: () => closed.push('speech') }),
    prints: () => ({ installed: true, embed: async (audio) => audio[0] > 0 ? [1, 0, 0] : [0, 1, 0], close: () => closed.push('prints') }),
    listen: (on) => { told.push(on); setImmediate(() => meeting.ready(on ? fail : '')); },
  });
  return { meetings, meeting, told, closed };
}
const said = (first, began, source = 'desktop') => ({ source, audio: new Float32Array(16000 * 4).fill(first), began, ended: began + 4000 });

test('a meeting is written down with one speaker for each voice', async (t) => {
  const { meetings, meeting, told, closed } = await listener(t);
  await meeting.start();
  const now = Date.now();
  meeting.hear(said(1, now));
  meeting.hear(said(-1, now + 5000));
  meeting.hear(said(1, now + 10000));
  // Ending waits for what is still being turned into words.
  const view = await meeting.stop();
  assert.equal(view.turns.length, 3);
  assert.equal(view.turns[0].speaker, view.turns[2].speaker);
  assert.notEqual(view.turns[0].speaker, view.turns[1].speaker);
  assert.deepEqual(told, [true, false]);
  assert.deepEqual(closed, ['speech', 'prints']);
  assert.equal(meeting.on, false);
  assert.equal(meetings.current, null);
});

test('a name that is learned later is put on the earlier lines', async (t) => {
  const { meetings, meeting } = await listener(t);
  await meeting.start();
  const now = Date.now();
  await meeting.hear(said(1, now));
  assert.match(meetings.current.view().speakers[0].name, /^Speaker/);
  meeting.now.talking.who = () => [{ name: 'Ann', share: 0.9, sure: 0.9 }];
  for (let i = 1; i < 5; i++) await meeting.hear(said(1, now + i * 5000));
  const view = await meeting.stop();
  assert.deepEqual(view.speakers.map(({ name }) => name), ['Ann']);
});

test('a meeting that cannot listen ends and says why', async (t) => {
  const { meetings, meeting } = await listener(t, { fail: 'WormDive cannot hear the sound of this PC.' });
  await assert.rejects(meeting.start(), /cannot hear/);
  assert.equal(meeting.on, false);
  assert.equal(meetings.current, null);
});

test('one clip that fails does not end the meeting, and two presses of Stop end it once', async (t) => {
  let count = 0;
  const { meeting } = await listener(t, { transcribe: async () => { if (!count++) throw new Error('broken'); return 'Can you hear me now?'; } });
  const problems = [];
  meeting.problem = (error) => problems.push(error.message);
  await meeting.start();
  meeting.hear(said(1, Date.now()));
  meeting.hear(said(1, Date.now() + 5000));
  const [view, same] = await Promise.all([meeting.stop(), meeting.stop()]);
  assert.equal(view, same);
  assert.equal(view.turns.length, 1);
  assert.deepEqual(problems, ['broken']);
});

test('a meeting that seems to be over is asked about once for each reason, and only ends when the user says so', async (t) => {
  const { meeting } = await listener(t), asked = [];
  let gone = false, present = true, answer = false;
  meeting.watchEnd({ gone: async (window) => gone && window === 'call', present: async () => present, ask: async (why) => { asked.push(why); return answer; } });
  await meeting.start();
  const { now } = meeting, minutes = (count) => Date.now() + count * 60_000;
  now.talking.window = 'music';
  await meeting.hear(said(1, Date.now()));
  now.talking.window = 'call';
  for (let i = 1; i < 4; i++) await meeting.hear(said(1, Date.now() - i * 5000));
  await meeting.over(now, minutes(2));
  assert.equal(asked.length, 0, 'The window is still there');
  gone = true;
  await meeting.over(now, Date.now());
  assert.equal(asked.length, 0, 'Somebody has just talked');
  present = false;
  await meeting.over(now, minutes(2));
  assert.equal(asked.length, 0, 'Nobody is there to answer');
  present = true;
  await meeting.over(now, minutes(2));
  await meeting.over(now, minutes(3));
  assert.equal(asked.length, 1);
  assert.match(asked[0], /window of your meeting has closed/);
  assert.equal(meeting.on, true);
  answer = true;
  await meeting.over(now, minutes(12));
  assert.match(asked[1], /Nobody has talked for 1[12] minutes/);
  assert.equal(asked.length, 2);
  assert.equal(meeting.on, false);
});

test('whoever waits for a word gets the finished lines of the others, and only those since then', async (t) => {
  let text = 'The first one.';
  const { meeting } = await listener(t, { transcribe: async () => text });
  await meeting.start();
  const now = Date.now();
  await meeting.hear(said(1, now - 9000));
  text = 'Dinner is ready.';
  await meeting.hear(said(1, now - 4000));
  text = 'I said that.';
  await meeting.hear(said(1, now - 4000, 'microphone'));
  assert.equal(meeting.words(12), 'The first one. Dinner is ready.');
  assert.equal(meeting.words(12, now - 5000), 'Dinner is ready.');
  await meeting.stop();
  assert.equal(meeting.words(12), '');
});

test('the question about the end of a meeting needs no task, and no answer means no', async () => {
  const controller = new Controller(Object.assign(new EventEmitter(), { arm() {}, request: async () => true }), {});
  const ask = () => controller.question({ meeting: true, abort: new AbortController() }, 'Is it over?', undefined, { choices: ['End the meeting', 'Keep going'] });
  let answer = ask();
  controller.answerReview(controller.review.id, true, 'End the meeting');
  assert.equal(await answer, 'End the meeting');
  answer = ask();
  controller.answerReview(controller.review.id, false);
  assert.equal(await answer, null);
});
