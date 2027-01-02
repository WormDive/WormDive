// What is said and typed while a game runs: stops, corrections, advice, keys that are not wanted, and what it costs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');
const { EventEmitter } = require('node:events');
const { Controller } = require('../src/controller.cjs');
const { GameNotes, rotation, allowed } = require('../src/game-notes.cjs');
const { LiveTalk } = require('../src/live-talk.cjs');
const { stopsPlay, vents, oneOrder } = require('../src/play-words.cjs');
const { completed, saidOfKeys } = require('../src/play-plan.cjs');
const { placeOf, parseTaskTalk, needsFront, usesScreen } = require('../src/side-tasks.cjs');
const { parseWake, parseFollowUp, parseSignal, parseAnswer, judgesLast, corrects, otherName } = require('../src/wake-phrase.cjs');
const { Remarks, toneOf, TELLS } = require('../src/remarks.cjs');
const { setTimeout: delay } = require('node:timers/promises');
const { parseCommand, openingStep, leadingSteps } = require('../src/local-commands.cjs');
const smallTalk = require('../src/small-talk.cjs');
const standing = require('../src/standing.cjs');
const { besidesGame } = require('../src/providers.cjs');
const { windowsKey } = require('../src/screen-keys.cjs');
const { Meaning } = require('../src/meaning.cjs');
const { useSense } = require('../src/nearest.cjs');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8').replaceAll('\r\n', '\n');
const part = (from, to) => { const at = SOURCE.indexOf(from), end = SOURCE.indexOf(to, at); assert.ok(at >= 0 && end > at, from); return SOURCE.slice(at, end); };
const plain = (value) => JSON.parse(JSON.stringify(value ?? null));
const keyFor = (key) => windowsKey(key) ?? null;
// The model of what words mean, as in the app
const built = path.join(__dirname, '..', 'build', 'meaning'), skip = !fs.existsSync(path.join(built, 'deeds.bin'));
if (!skip) useSense(new Meaning(built, path.join(os.tmpdir(), 'wormdive-none.json')).sense);

test('whatever plainly means stop stops, and what may mean it lets the keys go', () => {
  for (const text of ['stop', 'Stop stop stop!', 'okay stop', 'halt', 'stop playing', 'stop the game please', 'no no quit it', 'that’s enough', 'dude stop', 'I told you to stop', 'we have played enough', 'stop already oh my god', 'hör auf', 'basta']) assert.equal(stopsPlay(text), 'stop', text);
  for (const text of ['never mind', 'forget it', 'end it', 'I have to leave', 'quit the game', 'okay let me do it myself now', 'Use the shield. Never mind.']) assert.equal(stopsPlay(text), 'maybe', text);
});

test('a correction or a move in the game stops nothing', () => {
  for (const text of ['stop attacking', 'stop running into the wall', 'don’t stop now', 'stop the train at the second station', 'quit going in alone', 'stop blocking and hit back', 'keep hitting him until he stops', 'finish the level', 'leave the cave', 'not good enough try harder', 'you never stop to heal', 'hold on']) assert.equal(stopsPlay(text), null, text);
});

test('anger is told apart from advice, and one word can be an order', () => {
  for (const text of ['you idiot', 'what the hell', 'damn it']) assert.ok(vents(text), text);
  for (const text of ['the boss is weak against fire', 'block more']) assert.ok(!vents(text), text);
  for (const text of ['block', 'Jump!', 'dodge', 'restart', 'next']) assert.ok(oneOrder(text), text);
  for (const text of ['yeah', 'um', 'thanks', 'okay']) assert.ok(!oneOrder(text), text);
});

test('which keys are not to be pressed, and which may be again', () => {
  for (const [text, never, again] of [['don’t press Q', ['Q'], []], ['never use E and R', ['E', 'R'], []], ['why do you keep hitting F', ['F'], []], ['lay off Q', ['Q'], []], ['please stop right clicking', ['RightMouse'], []],
    ['you can use Q again', [], ['Q']], ['press F to block', [], ['F']], ['stop pressing Q so much', [], []], ['don’t use E when he is close', [], []], ['never stop using Q', [], []], ['Q heals you', [], []]]) {
    const said = saidOfKeys(text, keyFor);
    assert.deepEqual([said.never, said.again], [never, again], text);
  }
});

