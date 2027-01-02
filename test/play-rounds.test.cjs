const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { Playing, trouble, useless } = require('../src/playing.cjs');
const { whatItSays } = require('../src/round-words.cjs');
const { useSense } = require('../src/nearest.cjs');
const { WordSense } = require('../src/word-sense.cjs');

const built = path.join(__dirname, '..', 'build', 'meaning'), ready = fs.existsSync(path.join(built, 'words.bin'));
const bounds = { x: 0, y: 0, width: 1001, height: 1001 };
const pass = (time) => new Promise((resolve) => { setTimeout(resolve, time); });

test('the end of a round says whether it was won or lost, or that nobody knows', () => {
  const went = (text, before) => whatItSays(text, before)?.outcome;
  for (const text of ['Level complete', 'You win!', 'Race finished', 'GAME OVER\nYou win', 'Stage 3 cleared\nNext level', 'Nivel completado\nJugar de nuevo']) assert.equal(went(text), 'won', text);
  for (const text of ['Game over', 'You died', 'Mission failed\nRetry', 'Spiel vorbei', 'You were killed by Max']) assert.equal(went(text), 'lost', text);
  for (const text of ['Main menu\nOptions', 'Results\nPlay again', 'Retry', 'Victory\nDefeat\nPlay again', 'Paused']) assert.equal(went(text), null, text);
  assert.equal(went('You win\nPlay again', new Set(['you win'])), null, 'What always stands there says nothing');
});

test('other words for it are understood by their meaning', { skip: !ready }, () => {
  useSense(new WordSense(built));
  try {
    for (const [text, way] of [['You are victorious\nPlay again', 'won'], ['Your team won\nPlay again', 'won'], ['You are dead\nRetry', 'lost'], ['Stage failed\nRetry', 'lost'], ['Du hast verloren\nNochmal spielen', 'lost'], ['Time is up\nPlay again', null], ['Try again', null]]) assert.equal(whatItSays(text)?.outcome, way, text);
  } finally { useSense(null); }
});

// A play that goes on until somebody ends it
function playing(state, { goal = null, words } = {}) {
  const asked = [];
  let over;
  const native = { async request(method, fields) { asked.push([method, fields]); if (method === 'quit') over({ ended: fields.why }); return method === 'playing' ? state : true; } };
  const play = new Playing({ native, allowed: new Set(), run: new Promise((resolve) => { over = resolve; }), goal, window: '1', words: words && (async () => words.text), pace: 10 });
  return { play, asked };
}

test('the outcome goes to the helper and into the result', async () => {
  const words = { text: 'Score' }, state = { seconds: 5, resting: false, targetSeenPercent: 90, sinceTargetSeconds: 0, scenes: 0 }, { play, asked } = playing(state, { goal: { how: 'camera' }, words });
  await play.signs(state);
  words.text = 'Score\nGame over';
  await play.signs({ ...state, resting: true });
  assert.equal((await play.done).outcome, 'lost');
  assert.equal(asked.find(([method]) => method === 'quit')[1].outcome, 'lost');
  const stopped = playing(state, { goal: { how: 'camera' } });
  await stopped.play.stop();
  assert.ok(!('outcome' in stopped.play.result));
});

test('rules notice an end screen too, but not while they still react to something', async () => {
  const words = { text: 'Score\nRestart' }, state = { seconds: 5, reactions: [3], checksPerSecond: 60 }, { play } = playing(state, { words });
  await play.state();
  await play.signs(state);
  words.text = 'Score\nRestart\nYou win';
  Object.assign(play, { readAt: 0 });
  await play.signs(state);
  assert.equal(play.result, null);
  Object.assign(play, { actedAt: Date.now() - 4000, readAt: 0 });
  play.guard();
  assert.equal((await play.done).outcome, 'won');
});

