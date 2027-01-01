const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { Improver } = require('../src/improve.cjs');
const { PlayLearning, mechanicsOf, dialsFor, DIALS } = require('../src/play-learning.cjs');

const front = { app: 'A made-up game', title: 'One', foreground: '1' }, window = { handle: '1', title: 'One', app: 'A made-up game', area: { x: 0, y: 0, width: 800, height: 600 } };
const number = { label: 'Score', way: 1, most: 1e9, usual: 10, box: { x: 0.4, y: 0.1, width: 0.2, height: 0.05 } };
const camera = { how: 'camera', fire: 'tap', fireWith: 'LButton', keys: { up: ['W'] } }, walk = { how: 'keys', fire: 'none', keys: { left: ['A'], right: ['D'] }, avoid: [{}] };
const rounds = (count, more) => Array.from({ length: count }, () => ({ seconds: 30, points: 100, aim: 0.1, looks: 60, recorded: false, ...more }));

// A pretend helper and a pretend list of trained games. Nothing is trained and nothing is pressed.
function table(t, { state = {}, teach = async () => null, clock = 60 } = {}) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-hands-')), asked = [], taught = [], world = { state: { seconds: 20, looksPerSecond: 60, shots: 0, hits: 0, misses: 0, learned: { counts: { theirs: 0 } }, ...state }, generation: 1 };
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 3 }));
  const native = { async request(method, fields = {}) {
    asked.push([method, fields]);
    if (method === 'glance') { if (fields.generation !== world.generation) throw new Error('Desktop control was stopped.'); return { held: [], grid: 'AAAA', mouse: { dx: 3, dy: 0, buttons: ['left'] } }; }
    return method === 'playing' ? world.state : method === 'view' ? { text: '' } : null;
  } };
  const games = { items: new Map(), shapeFor: () => ({ shape: { columns: 32, rows: 24 }, fields: { generation: world.generation }, moment: (seen, start, keys) => ({ seen, start, keys }) }), fromPlay: async (all) => { taught.push(all); return teach(all); } };
  const learning = new PlayLearning({ file: path.join(folder, 'learning.json'), native, games, clock });
  const begin = async (goal, saved = {}) => { const learner = await learning.begin(front, goal, window); Object.assign(learner.saved, saved); const again = await learning.begin(front, goal, window); again.session = { generation: world.generation }; return again; };
  return { world, asked, taught, games, learning, begin, glances: () => asked.filter(([method]) => method === 'glance') };
}
const playRound = async (learner, time = 60) => { learner.begin(); await delay(time); await learner.end(true); };

test('with the mouse, nothing is recorded or read for the learned player unless it has a chance', async (t) => {
  const poor = rounds(3), cases = [
    ['points and a bad aim', camera, { number, mine: poor }, true],
    ['nothing known yet', camera, {}, false],
    ['a good aim', camera, { number, mine: rounds(3, { aim: 0.8 }) }, false],
    ['no points', camera, { mine: poor }, false],
    ['too few rounds', camera, { number, mine: rounds(2) }, false],
    ['a cursor that clicks could press anything', { ...camera, how: 'cursor' }, { number, mine: poor }, false],
    ['a cursor that only points', { how: 'cursor', fire: 'none', keys: {} }, { number, mine: poor }, true],
    ['tried and given up', camera, { number, mine: poor, rounds: 20, unfit: { why: 'x', at: 10 } }, false],
    ['given up long ago', camera, { number, mine: poor, rounds: 200, unfit: { why: 'x', at: 10 } }, true],
  ];
  for (const [what, goal, saved, wanted] of cases) {
    const made = table(t), learner = await made.begin(goal, structuredClone(saved));
    await playRound(learner);
    assert.equal(made.glances().length > 0, wanted, what);
    await learner.close();
  }
});

