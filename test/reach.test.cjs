const assert = require('node:assert/strict');
const test = require('node:test');
const { Reach } = require('../src/reach.cjs');

const CLOCK = { x: 0.1, y: 0.05, width: 0.05, height: 0.03 }, OTHER = { x: 0.8, y: 0.5, width: 0.05, height: 0.03 };
const number = (value, box, more) => ({ text: String(value), box, numbers: [{ value, box, ...more }] });

// Plays one round of a minute and gives the second in which it was given up, or null. score(at): the points on the screen.
function round(reach, score, { from = 0, lines = () => [], shown = true, misread = () => false, last = 60 } = {}) {
  reach.begins(from);
  const readings = [];
  for (let at = 0; at < last; at += 1.3) {
    const value = misread(at) ? 7 : Math.ceil(60 - at);
    reach.look(from + at, [...(shown ? [number(value, CLOCK)] : []), ...lines(at)]);
    const now = score(at);
    if (now !== null) readings.push({ at: from + at, values: [now] });
    if (reach.hopeless(from + at, readings)) return at;
  }
  return null;
}
// A reach that has seen one whole round, so it knows the clock.
function knowing(beat) { const reach = new Reach(beat); assert.equal(round(reach, () => 0), null, 'The first round is never given up'); assert.ok(reach.ended(61)); return reach; }

test('a round that is far behind is given up, and one that can still make it is not', () => {
  const given = round(knowing(100_000), (at) => at * 700, { from: 100 });
  assert.ok(given > 20 && given < 40, String(given));
  assert.equal(round(knowing(100_000), (at) => at * 1700, { from: 100 }), null);
  // Slow at first, but it catches up in time.
  assert.equal(round(knowing(100_000), (at) => at < 12 ? 0 : (at - 12) * 2200, { from: 100 }), null);
  assert.equal(round(knowing(100_000), (at) => at * 1600, { from: 100 }), null, 'Close is worth finishing');
});

test('without a clear score, clock, and pace nothing is given up', () => {
  assert.equal(round(knowing(100_000), () => null, { from: 100 }), null);
  assert.equal(round(knowing(100_000), (at) => at * 100, { from: 100, shown: false }), null);
  assert.equal(round(knowing(100_000), (at) => [5, 90_000, 12, 700, 3][Math.floor(at) % 5], { from: 100 }), null);
  assert.ok(round(knowing(100_000), (at) => at * 100, { from: 100, misread: (at) => at > 14 && at < 16 }) > 20, 'One misread number changes nothing');
});

test('only a clock that runs out with the round is trusted', () => {
  // A bonus of ten seconds in the middle of the round counts down too.
  const reach = new Reach(100_000), bonus = (at) => at > 20 && at < 31 ? [number(Math.ceil(31 - at), OTHER)] : [];
  round(reach, () => 0, { shown: false, lines: bonus });
  assert.equal(reach.ended(61), null);
  // The round ended although there was time left.
  round(reach, () => 0, { last: 30 });
  assert.equal(reach.ended(31), null);
  // A number that stays the same is no clock.
  round(reach, () => 0, { shown: false, lines: () => [number(60, OTHER)] });
  assert.equal(reach.ended(61), null);
  round(reach, () => 0, { lines: bonus });
  assert.deepEqual(reach.ended(61), CLOCK);
});
