const assert = require('node:assert/strict');
const { appendFile, mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const test = require('node:test');
const { Meeting, Meetings, spoken, clock } = require('../src/meeting.cjs');

const START = new Date(2026, 6, 4, 14, 5, 12).getTime();
async function folder(run) {
  const place = await mkdtemp(join(tmpdir(), 'wormdive-meeting-'));
  try { await run(place); } finally { await rm(place, { recursive: true, force: true }); }
}
const line = (source, id, text, from, to = from + 2, name, sure = false) =>
  ({ source, speaker: { id, name, sure }, text, began: START + from * 1000, ended: START + to * 1000 });
const heard = (view) => view.turns.map(({ speaker, text }) => view.speakers.find(({ id }) => id === speaker).name + ': ' + text);

test('Lines are put in time order, joined by speaker, and named', () => folder(async (place) => {
  const meetings = new Meetings(place);
  const meeting = await meetings.start({ started: START });
  await assert.rejects(meetings.start(), /already/);
  meetings.add(line('desktop', 'a', 'Shall we begin?', 1));
  meetings.add(line('desktop', 'a', 'The first point is the budget.', 9));
  meetings.add(line('microphone', 'me', 'Yes.', 5, 6));
  meetings.add(line('desktop', 'a', 'I have three points today.', 3, 5));
  assert.deepEqual(heard(meeting.view()), ['Speaker 1: Shall we begin? I have three points today.', 'You: Yes.', 'Speaker 1: The first point is the budget.']);
  meetings.add(line('desktop', 'b', 'Fine by me.', 12, 13, 'Sam'));
  assert.equal(meeting.view().speakers.find(({ id }) => id === 'b').guess, true);
  meetings.add(line('desktop', 'a', 'Good.', 14, 15, 'Alex', true));
  assert.equal(heard(meeting.view())[0], 'Alex: Shall we begin? I have three points today.', 'A name found later is in every earlier line');
  meetings.add(line('desktop', 'a', 'Next.', 15, 16, 'Speaker 1'));
  await meetings.rename(meeting.id, 'a', '  Alexandra ');
  meetings.add(line('desktop', 'a', 'And then lunch.', 17, 18, 'Alex', true));
  assert.equal(heard(meeting.view()).at(-1), 'Alexandra: Good. Next. And then lunch.', 'The name the user chose stays');
  await meetings.merge(meeting.id, 'b', 'a');
  meetings.add(line('desktop', 'b', 'Bon appetit.', 20, 21, 'Sam', true));
  assert.deepEqual(meeting.view().speakers.map(({ name }) => name), ['Alexandra', 'You']);
  assert.match(heard(meeting.view()).at(-1), /Fine by me\. Good\..*Bon appetit\.$/);
  await assert.rejects(meetings.rename(meeting.id, 'nobody', 'X'), /not in this meeting/);
  await assert.rejects(meetings.rename(meeting.id, 'a', '  '), /Type a name/);
  await meetings.stop();
}));

test('Each update holds just what changed, and applying them gives the whole', () => folder(async (place) => {
  const meetings = new Meetings(place);
  let turns = [];
  let revision = -1;
  meetings.on('update', (update) => {
    assert.equal(update.revision, revision + 1);
    revision = update.revision;
    turns = [...turns.slice(0, update.from), ...update.turns];
  });
  const meeting = await meetings.start({ started: START });
  let seed = 7;
  const random = (most) => (seed = seed * 16807 % 2147483647) % most;
  for (let i = 0; i < 400; i++) {
    const at = i * 4 + random(20) - 10;
    const mic = random(4) === 0;
    meetings.add(line(mic ? 'microphone' : 'desktop', mic ? 'me' : 's' + random(3), 'word' + random(9) + ' and ' + random(5) + ' more things ' + random(9), at, at + 3));
    if (i === 200) await meetings.merge(meeting.id, 's2', 's1');
    assert.deepEqual(turns, meeting.view().turns);
  }
  const whole = meeting.view().turns;
  meeting.turns = [];
  meeting.rebuild(0);
  assert.deepEqual(meeting.view().turns, whole);
  await meetings.stop();
  assert.deepEqual((await meetings.read(meeting.id)).turns, whole, 'The saved meeting reads the same');
}));

test('What the microphone hears from the speakers is written once', () => folder(async (place) => {
  const said = 'We should move the launch to Friday next week';
  for (const micFirst of [false, true]) {
    const meeting = await Meeting.create(place, { started: START });
    const both = [line('desktop', 'a', said + '.', 10, 14), line('microphone', 'me', 'we should move the launch to a Friday next week', 11, 14.5)];
    for (const item of micFirst ? both.reverse() : both) meeting.add(item);
    assert.deepEqual(heard(meeting.view()), ['Speaker 1: ' + said + '.']);
    meeting.add(line('microphone', 'me', 'Then I need to tell the printer before Tuesday.', 12, 15));
    meeting.add(line('desktop', 'a', 'Yes.', 20, 21));
    meeting.add(line('microphone', 'me', 'Yes.', 21.5, 22.5));
    assert.equal(heard(meeting.view()).filter((text) => text.startsWith('You')).length, 2, 'Own words and short answers stay');
    meeting.add(line('desktop', 'a', 'Okay.', 30, 31));
    assert.equal(meeting.add(line('microphone', 'me', 'Okay', 30.2, 31)), null);
    meeting.add(line('microphone', 'me', said, 60, 64));
    assert.equal(heard(meeting.view()).at(-1), 'You: ' + said, 'Repeating it later is not an echo');
    await meeting.end();
  }
}));

test('An echo cut in other places is found too', () => folder(async (place) => {
  const meeting = await Meeting.create(place, { started: START });
  meeting.add(line('desktop', 'a', 'The numbers for March look better than we thought', 10, 14));
  meeting.add(line('desktop', 'a', 'so I would like to keep the plan as it is', 14, 18));
  assert.equal(meeting.add(line('microphone', 'me', 'better than we thought so I would like to keep', 12, 16.5)), null);
  await meeting.end();
}));

test('Text made up from noise is left out, and short answers are not', () => folder(async (place) => {
  for (const text of ['Thanks for watching!', 'Thank you for watching.', 'Thank you so much for watching this video.', 'Please subscribe to my channel.', "Don't forget to like and subscribe.", 'Subtitles by the Amara.org community', '[BLANK_AUDIO]', '(upbeat music)', '♪ ♪', '...', '', null])
    assert.equal(spoken(text, 1.5), '', String(text));
  for (const text of ['Yes.', 'No.', 'Okay.', 'Thank you.', 'Bye.', 'You.', 'Mm-hmm.', '42.', 'Thanks for coming.', 'Did you subscribe to the newsletter?', 'No, no, no.', 'はい'])
    assert.equal(spoken(text, 1.5), text);
  assert.equal(spoken('Thank you.', 9), '', 'Two words do not take nine seconds');
  assert.equal(spoken('Yes.', 9), 'Yes.');
  assert.equal(spoken('I will be right back with you all', 0.3), '');
  assert.equal(spoken('[coughs] So, ' + 'and then '.repeat(30), 14), 'So, and then');
  const meeting = await Meeting.create(place, { started: START });
  const rows = [0, 20, 40, 60].map((at) => meeting.add(line('microphone', 'me', 'Thank you.', at, at + 1)));
  assert.deepEqual(rows.map((row) => row !== null), [true, true, false, false]);
  await meeting.end();
}));

test('A meeting is a readable file, survives a crash, and can be changed later', () => folder(async (place) => {
  const first = new Meetings(place);
  const meeting = await first.start({ started: START, title: 'Plan *A*' });
  first.add(line('desktop', 'a', 'Hello <b>there</b>.', 1));
  first.add(line('microphone', 'me', 'Good afternoon to you all.', 64, 66));
  await meeting.flush();
  // As after a crash: no end, no Markdown, and half a line.
  await appendFile(meeting.data, '{"piece":{"n":3,"te');
  clearTimeout(meeting.timer);

  const later = new Meetings(place);
  assert.deepEqual(await later.list(), [{ id: '2026-07-04-140512', title: 'Plan *A*', started: START, length: 66_000, running: false, speakers: ['Speaker 1', 'You'] }]);
  const saved = await later.rename(meeting.id, 'a', 'Alex');
  assert.equal(saved.running, false);
  const text = await readFile(join(place, meeting.id + '.md'), 'utf8');
  assert.match(text, /^# Plan \\\*A\\\*\n\n- Date: .*2026.*\n- Length: 1 min\n- Speakers: Alex, You\n\n\*\*Alex\*\* 0:01 {2}Hello \\<b>there\\<\/b>\.\n\n\*\*You\*\* 1:04 {2}Good afternoon to you all\.\n$/);
  await later.retitle(meeting.id, 'Budget: 1/2');
  const [again] = await new Meetings(place).list();
  assert.deepEqual([again.title, again.speakers], ['Budget: 1/2', ['Alex', 'You']]);
  const copy = await later.export(meeting.id, 'txt');
  assert.equal(copy.name, 'Budget 1 2 2026-07-04-140512.txt');
  assert.match(copy.text, /Alex 0:01 {2}Hello <b>there<\/b>\.\nYou 1:04/);
  await rm(join(place, meeting.id + '.md'));
  assert.match(await readFile(await later.path(meeting.id), 'utf8'), /Alex/);
  await later.remove(meeting.id);
  assert.deepEqual(await readdir(place), []);
}));

test('Files are written while the meeting runs, and a meeting without words leaves none', { timeout: 10_000 }, () => folder(async (place) => {
  const meetings = new Meetings(place);
  const meeting = await meetings.start();
  meetings.add({ source: 'desktop', speaker: { id: 'a' }, text: 'Can you hear me?', began: Date.now(), ended: Date.now() + 900 });
  await new Promise((resolve) => setTimeout(resolve, 3400));
  assert.match(await readFile(meeting.file, 'utf8'), /Can you hear me\?/);
  await meetings.stop();
  assert.equal(meetings.add(line('desktop', 'a', 'Late.', 1)), null);
  const second = await meetings.start();
  assert.equal(second.id === meeting.id, false);
  await meetings.stop();
  assert.equal((await readdir(place)).length, 2);
}));

test('A failed save is reported, and written once it works again', () => folder(async (place) => {
  const meeting = await Meeting.create(place, { started: START });
  const { data } = meeting;
  meeting.data = join(place, 'missing', 'x.jsonl');
  meeting.add(line('desktop', 'a', 'First.', 1));
  await assert.rejects(meeting.flush());
  assert.match(meeting.view().problem, /not being saved/);
  meeting.data = data;
  meeting.add(line('desktop', 'b', 'Second.', 5));
  await meeting.flush();
  assert.equal(meeting.view().problem, '');
  await meeting.end();
  assert.equal((await Meeting.load(place, meeting.id)).pieces.length, 2);
}));

test('Requests from the window are checked, and no path outside the folder is reached', () => folder(async (place) => {
  const meetings = new Meetings(join(place, 'meetings'));
  const did = [];
  const tools = {
    start: () => meetings.start({ started: START }), stop: () => meetings.stop(),
    copy: (text) => did.push(text), open: (file) => did.push(file),
  };
  const ask = (value) => meetings.handle(value, tools);
  await writeFile(join(place, 'secret.jsonl'), '{}');
  assert.deepEqual([await ask({ what: 'state' }), await ask({ what: 'list' })], [null, []]);
  for (const id of ['../secret', '..\\secret', '2026-07-04-140512/../../secret', '2026-07-04-140512\n', '', 'C:\\x', null])
    for (const what of ['read', 'copy', 'open', 'delete']) await assert.rejects(ask({ what, id }), undefined, String(id));
  assert.throws(() => meetings.read('../secret'), /not a meeting/);
  await assert.rejects(ask({ what: 'format' }));
  await assert.rejects(ask({ what: 'read', id: '2026-07-04-140512' }), /no longer exists/);
  const { id } = await ask({ what: 'start' });
  meetings.add(line('desktop', 'a', 'Hello everyone.', 1));
  await assert.rejects(ask({ what: 'delete', id }), /Stop the meeting/);
  assert.equal((await ask({ what: 'rename', id, speaker: 'a', name: 'Alex' })).speakers[0].name, 'Alex');
  assert.equal((await ask({ what: 'stop' })).running, false);
  await ask({ what: 'copy', id });
  await ask({ what: 'open', id });
  assert.match(did[0], /Alex 0:01 {2}Hello everyone\./);
  assert.equal(did[1], join(place, 'meetings', id + '.md'));
  assert.deepEqual(await ask({ what: 'delete', id }), []);
}));

test('Three hours stay fast', () => folder(async (place) => {
  const meetings = new Meetings(place);
  const meeting = await meetings.start({ started: START });
  const text = 'this is roughly what a person says in one breath during a long call about many things number ';
  const began = performance.now();
  for (let i = 0; i < 6000; i++) meetings.add(line(i % 5 ? 'desktop' : 'microphone', i % 5 ? 's' + (i >> 2) % 4 : 'me', text.split(' ').sort(() => 0.5 - ((i * 7919) % 13) / 13).join(' ') + i, i * 1.8, i * 1.8 + 3));
  const adding = performance.now() - began;
  await meetings.stop();
  const reading = performance.now();
  await meetings.read(meeting.id);
  const listing = performance.now();
  await meetings.list();
  const done = performance.now();
  console.log('add ' + (adding / 6000).toFixed(2) + ' ms each, read ' + (listing - reading).toFixed(0) + ' ms, list ' + (done - listing).toFixed(1) + ' ms');
  assert.ok(adding / 6000 < 20 && listing - reading < 1500);
  assert.equal(clock(3 * 3600_000 + 61_000), '3:01:01');
}));
