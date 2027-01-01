// Recordings of games and versions of what was learned: nothing of an existing user may get lost or change its meaning.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Games, readShared, moment, moments, openPlay, packMoments, lessonFrom, playParts } = require('../src/games.cjs');
const { Trainer, TrainingThread, Player, readModel, refitState, stateFromModel, screenGame, actionName } = require('../src/trainer.cjs');
const { randomFrom } = require('../src/tiny-net.cjs');
const { AimWorld, SIDE, KEYS, over } = require('./fixtures/aim-world.cjs');

const KEY = ['Left', 'Right', 'Space'], SHAPE = { columns: 8, rows: 8 };
const temporary = (t) => { const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-recordings-')); t.after(() => fs.rmSync(folder, { recursive: true, force: true })); return folder; };
const controller = { displays: [], display: 'one', native: { request: async () => [] }, protectedWindows: () => [] };
const legacy = (n, from = 0) => Array.from({ length: n }, (_, i) => moment({ held: [KEY[(from + i) % 2]], click: (from + i) % 10 === 9 ? { x: 400, y: 1000 } : null, start: !i, grid: Buffer.alloc(64, from + i) }, KEY));
const fresh = (n, from = 0, mouse = { dx: 5, dy: -3, buttons: ['left'], x: 2, y: 3 }) => Array.from({ length: n }, (_, i) => moment({ held: ['Space'], click: null, mouse, start: !i, grid: Buffer.alloc(64, from + i) }, KEY, 2));
const pack = (before, parts, more) => packMoments(before, parts, { ...SHAPE, keys: KEY, ...more });
const shades = (data) => moments(data, 64).map(({ grid }) => grid[0]);

test('an old recording stays whole when the mouse is added to it, and says that nobody looked at the mouse', () => {
  const { data, unclear } = pack(Buffer.concat(legacy(30)), fresh(5, 100)), all = moments(data);
  assert.equal(unclear, false);
  assert.deepEqual([all.length, all[9].click, all[9].mask, all[30].start, all[1].start], [35, { x: 400, y: 1000 }, 2, true, false]);
  assert.equal(all[9].mouse, undefined, 'An old click that went on is not a click in the game, and the mouse did not lie still');
  assert.deepEqual(all[31].mouse, { dx: 5, dy: -3, buttons: ['left'], x: 2, y: 3 });
  // The files of the step in between have the mouse, but no description.
  const middle = Buffer.concat([Buffer.from('WDPLAY2\0'), ...fresh(4)]);
  assert.deepEqual([moments(middle, 64).length, moments(pack(middle, fresh(2)).data).length, moments(middle, 64)[2].mouse.dx], [4, 6, 5]);
});

test('no moment of an old recording can look like the name of a new one', () => {
  for (const name of ['WDPLAY2\0', 'WDPLAY3\0']) assert.ok(Buffer.from(name).readUInt32LE(4) > 1 + 1000 * 1001 + 1000);
  const [all] = [moment({ held: Array.from({ length: 32 }, (_, i) => 'K' + i), click: { x: 1000, y: 1000 }, start: true, grid: Buffer.alloc(64) }, Array.from({ length: 32 }, (_, i) => 'K' + i))];
  assert.deepEqual(moments(all, 64)[0].click, { x: 1000, y: 1000 });
});

test('a moment that was cut off costs only itself, and damaged ones cost only themselves', () => {
  const cut = Buffer.concat([...legacy(20), legacy(1)[0].subarray(0, 40)]);
  assert.deepEqual([moments(pack(cut, fresh(3)).data).length, pack(cut, fresh(3)).unclear], [23, false]);
  const torn = pack(Buffer.alloc(0), fresh(20)).data.subarray(0, -30);
  assert.equal(moments(pack(torn, fresh(3)).data).length, 22);
  const hurt = Buffer.concat(legacy(20));
  hurt.fill(255, 5 * 73, 5 * 73 + 20);
  const { data, unclear, readings } = pack(hurt, fresh(2), { readings: [{ at: 4, lines: ['a'] }, { at: 5, lines: ['b'] }, { at: 10, lines: ['c'] }], words: [{ at: 1, lines: ['d'] }] });
  assert.deepEqual([moments(data).length, unclear], [21, true]);
  assert.deepEqual(readings, [{ at: 4, lines: ['a'] }, { at: 9, lines: ['c'] }, { at: 20, lines: ['d'] }]);
  assert.ok(moments(data)[5].start, 'What follows the gap does not go on from what was before it');
});

test('the oldest moments make room, and the words stay with their moments', () => {
  const { data, count } = pack(Buffer.concat(legacy(50)), fresh(30, 100), { most: 60, readings: [{ at: 10, lines: ['gone'] }, { at: 25, lines: ['old'] }], words: [{ at: 3, lines: ['new'] }] });
  assert.equal(count, 60);
  assert.deepEqual(openPlay(data).about.readings, [{ at: 5, lines: ['old'] }, { at: 33, lines: ['new'] }]);
  assert.deepEqual([shades(data)[5], shades(data)[33]], [25, 103]);
});

test('keys keep their meaning when the list of keys changes', () => {
  const before = pack(Buffer.alloc(0), fresh(3)).data, now = ['Left', 'Right', 'Space', 'W'];
  const part = moment({ held: ['W', 'Left'], start: true, grid: Buffer.alloc(64) }, ['W', 'Left'], 2);
  const all = moments(pack(before, [part], { keys: now, partKeys: ['W', 'Left'] }).data);
  assert.deepEqual(all.map(({ mask }) => mask), [4, 4, 4, 9]);
  const turned = moments(pack(before, [], { keys: ['Space', 'Left', 'Right'] }).data);
  assert.deepEqual(turned.map(({ mask }) => mask), [1, 1, 1]);
});

test('a game keeps its recording through updates, crashes, and files that it does not understand', async (t) => {
  const folder = temporary(t), games = new Games({ folder, controller }), file = (kind) => path.join(folder, 'ball' + kind), window = { title: 'Ball' };
  const game = { id: 'ball', name: 'Ball', app: 'Ball', title: 'Ball', from: 'you', keys: KEY, ...SHAPE, stills: [] };
  await games.save(game);
  const lines = (text) => [{ text, box: { x: 0, y: 0, width: 0.1, height: 0.1 }, numbers: [] }];
  fs.writeFileSync(file('.play'), Buffer.concat(legacy(40)));
  fs.writeFileSync(file('.words'), JSON.stringify([{ at: 7, lines: lines('old') }]));
  await games.keep(game, { parts: fresh(10), words: [{ at: 2, lines: lines('new') }], window, shape: SHAPE });
  const at = async () => (await games.recording(game)).readings.map(({ at, lines: [{ text }] }) => [at, text]);
  assert.deepEqual(await at(), [[7, 'old'], [42, 'new']]);
  assert.ok(!fs.existsSync(file('.words')));
  // The PC went off after the recording was written, when the old words were still there.
  fs.writeFileSync(file('.words'), JSON.stringify([{ at: 1, lines: lines('stale') }]));
  assert.deepEqual(await at(), [[7, 'old'], [42, 'new']]);
  // Something else has this name. It is kept beside the new recording.
  const strange = Buffer.alloc(5000, 77);
  fs.writeFileSync(file('.play'), strange);
  await games.keep(game, { parts: fresh(10), words: [], window, shape: SHAPE });
  assert.deepEqual(fs.readFileSync(file('.play.old1')), strange);
  assert.equal((await games.recording(game)).all.length, 10);
  // Pictures of another shape cannot be added to, also when they are as large.
  await games.keep(game, { parts: fresh(10), words: [], window, shape: { columns: 16, rows: 4 } });
  assert.ok(fs.existsSync(file('.play.old2')));
  // Deleting the recording deletes all of it, and nothing of the game next to it.
  fs.writeFileSync(path.join(folder, 'ball-2.play'), 'x');
  await games.forgetRecording('ball');
  assert.deepEqual(fs.readdirSync(folder).sort(), ['ball-2.play', 'ball.json']);
});

test('a recording that cannot be opened right now is not overwritten', async (t) => {
  const folder = temporary(t), games = new Games({ folder, controller }), game = { id: 'ball', name: 'Ball', app: 'Ball', keys: KEY, ...SHAPE };
  // A folder in its place fails as a file that another program holds does.
  fs.mkdirSync(path.join(folder, 'ball.play'));
  await assert.rejects(games.keep(game, { parts: fresh(5), words: [], window: { title: 'x' }, shape: SHAPE }));
});

test('a new game never takes the file of one that this version cannot read', async (t) => {
  const folder = temporary(t);
  fs.writeFileSync(path.join(folder, 'ball.json'), '{"id":"ball","name":"Ball","app":"Ball","model":{"format":"wormdive-play","version":9}}');
  const native = { request: async () => [{ handle: '7', title: 'Ball', app: 'Ball' }] }, games = new Games({ folder, controller: { ...controller, native } });
  assert.equal(games.items.size, 0);
  assert.equal((await games.add({ handle: '7', name: 'Ball' })).id, 'ball-2');
  // Many saves at once leave a whole file.
  const game = games.get('ball-2');
  await Promise.all(Array.from({ length: 20 }, (_, i) => games.save(Object.assign(game, { score: i, filler: 'x'.repeat(200_000 - i * 9000) }))));
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'ball-2.json'), 'utf8')).score, 19);
});

