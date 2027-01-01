const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { EventEmitter } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { stepsFrom } = require('../src/action-steps.cjs');
const { trouble } = require('../src/playing.cjs');
const { keepable } = require('../src/game-setups.cjs');
const { desktopTools, gameKey } = require('../src/protocol.cjs');

const keyFor = (name) => gameKey.safeParse(name).data ?? null, keys = { left: ['A'], right: ['D'], up: ['W'], down: ['S'] };

test('the same code learns what helps in games of different kinds, and goes on with what it saved', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-actions-')), program = path.join(folder, 'world.exe'), root = path.resolve(__dirname, '..');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, ...['native/Pilot.cs', 'native/Referee.cs', 'native/Tactics.cs', 'native/Actions.cs', 'test/fixtures/actions-world.cs'].map((file) => path.join(root, file))], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const run = (...args) => spawnSync(program, args, { encoding: 'utf8' }).stdout.trim().split('\n').map(JSON.parse);
  // No key is lost, also when the hand is late.
  const [hands] = run('hands');
  assert.equal(hands.whole, hands.all);
  // early and late: points a minute in the first and in the second half
  const all = run('1', '0', 'all', 'chance,now,again'), sum = (kind, way, half) => all.filter((one) => one.kind === kind && one.way === way).reduce((total, one) => total + one[half], 0);
  for (const kind of ['above', 'timing', 'saving']) {
    assert.ok(sum(kind, 'now', 'late') > sum(kind, 'chance', 'late'), kind + ': better than by chance');
    assert.ok(sum(kind, 'now', 'late') > sum(kind, 'now', 'early'), kind + ': better than at the beginning');
    assert.ok(sum(kind, 'again', 'early') > sum(kind, 'now', 'early'), kind + ': what was saved helps from the start');
  }
});

test('actions are written in short words', () => {
  const steps = (said) => stepsFrom([said], keys, keyFor).list[0].steps;
  assert.deepEqual(steps('L:250'), [[16, 250]]);
  assert.deepEqual(steps('J+K'), [[48, 50]]);
  for (const said of ['down toward+J', 'S, forward+J']) assert.deepEqual(steps(said), [[8, 50], [1 << 20 | 16, 50]], said);
  assert.deepEqual(stepsFrom(['J', 'K', 'j'], keys, keyFor), { buttons: [['J'], ['K']], list: [{ name: 'J', steps: [[16, 50]] }, { name: 'K', steps: [[32, 50]] }] });
  assert.throws(() => steps('fireball'), /is no key/);
});

test('only the keys have to be said, and the screen has to say how it goes', async () => {
  const area = { x: 0, y: 0, width: 1001, height: 1001 }, state = { seconds: 9, targetSeenPercent: 98, sinceTargetSeconds: 0, ownFigureSeenPercent: 100 }, sent = [];
  let over;
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    async request(method, fields = {}) {
      if (method === 'playFor') { sent.push(fields); return new Promise((resolve) => { over = resolve; }); }
      if (method === 'quit') { over({ ended: fields.why, played: state }); return true; }
      if (method === 'playing') return state;
      if (method === 'state') return { foreground: '1', process: 10, own: false, title: 'Game', app: 'game', here: true, bounds: area };
      return method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : ['findWindows', 'apps'].includes(method) ? [] : true;
    },
  });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {} });
  const session = controller.start('Test', 'Test', 'control'), bar = { x: 10, y: 10, toX: 300, toY: 30 };
  const play = (input) => {
    session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: area, data: 'old picture' };
    return controller.runTool(session, 'play', { frameId: 'f', how: 'keys', ...input }).then(({ text }) => text);
  };
  await assert.rejects(play({ actions: ['Alt'] }), /cannot use/);
  const text = await play({ keys, actions: ['J', 'K'], health: bar, gauges: [{ ...bar, better: 'neither' }] });
  assert.deepEqual([text.playing, text.warning, sent.length], [true, undefined, 1]);
  const [{ actions, fire, targets }] = sent;
  assert.deepEqual([actions.buttons, actions.gauges.map(({ better }) => better), fire, targets], [[['J'], ['K']], [1, 0], 'none', [{ atX: 500, atY: 500, kind: 2 }]]);
  await controller.playing(session).stop();
  const goal = { how: 'keys', fire: 'none', keys, me: { atX: 500, atY: 500 }, actions: ['J'] }, long = { seconds: 150, targetSeenPercent: 90, ownFigureSeenPercent: 100 };
  assert.match(trouble({ ...long, rewards: 0 }, goal), /how well it goes/);
  assert.equal(trouble({ ...long, rewards: 3 }, goal), null);
  assert.equal(trouble({ ...long, rewards: 0 }, { ...goal, round: 2 }), null);
  assert.deepEqual(keepable(goal).actions, ['J']);
  assert.ok(desktopTools.play.schema.safeParse({ frameId: 'f', how: 'keys', actions: ['J'] }).success);
});
