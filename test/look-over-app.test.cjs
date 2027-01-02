// The way of look_over through the app: who gets the tool, what it may do, and a game that is being played.
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const test = require('node:test');
const { spawn, spawnSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');
const { Controller } = require('../src/controller.cjs');
const { chooseTools } = require('../src/providers.cjs');
const { desktopTools, jsonSchema } = require('../src/protocol.cjs');
const { LookOver } = require('../src/look-over.cjs');
const { Meaning } = require('../src/meaning.cjs');
const { NativeDesktop } = require('../src/native.cjs');

const built = path.join(__dirname, '..', 'build', 'meaning'), ready = fs.existsSync(path.join(built, 'groups.bin'));
const meaning = ready ? new Meaning(built, path.join(os.tmpdir(), 'wormdive-none.json')) : null;
const tools = Object.entries(desktopTools).map(([name, tool]) => ({ name, description: tool.description, schema: jsonSchema(tool.schema) }));
const gets = (said, more) => chooseTools(tools, said, (examples) => meaning.near(said, examples), { chances: meaning.groupsOf(said), ...more }).tools.some(({ name }) => name === 'look_over');
const lines = (text) => text.trim().split('\n').map((line) => line.trim());

test('whoever wants to compare things gets the tool, in many words and also in a game', { skip: !ready }, () => {
  for (const said of lines(`
    which of these is best
    compare these
    what is my best armor
    find the cheapest
    find the cheapest flight on this page
    which helmet should I wear
    is this sword better than what I'm wearing
    go through my bag and tell me what's worth keeping
    what's the best deal here
    put on the best gear I have
    tell me which item has the most damage
    are any of these worth it
    check all the items in my inventory
    pick the strongest potion
    which hotel has the best reviews here
    vergleiche diese Angebote
    cuál es la más barata`)) for (const inGame of [false, true]) assert.ok(gets(said, { inGame }), said);
});

test('other requests and questions of general knowledge do not get it, and can still reach it', { skip: !ready }, () => {
  for (const said of lines(`
    which is better, python or javascript
    what is the best strategy in chess
    which country has the most people
    what is the biggest city in the world
    what is the best way to cook rice
    Open Notepad
    turn it down
    write a letter to my landlord
    play the next song`)) assert.ok(!gets(said), said);
  assert.match(chooseTools(tools, 'Open Notepad').tools.find(({ name }) => name === 'more_tools').description, /look_over\(places\?, area\?/);
});

const bounds = { x: 0, y: 0, width: 1001, height: 1001 }, GEAR = [['Iron Axe', 'Damage 12'], ['Old Bow', 'Damage 9'], ['Steel Pike', 'Damage 17']];
// A made-up Windows with three things that show what they are under the mouse
function pc({ approvals = 'important', hidden = false, mode = 'control', plays = false, on = {} } = {}) {
  const pc = { mouse: { x: 700, y: 600 }, moves: [], other: [], arms: [], asked: [], user: -Infinity, front: '1' };
  const words = () => {
    const thing = Math.floor((pc.mouse.x - 100) / 60), tip = pc.mouse.y >= 100 && pc.mouse.y < 160 ? GEAR[thing] : null;
    return (tip ?? []).map((text, i) => ({ text, times: 3, x: pc.mouse.x + 20, y: pc.mouse.y + 20 + i * 22, width: text.length * 9, height: 16 })).map((line) => ({ ...line, words: [{ ...line }] }));
  };
  const native = Object.assign(new EventEmitter(), {
    arm: (generation, enabled, active, asked, more) => pc.arms.push(!!more?.resting),
    async request(method, fields = {}) {
      if (method === 'action') {
        pc.moves.push(fields.action.type);
        if (fields.action.type === 'move') pc.mouse = { x: fields.action.x, y: fields.action.y };
        on.move?.(pc, controller, session);
        return true;
      }
      if (method === 'calm') { await delay(1); return { calm: true, changed: !fields.change || pc.seen !== (pc.seen = pc.mouse.x + ',' + pc.mouse.y) }; }
      if (method === 'view') return { inside: bounds, words: words() };
      if (method === 'icons') return { items: [] };
      if (method === 'controls') return { foreground: pc.front, title: 'Bag', app: 'Any', bounds, controls: [], rest: [], text: '' };
      if (method === 'state') return { foreground: pc.front, title: 'Bag', app: 'Any', own: false, here: true, bounds };
      if (method === 'peek') return { window: '1', title: 'Bag', app: 'Any', full: '' };
      if (method === 'idle') return Date.now() - pc.user;
      if (method === 'cursor') return { x: 700, y: 600, display: 'D' };
      if (method === 'tip') return null;
      pc.other.push(method);
      return null;
    },
  });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals }), { display: 'D', pump: async () => {}, watcher: { hidden: () => hidden, leftOut: () => false } });
  controller.askReview = async (_, reason) => { pc.asked.push(reason); return pc.answer ?? true; };
  const session = controller.start('Test', 'Compare them', mode);
  session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds, data: 'x' };
  if (plays) session.playing = { done: new Promise(() => {}), covers: () => false, seen: async () => ({}), stop: async () => ({}) };
  return Object.assign(pc, { controller, session, run: (input) => controller.runTool(session, 'look_over', input ?? { area: { x: 100, y: 100, toX: 280, toY: 160 }, columns: 3, rows: 1 }) });
}

