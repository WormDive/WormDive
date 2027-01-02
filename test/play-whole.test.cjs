const assert = require('node:assert/strict');
const fs = require('node:fs');
const { mkdtempSync, rmSync } = fs;
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { Controller } = require('../src/controller.cjs');
const { GameNotes } = require('../src/game-notes.cjs');

const area = { x: 0, y: 0, width: 1001, height: 1001 }, red = { color: '#ff0000' };
const word = (text, x, y) => ({ text, x, y, width: 60, height: 16 });
const well = { seconds: 3, looksPerSecond: 60, targetSeenPercent: 90, sinceTargetSeconds: 0, shots: 20, hits: 18, ownFigureSeenPercent: 90, onTargetPercent: 80 };

// A pretend helper in front of a game whose screen shows words.
function table(t, words = []) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wd-whole-')), asked = [];
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  let over;
  const front = { foreground: '1', process: 10, own: false, title: 'Arena', app: 'arena', here: true, bounds: area };
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
    asked.push([method, fields]);
    if (method === 'playFor') return new Promise((resolve) => { over = resolve; });
    if (method === 'quit') { over({ ended: fields.why, played: well }); return true; }
    if (method === 'walk') return { ended: 'stuck', steps: [{ done: true, stuck: false, lost: false, ms: 900 }, { done: false, stuck: true, lost: false, ms: 1500 }], moved: 0.7, view: { x: 2, y: 2, lag: 30 } };
    if (method === 'view') return { inside: area, words };
    if (method === 'pointer') return { shown: true };
    return method === 'playing' ? well : method === 'state' ? front : method === 'controls' ? { ...front, controls: [], text: '' } : method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : ['findWindows', 'apps'].includes(method) ? [] : true;
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {}, notes: new GameNotes(path.join(folder, 'n.json')) });
  controller.observe = async (session) => { session.frame = { id: 'g', time: Date.now(), foreground: '1', bounds: area, data: 'new picture' }; return { text: { frameId: 'g' }, image: 'i' }; };
  const session = controller.start('Test', 'Test', 'control');
  const use = (tool, input) => { session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: area, data: 'old picture' }; return controller.runTool(session, tool, { frameId: 'f', ...input }); };
  return { controller, session, use, front, sent: (method) => asked.filter(([name]) => name === method).map(([, fields]) => fields), stop: () => controller.playing(session)?.stop() };
}

test('a call in sentences plays at once, with every key that it names', async (t) => {
  const task = table(t), { text } = await task.use('play', { how: 'cursor', keys: { left: ['A'], right: ['D'] }, fire: 'hold', actions: ['Move and attack enemies', 'Q: spin attack, close, every 8 s', 'Use right click for a heavy attack that reaches far and does a lot of damage to everybody who stands there'] });
  const [sent] = task.sent('playFor');
  assert.deepEqual([text.playing, sent.moving, sent.abilities.buttons], [true, true, [['Q'], ['RButton']]]);
  assert.deepEqual(sent.abilities.list.map(({ name, when, every }) => [name, when, every]).slice(0, 1), [['Q', 'close', 8000]]);
  assert.match(text.leftOut, /names no key/);
  await task.stop();
});

test('keys on the screen and what was said before are used without being told again', async (t) => {
  const task = table(t, [word('Q Dash', 100, 950), word('E Heal', 200, 950), word('R Bomb', 300, 950)]);
  await task.use('play', { how: 'cursor', target: [red], keys: { up: ['W'] } });
  assert.deepEqual(task.sent('playFor')[0].abilities.list.map(({ name }) => name).sort(), ['E', 'Q', 'R']);
  await task.controller.heard(task.session, 'right click is the heavy attack');
  await task.stop();
  await task.use('play', { how: 'cursor', target: [red] });
  const [, again] = task.sent('playFor');
  assert.ok(again.abilities.buttons.some(([key]) => key === 'RButton'));
  assert.deepEqual(again.up, ['W']);
  await task.stop();
});

