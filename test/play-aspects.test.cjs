const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Improver } = require('../src/improve.cjs');
const { PlayLearning, dialsFor, mechanicsOf, modeOf, weakestOf, wordsOf } = require('../src/play-learning.cjs');
const { questionFor } = require('../src/game-coach.cjs');

const front = { app: 'A made-up game', title: 'One', foreground: '1' }, window = { handle: '1', area: { x: 0, y: 0, width: 800, height: 600 } };
const number = { label: 'Score', way: 1, start: 0, most: 1e9, usual: 10, box: { x: 0.4, y: 0.1, width: 0.2, height: 0.05 } };
const walk = { left: ['A'], right: ['D'] }, keys = { how: 'keys', fire: 'none', keys: walk }, camera = { how: 'camera', fire: 'tap', keys: walk }, abilities = [{ name: 'Q', keys: 'Q', when: 'close' }];

// A learner without a game. points: what the screen brought in each stretch.
async function learnerFor(t, goal, saved = {}) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-aspects-')), owner = new PlayLearning({ file: path.join(folder, 'play.json'), native: { request: async () => null } });
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const learner = await owner.begin(front, goal, window);
  Object.assign(learner.saved, saved);
  learner.number = saved.number ?? null;
  return learner;
}
// A stretch from nothing to what it says
const stretch = (learner, to, { seconds = 10, points = null, lost = false } = {}) => { learner.points = () => points; return learner.worth({ tick: 0 }, { tick: seconds * 30, ...to }, lost); };
const gave = (count) => [{ name: 'Q', used: 9, gained: count }];

test('every loss lowers the score, whatever the game is played with and whatever it gains', async (t) => {
  const byKeys = await learnerFor(t, { ...keys, fire: 'tap', abilities, health: {} }, { shows: { effects: true } }), byCamera = await learnerFor(t, camera, { shows: { dealt: true } }), byCursor = await learnerFor(t, { ...camera, how: 'cursor', fire: 'hold' });
  for (const [learner, gains, options] of [[byKeys, { abilities: gave(5) }, {}], [byKeys, { abilities: gave(0) }, {}], [byKeys, { abilities: gave(2) }, { points: 50 }], [byCamera, { shots: 20, hits: 8, misses: 12 }, {}], [byCamera, { shots: 20, hits: 0, misses: 20 }, { points: 0 }], [byCursor, { aiming: 8000, onTarget: 4000 }, {}]]) {
    const score = (more, last) => stretch(learner, { health: 50, seenFrom: 'side', ...gains, ...more }, { ...options, ...last }), none = score({ hurt: 0 });
    for (const [less, more] of [[{ hurt: 0.2 }, { hurt: 0.8 }], [{ falls: 1 }, { falls: 4 }]]) {
      assert.ok(none.score > score(less).score && score(less).score > score(more).score && score(more).score > 0, JSON.stringify([gains, more]));
      assert.equal(score(more).unit, none.unit);
    }
    if (learner === byKeys) assert.ok(score({ hurt: 0 }, { lost: true }).score < none.score);
  }
});

test('hiding never pays where there is something to gain', async (t) => {
  const learner = await learnerFor(t, { ...keys, fire: 'hold', abilities, health: {} }, { shows: { effects: true } }), health = { health: 30, seenFrom: 'side' };
  const hides = stretch(learner, { ...health, abilities: gave(0) }, { seconds: 40 }), fought = stretch(learner, { ...health, abilities: gave(1), hurt: 1, falls: 2 }, { seconds: 15, lost: true });
  assert.ok(fought.score > hides.score);
  assert.equal(fought.unit, hides.unit);
  // Also where only its own strikes show that it takes part
  const blind = await learnerFor(t, { ...keys, fire: 'tap' });
  assert.ok(stretch(blind, { attacks: 6 }, { seconds: 20, lost: true }).score > stretch(blind, { attacks: 0 }, { seconds: 40 }).score);
  // Who gains nothing at least should last.
  assert.ok(stretch(blind, { attacks: 0 }, { seconds: 30, lost: true }).score > stretch(blind, { attacks: 0 }, { seconds: 5, lost: true }).score);
});

test('all gains count together, and a game without any goes by how long it lasts', async (t) => {
  const learner = await learnerFor(t, camera, { number, shows: { dealt: true } }), score = (to, points) => stretch(learner, { shots: 10, ...to }, { points }).score;
  const plain = score({ hits: 2 }, 20);
  for (const better of [score({ hits: 4 }, 20), score({ hits: 2 }, 40), score({ hits: 2, dealt: 1 }, 20)]) assert.ok(better > plain);
  assert.ok(score({ hits: 2 }, -20) < score({ hits: 2 }, 0));
  const lasts = await learnerFor(t, keys);
  assert.deepEqual([stretch(lasts, {}, { seconds: 30 }).score, stretch(lasts, {}, { seconds: 90 }).score], [30, 40]);
  // Nobody was there, so there is nothing to say. Points alone are told as the game shows them.
  const empty = await learnerFor(t, camera);
  assert.equal(stretch(empty, { shots: 0 }), null);
  assert.ok(Math.abs(stretch(await learnerFor(t, { ...camera, fire: 'hold' }, { number }), {}, { points: 50 }).score - 300) < 1e-9);
});

