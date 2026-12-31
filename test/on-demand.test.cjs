const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { configFor, runProvider } = require('../src/providers.cjs');

const bounds = { x: 0, y: 0, width: 1000, height: 800 };
// A PC whose screen shows a number that every input changes. It answers like the helper: a picture that is known already is not sent again.
async function pc({ source = 'Test', answer = {} } = {}) {
  const calls = [], now = { shown: 1, front: '1', title: '*notes.txt - Pad', text: '', process: 5 };
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    async request(method, fields = {}) {
      calls.push({ method, fields, at: Date.now() });
      if (answer[method]) return answer[method](fields, now);
      const front = { foreground: now.front, process: now.process, title: now.title, app: 'pad', own: false, display: 'A', bounds };
      switch (method) {
        case 'displays': return [{ id: 'A', primary: true, bounds }];
        case 'capture': { const stamp = 's' + now.shown; await delay(5); return { width: 10, height: 8, foreground: now.front, active: 'A', bounds, stamp, data: fields.known === stamp ? null : 'picture-' + stamp }; }
        case 'state': return front;
        case 'controls': return { ...front, text: now.text, controls: [] };
        case 'findWindows': return [{ handle: '1', process: 5, title: now.title, app: 'pad', display: 'A' }, { handle: '2', process: 6, title: 'Other', app: 'other', display: 'A' }];
        case 'idle': return 60_000;
        case 'focused': case 'elementAt': return null;
        case 'action': now.shown++; return true;
        default: return true;
      }
    },
  });
  const controller = new Controller(native, { speed: 'fast', approvals: 'important' });
  controller.activateWindow = async () => {};
  await controller.refreshDisplays();
  const session = controller.start(source, 'Test', 'control');
  return { calls, now, controller, session, count: (wanted) => calls.filter(({ method }) => method === wanted).length,
    tool: (name, input) => controller.runTool(session, name, input), plan: (...steps) => controller.runTool(session, 'run_plan', { steps }).then(({ text }) => text) };
}

test('the screen is only read when somebody looks at it', async () => {
  const run = await pc();
  await delay(250);
  await run.plan({ do: 'press', keys: ['F5'] });
  assert.equal(run.count('capture'), 0, 'A task that never looks reads no picture');
  assert.ok(!run.session.frame);
  await run.tool('observe', {});
  assert.equal(run.count('capture'), 1);
  // The window of WormDive shows the screen while it is open, and only then.
  let open = true;
  const frames = [];
  run.controller.watched = () => open;
  run.controller.on('frame', (data) => frames.push(data));
  run.now.shown = 7;
  run.controller.pump();
  await delay(350);
  assert.ok(run.count('capture') > 2);
  assert.deepEqual(frames, ['picture-s7'], 'A screen that did not change is not sent again');
  open = false;
  await delay(150);
  const before = run.count('capture');
  await delay(250);
  assert.equal(run.count('capture'), before);
  run.controller.stop();
});

test('a look never shows the time before an input, and an unchanged screen keeps its picture', async () => {
  const run = await pc();
  const first = await run.tool('observe', {}), again = await run.tool('observe', {});
  assert.deepEqual([first.image, again.image], ['picture-s1', 'picture-s1']);
  assert.deepEqual(run.calls.filter(({ method }) => method === 'capture').map(({ fields }) => fields.known), [undefined, 's1']);
  assert.equal(run.session.frame.data, 'picture-s1');
  // One picture is still on its way while the input comes, as from the open window of WormDive.
  const old = run.controller.capture();
  await run.tool('click', { frameId: again.text.frameId, x: 5, y: 5 });
  const after = await run.controller.observe(run.session);
  await old;
  assert.equal(after.image, 'picture-s2');
  assert.equal(run.controller.latest.data, 'picture-s2');
  run.controller.stop();
});

test('names for looks and windows are short, never come twice, and do not fit another task or program', async () => {
  const run = await pc(), other = await pc({ source: 'MCP client' }), seen = new Set();
  let last;
  for (let i = 0; i < 40; i++) for (const one of [run, other]) seen.add((last = await one.controller.observe(one.session)).text.frameId);
  assert.equal(seen.size, 80);
  for (const id of seen) assert.match(id, /^f[0-9a-z]{3,7}$/);
  const { text: { frameId } } = await run.tool('observe', {});
  await assert.rejects(other.tool('click', { frameId, x: 1, y: 1 }), /stale/);
  await assert.rejects(other.tool('click', { frameId: last.text.frameId.slice(0, -1) + '_', x: 1, y: 1 }), /stale/);
  const { text: { windows: [, { windowId }] } } = await run.tool('find_windows', { query: 'xx' });
  assert.match(windowId, /^w[0-9a-z]{3,7}$/);
  await other.tool('find_windows', { query: 'xx' });
  await assert.rejects(other.tool('focus_window', { windowId }), /Find the target window again/);
  assert.equal((await run.tool('focus_window', { windowId })).text.title, 'Other');
  run.controller.stop();
  // A task that starts later knows none of the names of the one before.
  run.controller.start('Test', 'Test', 'control');
  await assert.rejects(run.controller.runTool(run.controller.session, 'click', { frameId, x: 1, y: 1 }), /stale/);
  run.controller.stop();
  other.controller.stop();
});

