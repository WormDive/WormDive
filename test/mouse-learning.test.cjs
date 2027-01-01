// Learning with the mouse: which moves stand for what a person did, and whether a player that needs them gets good.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mixedActions, chooseMoves, lessonFrom, moment, moments, packMoments } = require('../src/games.cjs');
const { Trainer, Player, readModel, actionOf, moveLabel } = require('../src/trainer.cjs');
const { randomFrom } = require('../src/tiny-net.cjs');
const { AimWorld, SIDE, KEYS, over } = require('./fixtures/aim-world.cjs');

const KEY = ['W', 'A', 'S', 'D', 'Space', 'Tab'];
const mouse = (dx = 0, dy = 0, buttons = []) => ({ dx, dy, buttons, x: -1, y: -1 });
const maskOf = (keys) => keys.reduce((mask, key) => mask | 1 << KEY.indexOf(key), 0);
const at = (keys, dx, dy, buttons) => ({ mask: maskOf(keys), start: false, mouse: mouse(dx, dy, buttons) });
const times = (count, make) => Array.from({ length: count }, (_, i) => make(i));
const labels = (all) => { const { moves, numbers } = mixedActions(all, KEY); assert.ok(moves.length <= 32); return numbers.map((number) => actionOf(moves[number])); };

test('a game played only with the mouse gets its directions, sizes, and buttons', () => {
  const sizes = [[3, 0], [-3, 0], [0, 30], [0, -30], [150, 150], [-150, 150], [150, -150], [-150, -150], [400, 0], [0, 0]];
  const all = times(1000, (i) => at([], ...sizes[i % 10], i % 100 === 0 ? ['left'] : i % 100 === 50 ? ['right'] : [])), seen = labels(all);
  all.forEach(({ mouse: { dx, dy, buttons } }, i) => {
    assert.deepEqual([Math.sign(seen[i].dx), Math.sign(seen[i].dy), seen[i].buttons], [Math.sign(dx), Math.sign(dy), buttons], i);
    assert.ok(Math.abs(seen[i].dx) >= Math.abs(dx) / 2 && Math.abs(seen[i].dx) <= Math.abs(dx) * 2, dx + ' became ' + seen[i].dx);
  });
});

test('a rare shot and small corrections survive among many keys and large turns', () => {
  // With more keys held in more ways there is less room for the smallest corrections, because a game has 32 moves at most.
  for (const [walks, least] of [[[['W'], ['S'], ['W', 'A'], []], 0.8], [[['W'], ['W', 'A'], ['W', 'D'], ['S'], ['A'], ['D'], []], 0.3]]) survive(walks, least);
});

function survive(walks, least) {
  const random = randomFrom(2), all = times(6000, (i) => {
    const size = [0, 3, 10, 40, 120][Math.floor(random() * 5)], turn = random() * 2 * Math.PI;
    return at(walks[Math.floor(i / 20) % walks.length], Math.round(Math.cos(turn) * size), Math.round(Math.sin(turn) * size), i % 700 === 9 ? ['left'] : []);
  });
  const seen = labels(all);
  const of = (test) => all.map((one, i) => [one, seen[i]]).filter(([one]) => test(one));
  assert.ok(of(({ mouse: { buttons } }) => buttons.length).every(([, move]) => move.buttons.includes('left')), 'Every shot is a shot');
  assert.ok(of(({ mouse: { buttons } }) => !buttons.length).every(([, move]) => !move.buttons.length), 'And nothing else is');
  const small = of(({ mouse: { dx } }) => Math.abs(dx) >= 8 && Math.abs(dx) <= 12), kept = small.filter(([{ mouse: { dx } }, move]) => Math.sign(move.dx) === Math.sign(dx)).length / small.length;
  assert.ok(kept > least, 'Small corrections kept: ' + kept.toFixed(2));
  const large = of(({ mouse: { dx } }) => Math.abs(dx) >= 24);
  assert.ok(large.filter(([{ mouse: { dx } }, move]) => Math.sign(move.dx) === Math.sign(dx)).length > large.length * 0.9);
  const walking = of(({ mask }) => mask), right = walking.filter(([{ mask }, move]) => maskOf(move.keys) === mask).length / walking.length;
  assert.ok(right > 0.9, 'Keys kept: ' + right.toFixed(2));
}

test('a hand that trembles and a click to bring the game to the front do not make it a game with the mouse', () => {
  const all = times(1000, (i) => at(i % 2 ? ['A'] : ['D'], i % 3 - 1, i % 2 ? 1 : -1, i < 4 ? ['left'] : []));
  assert.deepEqual(new Set(chooseMoves(all, KEY).map(moveLabel)), new Set(['nothing', 'A', 'D']));
  // The same size of motion counts when it always goes the same way.
  const slow = labels(times(300, () => at([], 1, 0, [])));
  assert.ok(slow.reduce((sum, { dx }) => sum + dx, 0) > 290);
  // A key touched once by accident is nothing to practice with.
  const odd = mixedActions(times(1000, (i) => at(i === 500 ? ['Tab'] : ['W'], i % 2 ? 24 : -24, 0, [])), KEY).moves;
  assert.ok(!odd.some((move) => actionOf(move).keys.includes('Tab')));
  assert.throws(() => mixedActions(times(200, () => at([], 0, 0, [])), KEY), { message: 'No keys or mouse actions were recorded.' });
});