test('keys that move nothing are noticed after some seconds', async () => {
  const goal = { how: 'keys', moving: true }, state = { seconds: 9, targetSeenPercent: 90, ownFigureSeenPercent: 90, sinceTargetSeconds: 0, movedByKeys: false };
  assert.equal(trouble(state, goal, 3), null);
  assert.match(trouble(state, goal, 5), /menu.*other keys/s);
  for (const more of [{ movedByKeys: null }, { movedByKeys: true }, { resting: true }]) assert.equal(trouble({ ...state, ...more }, goal, 5), null);
  const { play } = playing(state, { goal });
  await play.state();
  play.still -= 5000;
  assert.match((await play.guard()).warning, /nothing moves by them/);
  state.movedByKeys = true;
  await play.state();
  assert.equal(play.still, null);
  await play.stop();
});

test('to click one place again and again is a way to play', () => {
  const now = { seconds: 40, fixedTarget: true, shots: 50, hits: 0, targetSeenPercent: 100, sinceTargetSeconds: 0 };
  assert.deepEqual([trouble(now, { how: 'cursor', fire: 'tap' }), useless(now, now, { fire: 'tap' })], [null, null]);
  assert.match(useless(now, now, { fire: 'hold' }), /fixed place/);
  assert.match(useless(now, now, { fire: 'tap', abilities: [{}] }), /fixed place/);
  assert.match(trouble({ ...now, fixedTarget: false }, { how: 'cursor', fire: 'tap' }), /atX,atY with fire tap/);
});

// A pretend PC with one window, whose words and title can change
function pc() {
  const asked = [], front = { foreground: '1', process: 10, own: false, here: true, app: 'chrome', title: 'Star Miner', bounds }, screen = { lines: [] };
  const overs = {};
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
    asked.push([method, fields]);
    if (method === 'state') return { ...front };
    if (method === 'view') return { inside: bounds, words: screen.lines.map((text, i) => ({ text, x: 400, y: 100 + 60 * i, width: 200, height: 30 })), text: screen.lines.join('\n') };
    if (['react', 'playFor'].includes(method)) return new Promise((resolve) => { overs.now = resolve; });
    if (method === 'quit') { overs.now({ ended: fields.why, seconds: 3, checksPerSecond: 60, reactions: [1], played: { seconds: 3, looksPerSecond: 60 } }); return true; }
    if (method === 'playing') return { seconds: 3, looksPerSecond: 60, checksPerSecond: 60, reactions: [1], targetSeenPercent: 90, sinceTargetSeconds: 0 };
    return method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : ['findWindows', 'apps', 'browsers'].includes(method) ? [] : true;
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {} }), session = controller.start('Test', 'Test', 'control');
  const call = (name, input) => { session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds, data: 'picture' }; return controller.runTool(session, name, { frameId: 'f', ...input }).then(({ text }) => text); };
  return { controller, session, asked, front, screen, call, count: (name) => asked.filter(([method]) => method === name).length };
}

test('without knowing what always stands there, no button that looks like a new round is pressed', async () => {
  const { controller, session, screen, asked } = pc(), frame = { bounds, foreground: '1' };
  screen.lines = ['New game', 'Score'];
  const learner = { window: { handle: '1', area: bounds }, saved: {}, restarts: { for: () => null }, wait: () => pass(1), owner: { clock: 100, save() {}, open() {} }, keyNames: () => [] };
  const next = (play) => controller.nextRound({ session, frame, play, learner, signal: session.abort.signal });
  assert.equal(await next({ usual: null }), false);
  assert.deepEqual([learner.unsure, asked.some(([method]) => method === 'action')], [true, false]);
  learner.saved.always = ['new game'];
  await next({ usual: null });
  assert.ok(!learner.unsure && !asked.some(([method]) => method === 'action'), 'What always stood there is no end');
  const play = { usual: new Set(['score']) };
  screen.lines = ['Score', 'You died', 'Play again'];
  controller.input = async () => { screen.lines = ['Score']; return true; };
  assert.equal(await next(play), true);
  assert.equal(play.outcome, 'lost');
});

