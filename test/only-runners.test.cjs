// The way to play for a figure that always runs forward by itself only jumps and dodges. A figure that walks or fights must never get it, and who stands at a
// place is followed from there.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { Controller } = require('../src/controller.cjs');
const { GameSetups, keepable, worked } = require('../src/game-setups.cjs');
const { walksFreely } = require('../src/play-keys.cjs');
const { completed } = require('../src/play-plan.cjs');
const { gameKey } = require('../src/protocol.cjs');

const keyFor = (name) => gameKey.safeParse(name).data ?? null, red = { color: '#ff0000' }, green = { color: '#00ff00' }, at = { atX: 700, atY: 500 };
const sides = { left: ['A'], right: ['D'] }, runner = { how: 'keys', runs: true, me: { atX: 500, atY: 720 }, keys: { ...sides, quick: ['Space'] } }, fight = { how: 'keys', target: [red], me: green, keys: sides, seen: 'side' };
const fill = (given, known = {}) => completed({ how: 'keys', keys: sides, ...given }, known, keyFor);

test('what strikes shows a fight, and what only gets past something does not', () => {
  for (const does of ['punch', 'heavy attack', 'throw a knife', 'Dash attack', 'flying kick', 'fire ball', 'shoot, far', 'golpe']) assert.equal(walksFreely({ told: [{ keys: 'J', does }] }), true, does);
  for (const does of ['jump', 'dash', 'leap over the gap', 'jump near the edge', 'roll', 'slide', 'duck', 'boost', 'collect orbs', 'fly', 'pause', 'heal']) for (const when of [undefined, ...(does === 'dash' ? ['far'] : [])]) assert.equal(walksFreely({ controls: [{ keys: 'J', does, when }] }), false, does);
  assert.equal(walksFreely({ told: [{ keys: 'J', when: 'close' }] }), true);
  assert.equal(walksFreely({ given: { target: [red], runs: true } }), false);
  assert.equal(walksFreely({ setups: [runner, { how: 'camera', target: [red] }, null] }), false);
});

test('a figure that walks or fights never plays as a runner, whoever said so', () => {
  const cases = [[{ seen: 'side' }], [{ fire: 'tap' }], [{ actions: ['J: punch'] }], [{}, { running: fight }], [{}, { latest: fight }], [{}, { before: fight }], [{}, { abilities: [{ keys: 'J', does: 'kick', when: 'close' }] }], [{}, { note: { controls: [{ keys: 'J', does: 'slash' }] } }]];
  for (const [given, known] of cases) {
    const { goal, notes } = fill({ runs: true, ...given }, known);
    assert.equal(goal.runs, undefined, JSON.stringify([given, known]));
    assert.match(notes.join(' '), /runs is only for/);
  }
  for (const given of [{}, { target: [red] }, { fire: 'none' }, { actions: ['Space: jump'] }]) assert.equal(fill({ runs: true, ...given }).goal.runs, true, JSON.stringify(given));
});

test('the last way to play hands on a run only for a real runner', () => {
  for (const name of ['running', 'latest']) {
    assert.equal(fill({}, { [name]: runner }).goal.runs, true, name);
    for (const given of [{ seen: 'side' }, { actions: ['J: punch'] }]) {
      const { goal } = fill(given, { [name]: runner });
      assert.deepEqual([goal.runs, goal.me, goal.moving], [undefined, undefined, true], name);
    }
    assert.equal(fill({}, { [name]: { ...runner, seen: 'side' } }).goal.runs, undefined, name);
    assert.equal(fill({}, { [name]: runner, note: { controls: [{ keys: 'K', does: 'kick' }] } }).goal.runs, undefined, name);
  }
});

test('who stands at a place is followed, also in the next play, and a name is found by what moves', () => {
  const { goal } = fill({ target: [at, red] });
  assert.deepEqual([goal.target, goal.moving], [[{ ...at, pick: true }, red], true]);
  const next = fill({ actions: ['J: punch'] }, { running: { ...goal, me: green } }).goal;
  assert.deepEqual([next.target, next.moving], [goal.target, true]);
  assert.equal(next.target[0], goal.target[0]);
  // Clicking at one place is a real way to play.
  for (const how of ['cursor', 'camera']) assert.deepEqual(completed({ how, target: [at] }, {}, keyFor).goal.target, [at], how);
  for (const given of [{ target: [{ name: 'Bo' }], me: green }, { target: [red], me: { name: 'Bo' } }]) { const made = fill(given).goal; assert.deepEqual([made.target, made.me, made.moving], [given.target, given.me, true]); }
});

