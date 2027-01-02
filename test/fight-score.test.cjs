const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { GameNotes, rotation } = require('../src/game-notes.cjs');
const { PlayLearning, weakestOf, wordsOf } = require('../src/play-learning.cjs');
const { Playing, combinesNothing, inVain, playSummary, trouble, useless, wayOf } = require('../src/playing.cjs');

const front = { app: 'A made-up game', title: 'One', foreground: '1' }, window = { handle: '1', area: { x: 0, y: 0, width: 800, height: 600 } };
const goal = { how: 'keys', fire: 'tap', fireWith: 'X', keys: { left: ['A'], right: ['D'] }, abilities: [{ name: 'C', keys: 'C', when: 'close' }] };
const folderFor = (t) => { const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-fight-')); t.after(() => fs.rmSync(folder, { recursive: true, force: true })); return folder; };
const ownerIn = (folder) => new PlayLearning({ file: path.join(folder, 'play.json'), native: { request: async () => null } });
async function learnerFor(t, given = goal, shows) {
  const learner = await ownerIn(folderFor(t)).begin(front, given, window);
  if (shows) learner.saved.shows = shows;
  return learner;
}
const stretch = (learner, to, seconds = 30, lost = false) => { learner.points = () => null; return learner.worth({ tick: 0 }, { tick: seconds * 30, ...to }, lost); };
const nobody = { landed: null, taken: null, downs: null, foughtSeconds: null };

test('a fight is scored by who was hit, and hopping around for long is worth next to nothing', async (t) => {
  const learner = await learnerFor(t);
  learner.notices({ landed: 1, taken: 0, downs: 0 }, null);
  assert.equal(learner.saved.shows.bout, true);
  const score = (to, seconds) => stretch(learner, { struck: 20, landed: 0, taken: 0, downs: 0, foughtSeconds: 25, abilities: [{ name: 'C', used: 9, gained: 7 }], ...to }, seconds);
  const hops = score({}, 40), hits = score({ landed: 3 }), beaten = score({ landed: 3, taken: 6 }), wins = score({ landed: 3, downs: 1 });
  assert.ok(wins.score > hits.score && hits.score > beaten.score && beaten.score > hops.score, JSON.stringify([wins, hits, beaten, hops].map((one) => one.score)));
  assert.equal(hits.unit, 'bout-taken-rounds');
  assert.deepEqual([hits.score, wins.score], [3, 6]);
  // The opponent was not there, so no hits say nothing.
  assert.equal(score({ foughtSeconds: 1 }), null);
  // Also not when the page of a menu ended as a round that was lost
  assert.equal(learner.worth({ tick: 0 }, { tick: 300, landed: 0, taken: 0, downs: 0, foughtSeconds: 0 }, 0.5), null);
  assert.equal(wordsOf(hits.unit), 'hits landed a round, less for losses');
  assert.match(weakestOf([{ taken: 8, gain: 1 }]), /^getting hit, 8 times/);
});

test('until hits were seen, a fight goes by its strikes, and only dodging or running by time', async (t) => {
  const fights = await learnerFor(t, { ...goal, fire: 'none' }), dodges = await learnerFor(t, { ...goal, fire: 'none', abilities: [{ name: 'V', keys: 'V', when: 'danger' }] });
  assert.match(stretch(fights, { struck: 4, ...nobody }).unit, /^strikes/);
  assert.ok(stretch(fights, { struck: 4 }, 10).score > stretch(fights, { struck: 0 }, 40).score);
  assert.match(stretch(dodges, { struck: 0, ...nobody }).unit, /^seconds/);
  assert.match(stretch(await learnerFor(t, { how: 'keys', fire: 'none', runs: true, keys: {} }), { struck: null }).unit, /^seconds/);
  // Once the game has shown hits, a play that is no fight is still not scored by them.
  assert.match(stretch(await learnerFor(t, goal, { bout: true }), { struck: 4, ...nobody }).unit, /^strikes/);
});

test('scores in seconds from before are not compared with hits', async (t) => {
  const learner = await learnerFor(t, { ...goal, health: {} }, { bout: true });
  Object.assign(learner.improver, { unit: 'seconds-rounds', now: 40, first: 38, recent: [40, 40] });
  learner.saved.history = [40, 40];
  learner.points = () => null; learner.change = learner.wait = async () => {};
  for (let i = 1; i < 4; i++) await learner.scored({ tick: 0 }, { tick: 600, landed: i * 3, taken: 1, downs: 0, foughtSeconds: 20 }, false);
  assert.match(learner.improver.unit, /^bout-/);
  assert.ok(!(learner.improver.now > 20) && !learner.saved.history.includes(40));
  // One hit and nine are the same exercise, so the comparison goes on.
  assert.ok(learner.improver.recent.length + (learner.improver.trial?.after.length ?? 0) >= 2);
});

test('what a key was seen to do is noted, and what anybody said about it stays', (t) => {
  const file = path.join(folderFor(t), 'notes.json'), notes = new GameNotes(file);
  notes.learn(front, { move: { left: 'A', right: 'D', up: 'W' }, controls: [{ keys: 'X', does: 'heavy attack' }] });
  const list = [{ keys: 'X', uses: 9, ahead: 0, up: 0, hits: 4 }, { keys: 'down+C', uses: 6, ahead: 0.1, up: 0, hits: 3 }, { keys: 'V', uses: 5, ahead: 0, up: 2.1, hits: null }, { keys: 'B', uses: 8, ahead: 1.5, up: 0, hits: null }, { keys: 'N', uses: 8, ahead: -1.5, up: 0, hits: null },
    { keys: 'W', uses: 20, ahead: 0, up: 3, hits: null }, { keys: 'M', uses: 2, ahead: 3, up: 0, hits: null }, { keys: 'J', uses: 9, ahead: 0, up: 0, hits: 0 }, { keys: null, uses: 9 }, null];
  notes.saw(front, list, 'one');
  const of = (keys) => notes.of(front).controls.find((one) => one.keys === keys);
  assert.deepEqual(['X', 'Down+C', 'V', 'B', 'N'].map((keys) => [of(keys).does, of(keys).from]), [['heavy attack', 'ai'], ['hits', 'seen'], ['jumps up', 'seen'], ['moves it forward', 'seen'], ['moves it back', 'seen']]);
  // The keys that walk, too few uses, and what shows nothing get no line.
  assert.deepEqual(['W', 'M', 'J'].map(of), [undefined, undefined, undefined]);
  assert.ok(notes.told(front).controls.includes('X: heavy attack; seen: hit 4 of 9'));
  // The same round again is not counted twice, and the next one is added.
  notes.saw(front, [{ ...list[0], uses: 10, hits: 5 }], 'one');
  assert.deepEqual([of('X').measured.uses, of('X').measured.hits], [10, 5]);
  notes.saw(front, [{ ...list[0], uses: 10, hits: 1 }], 'two');
  assert.deepEqual([of('X').measured.uses, of('X').measured.hits], [20, 6]);
  // Said later, it counts more, and what was measured stays.
  notes.learn(front, { controls: [{ keys: 'down+C', does: 'low sweep' }] }, 'screen');
  assert.deepEqual([of('Down+C').does, of('Down+C').measured.hits], ['low sweep', 3]);
  notes.saw(front, [{ ...list[1], uses: 8 }], 'three');
  assert.equal(of('Down+C').does, 'low sweep');
  assert.deepEqual(new GameNotes(file).of(front), notes.of(front));
  // A combination that hits is played again.
  notes.saw(front, [{ keys: 'C C X', uses: 6, ahead: 0, up: 1, hits: 4 }], 'four');
  assert.equal(rotation(notes.of(front)).abilities.find(({ keys }) => keys === 'C C X').when, 'close');
});

test('a damaged measurement in a file costs only itself', (t) => {
  const file = path.join(folderFor(t), 'notes.json');
  fs.writeFileSync(file, JSON.stringify([{ id: 1, format: 3, game: 'one', name: 'One', controls: [{ keys: 'X', does: 'kick', from: 'ai', measured: { uses: 'many' } }, { keys: 'C', does: 'hits', from: 'seen', measured: { uses: 9, ahead: 1e9, up: null, hits: 40 } }] }]));
  const [x, c] = new GameNotes(file).items[0].controls;
  assert.deepEqual([x.measured, x.does, c.from, c.measured], [undefined, 'kick', 'seen', { uses: 9, ahead: 9, up: 0, hits: 9 }]);
});

const before = { seconds: 20, struck: 10, landed: 2, taken: 1, downs: 0, falls: 0, foughtSeconds: 15 }, after = (more) => ({ ...before, seconds: 35, struck: 30, foughtSeconds: 30, ...more });

test('in a fight it is told when nothing lands or more is taken than given', () => {
  assert.match(useless(after(), before, goal), /struck 20 times.*hit nobody.*own one.*target/);
  assert.match(useless(after({ struck: 11 }), before, goal), /hardly attacked/);
  assert.match(useless(after({ landed: 3, taken: 5, falls: 1 }), before, goal), /hit or fell 5 times, and landed 1 /);
  for (const fine of [after({ landed: 4 }), after({ downs: 1 }), after({ landed: 5, taken: 4 }), after({ foughtSeconds: 16 }), after({ struck: 15 }), after(nobody)]) assert.equal(useless(fine, before, goal), null, JSON.stringify(fine));
  // Who only dodges is not asked to attack.
  assert.equal(useless(after({ struck: 10 }), before, { how: 'keys', fire: 'none', abilities: [{ keys: 'V', when: 'danger' }] }), null);
  assert.match(trouble({ seconds: 20 }, { how: 'keys', runs: true }), /walks freely, leave runs out/);
});

// A fight without a game. rounds: what the last look at each of them shows.
const playing = (states) => { let at = 0; return new Playing({ pace: 5, native: { request: async (method) => method === 'playing' ? states(at++) : true }, allowed: new Set(), run: new Promise(() => {}), goal: { ...goal } }); };

test('two different ways that did not help lead to what skilled players do, and what was tried is told', { timeout: 20_000 }, async () => {
  const play = playing((at) => ({ ...before, seconds: at + 30, struck: at * 2, foughtSeconds: at, targetSeenPercent: 100, sinceTargetSeconds: 0 }));
  Object.assign(play, { setup: { ...goal, target: [{ object: 'the red one' }] }, learner: { triedBefore: () => 'Tried already: something.' } });
  const first = await play.guard();
  assert.match(first.warning, /hit nobody.*Tried already: something/);
  assert.doesNotMatch(first.warning, /web_search/);
  play.askedAt = 0;
  assert.doesNotMatch((await play.guard()).warning, /web_search/);
  play.askedAt = 0; play.setup = { ...play.setup, abilities: [{ keys: 'V' }] };
  assert.match((await play.guard()).warning, /web_search.*“down\+C” or “C C X”/);
  // No more than three times in one play, because each one costs the user money.
  assert.equal(play.asks, 3);
});

test('a fight with single keys only asks once for the combinations of skilled players', () => {
  const single = [{ keys: 'X', when: 'close' }, { keys: 'Z', when: 'danger' }];
  assert.ok(combinesNothing({ how: 'keys', abilities: single }, {}));
  assert.ok(!combinesNothing({ how: 'keys', abilities: single }, { askedMoves: true }));
  for (const keys of ['down+C', 'C C X']) assert.ok(!combinesNothing({ how: 'keys', abilities: [...single, { keys, when: 'close' }] }, {}), keys);
  // No fight, no keys to strike with, or another way to play
  for (const goal of [{ how: 'keys' }, { how: 'keys', abilities: [{ keys: 'Z', when: 'danger' }] }, { how: 'camera', abilities: single }]) assert.ok(!combinesNothing(goal, {}));
});

test('three whole rounds that go badly in a row are told, two are not', { timeout: 20_000 }, async () => {
  const play = playing(() => ({ ...before, seconds: 5, landed: 1, taken: 4, targetSeenPercent: 100, sinceTargetSeconds: 0 }));
  const round = async (landed) => { play.again(); play.judges({ landed, taken: 4, downs: 0, falls: 0 }); };
  for (const landed of [1, 1, 9, 1, 1]) await round(landed);
  play.again(); play.judges({ landed: 0, taken: 0, downs: 0 });
  assert.equal(play.lostInRow, 2);
  play.judges({ landed: 0, taken: 5, downs: 0 });
  play.again();
  assert.match((await play.guard()).warning, /each of the last 3 rounds/);
  assert.equal(play.lostInRow, 0);
});

test('the ways that were tried are kept with how they went, and a damaged list is put right', async (t) => {
  const folder = folderFor(t), learner = await ownerIn(folder).begin(front, goal, window), { saved } = learner;
  const play = (way, landed, taken) => { learner.goes({ tick: 0, landed: 0, taken: 0, downs: 0 }, null); learner.goes({ tick: 300, landed, taken, downs: 0 }, { tick: 0, landed: 0, taken: 0, downs: 0 }); learner.goes({ tick: 600, landed: 1, taken: 0, downs: 0 }, { tick: 300, landed, taken, downs: 0 }); learner.planned(way); };
  play('first', 0, 5);
  assert.deepEqual([saved.plans[0].seconds, saved.plans[0].landed, saved.plans[0].taken, inVain(saved.plans[0])], [20, 1, 5, true]);
  assert.equal(learner.triedBefore(2), '');
  play('second', 1, 7); play('first', 1, 3);
  assert.deepEqual(saved.plans.map(({ way, taken }) => [way, taken]), [['second', 7], ['first', 8]]);
  assert.match(learner.triedBefore(2), /^Tried already: second \(20 s, 1 landed, 7 taken\) \| first/);
  for (let i = 0; i < 12; i++) play('way ' + i, 1, 1);
  assert.equal(saved.plans.length, 8);
  // Nothing was played, so nothing is known.
  learner.planned('never played');
  assert.ok(!saved.plans.some(({ way }) => way === 'never played'));
  const file = path.join(folder, 'play.json'), items = JSON.parse(fs.readFileSync(file, 'utf8'));
  items[0].plans = [null, 5, { way: 3 }, { way: 'good', seconds: 9, landed: 'x', taken: 2 }];
  fs.writeFileSync(file, JSON.stringify(items));
  assert.deepEqual(ownerIn(folder).items[0].plans, [{ way: 'good', seconds: 9, taken: 2 }]);
});

test('a way to play is told in a few words, without the name of a person', () => {
  assert.equal(wayOf({ ...goal, seen: 'side', target: [], me: { name: 'Somebody' } }), 'keys; seen side; target what moves; me by its name; keys X, C');
  assert.match(wayOf({ how: 'keys', runs: true, me: { atX: 1, atY: 2 } }), /as a runner; me at a fixed place/);
});

test('the history says how a fight went, and a runner has no target to see', () => {
  assert.match(playSummary({ seconds: 9, landed: 4, taken: 6, downs: 1, targetSeenPercent: 90 }), /4 hits landed, 6 hits taken, 1 knocked out, 90% target seen/);
  const runs = playSummary({ seconds: 9, runs: true, targetSeenPercent: 100 });
  assert.ok(runs.includes('played as a runner') && !runs.includes('target seen'));
  assert.ok(!playSummary({ seconds: 9, ...nobody }).includes('landed'));
});

test('a whole play hands on what the keys did and how each way went, and the next one hears of it', { timeout: 30_000 }, async (t) => {
  const { EventEmitter } = require('node:events'), { Controller } = require('../src/controller.cjs'), { GameSetups } = require('../src/game-setups.cjs');
  const folder = folderFor(t), area = { x: 0, y: 0, width: 1001, height: 1001 }, shown = { foreground: '1', process: 10, own: false, title: 'Arena', app: 'arena', here: true, bounds: area };
  let over, began = 0;
  const state = () => { const seconds = Math.round((Date.now() - began) / 100); return { seconds, looksPerSecond: 60, targetSeenPercent: 90, sinceTargetSeconds: 0, ownFigureSeenPercent: 90, struck: seconds, landed: 0, taken: Math.floor(seconds / 3), downs: 0, foughtSeconds: seconds, keysDo: [{ keys: '(attack)', uses: 9, ahead: 0, up: 0, hits: 0 }, { keys: 'Q', uses: 8, ahead: 0, up: 0, hits: 5 }] }; };
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
    if (method === 'playFor') { began = Date.now(); return new Promise((resolve) => { over = resolve; }); }
    if (method === 'quit') { over({ ended: fields.why, played: state() }); return true; }
    if (method === 'findWindows') return [{ handle: '1', area, title: 'Arena' }];
    return method === 'playing' ? state() : method === 'state' ? shown : method === 'view' ? { inside: area, words: [] } : method === 'pointer' ? { shown: true } : method === 'controls' ? { ...shown, controls: [], text: '' } : ['focused', 'elementAt', 'playShots'].includes(method) ? null : method === 'apps' ? [] : method === 'idle' ? 60_000 : true;
  } });
  const notes = new GameNotes(path.join(folder, 'n.json')), learning = new PlayLearning({ file: path.join(folder, 'l.json'), native, clock: 10 });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {}, notes, learning, setups: new GameSetups(path.join(folder, 's.json')) });
  controller.observe = async (session) => { session.frame = { id: 'g', time: Date.now(), foreground: '1', bounds: area, data: 'p' }; return { text: { frameId: 'g' }, image: 'i' }; };
  const session = controller.start('Test', 'Test', 'control');
  const use = (input) => { session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: area, data: 'p' }; return controller.runTool(session, 'play', { frameId: 'f', ...input }); };
  const first = await use({ how: 'keys', fire: 'tap', fireWith: 'X', keys: { left: ['A'], right: ['D'] }, actions: ['Q: kick, close'] });
  assert.equal(first.text.tried, undefined);
  // Another target in the middle of it is another way.
  await use({ target: [{ color: '#ff0000' }] });
  await new Promise((resolve) => { setTimeout(resolve, 1200); });
  await controller.playing(session).stop();
  const [{ plans }] = learning.items;
  assert.equal(plans.length, 2, JSON.stringify(plans));
  assert.ok(plans[0].way.includes('what moves') && plans[1].way.includes('#ff0000') && plans.every(({ landed, taken }) => landed === 0 && taken > 0), JSON.stringify(plans));
  assert.ok(notes.told(shown).controls.includes('Q: kick (close); seen: hit 5 of 8'), JSON.stringify(notes.told(shown)));
  const next = await use({ how: 'keys', keys: { left: ['A'], right: ['D'] } });
  assert.match(next.text.tried, /^Tried already: keys.*Do not repeat/);
  await controller.playing(session).stop();
  controller.stop();
});

