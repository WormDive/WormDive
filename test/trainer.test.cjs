const assert = require('node:assert/strict');
const test = require('node:test');
const { randomFrom } = require('../src/tiny-net.cjs');
const { Trainer, TrainingThread, Signals, Player, readModel, screenGame, checkMoves, KEYS } = require('../src/trainer.cjs');
const { desktopTools } = require('../src/protocol.cjs');

const SIDE = 16, RATE = 30;
const scenery = () => { const random = randomFrom(77); return Uint8Array.from({ length: SIDE * SIDE }, () => 150 + Math.floor(random() * 60)); };
const minutes = (steps) => (steps / RATE / 60).toFixed(1) + ' min';

// Things fall and a paddle has to be under them. A miss ends the round, and 20 in a row are a full one. The points are told.
class Catch {
  moves = [[], ['Left'], ['Right']];
  constructor(seed) { Object.assign(this, { random: randomFrom(seed), back: scenery(), signals: new Signals({ columns: SIDE, rate: RATE, counted: true }) }); }

  draw() {
    const grid = this.back.slice();
    grid[this.y * SIDE + this.x] = 20;
    for (let i = -1; i <= 1; i++) grid[(SIDE - 1) * SIDE + this.paddle + i] = 255;
    return grid;
  }

  drop() { this.x = Math.floor(this.random() * SIDE); this.y = 0; }
  async reset() { this.paddle = 1 + Math.floor(this.random() * (SIDE - 2)); this.caught = 0; this.drop(); return this.draw(); }

  async step(move) {
    this.paddle = Math.max(1, Math.min(SIDE - 2, this.paddle + [0, -1, 1][move]));
    if (++this.y < SIDE - 1) return this.signals.read(this.draw());
    if (Math.abs(this.x - this.paddle) > 1) return this.signals.read(this.draw(), 0, true);
    this.drop();
    return { ...this.signals.read(this.draw(), 1), done: ++this.caught === 20 };
  }

  wanted() { return this.x < this.paddle - 1 ? 1 : this.x > this.paddle + 1 ? 2 : 0; }
}

// Obstacles come closer and have to be jumped over. Nobody tells the score or the end: only the picture shows that it is over.
class Runner {
  moves = [[], ['Space']];
  constructor(seed) { Object.assign(this, { random: randomFrom(seed), back: scenery(), signals: new Signals({ columns: SIDE, rate: RATE, over: Runner.over }) }); }

  static screen = Uint8Array.from({ length: SIDE * SIDE }, (_, i) => i >= 5 * SIDE && i < 9 * SIDE && i % SIDE > 2 && i % SIDE < 13 ? 240 : 90);
  static over = { x: 3, y: 4, width: 10, height: 5, tolerance: 12, look: Uint8Array.from({ length: 50 }, (_, i) => i < 10 ? 90 : 240) };

  height() { return [0, 2, 3, 4, 4, 4, 4, 3, 2, 1][this.air]; }

  draw() {
    if (this.dead) return Runner.screen.slice();
    const grid = this.back.slice();
    grid.fill(60, (SIDE - 1) * SIDE);
    for (const { x, tall } of this.things) for (let h = 0; h < tall; h++) grid[(SIDE - 2 - h) * SIDE + x] = 10;
    const y = SIDE - 2 - this.height();
    grid[y * SIDE + 3] = grid[(y - 1) * SIDE + 3] = 255;
    return grid;
  }

  async reset() { Object.assign(this, { things: [], gap: 10, air: 0, dead: false }); return this.draw(); }

  async step(move) {
    this.air = this.air ? (this.air + 1) % 10 : move;
    this.things = this.things.map(({ x, tall }) => ({ x: x - 1, tall })).filter(({ x }) => x >= 0);
    if (--this.gap <= 0) { this.things.push({ x: SIDE - 1, tall: 1 + Math.floor(this.random() * 2) }); this.gap = 13 + Math.floor(this.random() * 14); }
    this.dead = this.things.some(({ x, tall }) => x === 3 && this.height() < tall);
    return this.signals.read(this.draw());
  }
}

// A person who answers a little late and now and then does something else for a moment.
async function record(game, count) {
  const random = randomFrom(1), samples = [];
  let grid = await game.reset(), start = true, wrong = 0, slip = 0, last = 0;
  while (samples.length < count) {
    let move = last;
    last = game.wanted();
    if (wrong > 0) { wrong--; move = slip; }
    else if (random() < 0.03) { wrong = 3; slip = Math.floor(random() * game.moves.length); }
    samples.push({ grid, move, start });
    const seen = await game.step(move);
    start = seen.done;
    grid = seen.done ? await game.reset() : seen.grid;
  }
  return samples;
}

const trainerFor = (game, more) => new Trainer({ columns: SIDE, rows: SIDE, rate: RATE, moves: game.moves, hidden: [48, 32], seed: 1, ...more });

