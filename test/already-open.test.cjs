const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { NativeDesktop } = require('../src/native.cjs');

const pass = (time) => new Promise((resolve) => setTimeout(resolve, time));
const view = { x: 0, y: 0, width: 1001, height: 1001 }, win = (handle, process, title, app, more) => ({ handle, process, title, app, focused: false, minimized: false, ...more });
const desk = win('9', 9, 'Desk', 'desk'), runs = (id, more) => ({ id, age: 900_000, beside: false, ...more });
const GAME = { id: 'store://run/1', name: 'Star Miner' }, EDITOR = { id: 'editor', name: 'Plain Writer' };

// A pretend PC. now(time, launches): what is there so many milliseconds after the last launch: { windows, processes, game, files, hidden, ended }, the window in front first.
function pc(apps, now, { request = '', slow = 0 } = {}) {
  const log = [], launches = () => log.filter((one) => one === 'launch').length, shown = new Set();
  let began = 0, front = null;
  const look = () => ({ windows: [desk], processes: [], game: false, files: false, ...now(began ? Date.now() - began : -1, launches()) });
  const open = () => look().windows.filter((one) => shown.has(one.handle) || !one.hidden && !one.away).map((one) => shown.has(one.handle) ? { ...one, hidden: false, away: false } : one).toSorted((a, b) => (b.handle === front) - (a.handle === front));
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
    const state = () => { const [{ handle, process, title, app }] = open(); return { foreground: handle, process, title, app, own: false, here: true, bounds: view }; };
    if (method === 'apps') return apps;
    if (method === 'findWindows') return open();
    if (method === 'state') return state();
    if (method === 'controls') return { ...state(), controls: [], text: '' };
    if (method === 'machine' && fields.act === 'running') {
      if (slow) await pass(slow);
      const { windows, processes, game, files, ended = [] } = look();
      return { game, files, processes, ended, windows: windows.filter(({ process }) => processes.some(({ id }) => id === process)).map((one) => ({ hidden: false, away: false, full: false, beside: !!processes.find(({ id }) => id === one.process).beside, ...one })) };
    }
    if (method === 'machine' && fields.act === 'show') { shown.add(fields.window); log.push('show ' + fields.window); return true; }
    if (method === 'launch') { log.push('launch'); began = Date.now(); }
    if (method === 'activate') { front = fields.window; log.push('to ' + front); }
    return method === 'idle' ? 60_000 : ['view', 'focused', 'elementAt'].includes(method) ? null : method === 'browsers' ? [{ name: 'Web', command: '"C:\\web.exe"' }] : true;
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast' }), { display: 'D', pump: async () => {}, activateWindow: async (_target, check, activate) => { await check(); await activate(); } }), session = controller.start('Test', 'Test', 'control');
  session.request = request;
  return { controller, log, launches, open: (target, more) => controller.runTool(session, 'run_plan', { steps: [{ do: 'open_app', target, ...more }] }).then(({ text }) => text.stopped ?? text.completed[0]) };
}

test('a game that is open is used again, whatever its window is called and wherever it is', async () => {
  const cases = {
    'behind others': {}, 'with another name': { title: 'SM (64-bit)', app: 'client-win64' }, 'minimized': { minimized: true }, 'hidden by itself': { hidden: true }, 'on another desktop': { away: true },
  };
  for (const [name, more] of Object.entries(cases)) for (const wish of [undefined, true, false]) {
    const task = pc([GAME], () => ({ windows: [desk, win('3', 30, 'Star Miner', 'StarMiner', more)], processes: [runs(30)], game: true }), { request: 'play star miner' });
    assert.match(await task.open('Star Miner', wish === undefined ? {} : { new: wish }), /^switched to/, name + ', new: ' + wish);
    assert.equal(task.launches(), 0, name + ', new: ' + wish);
    assert.equal(task.log.at(-1), 'to 3', name);
    assert.equal(task.log.includes('show 3'), !!(more.hidden || more.away), name);
  }
  // One that is known only because it was played here before, and one that fills the screen
  const played = pc([{ id: 'x', name: 'Star Miner' }], () => ({ windows: [desk, win('3', 30, 'Star Miner', 'StarMiner')], processes: [runs(30)] }));
  played.controller.knowsGame = ({ app }) => app === 'StarMiner';
  await played.open('Star Miner');
  const full = pc([{ id: 'x', name: 'Star Miner' }], () => ({ windows: [desk, win('3', 30, 'Star Miner', 'StarMiner', { full: true })], processes: [runs(30)] }));
  await full.open('Star Miner');
  assert.deepEqual([played.log, full.log], [['to 3'], ['to 3']]);
});

