const assert = require('node:assert/strict');
const test = require('node:test');
const { useless, trouble, Playing } = require('../src/playing.cjs');

const fight = { how: 'keys', fire: 'hold', abilities: [{ keys: 'Q' }] }, before = { seconds: 20, struck: 10, targetBar: 80, ownHurtPercent: 0, closeTargets: 1, abilities: [{ name: 'Q', used: 3, gained: 1 }] };
const after = (more) => ({ ...before, seconds: 35, struck: 30, abilities: [{ name: 'Q', used: 6, gained: 1 }], ...more });

test('striking without any effect, or only getting hit, asks for another plan', () => {
  assert.match(useless(after(), before, fight), /struck 20 times/);
  assert.match(useless(after({ ownHurtPercent: 45 }), before, fight), /health fell by 45%/);
  assert.match(useless(after({ struck: 12, abilities: before.abilities }), before, fight), /No ability was used/);
  assert.match(useless(after({ fixedTarget: true }), before, fight), /fixed place/);
});

test('what helps is left alone', () => {
  assert.equal(useless(after({ targetBar: 40 }), before, fight), null);
  assert.equal(useless(after({ ownHurtPercent: 45, abilities: [{ name: 'Q', used: 6, gained: 5 }] }), before, fight), null);
  assert.equal(useless(after({ resting: 'a menu' }), before, fight), null);
  assert.equal(useless(after(), null, fight), null);
  // Nobody can tell without a bar or points.
  assert.equal(useless(after({ targetBar: undefined }), { ...before, targetBar: undefined }, fight), null);
});

test('when nothing moves any more, it says how to go on', () => {
  assert.match(trouble({ seconds: 20, targetSeenPercent: 40, sinceTargetSeconds: 12 }, { how: 'cursor', moving: true }), /walk/);
});

test('the AI is asked while it plays on, and not again at once', { timeout: 40_000 }, async () => {
  let second = 0, over;
  const play = new Playing({ pace: 20, native: { request: async (method) => method === 'playing' ? { ...before, seconds: ++second + 30, struck: second * 3, targetSeenPercent: 100, sinceTargetSeconds: 0, targetBar: 80 } : true }, allowed: new Set(), run: new Promise((resolve) => { over = resolve; }), goal: { ...fight, abilities: undefined } });
  const asked = await play.guard();
  assert.match(asked.warning, /nothing on the screen shows/);
  assert.deepEqual([play.result, play.stopped, play.asks], [null, false, 1]);
  over({ ended: 'time', played: {} });
  assert.equal(await play.guard(), null);
});

test('falling down again and again is told, and is no way to play that is worth keeping', () => {
  const { useless } = require('../src/playing.cjs'), { worked } = require('../src/game-setups.cjs');
  assert.match(useless({ falls: 4, groundKnown: false }, { falls: 1 }, { abilities: [] }), /fell down 3 times.*give seen side and stay/);
  assert.equal(useless({ falls: 1 }, { falls: 1 }, {}), null);
  assert.deepEqual([worked({ how: 'keys' }, { seconds: 73, ownFigureSeenPercent: 90, falls: 9 }), worked({ how: 'keys' }, { seconds: 73, ownFigureSeenPercent: 90 })], [false, true]);
});

test('a view that never turned is no way to play that worked', () => {
  const { worked } = require('../src/game-setups.cjs'), went = { seconds: 40, targetSeenPercent: 90, onTargetPercent: null };
  assert.deepEqual([worked({ how: 'camera', fire: 'hold' }, { ...went, viewMeasured: false }), worked({ how: 'camera', fire: 'hold' }, { ...went, viewMeasured: true })], [false, true]);
});