function notes(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-said-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return new GameNotes(path.join(folder, 'n.json'));
}
const game = { app: 'arena', title: 'Arena' };

test('a key that the user forbids is kept, left out everywhere, told to the AI, and can be allowed again', (t) => {
  const kept = notes(t), hear = (text) => kept.heard(game, text, saidOfKeys(text, keyFor));
  kept.learn(game, { controls: [{ keys: 'Q', does: 'heavy attack' }, { keys: 'E', does: 'heal' }] }, 'ai');
  hear('don’t press Q');
  let note = kept.of(game);
  assert.deepEqual(note.never, ['Q']);
  assert.match(JSON.stringify(kept.told(game)), /neverPress/);
  const plan = rotation(note);
  assert.deepEqual([plan.abilities.map(({ keys }) => keys), plan.never], [['E'], ['Q']]);
  const { goal, notes: said } = completed({ how: 'cursor', target: [{ color: '#ff0000' }], actions: ['Q: heavy attack, close', 'R: dash'] }, { never: note.never }, keyFor);
  assert.ok(!goal.abilities.some(({ keys }) => keys === 'Q') && goal.abilities.some(({ keys }) => keys === 'R'));
  assert.match(said.join(' '), /does not want Q pressed/);
  hear('you can use Q again');
  note = kept.of(game);
  assert.deepEqual([note.never, rotation(note).abilities.length], [[], 2]);
  hear('never use the heavy attack');
  assert.deepEqual(kept.of(game).never, ['Q'], 'A key can be named by what it does');
  assert.deepEqual(new GameNotes(kept.file).of(game).never, ['Q'], 'It is saved');
  assert.equal(JSON.stringify(kept.list()).split('not to be pressed').length, 2);
  assert.deepEqual(kept.of(game).said, [], 'It is no advice beside that');
  hear('don’t use E when he is close');
  hear('don’t press R, it wastes your energy');
  assert.equal(kept.of(game).said.length, 2, 'What holds only at times, or gives a reason, is kept');
  hear('R is fine now');
  assert.deepEqual(kept.of(game).said, ['don’t use E when he is close']);
  assert.ok(!allowed(['Q'])('Q+E') && allowed(['Q'])('E'), 'Also together with another key');
});

test('the newer of two remarks on the same question holds, and the others stay', (t) => {
  const kept = notes(t), said = (...all) => { kept.items = []; for (const text of all) kept.heard(game, text); return kept.of(game)?.said ?? []; };
  for (const [older, newer] of [['always use the heavy attack', 'never use the heavy attack'], ['stay close to him', 'keep your distance'], ['heal below 30 percent', 'heal at 50 percent'], ['take the upper path', 'take the lower path'], ['the chest is empty', 'the chest is not empty']]) assert.deepEqual(said(older, newer), [newer]);
  for (const both of [['use the sword', 'pick up the coins'], ['use the shield when he charges', 'use the shield when he jumps'], ['room 1 has a chest', 'room 2 has a chest']]) assert.deepEqual(said(...both), both);
  for (const text of ['you idiot what was that', 'turn the volume down', 'I have to go', 'who is winning', 'you can stop now']) assert.deepEqual(said(text), [], text);
  const other = notes(t);
  other.heard(game, 'send Dan a message that I am late', undefined, false);
  assert.ok(!other.of(game)?.said.length, 'What is about something else is not kept');
});