test('another one opens when the user wants it, and ordinary apps open as before', async () => {
  const two = (app, more) => (_time, count) => ({ windows: [...(count ? [win('4', 40, app.name, 'second')] : []), desk, win('3', 30, app.name, 'first')], processes: [runs(30), ...(count ? [runs(40)] : [])], ...more });
  for (const request of ['open another star miner', 'Open a second Star Miner window', 'start star miner twice side by side', 'öffne noch ein Star Miner', 'abre otra ventana de Star Miner']) {
    const task = pc([GAME], two(GAME, { game: true }), { request });
    assert.equal(await task.open('Star Miner', { new: true }), 'opened Star Miner', request);
    assert.equal(task.launches(), 1, request);
  }
  const round = pc([GAME], two(GAME, { game: true }), { request: 'play another round of star miner' });
  await round.open('Star Miner', { new: true });
  assert.equal(round.launches(), 0);
  for (const more of [{}, { new: true }]) {
    const task = pc([EDITOR], two(EDITOR, { files: true }), { request: 'open plain writer' });
    assert.equal(await task.open('Plain Writer', more), 'opened Plain Writer');
    assert.equal(task.launches(), 1);
  }
});

test('a launcher is not the game, and one that is still loading is waited for', async () => {
  const launcher = pc([GAME], (time) => ({ windows: [...(time > 200 ? [win('3', 30, 'Star Miner', 'StarMiner')] : []), desk, win('2', 20, 'Star Miner Launcher', 'StarMinerLauncher')], processes: [runs(20, { beside: true }), ...(time > 200 ? [runs(30)] : [])], game: true }));
  assert.equal(await launcher.open('Star Miner'), 'opened Star Miner');
  assert.equal(launcher.launches(), 1);
  const start = Date.now(), loading = pc([GAME], () => ({ windows: Date.now() - start > 1200 ? [win('3', 30, 'SM', 'client'), desk] : [desk], processes: [runs(30, { age: 4000 })], game: true }));
  assert.equal(await loading.open('Star Miner'), 'opened Star Miner');
  assert.equal(loading.launches(), 0);
});

test('a game that runs without a window is only started again when the user agrees', async () => {
  const left = (answer, more, request) => {
    const task = pc([GAME], (time) => ({ windows: time > 0 ? [win('3', 30, 'Star Miner', 'StarMiner'), desk] : [desk], processes: [runs(29, more), ...(time > 0 ? [runs(30)] : [])], game: true }), { request }), asked = [];
    task.controller.askReview = async (_session, question) => { asked.push(question); return answer; };
    return { ...task, asked };
  };
  const no = left(false), yes = left(true);
  assert.match(String(await no.open('Star Miner', { new: true }).catch((error) => error.message)), /without a window|declined/i);
  assert.deepEqual([no.launches(), no.asked], [0, ['Star Miner runs already, but shows no window. Start it again?']]);
  assert.equal(await yes.open('Star Miner'), 'opened Star Miner');
  assert.deepEqual([yes.launches(), yes.asked.length], [1, 1]);
  for (const more of [{ beside: true }, { hung: true }]) {
    const task = left(false, more);
    assert.equal(await task.open('Star Miner'), 'opened Star Miner');
    assert.deepEqual([task.launches(), task.asked.length], [1, 0]);
  }
});

