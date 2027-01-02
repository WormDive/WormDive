const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { existsSync, mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { Controller } = require('../src/controller.cjs');
const { GameSetups } = require('../src/game-setups.cjs');
const { Improver } = require('../src/improve.cjs');
const { PlayLearning, DIALS, dialsFor, mechanicsOf } = require('../src/play-learning.cjs');
const { ShotLearner, nearFrom } = require('../src/shot-learning.cjs');
const { Restarts } = require('../src/restarts.cjs');
const { adviceIn, questionFor } = require('../src/game-coach.cjs');
const { pointsAmong } = require('../src/game-words.cjs');
const { restartIn, whatItSays } = require('../src/round-words.cjs');
const { WordSense } = require('../src/word-sense.cjs');
const { useSense } = require('../src/nearest.cjs');

const meaning = path.join(__dirname, '..', 'build', 'meaning'), sense = existsSync(path.join(meaning, 'words.bin'));
if (sense) useSense(new WordSense(meaning));
const folderFor = (t) => { const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-learning-')); t.after(() => rmSync(folder, { recursive: true, force: true })); return folder; };
const chance = (seed) => () => (seed = seed * 16807 % 2147483647) / 2147483647;

test('small changes that do better are kept, luck is not, and an earlier version can come back', () => {
  const random = chance(7), noise = (size) => 1 + size * (random() + random() + random() - 1.5), dials = { ahead: DIALS.ahead, near: DIALS.near, pause: DIALS.pause };
  const worth = (way) => 100 * Math.exp(-(((way.ahead - 50) / 60) ** 2 + ((way.near - 0.7) / 0.5) ** 2 + ((way.pause - 80) / 150) ** 2));
  const improver = new Improver(dials), first = worth(improver.best);
  for (let i = 0; i < 300; i++) improver.tell(worth(improver.next()) * noise(0.2), 'hits');
  assert.ok(worth(improver.best) > first * 1.5 && worth(improver.best) > 80, worth(improver.best) + ' from ' + first);
  // Where nothing matters, hardly anything is kept.
  const idle = new Improver(dials);
  for (let i = 0; i < 300; i++) { idle.next(); idle.tell(100 * noise(0.2), 'hits'); }
  assert.ok(idle.kept <= idle.tries * 0.35, idle.kept + ' of ' + idle.tries);
  // It goes on from what was saved, and a dial never leaves its range.
  const again = new Improver(dials, JSON.parse(JSON.stringify(improver.state())));
  assert.deepEqual(again.best, improver.best);
  const before = again.versions.at(-1).way;
  assert.ok(again.back());
  assert.deepEqual(again.best, before);
  assert.equal(new Improver(dials, { best: { ahead: 1e9 } }).best.ahead, DIALS.ahead.most);
});

test('another way of counting begins the comparison again', () => {
  const improver = new Improver({ ahead: DIALS.ahead });
  for (const score of [10, 10, 10]) { improver.next(); improver.tell(score, 'hits'); }
  improver.next();
  assert.equal(improver.tell(5000, 'points'), null);
  assert.deepEqual([improver.unit, improver.trial, improver.tries], ['points', null, 0]);
});

test('only what matters in a game is tried', () => {
  assert.deepEqual(Object.keys(dialsFor({ how: 'camera', fire: 'tap' })), ['ahead', 'near', 'big', 'pause', 'field', 'smooth', 'patience']);
  // Where targets only come up in front, it never looks elsewhere, so there is nothing to try.
  assert.ok(!('patience' in dialsFor({ how: 'camera', fire: 'tap', targetsFrom: 'ahead' })));
  assert.deepEqual(Object.keys(dialsFor({ how: 'cursor', fire: 'none' })), ['ahead', 'field', 'smooth']);
  // Tactics need what the game has for them.
  const walk = { left: ['A'], right: ['D'], up: ['W'], down: ['S'] };
  assert.deepEqual(Object.keys(dialsFor({ how: 'camera', fire: 'hold', keys: walk })), ['ahead', 'strafe', 'near', 'big', 'close', 'field', 'smooth', 'patience']);
  assert.deepEqual(Object.keys(dialsFor({ how: 'camera', fire: 'hold', keys: { ...walk, reload: ['R'] }, health: {} })), ['ahead', 'strafe', 'near', 'big', 'close', 'retreat', 'reload', 'field', 'smooth', 'patience']);
  assert.ok(!('close' in dialsFor({ how: 'cursor', fire: 'tap', keys: walk })));
  assert.deepEqual(Object.keys(dialsFor({ how: 'keys', fire: 'none', keys: { quick: ['Space'] }, avoid: [{}] })), ['early']);
  assert.deepEqual(Object.keys(dialsFor({ how: 'keys', fire: 'none', keys: { left: ['A'], right: ['D'] }, avoid: [{}] })), ['room', 'calm']);
});

test('game transfer uses matching mechanics from distinct games and only proposes relevant tuning', (t) => {
  const owner = new PlayLearning({ file: path.join(folderFor(t), 'play.json'), native: {} });
  const goal = { how: 'camera', fire: 'tap', keys: { left: ['A'], right: ['D'] } }, mechanics = mechanicsOf(goal);
  const saved = { key: 'third|camera|tap' };
  const example = (key, ahead, kind = mechanics) => ({ key, mechanics: kind, improver: { kept: 3, best: { ahead, reload: 4000 } } });
  owner.items = [example('first|camera|tap', 20), example('first|camera|hold', 100), example('irrelevant|camera|tap', 100, mechanicsOf({ ...goal, fire: 'hold' }))];
  assert.equal(owner.hintFor(saved, goal), null);
  owner.items.push(example('second|camera|tap', 60));
  assert.deepEqual(owner.hintFor(saved, { ...goal, keys: { left: ['Left'], right: ['Right'] } }), { ahead: 40 });
  assert.equal(owner.hintFor(saved, { ...goal, runs: {} }), null);
  const improver = new Improver(dialsFor(goal), null, { hint: owner.hintFor(saved, goal) });
  improver.next();
  assert.equal(improver.best.ahead, 0);
  assert.equal(improver.trial.way.ahead, 40);
});

test('different modes in the same game keep independent tuning and survive a restart', async (t) => {
  const file = path.join(folderFor(t), 'play.json'), front = { app: 'A made-up game', title: 'One', foreground: '1' }, window = { handle: '1', area: { x: 0, y: 0, width: 800, height: 600 } };
  const owner = new PlayLearning({ file, native: {} });
  const goal = { how: 'camera', fire: 'tap' }, other = { ...goal, targetsFrom: 'ahead' };
  const first = await owner.begin(front, goal, window);
  first.improver.set({ ahead: 40 });
  await first.close();
  const second = await owner.begin(front, other, window);
  assert.notEqual(first.saved.key, second.saved.key);
  assert.equal(second.improver.best.ahead, 0);
  second.improver.set({ ahead: -20 });
  await second.close();
  const restored = new PlayLearning({ file, native: {} });
  const again = await restored.begin(front, goal, window);
  assert.equal(again.saved.id, first.saved.id);
  assert.equal(again.improver.best.ahead, 40);
  const mode = await restored.begin(front, other, window);
  assert.equal(mode.saved.id, second.saved.id);
  assert.equal(mode.improver.best.ahead, -20);
  assert.equal(restored.sameGame(mode.saved).length, 2);
});

test('other keys, bars, or abilities in the next call go on with the same learning', async (t) => {
  const file = path.join(folderFor(t), 'play.json'), front = { app: 'Made-up fight', title: 'One', foreground: '1' }, window = { handle: '1', area: { x: 0, y: 0, width: 800, height: 600 } };
  const owner = new PlayLearning({ file, native: {} }), walk = { left: ['A'], right: ['D'], up: ['W'], down: ['S'] }, goal = { how: 'keys', fire: 'hold', keys: walk, target: [{}] };
  const first = await owner.begin(front, goal, window);
  for (const score of [30, 31]) { first.improver.tell(score, 'seconds'); first.improver.next(); }
  first.improver.tell(32, 'seconds');
  const half = first.improver.trial.before.length;
  assert.ok(half);
  await first.close();
  for (const more of [{ me: {}, keys: { ...walk, quick: ['Space'] } }, { fire: 'tap', health: {}, keys: { ...walk, reload: ['R'] } }, { fire: 'none' }]) {
    const again = await owner.begin(front, { ...goal, ...more }, window);
    assert.equal(again.saved.id, first.saved.id);
    assert.equal(again.improver.trial.before.length, half);
    await again.close();
  }
  assert.equal(owner.items.length, 1);
  // What was split up by an earlier version goes on where most was played.
  owner.items.push({ key: 'made-up fight|keys|down,up:0123456789abcdef', id: 9, mechanics: first.saved.mechanics, stretches: 50, rounds: 9, improver: first.improver.state() });
  assert.equal((await owner.begin(front, goal, window)).saved.id, 9);
});

test('a dial that is not used this time keeps what it had learned', () => {
  const dials = dialsFor({ how: 'camera', fire: 'hold', keys: { up: ['W'], down: ['S'] }, health: {} }), fewer = dialsFor({ how: 'camera', fire: 'hold' });
  const before = new Improver(dials, { best: { retreat: 0.6, close: 0.3, near: 0.8 } }).state(), between = new Improver(fewer, before).state();
  assert.deepEqual([new Improver(dials, between).best.retreat, new Improver(dials, between).best.near], [0.6, 0.8]);
});

test('many small changes from outside never keep a comparison from ending', () => {
  const improver = new Improver(dialsFor({ how: 'camera', fire: 'tap' }));
  improver.tell(0, 'points');
  for (let i = 0, near = 1; i < 120; i++) { improver.next(); improver.tell(100 + i % 3, 'points'); improver.set({ near: near = near === 1 ? 0.85 : 1 }); }
  assert.ok(improver.tries >= 5, improver.tries + ' comparisons ended');
});

test('scores of another exercise begin the comparison again, and a misread digit is no score', () => {
  const improver = new Improver(dialsFor({ how: 'camera', fire: 'tap' })), { pointsAmong } = require('../src/game-words.cjs');
  improver.tell(0, 'points');
  for (const score of [100, 120]) { improver.next(); improver.tell(score, 'points'); }
  improver.elsewhere();
  assert.deepEqual([improver.recent, improver.now, improver.trial.before, improver.trial.after], [[], null, [], []]);
  const number = { label: '', way: 1, steady: false };
  assert.equal(pointsAmong([{ ...number, values: [1, 33, 35, 39] }]), null);
  assert.ok(pointsAmong([{ ...number, values: [10, 20, 30, 45, 50, 60] }]));
});

test('the points are told from a clock, ammunition, and an old record', { skip: !sense }, () => {
  const number = (label, more) => ({ label, way: 1, steady: false, ...more });
  assert.equal(pointsAmong([number('Time', { steady: true }), number('Score'), number('High score')]).label, 'Score');
  assert.equal(pointsAmong([number('Ammo'), number('FPS'), number('Kills')]).label, 'Kills');
  assert.equal(pointsAmong([number('Ammo'), number('High score')]), null);
  assert.equal(pointsAmong([number('')]).label, '');
  assert.equal(pointsAmong([number(''), number('')]), null);
});

test('the next round begins only where the screen says how', { skip: !sense }, () => {
  const lines = (...all) => all.map((text, i) => ({ text, box: { x: 0.4, y: i / 10, width: 0.2, height: 0.05 } }));
  assert.deepEqual(restartIn(lines('Game over', 'Score 12', 'Play again', 'Main menu')), { click: { x: 500, y: 225 } });
  assert.deepEqual(restartIn(lines('You died', 'Press SPACE to restart')), { keys: ['Space'] });
  assert.deepEqual(restartIn(lines('GAME OVER', 'Hit R to try again')), { keys: ['R'] });
  assert.deepEqual(restartIn(lines('You lose', 'Another round')), { click: { x: 500, y: 125 } });
  for (const text of ['Quit', 'Main menu', 'Resume', 'Restart settings', 'Watch ad to continue', 'Buy coins', 'Score 12']) assert.equal(restartIn(lines(text)), null, text);
  assert.equal(whatItSays('Paused\nResume').menu, true);
  assert.equal(whatItSays('Game over\nMain menu').menu, undefined);
});

test('a very bad try is dropped at once, advice comes first, and what is known is not tried', () => {
  const dials = { ahead: DIALS.ahead, strafe: DIALS.strafe }, improver = new Improver(dials, { noise: 0.05 });
  improver.next(); improver.tell(1, 'hits');
  improver.next(); improver.tell(100, 'hits');
  improver.next();
  assert.ok(improver.hopeless(40) && !improver.hopeless(95));
  assert.equal(improver.tell(40, 'hits'), 'worse');
  assert.ok(improver.suggest({ strafe: 0.6 }, 'coach') && !improver.suggest({}, 'coach'));
  improver.next();
  assert.deepEqual([improver.trial.way.strafe, improver.trial.from], [0.6, 'coach']);
  // A better aim in between begins the comparison again, and the advice is not lost.
  assert.ok(improver.set({ ahead: 35 }));
  improver.next();
  assert.deepEqual([improver.best.ahead, improver.trial.way], [35, { ahead: 35, strafe: 0.6 }]);
  const settled = new Improver(dials, null, { skip: (name) => name === 'ahead' });
  assert.equal(settled.next() && settled.trial.name, 'strafe');
  assert.equal(new Improver(dials, null, { skip: () => true }).next().ahead, 0);
  const similar = new Improver(dials, null, { hint: { strafe: 0.4 } });
  similar.next();
  assert.deepEqual([similar.best.strafe, similar.trial.way.strafe], [0, 0.4]);
});

test('single shots show how far ahead to aim', () => {
  const random = chance(5), shoot = (right, learner, best, count) => {
    for (let i = 0; i < count; i += 4) {
      const shots = Array.from({ length: 4 }, (_, k) => { const lead = best.ahead + [0, 1, -1, 0, -1, 1][(i + k) % 6] * learner.vary, pace = 0.5 + random() * 5; return [lead, random(), pace, Math.abs(lead - right) * pace / 100 < 1 && random() < 0.95 ? 1 : 0]; });
      Object.assign(best, learner.tell({ shots }, best));
    }
    return best.ahead;
  };
  for (const right of [-30, 40, 75]) { const learner = new ShotLearner({ fire: 'tap' }), found = shoot(right, learner, { ahead: 0 }, 160); assert.ok(Math.abs(found - right) < 12, right + ': ' + found); assert.ok(learner.settles('ahead')); }
  assert.ok(Math.abs(shoot(0, new ShotLearner({ fire: 'tap' }), { ahead: 0 }, 160)) < 10);
  // Misses for other reasons, and targets that stand still, move nothing.
  assert.equal(new ShotLearner({ fire: 'tap' }).tell({ shots: Array.from({ length: 100 }, (_, i) => [i % 30 - 15, 0.2, 3, i * 7 % 10 < 5 ? 1 : 0]) }, { ahead: 0 })?.ahead, undefined);
  assert.equal(new ShotLearner({ fire: 'tap' }).tell({ shots: Array.from({ length: 100 }, () => [0, 0.2, 0.1, 1]) }, { ahead: 0 })?.ahead, undefined);
  // With a button held down, the picture shows it.
  assert.equal(new ShotLearner({ fire: 'hold' }).tell({ leads: Array.from({ length: 600 }, (_, i) => 30 + i % 11 - 5) }, { ahead: 0 }).ahead, 30);
  assert.equal(nearFrom(Array.from({ length: 90 }, (_, i) => [0, i / 90, 1, i < 60 ? 1 : 0])), -1);
  assert.equal(nearFrom(Array.from({ length: 90 }, (_, i) => [0, i / 90, 1, 1])), 1);
});

test('feet, health, and recorded movement', { skip: process.platform !== 'win32' }, (t) => {
  const root = path.resolve(__dirname, '..'), program = path.join(folderFor(t), 'tactics.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, ...['native/Pilot.cs', 'native/Referee.cs', 'native/Tactics.cs', 'test/fixtures/tactics-world.cs'].map((file) => path.join(root, file))], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const of = Object.fromEntries(spawnSync(program, { encoding: 'utf8' }).stdout.trim().split('\n').map(JSON.parse).map((one) => [one.kind, one])), feet = ({ left, right, up, down }) => [left, right, up, down];
  for (const kind of ['still', 'nobody', 'strong']) assert.deepEqual(feet(of[kind]), [0, 0, 0, 0], kind);
  assert.ok(Math.abs(of.strafe.left - of.strafe.right) < 0.15 && of.strafe.left > 0.3);
  assert.deepEqual([of.closer.up, of.further.down, of.above.right], [1, 1, 1]);
  assert.ok(of.weak.down > 0.4 && of.weak.left > 0.1);
  assert.ok(of.reload.at >= 5000 && of.reload.at < 5400 && of.reload.more === 0);
  const [full, most, half, little, none, again] = of.bar.shares;
  assert.ok(full > 0.95 && Math.abs(most - 0.8) < 0.06 && Math.abs(half - 0.5) < 0.06 && Math.abs(little - 0.2) < 0.06 && none === 0 && again > 0.95, of.bar.shares.join());
  // On the recording it shows that nothing further ahead is right, unless shots take longer.
  for (const way of ['camera', 'cursor', 'hold']) assert.ok(of['ahead=0'][way] > of['ahead=60'][way] + 5, way);
  assert.ok(of['ahead=60'].late > of['ahead=0'].late);
});

test('how a round begins is learned once, and never from a pause or a shop', { skip: !sense }, () => {
  const lines = (...all) => all.map((text, i) => ({ text, box: { x: 0.4, y: i / 10, width: 0.2, height: 0.05 } })), known = new Restarts();
  known.learn([known.step(lines('Results', 'Rank 4', 'Okay'), { click: { x: 500, y: 225 } }), known.step(lines('Lobby', 'Fight'), { keys: ['F'] })]);
  assert.deepEqual(known.for(lines('Results', 'Rank 9', 'A new friend', 'Okay')), { click: { x: 500, y: 325 } }, 'The button is where its word is now');
  assert.deepEqual(new Restarts(JSON.parse(JSON.stringify(known.steps))).for(lines('Lobby', 'Fight')), { keys: ['F'] });
  assert.equal(known.for(lines('Settings', 'Sound')), null);
  assert.equal(known.for(lines('Paused', 'Results', 'Okay')), null);
  assert.equal(known.step(lines('Paused', 'Resume'), { click: { x: 500, y: 125 } }), null);
  for (const word of ['Buy 100 coins', 'Quit', 'Watch ad', 'Shop']) assert.equal(known.step(lines('Results', word), { click: { x: 500, y: 125 } }), null, word);
});

test('advice of the AI is one known setting, or nothing', () => {
  const dials = { strafe: DIALS.strafe, ahead: DIALS.ahead };
  assert.deepEqual(adviceIn('Sure!\n```json\n{"setting":"strafe","value":0.6,"why":"Harder to hit"}\n```', dials), { change: { strafe: 0.6 }, why: 'Harder to hit' });
  for (const text of ['', 'no idea', '{"setting":null}', '{"setting":"constructor","value":1}', '{"setting":"strafe","value":"much"}', '{"setting":"strafe","value":null}', '{"setting":"retreat","value":0.4}', '{broken}']) assert.equal(adviceIn(text, dials), null, text);
  const text = questionFor({ name: 'Arena', how: 'camera', dials, best: { strafe: 0, ahead: 12 }, unit: 'hits a minute', scores: [10, 12], tried: [{ name: 'strafe', value: 0.4, better: false }], facts: { shots: 5 } });
  for (const part of ['Arena', 'strafe = 0 (0 to 1)', 'ahead = 12', '10, 12', 'strafe 0.4 was no better']) assert.ok(text.includes(part), part);
});

// A pretend helper with a game in it: how well it is played depends on the dials, and a round ends after a while.
function world({ best = 60, words = 'Game over\nPlay again', lasts = 40_000, clock = 60, begins = null, moments = null } = {}) {
  const random = chance(11), area = { x: 0, y: 0, width: 1001, height: 1001 }, front = { foreground: '1', process: 10, own: false, title: 'Shooter', app: 'shooter', here: true, bounds: area };
  const state = { style: {}, styles: [], over: false, rounds: 0, clicks: [], hits: 0, shots: 0 };
  let end = null, at = 0, began = 0;
  const run = () => {
    const now = performance.now(), passed = (now - at) * clock / 1000;
    at = now;
    const good = Math.exp(-((((state.style.ahead ?? 0) - best) / 60) ** 2)), shots = passed * 2;
    state.shots += shots;
    state.hits += shots * Math.min(1, good * (0.9 + random() * 0.2));
    return { seconds: (now - began) * clock / 1000, targetSeenPercent: 90, sinceTargetSeconds: 0, scenes: 0, shots: state.shots, hits: state.hits, misses: state.shots - state.hits, onTargetPercent: 80, learned: { colors: ['#FF0000'], counts: { onTarget: 0, aiming: 0, theirs: 0 }, view: { x: -0.4, y: -0.4, lag: 30 } } };
  };
  const finish = (why) => { const played = run(); state.over = !/you stopped/.test(why); const done = end; end = null; done?.({ ended: why, played }); };
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
    if (method === 'playFor') { state.rounds++; state.style = { ...fields.style }; state.sent = fields; state.hits = state.shots = 0; began = at = performance.now(); const mine = state.rounds; setTimeout(() => { if (end && state.rounds === mine) finish('the round stopped: the picture stands still'); }, lasts / clock); return new Promise((resolve) => { end = resolve; }); }
    if (method === 'playStyle') { run(); state.style = { ...fields.style }; state.styles.push(fields.style.ahead); return true; }
    if (method === 'playing') { if (!end) throw new Error('Nothing is being played.'); return run(); }
    if (method === 'quit') { if (!end) throw new Error('Nothing is being played.'); finish(fields.why); return true; }
    if (method === 'action') { state.clicks.push(fields.action); if (!begins || begins(fields.action)) state.over = false; return true; }
    if (method === 'moments') return moments;
    if (method === 'playShots' || method === 'rehearse') return null;
    if (method === 'findWindows') return [{ handle: '1', title: 'Shooter', app: 'shooter', area }];
    if (method === 'view') { const list = (state.over ? words : 'Welcome').split('\n'); return { text: list.join('\n'), inside: area, words: list.map((text, i) => ({ text, x: 400, y: i * 100, width: 200, height: 50 })) }; }
    return method === 'state' ? front : method === 'idle' ? 60_000 : true;
  } });
  return { native, state, clock };
}