test('a way to play is no second job, and a correction stops no task', () => {
  const inside = { outside: false }, outside = { outside: true };
  for (const text of ['jump and attack at the same time', 'meanwhile dodge his attacks', 'use the shield in the background']) assert.equal(placeOf(text, 'play this game', undefined, inside).where, 'change', text);
  assert.notEqual(placeOf('look up the combos on the web', 'play this game', undefined, outside).where, 'ask', 'No question in the middle of a round');
  const tasks = [{ text: 'play and attack the red ones', state: 'screen' }], playing = { playing: true };
  for (const text of ['stop attacking', 'stop attacking the red one', 'what the hell are you doing', 'skip the red ones']) assert.equal(parseTaskTalk(text, tasks, playing), null, text);
  assert.equal(parseTaskTalk('stop the attack task', tasks, playing)?.what, 'stop');
  assert.equal(parseTaskTalk('what are you doing', [...tasks, { text: 'write the letter', state: 'working' }], playing)?.what, 'list');
});

// The parts of the main process that hear what is said.
function main({ playing = true, needName = true, session = { gameWindow: '1', request: 'Play' } } = {}) {
  const did = [], controller = { session, generation: 1, stops: 0, review: null, messages: [], display: 'D', playing: () => playing ? { window: '1' } : null, snapshot: () => ({}), message() {}, emit() {}, stop: () => did.push('stop'), letGo: () => did.push('keys'), heard: async () => {}, reportError: (text) => text && did.push('error ' + text),
    lookAhead: async () => { did.push('look'); throw new Error('No window'); }, native: { async request(method, fields) { did.push([method, fields]); return { level: 40 }; } } };
  const world = { controller, settings: { wakeWord: 'WormDive', needName, followUps: true }, meaning: null, besidesGame, stopsPlay, oneOrder, parseWake, parseFollowUp, parseSignal, parseAnswer, corrects, otherName, GOES_ON: [], ENDS: [], away: new Set(), Date, Promise, setTimeout: () => {}, clearTimeout() {}, side: { tasks: [], list: () => [] }, parseTaskTalk, voiceMode: 'control', voiceLine: { join: () => ({ async turn() {}, leave() {} }) }, ArrayBuffer, showing: {}, hud: {}, aside: () => null, send() {},
    obey: (signal) => { did.push(signal); return true; }, renderState() {}, recognize: async () => world.words, withoutNods: (text) => text, respond() {}, asksUser: () => false, handsFree: { pending: 0, followUntil: Infinity, after: 'during' }, submitPrompt: async ({ text, unsure }) => did.push([text, !!unsure]), voiceDraft: { current: {} }, bubbleVisible: false, quickModel: { prepare() {} } };
  const parts = [part('const HEARD = [', '// unsure: heard without the name, and it may'), part('const signalIn = ', '\n') + '\n' + part('const signalOf = ', '\n'), part('function understand(', '\n}\n') + '\n}', part('function peekAhead(', '\n}\n') + '\n}', part('async function answerSpeech(', '\n}\n') + '\n}'];
  runInNewContext(parts.join('\n') + '\nObject.assign(globalThis, { inGame, endsPlay, saysStop, soundSteps, signalOf, promptsWith, withHow, HEARD, ADVICE, OPEN_MICROPHONE });', world);
  const say = async (text) => { did.length = 0; world.words = text; await world.answerSpeech({ audio: null, began: Date.now(), listening: world.handsFree, before: null, stops: 0 }).catch((error) => did.push('error ' + error.message)); return plain(did); };
  return { world, say, did, controller };
}

test('spoken words during a game stop it here, or let its keys go, or are passed on', async () => {
  const { say } = main();
  for (const text of ['stop', 'stop stop stop', 'okay stop', 'WormDive, stop', 'WormDive stop the game', 'halt']) assert.deepEqual(await say(text), ['stop'], text);
  for (const text of ['never mind', 'WormDive, never mind', 'Use the shield. Never mind.']) { const did = await say(text); assert.ok(did[0] === 'keys' && !did.includes('stop'), text + ' ' + JSON.stringify(did)); }
  for (const text of ['stop attacking', 'Jump more.']) assert.ok(!(await say(text)).some((one) => one === 'stop' || one === 'keys'), text);
});

test('outside of a game, stop words work as before', async () => {
  const { say, world } = main({ playing: false, session: { request: 'Write a letter' } });
  assert.deepEqual(await say('stop'), ['stop']);
  assert.deepEqual(await say('never mind'), ['stop']);
  assert.ok(!(await say('stop attacking')).includes('stop'));
  assert.equal(world.signalOf('faster'), 'faster');
  const between = main({ playing: false });
  assert.ok(between.world.saysStop('never mind'), 'Between two rounds it ends the task as well');
});