test('an app that breaks down right after its first window counts as one that broke down while starting', { timeout: 40_000 }, async () => {
  const task = pc([{ id: 'x', name: 'Star Miner' }], (time, count) => time >= 0 && time < 1500 ? { windows: [win('3' + count, 100 + count, 'Star Miner', 'StarMiner'), desk], processes: [runs(100 + count)] } : { ended: count ? [{ id: 100 + count, code: 5 }] : [] });
  const press = () => task.controller.runTool(task.controller.session, 'run_plan', { steps: [{ do: 'press', keys: ['Return'] }] }).then(({ text }) => text.stopped);
  for (const said of [/right after its first window.*starts it once more/, /ended twice/]) {
    assert.equal(await task.open('Star Miner'), 'opened Star Miner');
    await pass(5000);
    assert.match(await press(), said);
  }
  assert.match(await task.open('Star Miner'), /ended twice/);
  assert.equal(task.launches(), 2);
  // One that the user closed soon did not break down.
  const closed = pc([{ id: 'x', name: 'Star Miner' }], (time, count) => time >= 0 && time < 1000 ? { windows: [win('3' + count, 100 + count, 'Star Miner', 'StarMiner'), desk], processes: [runs(100 + count)] } : { ended: count ? [{ id: 100 + count, code: 0 }] : [] });
  for (let n = 1; n < 4; n++) { assert.equal(await closed.open('Star Miner'), 'opened Star Miner'); assert.equal(closed.launches(), n); await pass(1500); }
});

test('a game without its name is the one that is open, and the one that was used last', async () => {
  const both = () => ({ windows: [desk, win('3', 30, 'Star Miner', 'StarMiner', { minimized: true }), win('4', 40, 'Moon Racer', 'MoonRacer')], processes: [runs(30), runs(40)], game: true });
  for (const name of ['the game', 'this game', 'my game', 'the game that is open', "the game I'm playing", 'das Spiel', 'el juego', 'this']) {
    const task = pc([GAME, EDITOR], both);
    assert.match(await task.open(name), /^switched to “Moon Racer”/, name);
    assert.deepEqual(task.log, ['to 4'], name);
  }
  const none = pc([GAME, EDITOR], () => ({}));
  assert.match(await none.open('the game'), /No open game was found/);
  assert.equal(none.launches(), 0);
});

test('an app that breaks down while it starts is started once more, and then not again', { timeout: 60_000 }, async () => {
  const breaks = (good) => (time, count) => count > good ? { processes: time < 700 ? [runs(100 + count)] : [], ended: time < 700 ? [] : [{ id: 100 + count, code: 3221225477 }] } : { windows: time > 300 && count ? [win('3', 30, 'Star Miner', 'StarMiner'), desk] : [desk], processes: count ? [runs(30)] : [] };
  const app = { id: 'x', name: 'Star Miner' }, twice = pc([app], breaks(0)), began = Date.now();
  assert.match(await twice.open('Star Miner'), /ended twice while it was starting.*not started again/);
  assert.equal(twice.launches(), 2);
  assert.ok(Date.now() - began < 9000, 'It does not wait for the end of both starts');
  assert.match(await twice.open('Star Miner'), /ended twice/);
  assert.equal(twice.launches(), 2);
  // The second start works.
  const once = pc([app], (time, count) => count === 1 ? breaks(0)(time, count) : breaks(9)(time, count));
  assert.equal(await once.open('Star Miner'), 'opened Star Miner');
  assert.equal(once.launches(), 2);
  // The first program ends well after it started the real one, at once or after a moment.
  for (const wait of [700, 2500]) {
    const passes = pc([app], (time) => ({ windows: time > 3500 ? [win('3', 30, 'SM', 'client'), desk] : [desk], processes: time < 0 ? [] : time < 700 ? [runs(50)] : time > wait ? [runs(30)] : [], ended: time > 700 ? [{ id: 50, code: 0 }] : [] }));
    assert.equal(await passes.open('Star Miner'), 'opened Star Miner', String(wait));
    assert.equal(passes.launches(), 1, String(wait));
  }
});

