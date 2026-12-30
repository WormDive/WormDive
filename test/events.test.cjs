const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { Watcher } = require('../src/watcher.cjs');
const { Downloads } = require('../src/downloads.cjs');
const { events, isApp } = require('../src/events.cjs');
const { Macros, scheduleText } = require('../src/macros.cjs');
const { Meaning } = require('../src/meaning.cjs');
const { WebPages } = require('../src/web-pages.cjs');
const { parseCommand } = require('../src/local-commands.cjs');

function setup(more = {}) {
  const told = [], acted = [], clock = { time: 1_000_000 }, pc = { percent: 50, plugged: false, windows: [], alive: new Set(), away: false, slow: false, looks: 0 }, jobs = new Map();
  const loads = { state: null, begin: async () => ({ running: ['a.part'] }), check: async () => loads.state };
  const watcher = new Watcher({
    events: events({ loads: more.loads ?? loads, commands: () => ({ jobs }), battery: async () => { pc.looks++; return { percent: pc.percent, plugged: pc.plugged }; }, windows: async () => pc.windows, running: (id) => pc.alive.has(id) }),
    act: async (next, finished) => { acted.push(next.text); finished(); return true; }, stops: () => 0,
    tell: (text) => told.push(text), diary: () => false, minutes: () => 30, skip: () => pc.skip ?? '', away: () => pc.away, slow: () => pc.slow, now: () => clock.time, pause: 1, ...more,
  });
  watcher.start = () => {};
  const pass = async (ms = 11_000) => { clock.time += ms; await watcher.tick(); };
  return { watcher, told, acted, clock, pc, jobs, loads, pass };
}

test('A download is in the list, does what is wanted then, and ends with “stop watching”', async () => {
  const { watcher, told, acted, loads, pass } = setup();
  await watcher.add({ until: 'downloaded', say: 'It is here.', then: 'open it' });
  assert.match(watcher.list(), /a download is done/);
  assert.equal(watcher.state().watches[0].how, 'looking at your Downloads folder');
  await pass();
  assert.deepEqual(told, []);
  loads.state = ['a.zip'];
  await pass(); await pass();
  assert.deepEqual([told[0].startsWith('It is here.'), acted.length, watcher.watches.length], [true, 1, 0]);
  loads.state = null;
  assert.match(await watcher.quick({}), /^I’ll tell you when the download is done\.$/);
  assert.match(await watcher.quick({}), /already/);
  assert.match(watcher.stop(), /stopped/);
  assert.equal(watcher.watches.length, 0);
});

test('A cancelled download is told, but what was wanted then is not done', async () => {
  const { watcher, told, acted, loads, pass } = setup();
  await watcher.add({ until: 'downloaded', say: 'It is here.', then: 'open it' });
  loads.state = [];
  await pass(); await pass();
  assert.match(told[0], /without a file/);
  assert.deepEqual([told.length, acted], [1, []]);
});

test('A real folder: no download, then one that ends', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'wormdive-events-'));
  try {
    const { watcher, told, pass } = setup({ loads: new Downloads({ folder }) });
    assert.match(await watcher.quick({}), /No download is running/);
    await assert.rejects(watcher.add({ until: 'downloaded', say: 'x' }), /No download/);
    await fs.writeFile(path.join(folder, 'x.crdownload'), 'half');
    await watcher.quick({});
    await fs.rename(path.join(folder, 'x.crdownload'), path.join(folder, 'film.mp4'));
    await pass(); await pass();
    assert.deepEqual(told, ['Your download is done: film.mp4.']);
  } finally { await fs.rm(folder, { recursive: true, force: true }); }
});

