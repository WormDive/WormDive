const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { TakeBack } = require('../src/take-back.cjs');
const { FileWork } = require('../src/file-work.cjs');
const { parseCommand } = require('../src/local-commands.cjs');
const { controlRisk, forGood } = require('../src/risk.cjs');
const { NativeDesktop } = require('../src/native.cjs');

const bounds = { x: 0, y: 0, width: 1920, height: 1080 };
const quiet = { emit() {} };

// A pretend PC with windows, one field that can undo, a switch, a slider, and sound. Everything that WormDive does to it is really kept.
function desktop({ answer } = {}) {
  const pc = { windows: [{ handle: '1', process: 10, title: 'Notes', app: 'Notes' }], front: '1', places: { 1: '1 0 0 0 800 600' }, field: 'Hello.', past: [], on: false, size: 20, level: 40, muted: false, light: true, idle: 3_600_000, sent: [] };
  const window = () => pc.windows.find(({ handle }) => handle === pc.front) ?? { handle: '0', process: 0, title: '', app: '' };
  const view = () => [{ kind: 'field', name: 'Note', x: 100, y: 100, width: 400, height: 40, hidden: false, on: null, value: pc.field }, { kind: 'checkbox', name: 'Notifications', x: 100, y: 200, width: 100, height: 30, hidden: false, on: pc.on }, { kind: 'button', name: 'Send', x: 100, y: 300, width: 100, height: 30, hidden: false, on: null }, { kind: 'button', name: 'Refresh', x: 100, y: 400, width: 100, height: 30, hidden: false, on: null }, { kind: 'slider', name: 'Size', x: 100, y: 500, width: 200, height: 30, hidden: false, on: null }];
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
    const seen = { foreground: window().handle, process: window().process, own: false, title: window().title, app: window().app, here: true, display: 'D', bounds };
    switch (method) {
      case 'state': return seen;
      case 'findWindows': return pc.windows.map((one) => ({ ...one, focused: one.handle === pc.front, display: 'D' }));
      case 'controls': return { ...seen, controls: view(), rest: [], text: '' };
      case 'activate': pc.front = fields.window; return true;
      case 'places': if (fields.place) { pc.places[fields.window] = fields.place; return true; } return Object.fromEntries(fields.windows.filter((one) => pc.places[one]).map((one) => [one, pc.places[one]]));
      case 'window': if (fields.change === 'close') { pc.windows = pc.windows.filter(({ handle }) => handle !== fields.window); pc.front = pc.windows[0]?.handle; } else pc.places[fields.window] = '3 0 0 0 800 600'; return true;
      case 'written': return pc.field;
      case 'setValue': { const before = pc.size; if (fields.percent !== undefined) pc.size = fields.percent; return { percent: pc.size, before }; }
      case 'machine':
        if (fields.act === 'volume') { if (fields.to !== undefined) pc.level = fields.to; if (fields.mute !== undefined) pc.muted = fields.mute; return { level: pc.level, muted: pc.muted }; }
        if (fields.act === 'theme') { if (fields.light !== undefined) pc.light = fields.light; return { light: pc.light }; }
        return null;
      case 'action': {
        const { action } = fields, y = action.y * 1079 / 1000, hit = view().find((one) => y >= one.y && y <= one.y + one.height);
        pc.sent.push(action.type === 'click' ? 'click ' + hit?.name : action.type + ' ' + (action.text ?? action.keys?.join('+')));
        if (action.type === 'click' && hit?.kind === 'checkbox') pc.on = !pc.on;
        if (action.type === 'type') for (const word of action.text.split(/(?<= )/)) { pc.past.push(pc.field); pc.field += word; }
        if (action.keys?.join() === 'ControlKey,Z') pc.field = pc.past.pop() ?? pc.field;
        return true;
      }
      case 'idle': return pc.idle;
      case 'calm': return { calm: true, changed: true };
      case 'apps': return [{ name: 'Editor', id: 'editor' }];
      case 'operate': case 'elementAt': case 'reveal': case 'focused': return null;
      case 'browsers': return [];
      default: return true;
    }
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'never' }), { display: 'D', pump: async () => {} });
  controller.activateWindow = async (target, check, activate) => activate();
  controller.takeBack = new TakeBack({ native });
  if (answer !== undefined) controller.askReview = async () => answer;
  // The way that main.cjs gives the plan its PC
  controller.plan.pc = { do: async ({ target, amount }) => { if (target === 'volume') return 'The volume is now at ' + (await native.request('machine', { act: 'volume', to: amount })).level + '%.'; if (target === 'dark mode') { await native.request('machine', { act: 'theme', light: false }); return 'Dark mode is on.'; } return 'The Recycle Bin is empty.'; } };
  const task = async (request, steps, more = {}) => {
    const session = Object.assign(controller.start('Test', request, 'control'), { request }, more);
    const { text } = await controller.runTool(session, 'run_plan', { steps }, undefined, true);
    controller.finish?.(session, 'Finished');
    controller.takeBack.finish(session);
    await new Promise((done) => setTimeout(done, 20));
    if (controller.session === session) controller.session = null;
    return text;
  };
  return { pc, controller, task, undo: (words = 'undo that', more) => task(words, parseCommand(words), more) };
}

