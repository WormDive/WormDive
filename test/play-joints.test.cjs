// Where one part of playing hands over to the next: a running play that is changed, a round that follows another, a setup that is used again, and a file
// that is read after a new start of the app.
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { Controller } = require('../src/controller.cjs');
const { GameNotes, rotation } = require('../src/game-notes.cjs');
const { GameSetups } = require('../src/game-setups.cjs');
const { PlayLearning } = require('../src/play-learning.cjs');
const { completed } = require('../src/play-plan.cjs');
const { sortedKeys } = require('../src/play-keys.cjs');
const { inWindow, onDisplay } = require('../src/play-places.cjs');
const { useless } = require('../src/playing.cjs');
const { windowsKey } = require('../src/screen-keys.cjs');

const root = path.resolve(__dirname, '..'), only = { skip: process.platform !== 'win32' }, keyFor = (key) => windowsKey(key) ?? undefined;
const area = { x: 0, y: 0, width: 1001, height: 1001 }, red = { color: '#ff0000' }, namesOf = (abilities = []) => abilities.map(({ keys, name }) => keys ?? name).sort();
const temporary = (t) => { const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-joints-')); t.after(() => fs.rmSync(folder, { recursive: true, force: true })); return folder; };

// A pretend helper in front of a game. learned: what a round tells while it runs.
function table(t, learned = {}, setups) {
  const asked = [], over = [];
  const well = { seconds: 3, looksPerSecond: 60, targetSeenPercent: 90, sinceTargetSeconds: 0, shots: 20, hits: 18, ownFigureSeenPercent: 90, onTargetPercent: 80, learned };
  const front = { foreground: '1', process: 10, own: false, title: 'Made up', app: 'made-up', here: true, bounds: area };
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
    asked.push([method, structuredClone(fields)]);
    if (method === 'playFor') return new Promise((resolve) => over.push(resolve));
    if (method === 'quit') { over.at(-1)?.({ ended: fields.why, played: well }); return true; }
    if (method === 'view') return { inside: area, words: [] };
    if (method === 'pointer') return { shown: true };
    return method === 'playing' ? well : method === 'state' ? front : method === 'controls' ? { ...front, controls: [], text: '' } : method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : ['findWindows', 'apps'].includes(method) ? [] : true;
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {}, notes: new GameNotes(path.join(temporary(t), 'n.json')), ...(setups && { setups }) });
  controller.observe = async (session) => { session.frame = { id: 'g', time: Date.now(), foreground: '1', bounds: area, data: 'later picture' }; return { text: { frameId: 'g' }, image: 'i' }; };
  const session = controller.start('Test', 'Test', 'control');
  const use = (input, data = 'first picture') => { session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: area, data }; return controller.runTool(session, 'play', { frameId: 'f', ...input }); };
  t.after(() => controller.playing(session)?.stop());
  return { controller, session, use, sent: (method) => asked.filter(([name]) => name === method).map(([, fields]) => fields) };
}

test('what was named from a picture keeps its color or its picture when only something else is changed', async (t) => {
  const place = { colorX: 500, colorY: 300 }, box = { imageX: 10, imageY: 10, imageToX: 90, imageToY: 90 };
  const task = table(t, { colors: [null, '#20c040'] });
  await task.use({ how: 'cursor', target: [box, place] });
  await task.use({ avoid: [red] }, 'second picture');
  const style = task.sent('playStyle').at(-1), [image, color] = style.targets;
  assert.equal(image.picture, 'first picture');
  assert.equal(color.color, '#20c040');
  assert.equal(color.colorX, undefined);
  assert.ok(style.targets.some(({ color: one, kind }) => one === '#ff0000' && kind === 1));
});