test('the whole table comes back in one call, nothing is clicked, and the mouse returns', async () => {
  const at = pc(), { text } = await at.run();
  assert.deepEqual(text.table.split('\n').slice(1).map((row) => row.split(' | ').slice(1).join()), ['Iron Axe,12', 'Old Bow,9', 'Steel Pike,17']);
  assert.ok(at.moves.every((type) => type === 'move'));
  assert.deepEqual(at.mouse, { x: 700, y: 600 });
  assert.deepEqual([at.asked.length, at.session.looking, at.session.acting, at.session.byHand], [0, null, false, true]);
});

test('the usual permission counts: one question with “always ask”, none of it in guide mode, and nothing of a private window', async () => {
  const always = pc({ approvals: 'always' });
  assert.equal((await always.run()).text.read, 3);
  assert.equal(always.asked.length, 1);
  const no = Object.assign(pc({ approvals: 'always' }), { answer: false });
  assert.equal((await no.run()).text.performed, false);
  assert.equal(no.moves.length, 0);
  await assert.rejects(pc({ mode: 'guide' }).run(), /guidance only/);
  const secret = pc({ hidden: true });
  await assert.rejects(secret.run(), /private or was left out/);
  assert.equal(secret.moves.length, 0);
  await assert.rejects(pc().run({ goOn: true }), /Nothing is left/);
});

test('a game that is played rests during it and goes on afterwards, and a rest that the user asked for stays', async () => {
  let during;
  const at = pc({ plays: true, on: { move: (one, _, session) => { during = session.held; } } });
  await at.run();
  assert.deepEqual([during, at.session.held, at.arms.at(-1)], [true, false, false]);
  const held = pc({ plays: true });
  held.controller.letGo(held.session);
  await held.run();
  assert.equal(held.session.held, true);
  held.controller.stop();
  const late = pc({ plays: true, on: { move: (one, controller, session) => { if (one.moves.length === 3) controller.letGo(session); } } });
  await late.run();
  assert.equal(late.session.held, true, 'They said it in the middle of this');
  late.controller.stop();
});