test('what cannot be seen makes another unit, and what an earlier version saved begins anew', async (t) => {
  const learner = await learnerFor(t, { ...keys, health: {} }), plain = stretch(learner, {}), bar = stretch(learner, { health: 90, hurt: 0 }), side = stretch(learner, { seenFrom: 'side' });
  assert.equal(new Set([plain, bar, side].map(({ unit }) => unit)).size, 3);
  // The first fall is what shows that falls can be seen at all.
  assert.equal(stretch(learner, { falls: 1 }).unit, side.unit);
  const improver = new Improver(learner.improver.dials, { best: { calm: 1.1 }, unit: 'round points', now: 900, first: 800, recent: [900, 900], tries: 4, kept: 1 });
  improver.next();
  assert.equal(improver.tell(plain.score, plain.unit), null);
  assert.deepEqual([improver.best.calm, improver.unit, improver.now, improver.first, improver.recent], [1.1, plain.unit, null, null, []]);
});

test('with nothing gained, the way that loses less is kept', async (t) => {
  const learner = await learnerFor(t, { ...keys, fire: 'hold', abilities, health: {} }, { shows: { effects: true } }), improver = new Improver(learner.improver.dials);
  for (let i = 0; i < 60; i++) { const way = improver.next(), made = stretch(learner, { health: 50, abilities: gave(0), hurt: 1 - way.retreat + i % 3 / 50 }, { seconds: 40 }); improver.tell(made.score, made.unit); }
  assert.ok(improver.kept > 0 && improver.best.retreat > 0.35, JSON.stringify(improver.best));
});

test('the health of targets is added up from look to look, and another target is no gain', async (t) => {
  const learner = await learnerFor(t, camera);
  let last = null;
  for (const targetBar of [100, 99, 98, 97, 80, 81, null, 100, 20, 10]) last = learner.notices({ targetBar }, last);
  assert.ok(Math.abs(last.dealt - 0.3) < 1e-9, String(last.dealt));
  assert.deepEqual(learner.saved.shows, { dealt: true });
  learner.notices({ abilities: gave(1) }, last);
  assert.deepEqual(learner.saved.shows, { dealt: true, effects: true });
});

test('a stretch without any gain, or with many losses, is not taken for another exercise', async (t) => {
  const learner = await learnerFor(t, { ...camera, fire: 'hold' }, { number });
  let points = 100;
  learner.points = () => points;
  learner.change = learner.wait = async () => {};
  const play = async (made, to = {}) => { points = made; learner.sum = null; await learner.scored({ tick: 0 }, { tick: 300, health: 50, ...to }, false); learner.improver.next(); };
  for (let i = 0; i < 4; i++) await play(100);
  const scores = () => learner.improver.trial.before.length + learner.improver.trial.after.length, had = scores();
  assert.ok(had > 0);
  await play(0);
  await play(100, { hurt: 1, falls: 0 });
  assert.ok(learner.improver.now !== null && (scores() > had || learner.improver.tries > 0));
  await play(100_000);
  assert.ok(learner.improver.trial.before.length + learner.improver.trial.after.length <= 1);
});

test('the end of a round still has what was lost at last', async (t) => {
  const learner = await learnerFor(t, { ...keys, health: {} }), seen = [];
  Object.assign(learner, { live: true, started: 0, from: { tick: 0, falls: 0 }, last: { tick: 300, falls: 2, health: 10, hurt: 0.9 }, tick: () => 330, wait: async () => {}, scored: async (...all) => { seen.push(all); } });
  await learner.end(true);
  assert.deepEqual([seen[0][1].falls, seen[0][1].hurt, seen[0][1].tick, seen[0][2]], [2, 0.9, 330, 1]);
});

test('with abilities that attack, only what then works is tried', () => {
  const goal = { ...keys, fire: 'hold', avoid: [{}], abilities };
  assert.deepEqual(Object.keys(dialsFor({ ...goal, health: {} })), ['retreat', 'stretch', 'beat', 'backs']);
  // Without a bar there is still something to get better at.
  assert.deepEqual(Object.keys(dialsFor(goal)), ['stretch', 'beat', 'backs']);
  assert.deepEqual(Object.keys(dialsFor({ ...goal, abilities: undefined, health: {} })), ['room', 'calm', 'stretch', 'beat', 'backs']);
  assert.deepEqual(Object.keys(dialsFor({ ...goal, fire: 'none', abilities: [{ when: 'danger' }], health: {} })), ['room', 'calm']);
});

