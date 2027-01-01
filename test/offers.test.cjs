const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Offers, warnings, habitAt, rowOf, YES, LATER, NEVER } = require('../src/offers.cjs');

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
// Thursday, 20 May 2027, 10:00
const now = new Date(2027, 4, 20, 10).getTime();
const asked = (request, daysAgo, hour, minute = 0, more = {}) => ({ time: new Date(2027, 4, 20 - daysAgo, hour, minute).toISOString(), request, status: 'Finished', source: 'AI', mode: 'control', ...more });
const newest = (entries) => [...entries].sort((a, b) => b.time.localeCompare(a.time));

test('what is asked for at the same time on three days is a habit', () => {
  const found = habitAt(newest([asked('what is the weather today', 1, 8, 5), asked('What is the weather today?', 2, 8, 20), asked('what is the weather today', 3, 7, 55), asked('open spotify', 1, 15)]), now);
  assert.equal(found.text.toLowerCase().replace('?', ''), 'what is the weather today');
  assert.deepEqual([found.days, found.on], [3, [1, 2, 3, 4, 5]]);
  assert.match(found.at, /^(?:07:55|08:(?:05|20))$/);
  const sundays = habitAt(newest([asked('back up my photos folder', 4, 20), asked('back up my photos folder', 11, 20, 10), asked('back up my photos folder', 18, 20, 5)]), now);
  assert.deepEqual(sundays.on, [0]);
});

test('no habit is made of what is rare, all day long, risky, or about something else', () => {
  const daily = (request, more) => newest([1, 2, 3, 4].map((day) => asked(request, day, 9, 0, more)));
  assert.equal(habitAt(newest([asked('show my calendar', 1, 9), asked('show my calendar', 1, 9, 10), asked('show my calendar', 2, 9)]), now), null, 'Two days are not enough');
  for (const text of ['make it bigger', 'undo that', 'delete my downloads', 'shut down the pc', 'send Bob a message', 'type hello', 'buy more milk', 'yes', 'set a timer for 5 minutes']) assert.equal(habitAt(daily(text), now), null, text);
  for (const more of [{ status: 'Stopped' }, { status: 'Needs attention' }, { source: 'MCP client' }, { mode: 'guide' }]) assert.equal(habitAt(daily('open my calendar', more), now), null);
  assert.equal(habitAt(newest([1, 2, 3, 4].flatMap((day) => [9, 11, 13, 15, 17].map((hour) => asked('play some music', day, hour)))), now), null, 'That has no time of its own');
  assert.equal(habitAt(daily('open my calendar').map((entry) => ({ ...entry, time: new Date(Date.parse(entry.time) - 60 * DAY).toISOString() })), now), null, 'That was long ago');
  assert.ok(habitAt(daily('open my calendar'), now));
});

test('requests that always follow each other are found as one row', () => {
  const evening = (day, hour) => [asked('open spotify', day, hour), asked('turn the volume to 30', day, hour, 1), asked('dim the screen to 40', day, hour, 2)];
  const found = rowOf(newest([...evening(1, 20), ...evening(2, 9), ...evening(4, 14)]), now);
  assert.deepEqual([found.steps, found.times], [['open spotify', 'turn the volume to 30', 'dim the screen to 40'], 3]);
  assert.equal(rowOf(newest([...evening(1, 20), ...evening(2, 9)]), now), null);
  const between = (day) => [asked('open spotify', day, 20), asked('turn the volume to 30', day, 20, 30)];
  assert.equal(rowOf(newest([...between(1), ...between(2), ...between(3)]), now), null, 'Half an hour lies between them');
  assert.equal(rowOf(newest([1, 2, 3].flatMap((day) => [asked('open spotify', day, 20), asked('open spotify', day, 20, 1)])), now), null, 'The same twice is no row');
});

function setup(t, { answers = [], entries = [], checks = [], free = () => true, on = () => true } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-offers-')), file = path.join(folder, 'offers.json');
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const said = [], told = [], ran = [], saved = [], clock = { now };
  const make = () => new Offers({ file, now: () => clock.now, on, free: async () => free(), entries: async () => entries, checks, tell: (text) => told.push(text), run: (apps) => ran.push(apps),
    macros: { list: () => saved.map((macro) => ({ schedule: null, ...macro })), save: (macro) => saved.push(macro) }, ask: async (words, choices) => { said.push([words, choices]); return answers.shift() ?? null; } });
  return { offers: make(), make, said, told, ran, saved, clock };
}
const weather = newest([1, 2, 3].map((day) => asked('what is the weather today', day, 8)));