test('another ability in the middle of a play is added without a break', async (t) => {
  const task = table(t);
  await task.use('play', { how: 'cursor', target: [red], actions: ['Q: kick'] });
  const { text } = await task.use('play', { actions: ['E: block, danger'] });
  assert.equal(task.sent('playFor').length, 1);
  assert.match(text.goesOn, /abilities/);
  assert.deepEqual(task.sent('playStyle')[0].abilities.buttons, [['E'], ['Q']]);
  await task.stop();
});

test('a way through a level is carried out at once, and the next picture comes with the answer', async (t) => {
  const task = table(t), { text, image } = await task.use('walk', { steps: [{ toX: 500, toY: 400, ms: 900, until: 'near' }, { turn: 90, ms: 500, until: 'stuck' }, { go: ['forward', 'left'], jump: 'repeat', ms: 2000 }] });
  const [sent] = task.sent('walk');
  assert.deepEqual([sent.how, sent.keys.up, sent.keys.jump, sent.steps.map(({ go, until }) => [go.join(), until])], ['camera', ['W'], ['Space'], [['forward', 'near'], ['', undefined], ['forward,left', undefined]]]);
  assert.deepEqual([image, text.screen.frameId], ['i', 'g']);
  assert.match(text.next, /stuck at step 2/);
  await task.use('walk', { steps: [{ toX: 1, toY: 1, ms: 100 }] });
  assert.equal(task.sent('walk')[1].view.x, 2);
  await assert.rejects(task.use('walk', { steps: [{ press: ['Alt'], ms: 100 }] }), /cannot use/);
});

test('in a program with many games, the notes of one do not get into another', async (t) => {
  const task = table(t);
  await task.use('play', { how: 'cursor', target: [red], game: 'Sword Tower', actions: ['Q: kick'], about: 'Clear every room. Doors open when all are gone.' });
  await task.stop();
  assert.equal(task.controller.notes.of(task.front), null);
  assert.equal(task.controller.notes.of({ app: 'arena/Sword Tower', title: '' }).rules.length, 2);
  assert.deepEqual(task.controller.notes.namesIn(task.front), ['Sword Tower']);
});

test('attack keys that were given as quick are used to attack, and never kept as jump keys', async (t) => {
  const task = table(t), walk = { left: ['Left'], right: ['Right'], up: ['Up'], down: ['Down'] };
  const call = { how: 'keys', me: { atX: 430, atY: 480 }, keys: { ...walk, quick: ['X', 'C'] }, seen: 'side', actions: ['Z', 'V'], about: 'Stay on the platform.' };
  await task.use('play', call);
  const { text } = await task.use('play', call);
  const [sent] = task.sent('playFor');
  // Keys that are all unknown are learned by trying. Nothing of it may be lost, and nothing jumps with an attack.
  assert.deepEqual([...(sent.abilities ?? sent.actions).buttons.flat()].sort(), ['C', 'V', 'X', 'Z']);
  assert.deepEqual([sent.act, sent.side, sent.moving], [undefined, true, true]);
  assert.match(text.leftOut, /quick is only for one key/);
  assert.equal(task.controller.notes.of(task.front).move.jump, undefined);
  await task.stop();
});

test('the page with the keys is read even when it is closed again at once', async (t) => {
  const task = table(t);
  assert.match((await task.use('play', { how: 'keys', keys: { left: ['Left'], right: ['Right'] }, actions: ['C', 'X'] })).text.learnFirst, /controls/);
  const words = [['Light Attack', 'C'], ['Heavy Attack', 'X'], ['Dodge', 'Z'], ['Jump', 'Space']].flatMap(([does, key], i) => [{ ...word(does, 200, 200 + i * 40), width: 120 }, { ...word(key, 600, 200 + i * 40), width: 20 }]), { request } = task.controller.native;
  task.controller.native.request = (method, fields) => method === 'view' ? Promise.resolve({ inside: area, words }) : request(method, fields);
  await task.controller.sawKeys(task.session, 'Documents');
  assert.ok(!task.controller.notes.of(task.front).controls.some(({ does }) => does));
  await task.controller.sawKeys(task.session, 'CONTROLS');
  const { controls } = task.controller.notes.of(task.front), does = (key) => controls.find(({ keys }) => keys === key)?.does;
  assert.deepEqual([does('C'), does('X'), does('Z')], ['Light Attack', 'Heavy Attack', 'Dodge']);
});