test('a validation round cannot change its training memory, policy or random stream', async () => {
  const trainer = trainerFor(new Catch(0));
  trainer.prepare();
  trainer.base = scenery();
  trainer.memory.begin(scenery());
  trainer.owed = 10;
  const before = JSON.stringify(trainer.state()), memory = trainer.memory.count;
  const result = await trainer.evaluate(new Catch(2), { rounds: 3, net: 'random', collect: false });
  assert.equal(result.scores.length, 3);
  assert.equal(trainer.memory.count, memory);
  assert.equal(trainer.owed, 10);
  assert.equal(JSON.stringify(trainer.state()), before);
});

test('Catching: better than random after copying a person, and much better after playing by itself', async (t) => {
  const trainer = trainerFor(new Catch(0)), judge = () => new Catch(8), steps = 9000;
  const random = await trainer.evaluate(judge(), { rounds: 40, net: 'random' });
  const samples = await record(new Catch(6), 2000);
  const copied = await trainer.imitate(samples), after = await trainer.evaluate(judge(), { rounds: 40 });
  const progress = [], result = await trainer.train(new Catch(9), { steps, onProgress: (now) => progress.push(now) });
  const learned = await trainer.evaluate(judge(), { rounds: 40 });
  t.diagnostic(`Caught in a row, 20 is a full round: random ${random.average.toFixed(1)}, copy of ${minutes(samples.length)} of a person ${after.average.toFixed(1)}, after ${result.steps} steps (${minutes(result.steps)}) of its own play ${learned.average.toFixed(1)}`);
  t.diagnostic(`Copying: right in ${Math.round(copied.accuracy * 100)} % of the held-out moments, ${Math.round(copied.commonest * 100)} % by always naming the commonest move`);
  assert.ok(copied.accuracy > copied.commonest + 0.04 && copied.heldOut > 200);
  assert.ok(random.average < 0.5);
  assert.ok(after.average > random.average + 0.7);
  assert.ok(learned.average > after.average + 2.5);
  assert.ok(progress.at(-1).best <= trainer.best.average);
  assert.ok(result.round === progress.length && result.seconds > 0 && result.ended === 'steps');
});

test('Jumping: learned from nothing, by the look of the end alone', async (t) => {
  const trainer = trainerFor(new Runner(0), { over: Runner.over, settings: { roundSeconds: 20 } }), judge = () => new Runner(8);
  const random = await trainer.evaluate(judge(), { rounds: 40, net: 'random' });
  const result = await trainer.train(new Runner(9), { steps: 9000, goal: 19 }), learned = await trainer.evaluate(judge(), { rounds: 20 });
  t.diagnostic(`Seconds survived, 20 is a full round: random ${random.average.toFixed(1)}, after ${result.steps} steps (${minutes(result.steps)}) ${learned.average.toFixed(1)}`);
  assert.ok(random.average < 3);
  assert.ok(learned.average > 10);
  // The model for other PCs plays the same, also when stored small.
  const player = new Player(readModel(JSON.parse(JSON.stringify(trainer.model())))), game = new Runner(5);
  let grid = await game.reset(), lasted = 0;
  for (; lasted < 300 && !game.dead; lasted++) grid = (await game.step(player.choose(grid))).grid;
  assert.ok(lasted > 200, 'It lasted ' + lasted);
});

test('The best version is kept, and a worse newcomer does not replace it', async () => {
  // Learning at a rate of zero is no learning, so every newcomer is as poor as a fresh net.
  const trainer = trainerFor(new Catch(0), { settings: { learnRate: 0, evaluateSteps: 300 } });
  await trainer.imitate(await record(new Catch(6), 1500));
  const copy = trainer.player();
  await trainer.train(new Catch(2), { steps: 4000 });
  assert.ok(trainer.player() === copy, 'The copy is still the best');
  assert.ok(trainer.best.rounds >= 10 && trainer.best.average > 1);
});

test('Training stops when told, and goes on from its saved state', async () => {
  const trainer = trainerFor(new Catch(0), { settings: { warmup: 200, evaluateSteps: 300, evaluateRounds: 2 } }), stop = new AbortController();
  const result = await trainer.train(new Catch(1), { signal: stop.signal, onProgress: ({ steps }) => { if (steps > 900) stop.abort(); } });
  assert.equal(result.ended, 'stopped');
  const again = Trainer.fromState(JSON.parse(JSON.stringify(trainer.state())));
  assert.deepEqual(again.model(), trainer.model());
  assert.equal(again.best.average, trainer.best.average);
  const more = await again.train(new Catch(2), { rounds: 5 });
  assert.equal(more.round, result.round + 5);
  assert.ok(more.best !== null && more.seconds >= result.seconds);
  const state = trainer.state();
  for (const broken of [{ ...state, extra: 1 }, { ...state, version: 9 }, { ...state, columns: 8 }, { ...state, settings: { batch: 'x' } }, { ...state, steps: -1 }, { ...state, base: 'AAAA' }])
    assert.throws(() => Trainer.fromState(broken));
  await assert.rejects(trainer.imitate([{ grid: new Uint8Array(3), move: 0 }]), /Record a little more/);
});

