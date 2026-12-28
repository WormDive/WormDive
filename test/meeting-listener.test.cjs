const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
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
