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
  assert.deepEqual([place.goal.target, place.goal.moving], [[{ atX: 500, atY: 100, pick: true }], true]);
  assert.match(place.notes.join(' '), /stands there now/);
});

test('known abilities are used in every way of playing, and plain keys are still learned', () => {
  assert.deepEqual(completed({ how: 'keys', actions: ['J', 'K'] }, {}, keyFor).goal.actions, ['J', 'K']);
  assert.deepEqual(completed({ how: 'camera', target: [red], actions: ['Q'] }, { abilities: [{ keys: 'Q', does: 'shield', when: 'danger' }, { keys: 'E', does: 'bomb' }] }, keyFor).goal.abilities, [{ keys: 'Q', does: 'shield', when: 'danger' }, { keys: 'E', does: 'bomb' }]);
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

test('a letter in a long remark is no key, and a key that is named there is one', () => {
  const { gameKey } = require('../src/protocol.cjs'), key = (said) => gameKey.safeParse(said).data ?? null;
  assert.deepEqual(actionsIn(["Okay, perfect, I want you to end the run either by escape through a menu, and if there is no menu, let them win"], key).told, []);
  assert.equal(actionsIn(['You have to press V when you stand near a weapon so that you pick it up before the other one gets there'], key).told[0]?.keys, 'V');
});

const made = (given, known = {}) => completed({ target: [red], ...given }, known, keyFor);
const walk = { left: ['A'], right: ['D'], up: ['W'], down: ['S'] };

test('when a key helps that is for one moment only is found out by trying, unless somebody says it', () => {
  const { goal, notes } = made({ how: 'camera', keys: walk, actions: ['V: change view', 'C: crouch', 'F: open door', '2: switch weapon', 'Q: stun everybody near', 'X: crouch, when hurt'] }, { abilities: [{ keys: 'B', does: 'look behind' }] });
  assert.deepEqual(goal.abilities.map(({ keys, when }) => [keys, when]), [['Q', 'close'], ['X', 'hurt'], ['V', 'learn'], ['C', 'learn'], ['F', 'learn'], ['2', 'learn'], ['B', 'learn']]);
  assert.equal(notes.join(' '), '');
  for (const does of ['open fire', 'drop kick', 'heal', 'shield', 'map wide slam']) if (/fire|heal|shield/.test(does)) assert.equal(made({ how: 'camera', keys: walk, actions: ['G: ' + does] }).goal.abilities?.length, 1, does);
});

test('with the mouse, a jump key is still used in later rounds, and what is out of reach is walked up to', () => {
  const later = made({ how: 'camera', fire: 'tap' }, { move: { ...walk, quick: ['Space'] } }).goal;
  assert.deepEqual([later.keys.quick, later.abilities], [undefined, [{ keys: 'Space', does: 'jump or dodge', when: 'danger' }]]);
  assert.equal(made({ how: 'camera', keys: walk, fire: 'none' }).goal.approach, true);
  assert.equal(made({ how: 'camera', keys: walk, fire: 'tap', actions: ['LeftMouse: slash, close'] }).goal.approach, true);
  assert.equal(made({ how: 'camera', keys: walk, fire: 'tap' }).goal.approach, undefined);
});

test('what does not count with the mouse is said, and it can be told to stand still', () => {
  assert.match(made({ how: 'camera', keys: walk, seen: 'side' }).notes.join(' '), /seen only counts with how keys/);
  assert.match(made({ how: 'camera' }).notes.join(' '), /No keys to walk are known/);
  const stands = made({ how: 'camera', keys: {} }, { move: walk });
  assert.deepEqual([stands.goal.keys, /No keys to walk/.test(stands.notes.join(' '))], [{}, false]);
});

test('pause, restart, and jump keys are never pressed every few seconds, and a screen name that says nothing is left to the AI', () => {
  const { rotation } = require('../src/game-notes.cjs');
  const { goal } = made({ how: 'keys', me: { color: '#00ff00' }, keys: { left: ['A'], right: ['D'] }, actions: ['Space: jump', 'P: pause', 'R: restart', 'Esc: menu', 'J: punch', 'N: Nova Bloom'] });
  assert.deepEqual([goal.keys.quick, goal.abilities.map(({ keys }) => keys)], [['Space'], ['J', 'N']]);
  const seen = rotation({ move: {}, controls: [{ keys: 'B', does: 'Build', from: 'screen' }, { keys: 'T', does: 'Hire worker', from: 'screen' }, { keys: 'Q', does: 'Fireball', from: 'screen' }, { keys: 'E', does: 'Ring of death', from: 'ai' }, { keys: 'V', does: 'change view', from: 'user' }] });
  assert.deepEqual(seen.abilities.map(({ keys, when }) => [keys, when]), [['Q', 'far'], ['E', 'often'], ['B', 'learn'], ['T', 'learn'], ['V', 'learn']]);
});

test('speech that counts or names a piece is no key', () => {
  for (const said of ['use 2 mana for the dragon', 'you should use a knight to take the queen', 'hit 3 targets in a row', 'press a button']) assert.deepEqual(actionsIn([said], keyFor).told, [], said);
  for (const [said, key] of [['press q near the door', 'Q'], ['use 2 to heal', '2'], ['hold E for the shield', 'E'], ['tap x when he jumps', 'X']]) assert.equal(actionsIn([said], keyFor).told[0]?.keys, key, said);
});

test('a restart goes on in the same way, with what was learned by trying', () => {
  const runs = { how: 'keys', runs: true, me: { color: '#00ff00' }, keys: { left: ['A'], right: ['D'], quick: ['Space'] } }, tries = { how: 'keys', keys: walk, me: { color: '#00ff00' }, actions: ['J', 'K'] };
  assert.equal(completed({ begin: [{ press: ['R'] }] }, { running: runs }, keyFor).goal.runs, true);
  assert.deepEqual(completed({ begin: [{ press: ['R'] }] }, { running: tries }, keyFor).goal.actions, ['J', 'K']);
  assert.match(completed({ runs: true, how: 'keys', keys: runs.keys, actions: ['B: boost'] }, {}, keyFor).notes.join(' '), /B is not pressed/);
  assert.equal(completed({ keys: walk }, { pointer: true }, keyFor).goal.how, 'keys');
  assert.deepEqual(completed({ how: 'keys', keys: { left: ['A'], right: ['D'] }, target: [red] }, { move: { ...walk, quick: ['Space'] } }, keyFor).goal.keys, { left: ['A'], right: ['D'], quick: ['Space'] });
});

test('keys that move the camera do not walk', () => {
  const { hintsFrom } = require('../src/screen-keys.cjs');
  assert.ok(!hintsFrom([{ text: 'WASD: Move camera' }]).some(({ does }) => /^move (?:up|left)/.test(does)));
  assert.ok(hintsFrom([{ text: 'WASD: Move' }]).some(({ does }) => /^move left/.test(does)));
});