test('a game with keys is recorded as before, and a hand that brushes the mouse is no part of it', async (t) => {
  const made = table(t), learner = await made.begin(walk);
  await playRound(learner);
  assert.ok(made.glances().length > 0);
  assert.ok(made.glances().every(([, fields]) => !fields.mouseCapture && !fields.recordInjected));
  const aimed = table(t), other = await aimed.begin(camera, { number, mine: rounds(3) });
  await playRound(other);
  assert.ok(aimed.glances().every(([, fields]) => fields.mouseCapture && fields.recordInjected));
  assert.deepEqual(other.parts[0].seen.mouse.buttons, ['left']);
  // A cursor that only points has no use for a button.
  const pointing = table(t), third = await pointing.begin({ how: 'cursor', fire: 'none', keys: {} }, { number, mine: rounds(3) });
  await playRound(third);
  assert.deepEqual([third.parts[0].seen.mouse.buttons, third.parts[0].seen.mouse.dx], [[], 3]);
});

test('recording goes on after the user has taken over for a moment', async (t) => {
  const made = table(t), learner = await made.begin(walk);
  learner.begin();
  await delay(40);
  const before = learner.parts.length;
  learner.session.generation = made.world.generation = 2;
  await delay(60);
  assert.ok(before > 0 && learner.parts.length > before + 3, before + ' and ' + learner.parts.length);
  await learner.end(false);
});

test('when the aim gets fewer looks, recording ends, and the second time for good', async (t) => {
  const made = table(t, { state: { looksPerSecond: 40 } }), learner = await made.begin(camera, { number, mine: rounds(3) });
  for (let i = 0; i < 2; i++) {
    learner.begin();
    for (const until = Date.now() + 3000; Date.now() < until && learner.recorded;) await delay(5);
    assert.equal(learner.recorded, false);
    await learner.end(true);
  }
  assert.match(learner.saved.unfit.why, /time from the game/);
  const count = made.glances().length;
  await playRound(learner);
  assert.equal(made.glances().length, count);
  // The same rate without a loss is fine.
  const fine = table(t, { state: { looksPerSecond: 58 } }), good = await fine.begin(camera, { number, mine: rounds(3) });
  await playRound(good, 200);
  assert.ok(good.recorded && !good.saved.unfit);
});

test('keys keep their places from one recording of a game to the next', async (t) => {
  const made = table(t);
  made.games.items.set('one', { id: 'one', keys: ['D', 'A', 'Space', 'Return'] });
  const learner = await made.begin({ ...walk, keys: { left: ['A'], right: ['D'], up: ['W'] } }, { game: 'one' });
  assert.deepEqual(learner.keyNames(), ['D', 'A', 'Space', 'Return', 'W']);
  const shooting = await made.begin({ ...camera, fireWith: 'F' });
  assert.ok(shooting.keyNames().includes('F'));
  assert.ok(!(await made.begin(camera)).keyNames().includes('LButton'));
});

test('training gets what was recorded until then, and is given up after three failures', async (t) => {
  const made = table(t, { teach: async () => { throw new Error('Nothing shows when a round is over.'); } }), learner = await made.begin(walk);
  Object.assign(learner, { parts: Array.from({ length: 3000 }, () => ({})), ends: [1000, 2000, 3000], recorded: true });
  learner.teach();
  learner.parts.push({}); learner.ends.push(3001);
  assert.deepEqual([made.taught[0].parts.length, made.taught[0].ends.length], [3000, 3]);
  await delay(5);
  for (let i = 0; i < 6; i++) { learner.ends?.push(3001); learner.teach(); await delay(5); }
  assert.equal(made.taught.length, 3);
  assert.equal(learner.mayRecord(), false);
  assert.equal(learner.parts, null);
});

