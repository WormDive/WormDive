const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Games, GameStore, readShared, movesFrom, stillPictures, endOf, playParts, moment, moments, gridFor, sha256 } = require('../src/games.cjs');
const { Trainer, KEYS } = require('../src/trainer.cjs');

const KEY = ['Left', 'Right', 'Space'];
const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-games-'));
const controller = { displays: [], display: 'one', native: { request: async () => [] }, protectedWindows: () => [] };

// Eight by eight cells: a ball falls, then a bright box in the middle says that the round is over.
function played(rounds = 3) {
  const data = [], add = (grid, held, click) => data.push(moment({ held, click, start: !data.length, grid: Buffer.from(grid) }, KEY));
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < 60; i++) { const grid = new Uint8Array(64).fill(20); grid[(i % 8) * 8 + (round * 3 + i) % 8] = 220; add(grid, i % 3 ? ['Left'] : ['Right']); }
    const end = new Uint8Array(64).fill(20);
    for (const y of [3, 4]) for (let x = 2; x < 6; x++) end[y * 8 + x] = 180;
    // The corner shows the score, which is another one each time.
    end[0] = 60 * round;
    for (let i = 0; i < 20; i++) add(end, i < 3 ? ['Left'] : i > 17 ? ['Space'] : []);
  }
  return Buffer.concat(data);
}

function trained() {
  const trainer = new Trainer({ columns: 8, rows: 8, frames: 2, moves: [[], ['Left'], ['Right']], hidden: [8], over: { x: 0, y: 0, width: 2, height: 2, look: new Uint8Array(4).fill(200), tolerance: 5 } });
  trainer.base = new Uint8Array(64).fill(20);
  return trainer.model();
}
const file = (more) => JSON.stringify({ format: 'wormdive-game', version: 1, name: 'Falling ball', app: 'Ball', authors: [{ name: 'Sam', github: 'sam-1' }], made: '2026-12-01', score: 12.5, minutes: 9, restart: { keys: ['Space'] }, model: trained(), ...more });

test('a recording is read back as it was written', () => {
  const [first] = moments(moment({ held: ['Left', 'Space'], click: { x: 1000, y: 7 }, start: true, grid: Buffer.alloc(64, 9) }, KEY), 64);
  assert.deepEqual([first.mask, first.click, first.start, first.grid[63]], [5, { x: 1000, y: 7 }, true, 9]);
});

test('the end of a round, the part of the picture that shows it, and the key that goes on are found', () => {
  const all = moments(played(), 64), [still, ...others] = stillPictures(all);
  assert.equal(others.length, 0);
  assert.equal(still.times, 3);
  // Left was still held from playing, so it is Space that goes on.
  assert.deepEqual(still.restarts, Array(3).fill({ mask: 4 }));
  const { x, y, width, height, tolerance } = endOf(still, all, 8, 8);
  assert.deepEqual([x, y, width, height], [2, 3, 4, 2]);
  assert.ok(tolerance >= 2);
});

test('the last moments before a loss and the key that goes on are not copied', () => {
  const all = moments(played(1), 64), good = playParts(all, (grid) => grid[3 * 8 + 2] === 180);
  assert.deepEqual([good[0], good[23], good[24], good[59], good[60], good[79]], [1, 1, -1, -1, 0, 0]);
  const next = [...all, ...[0, 4, 4, 1, 1].map((mask) => ({ ...all[0], start: false, mask }))];
  assert.deepEqual(playParts(next, (grid) => grid[3 * 8 + 2] === 180, 4).slice(-5), [0, 0, 0, 1, 1]);
});

test('a small thing that keeps moving is not taken for a picture that stands still', () => {
  const data = [];
  for (let i = 0; i < 200; i++) { const grid = Buffer.alloc(1024, 40); grid[(i * 2 % 31) * 32 + 9] = 200; data.push(moment({ held: ['Left'], start: !i, grid }, KEY)); }
  assert.deepEqual(stillPictures(moments(Buffer.concat(data), 1024)), []);
});

