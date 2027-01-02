// Goals that take days, from the request to the answer: going on, how far it is, which one, done, deleted, a mere hint, and nothing at all.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { Controller } = require('../src/controller.cjs');
const { Abilities } = require('../src/abilities.cjs');
const { Goals, TOOL, LOOK } = require('../src/goals.cjs');
const { SideTasks, placeOf, needsFront, usesScreen, short } = require('../src/side-tasks.cjs');
const { stopsPlay } = require('../src/play-words.cjs');
const { parseWake, parseFollowUp, judgesLast, corrects } = require('../src/wake-phrase.cjs');
const { Remarks, toneOf, TELLS } = require('../src/remarks.cjs');
const { parseCommand, openingStep, leadingSteps } = require('../src/local-commands.cjs');
const { besidesGame, chooseTools } = require('../src/providers.cjs');
const smallTalk = require('../src/small-talk.cjs');
const standing = require('../src/standing.cjs');
const { Offers, warnings } = require('../src/offers.cjs');
const { WebPages } = require('../src/web-pages.cjs');
const { Meaning } = require('../src/meaning.cjs');
const { useSense } = require('../src/nearest.cjs');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8').replaceAll('\r\n', '\n');
const part = (from, to) => { const at = SOURCE.indexOf(from), end = SOURCE.indexOf(to, at); assert.ok(at >= 0 && end > at, from); return SOURCE.slice(at, end); };
const whole = (head) => part(head, '\n}\n') + '\n}\n';
const built = path.join(__dirname, '..', 'build', 'meaning'), skip = !fs.existsSync(path.join(built, 'deeds.bin'));
const meaning = skip ? null : new Meaning(built, path.join(os.tmpdir(), 'wormdive-none.json'));
if (meaning) useSense(meaning.sense);