test('keys that nobody knows are looked up before the first round, once, and nothing else has to wait', async (t) => {
  const walk = { left: ['A'], right: ['D'] }, began = (task) => task.sent('playFor').length;
  // Each has its own table, so all of them can play at the same time.
  const blinds = Promise.all([{ how: 'keys', keys: walk, actions: ['J', 'K'] }, { how: 'keys', keys: walk, fire: 'hold', fireWith: 'J' }, { how: 'cursor', target: [red], actions: ['Q', 'E'] }, { how: 'camera', target: [red], actions: ['F'] }].map(async (blind) => {
    const task = table(t), { text } = await task.use('play', blind);
    assert.deepEqual([text.performed, began(task)], [false, 0], JSON.stringify(blind));
    assert.match(text.learnFirst, /controls.*search the web/);
    // Some games show their keys nowhere. Then they are tried out.
    await task.use('play', blind);
    assert.equal(began(task), 1, JSON.stringify(blind));
    await task.stop();
  }));
  const clears = Promise.all([{ how: 'camera', target: [red] }, { how: 'cursor', target: [red], fire: 'hold' }, { how: 'keys', keys: walk, target: [red] }, { how: 'keys', keys: walk, actions: ['J: punch', 'K'] }, { how: 'keys', keys: walk, runs: true }].map(async (clear) => {
    const task = table(t);
    await task.use('play', clear);
    assert.equal(began(task), 1, JSON.stringify(clear));
    await task.stop();
  }));
  // The keys stand on the screen, so they are known.
  const shown = table(t, [word('J Punch', 100, 950), word('K Block', 200, 950)]);
  await shown.use('play', { how: 'keys', keys: walk, actions: ['J', 'K'] });
  assert.equal(began(shown), 1);
  await shown.stop();
  await Promise.all([blinds, clears]);
});

test('a remark about the ground changes the running play, and one that only says something is told as that', async (t) => {
  const task = table(t);
  await task.use('play', { how: 'keys', keys: { left: ['Left'], right: ['Right'] }, actions: ['C: kick', 'X: punch'] });
  const only = await task.use('play', { about: 'Stay on the map.' });
  assert.match(only.text.goesOn, /Nothing in how it plays has changed/);
  const { text } = await task.use('play', { seen: 'side', stay: { x: 300, y: 200, toX: 700, toY: 600 } });
  assert.match(text.goesOn, /ground/);
  const [style] = task.sent('playStyle');
  assert.deepEqual([style.side, style.stay.toX, task.sent('playFor').length], [true, 700, 1]);
  await task.stop();
});

test('a way to play that worked before begins at once, and its view is kept', async (t) => {
  const { GameSetups } = require('../src/game-setups.cjs'), folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-before-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const setups = new GameSetups(path.join(folder, 's.json')), play = { how: 'keys', keys: { left: ['A'], right: ['D'] }, actions: ['J', 'K'], seen: 'above' };
  const task = table(t);
  const kept = setups.note(task.front, 'play it', play, { seconds: 60, ownFigureSeenPercent: 90 });
  assert.equal(kept?.play.seen, 'above');
  task.controller.setups = setups;
  const { text } = await task.use('play', { asBefore: kept.id });
  assert.deepEqual([text.learnFirst, task.sent('playFor').length, task.sent('playFor')[0].side], [undefined, 1, false]);
  await task.stop();
});

test('the controls page is read before the first play of a game that nobody knows', async (t) => {
  const task = table(t), { request } = task.controller.native;
  task.session.kinds = ['games'];
  task.controller.native.request = (method, fields) => method === 'view' ? Promise.resolve({ inside: area, words: [{ ...word('Dodge', 200, 200), width: 120 }, { ...word('Z', 600, 200), width: 20 }, { ...word('Kick', 200, 240), width: 120 }, { ...word('C', 600, 240), width: 20 }] }) : request(method, fields);
  await task.controller.sawKeys(task.session, 'Key bindings');
  assert.equal(task.controller.notes.of(task.front)?.controls.find(({ keys }) => keys === 'Z')?.does, 'Dodge');
});