test('a key that stops the game and one that is used once are treated alike everywhere', (t) => {
  const list = [{ keys: 'P', does: 'pause' }, { keys: 'V', does: 'change view' }, { keys: 'Q', does: 'fireball' }], expect = (abilities, where) => {
    assert.deepEqual(namesOf(abilities), ['Q', 'V'], where);
    assert.equal(abilities.find(({ keys }) => keys === 'V').when, 'learn', where);
  };
  const said = list.map(({ keys, does }) => keys + ': ' + does), fresh = { how: 'cursor', target: [red] };
  expect(completed({ ...fresh, actions: said }, {}, keyFor).goal.abilities, 'a new play');
  expect(completed(fresh, { abilities: list }, keyFor).goal.abilities, 'known from the notes');
  expect(completed(fresh, { running: { ...fresh, abilities: list } }, keyFor).goal.abilities, 'carried over');
  expect(rotation({ controls: list.map((one) => ({ ...one, from: 'user' })) }).abilities, 'notes');
  const file = path.join(temporary(t), 's.json');
  fs.writeFileSync(file, JSON.stringify([{ id: 1, game: 'made-up', name: 'x', play: { ...fresh, abilities: list } }]));
  expect(new GameSetups(file).get(1).play.abilities, 'saved');
});

test('a running play takes no key that stops the game, and says so', async (t) => {
  const task = table(t);
  await task.use({ how: 'cursor', target: [red], actions: ['Q: fireball'] });
  const { text } = await task.use({ actions: ['P: pause', 'E: ice wall'] });
  assert.deepEqual(namesOf(task.sent('playStyle').at(-1).abilities.list), ['E', 'Q']);
  assert.match(JSON.stringify(text), /P stops the game/);
});

test('a setup of a former version has its keys put right, and a damaged one loses only what is damaged', (t) => {
  const file = path.join(temporary(t), 's.json'), one = (id, play) => ({ id, game: 'made-up', name: 'x' + id, play });
  fs.writeFileSync(file, JSON.stringify([
    one(1, { how: 'keys', keys: { left: ['A'], right: ['D'], quick: ['J', 'K', 'L'] }, target: [red], health: { x: 1, y: 1, toX: 9, toY: 9 } }), one(2, { how: 'keys', keys: { left: ['A'], quick: ['Space'] }, target: [red] }),
    null, 7, one(3, { how: 'cursor', target: [5, red], keys: 'none', abilities: [{ keys: 4 }, { keys: 'Q' }], gauges: 'x', actions: {} }), one(4, null)]));
  const setups = new GameSetups(file), first = setups.get(1).play;
  assert.deepEqual([first.keys.quick, namesOf(first.abilities), first.health], [undefined, ['J', 'K', 'L'], undefined]);
  assert.deepEqual(setups.get(2).play.keys.quick, ['Space']);
  assert.deepEqual([setups.get(3).play.target, namesOf(setups.get(3).play.abilities)], [[red], ['Q']]);
  assert.equal(setups.items.length, 3);
});

test('a place in the window is found again after it moved and after it has another size', () => {
  const bar = { x: 300, y: 200, toX: 500, toY: 220 }, before = { x: 100, y: 100, width: 801, height: 601 }, there = inWindow({ health: bar, gauges: [bar] }, before, area);
  const same = onDisplay(there.health, before, area), moved = onDisplay(there.health, { ...before, x: 150, y: 50 }, area), larger = onDisplay(there.health, { x: 0, y: 0, width: 1001, height: 1001 }, area);
  for (const [found, wanted] of [[same, bar], [moved, { x: 350, y: 150, toX: 550, toY: 170 }], [larger, { x: 250, y: 166.7, toX: 500, toY: 200 }]]) for (const name of Object.keys(wanted)) assert.ok(Math.abs(found[name] - wanted[name]) < 1, name + ': ' + JSON.stringify(found));
  assert.equal(inWindow(there, { ...before, x: 0 }, area).health, there.health, 'It is not changed a second time');
  assert.equal(onDisplay(there.health, null, area), null);
});

test('bars stay with the window for the setup and for the next round', async (t) => {
  const inside = { x: 100, y: 100, width: 801, height: 601 }, task = table(t, { inside });
  await task.use({ how: 'cursor', target: [red], actions: ['Q: fireball'], health: { x: 300, y: 200, toX: 500, toY: 220 } });
  await task.use({ prefer: 'any' });
  const { setup, request } = task.controller.playing(task.session);
  for (const { health } of [setup, request]) { assert.equal(health.of, 'window'); assert.ok(Math.abs(health.x - 250) < 1, JSON.stringify(health)); }
});

