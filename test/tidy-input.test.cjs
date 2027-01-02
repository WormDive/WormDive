const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { desktopTools } = require('../src/protocol.cjs');
const { Controller } = require('../src/controller.cjs');
const { fitted, colorOf } = require('../src/tidy-input.cjs');

const fit = (name, input, current) => fitted(desktopTools[name], input, name, current), frameId = 'f';
const rule = { when: 'color_appears', x: 0, y: 0, toX: 900, toY: 900, color: '#ff0000', do: 'click' };

test('small slips in any tool are put right', () => {
  const cases = [
    ['observe', { waitSeconds: 60 }, ({ waitSeconds }) => waitSeconds === 15],
    ['observe', { wait_seconds: '5' }, ({ waitSeconds }) => waitSeconds === 5],
    ['react', { frameId, rules: [{ ...rule, share: 0 }] }, ({ rules }) => rules[0].share === 0.0001],
    ['react', { frameId, rules: [{ ...rule, when: 'Color Appears', color: 'red' }] }, ({ rules }) => rules[0].when === 'color_appears' && rules[0].color === '#ff0000'],
    ['react', { frameId, rules: [{ ...rule, do: 'press', keys: 'left arrow' }] }, ({ rules }) => rules[0].keys[0] === 'Left'],
    ['react', { frameId: '', rules: [], comment: 'stop' }, ({ rules }) => !rules.length],
    ['press_keys', { frameId, keys: ['Ctrl+Shift+S'] }, ({ keys }) => keys.join() === 'ControlKey,ShiftKey,S'],
    ['press_keys', { frameId, keys: 'page_down' }, ({ keys }) => keys.join() === 'PageDown'],
    ['press_keys', { frameId, keys: ['KeyA', 'Digit1', 'the Enter key', 'left ctrl'] }, ({ keys }) => keys.join() === 'A,D1,Return,ControlKey'],
    ['play', { frameId, how: 'keys', me: { color: 'blue' }, target: [{ color: 'rgb(1,2,3)' }], keys: { left: ['A'], quick: ['C', 'X', 'V'] } }, ({ keys, target }) => keys.quick.length === 2 && target[0].color === '#010203'],
    ['highlight', { items: [{ text: 'Save', color: 'like the sky' }] }, ({ items }) => !items[0].color],
    ['highlight', { items: [{ text: 'Save', color: 'light green' }] }, ({ items }) => items[0].color === '#a8e61d'],
    ['use_web', { steps: [{ do: 'click', ref: '[ab12]' }] }, ({ steps }) => steps[0].ref === 'ab12'],
    ['use_web', { steps: { do: 'open', url: 'example.com/a' } }, ({ steps }) => steps[0].url === 'https://example.com/a'],
    ['click', { frameId, x: '500', y: 400.4 }, ({ x, y }) => x === 500 && y === 400],
    ['click', { frameId, x: 5, y: 5, button: 'Left', reason: 'to open it' }, ({ button }) => button === 'left'],
    ['run_command', { command: 'dir', seconds: 9999 }, ({ seconds }) => seconds === 600],
  ];
  for (const [name, input, right] of cases) assert.ok(right(fit(name, input).input), name + ' ' + JSON.stringify(input));
  assert.match(fit('observe', { waitSeconds: 60 }).changed[0], /60.*15/, 'The AI is told');
  assert.deepEqual(fit('react', { frameId, rules: [rule], surprise: 1 }).changed, ['left out surprise, which this tool does not know']);
});

test('what would act elsewhere or do more is refused in plain words', () => {
  const cases = [
    ['click', { frameId, x: 1200, y: 5 }, /x is too large\. At most 1000/], ['click', { frameId, x: 5, y: 5, window: 'Mail' }, /window is not known here/],
    ['click', { x: 5, y: 5 }, /frameId is missing/], ['click', { frameId, x: 5, y: 5, count: 0 }, /count is too small/],
    ['use_connection', { act: 'send_mail', to: 'a@b.c', text: 'Hi', only_if: 'unread' }, /only_if|onlyIf/], ['type_text', { frameId, text: 'a'.repeat(4001) }, /text is too long/],
    ['use_web', { steps: [{ do: 'click', ref: 'the blue button' }] }, /read_web/], ['use_web', { steps: [{ do: 'close', tabs: [] }] }, /tabs/],
    ['play', { frameId, how: 'camera', target: [{ color: 'like the sky' }] }, /#rrggbb/], ['press_keys', { frameId, keys: ['Banana'] }, /Banana.*usual name/],
    ['react', { frameId, rules: [{ ...rule, share: -1 }] }, /too small/],
  ];
  for (const [name, input, said] of cases) assert.throws(() => fit(name, input), (error) => said.test(error.message) && !/[[{]/.test(error.message) && error.message.length < 400, name + ' ' + JSON.stringify(input).slice(0, 90));
});

// A pretend helper. same: whether the place still looks as in the picture.
function desktop({ same = true, foreground = '1' } = {}) {
  const asked = [], bounds = { x: 0, y: 0, width: 1001, height: 1001 }, native = Object.assign(new EventEmitter(), {
    arm() {},
    async request(method, fields = {}) {
      asked.push([method, fields]);
      if (method === 'samePlace') return same;
      if (method === 'state') return { foreground, process: 1, own: false, here: true, bounds, title: 'App', app: 'app' };
      return method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : ['findWindows', 'apps'].includes(method) ? [] : true;
    },
  });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'never' }), { display: 'D', pump: async () => {} }), session = controller.start('Test', 'Test', 'control');
  const look = { id: 'f', time: Date.now(), foreground: '1', bounds, data: 'picture' };
  return { controller, session, look, run: (name, input) => controller.runTool(session, name, input), did: () => asked.filter(([method]) => method === 'action').length };
}