test('a trained list of moves only grows by what it cannot do, and never beyond 32', () => {
  const kept = [[], ['A'], ['D']], keys = times(3000, (i) => ({ mask: maskOf(i % 50 === 0 ? ['A', 'D'] : i % 2 ? ['A'] : ['D']) }));
  assert.deepEqual(chooseMoves(keys, KEY, kept), [...kept, ['A', 'D']]);
  assert.deepEqual(chooseMoves(keys.filter((_, i) => i % 50), KEY, kept), kept);
  assert.deepEqual(chooseMoves([...keys.filter((_, i) => i % 50), ...times(15, () => ({ mask: maskOf(['Space']) }))], KEY, kept), [...kept, ['Space']]);
  const wide = chooseMoves(times(3000, (i) => at([['W'], ['A'], ['S'], ['D'], []][i % 5], [-200, -60, -10, 10, 60, 200][i % 6], [-60, 0, 60][i % 3], i % 7 ? [] : ['left'])), KEY, kept);
  assert.deepEqual(wide.slice(0, 3), kept);
  assert.ok(wide.length <= 32 && wide.length > 10);
});

test('keys, motion, and buttons seen with a picture are the answer to the picture before', () => {
  const keys = ['W'], parts = times(200, (i) => moment({ held: i % 4 === 1 ? ['W'] : [], click: null, mouse: i % 4 === 1 ? mouse(24, 0, ['left']) : mouse(), start: i === 0 || i === 100, grid: Buffer.alloc(64, i % 4 * 50) }, keys, 2));
  const { moves, samples } = lessonFrom(moments(packMoments(Buffer.alloc(0), parts, { columns: 8, rows: 8, keys }).data), { keys, columns: 8, rows: 8 });
  const trainer = new Trainer({ columns: 8, rows: 8, moves, hidden: [4] });
  trainer.remember(samples);
  // Both ways of learning read these.
  const { shown } = trainer, acts = moves.findIndex((move) => actionOf(move).buttons.length);
  for (const i of shown.copied) assert.equal(shown.moves[i], i % 4 === 0 ? acts : 0, 'Picture ' + i);
  assert.ok(!shown.copied.includes(99), 'Nothing goes on from one stretch to the next');
});

test('a player that needs a key, the aim, and a click together learns it by watching and gets better by practice', { timeout: 60_000 }, async (t) => {
  const world = new AimWorld(1), { data } = packMoments(Buffer.alloc(0), world.record(450), { columns: SIDE, rows: SIDE, keys: KEYS });
  const game = { columns: SIDE, rows: SIDE, keys: KEYS, over: { ...over, look: Buffer.from(over.look).toString('base64') }, restart: { keys: ['Space'] } };
  const { moves, samples, settings } = lessonFrom(moments(data), game), play = (seed) => new AimWorld(seed).environment(moves);
  const trainer = new Trainer({ columns: SIDE, rows: SIDE, moves, hidden: [48, 32], seed: 1, over, settings: { ...settings, roundSeconds: 20 } });
  const random = await trainer.evaluate(play(50), { rounds: 20, net: 'random', collect: false });
  await trainer.imitate(samples, { epochs: 12 });
  const copied = await trainer.evaluate(play(50), { rounds: 20 });
  await trainer.train(play(60), { steps: 2500 });
  const learned = await trainer.evaluate(play(50), { rounds: 20 });
  t.diagnostic(`Hits in a round, 20 at most: random ${random.average}, after watching 15 seconds ${copied.average}, after practice ${learned.average}. ${moves.length} moves: ${moves.map(moveLabel).join(', ')}`);
  assert.ok(random.average < 0.5 && copied.average > random.average + 3 && learned.average > copied.average + 3 && learned.average > 14);
  // Saved and read again, it plays the same, in training and as the small file that others get.
  const again = Trainer.fromState(JSON.parse(JSON.stringify(trainer.state())));
  assert.deepEqual((await again.evaluate(play(50), { rounds: 20 })).scores, learned.scores);
  const player = new Player(readModel(JSON.parse(JSON.stringify(trainer.model())))), last = new AimWorld(70);
  for (let i = 0; i < 1500 && !last.dead && last.hits < 20; i++) last.act(actionOf(moves[player.choose(last.draw())]));
  assert.ok(last.hits > 10, 'The small file hits ' + last.hits);
});

test('only a pointer that wanders over the picture lets training move the picture', () => {
  const lesson = (where) => lessonFrom(moments(packMoments(Buffer.alloc(0), times(300, (i) => moment({ held: [], click: null, mouse: { dx: i % 2 ? 30 : -30, dy: 0, buttons: [], ...where(i) }, start: !i, grid: Buffer.alloc(64, i) }, KEY, 2)), { columns: 8, rows: 8, keys: KEY }).data), { keys: KEY, columns: 8, rows: 8 }).settings;
  assert.deepEqual(lesson(() => ({ x: -1, y: -1 })), { shift: 0 });
  assert.deepEqual(lesson(() => ({ x: 4, y: 4 })), { shift: 0 });
  assert.deepEqual(lesson((i) => ({ x: i % 8, y: 4 })), {});
});