test('a click that starts a round is not learned as a click in the game', () => {
  const all = moments(pack(Buffer.alloc(0), Array.from({ length: 30 }, (_, i) => moment({ held: [], click: i > 8 && i < 14 ? { x: 1, y: 1 } : null, mouse: { dx: 0, dy: 0, buttons: i > 8 && i < 14 ? ['left'] : [], x: -1, y: -1 }, start: !i, grid: Buffer.alloc(64, i < 10 ? 200 : 20) }, KEY, 2))).data);
  const isEnd = (grid) => grid[0] === 200;
  assert.deepEqual(playParts(all, isEnd, 0, () => false, true).slice(9, 16), [0, 0, 0, 0, 0, 1, 1]);
  assert.equal(playParts(all, isEnd)[10], 1);
});

test('motion that nobody could measure is not taken for a mouse that lay still', () => {
  const at = (i) => moment({ held: ['W'], click: null, mouse: { dx: i === 50 ? null : 24, dy: i === 50 ? null : 0, buttons: [], x: -1, y: -1 }, start: !i, grid: Buffer.alloc(64, i) }, ['W'], 2);
  const all = moments(packMoments(Buffer.alloc(0), Array.from({ length: 200 }, (_, i) => at(i)), { ...SHAPE, keys: ['W'] }).data);
  assert.deepEqual([all[50].mouse.dx, all[51].mouse.dx, all[50].start], [null, 24, false]);
  const { moves, samples } = lessonFrom(all, { keys: ['W'], ...SHAPE });
  assert.deepEqual([samples[50].start, samples[51].start], [true, false]);
  const trainer = new Trainer({ ...SHAPE, moves, hidden: [4] });
  trainer.remember(samples);
  assert.ok(!trainer.shown.copied.includes(49), 'The picture before it has no answer');
  assert.ok(trainer.shown.copied.includes(50));
});