test('one “undo that” takes a whole task back, newest first, and the next one the task before it', async () => {
  const { pc, task, undo } = desktop();
  await task('dark mode', [{ do: 'pc', target: 'dark mode' }]);
  await task('do it all', [{ do: 'type', text: 'Call Ann today' }, { do: 'turn', target: 'Notifications', text: 'on' }, { do: 'set', target: 'Size', amount: 70 }, { do: 'pc', target: 'volume', amount: 10 }, { do: 'window', change: 'maximize' }]);
  assert.deepEqual([pc.field, pc.on, pc.size, pc.level, pc.places[1][0], pc.light], ['Hello.Call Ann today', true, 70, 10, '3', false]);
  const { completed } = await undo();
  assert.deepEqual([pc.field, pc.on, pc.size, pc.level, pc.places[1], pc.light], ['Hello.', false, 20, 40, '1 0 0 0 800 600', false]);
  assert.match(completed[0], /^put Notes back where it was, set the volume back to 40%, set “Size” back to 20%, turned “Notifications” off again and removed what I typed$/);
  await undo();
  assert.equal(pc.light, true);
});

test('what cannot be taken back is said, and the rest still is', async () => {
  const { pc, task, undo } = desktop({ answer: true });
  await task('send it', [{ do: 'pc', target: 'volume', amount: 10 }, { do: 'click', target: 'Refresh' }, { do: 'click', target: 'Send' }, { do: 'pc', target: 'empty' }]);
  const { completed } = await undo();
  assert.equal(pc.level, 40);
  assert.match(completed[0], /set the volume back to 40%\. This stays: The Recycle Bin is empty; pressed “Send”; what I clicked in Notes/);
});

test('what somebody changed since is left alone', async () => {
  const { pc, task, undo } = desktop();
  await task('louder', [{ do: 'pc', target: 'volume', amount: 90 }, { do: 'type', text: 'Call Ann' }]);
  pc.level = 55; pc.field += ' and Bob';
  const { completed } = await undo();
  assert.deepEqual([pc.level, pc.field], [55, 'Hello.Call Ann and Bob']);
  assert.match(completed[0], /could not take anything back\. This stays: .*the text was changed since.*it was changed since/);
});

test('after the user did something themselves, plain words mean that, and “everything you did” still means the task', async () => {
  const { pc, task, undo } = desktop();
  await task('quiet', [{ do: 'pc', target: 'volume', amount: 5 }]);
  pc.idle = -5000;
  await undo();
  assert.deepEqual([pc.level, pc.sent.at(-1)], [5, 'press ControlKey+Z']);
  pc.idle = 3_600_000;
  const other = desktop();
  await other.task('quiet', [{ do: 'pc', target: 'volume', amount: 5 }]);
  other.pc.idle = -5000;
  await other.undo('undo everything you did');
  assert.equal(other.pc.level, 40);
  assert.match((await other.undo('put everything back')).completed[0], /^There is no task left/);
});

test('while an AI works, its own undo is the one of the app', async () => {
  const { pc, task } = desktop();
  await task('quiet', [{ do: 'pc', target: 'volume', amount: 5 }]);
  await task('fix the text', [{ do: 'undo' }], { progress: { calls: 1, effects: [] } });
  assert.deepEqual([pc.level, pc.sent], [5, ['press ControlKey+Z']]);
  await task('put it all back', [{ do: 'undo', text: 'task' }], { progress: { calls: 1, effects: [] } });
  assert.equal(pc.level, 5, 'The task in between only pressed keys, and that one is the last');
});

