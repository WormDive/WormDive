const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { Controller } = require('../src/controller.cjs');
const { desktopTools } = require('../src/protocol.cjs');
const { configFor, runProvider } = require('../src/providers.cjs');

function desktop({ fail = () => false } = {}) {
  const pressed = [], asked = [];
  const front = { foreground: '1', process: 10, own: false, title: 'Page', app: 'app', here: true, bounds: { x: 0, y: 0, width: 1001, height: 1001 } };
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    async request(method, fields = {}) {
      asked.push([method, fields]);
      if (method === 'action') { if (fail(pressed.length)) throw new Error('The window closed.'); pressed.push(fields.action.keys?.join('+') ?? fields.action.type); }
      if (method === 'react') return { reactions: [3], checksPerSecond: 90, seconds: 1, ended: 'time' };
      if (method === 'state') return front;
      if (method === 'controls') return { ...front, controls: [], text: '' };
      return method === 'idle' ? 60_000 : method === 'focused' ? null : ['findWindows', 'apps'].includes(method) ? [] : true;
    },
  });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {} });
  const session = controller.start('Test', 'Test', 'control');
  return { controller, session, pressed, asked, plan: (input, signal) => controller.runTool(session, 'run_plan', input, signal) };
}
const steps = [{ do: 'press', keys: ['A'] }, { do: 'press', keys: ['B'] }];

test('a plan repeats as often as wanted', async () => {
  const task = desktop(), { text } = await task.plan({ steps, repeat: { times: 60 } });
  assert.deepEqual([text.performed, text.rounds, text.stopped], [true, 60, undefined]);
  assert.equal(task.pressed.length, 120);
  assert.deepEqual(task.pressed.slice(0, 4), ['A', 'B', 'A', 'B']);
  assert.ok(task.session.byHand && task.session.log.length < 6, 'Every round does not become a line of its own');
  assert.match(task.session.log.at(-1), /60 times/);
});

test('without a number it goes on until it is stopped, and then it stops at once', async () => {
  for (const how of ['signal', 'task']) {
    const task = desktop(), abort = new AbortController(), running = task.plan({ steps, repeat: {} }, abort.signal);
    running.catch(() => {});
    while (task.pressed.length < 40) await delay(5);
    if (how === 'signal') abort.abort(); else task.controller.stop('Stopped');
    await assert.rejects(running);
    const count = task.pressed.length;
    await delay(80);
    assert.equal(task.pressed.length, count);
  }
});

test('a round that fails ends it and says which one', async () => {
  const later = await desktop({ fail: (count) => count >= 6 }).plan({ steps, repeat: { times: 50 } });
  assert.deepEqual([later.text.performed, later.text.rounds], [true, 3]);
  assert.match(later.text.stopped, /^Round 4: .*closed/);
  const first = await desktop({ fail: () => true }).plan({ steps, repeat: { times: 50 } });
  assert.equal(first.text.performed, false);
  assert.match(first.text.stopped, /^Round 1: /);
});

test('rounds can have a pause between them', async () => {
  const task = desktop(), began = Date.now();
  await task.plan({ steps: steps.slice(0, 1), repeat: { times: 3, everySeconds: 0.3 } });
  assert.ok(Date.now() - began >= 590);
});

test('reactions go on without an end, and end by themselves only when nothing happens', async () => {
  const { react } = desktopTools, rule = { when: 'always', x: 1, y: 1, toX: 9, toY: 9, do: 'press', keys: ['A'] };
  const sent = async (input) => { const task = desktop(); task.session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: { x: 0, y: 0, width: 1001, height: 1001 } }; await task.controller.runTool(task.session, 'react', { frameId: 'f', rules: [rule], ...input }); return task.asked.find(([method]) => method === 'react')[1]; };
  const fields = async (input) => { const { duration, idle, limit } = await sent(input); return [duration, idle, limit]; };
  assert.deepEqual(await fields({}), [0, 20_000, 0]);
  assert.deepEqual(await fields({ idleSeconds: 0 }), [0, 0, 0]);
  assert.deepEqual(await fields({ seconds: 600, limit: 50_000 }), [600_000, 0, 50_000]);
  assert.ok(react.schema.safeParse({ frameId: 'f', rules: [{ ...rule, cooldownMs: 60_000, share: 0.005 }] }).success);
});