// ---- Versions ----

const old = [[], ['W'], ['S']];
function practiced(moves = old, more = {}) {
  const trainer = new Trainer({ columns: SIDE, rows: SIDE, moves, hidden: [16], over, seed: 3 });
  Object.assign(trainer, { base: new Uint8Array(SIDE * SIDE).fill(90), steps: 500, round: 9, seconds: 60, judge: trainer.live.clone(), ...more });
  trainer.best = { net: trainer.live.clone(), average: 2, rounds: 4, lasts: 3 };
  return trainer;
}

test('new moves come behind the old ones, and the game is played as before until they are worth more', () => {
  const state = practiced().state(), more = [...old, { keys: ['W'], dx: 24, dy: 0, buttons: [] }, { keys: [], dx: 0, dy: 0, buttons: ['left'] }], wide = refitState(state, more);
  assert.deepEqual([wide.moves, wide.version, state.version], [more, 2, 1]);
  const before = Trainer.fromState(state), after = Trainer.fromState(JSON.parse(JSON.stringify(wide))), random = randomFrom(5), input = new Float32Array(SIDE * SIDE * 2);
  for (const name of ['live', 'judge']) for (let n = 0; n < 50; n++) {
    for (let i = 0; i < input.length; i++) input[i] = random() * 4 - 2;
    const one = [...before[name].forward(input)], two = [...after[name].forward(input)];
    assert.deepEqual(two.slice(0, 3), one);
    // The closest old move: W for turning while W is held, and nothing for a click.
    assert.deepEqual(two.slice(3), [one[1], one[0]]);
    assert.ok(two.indexOf(Math.max(...two)) < 3);
  }
  assert.equal(after.best.average, 2);
  // Another order keeps what belongs to each move.
  const turned = Trainer.fromState(refitState(state, [['S'], [], ['W']])), one = [...before.live.forward(input)];
  assert.deepEqual([...turned.live.forward(input)], [one[2], one[0], one[1]]);
  assert.equal(refitState(state, old), state);
});