test('“faster” during a game is about the game, and one word counts as an order without the name', () => {
  const { world } = main(), listening = { ...world.handsFree };
  for (const text of ['faster', 'slow down', 'hurry up']) assert.equal(world.signalOf(text), null, text);
  assert.equal(world.signalOf('hold on'), 'pause');
  for (const text of ['block', 'jump', 'dodge']) assert.deepEqual(plain(world.understand(text, Date.now(), listening)), { kind: 'command', text, unsure: true }, text);
  assert.equal(world.understand('yeah', Date.now(), listening).kind, 'ignore');
});

test('loudness is changed here at once', async () => {
  const { world } = main();
  assert.deepEqual(plain(await world.soundSteps([{ do: 'press', keys: ['VolumeDown'], count: 5 }], 'turn the volume down')), [{ do: 'pc', target: 'volume', amount: 30 }]);
  assert.deepEqual(plain(await world.soundSteps([{ do: 'pc', target: 'mute', change: 'on' }], 'mute')), [{ do: 'pc', target: 'mute', change: 'on' }]);
  assert.equal(await world.soundSteps([{ do: 'press', keys: ['Enter'] }], 'press enter'), null);
  assert.equal(await world.soundSteps(null, 'jump'), null);
});

test('the fixed words go out once, and the first instruction stays with the newest remarks', () => {
  const { world } = main(), session = { how: new Set(world.HEARD) };
  let prompts = [];
  for (let i = 0; i < 20; i++) prompts = world.promptsWith(prompts, 'remark ' + i);
  assert.deepEqual([prompts.length, prompts[0], prompts[1], prompts.at(-1)], [12, 'remark 0', 'remark 9', 'remark 19']);
  assert.equal(world.withHow(session, prompts.join('\n')).split(world.HEARD[0]).length, 2);
  assert.equal(world.withHow({}, 'Typed'), 'Typed');
  assert.match(SOURCE, /Date\.now\(\) - \(existing\.saidAt \?\? existing\.began\) < REPEATED/);
});

test('the window in front is looked at while the user still types or talks, and nothing waits for it', () => {
  const look = (change = () => {}) => { const one = main({ session: null }); change(one); assert.equal(one.world.peekAhead(), undefined); return one.did; };
  assert.deepEqual(look(), ['look']);
  assert.deepEqual(look(({ controller }) => { controller.session = { paused: true }; }), []);
  assert.deepEqual(look(({ controller }) => { controller.display = null; }), []);
  assert.deepEqual(look(({ world }) => { world.away.add('locked'); }), []);
  for (const [from, to] of [['async function openComposer(', '\n}\n'], ["case 'voice-start': {", "case 'voice-ready'"], ["const listening = channel === 'request'", "case 'voice-discard'"]]) assert.match(part(from, to), /(?<!await )peekAhead\(\)/);
});

test('what says that the last thing was wrong counts in any wording, and a next request does not', { skip }, () => {
  for (const text of ['no, wrong', 'that was the wrong file', 'that did not work', 'nothing happened', 'this is not what I asked for', 'No, now open the other one instead', 'undo that']) assert.ok(judgesLast(text, toneOf(text)), text);
  for (const text of ['No, now open Discord', 'okay now close it', 'no problem', 'open my mail', 'thanks, and then print it']) assert.ok(!judgesLast(text, toneOf(text)), text);
});