function table(t, options) {
  const made = world(options), folder = folderFor(t), learning = new PlayLearning({ file: path.join(folder, 'learning.json'), native: made.native, clock: made.clock, on: () => made.on !== false, ask: options?.ask });
  const controller = Object.assign(new Controller(made.native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {}, setups: new GameSetups(path.join(folder, 'setups.json')), learning }), session = controller.start('Test', 'Play the shooter', 'control');
  const play = (input) => { session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: { x: 0, y: 0, width: 1001, height: 1001 }, data: 'x' }; return controller.runTool(session, 'play', { frameId: 'f', how: 'camera', target: [{ color: '#ff0000' }], ...input }).then(({ text }) => text); };
  return Object.assign(made, { controller, session, play, learning, folder });
}

test('playing alone makes it better, round after round, without the AI', { skip: !sense, timeout: 60_000 }, async (t) => {
  const task = table(t);
  await task.play({});
  for (const until = Date.now() + 40_000; Date.now() < until && (task.learning.view().items[0]?.versions ?? 0) < 1;) await delay(200);
  const playing = task.controller.playing(task.session), result = await playing.stop();
  assert.ok(task.state.rounds > 2, task.state.rounds + ' rounds');
  assert.ok(Math.abs(task.state.clicks[0].x - 500) < 2 && task.state.clicks[0].y === 125);
  // What was found out in the first round is not measured again.
  assert.deepEqual(task.state.sent.view, { x: -0.4, y: -0.4, lag: 30 });
  assert.match(result.gotBetter, /kept: from [\d.]+ to [\d.]+ hits a minute/);
  assert.equal(result.learned, undefined);
  const [saved] = new PlayLearning({ file: path.join(task.folder, 'learning.json'), native: task.native }).items;
  assert.ok(saved.improver.best.ahead > 0 && saved.rounds > 2);
  task.learning.back(saved.id);
  assert.equal(task.learning.items[0].improver.best.ahead < saved.improver.best.ahead, true);
  task.learning.remove(saved.id);
  assert.deepEqual(task.learning.view().items, []);
});

