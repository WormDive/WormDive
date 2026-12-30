const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Macros } = require('../src/macros.cjs');

process.env.TZ = 'America/New_York';
const MINUTE = 60_000;
const settle = () => new Promise((resolve) => setImmediate(resolve));

function setup(t, options = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-macros-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const clock = { time: new Date(2026, 5, 1, 8, 0).getTime() };
  const ran = [];
  const file = path.join(folder, 'macros.json');
  const make = () => new Macros({
    file, now: () => clock.time, isIdle: async () => true,
    run: async (text) => { ran.push(text); return { ok: true, message: 'Did ' + text }; }, ...options,
  });
  const macros = make();
  t.after(() => macros.dispose());
  // Moves the clock in small steps, like the real scheduler.
  const pass = async (minutes, target = macros) => {
    for (let i = 0; i < minutes * 4; i++) { clock.time += 15_000; await target.tick(); await settle(); }
  };
  const jump = async (time, target = macros) => { clock.time = time; await target.tick(); await settle(); };
  return { macros, make, clock, ran, file, folder, pass, jump };
}

test('Macros are checked, saved, changed, found, and removed', (t) => {
  const { macros, make, file, folder } = setup(t);
  const item = macros.save({ name: ' Morning news ', steps: ['open the news'] });
  assert.equal(item.name, 'Morning news');
  assert.deepEqual([item.repeat, item.schedule, item.enabled, item.lastRun, item.nextRun], [1, null, true, null, null]);
  assert.equal(macros.save({ id: item.id, repeat: 3 }).steps[0], 'open the news');
  macros.save({ name: 'Close everything', steps: ['close it'] });
  for (const bad of [{}, { name: 'x', steps: [] }, { name: '', steps: ['a'] }, { name: 'x', steps: ['a'], repeat: -1 }, { name: 'x', steps: ['a'], repeat: 1.5 },
    { name: 'x', steps: ['a'], schedule: { every: 0 } }, { name: 'x', steps: ['a'], schedule: { at: '24:00', days: [1] } }, { name: 'x', steps: ['a'], schedule: { at: '09:00', days: [] } },
    { name: 'x', steps: ['a'], schedule: { at: '09:00', days: [7] } }, { name: 'MORNING news', steps: ['a'] }, { id: 'gone', name: 'x', steps: ['a'] }])
    assert.throws(() => macros.save(bad), Error, JSON.stringify(bad));
  assert.equal(macros.find('run my morning news macro').id, item.id);
  assert.equal(macros.find('mourning news').id, item.id);
  assert.equal(macros.find('water the plants'), null);
  assert.deepEqual(make().list(), macros.list());
  assert.equal(macros.remove(item.id), true);
  assert.equal(macros.remove(item.id), false);
  assert.equal(make().list().length, 1);
  assert.deepEqual(fs.readdirSync(folder), [path.basename(file)]);
});

test('Steps run in order, repeat, and stop at the first failure', async (t) => {
  const { macros, ran } = setup(t);
  const good = macros.save({ name: 'Good', steps: ['a', 'b'], repeat: 2, enabled: false });
  assert.deepEqual(await macros.start(good.id), { ok: true, message: 'Did b' });
  assert.deepEqual(ran, ['a', 'b', 'a', 'b']);
  macros.run = async (text) => { ran.push(text); return text === 'b' ? { ok: false, message: 'The app is not installed.' } : { ok: true }; };
  const bad = macros.save({ name: 'Bad', steps: ['a', 'b', 'c'] });
  ran.length = 0;
  const result = await macros.start(bad.id);
  assert.deepEqual(result, { ok: false, message: 'Step 2 of 3 did not work: The app is not installed.' });
  assert.deepEqual(ran, ['a', 'b']);
  assert.deepEqual(macros.list()[1].lastResult, result);
  macros.run = () => { throw new Error('No key.'); };
  assert.match((await macros.start(bad.id)).message, /Step 1 of 3 did not work: No key\./);
  assert.equal(macros.running, null);
});

