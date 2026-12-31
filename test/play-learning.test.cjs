const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { existsSync, mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { Controller } = require('../src/controller.cjs');
const { GameSetups } = require('../src/game-setups.cjs');
const { Improver } = require('../src/improve.cjs');
const { PlayLearning, DIALS, dialsFor } = require('../src/play-learning.cjs');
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
  assert.deepEqual(Object.keys(dialsFor({ how: 'camera', fire: 'tap' })), ['ahead', 'near', 'pause']);
  assert.deepEqual(Object.keys(dialsFor({ how: 'cursor', fire: 'none' })), ['ahead']);
  assert.deepEqual(Object.keys(dialsFor({ how: 'keys', fire: 'none', keys: { quick: ['Space'] }, avoid: [{}] })), ['early']);
  assert.deepEqual(Object.keys(dialsFor({ how: 'keys', fire: 'none', keys: { left: ['A'], right: ['D'] }, avoid: [{}] })), ['room', 'calm']);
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

// A pretend helper with a game in it: how well it is played depends on the dials, and a round ends after a while.
function world({ best = 60, words = 'Game over\nPlay again', lasts = 40_000, clock = 60 } = {}) {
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
    if (method === 'action') { state.clicks.push(fields.action); state.over = false; return true; }
    if (method === 'findWindows') return [{ handle: '1', title: 'Shooter', app: 'shooter', area }];
    if (method === 'view') { const list = (state.over ? words : 'Welcome').split('\n'); return { text: list.join('\n'), inside: area, words: list.map((text, i) => ({ text, x: 400, y: i * 100, width: 200, height: 50 })) }; }
    return method === 'state' ? front : method === 'idle' ? 60_000 : true;
  } });
  return { native, state, clock };
}

function table(t, options) {
  const made = world(options), folder = folderFor(t), learning = new PlayLearning({ file: path.join(folder, 'learning.json'), native: made.native, clock: made.clock, on: () => made.on !== false });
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