test('a learned player without points to compare is not used with the mouse', async (t) => {
  const made = table(t, { teach: async () => ({ id: 'net', model: {}, restart: { keys: ['Space'] } }) }), learner = await made.begin(camera, { number, mine: rounds(3) });
  Object.assign(learner, { parts: Array.from({ length: 3000 }, () => ({})), ends: [1000, 2000, 3000], recorded: true });
  learner.teach();
  await delay(5);
  assert.match(learner.saved.unfit.why, /no points/);
  assert.equal(learner.who(false), 'goal');
});

test('the learned player takes over only for more points in enough whole rounds', async (t) => {
  const made = table(t), net = { id: 'net', model: {}, unit: 'points', restart: { keys: ['Space'] }, score: 150, state: { best: { rounds: 5 } } };
  made.games.items.set('net', net);
  const learner = await made.begin(camera, { number, game: 'net', mine: rounds(3) });
  assert.equal(learner.who(true), 'learned');
  net.state.best.rounds = 2;
  assert.equal(learner.who(true), 'goal', 'Two good rounds are no proof');
  net.state.best.rounds = 5;
  net.score = 105;
  assert.equal(learner.who(true), 'goal');
  // Points can also be lost.
  learner.mine = rounds(3, { points: -100 });
  net.score = -105;
  assert.equal(learner.who(true), 'goal');
  // Rounds that vary this much say little.
  learner.mine = [20, 100, 300].map((points) => ({ seconds: 30, points, aim: 0.1 }));
  net.score = 170;
  assert.equal(learner.who(true), 'goal');
  // It has only a few turns to show what it can do.
  learner.mine = rounds(3);
  net.score = 50;
  learner.saved.turns = 5;
  assert.equal(Array.from({ length: 6 }, () => learner.who(false)).filter((who) => who === 'learned').length, 1);
  learner.saved.turns = 6;
  assert.equal(learner.who(false), 'goal');
  assert.match(learner.saved.unfit.why, /did not play better/);
});

test('with keys, whole rounds are compared and not pieces of them', async (t) => {
  const made = table(t), learner = await made.begin(walk);
  // A hundred seconds are longer than what is scored at once.
  learner.begin();
  learner.last = { tick: 0, theirs: 0 };
  learner.roundFrom = learner.tick() - 100 * 30;
  await learner.end(true);
  assert.ok(learner.mine.length === 1 && learner.mine[0].seconds >= 100, JSON.stringify(learner.mine));
  // One in which the user played does not count, and they are there the next time.
  learner.begin();
  Object.assign(learner, { last: { tick: 0, theirs: 0 }, mixed: true, roundFrom: learner.tick() - 100 * 30 });
  await learner.end(true);
  assert.equal(learner.mine.length, 1);
  assert.equal((await made.begin(walk)).mine.length, 1);
});

test('the learned player is left when it does badly alone', async (t) => {
  const made = table(t);
  made.games.items.set('net', { id: 'net', model: {}, restart: { keys: ['Space'] }, score: 50, state: { best: { rounds: 5 } } });
  made.games.once = async () => ({ seconds: 5, over: true });
  const learner = await made.begin(walk, { game: 'net', mine: rounds(3) });
  for (let i = 0; i < 3; i++) { assert.equal(learner.who(true), 'learned'); await learner.play({}, null, true); }
  assert.equal(learner.who(true), 'goal');
});

test('an old saved way to play stays with its user and is never taken by another kind of play', async (t) => {
  const made = table(t), { learning } = made, old = { key: 'a made-up game|camera|tap', id: 4, name: 'x', improver: { best: Object.fromEntries(Object.keys(dialsFor(camera)).map((name) => [name, DIALS[name].start])), kept: 2, tries: 5 }, restarts: [{ words: ['over'], way: { keys: ['R'] } }], number };
  const { gameOf } = require('../src/game-setups.cjs');
  old.key = gameOf(front) + '|camera|tap';
  old.improver.best.ahead = 33;
  learning.items = [old];
  // Another kind has fewer settings. It begins with what is known, but must prove it, and changes nothing in the old one.
  const other = { ...camera, targetsFrom: 'ahead' }, learner = await learning.begin(front, other, window);
  assert.notEqual(learner.saved, old);
  assert.equal(old.mechanics, undefined);
  assert.deepEqual([learner.improver.best.ahead, learner.improver.next() && learner.improver.trial.way.ahead], [0, 33]);
  assert.deepEqual([learner.saved.restarts, learner.saved.number.label], [old.restarts, 'Score']);
  await learner.close();
  const mine = await learning.begin(front, camera, window);
  assert.equal(mine.saved, old);
  assert.deepEqual([mine.improver.best.ahead, old.mechanics], [33, mechanicsOf(camera)]);
  assert.ok(learning.knows(front));
  assert.equal(learning.sameGame(old).length, 2);
});