test('A background command ends, fails, was over already, or was stopped', async () => {
  const { watcher, told, jobs, pass } = setup();
  await assert.rejects(watcher.add({ until: 'command_done', say: 'x' }), /number of the background command/);
  await assert.rejects(watcher.add({ until: 'command_done', job: 9, say: 'x' }), /no background command 9/);
  jobs.set(1, { command: 'build', code: undefined });
  jobs.set(2, { command: 'test', code: undefined });
  jobs.set(3, { command: 'copy', code: undefined });
  await watcher.add({ until: 'command_done', job: 1, say: 'The build is done.' });
  await watcher.add({ until: 'command_fails', job: 2, say: 'The test failed.' });
  await watcher.add({ until: 'command_done', job: 3, say: 'Copied.' });
  await pass();
  assert.deepEqual(told, []);
  jobs.get(1).code = 0; jobs.get(2).code = 1; Object.assign(jobs.get(3), { code: 1, stopped: true });
  await pass();
  assert.deepEqual(told.slice(0, 2), ['The build is done.', 'The test failed.']);
  assert.match(told[2], /was stopped/);
  assert.deepEqual([(await watcher.add({ until: 'command_done', job: 1, say: 'x', then: 'open it' })).note, /afterwards/.test((await watcher.add({ until: 'command_done', job: 2, say: 'x', then: 'open it' })).note)], ['It has ended already without an error. Do now what the user wanted afterwards.', false]);
});

test('The battery and the charger, also while the PC is locked, with one look for all of them', async () => {
  const { watcher, told, acted, pc, pass } = setup();
  assert.equal((await watcher.add({ until: 'battery_under', level: 60, say: 'x' })).already, true);
  await watcher.add({ until: 'battery_under', level: 20, say: 'Low.', then: 'save my work' });
  await watcher.add({ until: 'plugged_in', say: 'Power.', again: true });
  pc.looks = 0;
  await pass();
  assert.equal(pc.looks, 1);
  Object.assign(pc, { away: true, percent: 20 });
  await pass(); await pass();
  assert.equal(told.length, 1);
  assert.deepEqual(acted, []);
  pc.away = false;
  await pass();
  assert.deepEqual(acted, ['save my work']);
  for (const plugged of [true, true, false, true]) { pc.plugged = plugged; await pass(); }
  assert.deepEqual(told.slice(1), ['Power.', 'Power.']);
  pc.percent = null;
  assert.match(await watcher.quick({ until: 'battery', amount: 80 }), /no battery/);
  pc.percent = 50;
  assert.match(await watcher.quick({ until: 'battery', amount: 80 }), /at 80% or more/);
});

test('An app starts and ends, but a page about it does not count', async () => {
  assert.equal(isApp({ app: 'chrome', title: 'How to install Blender - Google Chrome' }, 'Blender'), false);
  assert.equal(isApp({ app: 'chrome', title: 'News - Google Chrome' }, 'Google Chrome'), true);
  const { watcher, told, pc, pass } = setup();
  await assert.rejects(watcher.add({ until: 'app_ends', window: 'Blender', say: 'x' }), /not open/);
  await watcher.add({ until: 'app_starts', window: 'Blender', say: 'It is open.' });
  await pass();
  pc.windows = [{ app: 'blender', title: 'Untitled', process: 7 }]; pc.alive.add(7);
  await pass();
  assert.deepEqual(told, ['It is open.']);
  await watcher.add({ until: 'app_ends', window: 'Blender', say: 'It has ended.' });
  // Only hidden: the program still runs.
  pc.windows = [];
  await pass(); await pass(); await pass();
  assert.equal(told.length, 1);
  pc.alive.clear();
  await pass(); await pass();
  assert.deepEqual(told, ['It is open.', 'It has ended.']);
  pc.skip = 'secret app';
  await assert.rejects(watcher.add({ until: 'app_starts', window: 'Secret App', say: 'x' }), /left out/);
});