test('each game in a window has its own notes and its keys are read, and a new name takes over', async () => {
  const { controller, session, front, count } = pc(), learned = [], moved = [];
  controller.notes = { of: () => null, namesIn: () => [], hints: (one) => learned.push(one.title), moveTo: (_from, to) => moved.push(to.title), learn() {}, told: () => null, items: [] };
  const known = (named) => controller.gameKnown(session, '1', named);
  const views = () => count('view');
  await known(); await known();
  assert.equal(views(), 1);
  front.title = 'Moon Racer';
  await known();
  assert.equal(views(), 2);
  Object.assign(front, { app: 'launcher', title: 'Launcher' });
  assert.equal((await known('Alpha')).front.title, 'Alpha');
  assert.equal((await known()).front.title, 'Alpha');
  assert.equal((await known('Beta')).front.title, 'Beta');
  assert.equal(views(), 4);
  assert.deepEqual(moved, []);
});

test('rules say that they ended a play, and hear what is said about the game', async () => {
  const { controller, session, call } = pc(), rule = { when: 'changes', x: 1, y: 1, toX: 50, toY: 50, do: 'press', keys: ['Space'] };
  await call('play', { how: 'cursor', target: [{ color: '#ff0000' }] });
  const text = await call('react', { rules: [rule] });
  assert.equal(text.playing, true);
  assert.match(text.endedPlay, /call play again/);
  assert.equal(controller.playing(session).window, '1');
  const heard = [];
  controller.notes = { of: () => null, namesIn: () => [], hints() {}, moveTo() {}, learn() {}, heard: (_front, said) => heard.push(said), items: [] };
  await controller.heard(session, 'the red ones are friends');
  assert.deepEqual(heard, ['the red ones are friends']);
  await controller.playing(session).stop();
  assert.ok(!(await call('react', { rules: [rule] })).endedPlay);
  await controller.playing(session).stop();
});

test('who was picked at a place is followed by color in the next round', async () => {
  const { controller, session } = pc(), sent = [], play = { count: 0, again() {}, kept() {}, usual: new Set(['score']) }, me = { atX: 10, atY: 10, kind: 2 };
  const learner = { window: { handle: '1', area: bounds }, saved: {}, who: () => 'goal', begin() {}, style: () => ({}), saw() {}, known: () => ({}), end: async () => {}, teach() {}, close: async () => {}, told: () => null };
  controller.keepPlaces = () => {};
  controller.beginRound = async (_session, _play, request) => { sent.push(request().targets); return { ended: 'the round stopped', played: { seconds: 20, targetSeenPercent: 90, learned: { colors: ['#FF0000', null] } } }; };
  controller.nextRound = async () => true;
  await controller.playRounds({ session, frame: { bounds, foreground: '1' }, request: { targets: [{ atX: 500, atY: 500, pick: true, kind: 0 }, me] }, play, learner, limits: { rounds: 2, until: Infinity }, signal: session.abort.signal });
  assert.equal(sent[0][0].pick, true);
  assert.deepEqual(sent[1], [{ color: '#FF0000', kind: 0 }, me]);
});

test('a button that opened another challenge is not pressed again, and the AI hears of it', async () => {
  const { controller, session } = pc(), frame = { bounds, foreground: '1' }, { Restarts } = require('../src/restarts.cjs'), way = { click: { x: 900, y: 900 } };
  const learner = { window: { handle: '1', area: bounds }, saved: { restart: way }, restarts: new Restarts([{ words: ['game over'], way }]), who: () => 'goal', begin() {}, style: () => ({}), saw() {}, known: () => ({}), end: async () => {}, teach() {}, close: async () => {}, told: () => null };
  const play = { count: 0, again() {}, kept() {}, usual: new Set(['score']) }, rounds = [90, 85, 0, 90];
  let begun = 0;
  controller.keepPlaces = () => {};
  controller.beginRound = async () => ({ ended: 'the round stopped', played: { seconds: 20, targetSeenPercent: rounds[begun] } });
  controller.nextRound = async () => { begun++; play.begunBy = way; return true; };
  const result = await controller.playRounds({ session, frame, request: {}, play, learner, limits: { rounds: 0, until: Infinity }, signal: session.abort.signal });
  assert.equal(begun, 2);
  assert.match(result.next, /something else/);
  assert.deepEqual([learner.restarts.steps, learner.saved.restart], [[], undefined]);
});