test('a meaning and a recipe can be taken back at once, and what failed teaches nothing', { skip }, () => {
  const wrong = [], items = [], task = {}, world = { Date, replayed: null, learnSetbacks: () => task, parseCommand() {}, settings: { useRecipes: true, localFirst: true }, controller: { message() {} }, recipes: { wrong: async (id) => wrong.push(id) },
    meaning: { items, did() {}, learn(text) { items.push({ say: text }); return 'x'; }, wrong: (say) => wrong.push(say) }, toneOf, judgesLast, setbacks: { wrong: () => wrong.push('task') }, quickModel: {} };
  runInNewContext(part('function learnRecipe(', '\n}\n') + '\n}', world);
  const session = { mode: 'control', done: [{ step: { do: 'open' } }] };
  world.learnRecipe({ ...session, progress: { trouble: 'Not found' } }, 'bring up my letters', 'I could not.');
  assert.deepEqual([items.length, world.replayed], [0, null]);
  world.learnRecipe(session, 'bring up my letters', 'Done.');
  assert.deepEqual([world.replayed.meant, world.replayed.task === task], ['bring up my letters', true]);
  const hear = (text) => runInNewContext('{ const later = null, unsure = false, text = ' + JSON.stringify(text) + '; ' + part('  const tone = later || unsure', '  // “No, the other one”') + ' }', world);
  hear('that was the wrong one');
  assert.deepEqual(wrong.splice(0), ['bring up my letters', 'task']);
  world.replayed = { match: { id: 'r1' }, until: Date.now() + 60_000 };
  hear('no thanks');
  hear('undo that');
  assert.deepEqual(wrong, []);
  hear('nothing happened');
  assert.deepEqual(wrong, ['r1']);
});

// A pretend helper in front of a game in a browser.
function table(t) {
  const armed = [], asked = [], front = { foreground: '1', process: 10, own: false, title: 'Arena', app: 'chrome', here: true, bounds: { x: 0, y: 0, width: 1001, height: 1001 } };
  let over;
  const well = { seconds: 3, looksPerSecond: 60, targetSeenPercent: 90, sinceTargetSeconds: 0 };
  const native = Object.assign(new EventEmitter(), { arm: (...all) => armed.push(all.at(-1)), async request(method, fields = {}) {
    asked.push([method, fields]);
    if (method === 'playFor') return new Promise((resolve) => { over = resolve; });
    if (method === 'quit') { over({ ended: fields.why, played: well }); return true; }
    return method === 'playing' ? well : method === 'state' ? { ...front } : method === 'view' ? { inside: front.bounds, words: [] } : method === 'controls' ? { ...front, controls: [], text: '' } : method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : ['findWindows', 'apps', 'browsers'].includes(method) ? [] : true;
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {}, notes: notes(t) }), session = controller.start('Test', 'Test', 'control');
  const use = (tool, input) => { session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: front.bounds, data: 'picture' }; return controller.runTool(session, tool, { frameId: 'f', ...input }); };
  return { controller, session, use, front, armed, asked };
}

test('a forbidden key leaves the running play at once, and what is said on another page is not kept', async (t) => {
  const { controller, session, use, front, asked } = table(t);
  await use('play', { how: 'cursor', target: [{ color: '#ff0000' }], actions: ['Q: heavy attack, close', 'E: heal, hurt'] });
  await controller.heard(session, 'don’t press Q');
  const play = controller.playing(session);
  assert.ok(play && !play.setup.abilities.some(({ keys }) => keys === 'Q') && play.setup.abilities.some(({ keys }) => keys === 'E'));
  const [, sent] = asked.findLast(([method]) => method === 'playStyle');
  assert.ok(sent.abilities && !JSON.stringify(sent.abilities).includes('"Q"'));
  await play.stop();
  await controller.heard(session, 'the boss is weak against fire');
  const saved = controller.notes.items.flatMap(({ said }) => said);
  assert.deepEqual(saved, ['the boss is weak against fire']);
  front.title = 'Cooking for two';
  await controller.heard(session, 'the sauce needs more salt');
  assert.deepEqual(controller.notes.items.flatMap(({ said }) => said), saved);
});

test('keys are let go until it is clear whether the game is to end', async (t) => {
  const { controller, session, use, armed } = table(t);
  controller.letGo(session);
  assert.ok(!session.held, 'Nothing plays, so nothing is let go');
  await use('play', { how: 'cursor', target: [{ color: '#ff0000' }] });
  controller.letGo(session);
  assert.deepEqual([armed.at(-1).resting, armed.at(-1).keep], [true, true]);
  controller.goesOn(session);
  assert.deepEqual([armed.at(-1).resting, !!controller.playing(session)], [false, true]);
  controller.letGo(session);
  await use('play', { stop: true });
  assert.equal(controller.playing(session), null);
  clearTimeout(session.holding);
});

