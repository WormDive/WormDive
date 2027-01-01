const assert = require('node:assert/strict');
const test = require('node:test');
const { describe, it } = test;
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { Controller } = require('../src/controller.cjs');
const { Playing, GOES_ON, unknownNames } = require('../src/playing.cjs');
const { Remarks } = require('../src/remarks.cjs');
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
      if (method === 'capture') return { stamp: 'screen', data: fields.known === 'screen' ? null : 'picture', width: 100, height: 100, foreground: '1', bounds: area };
      if (method === 'samePlace') return same;
      if (method === 'state') return front;
      if (method === 'controls') return { ...front, controls: [], text: '' };
      return method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : ['findWindows', 'apps'].includes(method) ? [] : true;
    },
  });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals }), { display: 'D', pump: async () => {} });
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

// ---- A play by a goal that goes on ----

const red = { color: '#ff0000' }, fine = { seconds: 3, looksPerSecond: 60, targetSeenPercent: 90, sinceTargetSeconds: 0, shots: 20, hits: 18, onTargetPercent: 80 };

// A pretend helper that plays by a goal. Like the real one, it takes only the newest number of the task, or the one that was carried on.
function goals({ approvals = 'important', known = null, refuse = () => null } = {}) {
  const asked = [], front = { foreground: '1', process: 10, own: false, title: 'Game', app: 'game', here: true, bounds: area }, world = { state: { ...fine }, colors: ['#FF0000'], front, asked, generation: 0, over: null };
  const end = (ended, played = {}) => { const { over } = world; world.over = null; over?.resolve({ ended, played: { ...world.state, learned: { colors: world.colors, view: { x: -0.4, y: -0.4, lag: 30 } }, ...played } }); };
  const native = Object.assign(new EventEmitter(), {
    arm: (generation, enabled) => { world.generation = generation; if (!enabled) { world.over?.reject(new Error('Desktop control was stopped.')); world.over = null; } },
    async request(method, fields = {}) {
      asked.push([method, fields]);
      const no = refuse(method, fields, asked);
      if (no) throw new Error(no);
      if (method === 'playFor') {
        if (fields.generation !== world.generation) throw new Error('Desktop control was stopped.');
        if (world.over) throw new Error('A game is already being played.');
        return new Promise((resolve, reject) => { world.over = { resolve, reject }; });
      }
      if (['quit', 'playing', 'playStyle'].includes(method) && !world.over) throw new Error('Nothing is playing any more. Look at the screen and start again.');
      if (method === 'quit') { end(fields.why); return true; }
      if (method === 'playing') return { ...world.state, learned: { colors: world.colors } };
      if (method === 'capture') return { stamp: 's' + asked.length, data: 'picture', width: 100, height: 100, foreground: '1', bounds: area };
      if (method === 'state') return front;
      if (method === 'controls') return { ...front, controls: [], text: '' };
      return method === 'idle' ? 60_000 : ['focused', 'elementAt', 'moments'].includes(method) ? null : ['findWindows', 'apps'].includes(method) ? [] : true;
    },
  });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals }), { display: 'D', pump: async () => {} });
  if (known) controller.objects = {
    allow: async () => ({ window: { area }, game: { objects: known.map((name) => ({ name })) } }), find: async () => ({ at: 1, things: [] }),
    named: (game, names) => names.map((one) => { const found = game.objects.find(({ name }) => name === one); if (!found) throw new Error('“' + one + '” is not known in this game. Known: ' + known.join(', ') + '.'); return found.name; }),
  };
  const session = controller.start('Test', 'Test', 'control'), look = (id = 'f') => { session.lastFrame = session.frame = { id, time: Date.now(), foreground: '1', bounds: area, data: 'picture ' + id }; };
  look();
  const play = (input, signal) => controller.runTool(session, 'play', input, signal).then(({ text }) => text), sent = (method) => asked.filter(([name]) => name === method).map(([, fields]) => fields);
  return Object.assign(world, { controller, session, look, play, sent, end });
}