// A fight with keys whose screen is looked at again and again. Each entry is what stands there at one look.
async function fight(pages, { state = {}, more = {}, late = 0 } = {}) {
  const words = { text: '' }, now = { seconds: 30, resting: false, targetSeenPercent: 90, sinceTargetSeconds: 0, scenes: 0, ...state }, { play, asked } = playing(now, { goal: { how: 'keys' }, words });
  Object.assign(play, more);
  for (const text of pages) {
    words.text = text; play.readAt = 0;
    if (play.left && late) play.left.at -= late;
    await play.signs({ ...now, resting: play.told || false });
    if (play.result) break;
    await pass(0);
  }
  await pass(5);
  return { play, told: asked.filter(([method]) => method === 'tellPlay').map(([, fields]) => fields.what), quit: asked.find(([method]) => method === 'quit')?.[1] };
}
const hud = 'Round 2\nPlayer one\nMirado', rewards = 'Next\nReport\nDamage dealt\nDamage taken\nGold earned\nAccount level\nDaily bonus\nFavourite stage', again = (text, many) => Array(many).fill(text);

test('a page after the match lets the hands rest at once and ends the round when it stays', async () => {
  const short = await fight([...again(hud, 4), rewards, rewards]);
  assert.match(short.told.at(-1), /something else/);
  assert.equal(short.quit, undefined);
  const long = await fight([...again(hud, 4), ...again(rewards, 7)], { late: 2000 });
  assert.match(long.quit.why, /^the screen says something else than while it played/);
  assert.equal(long.quit.outcome, null);
  // The names stand in the table too, and then only the one over the own figure says that it is gone.
  const table = hud + '\n' + rewards + '\nPrestige', tags = { list: [{ name: 'Player one' }], lostOwn: true };
  assert.ok((await fight([...again(hud, 4), ...again(table, 7)], { late: 2000, more: { tags } })).quit);
  assert.equal((await fight([...again(hud, 4), ...again(table, 7)], { late: 2000 })).quit, undefined);
});

test('words in the middle of a fight end nothing, and a page that goes away again lets it play on', async () => {
  const feed = [hud + '\nTom: nice one', hud + '\nBob knocked out Tom\nDouble', hud + '\n12 hit combo\nGreat\nPerfect', 'Great\nPerfect\nUnstoppable', 'Round 2\nMirado\nTom: hey\nBob: hello\nTom: again\nBob: sure\nTom: go'];
  for (const text of feed) { const { told, quit } = await fight([...again(hud, 4), ...again(text, 3)], { late: 9000 }); assert.deepEqual([told, quit], [[], undefined], text); }
  // One look alone says nothing.
  assert.deepEqual((await fight([...again(hud, 4), rewards, hud, rewards, hud])).told, []);
  const back = await fight([...again(hud, 4), rewards, rewards, hud]);
  assert.deepEqual([back.told.length, back.told.at(-1), back.quit], [2, undefined, undefined]);
  // It was begun in a lobby. The fight that follows has fewer words, and is what counts from then on.
  const lobby = await fight([...again(rewards, 5), ...again('Stage one\nFirst to three\nPlayer one\nMirado\nStocks left\nSudden death', 7), ...again(rewards + '\nPrestige\nShare', 2)], { late: 9000 });
  assert.deepEqual([lobby.told.length, lobby.quit], [1, undefined]);
});

test('a fight with keys is read every few seconds without any doubt, also while the AI thinks', { timeout: 20_000 }, async () => {
  const { play } = playing({ seconds: 30, resting: false, targetSeenPercent: 90, sinceTargetSeconds: 0, scenes: 0 }, { goal: { how: 'keys' }, words: { text: hud } });
  let read = 0; const { words } = play; play.words = () => { read++; return words(); };
  const state = { seconds: 30, resting: false, targetSeenPercent: 90, sinceTargetSeconds: 0, scenes: 0 };
  await play.signs(state);
  play.readAt = Date.now() - 1500; await play.signs(state);
  assert.equal(read, 1, 'Not more often than needed');
  play.readAt = Date.now() - 2600; await play.signs(state);
  assert.equal(read, 2);
  // Nobody guards it now.
  play.readAt = play.lookedAt = 0;
  play.keepsLooking();
  await pass(100);
  assert.equal(read, 3);
  await play.stop();
});
