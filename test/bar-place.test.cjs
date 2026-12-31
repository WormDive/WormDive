const assert = require('node:assert/strict');
const test = require('node:test');
const { spotOf, placeBar, besideBar, overlap } = require('../src/bar-place.cjs');

const first = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }, left = { id: 2, workArea: { x: -1280, y: 200, width: 1280, height: 680 } };
const inside = (box, work) => box.x >= work.x && box.y >= work.y && box.x + box.width <= work.x + work.width && box.y + box.height <= work.y + work.height;

test('a bar that was not dragged sits at the top', () => {
  const at = (side) => placeBar({ spot: null, side, width: 520, height: 56, work: first.workArea });
  assert.deepEqual(['left', 'center', 'right'].map((side) => [at(side).x, at(side).y]), [[12, 12], [700, 12], [1388, 12]]);
});

test('a dragged bar stays where it was let go, on any display, and never leaves it', () => {
  for (const display of [first, left]) for (const x of [-5000, -900, 40, 700, 5000]) for (const y of [-900, 230, 500, 4000]) {
    const work = display.workArea, spot = spotOf({ x, y, width: 520 }, display), place = placeBar({ spot, width: 520, height: 56, work });
    assert.equal(spot.display, String(display.id));
    assert.ok(inside(place, work), JSON.stringify(place));
    if (x > work.x + 4 && x < work.x + work.width - 524 && y > work.y + 4 && y < work.y + work.height - 60) assert.deepEqual([place.x, place.y], [x, y]);
    // Open, on a smaller screen, and with a display that has another size.
    for (const other of [work, { x: 0, y: 0, width: 800, height: 560 }]) assert.ok(inside(placeBar({ spot, width: 520, height: 400, work: other }), other));
  }
});

test('it opens upward at the bottom, and goes back when it closes', () => {
  const spot = spotOf({ x: 300, y: 5000, width: 520 }, first), at = (height) => placeBar({ spot, width: 520, height, work: first.workArea });
  assert.equal(at(56).y + 56, 1036);
  assert.equal(at(240).y + 240, 1036);
  assert.deepEqual(at(56), placeBar({ spot, width: 520, height: 56, work: first.workArea }));
});

test('the reply goes under the bar, or above it when there is no room, and stays on the screen', () => {
  const reply = { width: 400, height: 200 }, work = first.workArea;
  assert.equal(besideBar({ x: 700, y: 12, width: 520, height: 56 }, reply, work).y, 74);
  assert.equal(besideBar({ x: 700, y: 980, width: 520, height: 56 }, reply, work).y, 774);
  for (const bar of [{ x: 4, y: 4 }, { x: 1396, y: 980 }, { x: 0, y: 500 }]) {
    const full = { ...bar, width: 520, height: 56 }, at = { ...besideBar(full, reply, work), ...reply };
    assert.ok(inside(at, work) && !overlap(at, full));
  }
});