test('the look that is meant is taken, and an older one only where nothing changed', async () => {
  const now = desktop();
  now.session.frame = now.session.lastFrame = now.look;
  await now.run('press_keys', { keys: ['Enter'] });
  assert.equal(now.did(), 1);
  for (const [change, input, works] of [[{}, {}, true], [{ same: false }, {}, false], [{ foreground: '2' }, {}, false], [{}, { frameId: 'other' }, false]]) {
    const task = desktop(change);
    Object.assign(task.session, { frame: null, lastFrame: task.look });
    const go = task.run('click', { frameId: 'f', x: 5, y: 5, ...input });
    if (works) { await go; assert.equal(task.did(), 1); } else { await assert.rejects(go, /stale/); assert.equal(task.did(), 0); }
  }
});

test('play can use the unnamed latest look, but cannot move a positional target to another window or stale picture', async () => {
  const task = desktop(), target = [{ colorX: 500, colorY: 300 }];
  Object.assign(task.session, { frame: task.look, lastFrame: task.look });
  assert.equal(await task.controller.frameToPlay(task.session, { target }), task.look);
  task.session.frame = null;
  assert.equal(await task.controller.frameToPlay(task.session, { target }), task.look);
  await assert.rejects(task.controller.frameToPlay(task.session, { frameId: 'other', target }), /stale/);
  for (const change of [{ foreground: '2' }, { same: false }]) {
    const changed = desktop(change);
    changed.session.lastFrame = changed.look;
    await assert.rejects(changed.controller.frameToPlay(changed.session, { target, first: { x: 20, y: 20 } }), /stale/);
  }
  task.look.time -= 181_000;
  await assert.rejects(task.controller.frameToPlay(task.session, { target: [{ atX: 500, atY: 300 }] }), /stale/);
  assert.equal((await task.controller.frameToPlay(task.session, { target: [{ color: '#ff0000' }] })).foreground, '1');
});

test('a text that is only said or only explains is shortened, and a name that says which thing is meant is not', () => {
  const long = 'word '.repeat(300);
  for (const [tool, input] of [['say', { text: long }], ['play', { frameId: 'f', how: 'keys', target: [{ color: '#ff0000' }], game: long, about: long }], ['click', { frameId: 'f', x: 5, y: 5, name: long }]])
    assert.doesNotThrow(() => fitted(desktopTools[tool], input, tool), tool);
  assert.throws(() => fitted(desktopTools.learn_object, { frameId: 'f', name: long, boxes: [[1, 1, 9, 9]] }, 'learn_object'), /too long/);
});

test('a color in words is understood, also with light or dark and when two are named, and other words are not', () => {
  const channels = (words) => { const color = colorOf(words); assert.match(color ?? '', /^#[\da-f]{6}$/, words); return [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)); }, sum = (words) => channels(words).reduce((all, one) => all + one, 0);
  for (const words of ['gold yellow', 'golden yellow and orange', 'Golden-yellow', 'a bright yellow/orange', 'yellowish orange', 'the color gold']) { const [r, g, b] = channels(words); assert.ok(r > 230 && g > 120 && g < 240 && b < 60, words + ' ' + [r, g, b]); }
  for (const color of ['red', 'blue', 'green', 'purple', 'brown']) assert.ok(sum('dark ' + color) < sum(color) && sum(color) < sum('light ' + color), color);
  // Two that are far apart have no middle that anybody could see.
  assert.equal(colorOf('red and blue'), colorOf('red'));
  assert.equal(colorOf('reddish brown'), colorOf('brown'));
  const [r, g, b] = channels('blue green');
  assert.ok(r < 60 && g > 100 && b > 100, [r, g, b].join());
  for (const words of ['like the sky', 'light', 'dark', 'the enemy', 'red dragon', 'yellow and the other one', 'and', '']) assert.equal(colorOf(words), null, words);
  const { input } = fit('play', { frameId, how: 'keys', me: 'light blue', target: [{ color: 'golden yellow and orange' }] });
  assert.match(input.target[0].color + input.me.color, /^#[\da-f]{6}#[\da-f]{6}$/);
});