const call = (name, args) => Response.json({ output: [{ type: 'function_call', name, call_id: 'c', arguments: JSON.stringify(args) }], usage: {} });
const done = () => Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done' }] }] });
const pictures = (body) => (JSON.stringify(body).match(/picture-s\d+/g) ?? []);

test('the AI gets its next picture once the app has answered, and the same picture only once', async () => {
  const run = await pc(), requests = [];
  const frame = () => run.session.frame.id;
  const replies = [() => call('observe', {}), () => call('click', { frameId: frame(), x: 5, y: 5 }), done];
  const answer = await runProvider({
    config: configFor('openai', {}, 'k'), controller: run.controller, session: run.session, prompt: 'What does this picture on the screen show?', context: '', signal: new AbortController().signal,
    fetcher: async (_url, { body }) => { requests.push(JSON.parse(body)); return replies[requests.length - 1](); },
  });
  assert.equal(answer, 'Done');
  assert.deepEqual(requests.map(pictures), [['picture-s1'], ['picture-s1'], ['picture-s2']]);
  assert.match(JSON.stringify(requests[1].input.at(-1)), /last picture you got is still right/);
  const [{ fields: { limit, quiet }, at }] = run.calls.filter(({ method }) => method === 'calm'), { at: put } = run.calls.find(({ method }) => method === 'action');
  assert.ok(limit <= 450 && quiet >= 150, 'A dialog that comes a moment after the button has moved is still in the picture');
  assert.ok(at - put < 100, 'Nothing waits a fixed time before that');
  run.controller.stop();
});

test('other programs still get their pause after an input', async () => {
  const run = await pc({ source: 'MCP client' }), { text: { frameId } } = await run.tool('observe', {}), began = Date.now();
  await run.tool('click', { frameId, x: 5, y: 5 });
  assert.ok(Date.now() - began >= 125);
  run.controller.stop();
});

test('saving ends as soon as the mark for unsaved changes is gone, and still sees a late dialog', async () => {
  const run = await pc({ answer: { action: ({ action }, now) => { if (action.keys?.includes('S')) setTimeout(() => { now.title = 'notes.txt - Pad'; }, 100); return true; } } });
  const began = Date.now();
  assert.deepEqual((await run.plan({ do: 'save' })).completed, ['saved “*notes.txt - Pad”']);
  assert.ok(Date.now() - began < 900, 'took ' + (Date.now() - began));
  run.controller.stop();
  // This one says nothing, and asks for a name after more than a second.
  const late = await pc({ answer: { action: (_fields, now) => { setTimeout(() => { now.front = '9'; now.title = 'Save as'; }, 1100); return true; } } });
  assert.match((await late.plan({ do: 'save' })).stopped, /asks for a file name/);
  late.controller.stop();
  // Another title is no sign: a page can change its name while the dialog is on its way.
  const page = await pc({ answer: { action: (_fields, now) => { now.title = 'notes.txt'; setTimeout(() => { now.front = '9'; }, 700); return true; } } });
  assert.match((await page.plan({ do: 'save' })).stopped, /asks for a file name/);
  page.controller.stop();
});

test('waiting for words reads the window again when it shows something new, not all the time', async () => {
  let told;
  const run = await pc({ answer: { calm: ({ limit, change }) => change ? new Promise((done) => { const timer = setTimeout(done, limit, { calm: false, changed: false }); told = () => { clearTimeout(timer); done({ calm: true, changed: true }); }; }) : true } });
  const waiting = run.plan({ do: 'wait', target: 'Ready', seconds: 5 });
  await delay(1700);
  assert.ok(run.count('controls') <= 4, run.count('controls') + ' reads');
  run.now.text = 'Ready';
  const began = Date.now();
  told();
  assert.deepEqual((await waiting).completed, ['“Ready” appeared']);
  assert.ok(Date.now() - began < 300, 'took ' + (Date.now() - began));
  run.controller.stop();
});

test('a wait for the screen ends when the screen is ready, and never later than the AI said', async () => {
  const early = await pc({ answer: { ready: ({ limit, quiet }) => { assert.deepEqual([limit, quiet], [5000, 1000]); return delay(60, { ready: true }); } } });
  let began = Date.now();
  assert.ok((await early.tool('observe', { waitSeconds: 5 })).image);
  assert.ok(Date.now() - began < 600, 'took ' + (Date.now() - began));
  early.controller.stop();
  // A helper that hangs or fails changes nothing about the longest time.
  for (const ready of [() => new Promise(() => {}), () => Promise.reject(new Error('no'))]) {
    const late = await pc({ answer: { ready } });
    began = Date.now();
    await late.tool('observe', { waitSeconds: 1 });
    assert.ok(Date.now() - began >= 990 && Date.now() - began < 1600, 'took ' + (Date.now() - began));
    late.controller.stop();
  }
  // Stop does not wait for it, and in a game it goes on when the round ends.
  const stopped = await pc({ answer: { ready: () => new Promise(() => {}) } }), waiting = stopped.tool('observe', { waitSeconds: 9 });
  setTimeout(() => stopped.controller.stop(), 50);
  await assert.rejects(waiting);
  const game = await pc();
  game.session.playing = { done: delay(80), result: null, seen: async () => ({}) };
  began = Date.now();
  await game.tool('observe', { waitSeconds: 9 });
  assert.ok(Date.now() - began < 700 && !game.count('ready'));
  game.controller.stop();
});