test('who was picked is kept by color, a name as a name, and a run only when something was dodged', () => {
  const play = { how: 'keys', target: [{ ...at, pick: true }], me: { name: 'Bo' } };
  assert.deepEqual(keepable(play, ['#123456', null]), { how: 'keys', target: [{ color: '#123456' }], me: { name: 'Bo' } });
  assert.equal(keepable(play, []), null);
  assert.deepEqual([0, undefined, 3].map((dodged) => worked({ how: 'keys', runs: true }, { seconds: 60, dodged })), [false, false, true]);
});

function saved(t, ...plays) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-runs-')), file = path.join(folder, 's.json');
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.writeFileSync(file, JSON.stringify(plays.map(([game, play], i) => ({ id: i + 1, game, name: game, view: { x: 1 }, play }))));
  return new GameSetups(file);
}
const ids = ({ items }) => items.map(({ id }) => id), well = { seconds: 60, ownFigureSeenPercent: 90, dodged: 4 }, punch = [{ keys: 'J', does: 'punch' }];

test('a saved run is dropped only where the same game is shown to be a fight, and nothing else is lost', (t) => {
  assert.deepEqual(ids(saved(t, ['a', runner], ['a', fight], ['b', runner], ['c', fight])), [2, 3, 4]);
  const setups = saved(t, ['a', runner], ['b', runner], ['a', { how: 'cursor', target: [red] }]);
  setups.check({ app: 'a' }, [{ keys: 'Space', does: 'jump' }]);
  assert.deepEqual(ids(setups), [1, 2, 3]);
  setups.check({ app: 'a' }, punch);
  assert.deepEqual([ids(setups), ids(new GameSetups(setups.file))], [[2, 3], [2, 3]]);
});

test('fixed places alone and a wrong run are not noted, and a fight takes the wrong run out', (t) => {
  const setups = saved(t, ['a', runner]), front = { app: 'a', title: 'a' };
  assert.equal(setups.note(front, '', { how: 'keys', target: [at], keys: sides }, well), null);
  assert.deepEqual(ids(setups), [1]);
  const kept = setups.note(front, '', fight, well);
  assert.deepEqual(ids(setups), [kept.id]);
  assert.equal(setups.note(front, '', runner, well), null);
  assert.deepEqual(ids(setups), [kept.id]);
});

function table(t, colors, { setups, controls } = {}) {
  const asked = [], bounds = { x: 0, y: 0, width: 1001, height: 1001 }, front = { foreground: '1', process: 10, own: false, title: 'Game', app: 'game', here: true, bounds };
  const state = { seconds: 3, looksPerSecond: 60, targetSeenPercent: 90, sinceTargetSeconds: 0, ownFigureSeenPercent: 95, dodged: 1, learned: { colors, inside: bounds } };
  let over;
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
    asked.push([method, structuredClone(fields)]);
    if (method === 'playFor') return new Promise((resolve) => { over = resolve; });
    if (method === 'quit') { over({ ended: fields.why, played: state }); return true; }
    return method === 'playing' ? state : method === 'state' ? front : method === 'controls' ? { ...front, controls: [], text: '' } : method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : ['findWindows', 'apps'].includes(method) ? [] : true;
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {}, ...(setups && { setups }) });
  if (controls) controller.notes = { items: [], of: () => ({ controls }), told: () => null, namesIn: () => [], hints() {}, learn() {} };
  const session = controller.start('Test', 'Test', 'control');
  t.after(() => controller.playing(session)?.stop());
  return { controller, session, sent: (method) => asked.filter(([name]) => name === method).map(([, fields]) => fields), play: (input) => {
    session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds, data: 'picture' };
    return controller.runTool(session, 'play', { frameId: 'f', ...input }).then(({ text }) => text);
  } };
}

test('a running fight goes on when a run is asked for, and somebody to go for ends a run', async (t) => {
  const task = table(t, ['#ff0000', '#00ff00']);
  await task.play(fight);
  const text = await task.play({ runs: true });
  assert.match(text.leftOut, /runs is only for/);
  assert.equal(task.sent('playFor').length, 1);
  const other = table(t, []);
  await other.play({ how: 'keys', runs: true, keys: sides });
  await other.play({ target: [red] });
  assert.deepEqual(other.sent('playFor').map(({ runs }) => runs), [true, undefined]);
});

