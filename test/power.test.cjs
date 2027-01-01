const assert = require('node:assert/strict');
const test = require('node:test');
const { parseCommand } = require('../src/local-commands.cjs');
const { pastOf, quiet } = require('../src/pc-words.cjs');
const { powerWords } = require('../src/power.cjs');
const { Pc } = require('../src/pc.cjs');

const said = (text) => { const steps = parseCommand(text); return steps && steps.map(({ do: what, target, text: name, change, amount, length }) => what === 'pc' ? [target, change, name, amount, length && length / 60_000 + 'm'].filter((part) => part !== undefined).join(' ') : what).join(', '); };

// Power settings that only exist here. Nothing in this file reaches those of the PC.
function power({ plans = [['Balanced', 'balanced'], ['High performance', 'high'], ['Power saver', 'saver']], mode = null, hasBattery = false, onBattery = false, stuck = false } = {}) {
  const sent = [], held = [], clock = { now: new Date(2026, 11, 29, 14, 0).getTime() };
  const state = { plans: plans.map(([name, kind], i) => ({ id: 'p' + i, name, kind, current: i === 0 })), mode, hasBattery, onBattery, plugged: { screen: 600, sleep: 1800 }, battery: { screen: 300, sleep: 900 } };
  const pc = new Pc({ now: () => clock.now, native: { request: async (method, { act, ...change }) => {
    assert.equal(method + act, 'machinepower');
    if (Object.keys(change).length) sent.push(change);
    if (!stuck) {
      if (change.plan) for (const plan of state.plans) plan.current = plan.id === change.plan;
      if (change.mode) state.mode = change.mode;
      for (const what of ['screen', 'sleep']) if (change[what] !== undefined) state[change.battery ? 'battery' : 'plugged'][what] = change[what];
    }
    return JSON.parse(JSON.stringify(state));
  } }, blocker: { start: (kind) => held.push(kind), stop: (id) => { held[id - 1] = null; } } });
  return { pc, sent, clock, held: () => held.filter(Boolean), say: async (text) => pc.do((parseCommand(text) ?? assert.fail('not understood: ' + text))[0]), ai: (text) => pc.do({ do: 'pc', target: 'power', text }) };
}

test('Power plans, times, and staying awake are understood however they are said', () => {
  const cases = {
    'power plan': ['which power plan is on?', 'what’s my power plan?', 'what power mode am I in', 'list power plans', 'is my laptop on high performance'], 'power plan times': ['when does my screen turn off?', 'when does the PC go to sleep?', 'how long until my screen turns off'],
    'power plan balanced': ['switch to the balanced power plan', 'change the power plan to balanced', 'use the balanced power mode'], 'power plan high performance': ['turn on high performance mode', 'set the power plan to high performance', 'set my PC to high performance'], 'power plan power saver': ['turn on power saver', 'switch to power saver mode'],
    'power screen 600': ['turn the screen off after 10 minutes', 'turn off my display after ten minutes of inactivity', 'set the screen timeout to 10 minutes', 'make the screen go dark after 10 minutes'], 'power sleep 1800': ['make the PC sleep after half an hour', 'put the PC to sleep after 30 minutes of inactivity', 'set the sleep timer to 30 minutes', 'let my computer go to sleep after 30 minutes'],
    'power sleep 0': ['never let the PC sleep', 'never put my computer to sleep', 'set the sleep time to never'], 'power screen 0': ['never turn off the screen', 'the screen should never turn off'], 'power sleep battery 1200': ['let the laptop sleep after 20 minutes on battery'], 'power screen plugged 0': ['never turn the screen off while plugged in'],
    'awake on 120m': ['keep the PC awake for 2 hours', 'don’t let my computer sleep for two hours', 'stop the laptop from going to sleep for 2 hours', 'stay awake for 2 hours', 'keep my computer on for the next 2 hours'],
    'awake on': ['keep my computer awake', 'don’t let the PC sleep', 'don’t let it go to sleep', 'prevent the PC from sleeping', 'keep the PC awake until I say so'], 'awake on screen 30m': ['keep the screen on for 30 minutes', 'don’t let the screen turn off for half an hour', 'don’t turn the screen off for 30 minutes'],
    'awake off': ['let the PC sleep again', 'you can let the PC sleep now', 'stop keeping the PC awake', 'the PC can go to sleep again'], 'awake ask': ['how long will the PC stay awake?', 'are you keeping the PC awake?'],
  };
  for (const [wanted, texts] of Object.entries(cases)) for (const text of texts) assert.equal(said(text), wanted, text);
  const now = new Date(2026, 11, 29, 14, 0).getTime();
  for (const [text, hour, day] of [['keep the PC awake until 5 pm', 17, 29], ['keep my laptop awake until tomorrow at 9', 9, 30], ['keep the computer awake overnight', 8, 30]]) { const when = new Date(powerWords(text, now).when); assert.deepEqual([when.getHours(), when.getDate()], [hour, day], text); }
});