test('One macro runs at a time, and stopping or removing it ends it', async (t) => {
  const { macros, file } = setup(t, { run: (text, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))) });
  const one = macros.save({ name: 'One', steps: ['a', 'b'] });
  const two = macros.save({ name: 'Two', steps: ['c'] });
  const first = macros.start(one.id);
  assert.equal(macros.running.name, 'One');
  await assert.rejects(macros.start(two.id), /One is still running/);
  assert.equal(macros.stop(), true);
  assert.deepEqual(await first, { ok: false, message: 'Stopped before it finished.' });
  assert.equal(macros.stop(), false);
  const second = macros.start(two.id);
  macros.remove(two.id);
  assert.equal((await second).ok, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).macros.map(({ name }) => name), ['One']);
});

test('Intervals run on time, and time asleep or closed is skipped', async (t) => {
  const { macros, make, clock, ran, pass, jump } = setup(t);
  macros.startScheduler();
  macros.save({ name: 'Often', steps: ['tick'], schedule: { every: 10 } });
  await pass(9.5);
  assert.equal(ran.length, 0);
  await pass(1);
  assert.equal(ran.length, 1);
  await pass(20);
  assert.equal(ran.length, 3);
  await jump(clock.time + 8 * 60 * MINUTE + 5 * MINUTE);
  assert.equal(ran.length, 3, 'Nothing is replayed after sleep');
  await pass(10);
  assert.equal(ran.length, 4);
  macros.dispose();
  clock.time += 60 * MINUTE + 4 * MINUTE;
  const again = make();
  again.startScheduler();
  t.after(() => again.dispose());
  await again.tick();
  await settle();
  assert.equal(ran.length, 4, 'Nothing is replayed after a restart');
  await pass(10, again);
  assert.equal(ran.length, 5);
});

test('A macro with 0 repeats until it is stopped', async (t) => {
  let ran = 0;
  const { macros } = setup(t, { run: async () => { ran++; await new Promise((done) => setTimeout(done, 1)); return { ok: true }; } });
  const item = macros.save({ name: 'On and on', steps: ['a'], repeat: 0, enabled: false }), running = macros.start(item.id);
  while (ran < 150) await new Promise((done) => setTimeout(done, 5));
  macros.stop();
  await running;
  const count = ran;
  await new Promise((done) => setTimeout(done, 30));
  assert.equal(ran, count);
});

test('Daily times follow the chosen days and are not repeated or replayed', async (t) => {
  const { macros, clock, ran, pass, jump } = setup(t);
  macros.startScheduler();
  // June 1, 2026 is a Monday.
  const item = macros.save({ name: 'Daily', steps: ['go'], schedule: { at: '09:00', days: [1, 3, 1] } });
  assert.deepEqual(item.schedule.days, [1, 3]);
  assert.equal(item.nextRun, new Date(2026, 5, 1, 9, 0).getTime());
  await pass(61);
  assert.equal(ran.length, 1);
  assert.equal(macros.list()[0].nextRun, new Date(2026, 5, 3, 9, 0).getTime());
  await jump(new Date(2026, 5, 1, 8, 50).getTime());
  await pass(15);
  assert.equal(ran.length, 1, 'Setting the clock back does not repeat it');
  await jump(new Date(2026, 5, 2, 8, 59).getTime());
  await pass(3);
  assert.equal(ran.length, 1, 'Tuesday was not chosen');
  await jump(new Date(2026, 5, 3, 12, 0).getTime());
  assert.equal(ran.length, 1, 'A time that passed during sleep is skipped');
  macros.save({ id: item.id, schedule: { at: '11:59', days: [3] } });
  clock.time += 5000;
  await macros.tick();
  assert.equal(ran.length, 1, 'A time that already passed waits for the next day');
  macros.save({ id: item.id, enabled: false, schedule: { at: '12:05', days: [3] } });
  await pass(10);
  assert.equal(ran.length, 1);
});

