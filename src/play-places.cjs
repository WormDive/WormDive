// Places on the screen that have to fit later too: bars, the part to play in, the safe ground, and a place that was only named. The AI says them from 0 to
// 1000 of the display. Kept like that, they are wrong as soon as the window has moved. So they become places in the window, marked with of: 'window', and
// native/Skills.cs finds them wherever the window is and however large it is.
// inside: the inner part of the window, without its title, as native says it in learned. bounds: the display.
const WINDOW = 'window';
const exact = (value) => Math.round(value * 100) / 100;
const mapped = (place, across, down, mark) => {
  const { of: _, ...rest } = place, made = { ...rest, ...(mark && { of: WINDOW }) };
  for (const name of ['x', 'toX', 'atX']) if (Number.isFinite(place[name])) made[name] = across(place[name]);
  for (const name of ['y', 'toY', 'atY']) if (Number.isFinite(place[name])) made[name] = down(place[name]);
  return made;
};
const sized = (area) => [area?.x, area?.y, area?.width, area?.height].every(Number.isFinite) && area.width > 1 && area.height > 1;
const from = (value, start, size) => start + (size - 1) * value / 1000, to = (value, start, size) => exact((value - start) * 1000 / (size - 1));

const ofWindow = (place, inside, bounds) => !place || place.of === WINDOW ? place
  : mapped(place, (x) => to(from(x, bounds.x, bounds.width), inside.x, inside.width), (y) => to(from(y, bounds.y, bounds.height), inside.y, inside.height), true);
// Null when nobody knows where the window is.
const onDisplay = (place, inside, bounds) => !place || place.of !== WINDOW ? place : !sized(inside) || !sized(bounds) ? null
  : mapped(place, (x) => to(from(x, inside.x, inside.width), bounds.x, bounds.width), (y) => to(from(y, inside.y, inside.height), bounds.y, bounds.height), false);

// The same goal, or the same request to native, with its places in the window. What is there already, and what belongs to a picture, stays the same object.
function inWindow(goal, inside, bounds) {
  if (!goal || !sized(inside) || !sized(bounds)) return goal;
  const place = (one) => ofWindow(one, inside, bounds), thing = (one) => one?.atX === undefined ? one : place(one), made = { ...goal };
  for (const name of ['health', 'area', 'stay']) if (goal[name]) made[name] = place(goal[name]);
  if (Array.isArray(goal.gauges)) made.gauges = goal.gauges.map(place);
  for (const name of ['target', 'avoid', 'targets']) if (Array.isArray(goal[name])) made[name] = goal[name].map(thing);
  if (goal.me) made.me = thing(goal.me);
  if (Array.isArray(goal.actions?.gauges)) made.actions = { ...goal.actions, gauges: goal.actions.gauges.map(place) };
  return made;
}

module.exports = { inWindow, onDisplay, WINDOW };