test('going back restores the training with the model, also from files of older versions', async (t) => {
  const folder = temporary(t), games = new Games({ folder, controller }), first = practiced(), now = practiced([...old, ['Space']]);
  const base = { id: 'aim', name: 'Aim', app: 'Aim', from: 'you', keys: KEYS, columns: SIDE, rows: SIDE, end: true, restart: { keys: ['Space'] }, practiced: 90, model: now.model(), state: now.state(), moves: now.moves, score: 9 };
  await games.save({ ...base, versions: [{ model: first.model(), score: 2, lasts: 3 }] });
  await games.back('aim');
  const game = new Games({ folder, controller }).get('aim');
  assert.deepEqual([game.moves, game.state.moves, game.model.moves, game.score, game.versions], [old, old, old, 2, []]);
  const trainer = Trainer.fromState(game.state);
  assert.deepEqual([trainer.best.average, trainer.model().net], [2, game.model.net]);
  // Without any training, and in another shape, it starts from the model.
  const alone = Trainer.fromState(stateFromModel(first.model(), { ...now.state(), columns: 9 }));
  assert.deepEqual([alone.moves, alone.best, alone.model().net], [old, null, first.model().net]);
  // When the score is another number by now, the version has to show anew how good it is.
  await games.save({ ...base, counts: { box: {} }, unit: 'points', versions: [{ model: first.model(), score: 2 }] });
  await games.back('aim');
  assert.deepEqual([games.get('aim').score, games.get('aim').unit, games.get('aim').state.best], [undefined, 'points', null]);
});

// The helper for the made-up game, without a window. interrupt: the round in which the person takes over.
function helperFor(world, { interrupt } = {}) {
  const seen = { rounds: 0, moves: [], mouse: true, pieces: 0 };
  return { seen, request: async (method, fields) => {
    if (method === 'findWindows') return [{ handle: '7', title: 'Aim', app: 'Aim', area: { x: 0, y: 0, width: 600, height: 600 } }];
    if (method === 'state') return { foreground: '7' };
    if (method === 'idle') return 20_000;
    if (method === 'browsers') return [];
    if (method === 'glance') return { grid: Buffer.from(world.draw()).toString('base64'), held: null, click: null };
    if (method === 'action') { world.act({ keys: fields.action.keys, dx: 0, buttons: [] }); return true; }
    assert.equal(method, 'play');
    const { TinyNet } = require('../src/tiny-net.cjs'), net = new TinyNet(fields.net.sizes, null);
    assert.equal(net.sizes.at(-1), fields.moves.length);
    fields.net.layers.forEach((layer, i) => { for (const name of ['weights', 'biases']) { const data = Buffer.from(layer[name], 'base64'); net.layers[i][name].set(new Float32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length))); } });
    const player = new Player({ columns: SIDE, rows: SIDE, frames: fields.frames, rate: 30, moves: fields.moves, base: new Uint8Array(Buffer.from(fields.base, 'base64')), net }), grids = [world.draw()], moves = [], stop = ++seen.rounds === interrupt ? 45 : Infinity;
    seen.moves = fields.moves;
    while (moves.length < Math.min(600, stop) && !world.dead) {
      const answer = player.choose(grids.at(-1)), move = Math.random() < fields.explore ? Math.floor(Math.random() * fields.moves.length) : answer, done = fields.moves[move];
      moves.push(move);
      world.act(Array.isArray(done) ? { keys: done, dx: 0, buttons: [] } : done);
      grids.push(world.draw());
    }
    const interrupted = moves.length === stop;
    if (interrupted) seen.pieces++;
    return { ended: interrupted ? 'stopped' : world.dead ? 'over' : 'time', reason: interrupted ? 'Paused for user input.' : '', grids: Buffer.concat(grids).toString('base64'), moves: Buffer.from(moves).toString('base64') };
  } };
}
function desk(native) {
  return { ...controller, native, displays: [{ id: 'one', bounds: { x: 0, y: 0, width: 1000, height: 1000 } }], session: null, focusWindow: async () => {},
    start(source) { return this.session = { source, generation: 1, abort: new AbortController() }; }, end() { this.session = null; }, stop() { this.session?.abort.abort(); this.session = null; },
    require(session) { if (this.session !== session) throw new Error('Start an approved desktop session first.'); } };
}