test('moves are those the person used, and rare overlaps count as the closest one', () => {
  const masks = [...Array(500).fill(1), ...Array(500).fill(2), ...Array(200).fill(0), 3, 5];
  const { moves, numbers } = movesFrom(masks, KEY);
  assert.deepEqual(moves, [[], ['Left'], ['Right']]);
  assert.equal(numbers.at(-1), 1);
  assert.throws(() => movesFrom(Array(200).fill(0), KEY), /No keys/);
});

test('the grid keeps the shape of the window', () => {
  assert.deepEqual(gridFor({ width: 1920, height: 1080 }), { columns: 32, rows: 18 });
  assert.deepEqual(gridFor({ width: 600, height: 600 }), { columns: 32, rows: 32 });
  assert.deepEqual(gridFor({ width: 200, height: 2000 }), { columns: 12, rows: 32 });
});

test('a shared file holds only what it may, and everything else is refused', () => {
  assert.equal(readShared(file()).name, 'Falling ball');
  for (const more of [{ note: 'hello' }, { restart: { keys: ['LWin'] } }, { restart: { keys: ['Menu', 'Tab'] } }, { name: 'a\u202eb' }, { score: -1 }, { model: { ...trained(), moves: [[], ['LWin'], ['Left']] } }, { model: { ...trained(), run: 'x' } }, { version: 2 }])
    assert.throws(() => readShared(file(more)), JSON.stringify(more).slice(0, 60));
  assert.throws(() => readShared('x'.repeat(3e6)), /too large/);
  assert.ok(!KEYS.has('LWin'));
});

test('sharing leaves out recordings, window titles, and training data', async () => {
  const folder = temporary(), games = new Games({ folder, controller });
  await games.save({ id: 'ball', name: 'Ball', app: 'Ball', title: 'Ball - my private notes', from: 'you', keys: KEY, model: trained(), score: 3, practiced: 600, restart: null, state: { secret: 1 }, stills: [{ picture: 'private' }] });
  const { text } = games.share('ball');
  assert.ok(!/private|secret|title|stills/.test(text));
  assert.deepEqual(Object.keys(JSON.parse(text)), ['format', 'version', 'name', 'app', 'authors', 'made', 'score', 'minutes', 'restart', 'model']);
  readShared(text);
  assert.deepEqual(JSON.parse(text).authors, [], 'Nobody is named without being asked');
  await games.save({ ...games.get('ball'), authors: [{ name: 'Kim' }] });
  assert.deepEqual(games.share('ball').about.authors, [{ name: 'Kim' }]);
  assert.deepEqual(JSON.parse(games.share('ball', []).text).authors, []);
  // A new start of the app finds it again.
  assert.equal(new Games({ folder, controller }).get('ball').score, 3);
  fs.rmSync(folder, { recursive: true });
});

test('shared games are checked, kept up to date, and never replace what the person trained', async () => {
  const folder = temporary(), files = new Map();
  const publish = (id, text, { score, wrong } = {}) => {
    files.set('/' + id + '.json', text);
    files.set('/catalog.json', JSON.stringify({ games: [{ id, name: 'Falling ball', app: 'Ball', authors: [{ name: 'Sam', github: 'sam-1' }], made: '2026-12-01', score, minutes: 9, size: Buffer.byteLength(text), sha256: wrong ? sha256('x') : sha256(text) }, { id: '../evil' }] }));
  };
  const fetcher = async (address) => { const text = files.get(new URL(address).pathname); return text === undefined ? new Response('', { status: 404 }) : new Response(text); };
  const store = new GameStore({ source: 'https://example.test/catalog.json', fetcher }), games = new Games({ folder, controller, store });
  publish('ball', file(), { score: 12.5, wrong: true });
  await store.check(games, true);
  assert.deepEqual(games.view().shared.games.map(({ id }) => id), ['ball']);
  await assert.rejects(store.get(games, 'ball'), /does not match/);
  publish('ball', file(), { score: 12.5 });
  await store.check(games, true);
  await store.get(games, 'ball');
  assert.equal(games.get('ball').score, 12.5);
  assert.deepEqual([games.view().games[0].authors, games.view().games[0].made], [[{ name: 'Sam', github: 'sam-1' }], '2026-12-01']);
  publish('ball', file({ score: 30 }), { score: 30 });
  await store.check(games, true);
  assert.equal(games.get('ball').score, 30);
  assert.equal(games.get('ball').versions.length, 1);
  games.get('ball').from = 'you';
  publish('ball', file({ score: 99 }), { score: 99 });
  await store.check(games, true);
  assert.equal(games.get('ball').score, 30);
  fs.rmSync(folder, { recursive: true });
});