test('a comparison goes on in the next play, also after a restart', () => {
  const dials = { near: DIALS.near };
  let saved = null;
  for (let play = 0; play < 12; play++) {
    const improver = new Improver(dials, saved);
    improver.tell(improver.next().near === 1 ? 100 : 50, 'points');
    saved = JSON.parse(JSON.stringify(improver.state()));
  }
  assert.ok(saved.tries >= 2, saved.tries + ' tries');
});

test('corrections that never end leave time for a comparison', () => {
  const improver = new Improver({ ahead: DIALS.ahead, near: DIALS.near });
  let ahead = 0;
  for (let i = 0; i < 60; i++) { improver.next(); improver.tell(100 + i % 3, 'hits'); if (i % 3 === 2) improver.set({ ahead: ahead = ahead ? 0 : 10 }); }
  assert.ok(improver.tries >= 2, improver.tries + ' tries');
});

test('a correction that does worse is taken back, and does not come back at once', () => {
  for (const before of [0, 6]) {
    const improver = new Improver({ ahead: DIALS.ahead }, null, { skip: () => true }), play = () => { const { ahead } = improver.next(); improver.tell(130 - ahead * 0.6 + Math.random() * 4, 'points'); };
    improver.next(); improver.tell(1, 'points');
    for (let i = 0; i < before; i++) play();
    for (const ahead of [10, 20, 40]) improver.set({ ahead });
    assert.equal(improver.best.ahead, 40);
    for (let i = 0; i < 25; i++) play();
    assert.equal(improver.best.ahead, 0, 'After ' + before + ' scores');
    assert.equal(improver.set({ ahead: 40 }), false);
    // The other direction was never tried.
    assert.equal(improver.set({ ahead: -10 }), true);
  }
});

test('a correction that helps stays', () => {
  const improver = new Improver({ ahead: DIALS.ahead }, null, { skip: () => true });
  for (let i = 0; i < 40; i++) { const { ahead } = improver.next(); improver.tell(60 + ahead + i % 3, 'points'); if (i === 5) improver.set({ ahead: 40 }); }
  assert.deepEqual([improver.best.ahead, improver.proof], [40, null]);
});

test('a number that is gone for a while does not end the comparison', () => {
  const improver = new Improver({ near: DIALS.near });
  for (let i = 0; i < 24; i++) { const { near } = improver.next(); improver.tell(near === 1 ? 100 : 50, 'points'); if (i % 3 === 2) { improver.next(); improver.tell(5, 'hits'); } }
  assert.ok(improver.tries >= 1);
  assert.ok(improver.versions.every(({ score }) => score !== 0));
});

test('short rounds are compared too', async (t) => {
  const made = table(t, { clock: 10 }), learner = await made.begin(camera);
  for (let i = 0; i < 7; i++) {
    learner.begin();
    const began = Date.now();
    while (Date.now() - began < 800) { const passed = (Date.now() - began) / 100; Object.assign(made.world.state, { shots: passed * 2, hits: passed, misses: passed }); await delay(10); }
    await learner.end(true);
  }
  assert.ok(learner.saved.stretches >= 5, learner.saved.stretches + ' stretches');
});