test('a game practiced with keys learns the mouse from a new recording, and the old version can come back', { timeout: 60_000 }, async (t) => {
  const folder = temporary(t), world = new AimWorld(4), native = helperFor(world), games = new Games({ folder, controller: desk(native) }), trainer = practiced();
  const model = trainer.model(), history = [{ at: 60, average: 2, best: 2 }];
  await games.save({ id: 'aim', name: 'Aim', app: 'Aim', title: 'Aim', from: 'you', keys: KEYS, columns: SIDE, rows: SIDE, recorded: 50, stills: [{}], over: model.over, end: true, restart: { keys: ['Space'] }, practiced: 60, model, state: trainer.state(), moves: old, score: 0.1, random: 0, history });
  // Without the mouse nothing is added.
  const shown = new AimWorld(9), still = Array.from({ length: 1500 }, () => { const one = shown.person(), grid = Buffer.from(shown.draw()); shown.act(one); return moment({ held: one.keys, start: false, grid }, KEYS); });
  fs.writeFileSync(path.join(folder, 'aim.play'), Buffer.concat(still));
  await games.learn('aim', 0);
  let game = games.get('aim');
  assert.deepEqual([game.moves, game.versions ?? [], game.model.version], [old, [], 1]);
  fs.writeFileSync(path.join(folder, 'aim.play'), packMoments(Buffer.concat(still), new AimWorld(8).record(2500), { columns: SIDE, rows: SIDE, keys: KEYS }).data);
  await games.learn('aim', 0);
  assert.deepEqual(game.moves.slice(0, 3), old);
  assert.ok(game.moves.some((move) => move.dx) && game.moves.some((move) => move.buttons?.includes('left')), JSON.stringify(game.moves));
  assert.deepEqual([game.state.moves, game.state.version, game.model.version, game.score], [game.moves, 2, 1, 0.1]);
  assert.deepEqual([game.versions.length, game.versions[0].state.moves, game.versions[0].history], [1, old, history]);
  assert.equal(JSON.parse(games.share('aim').text).model.version, 1, 'Others can still use the version with keys');
  const practice = games.practice('aim', 1);
  setTimeout(() => games.stop(), 5000);
  await practice;
  game = new Games({ folder, controller: desk(native) }).get('aim');
  assert.ok(game.score > 0.1, 'It got ' + game.score);
  assert.deepEqual([game.model.version, game.model.moves, game.versions.length], [2, game.moves, 2]);
  readShared(games.share('aim').text);
  assert.ok(games.share('aim').about.moves.some((text) => /click/.test(text)));
  // Two steps back is the version with keys, and it practices with its own moves again.
  await games.back('aim');
  assert.equal(games.get('aim').model.version, 1);
  await games.back('aim');
  assert.deepEqual([games.get('aim').moves, games.get('aim').state.moves, games.get('aim').model.net, games.get('aim').history], [old, old, model.net, history]);
  const again = games.practice('aim', 1);
  setTimeout(() => games.stop(), 800);
  await again;
  assert.deepEqual(native.seen.moves, old);
});