test('the bar of another opponent is not compared with the one before', () => {
  const state = (more) => ({ seconds: 20, attacks: 0, hits: 0, ownHurtPercent: 0, targetBar: 90, targetBarOf: 'one', ...more }), goal = { fire: 'tap' };
  const said = (after) => useless(state({ attacks: 30, ...after }), state(), goal);
  assert.match(said({}), /It struck 30 times/);
  assert.equal(said({ targetBar: 40 }), null, 'The same one became weaker');
  assert.match(said({ targetBar: 40, targetBarOf: 'two' }), /It struck 30 times/, 'Another one was weaker from the start');
});

test('abilities are kept in a setup, and when they are not named again', () => {
  const kit = [{ keys: 'Q', does: 'fireball' }], play = { how: 'cursor', target: [red] };
  assert.deepEqual(namesOf(completed({ ...play }, { running: { ...play, abilities: kit } }, keyFor).goal.abilities), ['Q']);
  assert.deepEqual(namesOf(completed({ ...play, abilities: kit }, {}, keyFor).goal.abilities), ['Q']);
});

test('only the damaged part of what was learned is dropped', async (t) => {
  const file = path.join(temporary(t), 'l.json'), goal = { how: 'keys', fire: 'tap', keys: { left: ['A'], right: ['D'] }, abilities: [{ keys: 'Q' }] }, front = { foreground: '1', app: 'made-up', title: 'Made up' }, window = { handle: '1', area: { x: 0, y: 0, width: 640, height: 360 } };
  const begin = () => new PlayLearning({ file, native: { request: async () => null } }).begin(front, goal, window);
  const learner = await begin();
  learner.saw({ kit: { Q: { used: 5, reach: 0.8, places: [] } }, care: 1.5 });
  learner.owner.save();
  const [good] = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const bad of [{ improver: 'x' }, { improver: { best: 3, versions: [null, 4], trial: {}, steps: { close: 1 } } }, { shots: [] }, { rounds: 'many', history: {}, mine: [null, 3], restarts: 'r' }]) {
    fs.writeFileSync(file, JSON.stringify([null, 'x', { ...good, ...bad }]));
    const again = await begin(), known = again.known();
    assert.equal(known.kit.Q.used, 5, JSON.stringify(bad));
    assert.ok(again.style(), JSON.stringify(bad));
  }
});

test('a key that the user forbids is in no list', (t) => {
  const never = ['J'], left = new Set();
  const sorted = sortedKeys({ keys: { left: ['A'], right: ['D', 'J'], quick: ['J'], reload: ['J'] }, abilities: [{ keys: 'J' }, { keys: 'J+K' }, { keys: 'K' }], never, left, how: 'keys' }, keyFor);
  assert.deepEqual([sorted.keys, namesOf(sorted.abilities), [...left].sort()], [{ left: ['A'], right: ['D'] }, ['K'], ['J', 'J+K']]);
  const { goal, notes } = completed({ how: 'cursor', target: [red], fire: 'hold', fireWith: 'J', begin: [{ press: ['J'] }] }, { never }, keyFor);
  assert.deepEqual([goal.fire, goal.fireWith, goal.begin], ['none', undefined, [{ press: ['J'] }]]);
  assert.match(notes.join(' '), /does not want J pressed/);
  assert.deepEqual(completed({ how: 'keys', keys: { left: ['A'] }, me: red, actions: ['J', 'K'] }, { never }, keyFor).goal.actions ?? [], ['K']);
  const file = path.join(temporary(t), 's.json');
  fs.writeFileSync(file, JSON.stringify([{ id: 1, game: 'made-up', name: 'x', play: { how: 'keys', keys: { left: ['A'], quick: ['J'] }, target: [red] } }]));
  assert.equal(completed(new GameSetups(file).get(1).play, { never }, keyFor).goal.keys.quick, undefined);
});