test('The training thread plays step by step and in whole rounds, and answers while it is busy', async (t) => {
  const thread = new TrainingThread();
  t.after(() => thread.close());
  const game = new Catch(3), settings = { warmup: 100, evaluateSteps: 200, evaluateRounds: 2 };
  await assert.rejects(thread.model(), /Start a training first/);
  await thread.create({ columns: SIDE, rows: SIDE, moves: game.moves, hidden: [16], settings });
  const copied = await thread.imitate(await record(new Catch(4), 400), { epochs: 2 });
  assert.equal(copied.samples, 400);
  const seen = [], stepwise = await thread.train(game, { rounds: 6, onProgress: (now) => seen.push(now) });
  assert.equal(stepwise.round, 6);
  assert.equal(seen.length, 6);

  // As the helper does it: the net goes over, and the whole round comes back.
  let explored = 0, asked = 0;
  const helper = { async request(method, fields) {
    assert.equal(method, 'play');
    assert.ok(fields.generation === 5 && fields.duration > 0 && fields.net.layers.length === 2 && fields.moves.length === 3);
    if (fields.explore > 0) explored++;
    asked++;
    const grids = [await game.reset()], moves = [];
    for (let done = false; !done;) { moves.push(asked % 3); const next = await game.step(asked % 3); grids.push(next.grid); done = next.done; }
    return { ended: 'over', grids: Buffer.concat(grids).toString('base64'), moves: Buffer.from(moves).toString('base64'), ticks: moves.length, late: 0, milliseconds: 30 };
  } };
  const restarted = [], shape = { columns: SIDE, rows: SIDE, frames: 2, rate: RATE, moves: game.moves, over: null };
  const screen = screenGame(helper, shape, { fields: () => ({ generation: 5 }), restart: () => restarted.push(1) });
  const timings = [];
  const training = thread.train(screen, { rounds: 20, onProgress: (now) => { if (now.timing) timings.push(now.timing); } });
  const state = await thread.state();
  assert.equal(state.format, 'wormdive-training');
  await assert.rejects(thread.train(screen, { rounds: 1 }), /busy/);
  assert.equal((await training).round, 26);
  assert.ok(explored > 0 && restarted.length === 20);
  assert.ok(timings.length > 0 && timings.every(({ backgroundBatch }) => backgroundBatch === 1));

  const stop = new AbortController(), long = thread.train(screen, { signal: stop.signal, onProgress: () => stop.abort() });
  assert.equal((await long).ended, 'stopped');
  await assert.rejects(thread.train({ round: async () => { throw new Error('Another window came forward.'); } }, {}), /Another window/);
  assert.equal(readModel(await thread.model()).moves.length, 3);
});

test('Moves hold only keys for games and never a shortcut', () => {
  assert.deepEqual(checkMoves([[], ['Left'], ['Left', 'Space'], ['ControlKey'], ['Menu']]).length, 5);
  for (const moves of [null, [], [[]], [[], ['LWin']], [[], ['Menu', 'Tab']], [[], ['W', 'ControlKey']], [[], ['VolumeUp']], [[], ['left']], [[], ['Left', 'Left']], [['A', 'B'], ['B', 'A']],
    [[], ['A', 'B', 'C', 'D', 'E']], [[], 'Left'], [[], [7]], [[], [['Left']]], Array.from({ length: 33 }, () => [])]) assert.throws(() => checkMoves(moves), Error, JSON.stringify(moves));
  // Every name is one that the rest of WormDive knows.
  const { keys } = desktopTools.press_keys.schema.shape;
  for (const key of KEYS) assert.deepEqual(keys.parse([key]), [key]);
  assert.deepEqual(keys.parse(['ctrl', 'Alt', 'enter', 'a', '1']), ['ControlKey', 'Menu', 'Return', 'A', 'D1']);
  assert.throws(() => keys.parse(['constructor']));
});

test('A model from somebody else is checked before use', () => {
  const trainer = trainerFor(new Runner(0), { over: Runner.over });
  assert.throws(() => trainer.model(), /Nothing has been learned/);
  trainer.base = new Uint8Array(SIDE * SIDE);
  const good = JSON.parse(JSON.stringify(trainer.model())), read = readModel(good);
  assert.deepEqual([...read.over.look], [...Runner.over.look]);
  for (const change of [{ moves: [[], ['LWin']] }, { moves: [[], ['A'], ['B']] }, { columns: 32 }, { rows: 1e9 }, { rate: 0 }, { frames: 3 }, { base: 'AA==' }, { base: null }, { net: {} }, { script: 'x' },
    { version: 2 }, { over: { ...good.over, x: 12 } }, { over: { ...good.over, look: 'AAAA' } }, { over: { ...good.over, tolerance: 1e9 } }]) assert.throws(() => readModel({ ...good, ...change }), Error, JSON.stringify(change));
});