test('practice beside the play goes on from the version that the person went back to', { timeout: 60_000 }, async (t) => {
  const folder = temporary(t), world = new AimWorld(4), native = helperFor(world), fake = desk(native), games = new Games({ folder, controller: fake }), first = practiced(), wide = practiced([...old, { keys: ['W'], dx: 24, dy: 0, buttons: [] }]);
  await games.save({ id: 'aim', name: 'Aim', app: 'Aim', title: 'Aim', from: 'self', keys: KEYS, columns: SIDE, rows: SIDE, over: first.model().over, end: true, restart: { keys: ['Space'] }, practiced: 60, model: wide.model(), state: wide.state(), moves: wide.moves, score: 50, versions: [{ model: first.model(), score: 40, lasts: 3 }] });
  const session = fake.start('Test'), practice = await games.practicing(games.get('aim'), session, session.abort.signal);
  t.after(() => practice.close());
  await practice.turn(1);
  assert.equal(native.seen.moves.length, 4);
  await games.back('aim');
  await practice.turn(1);
  assert.deepEqual([native.seen.moves, games.get('aim').state.moves, games.get('aim').model.moves], [old, old, old]);
});

test('a round that the person interrupted is learned from, but is neither a loss nor a score', async () => {
  const world = new AimWorld(4), native = helperFor(world, { interrupt: 1 }), trainer = practiced([[], ['W']]);
  const screen = screenGame(native, { columns: SIDE, rows: SIDE, frames: 2, rate: 30, moves: trainer.moves, over: null }, { fields: () => ({}), restart: () => world.begin() });
  const wish = { net: trainer.live, base: trainer.base, explore: 0, hold: 1, steps: 600 };
  const error = await screen.round(wish).then(() => null, (problem) => problem);
  assert.match(error.message, /Paused for user/);
  assert.deepEqual([error.piece.moves.length, error.piece.grids.length], [44, 45 * SIDE * SIDE], 'The last picture may show another window');
  const before = [error.piece], played = await screen.round(wish);
  trainer.prepare();
  const result = await trainer.playRound({ round: async () => ({ ...played, before }) }, trainer.live, 0);
  assert.equal(result.steps, played.moves.length);
  assert.equal(trainer.memory.count, 45 + played.moves.length + 1);
  assert.equal(trainer.memory.losses.length, 1);
  assert.deepEqual([trainer.memory.ends[43], trainer.memory.ends[44], trainer.steps], [0, 2, 500 + 44 + played.moves.length]);
});

test('practice waits after an interruption as before, and hands over what was seen', { timeout: 60_000 }, async (t) => {
  const folder = temporary(t), world = new AimWorld(4), native = helperFor(world, { interrupt: 1 }), fake = desk(native), games = new Games({ folder, controller: fake }), trainer = practiced();
  await games.save({ id: 'aim', name: 'Aim', app: 'Aim', title: 'Aim', keys: KEYS, columns: SIDE, rows: SIDE, over: trainer.model().over, end: true, restart: { keys: ['Space'] }, model: trainer.model(), state: trainer.state(), moves: old });
  const session = fake.start('Test'), notes = [], environment = games.environment(games.get('aim'), session, session.abort.signal, (note) => notes.push(note));
  const played = await environment.round({ net: trainer.live, base: trainer.base, explore: 0, hold: 1, steps: 600 });
  assert.deepEqual([played.before.length, played.before[0].moves.length, notes], [1, 44, ['Practicing.']]);
  assert.equal((await environment.round({ net: trainer.live, base: trainer.base, explore: 0, hold: 1, steps: 600 })).before, undefined);
});

test('a recording in which the mouse could not be followed says so', { timeout: 30_000 }, async (t) => {
  const folder = temporary(t);
  let left = 160, front = true;
  const native = { request: async (method) => {
    if (method === 'findWindows') return [{ handle: '7', title: 'Aim', app: 'Aim', area: { x: 0, y: 0, width: 600, height: 600 } }];
    if (method !== 'glance') return [];
    if (!left--) { front = false; setImmediate(() => games.stop()); }
    return { grid: Buffer.alloc(1024, left * 20).toString('base64'), held: front ? [] : null, click: null, mouse: { dx: null, dy: null, buttons: [], x: -1, y: -1, raw: false } };
  } };
  const games = new Games({ folder, controller: desk(native) });
  await games.save({ id: 'aim', name: 'Aim', app: 'Aim', title: 'Aim', from: 'you', keys: KEYS });
  await assert.rejects(games.record('aim'), /could not tell how the mouse moved/);
  assert.equal(games.view().games[0].vague, true);
  assert.equal(games.view().games[0].recorded, 5, 'The recording is kept');
});