test('a key that is forbidden in the middle of a play comes up at once and is in no later round', async (t) => {
  const task = table(t);
  await task.use({ how: 'cursor', target: [red], keys: { left: ['A'], right: ['D'] }, fire: 'hold', fireWith: 'J', actions: ['Q: fireball'] });
  const play = task.controller.playing(task.session);
  await task.controller.heard(task.session, 'don’t press J');
  let style = task.sent('playStyle').at(-1);
  assert.deepEqual(style.without, ['J']);
  assert.deepEqual([play.request.fire, play.request.fireKeys, play.setup.fire], ['none', undefined, 'none']);
  await task.controller.heard(task.session, 'never use Q and D');
  style = task.sent('playStyle').at(-1);
  assert.deepEqual([style.without, style.abilities], [['D'], { buttons: [], list: [] }]);
  assert.deepEqual([play.request.abilities, play.request.left, play.request.right ?? []], [undefined, ['A'], []]);
  assert.equal(task.sent('playFor').length, 1, 'It went on without a break');
  assert.ok(!play.stopped);
});

const world = {};
test.before(() => {
  if (only.skip) return;
  world.folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-joints-')); world.program = path.join(world.folder, 'world.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + world.program, ...['native/Pilot.cs', 'native/Referee.cs', 'native/Tactics.cs', 'native/Actions.cs', 'native/Kit.cs', 'native/Ground.cs', 'test/fixtures/ground-world.cs'].map((file) => path.join(root, file))], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
});
test.after(() => { if (world.folder) fs.rmSync(world.folder, { recursive: true, force: true }); });
const run = (mode, input) => new Promise((resolve, reject) => {
  const child = spawn(world.program, [mode]);
  let out = '', wrong = '';
  child.stdout.on('data', (data) => { out += data; }); child.stderr.on('data', (data) => { wrong += data; });
  child.on('close', () => { try { resolve(JSON.parse(out)); } catch { reject(new Error(wrong || out)); } });
  child.stdin.end(JSON.stringify(input));
});

// The same 20 minutes in many short rounds. Only what is kept goes from one to the next. Part of it is luck, so several games are counted.
for (const seconds of [8, 15]) test('rounds of ' + seconds + ' seconds teach when a key helps', only, async (t) => {
  const games = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(async (seed) => {
    const kept = {}, pressed = [0, 0, 0, 0];
    let on, found;
    for (let i = 0; i * seconds < 1200; i++) {
      const { pressed: now, late, fits, hidden, low, stuck, foundOut, world: after, ...learned } = await run('learn', { ...kept, world: on, seed: seed * 1000 + i, seconds });
      now.forEach((count, key) => { pressed[key] += count; });
      for (const [name, value] of Object.entries(learned)) if (value !== null && value !== undefined) kept[name] = value;
      on = after; found = foundOut;
    }
    const said = seed + ': ' + pressed.join() + ' ' + JSON.stringify(found);
    t.diagnostic(said);
    return { low: found?.some((one) => /^1: .*health is low/.test(one)), stuck: found?.some((one) => /^2: .*stuck/.test(one)), harm: found?.some((one) => one.startsWith('4:')), pressed };
  }));
  const count = (name) => games.filter((one) => one[name]).length, sum = (key) => games.reduce((all, { pressed }) => all + pressed[key], 0);
  assert.ok(count('low') >= 6 && count('stuck') >= 6 && count('harm') <= 1, JSON.stringify(games));
  // Those that help are used, and the one that harms is hardly tried.
  assert.ok(sum(3) < sum(0) / 3, JSON.stringify(games));
});

test('what native reads from a damaged file does not end the round', only, async () => {
  for (const bad of [{ care: 'much' }, { kit: { Q: { places: [5] } } }, { kit: { Q: { used: 'x' } } }, { moments: { 1: { low: ['a', 1] }, '|usually': { '*': 5 } } }, { leap: { up: 'x' }, jump: { air: [] }, fight: { clear: {}, dodges: [null, 3] } }]) assert.ok((await run('round', { ...bad, ability: 'Q' })).began, JSON.stringify(bad));
});

// A real window is needed for the rest, so only the wiring is checked. test/fingers.test.cjs has what happens to the keys.
test('a key that is forbidden is taken out of a running play at once', () => {
  const skills = fs.readFileSync(path.join(root, 'native', 'Skills.cs'), 'utf8');
  assert.match(skills, /asked\.ContainsKey\("without"\)/);
  assert.match(skills, /Fingers\.Up\(rule, true\)/);
});