test('An object of a game appears and goes away, on this PC alone', async () => {
  const views = [], screen = { image: 'AA', sign: 1, process: 1 };
  let things = [], played = true;
  const { watcher, told, pass } = setup({
    peek: async () => ({ window: '5', process: 1, app: 'game', full: 'Cave', title: 'Cave', text: '' }), find: async () => [{ handle: '5' }],
    view: async (what) => { views.push(what); return { ...screen, sign: ++screen.sign }; }, judge: async () => { throw new Error('no AI'); },
    objects: () => ({ watch: async (window, name, alone) => { if (!await alone('Cave')) throw new Error('Only alone.'); return { name, look: async () => things }; } }),
  });
  await assert.rejects(watcher.add({ until: 'object_appears', text: 'Boss', say: 'x' }), /Only alone/);
  const add = (wish) => watcher.add(wish, async () => true, '', async () => played);
  await add({ until: 'object_appears', text: 'Boss', say: 'The boss is here.' });
  await pass();
  // A weak sight once is not enough.
  things = [{ name: 'Boss', sure: 0.4 }]; await pass();
  things = []; await pass();
  assert.deepEqual(told, []);
  things = [{ name: 'Boss', sure: 0.9 }]; await pass();
  assert.deepEqual(told, ['The boss is here.']);
  await add({ until: 'object_gone', text: 'Boss', say: 'The boss is gone.' });
  things = []; await pass(); await pass();
  assert.equal(told.length, 1);
  await pass();
  assert.deepEqual(told, ['The boss is here.', 'The boss is gone.']);
  assert.ok(views.every((what) => what.send === 'one' && !what.read));
  const before = views.length;
  await add({ until: 'object_appears', text: 'Boss', say: 'x' });
  for (let i = 0; i < 10; i++) await pass(300);
  // Three seconds are at most three looks, after the one at the start.
  assert.ok(views.length - before <= 4, String(views.length - before));
});

test('Without a reader for pictures the user hears it at once', async () => {
  const seen = { 1: { title: 'Film', text: '' }, 2: { title: 'Page', text: 'A long text with many words that can be read here without any picture at all' } };
  const { watcher } = setup({
    peek: async ({ window, text }) => ({ window: window ?? '1', process: 1, app: 'app', full: 'x', stuck: false, page: true, title: seen[window ?? 1].title, text: text ? seen[window ?? 1].text : '' }), find: async (query) => [{ handle: query === 'page' ? '2' : '1' }],
    view: async ({ window }) => ({ window, sign: 1, text: '', ocr: false }),
  });
  await assert.rejects(watcher.add({ until: 'appears', text: 'Victory', window: 'film', say: 'x' }), /Add a language/);
  await assert.rejects(watcher.add({ until: 'appears', text: 'Victory', window: 'page', picture: true, say: 'x' }), /Add a language/);
  assert.equal((await watcher.add({ until: 'appears', text: 'Victory', window: 'page', say: 'x' })).watching, true);
});

test('Listening for a word is a fifth less sound and a third of the calls on battery, and no moment is missed', async () => {
  const run = async (slow) => {
    const parts = [], { watcher, pc, pass, clock } = setup({ hear: async (seconds) => { parts.push([clock.time - seconds * 1000, clock.time]); return ''; } });
    pc.slow = slow;
    await watcher.add({ until: 'said', text: 'homework', say: 'x' });
    const began = clock.time;
    for (let i = 0; i < 200; i++) await pass(1000);
    let to = began;
    for (const [from, end] of parts) { assert.ok(from <= to, 'a gap'); to = end; }
    return [parts.reduce((sum, [from, end]) => sum + end - from, 0) / 1000, parts.length];
  };
  const usual = await run(false), battery = await run(true);
  assert.ok(battery[0] < usual[0] * 0.8 && battery[1] < usual[1] * 0.4, usual + ' and ' + battery);
});

test('A step of a macro waits, and ends with stop, with the time, and when the PC is locked', async () => {
  const { watcher, pc, acted, pass, clock } = setup();
  const step = async (wish) => { const before = new Set(watcher.watches), ends = new AbortController(); await watcher.add({ until: 'battery_under', level: 20, say: 'Low.', ...wish }); return { ends, result: watcher.through(before, ends.signal) }; };
  let one = await step({ then: 'save my work' });
  pc.percent = 10; pc.away = true;
  await pass();
  let over = false; one.result.then(() => { over = true; });
  await new Promise((resolve) => setTimeout(resolve, 10));
  // The next step needs what was wanted then, and that waits for the user to come back.
  assert.equal(over, false);
  pc.away = false; await pass();
  assert.equal(await one.result, null);
  assert.deepEqual(acted, ['save my work']);
  pc.percent = 50;
  one = await step({}); one.ends.abort();
  assert.equal((await one.result).say, 'Low.');
  assert.equal(watcher.watches.length, 0);
  one = await step({ minutes: 1 }); clock.time += 120_000; await pass(); await pass();
  assert.equal((await one.result).say, 'Low.');
  one = await step({}); watcher.stop();
  assert.equal((await one.result).say, 'Low.');
  // Stopped before it began to wait.
  const before = new Set(), ends = new AbortController(); ends.abort();
  await watcher.add({ until: 'battery_under', level: 20, say: 'Low.' });
  assert.equal((await watcher.through(before, ends.signal)).say, 'Low.');
});

