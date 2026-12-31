const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { Controller } = require('../src/controller.cjs');
const { desktopTools } = require('../src/protocol.cjs');
const { configFor, prepare, runProvider } = require('../src/providers.cjs');

const area = { x: 0, y: 0, width: 1001, height: 1001 };
const rule = { when: 'color_appears', x: 0, y: 0, toX: 900, toY: 900, color: '#ff0000', do: 'press', keys: ['A'] };

// A pretend helper whose game goes on until the test ends it.
function table({ approvals = 'important', same = true, tune } = {}) {
  const asked = [], armed = [];
  let over;
  const front = { foreground: '1', process: 10, own: false, title: 'Game', app: 'game', here: true, bounds: area };
  const native = Object.assign(new EventEmitter(), {
    arm: (...how) => armed.push(how),
    async request(method, fields = {}) {
      asked.push([method, fields]);
      if (method === 'react') return new Promise((resolve, reject) => { over = { resolve, reject }; });
      if (method === 'quit') { over.resolve({ reactions: [4], checksPerSecond: 90, seconds: 3, ended: fields.why }); return true; }
      if (method === 'playing') return { reactions: [4], checksPerSecond: 90, seconds: 3 };
      if (method === 'tune') { if (tune) throw new Error(tune); return { reactions: [4], checksPerSecond: 90, seconds: 3 }; }
      if (method === 'moments') return 'strip';
      if (method === 'samePlace') return same;
      if (method === 'state') return front;
      if (method === 'controls') return { ...front, controls: [], text: '' };
      return method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : ['findWindows', 'apps'].includes(method) ? [] : true;
    },
  });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals }), { display: 'D', pump: async () => {} });
  controller.capture = async () => { controller.latest = { session: controller.session, started: Date.now() + 1, data: 'picture', width: 100, height: 100, foreground: '1', bounds: area }; };
  const session = controller.start('Test', 'Test', 'control');
  const frame = () => { session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: area, data: 'old picture' }; };
  const run = (name, input) => { frame(); return controller.runTool(session, name, name === 'observe' ? input : { frameId: 'f', ...input }); };
  return { controller, session, asked, armed, run, sent: (method) => asked.filter(([name]) => name === method).map(([, fields]) => fields), end: (result) => over.resolve({ reactions: [9], checksPerSecond: 90, seconds: 60, ...result }), fail: (error) => over.reject(new Error(error)) };
}

test('it plays on while the AI thinks, and new rules do not stop it', async () => {
  const task = table(), { text } = await task.run('react', { rules: [rule] });
  assert.deepEqual([text.performed, text.playing], [true, true]);
  assert.equal(task.session.acting, false, 'The AI can look and act meanwhile');
  assert.equal(task.sent('react')[0].beside, true);
  assert.equal(task.sent('react')[0].picture, 'old picture', 'Images and colors come from the picture that the AI had');
  const changed = await task.run('react', { rules: [{ ...rule, keys: ['B'] }], idleSeconds: 5 });
  assert.match(changed.text.changed, /without a break/);
  assert.equal(task.sent('react').length, 1);
  assert.deepEqual([task.sent('tune')[0].rules[0].keys, task.sent('tune')[0].idle], [['B'], 5000]);
  await task.run('press_keys', { keys: ['Space'] });
  assert.equal(task.sent('action').length, 1, 'Single inputs work in between');
  task.controller.stop();
});

test('a short try is waited for', async () => {
  const task = table(), running = task.run('react', { rules: [rule], seconds: 5 });
  await delay(20);
  assert.equal(task.session.acting, true);
  assert.equal(task.sent('react')[0].beside, undefined);
  task.end({ ended: 'time' });
  assert.equal((await running).text.ended, 'time');
  assert.ok(!task.session.playing);
});

test('each look tells how it goes and shows the moments since the last one', async () => {
  const task = table();
  await task.run('react', { rules: [rule] });
  const first = await task.run('observe', {});
  assert.deepEqual([first.image, first.recent, first.text.playing.reactions], ['picture', 'strip', [4]]);
  task.end({ ended: 'nothing to react to for 20 seconds' });
  await delay(5);
  const last = await task.run('observe', {});
  assert.deepEqual([last.text.playing.over, last.text.playing.ended], [true, 'nothing to react to for 20 seconds']);
  assert.equal((await task.run('observe', {})).text.playing, undefined, 'Its end is told once');
});