test('live talk stops the game here too, and passes what is said on to its notes', async () => {
  const did = [], controller = { session: {}, review: null, playing: () => ({}), stop: () => did.push('stop'), letGo: () => did.push('keys'), heard: async (_session, text) => did.push('heard ' + text), message() {} };
  const live = { phase: 'open', aloud: () => null, hush() {}, heard: () => did.push('said') };
  const talk = Object.assign(Object.create(LiveTalk.prototype), { live, controller, name: () => 'WormDive', needsName: () => true, ends: () => false, note() {} });
  const say = async (text) => { did.length = 0; talk.recognize = async () => text; await talk.hear({ audio: null, began: 0, still: () => true }); return did.join(', '); };
  assert.equal(await say('okay stop stop'), 'stop');
  assert.equal(await say('WormDive, stop'), 'stop');
  assert.equal(await say('never mind'), 'keys, heard never mind, said');
  assert.equal(await say('stop attacking'), 'heard stop attacking, said');
});

// turn() itself with a real controller. Only the AI, the windows of the app, and what Windows does are pretended.
function wholeTurn(t, answers) {
  const at = table(t), { controller } = at, prompts = [], local = [], nothing = () => {}, none = async () => null;
  controller.plan.pc = { do: async (step) => { local.push(step); return 'The volume is now at ' + step.amount + '%.'; } };
  controller.native.request = ((old) => async (method, fields) => method === 'machine' ? { level: 40 } : old(method, fields))(controller.native.request);
  const world = { helped: { task: () => null }, sawHelp() {}, AbortController, AbortSignal, Date, Promise, Set, JSON, process, console, setTimeout, delay, controller, run: null, taken: null, replayed: null, lastTask: null, chosen: null, bubbleVisible: false, showingReply: false, handsFree: null, hud: {}, panel: {}, meaning: null, abilities: { dictionary: null, forTask: none },
    settings: { localFirst: true, useRecipes: false, needName: true, approvals: 'important', provider: 'p', wakeWord: 'WormDive' }, providers: { p: { label: 'AI' } }, providerPool: () => ({ label: 'AI', accounts: [{ id: 'a', provider: 'p' }], resolve: () => ({}) }), aiReady: () => true,
    besidesGame, stopsPlay, parseWake, parseFollowUp, corrects, judgesLast, toneOf, TELLS, Remarks, placeOf, needsFront, usesScreen, smallTalk, standing, parseCommand, openingStep, leadingSteps, asksProgress: () => false, elsewhere: () => false, quiet: () => false, shownTask: () => false, dictates: () => false, short: (text) => text,
    WHOSE: /(?!)/, NOT_FOR_ME: 'NOT_FOR_ME', NOT_MINE: 'Not you', MOST_PICTURES: 4, WRONG: 'It goes badly.', ENDED: 'It is over.', PLAYS_ON: 'It plays on.', browserLink: {}, attached: { later: nothing }, showing: { again: () => null }, side: { add: (task) => { local.push(['side', task.text]); return {}; } },
    quickModel: { finished: none }, recipes: {}, setbacks: {}, skills: {}, replyVoice: {}, ownHandles: () => [], getForegroundWindow: () => 1, closeComposer: none, releaseTaskFocus: none, chooseApp: async () => ({}), namedAi: none, makePicture: none, recall: async () => '', explain: (message) => message, speaksFor: () => false, secret: () => false,
    router: { async run({ prompt, session }) { prompts.push(prompt); return await answers[prompts.length - 1]?.(at) ?? 'Okay.'; } } };
  for (const name of ['send', 'showReply', 'renderState', 'tell', 'tellAlong', 'chat', 'renewControl', 'listenForFollowUp', 'othersNote', 'wrongBefore', 'reportUsage', 'learnRecipe', 'learnSetbacks', 'sayAnswer', 'startOpening', 'ownThings']) world[name] = nothing;
  world.reportError = (error) => assert.fail(error);
  runInNewContext(part('const HEARD = [', '// unsure: heard without the name, and it may') + part('const playsOn = ', '\n') + '\n' + part('const openGameNote = ', '\n') + '\n' + part('const ofThisPc = ', '\n') + '\n' + part('async function turn(', '\n}\n') + '\n}\nObject.assign(globalThis, { HEARD, ADVICE, MAY_END });', world);
  const until = async (fits) => { for (let i = 0; i < 400 && !fits(); i++) await delay(10); assert.ok(fits(), 'It took too long. ' + (controller.error ?? '') + JSON.stringify(prompts)); };
  const say = (text, more = {}) => new Promise((resolve, reject) => { world.turn({ text, mode: 'control', spoken: true, ...more }, { onAccepted: resolve, onDone: resolve }).then(resolve, reject); });
  return { ...at, world, prompts, local, until, say };
}