test('A macro starts when something happens, is in the list, and is paused by “stop watching”', async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'wormdive-starts-')), file = path.join(folder, 'macros.json');
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const ran = [], { watcher, pc, told, pass, clock } = setup({ paused: (id) => macros.save({ id, enabled: false }) });
  let idle = true;
  const macros = new Macros({ file, now: () => clock.time, isIdle: async () => idle, run: async (text) => { ran.push(text); return { ok: true, message: 'ok' }; }, follow: (...about) => watcher.follow(...about), leave: (id) => watcher.leave(id) });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 15));
  assert.throws(() => macros.save({ name: 'x', steps: ['a'], schedule: { on: { until: 'battery_under' } } }), /./);
  assert.throws(() => macros.save({ name: 'x', steps: ['a'], schedule: { on: { until: 'seen' } } }), /./);
  const { id } = macros.save({ name: 'Backup', steps: ['save it'], schedule: { on: { until: 'plugged_in' } } });
  assert.equal(scheduleText(macros.list()[0].schedule), 'each time the PC is plugged in');
  await settle();
  assert.equal(watcher.watches.length, 0);
  await macros.listen(true);
  assert.match(watcher.list(), /to run your macro “Backup”/);
  idle = false; pc.plugged = true; await pass(); await settle();
  assert.deepEqual(ran, []);
  idle = true; await macros.tick(); await settle();
  assert.deepEqual([ran, told], [['save it'], []]);
  pc.plugged = false; await pass(); pc.plugged = true; await pass(); await settle();
  assert.equal(ran.length, 2);
  assert.match(watcher.stop(), /“Backup” is paused/);
  assert.equal(macros.get(id).enabled, false);
  macros.save({ id, enabled: true }); await settle();
  assert.equal(watcher.watches.length, 1);
  // One that brings about what starts it does not go on for ever.
  for (let i = 0; i < 25; i++) { pc.plugged = !pc.plugged; await pass(); pc.plugged = !pc.plugged; await pass(); await settle(); }
  assert.equal(macros.get(id).enabled, false);
  assert.match(macros.get(id).lastResult.message, /Paused/);
  assert.ok(ran.length <= 22);
  macros.save({ id, enabled: true }); await settle(); macros.remove(id); await settle();
  assert.equal(watcher.watches.length, 0);
  macros.dispose();
});

test('The hint about the watcher is only for those who can use it', async () => {
  const { Controller } = require('../src/controller.cjs');
  const hint = (watcher, source) => Controller.prototype.laterHint.call({ watcher }, { source });
  assert.match(hint({}, undefined), /watch_for/);
  assert.equal(hint({}, 'MCP client'), '');
  assert.equal(hint(null, undefined), '');
});