test('a game is asked for by its name, or by being in front', async () => {
  const folder = temporary();
  const native = { request: async (method) => method === 'findWindows' ? [{ handle: '7', title: 'Ball', app: 'Ball' }] : method === 'state' ? { foreground: '7' } : [] };
  const games = new Games({ folder, controller: { ...controller, native } });
  await games.save({ id: 'ball', name: 'Falling Ball', app: 'Ball', title: 'Ball', from: 'you', keys: KEY, model: trained(), score: 3 });
  assert.deepEqual(await games.spoken('Play falling ball.'), { id: 'ball', what: 'play', minutes: 5 });
  assert.deepEqual(await games.spoken('practice falling ball for 30 minutes'), { id: 'ball', what: 'practice', minutes: 30 });
  assert.equal((await games.spoken('play this game for me')).what, 'play');
  for (const other of ['play', 'play some music', 'play the next song', 'practice my speech']) assert.equal(await games.spoken(other), null, other);
  fs.rmSync(folder, { recursive: true });
});

// A small game behind a stand-in for the helper: a dot has to be caught at the bottom, and a miss shows a bright box until Space.
function simulated() {
  const state = { ball: 3, y: 0, paddle: 4, over: false, held: [], front: '7', interrupt: 0, rounds: 0, pressed: [], random: 1 };
  const next = () => (state.random = state.random * 16807 % 2147483647) / 2147483647;
  const grid = () => {
    const all = Buffer.alloc(144, 20);
    if (state.over) { for (let y = 4; y < 8; y++) for (let x = 3; x < 9; x++) all[y * 12 + x] = 200; return all; }
    all[Math.min(10, state.y) * 12 + state.ball] = 240;
    for (const x of [-1, 0, 1]) if (state.paddle + x >= 0 && state.paddle + x < 12) all[11 * 12 + state.paddle + x] = 160;
    return all;
  };
  const tick = (keys) => {
    if (state.over) { if (keys.includes('Space')) Object.assign(state, { over: false, y: 0, ball: Math.floor(next() * 12) }); return; }
    state.paddle = Math.max(0, Math.min(11, state.paddle + (keys.includes('Right') ? 1 : 0) - (keys.includes('Left') ? 1 : 0)));
    if (++state.y > 10) { if (Math.abs(state.ball - state.paddle) > 1) state.over = true; else Object.assign(state, { y: 0, ball: Math.floor(next() * 12) }); }
  };
  const native = { request: async (method, fields) => {
    if (method === 'findWindows') return [{ handle: '7', title: 'Dots', app: 'Dots', area: { x: 0, y: 0, width: 600, height: 600 } }];
    if (method === 'state') return { foreground: state.front };
    if (method === 'idle') return 20_000;
    if (method === 'browsers') return [];
    if (method === 'glance') return { grid: grid().toString('base64'), held: null, click: null };
    if (method === 'action') { state.pressed.push(fields.action.keys); tick(fields.action.keys); return true; }
    assert.equal(method, 'play');
    if (state.interrupt && ++state.rounds === state.interrupt) throw new Error('Paused for user input. Wait for the user, then observe again.');
    const { TinyNet } = require('../src/tiny-net.cjs'), { Player } = require('../src/trainer.cjs');
    const cells = 144, net = new TinyNet(fields.net.sizes, Math.random);
    fields.net.layers.forEach(({ weights, biases }, i) => { for (const [name, text] of [['weights', weights], ['biases', biases]]) { const data = Buffer.from(text, 'base64'); net.layers[i][name].set(new Float32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length))); } });
    const player = new Player({ columns: 12, rows: 12, frames: fields.frames, rate: 30, moves: fields.moves, base: new Uint8Array(Buffer.from(fields.base, 'base64')), net });
    const grids = [], moves = [];
    for (let i = 0; i < Math.min(600, fields.duration * 30 / 1000) && !state.over; i++) {
      const now = new Uint8Array(grid()), chosen = player.choose(now), move = Math.random() < fields.explore ? Math.floor(Math.random() * fields.moves.length) : typeof chosen === 'number' ? chosen : chosen.move ?? fields.moves.indexOf(chosen);
      grids.push(now); moves.push(move); tick(fields.moves[move]);
    }
    grids.push(new Uint8Array(grid()));
    assert.equal(grids[0].length, cells);
    return { ended: state.over ? 'over' : 'time', grids: Buffer.concat(grids).toString('base64'), moves: Buffer.from(moves).toString('base64') };
  } };
  return { state, native, grid, tick };
}

