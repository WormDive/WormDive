const assert = require('node:assert/strict');
const test = require('node:test');
const { actionsIn, kitOf, completed } = require('../src/play-plan.cjs');
const { gameKey } = require('../src/protocol.cjs');

const keyFor = (name) => gameKey.safeParse(name).data ?? null, read = (...list) => actionsIn(list, keyFor);
const red = { color: '#ff0000' };

test('only keys stay as they are', () => {
  for (const one of ['J', 'L:250', 'J+K', 'down toward+J', 'J J K', 'Shift+W']) assert.deepEqual(read(one), { plain: [one], told: [], rest: [], move: null }, one);
});

test('keys are found in any wording, with what they do', () => {
  const cases = {
    'Q: spin attack, close, every 8 s': [{ keys: 'Q', does: 'spin attack', when: 'close', every: 8 }],
    'E - heal when low health (cooldown 20s)': [{ keys: 'E', does: 'heal when low health', when: 'hurt', every: 20 }],
    'Right click: heavy attack': [{ keys: 'RightMouse', does: 'heavy attack' }],
    'Use RMB for a heavy swing': [{ keys: 'RightMouse', does: 'heavy swing' }],
    'dash: Shift': [{ keys: 'Shift', does: 'dash' }],
    'Shift dash': [{ keys: 'Shift', does: 'dash' }],
    'R (throw a bomb)': [{ keys: 'R', does: 'throw a bomb' }],
    'press "f" to parry': [{ keys: 'F', does: 'parry' }],
    'Use right click and abilities Q and E': [{ keys: 'RightMouse' }, { keys: 'Q' }, { keys: 'E' }],
    'Q/E: fire ball, far': [{ keys: 'Q', does: 'fire ball', when: 'far' }, { keys: 'E', does: 'fire ball', when: 'far' }],
    'J J K: three hit combo': [{ keys: 'J J K', does: 'three hit combo' }],
  };
  for (const [said, told] of Object.entries(cases)) assert.deepEqual(read(said).told, told, said);
});

test('a sentence without a key is no key', () => {
  for (const said of ['Move and attack enemies', 'Dash', 'A big jump over the gap', 'I go through the opening and hop along the platforms']) assert.deepEqual([read(said).told, read(said).plain, read(said).rest.length], [[], [], 1], said);
  assert.deepEqual(read('WASD to move').move.up, ['W']);
  assert.deepEqual(read('Use the arrow keys to walk'), { plain: [], told: [], rest: [], move: { left: ['Left'], right: ['Right'], up: ['Up'], down: ['Down'] } });
});

test('what is missing comes from the running play, the last time, and what is known', () => {
  const running = { how: 'keys', target: [red], me: { color: '#00ff00' }, keys: { left: ['A'], right: ['D'] }, health: { x: 1, y: 1, toX: 90, toY: 5 }, fire: 'hold', fireWith: 'LButton' };
  const { goal } = completed({ actions: ['Q: kick'] }, { running }, keyFor);
  assert.deepEqual([goal.how, goal.target, goal.me, goal.keys, goal.health, goal.fire, goal.abilities], ['keys', [red], running.me, running.keys, running.health, 'hold', [{ keys: 'Q', does: 'kick' }]]);
  // Another way to play takes nothing over that does not fit it.
  assert.deepEqual(completed({ how: 'camera', target: [red] }, { running }, keyFor).goal, { how: 'camera', target: [red] });
});

test('without any idea of the targets it goes for what moves, but never with the view', () => {
  const { goal, notes } = completed({ actions: ['Move and attack enemies'] }, { pointer: true }, keyFor);
  assert.deepEqual([goal.how, goal.moving, goal.abilities, goal.actions], ['cursor', true, undefined, undefined]);
  assert.match(notes.join(' '), /names no key/);
  assert.equal(completed({ how: 'keys' }, {}, keyFor).goal.keys.up[0], 'W');
  assert.equal(completed({ how: 'camera' }, {}, keyFor).goal.moving, undefined);
  assert.equal(completed({}, { pointer: false }, keyFor).goal.how, 'camera');
  const place = completed({ how: 'keys', target: [{ atX: 500, atY: 100 }] }, {}, keyFor);
  assert.deepEqual([place.goal.target, place.goal.moving], [undefined, true]);
});

test('known abilities are used in every way of playing, and plain keys are still learned', () => {
  assert.deepEqual(completed({ how: 'keys', actions: ['J', 'K'] }, {}, keyFor).goal.actions, ['J', 'K']);
  assert.deepEqual(completed({ how: 'camera', target: [red], actions: ['Q'] }, { abilities: [{ keys: 'Q', does: 'shield', when: 'danger' }, { keys: 'E', does: 'bomb' }] }, keyFor).goal.abilities, [{ keys: 'Q', does: 'shield', when: 'danger' }, { keys: 'E', does: 'bomb' }].map((one, i) => i ? one : { ...one, every: undefined }));
  // The keys that walk or shoot are no abilities.
  assert.equal(completed({ how: 'cursor', fire: 'hold', target: [red], keys: { up: ['W'] }, actions: ['left click: attack', 'W: up'] }, {}, keyFor).goal.abilities, undefined);
});

test('abilities become steps, and too many are no mistake', () => {
  const { kit } = kitOf([{ keys: 'RightMouse', does: 'smash', every: 3 }, { keys: 'J J K', when: 'close' }], {}, keyFor, (does) => does === 'smash' ? 'close' : 'often');
  assert.deepEqual(kit.buttons, [['RButton'], ['J'], ['K']]);
  assert.deepEqual(kit.list.map(({ name, when, every, steps }) => [name, when, every, steps.length]), [['RightMouse', 'close', 3000, 1], ['J J K', 'close', 0, 3]]);
  const many = kitOf([...'QERFGHJKLZ'].map((keys) => ({ keys })), {}, keyFor);
  assert.deepEqual([many.kit.buttons.length, many.left], [8, ['L', 'Z']]);
});
