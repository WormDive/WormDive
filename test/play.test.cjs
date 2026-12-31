const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { Controller } = require('../src/controller.cjs');
const { desktopTools } = require('../src/protocol.cjs');
const { ShotLearner } = require('../src/shot-learning.cjs');
const { trouble } = require('../src/playing.cjs');

const area = { x: 0, y: 0, width: 1001, height: 1001 }, red = { color: '#ff0000' };
const well = { seconds: 3, looksPerSecond: 60, targetSeenPercent: 90, sinceTargetSeconds: 0, shots: 20, hits: 18, misses: 2, onTargetPercent: 80 };

// A pretend helper whose game goes on until it is ended.
function table(state = well) {
  const asked = [];
  let over;
  const front = { foreground: '1', process: 10, own: false, title: 'Game', app: 'game', here: true, bounds: area };
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    async request(method, fields = {}) {
      asked.push([method, fields]);
      if (method === 'playFor') return new Promise((resolve) => { over = resolve; });
      if (method === 'quit') { over({ ended: fields.why, played: state }); return true; }
      if (method === 'playing') return state;
      if (method === 'state') return front;
      if (method === 'controls') return { ...front, controls: [], text: '' };
      return method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : ['findWindows', 'apps'].includes(method) ? [] : true;
    },
  });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {} });
  const session = controller.start('Test', 'Test', 'control');
  const play = (input) => {
    session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: area, data: 'old picture' };
    return controller.runTool(session, 'play', { frameId: 'f', ...input }).then(({ text }) => text);
  };
  return { controller, session, asked, play, sent: (method) => asked.filter(([name]) => name === method).map(([, fields]) => fields), end: (more) => over({ ended: 'nothing to go for was seen for 12 seconds', played: { ...well, ...more } }) };
}

test('the goal is said once, and the round begins only when everything is ready', async () => {
  const task = table(), text = await task.play({ how: 'camera', target: [red], first: { x: 500, y: 400 }, reply: 'I am on it.' });
  assert.deepEqual([text.performed, text.playing, text.hits, text.warning], [true, true, 18, undefined]);
  assert.deepEqual(task.asked.map(([method]) => method).filter((method) => ['action', 'playFor'].includes(method)), ['action', 'playFor']);
  const [sent] = task.sent('playFor');
  assert.deepEqual([sent.how, sent.fire, sent.button, sent.picture, sent.idle], ['camera', 'tap', 'left', 'old picture', 12_000]);
  assert.deepEqual(sent.targets, [{ ...red, kind: 0 }]);
  const waits = task.controller.played(task.session);
  task.end({ hits: 40 });
  assert.equal((await waits).hits, 40);
  assert.match(task.session.log.at(-1), /40 hits/);
});

test('a figure is moved with the keys of the game', async () => {
  const task = table({ ...well, shots: undefined, hits: undefined, ownFigureSeenPercent: 95 });
  await task.play({ how: 'keys', target: [red], avoid: [{ color: '#0000ff' }], me: { color: '#00ff00' }, keys: { left: ['Left'], right: ['Right'], quick: ['Space'] } });
  const [sent] = task.sent('playFor');
  assert.deepEqual([sent.left, sent.right, sent.act, sent.fire, sent.targets.map(({ kind }) => kind)], [['Left'], ['Right'], ['Space'], 'none', [0, 1, 2]]);
  await task.controller.playing(task.session).stop();
});

test('what is missing is said before anything happens', async () => {
  const task = table();
  await assert.rejects(task.play({ how: 'camera' }), /Give target/);
  await assert.rejects(task.play({ how: 'camera', target: [{ colorX: 5 }] }), /target needs object, color/);
  await assert.rejects(task.play({ how: 'keys', target: [red], keys: { left: ['A'] } }), /me has to say/);
  await assert.rejects(task.play({ how: 'keys', target: [red], me: red, keys: { left: ['Alt'] } }), /cannot use/);
  assert.equal(task.sent('playFor').length, 0);
});

test('what goes wrong is told with what to change, and nothing else is', () => {
  const camera = { how: 'camera', fire: 'tap' };
  assert.equal(trouble(well, camera), null);
  assert.match(trouble({ ...well, targetSeenPercent: 0 }, camera), /Nothing that fits/);
  assert.match(trouble({ ...well, viewStuck: true }, camera), /does not turn/);
  assert.match(trouble({ ...well, hits: 1 }, camera), /change nothing/);
  assert.equal(trouble({ ...well, hits: 0 }, { how: 'camera', fire: 'hold' }), null);
  assert.match(trouble({ ...well, ownFigureSeenPercent: 3 }, { how: 'keys', fire: 'none' }), /own figure/);
});

test('buttons of the mouse are understood in many words', () => {
  const read = (fireWith) => desktopTools.play.schema.parse({ frameId: 'f', how: 'camera', target: [red], fireWith }).fireWith;
  assert.deepEqual(['left', 'Left Click', 'LMB', 'left_mouse_button', 'mouse 1', 'Right mouse', 'rmb', 'middle', 'Space', 'e'].map(read),
    ['LButton', 'LButton', 'LButton', 'LButton', 'LButton', 'RButton', 'RButton', 'MButton', 'Space', 'E']);
  const keys = desktopTools.react.schema.shape.rules.element.shape.keys;
  assert.deepEqual([keys.parse(['left']), keys.parse(['left mouse'])], [['Left'], ['LButton']]);
});