test('watched play is learned, practice waits for the person, and the best version is kept and can be played', { timeout: 60_000 }, async () => {
  const folder = temporary(), world = simulated(), { state } = world, keys = ['Left', 'Right', 'Space'];
  const abort = () => new AbortController();
  const fake = { ...controller, native: world.native, displays: [{ id: 'one', bounds: { x: 0, y: 0, width: 1000, height: 1000 } }], session: null, focusWindow: async () => {},
    start(source) { return this.session = { source, generation: 1, abort: abort() }; }, end() { this.session = null; }, stop() { this.session?.abort.abort(); this.session = null; },
    require(session) { if (this.session !== session) throw new Error('Start an approved desktop session first.'); } };
  const games = new Games({ folder, controller: fake });
  // A person who catches a few and then misses.
  const parts = [];
  let left = 4;
  for (let i = 0; i < 2600; i++) {
    let held = [];
    if (state.over) held = i % 25 === 0 ? ['Space'] : [];
    else { const far = state.ball - state.paddle; if (state.y === 10) left--; held = left < 0 ? [far > 0 ? 'Left' : 'Right'] : far > 0 ? ['Right'] : far < 0 ? ['Left'] : []; if (state.over || held.length === 0) held = []; }
    parts.push(moment({ held, start: !i, grid: world.grid() }, keys));
    const was = state.over;
    world.tick(held);
    if (was && !state.over) left = 4;
  }
  await games.save({ id: 'dots', name: 'Dots', app: 'Dots', title: 'Dots', from: 'you', keys, columns: 12, rows: 12, recorded: 86, stills: [{}] });
  fs.writeFileSync(path.join(folder, 'dots.play'), Buffer.concat(parts));
  await games.learn('dots', 0);
  const game = games.get('dots');
  assert.deepEqual([game.restart, game.end, game.moves.length], [{ keys: ['Space'] }, true, 3]);
  assert.ok(game.copied.right > game.copied.guess, JSON.stringify(game.copied));
  // The person takes over in one round and is somewhere else for a moment.
  state.interrupt = 6;
  const notes = new Set();
  games.onChange = () => {
    const note = games.view().running?.note;
    notes.add(note);
    if (state.rounds === state.interrupt && state.front === '7' && ![...notes].some((said) => said?.startsWith('Waiting'))) state.front = '9';
    if (note?.startsWith('Waiting')) setTimeout(() => { state.front = '7'; }, 50);
  };
  const original = world.native.request;
  world.native.request = async (method, fields) => { try { return await original(method, fields); } catch (error) { if (/Paused/.test(error.message)) state.front = '9'; throw error; } };
  const practice = games.practice('dots', 1);
  setTimeout(() => games.stop(), 6000);
  await practice;
  assert.ok([...notes].some((note) => note?.startsWith('Waiting')), 'It waited for the person');
  assert.ok(game.score > 0 && game.random >= 0 && game.practiced >= 0 && game.history.length > 3);
  assert.ok(game.score > game.random, game.score + ' s against ' + game.random + ' s with random keys');
  assert.ok(state.pressed.every((names) => names.join() === 'Space'));
  assert.equal(fake.session, null);
  assert.equal(games.running, null);
  // It goes on another day, from the file.
  const again = new Games({ folder, controller: fake }), more = again.practice('dots', 1);
  setTimeout(() => again.stop(), 1500);
  await more;
  assert.ok(again.get('dots').score >= game.score || again.get('dots').score > game.random);
  readShared(again.share('dots').text);
  fs.rmSync(folder, { recursive: true });
});