test('a menu, one wanted round, and learning turned off all end after a round', { skip: !sense, timeout: 60_000 }, async (t) => {
  await Promise.all([[{ words: 'Paused\nResume' }, {}, true], [{}, { rounds: 1 }, true], [{}, {}, false]].map(async ([options, input, on]) => {
    const task = table(t, { ...options, lasts: 250_000 });
    task.on = on;
    await task.play(input);
    await task.controller.playing(task.session)?.done;
    assert.deepEqual([task.state.rounds, task.state.clicks.length], [1, 0]);
    assert.equal(!!task.state.sent.style, on);
  }));
});

test('where nothing says how the next round begins, the AI shows it once', { skip: !sense, timeout: 60_000 }, async (t) => {
  // Only a click at the lower left begins it.
  const task = table(t, { words: 'Match over\nHero of the day', clock: 10, lasts: 38_000, begins: ({ x, y }) => Math.abs(x - 200) < 5 && Math.abs(y - 800) < 5 });
  await task.play({});
  const first = await task.controller.playing(task.session).done;
  assert.deepEqual([task.state.rounds, task.state.clicks.length], [1, 0]);
  assert.match(first.next, /begin it once/);
  // The AI begins it with its next play. After that nobody is asked.
  await task.play({ first: { x: 200, y: 800 } });
  for (const until = Date.now() + 20_000; Date.now() < until && task.state.rounds < 4;) await delay(100);
  await task.controller.playing(task.session).stop();
  assert.ok(task.state.rounds >= 4);
  assert.equal(task.learning.items[0].restarts.length, 1);
  // Also in another play that was not told.
  Object.assign(task.state, { rounds: 0, clicks: [], over: false });
  await task.play({});
  for (const until = Date.now() + 20_000; Date.now() < until && task.state.rounds < 2;) await delay(100);
  await task.controller.playing(task.session).stop();
  assert.ok(task.state.rounds >= 2 && Math.abs(task.state.clicks[0].x - 200) < 3);
});