test('a whole game from the first request: remarks reach the notes and the AI, and the fixed words only once', async (t) => {
  const play = ({ controller }) => { const { session } = controller; session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: { x: 0, y: 0, width: 1001, height: 1001 }, data: 'picture' }; return controller.runTool(session, 'play', { frameId: 'f', how: 'cursor', target: [{ color: '#ff0000' }], actions: ['Q: heavy attack, close', 'E: heal, hurt'] }).then(() => 'I am playing.'); };
  const one = wholeTurn(t, [play]), { controller, world, prompts, local, until, say } = one;
  controller.end(one.session, 'Finished', true);
  await say('win this match for me');
  await until(() => controller.playing(controller.session) && controller.session.said?.text === 'I am playing.');
  const { session } = controller, plays = controller.playing(session), times = (text, part) => text.split(part).length - 1;
  assert.deepEqual([prompts.length, times(prompts[0], world.HEARD[0]), times(prompts[0], world.ADVICE)], [1, 1, 0]);
  await say('don’t press Q');
  await until(() => prompts.length === 2 && plays.setup.abilities.length === 1);
  assert.deepEqual(controller.notes.items[0].never, ['Q']);
  assert.equal(controller.playing(session), plays, 'It plays on');
  await say('don’t press Q');
  assert.equal(prompts.length, 2, 'The same words right after each other are one remark');
  await say('turn the volume down');
  assert.deepEqual([plain(local), prompts.length], [[{ do: 'pc', target: 'volume', amount: 30, meanwhile: true }], 2], 'No AI for that');
  await say('turn it down a bit');
  assert.deepEqual([local.pop().amount, prompts.length, session.held ?? false], [36, 2, false], 'In any words');
  for (const text of ['jump and attack at the same time', 'stop attacking so early', 'faster']) { const before = prompts.length; await say(text); await until(() => prompts.length > before); }
  const last = prompts.at(-1);
  for (const text of ['win this match for me', 'don’t press Q', 'jump and attack at the same time', 'stop attacking so early', 'faster']) assert.equal(times(last, text), 1, text);
  assert.deepEqual([times(last, world.HEARD[0]), times(last, world.ADVICE), local.length], [1, 1, 1]);
  assert.equal(controller.playing(session), plays);
  session.saidAt -= 10_000;
  await say('faster');
  await until(() => times(prompts.at(-1), 'faster') === 2);
  controller.letGo(session);
  await say('never mind');
  await until(() => prompts.at(-1).includes(world.MAY_END) && !session.held);
  assert.equal(controller.playing(session), plays, 'The AI did not end it, so the keys work again');
  // The same words once more right after the answer are one remark, and nobody is asked. The keys do not rest for a minute because of that.
  await until(() => !world.run.asking);
  controller.letGo(session);
  const asked = prompts.length;
  await say('never mind');
  assert.deepEqual([prompts.length, session.held], [asked, false]);
  controller.stop('Stopped by voice');
  assert.equal(controller.session, null);
});