test('its own rounds teach a small player, which gets better by playing and is only used once it is better', { timeout: 60_000 }, async () => {
  const { PlayLearning } = require('../src/play-learning.cjs');
  const folder = temporary(), world = simulated(), { state } = world, keys = ['Left', 'Right', 'Space', 'Return'];
  const fake = { ...controller, native: world.native, displays: [{ id: 'one', bounds: { x: 0, y: 0, width: 1000, height: 1000 } }], session: { source: 'Test', generation: 1, abort: new AbortController() }, require() {} };
  const games = new Games({ folder, controller: fake }), [window] = await world.native.request('findWindows');
  // It goes for the ball, but reacts too late now and then.
  const parts = [], ends = [], shape = games.shapeFor(window, fake.session);
  assert.deepEqual([shape.shape, shape.fields.foreground], [{ columns: 32, rows: 32 }, '7']);
  let wait = 0;
  for (let i = 0, late = 0; i < 3200; i++) {
    let held = [];
    if (state.over) held = ++wait > 30 ? ['Space'] : [];
    else { wait = 0; if (state.y === 0) late = i % 5 === 0 ? 12 : 0; const far = state.ball - state.paddle; held = late-- > 0 || !far ? [] : [far > 0 ? 'Right' : 'Left']; }
    parts.push(moment({ held, start: !i, grid: world.grid() }, keys));
    const was = state.over;
    world.tick(held);
    if (!was && state.over) ends.push(parts.length);
  }
  assert.ok(ends.length >= 3);
  // Rounds that end without any sign cannot be learned, and leave nothing behind.
  await assert.rejects(games.fromPlay({ window, shape: { columns: 12, rows: 12 }, keys, parts: parts.slice(0, ends[0] - 1), ends: [], words: [] }));
  assert.equal(games.items.size, 0);
  const game = await games.fromPlay({ window, shape: { columns: 12, rows: 12 }, keys, parts, ends, words: [], restart: null });
  assert.deepEqual([game.from, game.restart, game.end, !!game.model], ['self', { keys: ['Space'] }, true, true]);
  // The learned player has its turns, and gets better without being asked to.
  const stop = new AbortController(), practice = await games.practicing(game, fake.session, stop.signal);
  const turn = await practice.turn(6);
  assert.deepEqual([turn.over, game.score > 0, game.history.length], [true, true, 1]);
  await practice.close();
  const learning = new PlayLearning({ file: path.join(folder, 'x', 'learning.json'), native: world.native, games });
  learning.items = [{ key: 'dots|keys|left,right', id: 1, name: 'Dots', game: game.id, improver: { best: {}, tries: 0 } }];
  const learner = await learning.begin({ foreground: '7', app: 'Dots', title: 'Dots' }, { how: 'keys', fire: 'none', keys: { left: ['Left'], right: ['Right'] }, avoid: [] });
  assert.equal(learner.game, game);
  assert.equal(learner.who(false), 'goal', 'Nobody knows yet how long the goal lasts');
  learner.mine = [1, 2, 3].map(() => ({ seconds: game.score * 3, points: null }));
  assert.equal(learner.who(true), 'goal');
  assert.deepEqual([1, 2, 3, 4].map(() => learner.who(false)), ['goal', 'goal', 'learned', 'goal']);
  learner.mine = [1, 2, 3].map(() => ({ seconds: game.score / 3, points: null }));
  assert.equal(learner.who(true), 'learned');
  assert.match(learner.told().text, /learned player/);
  // Two turns that failed are enough. The other way to play goes on.
  learner.failed(new Error('It did not start.'));
  assert.equal(learner.who(true), 'learned');
  learner.failed(new Error('It did not start.'));
  assert.equal(learner.who(true), 'goal');
  // One round only, as well as it can
  await games.restart(game, fake.session, stop.signal, { columns: 12, rows: 12, over: null }, null);
  Object.assign(state, { over: false, y: 0 });
  assert.equal((await learner.play(fake.session, stop.signal, true)).seconds >= 0, true);
  stop.abort();
  fs.rmSync(folder, { recursive: true });
});