// Most of them wait for the first seconds of a play, so they do that side by side.
describe('a play by a goal', { concurrency: true }, () => {
  it('the same goal again goes on without a break, a picture, or a yes', async (t) => {
    const task = goals({ approvals: 'always' }), questions = [];
    t.after(() => task.controller.stop());
    task.controller.askReview = async (_session, reason) => { questions.push(reason); return true; };
    await task.play({ frameId: 'f', how: 'camera', target: [red], first: { x: 500, y: 400 } });
    const going = task.controller.playing(task.session), clicks = task.sent('action').length;
    // In the words that the AI uses the second time: the defaults are written out, or left out.
    for (const again of [{ how: 'camera', target: [red] }, { how: 'camera', fire: 'tap', fireWith: 'left', target: [{ color: '#FA0505' }], first: { x: 502, y: 400 } }, { frameId: 'older', how: 'camera', target: [red] }]) {
      task.session.frame = null;
      const began = Date.now(), text = await task.play(again);
      assert.deepEqual([text.performed, text.playing, text.hits, text.warning], [true, true, 18, undefined]);
      assert.match(text.goesOn, /goes on as it is/);
      assert.ok(Date.now() - began < 1000, 'Nothing is waited for');
    }
    assert.equal(task.controller.playing(task.session), going);
    assert.deepEqual([task.sent('playFor').length, task.sent('quit').length, task.sent('playStyle').length, task.sent('action').length, questions.length], [1, 0, 0, clicks, 1]);
  });

  it('only what is new is taken over by the running play', async (t) => {
    const task = goals();
    t.after(() => task.controller.stop());
    await task.play({ frameId: 'f', how: 'camera', target: [red], seconds: 60 });
    const going = task.controller.playing(task.session);
    assert.match((await task.play({ seconds: 60 })).goesOn, /as it is/, 'The same time again is no more time');
    assert.match((await task.play({ seconds: 600, rounds: 3, idleSeconds: 30, prefer: 'closest' })).goesOn, /time.*rounds|rounds.*time/);
    const [change] = task.sent('playStyle');
    assert.deepEqual([change.duration, change.idle, change.style, change.targets], [600_000, 30_000, { closest: 1 }, undefined]);
    assert.deepEqual([going.limits.rounds, going.limits.until > Date.now() + 590_000, going.request.idle], [3, true, 30_000]);
    // Another target and a health bar are only other things to look for.
    const box = { x: 10, y: 10, toX: 200, toY: 30 }, text = await task.play({ target: [{ color: '#00ff00' }], health: box });
    assert.match(text.goesOn, /targets/);
    const now = task.sent('playStyle')[1];
    assert.deepEqual([now.targets, now.health, now.picture], [[{ color: '#00ff00', kind: 0 }], box, 'picture f']);
    assert.deepEqual(going.request.targets, now.targets, 'Also in the next round');
    assert.deepEqual([task.sent('playFor').length, task.sent('quit').length, task.controller.playing(task.session) === going], [1, 0, true]);
  });

  it('a target taken from another place of a newer picture is the same when it has the same color', async (t) => {
    const task = goals();
    t.after(() => task.controller.stop());
    task.controller.colorIn = (_data, x) => x < 0.5 ? '#f80606' : '#0000ff';
    await task.play({ frameId: 'f', how: 'camera', target: [{ colorX: 100, colorY: 100 }] });
    task.look('g');
    assert.match((await task.play({ frameId: 'g', how: 'camera', target: [{ colorX: 300, colorY: 700 }] })).goesOn, /as it is/);
    assert.equal(task.sent('playStyle').length, 0);
    assert.match((await task.play({ frameId: 'g', how: 'camera', target: [{ colorX: 800, colorY: 700 }] })).goesOn, /targets/);
    assert.equal(task.sent('playFor').length, 1);
  });

  it('another way to play replaces it, with the view that was found out', async (t) => {
    const task = goals();
    t.after(() => task.controller.stop());
    await task.play({ frameId: 'f', how: 'camera', target: [red] });
    const before = task.controller.playing(task.session);
    task.look();
    await task.play({ frameId: 'f', how: 'camera', target: [red], fire: 'hold' });
    assert.deepEqual([task.sent('playFor').length, task.sent('playFor')[1].fire, before.result.ended], [2, 'hold', 'another goal took over']);
    assert.deepEqual(task.sent('playFor')[1].view, { x: -0.4, y: -0.4, lag: 30 });
    // Beginning a round is never left out, and the view of the camera means nothing with keys.
    task.look();
    task.controller.plan.run = async () => ({ performed: true, completed: ['press'] });
    await task.play({ frameId: 'f', how: 'camera', target: [red], fire: 'hold', begin: [{ press: ['R'] }] });
    assert.equal(task.sent('playFor').length, 3);
    task.look();
    await task.play({ frameId: 'f', how: 'keys', target: [red], me: { color: '#00ff00' }, keys: { left: ['A'] } });
    assert.deepEqual([task.sent('playFor').length, task.sent('playFor')[3].view], [4, undefined]);
  });

  it('the start button is clicked again only when the round does not run', async (t) => {
    const task = goals(), first = { x: 500, y: 400 };
    t.after(() => task.controller.stop());
    await task.play({ frameId: 'f', how: 'camera', target: [red], first });
    Object.assign(task.state, { resting: 'the mouse pointer came back, as in a menu' });
    task.look();
    await task.play({ frameId: 'f', how: 'camera', target: [red], first });
    assert.deepEqual([task.sent('action').length, task.sent('playFor').length], [2, 2]);
  });

  it('what the helper cannot change begins a new play, and a mistake leaves the old one', async (t) => {
    let no = 'The health bar is too small or not in the window of the game.';
    const task = goals({ refuse: (method, { targets, health }) => method === 'playStyle' && (targets || health) ? no : null });
    t.after(() => task.controller.stop());
    await task.play({ frameId: 'f', how: 'camera', target: [red] });
    const going = task.controller.playing(task.session);
    await assert.rejects(task.play({ health: { x: 1, y: 1, toX: 2, toY: 2 } }), /too small.*still plays/);
    assert.deepEqual([going.request.health, going.setup.health, task.controller.playing(task.session) === going], [undefined, undefined, true]);
    no = 'This needs a new play.';
    task.look();
    await task.play({ frameId: 'f', how: 'camera', target: [{ color: '#00ff00' }] });
    assert.equal(task.sent('playFor').length, 2);
  });

  it('a remark reaches the AI at once, and neither this round nor the next one ends for it', async (t) => {
    const task = goals(), remark = new AbortController(), { controller, session } = task;
    t.after(() => controller.stop());
    const began = Date.now(), first = task.play({ frameId: 'f', how: 'camera', target: [red] }, remark.signal);
    setTimeout(() => {
      remark.abort();
      // As the main process does it for a remark.
      session.frame = null;
      session.generation = ++controller.generation;
      controller.rearm(session, true);
    }, 300);
    await assert.rejects(first, /abort/i);
    assert.ok(Date.now() - began < 2000, 'The first seconds of the play are not waited for');
    const going = controller.playing(session);
    assert.ok(going, 'It plays on');
    // Its next round begins under the new number of the task.
    const learner = { who: () => 'goal', begin() {}, saw() {}, known: () => ({}), style: () => ({}), async end() {}, teach() {}, async close() {}, told: () => null };
    const play = new Playing({ native: controller.native, allowed: new Set(), run: new Promise(() => {}) }), stops = new AbortController();
    task.end('the round stopped: a menu');
    await going.done;
    let rounds = 0;
    controller.nextRound = async () => { session.generation = ++controller.generation; controller.rearm(session, true); return ++rounds < 2; };
    const run = controller.playRounds({ session, request: { ...going.request }, play, learner, limits: { until: Infinity }, signal: stops.signal });
    play.count = 0;
    await delay(10);
    task.end('the round stopped: a menu');
    await delay(10);
    assert.ok(task.over, 'The second round plays');
    task.end('the round stopped: a menu');
    assert.equal((await run).rounds, 2);
  });

  it('a hand on the mouse or the bar of WormDive in front holds the beginning up and does not end it after 0 seconds', async (t) => {
    let hand = 2, bar = 2;
    const task = goals({ refuse: (method) => method !== 'playFor' ? null : hand-- > 0 ? 'Paused for user input. Wait for the user, then observe again.' : bar-- > 0 ? 'The focused window changed. Observe again.' : null });
    t.after(() => task.controller.stop());
    const text = await task.play({ frameId: 'f', how: 'camera', target: [red] });
    assert.deepEqual([text.performed, text.playing, task.sent('playFor').length], [true, true, 5]);
    // Stop wins also while it waits.
    const other = goals({ refuse: (method) => method === 'playFor' ? 'Paused for user input.' : null }), request = other.controller.native.request;
    other.controller.native.request = async (method, fields) => method === 'idle' ? 0 : request(method, fields);
    const waits = other.play({ frameId: 'f', how: 'camera', target: [red] });
    waits.catch(() => {});
    await delay(50);
    await other.controller.playing(other.session).stop();
    await assert.rejects(waits, /you stopped it/);
    assert.equal(other.sent('playFor').length, 1);
  });

  it('a play that ended at once says why, to the AI and in the history', async () => {
    const task = goals({ refuse: (method) => method === 'playFor' ? 'The game is not on this display.' : null });
    await assert.rejects(task.play({ frameId: 'f', how: 'camera', target: [red] }), /not on this display/);
    assert.match(task.session.log.at(-1), /ended: The game is not on this display/);
    const blocked = goals(), playing = blocked.play({ frameId: 'f', how: 'cursor', target: [red] });
    await delay(50);
    blocked.end('another window covers the target', { seconds: 0, looksPerSecond: 0 });
    const text = await playing;
    assert.equal(text.performed, false);
    assert.match(text.reason, /another window covers the target/);
    assert.doesNotMatch(text.reason, /round ended/i);
    assert.match(blocked.session.log.at(-1), /another window covers the target/);
  });

  it('a stop is heard although the round is only just beginning', async () => {
    let deaf = 1;
    const task = goals({ refuse: (method) => method === 'quit' && deaf-- > 0 ? 'Nothing is playing any more.' : null });
    await task.play({ frameId: 'f', how: 'camera', target: [red] });
    const result = await Promise.race([task.controller.playing(task.session).stop(), delay(3000, 'never')]);
    assert.equal(result.ended, 'you stopped it');
  });

  it('a name that was never taught is left out and told, unless it is the target', async (t) => {
    const task = goals({ known: ['red target', 'target body'] });
    t.after(() => task.controller.stop());
    const text = await task.play({ frameId: 'f', how: 'camera', target: [{ object: 'red target' }], avoid: [{ object: 'health bar' }] });
    assert.deepEqual([text.performed, text.playing, text.warning], [true, true, undefined], 'A warning would bring a picture');
    assert.match(text.leftOut, /“health bar” is not known.*learn_object.*avoid/);
    assert.ok(text.leftOut.length < 420);
    assert.deepEqual(task.sent('playFor')[0].targets, [{ object: 'red target', kind: 0 }]);
    // Once it was taught, it joins the running play.
    task.controller.objects.allow = async () => ({ window: { area }, game: { objects: ['red target', 'health bar'].map((name) => ({ name })) } });
    const joined = await task.play({ avoid: [{ object: 'health bar' }] });
    assert.match(joined.goesOn, /targets/);
    assert.equal(joined.leftOut, undefined);
    assert.deepEqual(task.sent('playStyle')[0].targets, [{ object: 'red target', kind: 0 }, { object: 'health bar', kind: 1 }]);
    // Another unknown name does not throw away what is known.
    await task.play({ avoid: [{ object: 'ghost' }] });
    assert.equal(task.controller.playing(task.session).setup.avoid.length, 1);
    await assert.rejects(task.play({ target: [{ object: 'ghost' }] }), /“ghost” is not known in this game\. Known: .*still plays/);
    assert.equal(task.sent('playFor').length, 1);
    const other = goals({ known: ['target body'] });
    await assert.rejects(other.play({ frameId: 'f', how: 'camera', target: [{ object: 'ghost' }] }), /“ghost” is not known in this game\. Known: target body/);
    await assert.rejects(other.play({ frameId: 'f', how: 'keys', target: [{ object: 'target body' }], me: { object: 'ghost' }, keys: { left: ['A'] } }), /“ghost”/);
    assert.equal(other.sent('playFor').length, 0);
  });

  it('with the mouse, avoid in the color of the target would leave nothing to aim at', async (t) => {
    const task = goals();
    t.after(() => task.controller.stop());
    const text = await task.play({ frameId: 'f', how: 'camera', target: [red], avoid: [{ color: '#fa0202' }, { color: '#0000ff' }] });
    assert.match(text.leftOut, /same color/);
    assert.deepEqual(task.sent('playFor')[0].targets, [{ ...red, kind: 0 }, { color: '#0000ff', kind: 1 }]);
  });

  it('what stays wrong is told to the AI while it plays on, and only once', { timeout: 40_000 }, async (t) => {
    const task = goals();
    t.after(() => task.controller.stop());
    await task.play({ frameId: 'f', how: 'camera', target: [red] });
    Object.assign(task.state, { seconds: 20, onTargetPercent: 3 });
    const told = await task.controller.played(task.session);
    assert.equal(told.playing, true);
    assert.match(told.warning, /hardly ever reaches/);
    assert.ok(task.controller.playing(task.session) && !task.sent('quit').length, 'No gap while the AI thinks');
    const over = await task.controller.played(task.session);
    assert.match(over.ended, /hardly ever reaches/);
    assert.equal(task.controller.playing(task.session), null);
  });
});