test('a round that begins by itself is waited for', { skip: !sense, timeout: 60_000 }, async (t) => {
  const task = table(t, { words: 'Match over\nHero of the day', clock: 10, lasts: 38_000 });
  await task.play({});
  for (const until = Date.now() + 20_000; Date.now() < until && !task.state.over;) await delay(5);
  setTimeout(() => { task.state.over = false; }, 60);
  for (const until = Date.now() + 20_000; Date.now() < until && task.state.rounds < 2;) await delay(20);
  await task.controller.playing(task.session)?.stop();
  assert.deepEqual([task.state.rounds >= 2, task.state.clicks.length], [true, 0]);
});

test('after ten rounds the AI names one change, and that is tried', { skip: !sense, timeout: 60_000 }, async (t) => {
  const asked = [], task = table(t, { lasts: 25_000, moments: 'cGljdHVyZQ==', ask: async (question) => { asked.push(question); return '{"setting":"strafe","value":0.7,"why":"Harder to hit"}'; } });
  await task.play({ keys: { left: ['A'], right: ['D'] } });
  for (const until = Date.now() + 40_000; Date.now() < until && !(task.learning.items[0]?.advice?.better !== null && task.learning.items[0]?.advice);) await delay(100);
  await task.controller.playing(task.session).stop();
  assert.ok(asked.length >= 1 && asked.length <= task.state.rounds / 10, asked.length + ' questions in ' + task.state.rounds + ' rounds');
  assert.equal(asked[0].image, 'cGljdHVyZQ==');
  assert.match(asked[0].text, /strafe = 0 /);
  assert.equal(task.learning.view().items[0].advice.why, 'Harder to hit');
});