// The parts of main.cjs as they are, with a real controller, real goals, and the real tools. Only the AI and Windows are pretended.
function app(t, { kept = [], answers = [], front: at = {} } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-goal-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const front = { foreground: '1', process: 10, own: false, title: 'Forms', app: 'Papers', bounds: { x: 0, y: 0, width: 1000, height: 1000 }, ...at }, acted = [];
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method) { if (method === 'run') acted.push(method); return method === 'state' ? { ...front } : method === 'idle' ? 60_000 : ['findWindows', 'apps', 'browsers'].includes(method) ? [] : null; } });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {} }), goals = controller.goals = new Goals(path.join(folder, 'goals.json'));
  controller.plan.meaning = meaning;
  for (const one of kept) goals.note(one, front);
  goals.talked = null;
  const asked = [], sides = [], nothing = () => {}, none = async () => null;
  const abilities = new Abilities({ controller, memory: () => null, folder: path.join(folder, 'plugins'), macroFile: path.join(folder, 'macros.json'), lessonFile: path.join(folder, 'lessons.json'), wordFile: path.join(folder, 'words.json'), store: {}, isIdle: async () => false, runTask() {}, onChange() {}, goalFront: () => world.goalFront() });
  const world = { helped: { task: () => null }, sawHelp() {}, AbortController, AbortSignal, Date, Promise, Set, JSON, process, console, setTimeout, delay, controller, abilities, run: null, taken: null, replayed: null, lastTask: null, chosen: null, bubbleVisible: false, showingReply: false, handsFree: null, hud: {}, panel: {}, meaning,
    settings: { localFirst: true, useRecipes: true, needName: true, approvals: 'important', provider: 'p', wakeWord: 'WormDive' }, providers: { p: { label: 'AI' } }, providerPool: () => ({ label: 'AI', accounts: [{ id: 'a', provider: 'p' }], resolve: () => ({}) }), aiReady: () => true,
    besidesGame, stopsPlay, parseWake, parseFollowUp, corrects, judgesLast, toneOf, TELLS, Remarks, placeOf, needsFront, usesScreen, smallTalk, standing, parseCommand, openingStep, leadingSteps, short, asksProgress: () => false, pastOf: (steps) => steps, elsewhere: () => false, quiet: () => false, shownTask: () => false, dictates: () => false,
    WHOSE: /(?!)/, NOT_FOR_ME: 'NOT_FOR_ME', NOT_MINE: 'Not you', MOST_PICTURES: 4, PLAYS_ON: '', browserLink: {}, attached: { later: nothing }, showing: { again: () => null }, side: { tasks: [], add: (task) => { sides.push(task); return {}; } },
    // A way that was learned would repeat the steps of the last time.
    recipes: { match: (text) => { asked.push({ recipe: text }); return null; }, hint: () => null }, quickModel: { finished: none }, setbacks: {}, skills: { list: () => [] }, replyVoice: {}, ownHandles: () => [], getForegroundWindow: () => 1, closeComposer: none, releaseTaskFocus: none, chooseApp: async () => ({}), namedAi: none, makePicture: none, recall: async () => '', explain: (message) => message, speaksFor: () => false, secret: () => false,
    router: { async run({ prompt, extra, session }) { const call = { prompt, note: extra.now, tools: extra.tools.map(({ name }) => name), extra, session }; asked.push(call); return await answers.shift()?.(call) ?? 'Okay.'; } } };
  for (const name of ['send', 'showReply', 'renderState', 'tellAlong', 'chat', 'renewControl', 'listenForFollowUp', 'othersNote', 'wrongBefore', 'reportUsage', 'learnRecipe', 'learnSetbacks', 'sayAnswer', 'startOpening', 'ownThings']) world[name] = nothing;
  runInNewContext(part('const HEARD = [', '// unsure: heard without the name, and it may') + part('const playsOn = ', '\n') + '\n' + part('const openGameNote = ', '\n') + '\n' + part('const ofThisPc = ', '\n') + '\n' + whole('async function turn(') + whole('function tell(') + whole('async function goalFront(') + whole('async function aboutGoal(') + whole('async function talkOfGoal('), world);
  const until = async (fits, what = 'It took too long.') => { for (let i = 0; i < 400 && !fits(); i++) await delay(5); assert.ok(fits(), what + ' ' + (controller.error ?? '')); };
  // Resolves when the whole request is over. choose: the answers to the questions in between.
  const say = async (text, choose = [], more = {}) => {
    const over = new Promise((resolve, reject) => { world.turn({ text, mode: 'control', spoken: true, ...more }, { onAccepted() {}, onDone: resolve }).catch(reject); });
    const seen = [];
    for (const choice of choose) {
      await until(() => controller.review, 'Nothing was asked.');
      const { id, reason, choices } = controller.review;
      seen.push({ reason, choices });
      controller.answerReview(id, choice !== null, choice === null ? undefined : typeof choice === 'number' ? choices[choice] : choice);
    }
    await over;
    return seen;
  };
  const calls = () => asked.filter(({ prompt }) => prompt), last = () => controller.messages.findLast(({ role }) => role === 'model')?.text;
  return { controller, goals, world, abilities, asked, sides, acted, say, until, calls, last };
}
const folderOf = ({ file }) => path.dirname(file);
const TAX = { what: 'do my tax return', done: ['collected the receipts'], next: 'fill in the travel costs', proof: 'the letter says that it was sent' }, MOVE = { what: 'move to the new apartment', done: ['ordered the boxes'], next: 'cancel the old lease' };