test('the AI is told the weakest side in a few words', () => {
  assert.match(weakestOf([{ health: 0.1, falls: 3, gain: 1 }, { health: 0.2, falls: 1, gain: 1 }]), /^falling down, 2 times/);
  assert.match(weakestOf([{ health: 0.8, falls: 0, gain: 1 }]), /own health, 80%/);
  assert.match(weakestOf([{ health: 0.1, gain: 0 }]), /^gaining anything/);
  assert.match(weakestOf([{ gain: 1, missed: 0.9 }]), /^missing, 90%/);
  assert.deepEqual([weakestOf([]), weakestOf(undefined), weakestOf([{ health: 0, falls: 0, gain: 1 }])], [null, null, null]);
  const about = { name: 'One', how: 'keys', dials: {}, best: {}, unit: wordsOf('points+effects-health-rounds'), scores: [3], tried: [] };
  assert.match(questionFor({ ...about, weakest: 'falling down' }), /gains a round, less for losses: 3\nWeakest side: falling down/);
  assert.ok(!questionFor({ ...about, weakest: null }).includes('Weakest'));
  assert.deepEqual(['hits', 'round points', 'seconds-rounds', null].map(wordsOf), ['hits a minute', 'points a round', 'seconds a round, less for losses', '']);
});

test('who has to walk up to something comes close, and the same game without that keeps its own distance', async (t) => {
  const plain = { ...camera, keys: { ...walk, up: ['W'], down: ['S'] } }, near = { ...plain, approach: true };
  assert.deepEqual([mechanicsOf(near), modeOf(near)], [mechanicsOf(plain), modeOf(plain)]);
  assert.deepEqual([dialsFor(near).close.least, dialsFor(plain).close.least], [0.3, 0]);
  const first = await learnerFor(t, plain), { owner } = first, play = async (goal) => owner.begin(front, goal, window);
  assert.equal(first.style().close, 0);
  first.improver.set({ ahead: 40, close: 0.15 });
  await first.close();
  const second = await play(near);
  assert.equal(second.saved.id, first.saved.id);
  assert.deepEqual([second.improver.best.ahead, second.improver.best.close, second.styled(second.improver.best).close], [40, 0.4, 0.4]);
  assert.ok(second.improver.set({ close: 0 }));
  assert.equal(second.styled(second.improver.best).close, 0.3);
  second.improver.best = { ...second.improver.best, close: 0.55 };
  await second.close();
  const third = await play(plain);
  assert.equal(third.improver.best.close, 0.15);
  await third.close();
  assert.equal((await play(near)).improver.best.close, 0.55);
  // Also where the distance is no dial, such as with a cursor whose own figure is unknown, or in a round that an older version began.
  assert.equal((await learnerFor(t, { ...near, how: 'cursor' })).style().close, 0.4);
  assert.equal(second.styled({ close: 0 }).close, 0.4);
  assert.equal((await learnerFor(t, { ...keys, approach: true })).style().close, undefined);
});

test('another way to play the same game knows the figure, the ground, and when a key helps', async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-aspects-')), owner = new PlayLearning({ file: path.join(folder, 'play.json'), native: { request: async () => null } });
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const first = await owner.begin(front, { ...keys, actions: ['J'] }, window);
  first.saw({ side: true, care: 1.8, moments: { C: { hurt: [4, 1.2] } }, view: { x: 2 } });
  const other = await owner.begin(front, { ...keys, abilities }, window);
  assert.notEqual(other.saved, first.saved);
  assert.deepEqual([other.known().side, other.known().care, other.known().moments.C.hurt, other.saved.kept.view], [true, 1.8, [4, 1.2], undefined]);
});

test('a round that was won counts more than one that only ended, and that more than one that was lost', async (t) => {
  for (const goal of [keys, { ...keys, abilities, health: {} }]) {
    const learner = await learnerFor(t, goal, { shows: { effects: true } }), scores = [];
    learner.points = () => null; learner.wait = async () => {};
    for (const outcome of ['won', null, 'lost']) {
      const from = { tick: 0, abilities: gave(0), hurt: 0, lostRounds: 0 };
      const { score, unit } = await new Promise((resolve) => { learner.improver.tell = (score, unit) => resolve({ score, unit }); learner.from = from; learner.last = { ...from, abilities: goal.abilities && gave(3), tick: 300 }; learner.rests = 300; learner.live = true; learner.end(true, outcome).catch(() => {}); });
      scores.push([score, unit]);
    }
    assert.ok(scores[0][0] > scores[1][0] && scores[1][0] > scores[2][0], JSON.stringify(scores));
    assert.equal(new Set(scores.map(([, unit]) => unit)).size, 1);
  }
});