test('a round that cannot beat the wanted score is restarted, once the clock of the game is known', { skip: !sense, timeout: 60_000 }, async (t) => {
  // A minute for each round. The first ends by itself, and the later ones are too slow for the record.
  const task = table(t, { clock: 20, lasts: 60_000 }), { request } = task.native, begun = [];
  let from = 0;
  task.native.request = async (method, fields) => {
    if (method === 'playFor') from = performance.now();
    if (method !== 'view' || task.state.over) return request(method, fields);
    const at = (performance.now() - from) * task.clock / 1000, list = ['Points ' + Math.round(at * 70), String(Math.max(0, Math.ceil(60 - at)))];
    return { text: list.join('\n'), inside: { x: 0, y: 0, width: 1001, height: 1001 }, words: list.map((text, i) => ({ text, x: 400, y: 100 + i * 200, width: 200, height: 50 })) };
  };
  task.controller.plan.run = async (_session, steps) => { begun.push(steps.map(({ do: what }) => what).join()); return { performed: true, completed: [] }; };
  await task.play({ begin: [{ press: ['Escape'] }, { click: 'Restart' }], beat: 9000 });
  // Three in a row are cut short, then one goes to its end, which begins the next by a click.
  let clicked = 0;
  for (const until = Date.now() + 45_000; Date.now() < until && begun.length < 5;) { await delay(20); if (begun.length === 4) clicked = Math.max(clicked, task.state.clicks.length); }
  const result = await task.controller.playing(task.session).stop();
  assert.deepEqual(begun.slice(0, 3), ['press,click', 'press,click', 'press,click']);
  assert.ok(result.restartedEarly >= 2 && task.state.clicks.length >= 2 && clicked >= 2, JSON.stringify([result, task.state.clicks.length]));
  assert.ok(task.learning.items[0].clock && task.learning.items[0].midway.length === 2);
});