test('going on with a goal: the AI gets the notes, looks first, and what it notes is kept', { skip }, async (t) => {
  for (const text of ['continue my tax return', 'let’s get back to my taxes', 'pick the tax return up where we left off']) {
    const one = app(t, { kept: [TAX, MOVE], answers: [async ({ extra }) => { await extra.run(TOOL.name, { goal: 1, done: ['fill in the travel costs'], next: 'check the totals', failed: null }); return 'The travel costs are in.'; }] });
    await one.say(text);
    const [call] = one.calls();
    assert.equal(one.calls().length, 1, text);
    assert.match(call.note, /Goal 1 of the user[^]*collected the receipts[^]*Next: fill in the travel costs[^]*Look at the app first/, text);
    assert.ok(!call.note.includes('apartment') && call.tools.includes(TOOL.name), text);
    assert.equal(call.prompt.split('\n').at(-1), text, 'The request stays as it was said');
    const goal = one.goals.get(1);
    assert.deepEqual([goal.done.map((step) => step.text), goal.next, goal.where.app], [['collected the receipts', 'fill in the travel costs'], 'check the totals', 'Papers'], text);
    assert.equal(one.asked.filter(({ recipe }) => recipe).length, 0, 'No steps of the last time are repeated');
  }
});

test('how far it is needs no AI and starts nothing, and “go on” after that does', { skip }, async (t) => {
  const one = app(t, { kept: [TAX, MOVE] });
  await one.say('where were we with the tax return?');
  assert.match(one.last(), /do my tax return[^]*Next: fill in the travel costs[^]*Say “go on”/);
  assert.deepEqual([one.calls().length, one.controller.session, one.acted.length], [0, null, 0]);
  await one.say('go on');
  assert.match(one.calls()[0].note, /Goal 1 of the user/);
  await one.say('what are my open goals?');
  assert.match(one.last(), /2 open goals/);
  assert.equal(one.calls().length, 1);
});

test('which one is asked when several fit, and none of them is an answer too', { skip }, async (t) => {
  const kept = [{ what: 'sort the photos from Italy' }, { what: 'sort the photos from Norway' }], one = app(t, { kept });
  const [{ choices }] = await one.say('continue sorting the photos', [1]);
  assert.equal(choices.length, 3);
  const chosen = one.goals.open.find(({ text }) => text === choices[1]);
  assert.match(one.calls()[0].note, new RegExp('Goal ' + chosen.id + ' of the user'));
  for (const answer of [2, null]) { const other = app(t, { kept }); await other.say('continue sorting the photos', [answer]); assert.deepEqual([other.calls().length, other.goals.open.length], [0, 2]); }
});

test('done and deleted only after a yes', { skip }, async (t) => {
  const one = app(t, { kept: [TAX, MOVE] });
  await one.say('I finished the tax return', ['Not yet']);
  assert.equal(one.goals.open.length, 2);
  await one.say('I finished the tax return', ['Yes, it is done']);
  assert.deepEqual(one.goals.open.map(({ id }) => id), [2]);
  const [{ reason }] = await one.say('delete the apartment project', [null]);
  assert.match(reason, /move to the new apartment/);
  assert.equal(one.goals.open.length, 1, 'No answer deletes nothing');
  await one.say('delete the apartment project', ['Delete it']);
  assert.deepEqual([one.goals.open.length, one.goals.list().length, one.calls().length], [0, 1, 0]);
});

test('what may be about a goal goes its usual way, with a few words and a small tool', { skip }, async (t) => {
  const one = app(t, { kept: [TAX], answers: [async ({ extra }) => (await extra.run(LOOK.name, { goal: 1 })).text] });
  await one.say('check the tax return for mistakes');
  const [call] = one.calls();
  assert.match(call.note, /^Maybe about goal 1/);
  assert.ok(call.note.length < 120 && !call.note.includes('receipts'));
  assert.ok(JSON.stringify(call.extra.tools.find(({ name }) => name === LOOK.name)).length < 250);
  assert.match(one.last(), /collected the receipts/);
  assert.equal(one.asked.some(({ recipe }) => recipe), true);
  assert.equal(call.session.goal, undefined);
});