test('with the mouse, what lies inside of something to avoid is no target, and what only carries it is one', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-avoid-')), root = path.resolve(__dirname, '..'), source = readFileSync(path.join(root, 'native', 'Skills.cs'), 'utf8').replaceAll('\r\n', '\n');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const from = source.indexOf('    private static void WithoutAvoided('), part = source.slice(from, source.indexOf('\n    }\n', from) + 7), code = path.join(folder, 'avoid.cs'), program = path.join(folder, 'avoid.exe');
  writeFileSync(code, `using System; using System.Collections.Generic;
internal static class Check {
${part}
    private static Pilot.Seen One(int kind, double x, double y, double w, double h) { return new Pilot.Seen { Kind = kind, X = x, Y = y, W = w, H = h }; }
    private static void Main() {
      var found = new List<Pilot.Seen> { One(0, 100, 50, 60, 8), One(0, 100, 110, 50, 120), One(0, 400, 100, 50, 120), One(1, 100, 50, 64, 12) };
      WithoutAvoided(found, null); Console.Write(found.Count + " " + found[0].Y + " " + found[1].X + ";");
      WithoutAvoided(found, new List<Pilot.Seen> { One(1, 400, 100, 60, 130) }); Console.Write(found.Count);
    }
}`);
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/nowarn:0649', '/out:' + program, ...['Pilot', 'Referee', 'Tactics'].map((name) => path.join(root, 'native', name + '.cs')), code], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  assert.equal(spawnSync(program, { encoding: 'utf8' }).stdout, '3 110 400;2');
});