test('what was learned from wrong hits goes once, and everything else stays', async (t) => {
  const folder = folderFor(t), file = path.join(folder, 'play.json'), key = 'a made-up game|keys|', way = { calm: 0.5, stretch: 1.5, beat: 0, backs: 0 };
  const kit = { C: { when: 'close', reach: 3, measured: true, wait: 900, used: 40, gained: 30, luck: 0.9, exposed: 0.2, places: [[1, 1]], waits: [[900, 1]] } };
  const number = { label: 'Score', way: 1, usual: 5, box: { x: 0, y: 0, width: 0.1, height: 0.1 }, values: [0, 5, 10] };
  const base = { key, id: 1, name: 'One', rounds: 9, stretches: 12, shows: { bout: true, effects: true, dealt: true }, restarts: [{ words: ['rematch'], way: { keys: ['R'] } }], number, history: [3, 4], aspects: [{ taken: 2 }], kept: { kit, moments: { C: { far: [3, 1, 2, 0] } }, side: true, leap: 4, fight: { care: 0.5 } },
    plans: [{ way: 'first', at: 1, seconds: 50, landed: 9, taken: 1 }, { way: 'second', at: 2, seconds: 50 }], improver: { best: way, versions: [{ way, score: 2 }], unit: 'bout-taken-rounds', tries: 4, kept: 2, now: 5, recent: [5], others: { 'seconds-rounds': { best: { ...way, stretch: 1 }, now: 40, recent: [40], first: 38 } } } };
  const other = { key: 'another game|keys|', id: 2, name: 'Two', stretches: 3, kept: { kit }, improver: { best: way, unit: 'points', tries: 1, kept: 1 }, plans: [{ way: 'x', seconds: 9 }] };
  fs.writeFileSync(file, JSON.stringify([base, other, { ...base, key: 'a made-up game|keys|:b', id: 3, shows: {}, improver: { best: way, unit: 'points', tries: 1, kept: 1 } }]));
  const owner = ownerIn(folder), [one, two, three] = owner.items;
  assert.deepEqual(one.kept, { kit: { C: { when: 'close', used: 40, exposed: 0.2 } }, side: true, leap: 4, fight: { care: 0.5 } });
  assert.deepEqual([one.shows, one.plans.map((plan) => plan.way), one.history, one.aspects], [{ dealt: true }, ['second'], undefined, undefined]);
  assert.deepEqual([one.improver.unit, one.improver.best.stretch, one.improver.now, one.improver.versions], ['seconds-rounds', 1, 40, []]);
  assert.deepEqual([one.rounds, one.number, one.restarts.length], [9, number, 1]);
  assert.deepEqual([two.kept.kit, two.improver.unit, two.plans.length], [kit, 'points', 1]);
  // Another way to play the same game had the same wrong hits in its keys, but not in its scores.
  assert.deepEqual([three.kept.moments, three.kept.kit.C.gained, three.improver.best], [undefined, undefined, way]);
  // What is learned from now on is not touched again, also in a game that is new.
  const learner = await owner.begin(front, goal, window), fresh = await owner.begin({ ...front, app: 'A new game' }, goal, window);
  for (const { saved } of [learner, fresh]) Object.assign(saved, { shows: { bout: true }, kept: { kit, moments: {} } });
  owner.save();
  for (const item of ownerIn(folder).items.filter(({ shows }) => shows?.bout)) assert.deepEqual([item.kept.kit, item.kept.moments], [kit, {}]);
});

test('the AI hears in one short sentence what is learned here', async (t) => {
  const learner = await learnerFor(t);
  assert.match(learner.fact(), /on this PC.*no round/);
  Object.assign(learner.saved, { rounds: 26, stretches: 40 });
  Object.assign(learner.improver, { tries: 3, kept: 1, trial: { way: { ...learner.improver.best, stretch: 1.25 }, base: { ...learner.improver.best } } });
  assert.match(learner.fact(), /26 rounds.*3 changes.*1 kept.*from how far it strikes.*1\.25 instead of 1/);
  assert.ok(learner.fact().length < 260, learner.fact());
  assert.ok(playSummary({ seconds: 9, learning: learner.fact() }).includes('26 rounds'));
  // Told again only when it has changed.
  const play = new Playing({ native: { request: async (method) => method === 'playing' ? { seconds: 5 } : null }, allowed: new Set(), run: new Promise(() => {}), goal: { ...goal } });
  play.learner = learner;
  const first = (await play.seen()).text.learning, second = (await play.seen()).text.learning;
  learner.saved.rounds = 27;
  assert.deepEqual([first.includes('26 rounds'), second, (await play.seen()).text.learning.includes('27 rounds')], [true, undefined, true]);
});