test('without a goal, and for everything else, a request is exactly as it was', { skip }, async (t) => {
  const plain = async (kept, text) => { const one = app(t, { kept }); await one.say(text); const [{ note, tools, prompt }] = one.calls(); return { note, tools, prompt }; };
  for (const text of ['write a poem about the sea', 'explain how tides work']) assert.deepEqual([(await plain([], text)).note, (await plain([], text)).tools.includes(TOOL.name)], ['', false], text);
  assert.deepEqual(await plain([TAX], 'write a poem about the sea'), await plain([], 'write a poem about the sea'));
  // Only what takes days brings the tool, after those that every request has.
  const one = app(t);
  await one.say('help me write my thesis over the next weeks');
  assert.ok(one.calls()[0].tools.includes(TOOL.name));
  const { tools } = chooseTools([{ name: 'observe', description: '', schema: {} }, TOOL], 'help me write my thesis');
  assert.equal(tools.at(-1).name, TOOL.name);
  // Turned off, nothing of it is left.
  const off = app(t, { kept: [TAX] });
  off.goals.on = () => false;
  await off.say('continue my tax return');
  assert.deepEqual([off.calls()[0].note, off.calls()[0].tools.includes(TOOL.name)], ['', false]);
});

test('while something else runs, “continue” is about that, and a question about a goal disturbs nothing', { skip }, async (t) => {
  let free;
  const one = app(t, { kept: [TAX], answers: [() => new Promise((resolve) => { free = resolve; })] }), { controller } = one;
  const first = one.say('write a poem about the sea');
  await one.until(() => free);
  const { session } = controller;
  assert.equal(await one.world.aboutGoal('continue', session), null);
  assert.equal(await one.world.aboutGoal('where were we?', session), null);
  await one.say('how far are we with the tax return?');
  assert.match(one.last(), /travel costs/);
  assert.deepEqual([controller.session === session, session.abort.signal.aborted, one.calls().length], [true, false, 1]);
  // A job beside it keeps which goal it is for.
  await one.say('continue my tax return in the background');
  assert.deepEqual(one.sides.map(({ goal }) => goal), [1]);
  free('Here it is.');
  await first;
  // A macro, a job that waits, and a task that just ended come first as well.
  one.goals.talked = null;
  one.world.lastTask = { ended: Date.now() };
  assert.equal(await one.world.aboutGoal('where were we?', null), null);
  one.world.lastTask = null;
  assert.equal((await one.world.aboutGoal('continue', null)).how, 'continue');
  const away = app(t, { kept: [TAX] });
  away.goals.items[0].where = null;
  assert.equal(await away.world.aboutGoal('continue', null), null, 'It can be the music');
  one.world.side.tasks.push({});
  assert.equal(await one.world.aboutGoal('continue', null), null);
});

test('what is said in a game is about the game', { skip }, async (t) => {
  const one = app(t, { kept: [TAX] }), session = one.controller.start('Test', 'Test', 'control');
  session.gameWindow = session.request = 'play';
  session.remarks = new Remarks();
  one.world.run = { pool: one.world.providerPool(), prompts: ['play'], abort: new AbortController(), progress: { effects: [] } };
  await one.say('how far are we with the tax return?');
  await one.until(() => one.calls().length === 1);
  assert.equal(one.last(), 'Okay.', 'The AI hears it, and nobody reads out the goal');
  assert.match(session.request, /how far are we/);

});

test('where the user does not want to be seen is not noted', { skip }, async (t) => {
  const one = app(t);
  one.controller.watcher = { hidden: ({ app }) => app === 'Papers' };
  await one.abilities.keepGoal({}, TAX);
  assert.equal(one.goals.get(1).where, null);
});