test('opening an app does not wait for a PC that answers slowly about what runs', { timeout: 20_000 }, async () => {
  const task = pc([EDITOR], (time) => ({ windows: time > 0 ? [win('3', 30, 'Plain Writer', 'writer'), desk] : [desk] }), { slow: 8000 }), began = Date.now();
  assert.equal(await task.open('Plain Writer'), 'opened Plain Writer');
  assert.ok(Date.now() - began < 5000);
});

test('Windows tells what runs of an app by where its program is, what that started, and how it ended', { timeout: 60_000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-open-')), folder = path.join(root, 'Quarry Lantern Test', 'bin'), code = path.join(root, 'a.cs'), file = path.join(folder, 'other-name.exe'), beside = path.join(folder, 'CrashReporter.exe'), away = path.join(root, 'real.exe');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(code, 'using System; class A { static int Main(string[] words) { if (words.Length > 1) { var start = new System.Diagnostics.ProcessStartInfo(words[1]) { UseShellExecute = false, CreateNoWindow = true }; System.Diagnostics.Process.Start(start); } System.Threading.Thread.Sleep(words.Length > 0 ? Int32.Parse(words[0]) : 20000); return 7; } }');
  const made = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:winexe', '/out:' + file, code], { encoding: 'utf8', windowsHide: true });
  assert.equal(made.status, 0, made.stdout);
  for (const copy of [beside, away]) fs.copyFileSync(file, copy);
  const started = [], run = (...words) => { const child = spawn(words[0], words.slice(1), { windowsHide: true, stdio: 'ignore' }); started.push(child); return child; };
  const native = new NativeDesktop(process.env.WORMDIVE_HELPER || path.join(__dirname, '..', 'build', 'WormDiveNative.exe')), ask = (more) => native.request('machine', { act: 'running', app: 'nothing that is installed', name: 'Quarry: Lantern (Test)', ...more });
  t.after(async () => {
    for (const { id } of (await ask({ seen: started.map(({ pid }) => pid) }).catch(() => ({ processes: [] }))).processes) try { process.kill(id); } catch { /* It has ended. */ }
    native.close();
    for (let i = 0; i < 20; i++) try { fs.rmSync(root, { recursive: true, force: true }); break; } catch { await pass(100); }
  });
  assert.deepEqual((await ask()).processes, []);
  const first = run(file, '2500', away), helper = run(beside);
  await Promise.all([once(first, 'spawn'), once(helper, 'spawn')]);
  await pass(700);
  const ids = ({ processes }) => processes.map(({ id }) => id), seen = [first.pid], now = await ask({ seen });
  assert.equal(now.processes.find(({ id }) => id === first.pid).beside, false);
  assert.equal(now.processes.find(({ id }) => id === helper.pid).beside, true);
  assert.ok(now.processes.find(({ id }) => id === first.pid).age < 20_000);
  const [real] = ids(now).filter((id) => ![first.pid, helper.pid].includes(id));
  assert.ok(real > 4, 'What it started belongs to it, wherever that is');
  await once(first, 'exit');
  const later = await ask({ seen });
  assert.ok(ids(later).includes(real) && !ids(later).includes(first.pid), 'Also after the first one has ended');
  assert.deepEqual(later.ended, [{ id: first.pid, code: 7 }]);
  assert.deepEqual(later.windows, []);
  assert.equal(later.game, false);
  const all = await native.request('machine', { act: 'running' });
  assert.ok(Array.isArray(all.windows) && !ids(all).includes(real));
});