test('a place given in the middle of a fight is followed, and goes on by its color', async (t) => {
  const task = table(t, ['#ff0000', '#00ff00']);
  await task.play(fight);
  const text = await task.play({ target: [at] });
  assert.match(text.leftOut, /stands there now/);
  assert.equal(task.sent('playFor').length, 1);
  const changed = task.sent('playStyle').at(-1), pick = changed.targets.find(({ kind }) => kind === 0);
  assert.deepEqual([pick.pick, pick.atX, changed.moving], [true, 700, true]);
  const play = task.controller.playing(task.session), { setup } = play;
  play.learned = { colors: ['#123456', '#00ff00'] };
  const sent = (before) => task.controller.toLookFor(setup, task.controller.thingsOf(setup), 'new', before)[0];
  assert.deepEqual(sent(play), { color: '#123456', kind: 0 });
  assert.equal(sent({ setup, learned: {} }).pick, true);
});

test('a saved run is neither offered nor used when the notes show a fight', async (t) => {
  const setups = saved(t, ['game', runner]), task = table(t, [], { setups, controls: punch });
  assert.equal(task.controller.setupsTold({ app: 'game' }, { app: 'game' }), null);
  assert.deepEqual(ids(setups), []);
  const again = saved(t, ['game', runner]), other = table(t, [], { setups: again, controls: punch }), known = await other.controller.gameKnown(other.session, '1');
  assert.deepEqual([known.latest, ids(again)], [null, []]);
});

test('a wrong runner goes at once when the setups that show the fight are themselves not good enough to stay', (t) => {
  const fs = require('node:fs'), path = require('node:path'), folder = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'wormdive-runs-')), file = path.join(folder, 'setups.json');
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const one = (id, game, play) => ({ id, game, name: game, asked: '', play: { how: 'keys', me: { color: '#00ff00' }, keys: { left: ['A'], right: ['D'] }, ...play }, result: '30 s', when: '2027-01-01' });
  fs.writeFileSync(file, JSON.stringify([one(3, 'arena', { runs: true, fire: 'none' }), one(2, 'arena', { fire: 'tap', target: [{ atX: 5, atY: 5 }] }), one(1, 'real runner', { runs: true, fire: 'none', me: { color: '#ff0000' } })]));
  const { GameSetups } = require('../src/game-setups.cjs');
  assert.deepEqual(new GameSetups(file).items.map(({ id }) => id), [1]);
});

test('a saved way to play lets go of keys that only a menu had named, unless nothing else is known', (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-menu-keys-')), 'setups.json'), attack = { keys: 'X', does: 'heavy attack', when: 'close' }, page = { keys: 'O', does: 'send a sticker', when: 'learn' }, dash = { keys: 'F', does: 'dash', when: 'learn' };
  t.after(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));
  assert.deepEqual(keepable({ ...fight, abilities: [attack, page, dash] }).abilities, [attack, dash]);
  assert.deepEqual(keepable({ ...fight, abilities: [page] }).abilities, [page]);
  fs.writeFileSync(file, JSON.stringify([[attack, page], [page]].map((abilities, i) => ({ id: i + 1, game: 'mudfort', name: 'Mudfort', play: { ...fight, abilities } }))));
  assert.deepEqual(new GameSetups(file).items.map(({ play }) => play.abilities.map(({ keys }) => keys)), [['X'], ['O']]);
  // A fight without a target goes for what moves. It is kept over a restart too.
  fs.writeFileSync(file, JSON.stringify([{ id: 1, game: 'mudfort', name: 'Mudfort', play: { how: 'keys', keys: sides, abilities: [attack, page] } }]));
  assert.deepEqual(new GameSetups(file).items.map(({ play }) => play.abilities), [[attack]]);
  // Named in the same call, before anything of it is in the notes
  assert.deepEqual(fill({ actions: ['X: heavy attack'] }, { abilities: [page] }).goal.abilities.map(({ keys }) => keys), ['X']);
  assert.deepEqual(fill({}, { abilities: [page] }).goal.abilities.map(({ keys }) => keys), ['O']);
});