test('in a browser the name of the site is kept with the title, and nothing else of the address', { skip }, async (t) => {
  const one = app(t, { front: { app: 'chrome', title: 'Travel costs - Google Chrome' } }), { controller } = one;
  const tab = { id: 1, active: true, title: 'Travel costs', url: 'https://www.forms.example/u/sam/file?token=abc123#p2' }, link = { connected: true, browsers: [{ name: 'Chrome', used: 1 }], ask: async () => [tab] };
  controller.web = new WebPages({ link });
  await one.abilities.keepGoal({}, TAX);
  assert.deepEqual([one.goals.get(1).where.page, one.goals.get(1).where.site], ['travel costs', 'forms.example']);
  assert.doesNotMatch(fs.readFileSync(one.goals.file, 'utf8'), /sam|token|abc123/);
  tab.private = true;
  await one.abilities.keepGoal({}, MOVE);
  assert.equal(one.goals.get(2).where.site, undefined);
});

// The offers as main.cjs sets them up, without its windows and its clock.
test('after three weeks without a word it asks once, and does what is answered', { skip }, async (t) => {
  for (const [answer, open] of [['Keep it', 1], ['It is done', 0], ['Delete it', 0], [null, 1]]) {
    const one = app(t, { kept: [TAX] }), { controller, goals, world } = one, asked = [];
    let made;
    controller.question = async (_session, words, _signal, { choices }) => { asked.push([words, choices]); return answer; };
    Object.assign(world, { path, process: { env: {} }, native: { request: async (method) => method === 'idle' ? 5000 : method === 'machine' ? { percent: 90, plugged: true } : [] }, home: path.dirname(goals.file), quitting: false, submitting: false, composing: false, taskFocus: null, away: new Set(), meeting: null, liveTalk: null, recorder: null, voiceInput: { phase: 'idle' },
      history: { list: () => [] }, fs: { statfs: async () => ({ bavail: 9e8, bsize: 4096, blocks: 1e9 }) }, app: { getPath: () => folderOf(goals) }, setInterval() {}, require: () => ({ uptime: () => 9999 }), offers: null, warnings, Offers: class extends Offers { constructor(options) { super(options); made = this; } } });
    world.settings.saveHistory = false;
    controller.displays = [];
    runInNewContext(whole('function speakUp(') + 'speakUp();', world);
    await made.look({ habits: false });
    assert.equal(asked.length, 0, 'It was just worked on');
    goals.items[0].seen -= 22 * 86_400_000;
    await made.look({ habits: false });
    assert.match(asked[0][0], /do my tax return” 22 days ago/);
    assert.deepEqual([goals.open.length, goals.list().length, one.calls().length], [open, answer === 'Delete it' ? 0 : 1, 0], String(answer));
    await made.look({ habits: false });
    assert.equal(asked.length, 1, 'Only once');
  }
});

test('a job for a goal writes its notes once, and keeps them over a restart', { skip }, async (t) => {
  const one = app(t, { kept: [TAX] }), { controller, abilities } = one, file = path.join(path.dirname(one.goals.file), 'jobs.json'), tools = [];
  const side = new SideTasks({ controller, file, limit: () => 3, busy: () => false, free: () => false, show() {}, work: async (desk, task, signal) => {
    desk.session.progress = { effects: [], remaining: 48 };
    const extra = desk.withExit(await abilities.forTask(desk.session, signal));
    tools.push(extra.tools.map(({ name }) => name), Object.keys(extra.tools.find(({ name }) => name === 'job_notes').schema.properties));
    if (/tax/.test(task.text)) await extra.run('job_notes', { notes: 'The third folder is next.', done: ['fill in the travel costs'], next: 'check the totals' });
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  } });
  side.add({ text: 'continue my tax return' });
  side.add({ text: 'rename these files' });
  await one.until(() => tools.length === 4 && one.goals.get(1).next === 'check the totals');
  assert.ok(!tools[0].includes(TOOL.name) && tools[1].includes('done'));
  assert.deepEqual(tools[3], ['notes'], 'Other jobs are as they were');
  const [job, other] = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual([job.goal, job.notes, other.goal], [1, 'The third folder is next.', undefined]);
  assert.equal(one.goals.get(1).done.at(-1).text, 'fill in the travel costs');
  side.close();
  await delay(10);
});