test('the mouse of the user and “hold on” pause it, and it goes on by itself with the rest', { timeout: 20_000 }, async () => {
  let once = false;
  const user = pc({ on: { move: (one) => { if (one.moves.length === 3 && !once) { once = true; one.user = Date.now() + 1; } } } }), { text } = await user.run();
  assert.deepEqual([text.read, text.stopped, once], [3, undefined, true]);
  let count = 0;
  const hold = pc({ on: { move: (one, controller) => { if (one.moves.length === 3) { controller.pauseTask(); count = one.moves.length; setTimeout(() => { assert.equal(one.moves.length, count, 'Nothing moves in a pause'); controller.resumeTask(); }, 400); } } } });
  assert.equal((await hold.run()).text.read, 3);
  assert.ok(hold.moves.length > count);
  const stop = pc({ on: { move: (one, controller) => { if (one.moves.length === 3) controller.stop(); } } });
  await assert.rejects(stop.run());
  assert.equal(stop.moves.length, 3);
  const other = pc({ on: { move: (one) => { if (one.moves.length === 3) one.front = '2'; } } }), left = (await other.run()).text;
  assert.match(left.stopped, /Another window/);
  assert.equal(other.moves.length, 3);
  other.front = '1';
  const rest = (await other.run({ goOn: true })).text;
  assert.deepEqual([rest.read, rest.stopped], [3, undefined]);
});

const HELPER = process.env.WORMDIVE_HELPER || path.join(__dirname, '..', 'build', 'WormDiveNative.exe');
test('the real reader reads drawn pictures of a bag, with a made-up mouse', { skip: process.platform !== 'win32' || !fs.existsSync(HELPER), timeout: 90_000 }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-bag-')), program = path.join(folder, 'bag.exe');
  const made = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/r:System.Drawing.dll', '/out:' + program, path.join(__dirname, 'fixtures', 'bag-world.cs')], { encoding: 'utf8', windowsHide: true });
  assert.equal(made.status, 0, made.stdout);
  const bag = spawn(program, [], { windowsHide: true }), native = new NativeDesktop(HELPER), waiting = [];
  t.after(async () => { bag.kill(); native.close(); for (let i = 0; i < 20; i++) try { fs.rmSync(folder, { recursive: true, force: true }); break; } catch { await delay(100); } });
  createInterface({ input: bag.stdout }).on('line', (line) => waiting.shift()?.(line));
  const ask = (words) => new Promise((resolve) => { waiting.push(resolve); bag.stdin.write(words + '\n'); });
  await once(native, 'ready');
  const area = { x: 0, y: 0, width: 900, height: 600 };
  let picture = await ask('draw'), last = '';
  const view = () => native.request('view', { picture, name: 'bag', read: 'all', keep: null, send: null, places: true });
  if ((await view()).ocr === false) return t.skip('This Windows cannot read pictures.');
  const put = async (words) => { picture = await ask(words); };
  const world = {
    state: async () => ({ foreground: '1', bounds: area }), idle: async () => 1e9, controls: async () => ({ controls: [], rest: [], text: '' }),
    words: async () => ({ words: (await view()).words, inside: area }),
    pictures: (boxes) => Promise.all(boxes.map(async (box) => ({ ...box, data: await ask(['cut', box.x, box.y, box.width, box.height].join(' ')) }))),
    move: ({ x, y }) => put('move ' + x + ' ' + y), scroll: () => put('scroll'),
    still: async ({ limit }) => { const changed = picture !== last; last = picture; await delay(changed ? 20 : limit); return { calm: true, changed }; },
  };
  const spot = (value, size) => Math.round(value * 1000 / (size - 1)), look = new LookOver({ area: { x: spot(40, area.width), y: spot(40, area.height), toX: spot(360, area.width), toY: spot(280, area.height) }, columns: 4, rows: 3, scroll: true }, world), began = Date.now(), told = await look.run();
  t.diagnostic((Date.now() - began) + ' ms for ' + told.read + '\n' + JSON.stringify(told, null, 1));
  assert.equal(told.stopped, undefined);
  const rows = told.table.split('\n').slice(1).map((row) => row.split(' | '));
  assert.equal(rows.length, 20, told.table);
  // What is not marked as unsure has to be right.
  rows.forEach((row, i) => { const power = row[2]; if (!power.includes('(?)')) assert.equal(power, String(100 + i * 7), row.join(' | ')); });
  assert.ok(rows.filter(([, , power]) => !power.includes('(?)')).length >= 17);
  rows.forEach((row, i) => assert.equal(row[1], ['Silver Ring', 'Copper Shield', 'Hunting Knife', 'Leather Boots'][i % 4]));
  assert.match(rows[5].join(), /gold frame/);
});