test('a late answer does not click where something used to be', async () => {
  const moved = table({ same: false });
  await moved.run('click', { x: 5, y: 5 });
  await moved.run('react', { rules: [rule] });
  await assert.rejects(moved.run('click', { x: 5, y: 5 }), /changed since your picture/);
  assert.equal(moved.sent('action').length, 1, 'Only the one before the game');
  const still = table();
  await still.run('react', { rules: [rule] });
  await still.run('click', { x: 5, y: 5 });
  assert.equal(still.sent('action').length, 1);
});

test('no rules stop it, and what is wrong at the start is said', async () => {
  const task = table();
  assert.match((await task.run('react', { rules: [] })).text.ended, /Nothing was playing/);
  await task.run('react', { rules: [rule] });
  assert.equal((await task.run('react', { rules: [] })).text.ended, 'you stopped it');
  assert.ok(!task.session.playing);
  const wrong = table(), running = wrong.run('react', { rules: [rule] });
  await delay(20);
  wrong.fail('The focused window changed. Observe again.');
  await assert.rejects(running, /focused window changed/);
  assert.ok(!wrong.session.playing);
});

test('rules that are wrong leave the game as it was', async () => {
  const task = table({ tune: 'That picture is one plain color.' });
  await task.run('react', { rules: [rule] });
  await assert.rejects(task.run('react', { rules: [rule] }), /plain color/);
  assert.ok(task.controller.playing(task.session));
});

test('a remark or a pause keeps it, and the end of the task stops it', async () => {
  const task = table();
  await task.run('react', { rules: [rule] });
  const last = () => task.armed.at(-1);
  task.controller.pauseTask();
  assert.deepEqual(last()[4], { keep: true, resting: true });
  task.controller.resumeTask();
  assert.deepEqual(last()[4], { keep: true, resting: false });
  const played = task.controller.played(task.session);
  played.catch(() => {});
  task.controller.stop();
  assert.equal(last()[1], false);
  await assert.rejects(played);
});

test('when every step is asked for, only new kinds of input are asked again', async () => {
  const task = table({ approvals: 'always' }), questions = [];
  task.controller.askReview = async (_session, reason) => { questions.push(reason); return true; };
  await task.run('react', { rules: [rule] });
  assert.equal(questions.length, 1);
  await task.run('react', { rules: [{ ...rule, x: 50 }] });
  assert.equal(questions.length, 1);
  await task.run('react', { rules: [{ ...rule, keys: ['Q'] }] });
  assert.equal(questions.length, 2);
});

test('every kind of AI gets both pictures, and only the newest', () => {
  const history = [{ text: 'Play' }, { results: [{ id: 'a', text: '{}', image: undefined, recent: 'OLDSTRIP' }] }, { results: [{ id: 'b', text: '{}', image: 'NOW', recent: 'STRIP' }] }];
  for (const provider of ['openai', 'anthropic', 'compatible']) {
    const body = JSON.stringify(prepare(configFor(provider, { model: 'm', base: 'http://localhost:1/v1' }, 'k'), history, 'S', []));
    assert.ok(body.includes('NOW') && body.includes('STRIP') && !body.includes('OLDSTRIP'), provider);
  }
});

test('the picture of the moments reaches the AI', async () => {
  const bodies = [], { react } = desktopTools; let looks = 0;
  assert.ok(react.schema.safeParse({ frameId: 'f', rules: [] }).success);
  const controller = { message() {}, observe: async () => ({ image: 'NOW' + ++looks, recent: 'STRIP', text: {} }), runTool: async () => ({ text: { performed: true, playing: true, note: 'It plays.' } }) };
  await runProvider({
    config: configFor('compatible', { model: 'm', base: 'http://localhost:1/v1' }, 'k'), controller, session: { mode: 'control' }, prompt: 'Play the game', signal: new AbortController().signal, progress: { remaining: 48, effects: [] },
    fetcher: async (_url, { body }) => { bodies.push(body); return Response.json({ choices: [bodies.length > 1 ? { message: { content: 'Playing.' }, finish_reason: 'stop' } : { message: { tool_calls: [{ id: 'c', type: 'function', function: { name: 'react', arguments: JSON.stringify({ frameId: 'f', rules: [rule] }) } }] }, finish_reason: 'tool_calls' }] }); },
  });
  assert.ok(bodies[1].includes('STRIP'));
});