test('Plain words for what happens later need no AI, in wordings that were not trained', () => {
  const meaning = new Meaning(path.join(__dirname, '../build/meaning'), path.join(os.tmpdir(), 'wormdive-none.json')), apps = ['Blender', 'Discord', 'Notepad'];
  const read = (text) => { const steps = parseCommand(text) ?? parseCommand(meaning.understand(text, apps)?.say ?? ''); return steps ? steps[0].until ?? steps[0].target : null; };
  for (const [text, wanted] of [
    ['tell me when the download is done', 'watch'], ['lemme know once the download wraps up', 'watch'], ['when it has downloaded, say so', 'watch'], ['signal me as soon as my download is ready', 'watch'],
    ['give me a warning when the battery is running low', 'battery_under'], ['tell me when the battery drops under 15%', 'battery_under'], ['tell me when the battery is over 90', 'battery_over'], ['say so when the battery is completely full', 'battery_over'],
    ['tell me when the charger gets connected', 'plugged_in'], ['tell me when Blender opens up', 'app_starts'], ['let me know when Discord has closed', 'app_ends'],
  ]) assert.equal(read(text), wanted, text);
  for (const text of ['tell me when the build is done', 'tell me when Sam replies', 'when the download is done, shut down the pc', 'tell me when the download is done and open it', 'mute the sound when Discord opens', 'tell me when my phone is fully charged',
    'warn me when my controller battery is low', 'tell me when the restaurant opens', 'tell me when Blender finishes rendering', 'is my download done', 'let me know when the smartwatch battery is low']) assert.equal(read(text), null, text);
});

test('“Run my … macro” is known as something to do then, and the AI can let one start by itself after a yes', async (t) => {
  const { Abilities } = require('../src/abilities.cjs');
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'wormdive-abilities-')), asked = [], followed = [];
  let yes = false;
  const abilities = new Abilities({ controller: { message() {}, askReview: async (_session, text) => { asked.push(text); return yes; } }, memory: () => null, folder: path.join(folder, 'plugins'), macroFile: path.join(folder, 'macros.json'), lessonFile: path.join(folder, 'lessons.json'), store: {},
    isIdle: async () => true, runTask: async () => ({ ok: true }), follow: async (macro) => followed.push(macro.on), leave() {}, onChange() {}, onProblem() {} });
  t.after(async () => { await abilities.dispose(); await fs.rm(folder, { recursive: true, force: true }); });
  abilities.on = true;
  await abilities.macros.listen(true);
  const { id } = abilities.macros.save({ name: 'Backup', steps: ['save it'] });
  assert.equal(abilities.spokenMacro('run my backup macro').id, id);
  assert.equal(abilities.spokenMacro('run my backup macro when the download is done'), null);
  assert.equal(abilities.spokenMacro('open the news'), null);
  const signal = AbortSignal.timeout(20_000), task = (request, mode) => abilities.forTask({ request, mode }, signal), names = ({ tools }) => tools.map(({ name }) => name);
  assert.ok(!names(await task('open the news')).includes('start_macro_when'));
  assert.ok(!names(await task('run my backup macro whenever I plug in', 'guide')).includes('start_macro_when'));
  const now = await task('run my backup macro whenever I plug in');
  assert.ok(names(now).includes('start_macro_when'));
  await assert.rejects(now.run('start_macro_when', { macro: 'Backup', until: 'battery_under' }), /percentage/);
  await assert.rejects(now.run('start_macro_when', { macro: 'Backup', until: 'plugged_in' }), /declined/);
  assert.equal(abilities.macros.get(id).schedule, null);
  yes = true;
  await now.run('start_macro_when', { macro: 'backup', until: 'plugged_in' });
  assert.match(asked.at(-1), /Each time the PC is plugged in, I will run your macro “Backup”[^]*save it/);
  assert.deepEqual([abilities.macros.get(id).schedule, followed], [{ on: { until: 'plugged_in' } }, [{ until: 'plugged_in' }]]);
});

test('A web step and a step of a plan that waited in vain give the hint', async () => {
  const pages = new WebPages({ link: {}, review: async () => true, always: () => true, hint: () => ' HINT' });
  await assert.rejects(pages.step({}, { do: 'wait', text: 'Done' }, { ask: async () => ({ found: false }) }), /did not appear\. HINT/);
  const { DesktopPlan } = require('../src/desktop-plan.cjs');
  const plan = { controller: { require() {}, laterHint: () => ' HINT' }, waitFor: async () => { throw Object.assign(new Error('It did not appear within 1 seconds.'), { absent: true }); } };
  await assert.rejects(DesktopPlan.prototype.step.call(plan, {}, { do: 'wait', target: 'Done', seconds: 1 }, AbortSignal.timeout(5000)), (error) => error.absent && error.message.endsWith('seconds. HINT'));
});