test('a remark tells the AI that it plays on, a name left out brings no picture, and neither costs another call', async () => {
  const bodies = [], looks = [], session = { mode: 'control', log: [], remarks: new Remarks(), playing: { goal: { how: 'camera' } } };
  const call = (input) => ({ message: { tool_calls: [{ id: 'c' + bodies.length, type: 'function', function: { name: 'play', arguments: JSON.stringify(input) } }] }, finish_reason: 'tool_calls' }), said = (content) => ({ message: { content }, finish_reason: 'stop' });
  const answers = [() => { queueMicrotask(() => session.remarks.add({ text: 'You are aiming at the bar' })); return said('It plays.'); }, () => call({ avoid: [{ object: 'bar' }] }), () => said('I leave the bar out.')];
  const controller = { message() {}, playing: (one) => one.playing, observe: async () => { looks.push(1); return { image: 'NOW' + looks.length, text: {} }; }, runTool: async () => ({ text: { performed: true, playing: true, goesOn: 'The same play goes on.', leftOut: unknownNames(['bar']) } }) };
  const answer = await runProvider({
    config: configFor('compatible', { model: 'm', base: 'http://localhost:1/v1' }, 'k'), controller, session, prompt: 'Play the game', signal: new AbortController().signal, progress: { remaining: 48, effects: [] },
    fetcher: async (_url, { body }) => { bodies.push(body); return Response.json({ choices: [answers[bodies.length - 1]()] }); },
  });
  assert.equal(answer, 'I leave the bar out.');
  assert.equal(bodies.length, 3);
  assert.ok(bodies[1].includes(GOES_ON) && !bodies[0].includes(GOES_ON));
  assert.ok(bodies[2].includes('learn_object') && looks.length === 2, 'One look at the beginning, one with the remark, and none for the play');
});