test('the PC hits what moves and stays on what turns around', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-pilot-')), program = path.join(folder, 'world.exe'), root = path.resolve(__dirname, '..');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, path.join(root, 'native', 'Pilot.cs'), path.join(root, 'native', 'Referee.cs'), path.join(root, 'native', 'Tactics.cs'), path.join(__dirname, 'fixtures', 'pilot-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const play = (...dials) => spawnSync(program, dials, { encoding: 'utf8', maxBuffer: 1e8 }).stdout.trim().split('\n').map(JSON.parse), games = play();
  const mean = (kind, value, from = games) => { const list = from.filter((one) => one.kind === kind); return list.reduce((sum, one) => sum + value(one), 0) / list.length; };
  for (const kind of ['grid', 'cursor']) {
    assert.ok(mean(kind, ({ hits }) => hits / 20) > 7, kind + ' hits a second: ' + mean(kind, ({ hits }) => hits / 20));
    assert.ok(mean(kind, ({ hits }) => hits) / mean(kind, ({ shots }) => shots) > 0.85, kind + ' is accurate');
  }
  // The sight has the color of the target there.
  for (const kind of ['track', 'sight']) assert.ok(mean(kind, ({ on }) => on) > 0.8, kind + ': ' + mean(kind, ({ on }) => on));
  // Targets that come up one after the other in the same part of the world: it goes back there instead of turning away.
  assert.ok(mean('flick', ({ hits }) => hits / 20) > 2.2, 'flick: ' + mean('flick', ({ hits }) => hits / 20));
  // A softer hand stays on what it follows better, and a small circle takes fewer targets, but not worse ones.
  const soft = play('smooth=20'), narrow = play('field=0.3');
  assert.ok(mean('track', ({ on }) => on, soft) > mean('track', ({ on }) => on), 'smooth');
  assert.ok(mean('grid', ({ hits }) => hits, narrow) < mean('grid', ({ hits }) => hits) && mean('grid', ({ hits }) => hits, narrow) / mean('grid', ({ shots }) => shots, narrow) > 0.9, 'field');
  // Each dial does what it says, and too much of one is held back.
  const shots = ({ shots: count }) => count, hits = ({ hits: count }) => count, slow = play('pause=300'), mad = play('pause=99999', 'ahead=99999', 'near=0'), late = play('ahead=-60');
  assert.ok(mean('grid', shots, slow) < mean('grid', shots) * 0.6 && mean('grid', shots, slow) > 0, 'pause');
  assert.ok(mean('grid', hits, mad) > 0, 'too much');
  // Shots that take time to arrive miss at first. What the single shots tell puts that right.
  const best = { ahead: 0, near: 1 }, before = play('fly=60', 'vary=40').filter(({ kind }) => kind === 'cursor'), learned = [];
  for (let i = 0; i < before.length; i += 2) learned.push(new ShotLearner({ fire: 'tap' }).tell({ shots: before.slice(i, i + 2).flatMap(({ log }) => log) }, best)?.ahead ?? 0);
  const said = { ahead: learned.sort((a, b) => a - b)[learned.length >> 1] };
  assert.ok(said.ahead > 20 && learned[0] > 0, JSON.stringify(learned));
  assert.ok(mean('cursor', hits, play('fly=60', 'ahead=' + said.ahead)) > mean('cursor', hits, play('fly=60')) * 1.3, 'learned from shots');
  assert.ok(mean('track', ({ on }) => on, late) < mean('track', ({ on }) => on) - 0.02, 'ahead');
});

test('stopping needs nothing, and is no mistake when nothing plays', async () => {
  const task = table(), run = (name, input) => task.controller.runTool(task.session, name, input).then(({ text }) => text);
  for (const [name, input] of [['play', { stop: true, reply: 'Okay.' }], ['react', { frameId: '', rules: [], reply: 'Okay.' }]]) assert.deepEqual([(await run(name, input)).performed, (await run(name, input)).over], [true, true], name);
  await task.play({ how: 'camera', target: [red] });
  assert.equal((await run('play', { stop: true })).ended, 'you stopped it');
  assert.ok(!task.session.playing && task.sent('quit').length === 1);
  await assert.rejects(run('play', { how: 'camera', target: [red] }), /Observe|frame/i);
});

test('a color by name or in a short form is understood', async () => {
  for (const [said, meant] of [['red', '#ff0000'], ['#0f0', '#00ff00'], ['00FF00', '#00ff00'], ['#1a2b3c', '#1a2b3c']]) {
    const task = table();
    await task.play({ how: 'camera', target: [{ color: said }] });
    assert.equal(task.sent('playFor')[0].targets[0].color, meant, said);
    await task.controller.playing(task.session).stop();
  }
  await assert.rejects(table().play({ how: 'camera', target: [{ color: 'the shiny one' }] }));
});