test('a yes makes it a macro that the user can see and change, and it is not offered again', async (t) => {
  const { offers, said, saved, told, clock } = setup(t, { entries: weather, answers: [YES] });
  await offers.look();
  assert.match(said[0][0], /You ask for “what is the weather today” around 8:00.AM on weekdays\. Should I do it by myself/);
  assert.deepEqual(saved, [{ name: 'what is the weather today', steps: ['what is the weather today'], schedule: { at: '08:00', days: [1, 2, 3, 4, 5] } }]);
  assert.match(told[0], /Plugins, Macros/);
  clock.now += 40 * DAY / 4;
  await offers.look();
  assert.equal(said.length, 1);
});

test('never means never, two times no means never too, and that holds after a restart', async (t) => {
  const never = setup(t, { entries: weather, answers: [NEVER] });
  await never.offers.look();
  never.clock.now += 10 * DAY;
  await never.make().look();
  assert.equal(never.said.length, 1);
  const low = async () => ({ key: 'disk C:', words: 'Full.', again: DAY }), twice = setup(t, { checks: [low], answers: [LATER, LATER, YES] });
  for (let i = 0; i < 6; i++) { await twice.make().look(); twice.clock.now += 4 * DAY; }
  assert.equal(twice.said.length, 2);
});

test('it is rare, and quiet when this is no good moment or it is turned off', async (t) => {
  let count = 0;
  const many = setup(t, { checks: [async () => ({ key: 'thing ' + ++count, words: 'Well.' })] });
  for (let i = 0; i < 24 * 6; i++) { await many.offers.look(); many.clock.now += 10 * MINUTE; }
  assert.equal(many.said.length, 3, 'Three in one day at most');
  for (const more of [{ free: () => false }, { on: () => false }]) { const none = setup(t, { entries: weather, ...more }); await none.offers.look(); assert.equal(none.said.length, 0); }
});

test('the apps of every morning are offered, and then opened by themselves if that is wanted', async (t) => {
  const { offers, said, ran, clock } = setup(t, { answers: ['Every time'] });
  for (let i = 0; i < 4; i++) { offers.noteStart(['steam'], ['steam', 'chrome', 'Discord', ...(i ? [] : ['notepad'])]); clock.now += DAY; }
  await offers.started(['steam']);
  assert.match(said[0][0], /You usually open chrome and Discord after you start your PC/);
  assert.deepEqual(ran, [['chrome', 'Discord']]);
  clock.now += DAY;
  await offers.started(['steam', 'chrome']);
  assert.deepEqual([said.length, ran[1]], [1, ['Discord']]);
});

test('it warns before something goes wrong, and not when all is well', async () => {
  let time = now, front = { handle: '1', app: 'Photoshop', stuck: true }, free = 3, level = { percent: 12, plugged: false }, health = 'good', busy = true;
  const ran = [], checks = warnings({ now: () => time, front: async () => front, busy: () => busy, run: (text) => ran.push(text), battery: async () => level, disks: async () => [{ name: 'Disk', health }], disk: async () => ({ name: 'C:', free: free * 2 ** 30, total: 500 * 2 ** 30 }) });
  const [stuck, battery, disk, disks] = checks;
  assert.equal(await stuck(), null, 'It may come back');
  time += MINUTE;
  const hangs = await stuck();
  assert.match(hangs.words, /Photoshop has not answered.*not saved.*lost/);
  hangs.act('Close it');
  assert.deepEqual(ran, ['close the frozen app']);
  front = { handle: '1', app: 'Photoshop', stuck: false };
  assert.equal(await stuck(), null);
  assert.match((await battery()).words, /12%/);
  busy = false;
  assert.equal(await battery(), null, 'Windows warns by itself');
  assert.match((await disk()).words, /only 3\.0 GB left/);
  assert.equal(await disk(), null, 'Not read again at once');
  free = 200; time += DAY;
  assert.equal(await disk(), null);
  assert.equal(await disks(), null);
  health = 'warning'; time += 2 * DAY;
  assert.match((await disks()).words, /something is wrong/);
});