const call = (name, args) => Response.json({ choices: [{ message: { tool_calls: [{ id: 'c', type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: 'tool_calls' }] });
async function work(next, { changes = true, text = { performed: true } } = {}) {
  let requests = 0, looks = 0;
  const controller = { message() {}, observe: async () => ({ image: 'image' + (changes ? looks++ : ''), text: {} }), runTool: async () => ({ text }) };
  const result = await runProvider({
    config: configFor('compatible', { model: 'm', base: 'http://localhost:1/v1' }, 'k'), controller, session: { mode: 'control' }, prompt: 'Click things', signal: new AbortController().signal, progress: { remaining: 48, effects: [] },
    fetcher: async () => next(++requests) ?? Response.json({ choices: [{ message: { content: 'Ready' }, finish_reason: 'stop' }] }),
  }).catch((error) => error.message);
  return [result, requests];
}

test('a long task may take as many steps as it needs, and only one that gets nowhere is stopped', async () => {
  const spots = (count) => (n) => n <= count ? call('click', { frameId: 'f', x: n * 7 % 900, y: 1 }) : null;
  assert.deepEqual(await work(spots(150)), ['Ready', 151]);
  assert.deepEqual(await work((n) => n <= 150 ? call('run_plan', { steps }) : null), ['Ready', 151]);
  const [stuck, asked] = await work(spots(150), { changes: false });
  assert.match(stuck, /got nothing done/);
  assert.equal(asked, 49, 'The first picture is new, and nothing after it');
  assert.match((await work((n) => n <= 90 ? call('run_plan', { steps }) : null, { text: { performed: false, stopped: 'No.' } }))[0], /got nothing done/);
  const same = (n) => n <= 30 ? call('click', { frameId: 'f', x: 5, y: 5 }) : null;
  assert.equal((await work(same))[0], 'Ready', 'The same spot may be clicked while something happens');
  assert.match((await work(same, { changes: false }))[0], /nothing changed/);
});

// What the window shows before each look, in turn
async function plansIn(views, next, { request, image = () => 'image' + Math.random() } = {}) {
  let requests = 0, looks = 0;
  const heard = [], controller = { message() {}, plan: { read: async () => views(looks++), state: async () => ({ foreground: '1' }) }, observe: async () => ({ image: image(), text: {} }), runTool: async () => ({ text: { performed: true } }) };
  const result = await runProvider({
    config: configFor('compatible', { model: 'm', base: 'http://localhost:1/v1' }, 'k'), controller, session: { mode: 'control', request }, prompt: 'Click things', signal: new AbortController().signal, progress: { remaining: 48, effects: [] },
    fetcher: async (_url, { body }) => { heard.push(body); return next(++requests) ?? Response.json({ choices: [{ message: { content: 'Ready' }, finish_reason: 'stop' }] }); },
  }).catch((error) => error.message);
  return { result, requests, warned: heard.findIndex((body) => /(?:exactly these steps|steps in turn) 3 times/.test(body)) };
}

test('the same steps in a window that stays the same are warned about and then stopped', async () => {
  const again = (n) => n <= 40 ? call('run_plan', { steps }) : null;
  const still = await plansIn(() => ({ window: 'Game', controls: ['button “Go” 500,500'] }), again);
  assert.match(still.result, /same steps 12 times and the window still shows the same/);
  assert.deepEqual([still.requests, still.warned], [12, 3]);
  // The picture of a menu moves, and now and then a letter is read wrong.
  const moving = await plansIn((n) => ({ window: 'Game', note: 'read', controls: ['words “Go” ' + (400 + n) + ',500', 'words “Options” 1,' + n, 'words “Training” 5,5', 'words “' + (n % 3 ? 'Credits' : 'Credlts') + '” 7,7', 'words “Exit” 8,8', 'words “Profile” 9,9', 'words “News” 9,10'] }), again);
  assert.match(moving.result, /same steps 12 times/);
  // Two that take turns get nowhere either.
  const turns = await plansIn(() => ({ window: 'Game', controls: ['button “Go” 1,1'] }), (n) => n <= 60 ? call('run_plan', { steps: [{ do: 'click', target: n % 2 ? 'Open' : 'Close' }] }) : null);
  assert.match(turns.result, /same 2 steps in turn, 12 in all, and the window still shows the same/);
  assert.ok(turns.requests <= 25, String(turns.requests));
});

test('the same steps that get somewhere are not stopped', async () => {
  const again = (n) => n <= 40 ? call('run_plan', { steps }) : null, same = () => ({ window: 'Form', controls: ['button “Next” 1,1'] });
  assert.equal((await plansIn((n) => ({ window: 'List', controls: ['item “Entry ' + n + '” 1,1'] }), again)).result, 'Ready');
  assert.equal((await plansIn((n) => ({ window: 'Game', note: 'read', controls: ['words “Level ' + n + '” 1,1', 'words “Next” 2,2'] }), again)).result, 'Ready', 'A count that goes up');
  assert.equal((await plansIn(same, (n) => n <= 40 ? call('run_plan', { steps: [{ do: 'type', target: 'Name', text: 'Entry ' + n }] }) : null)).result, 'Ready', 'Other steps each time');
  assert.equal((await plansIn(same, (n) => n <= 60 ? n % 2 ? call('run_plan', { steps }) : call('press_keys', { frameId: 'f', keys: ['A'] }) : null)).result, 'Ready', 'Something is done in between');
});

test('a few places or steps in turn get nowhere either, unless the user wants them that often', async () => {
  const still = () => ({ window: 'Game', controls: ['button “Go” 1,1'] }), spots = [[100, 100], [800, 700], [500, 300], [200, 900]];
  const click = (count, n) => { const [x, y] = spots[n % count]; return call('click', { frameId: 'f', x: x + n % 3, y, button: 'left', count: 1 }); }, turns = (count, options) => plansIn(still, (n) => n <= 90 ? click(count, n) : null, options);
  for (const count of [2, 3, 4]) {
    const { result, requests, warned } = await turns(count);
    assert.match(result, new RegExp('the same ' + count + ' steps in turn'), String(count));
    assert.ok(requests >= 12 && requests <= 16, count + ' places stopped after ' + requests);
    assert.ok(warned > count * 2 && warned <= count * 3 + 1, count + ' places warned after ' + warned);
  }
  // Keys and the wheel count too, when not even the picture changes.
  const mixed = (n) => n > 60 ? null : n % 2 ? click(1, 0) : call('press_keys', { frameId: 'f', keys: ['Escape'] });
  assert.match((await plansIn(still, mixed, { image: () => 'same' })).result, /steps in turn/);
  assert.equal((await plansIn(still, mixed)).result, 'Ready', 'The picture moves on');
  // Something new comes up every few clicks.
  assert.equal((await plansIn((n) => ({ window: 'Game', controls: ['text “Coins ' + Math.floor(n / 4) + '” 1,1'] }), (n) => n <= 60 ? click(2, n) : null)).result, 'Ready');
  assert.equal((await plansIn(still, (n) => n <= 40 ? click(2, n) : null, { request: 'Click both buttons 20 times' })).result, 'Ready', 'The user wants it');
  assert.match((await turns(2, { request: 'Click both buttons 20 times' })).result, /in turn/, 'But not more than that');
});

const rule = { when: 'color_appears', x: 0, y: 0, toX: 900, toY: 900, color: '#ff0000', do: 'click' };
async function reacting(input) {
  const task = desktop();
  task.session.frame = { id: 'f1', foreground: '1', bounds: { x: 0, y: 0, width: 1001, height: 1001 }, time: Date.now() };
  const result = await task.controller.runTool(task.session, 'react', { frameId: 'f1', rules: [rule], ...input });
  return { ...task, ...result, order: task.asked.filter(([method]) => ['action', 'react'].includes(method)) };
}

test('a number a little out of range is corrected and not refused', async () => {
  const { order, text } = await reacting({ seconds: 100_000, rules: [{ ...rule, share: 0.00001, cooldownMs: 90_000_000 }] });
  const [[, sent]] = order;
  assert.deepEqual([sent.duration, sent.rules[0].share, sent.rules[0].cooldownMs], [86_400_000, 0.0001, 86_400_000]);
  assert.equal(text.adjusted.length, 3, 'The AI is told');
});

test('places, and numbers that mean nothing, are still refused', async () => {
  for (const wrong of [{ rules: [{ ...rule, toX: 1200 }] }, { rules: [{ ...rule, share: -1 }] }, { seconds: 'long' }, { seconds: 100_000, rules: [{ ...rule, atX: 2000, atY: 5 }] }])
    await assert.rejects(reacting(wrong));
});

test('a game is started and played with one call', async () => {
  const { order } = await reacting({ first: { x: 500, y: 400 } });
  assert.deepEqual(order.map(([method]) => method), ['action', 'react']);
  assert.deepEqual([order[0][1].action.type, order[0][1].action.x, order[0][1].action.y], ['click', 500, 400]);
  // The color comes from the picture before the click, so that costs no call of its own.
  await reacting({ first: { x: 5, y: 5 }, rules: [{ ...rule, color: undefined, colorX: 5, colorY: 5 }] });
});

test('a plan repeats until something shows, or while something is there, without the AI', async () => {
  for (const [how, texts, rounds, ended] of [['until', ['', '', '', 'All done'], 4, /“All done” is in view/], ['while', ['Next', 'Next', ''], 3, /“Next” is no longer in view/]]) {
    const task = desktop();
    let looks = 0;
    task.controller.plan.shows = async (_session, text) => texts[looks++].includes(text);
    const { text } = await task.plan({ steps, repeat: { [how]: how === 'until' ? 'All done' : 'Next' } });
    assert.deepEqual([text.performed, text.rounds, task.pressed.length], [true, rounds, rounds * 2], how);
    assert.match(text.ended, ended);
  }
});

test('use_web gives a picture only when it is wanted', async () => {
  const task = desktop(), given = [];
  task.controller.web = { use: async (_session, input) => { given.push(input); return { done: ['clicked'] }; } };
  Object.assign(task.controller, { answered: async () => {}, observe: async () => ({ text: { frameId: 'f2' }, image: 'picture' }) });
  const use = (more) => task.controller.runTool(task.session, 'use_web', { steps: [{ do: 'reload' }], ...more });
  assert.equal((await use()).image, undefined);
  const seen = await use({ look: true });
  assert.deepEqual([seen.image, seen.text.screen.frameId, given[1].look], ['picture', 'f2', undefined]);
});
