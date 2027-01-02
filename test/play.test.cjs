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
const { GameSetups } = require('../src/game-setups.cjs');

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
  await assert.rejects(task.play({ how: 'keys', target: [red], me: red, keys: { left: ['Alt'] } }), /cannot use/);
  assert.equal(task.sent('playFor').length, 0);
});

test('a round that ends without any screen checks is not reported as performed', async () => {
  const task = table(), request = task.controller.native.request;
  task.controller.native.request = async (method, fields) => method === 'playFor' ? { ended: 'another window came forward', played: { seconds: 0, looksPerSecond: 0, targetSeenPercent: 0 } } : request(method, fields);
  const text = await task.play({ how: 'camera', target: [red] });
  assert.equal(text.performed, false);
  assert.match(text.reason, /before any play could be seen/);
  assert.equal(text.ended, 'another window came forward');
  assert.match(task.session.log.at(-1), /ended: another window came forward/);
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
  // A hand that is soft close to the target stays on it as well and swings less, also when the mouse turns further than was measured, and it
  // costs no hits.
  const hard = play('smooth=0'), on = ({ on: part }) => part;
  for (const kind of ['track', 'sight', 'flickertrack', 'zoomtrack']) assert.ok(mean(kind, on) > Math.max(0.93, mean(kind, on, hard) - 0.015) && mean(kind, ({ swings }) => swings) < mean(kind, ({ swings }) => swings, hard), kind + ' is soft');
  for (const kind of ['grid', 'cursor', 'zoom', 'flicker']) assert.ok(mean(kind, ({ hits }) => hits) > mean(kind, ({ hits }) => hits, hard) * 0.97, kind + ' stays quick');
  // It does not turn to everything far away that comes and goes, and where every target is real, that costs nothing.
  const wide = play('field=1');
  assert.ok(mean('flickerflick', ({ turned }) => turned) < mean('flickerflick', ({ turned }) => turned, wide) * 0.95, 'flicker');
  for (const kind of ['grid', 'cursor']) assert.ok(mean(kind, ({ hits }) => hits) > mean(kind, ({ hits }) => hits, wide) * 0.97, kind + ' with a field');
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

test('colors in other forms, and one target without a list, are understood', async () => {
  for (const [said, meant] of [['rgb(255, 0, 16)', '#ff0010'], ['0xFF0010', '#ff0010'], ['red (#e03030)', '#e03030'], ['bright red', '#ff0000']]) {
    const task = table();
    await task.play({ how: 'camera', target: { color: said } });
    assert.equal(task.sent('playFor')[0].targets[0].color, meant, said);
    await task.controller.playing(task.session).stop();
  }
  await assert.rejects(table().play({ how: 'camera', target: [{ color: 'like the sky' }] }));
});

test('an older look is good enough to play in the same window, and never in another one', async () => {
  const begin = (change = {}) => { const task = table(), old = { id: 'old', time: Date.now() - 9000, foreground: '1', bounds: area, data: 'its picture', ...change }; task.session.lastFrame = old; task.session.frame = null; return Object.assign(task, { go: (input) => task.controller.runTool(task.session, 'play', { frameId: 'old', how: 'camera', target: [red], ...input }) }); };
  const task = begin();
  await task.go({ target: [{ colorX: 500, colorY: 400 }], first: { x: 500, y: 400 } });
  assert.equal(task.sent('playFor')[0].picture, 'its picture', 'The color comes from what the AI saw');
  assert.equal(task.sent('samePlace').length, 1);
  await task.controller.playing(task.session).stop();
  // Without a position it needs no picture.
  const plain = begin();
  await plain.go({ frameId: undefined });
  await plain.controller.playing(plain.session).stop();
  for (const [change, input] of [[{ foreground: '2' }, {}], [{ time: Date.now() - 200_000 }, { target: [{ colorX: 5, colorY: 5 }] }], [{}, { frameId: 'x', first: { x: 5, y: 5 } }]]) await assert.rejects(begin(change).go(input), /stale/);
  // The button is not there any more.
  const gone = begin(), { request } = gone.controller.native;
  gone.controller.native.request = async (method, fields) => method === 'samePlace' ? false : request(method, fields);
  await assert.rejects(gone.go({ first: { x: 5, y: 5 } }), /stale/);
});

test('one call ends the round, restarts it by several steps, and plays when they are done', async () => {
  const task = table(), order = [];
  await task.play({ how: 'camera', target: [red] });
  task.controller.plan.run = async (_session, steps) => { order.push(...steps, task.asked.filter(([name]) => ['quit', 'playFor'].includes(name)).map(([name]) => name).join()); return { performed: true, completed: [] }; };
  await task.play({ how: 'camera', target: [red], begin: [{ press: ['esc'] }, { click: 'Restart' }] });
  assert.deepEqual(order, [{ do: 'press', keys: ['Escape'] }, { do: 'click', target: 'Restart' }, 'playFor,quit']);
  assert.equal(task.sent('playFor').length, 2);
  await task.controller.playing(task.session).stop();
  task.controller.plan.run = async () => ({ performed: true, completed: ['pressed Escape'], stopped: 'Step 2 of 2 (click): No control named “Restart”.' });
  await assert.rejects(task.play({ how: 'camera', target: [red], begin: [{ press: ['esc'] }, { click: 'Restart' }] }), /was not begun, and nothing plays. Done: pressed Escape/);
  await assert.rejects(task.play({ how: 'camera', target: [red], begin: [{}] }), /either press or click/);
  assert.equal(task.sent('playFor').length, 2);
});

test('a notification in front of the start button costs no call of the AI', async () => {
  const task = table(), { request } = task.controller.native;
  let tries = 0;
  task.controller.native.request = async (method, fields) => { if (method === 'action' && !tries++) throw new Error('The focused window changed. Observe again. Nothing was sent.'); return request(method, fields); };
  await task.play({ how: 'camera', target: [red], first: { x: 500, y: 400 } });
  assert.equal(tries, 2);
  await task.controller.playing(task.session).stop();
});

test('a game is in mind while it is in front, named, or was just played', async () => {
  const task = table(), { controller } = task, known = { items: [{ name: 'StarMiner_x64' }], named: GameSetups.prototype.named, of: ({ app }) => app === 'game' ? [1] : [] };
  assert.equal(await controller.gameInMind('do it'), false);
  controller.setups = known;
  assert.equal(await controller.gameInMind('do it'), true);
  assert.equal(await controller.gameInMind('open the settings', { opens: true }), false);
  assert.equal(await controller.gameInMind('put that into a file'), false);
  assert.equal(await controller.gameInMind('open Star Miner and wait', { opens: true }), true);
  known.of = () => [];
  assert.equal(await controller.gameInMind('do it'), false);
  Object.assign(controller, { playedAt: Date.now() - 60_000, playedIn: controller.gameKey(await controller.behindOwn()) });
  assert.equal(await controller.gameInMind('do it'), true);
  controller.playedIn = 'another window';
  assert.equal(await controller.gameInMind('do it'), false, 'What was played elsewhere says nothing about this window');
  controller.playedAt = Date.now() - 3_600_000;
  assert.equal(await controller.gameInMind('do it'), false);
});

test('a figure that runs forward by itself needs only its keys', async () => {
  const task = table({ seconds: 9, looksPerSecond: 60, targetSeenPercent: 100, sinceTargetSeconds: 0, dodged: 4 });
  const text = await task.play({ how: 'keys', runs: true, target: [red], keys: { left: ['A'], right: ['D'], up: ['W'], down: ['S'] } });
  const [sent] = task.sent('playFor');
  assert.deepEqual([text.warning, sent.runs, sent.targets], [undefined, true, [{ atX: 500, atY: 720, kind: 2 }]]);
  await task.controller.playing(task.session).stop();
  assert.match(trouble({ seconds: 9, dodged: 0 }, { how: 'keys', runs: true }), /runs forward/);
});

test('a place on the screen stands for who is there, and too many keys are no mistake', async () => {
  const task = table(), place = { atX: 700, atY: 500 }, keys = { left: ['A'], right: ['D'], quick: ['C', 'X', 'V'] };
  assert.match((await task.play({ how: 'keys', target: [place], me: place, keys })).leftOut, /who or what stands there now/);
  assert.deepEqual([task.sent('playFor')[0].moving, task.sent('playFor')[0].targets], [true, [{ ...place, pick: true, kind: 0 }, { ...place, kind: 2 }]]);
  await task.controller.playing(task.session).stop();
  task.asked.length = 0;
  await task.play({ how: 'keys', target: [red], me: { color: '#00ff00' }, fire: 'tap', fireWith: 'J', keys });
  const [sent] = task.sent('playFor');
  // Two keys at once are no jump. They are used beside the attack, and do not take its place.
  assert.deepEqual([sent.act, sent.fire, sent.fireKeys, sent.abilities.buttons], [undefined, 'tap', ['J'], [['C'], ['X']]]);
  await task.controller.playing(task.session).stop();
});

test('a round that waits for a click is begun before the view turns', async () => {
  const { beginsWith } = require('../src/round-words.cjs'), box = { x: 0.4, y: 0.4, width: 0.2, height: 0.1 };
  for (const text of ['CLICK TO BEGIN', 'Tap anywhere to start', 'Click anywhere to play']) assert.deepEqual(beginsWith([{ text: 'Score', box }, { text, box }]), { click: { x: 500, y: 450 } }, text);
  assert.deepEqual(beginsWith([{ text: 'Press SPACE to begin', box }]), { keys: ['Space'] });
  for (const text of ['Press E to open', 'Play', 'Click the targets', 'Press F to pick up']) assert.equal(beginsWith([{ text, box }]), null, text);
});

test('the nearest comes first when the user wants that', async () => {
  const task = table();
  await task.play({ how: 'camera', target: [red], prefer: 'closest' });
  assert.equal(task.sent('playFor')[0].style.closest, 1);
  await task.controller.playing(task.session).stop();
});