test('Look-alikes, conditions, and a single sleep later stay with what they mean', () => {
  for (const text of ['put the PC to sleep in 30 minutes', 'put the PC to sleep after the movie', 'put the PC to sleep after 30 minutes', 'keep the PC awake until the download is done', 'keep the PC awake while it renders', 'keep me awake', 'let me sleep', 'let him sleep again', 'keep it on', 'keep it up', 'keep it running', 'keep the lights on', 'keep the tab open', 'don’t let it turn off',
    'don’t turn it off', 'don’t turn off the PC', 'why is my computer going to sleep?', 'why does my screen turn off?', 'what is a power plan?', 'which plan should I buy?', 'switch my plan to premium', 'turn off the screen', 'turn on battery saver', 'turn on performance mode in the game', 'set the timer to 10 minutes', 'stop the car from sleeping', 'what is the best power plan for games?'])
    assert.doesNotMatch(said(text) ?? '', /power|awake/, text);
  assert.equal(said('put my computer to sleep'), 'sleep');
  assert.equal(said('open power settings'), 'settings powersleep');
  assert.ok(quiet(parseCommand('which power plan is on?')) && !quiet(parseCommand('switch to the balanced power plan')));
});

test('A plan is switched, checked, and the one before is named', async () => {
  const room = power();
  assert.equal(await room.say('which power plan is on?'), 'The power plan is Balanced. There are also High performance, Power saver. The screen goes off after 10 minutes, and the PC goes to sleep after 30 minutes.');
  assert.deepEqual(room.sent, [], 'A question changes nothing');
  assert.equal(await room.say('turn on high performance mode'), 'The power plan is now High performance. Before, it was Balanced.');
  assert.deepEqual(room.sent, [{ plan: 'p1' }]);
  assert.equal(await room.say('switch to the high performance power plan'), 'The power plan is High performance already.');
  await assert.rejects(room.say('change the power plan to turbo'), /no such power plan.*Balanced; High performance; Power saver/);
  await assert.rejects(power({ stuck: true }).say('turn on power saver'), /kept the old/);
  // Names in another language are told apart by what the plan is like.
  const other = power({ plans: [['Ausbalanciert', 'balanced'], ['Höchstleistung', 'high']] });
  assert.match(await other.say('turn on high performance mode'), /now Höchstleistung/);
});

test('With one plan only, the slider of Windows is used', async () => {
  const room = power({ plans: [['Balanced', 'balanced']], mode: 'high' });
  assert.match(await room.say('which power plan is on?'), /^The power plan is Balanced, set to best performance\./);
  assert.equal(await room.say('turn on power saver'), 'The power mode is now best power efficiency. Before, it was best performance.');
  assert.match(await room.say('switch to the balanced power plan'), /now Balanced/);
  assert.deepEqual(room.sent, [{ mode: 'saver' }, { mode: 'balanced' }]);
  await assert.rejects(power({ plans: [['Balanced', 'balanced']] }).say('turn on power saver'), /no such power plan/);
});

test('Times change for the kind of power in use, and the old one is told', async () => {
  const desk = power();
  assert.equal(await desk.say('turn the screen off after 5 minutes'), 'The screen goes off after 5 minutes. Before, it was 10 minutes.');
  assert.match(await desk.say('let the PC sleep after 20 minutes on battery'), /no battery, so nothing was changed/);
  assert.deepEqual(desk.sent, [{ screen: 300, battery: false }]);
  const laptop = power({ hasBattery: true, onBattery: true });
  assert.equal(await laptop.say('never let the laptop sleep'), 'The PC does not go to sleep by itself on battery. Before, it was 15 minutes.');
  assert.equal(await laptop.say('never let the laptop sleep while plugged in'), 'The PC does not go to sleep by itself while it is plugged in. Before, it was 30 minutes.');
  assert.deepEqual(laptop.sent, [{ sleep: 0, battery: true }, { sleep: 0, battery: false }]);
  assert.match(await laptop.say('when does my screen turn off?'), /^Plugged in, the screen .* On battery, the screen/);
});

test('The PC is kept awake for a time and then sleeps as before', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = power();
  assert.equal(await room.say('keep the PC awake for 2 hours'), 'The PC stays awake for 2 hours. The screen can still go off.');
  assert.deepEqual(room.held(), ['prevent-app-suspension']);
  assert.match(await room.say('when does the PC go to sleep?'), /I’m keeping the PC awake for another 2 hours\.$/);
  assert.equal(await room.say('keep the screen on'), 'The screen stays on until you say otherwise or close WormDive.');
  assert.deepEqual(room.held(), ['prevent-display-sleep'], 'The newer wish takes the place of the older one');
  assert.equal(await room.say('let the PC sleep again'), 'The PC can go to sleep again.');
  assert.match(await room.say('let the PC sleep again'), /was not keeping/);
  assert.deepEqual(room.held(), []);
  await room.say('keep the PC awake for 2 minutes');
  room.clock.now += 60_000; t.mock.timers.tick(60_000);
  assert.equal(room.held().length, 1);
  room.clock.now += 60_000; t.mock.timers.tick(60_000);
  assert.deepEqual([room.held(), await room.say('are you keeping the PC awake?')], [[], 'The PC goes to sleep as usual.']);
  assert.deepEqual(room.sent, [], 'No setting of Windows was touched');
});

test('An AI says it in a sentence, and a time in other words is kept', async () => {
  const room = power();
  assert.match(await room.ai('switch to the power saver plan'), /now Power saver/);
  assert.match(await room.ai('keep the PC awake for 2 hours'), /awake for 2 hours/);
  await room.ai('let the PC sleep again');
  assert.match(await room.ai(undefined), /^The power plan is Power saver/);
  await assert.rejects(room.ai('make it faster'), /Say it like/);
  assert.deepEqual(pastOf(parseCommand('keep my pc awake'), 'my laptop must not doze off for two hours'), [{ do: 'pc', target: 'awake', change: 'on', length: 7_200_000 }]);
});