test('Daylight saving never skips or doubles a daily time', async (t) => {
  const { macros, clock, ran, pass } = setup(t);
  clock.time = new Date(2026, 2, 8, 1, 0).getTime();
  macros.startScheduler();
  macros.save({ name: 'Night', steps: ['go'], schedule: { at: '02:30', days: [0, 1, 2, 3, 4, 5, 6] } });
  await pass(180);
  assert.equal(ran.length, 1, 'The skipped hour runs once');
  macros.save({ name: 'Night', id: macros.list()[0].id, schedule: { at: '01:30', days: [0] } });
  clock.time = new Date(2026, 10, 1, 0, 30).getTime();
  await macros.tick();
  await pass(180);
  assert.equal(ran.length, 2, 'The repeated hour runs once');
});

test('A clock that was wrong does not silence an interval', async (t) => {
  const { macros, clock, ran, pass, jump } = setup(t);
  const right = clock.time;
  clock.time = new Date(2031, 0, 1).getTime();
  macros.startScheduler();
  macros.save({ name: 'Often', steps: ['tick'], schedule: { every: 5 } });
  await jump(right);
  await pass(6);
  assert.equal(ran.length, 1);
});

test('A busy PC delays a run, then skips it, without piling up', async (t) => {
  let idle = false;
  const { macros, ran, pass } = setup(t, { isIdle: async () => { if (idle === 'broken') throw new Error('x'); return idle; } });
  macros.startScheduler();
  const item = macros.save({ name: 'Often', steps: ['tick'], schedule: { every: 2 } });
  await pass(8);
  assert.equal(macros.waiting.length, 1);
  idle = true;
  await pass(0.25);
  assert.equal(ran.length, 1, 'Four missed turns become one run');
  idle = 'broken';
  macros.save({ id: item.id, schedule: { every: 60 } });
  await pass(71);
  assert.equal(ran.length, 1);
  assert.match(macros.list()[0].lastResult.message, /stayed busy for 10 minutes/);
  assert.equal(macros.waiting.length, 0);
});

test('Runs that take longer than their interval do not overlap', async (t) => {
  let finish, started = 0;
  const { macros, pass } = setup(t, { run: () => { started++; return new Promise((resolve) => { finish = resolve; }); } });
  macros.startScheduler();
  macros.save({ name: 'Slow', steps: ['wait'], schedule: { every: 1 } });
  const other = macros.save({ name: 'Other', steps: ['wait'], schedule: { every: 1 } });
  await pass(5);
  assert.equal(started, 1);
  assert.equal(macros.waiting.length, 1);
  macros.remove(other.id);
  assert.equal(macros.waiting.length, 0);
  finish({ ok: true });
  await settle();
  assert.equal(macros.running, null);
});

test('Damaged files are kept under another name', (t) => {
  const { make, file, folder } = setup(t);
  for (const source of ['{ broken', '[]', 'null', '']) {
    fs.writeFileSync(file, source);
    const macros = make();
    assert.deepEqual(macros.list(), []);
    assert.match(macros.problem, /damaged/);
    const kept = fs.readdirSync(folder).filter((name) => name.includes('.bad-'));
    assert.equal(kept.length, 1);
    assert.equal(fs.readFileSync(path.join(folder, kept[0]), 'utf8'), source);
    fs.rmSync(path.join(folder, kept[0]));
    assert.equal(make().problem, '');
  }
  const good = make().save({ name: 'Good', steps: ['a'] });
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ macros: [...saved.macros, { name: 'Bad' }, saved.macros[0]] }));
  assert.deepEqual(make().list().map(({ id }) => id), [good.id]);
});

test('A plugin macro that was copied in and deleted is remembered', (t) => {
  const { macros, make, file } = setup(t);
  const item = macros.save({ name: 'Save my work', steps: ['save'] });
  assert.equal(macros.added('macros/Save my work'), false);
  macros.markAdded('macros/Save my work');
  macros.markAdded('macros/Save my work');
  macros.remove(item.id);
  const later = make();
  assert.deepEqual([later.list(), later.added('macros/Save my work'), later.added('other/Save my work')], [[], true, false]);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).added.length, 1);
  for (const bad of ['', 'x'.repeat(201), null]) assert.throws(() => later.markAdded(bad));
  fs.writeFileSync(file, JSON.stringify({ macros: [{ name: 'Bad' }], added: ['a/b', 5] }));
  assert.deepEqual([make().added('a/b'), make().added('a/b')], [true, true], 'It survives a damaged macro');
});