test('a window that a task opened is closed the normal way, and one that was closed since is no problem', async () => {
  const native = { request: async (method) => method === 'places' ? { 1: 'a', 2: 'b' } : null }, back = new TakeBack({ native }), closed = [];
  const plan = { windows: [{ handle: '1', process: 1, app: 'Notes' }], front: '1', allWindows: async () => plan.windows, state: async () => ({ foreground: plan.front }), close: async (session, window) => { closed.push(window.handle); return 'closed'; }, controller: { require() {}, focusWindow: async () => {} } };
  const first = {}, after = await back.before(first, { do: 'open_app', target: 'Editor' }, plan);
  plan.windows = [...plan.windows, { handle: '2', process: 2, app: 'Editor' }];
  back.input(first, { app: 'Editor', foreground: '2', process: 2 }, { type: 'click' });
  await after('opened Editor');
  back.input(first, { app: 'Editor', foreground: '2', process: 2 }, { type: 'click' });
  back.finish(first);
  assert.equal(await back.back({}, plan), 'closed Editor', 'The clicks in it went with it');
  assert.deepEqual(closed, ['2']);
  assert.equal(back.last({}), null);
});

test('a question of an app ends it there, and the rest can still be taken back', async () => {
  const back = new TakeBack({ native: quiet }), session = {}, undone = [], plan = { controller: { require() {} } };
  back.note(session, { what: 'a', undo: async () => { undone.push('a'); return 'a back'; } });
  let asks = true;
  back.note(session, { what: 'b', undo: async () => { if (asks) throw Object.assign(new Error('Save it?'), { question: true }); return 'b back'; } });
  back.finish(session);
  await assert.rejects(back.back({}, plan), /Save it/);
  asks = false;
  assert.equal(await back.back({}, plan), 'b back and a back');
});

test('all files of a task go back, also when others were moved since', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-back-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const files = new FileWork({ folder: () => folder }), at = (name) => path.join(folder, name);
  fs.writeFileSync(at('moved.txt'), 'one'); fs.writeFileSync(at('other new.txt'), 'two');
  const first = [[at('one.txt'), at('moved.txt')]];
  files.last = [[at('other.txt'), at('other new.txt')]];
  assert.match(await files.back(first), /^Put one file back/);
  assert.ok(fs.existsSync(at('one.txt')) && fs.existsSync(at('other new.txt')));
  assert.equal(files.last.length, 1);
});

test('the whole task is meant in many ways, and one change or the own work of the user is not', () => {
  for (const text of ['undo everything', 'undo everything you did', 'undo everything you just did', 'undo the last task', 'undo the whole thing', 'put everything back', 'put everything back how it was', 'put everything back the way it was', 'take everything back', 'revert all of that', 'reverse everything you changed', 'undo it all', 'roll everything back'])
    assert.deepEqual(parseCommand(text), [{ do: 'undo', text: 'task' }], text);
  for (const text of ['undo', 'undo that', 'undo twice', 'undo the last three changes', 'put everything in the bin', 'put everything back in the folder', 'take the whole thing to Bob']) assert.notDeepEqual(parseCommand(text), [{ do: 'undo', text: 'task' }], text);
});

test('a question says beforehand what nobody can take back', () => {
  for (const name of ['Send', 'Pay now', 'Delete permanently', 'Empty Recycle Bin', 'Don’t save']) assert.equal(forGood(controlRisk({ kind: 'button', name })), true, name);
  assert.equal(forGood(controlRisk({ kind: 'button', name: 'Delete' })), false, 'That usually goes to a bin');
});

const helper = path.resolve(__dirname, '..', 'build', 'WormDiveNative.exe');
test('Windows itself gives a window exactly the place back that it had', { skip: process.platform !== 'win32' || !fs.existsSync(helper) }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-places-')), program = path.join(folder, 'sight.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Core.dll', '/out:' + program, path.join(__dirname, 'fixtures', 'sight-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const world = spawn(program, { windowsHide: true }), native = new NativeDesktop(helper);
  t.after(async () => { native.close(); world.kill(); await once(world, 'exit').catch(() => {}); fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const [text] = await once(world.stdout.setEncoding('utf8'), 'data'), window = /(\d{3,})/.exec(text)[1];
  native.arm(1, true, true, false, { window });
  const place = async () => (await native.request('places', { windows: [window] }))[window], was = await place();
  const moved = was.replace(/^(\S+ \S+) (-?\d+) (-?\d+) (-?\d+) (-?\d+)$/, (all, state, left, top, right, bottom) => [state, +left + 50, +top + 40, +right + 90, +bottom + 70].join(' '));
  assert.notEqual(moved, was);
  for (const wanted of [moved, was]) { await native.request('places', { window, place: wanted, generation: 1 }); assert.equal(await place(), wanted); }
  const { light } = await native.request('machine', { act: 'theme' });
  assert.equal(typeof light, 'boolean', 'Reading it changes nothing');
});
