// Things that are picked up while a game is played: which prompts are used, when it is read, when it stops, and what is learned.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { PickUps, promptsIn, wishOf, fullIn } = require('../src/play-loot.cjs');

const root = path.resolve(__dirname, '..'), line = (text, x = 440, y = 560) => ({ text, x, y, width: 120, height: 20 }), one = (text) => promptsIn([line(text)])[0];

test('prompts for taking, opening, and using are known in many languages, with the key that stands there', () => {
  for (const [text, keys, deed] of [['Press E to loot', 'E', 'take'], ['[E] Pick up Iron Helmet', 'E', 'take'], ['Take [F]', 'F', 'take'], ['Press G to grab the bag', 'G', 'take'], ['F - Collect 50 coins', 'F', 'take'], ['[R] Search body', 'R', 'open'], ['(E) Interact', 'E', 'use'],
    ['E Aufheben', 'E', 'take'], ['Drücke X zum Aufheben', 'X', 'take'], ['Appuyez sur F pour ramasser', 'F', 'take'], ['Pulsa E para recoger', 'E', 'take'], ['Нажмите F, чтобы подобрать', 'F', 'take'], ['Eを押して拾う', 'E', 'take'], ['按F拾取', 'F', 'take'], ['E 줍기', 'E', 'take']]) assert.deepEqual([one(text)?.keys, one(text)?.deed], [keys, deed], text);
  assert.equal(one('Hold F to open chest').hold, true);
  assert.equal(one('E: Use medkit').helps, true);
  // The key as a picture of its own, with the words beside it
  assert.equal(promptsIn([line('E', 400), line('Pick up', 530)])[0].keys, 'E');
});

test('nothing is pressed that buys, sells, drops, leaves, or talks somebody into something', () => {
  for (const text of ['[E] Buy sword', 'E Pick up sword 500 gold', '[E] Take for $500', 'Hold E to drop item', 'Press E to sell', '[F] Salvage loot', 'F Talk to merchant', '[E] Enter cave', '[E] Use portal', 'E to exit', '[F] Swap weapon', '[E] Steal apple', '[E] Offer gold', 'Press E to open shop', '[Esc] Open menu',
    'E Verkaufen', 'E Mit Händler reden', 'E Vender', 'Appuyez sur F pour acheter', 'Нажмите F, чтобы купить', 'F 购买', 'Eを押して売る', 'Q Dash', 'Pick up the pace']) assert.equal(one(text), undefined, text);
  // What stands beside it counts as well.
  assert.deepEqual(promptsIn([line('[E] Take'), line('Cost: 500', 440, 590)]), []);
  assert.deepEqual(promptsIn([line('[E] Interact'), line('Merchant', 440, 530)]), []);
});

test('what the user wants is understood in many wordings', () => {
  for (const said of ['pick up everything', 'grab the loot', 'loot the bodies', 'collect all the coins you see', 'take whatever they drop', 'pick that up', 'leave nothing behind', "don't leave any loot", 'nimm alles mit', 'heb das Zeug auf', 'recoge todo', 'ramasse tout', 'подбирай все', '全部拾って']) assert.equal(wishOf(said), 'all', said);
  for (const said of ['leave that stuff', 'stop looting', "don't pick anything up", 'ignore the items', 'no more looting', 'you can skip the chests', 'pick up nothing', 'lass den Kram liegen', 'no recojas nada', 'laisse les objets', 'не подбирай ничего', '别捡东西']) assert.equal(wishOf(said), 'none', said);
  for (const said of ['stop', 'leave the game', 'take cover', 'take them all out', 'grab him', 'sell everything', 'drop everything', 'pick up the pace', 'attack everything', "don't let them take the loot", 'why did you not pick up the loot?', 'leave him alone']) assert.equal(wishOf(said), null, said);
});

test('a full bag is known by what the game says', () => {
  for (const text of ['Inventory full', 'Your bag is full!', 'No room for that', 'You cannot carry any more', 'Inventar ist voll', 'Mochila llena', '背包已满', '持ち物がいっぱいです']) assert.ok(fullIn([text]), text);
  for (const text of ['Full moon', 'Bag of holding', 'Full health', 'Carry the flag']) assert.equal(fullIn([text]), null, text);
});

// A made-up game with a clock of its own. each: what one press does.
function world({ each = () => {}, usual = null, saved = {}, wish = null, never = [] } = {}) {
  const now = { time: 10_000, lines: [], state: { began: 1, came: null, danger: false, still: null, gains: 0, health: null, resting: false, pressing: false }, pressed: [], said: [], reads: 0, asked: [] };
  const loot = new PickUps({ now: () => now.time, rest: async (time) => { now.time += time; }, usual: () => usual, saved, wish, may: (key) => !never.includes(key), tell: (words) => now.said.push(words),
    read: async () => { now.reads++; return now.lines.map((text, i) => line(text, 440, 300 + i * 120)); },
    ask: async (fields) => { now.asked.push(fields); if (!fields.use) return { ...now.state }; if (now.state.danger && !fields.use.helps) return { ...now.state, refused: 'it is in danger' }; now.pressed.push([fields.use.keys[0], fields.use.ms > 1000]); each(now); return { ...now.state }; } });
  return { now, loot, async go(seconds) { for (const until = now.time + seconds * 1000; now.time < until;) { now.time += 250; if (now.state.came !== null) now.state.came += 250; await loot.step(); } } };
}
const show = (now, ...lines) => { now.lines = lines; now.state.came = 0; };

test('the screen is only read for a reason, and what comes up is taken', async () => {
  const { now, loot, go } = world({ each: (game) => { game.lines = ['+1 Helmet']; } });
  await go(20);
  assert.equal(now.reads, 0);
  show(now, '[E] Pick up Helmet');
  await go(2);
  assert.deepEqual(now.pressed, [['E', false]]);
  assert.ok(Object.values(loot.saved)[0].worked === 1 && now.asked.some(({ gave }) => gave));
  // Much that looks like words and is none: it reads less and less often.
  now.lines = ['wall']; now.reads = 0;
  for (let i = 0; i < 60; i++) { now.state.came = 0; await go(0.5); }
  assert.ok(now.reads > 2 && now.reads < 12, String(now.reads));
});

test('first the fight and then the loot, but what heals does not wait', async () => {
  const { now, go } = world({ each: (game) => { game.lines = []; } });
  now.state.danger = true;
  show(now, '[E] Loot');
  await go(5);
  assert.deepEqual([now.pressed, now.reads], [[], 0]);
  now.state.danger = false;
  await go(2);
  assert.deepEqual(now.pressed, [['E', false]]);
  Object.assign(now.state, { danger: true, health: 0.3 });
  show(now, '[E] Loot', '[F] Take medkit');
  await go(2);
  assert.deepEqual(now.pressed.slice(1), [['F', false]]);
});

test('a full bag, or nothing that changes, ends it once, and the user can begin it again', async () => {
  const full = world({ each: (game) => { game.lines = ['[E] Loot', 'Inventory full']; } });
  show(full.now, '[E] Loot');
  await full.go(20);
  assert.equal(full.now.pressed.length, 1);
  assert.match(full.now.said.join(), /Inventory full/);
  assert.equal(full.now.asked.find(({ pickUp }) => pickUp === 'none')?.pickUp, 'none');
  full.loot.wants('all');
  await full.go(3);
  assert.equal(full.now.pressed.length, 2);

  // The second try holds the key, because many games want that and do not say it.
  const vain = world();
  show(vain.now, '[E] Loot');
  await vain.go(40);
  assert.deepEqual(vain.now.pressed, [['E', false], ['E', true], ['E', false]]);
  assert.equal(vain.now.said.length, 1);
});

test('the user decides, a forbidden key stays up, and what always stands there is no prompt', async () => {
  const left = world({ wish: 'none' }), forbidden = world({ never: ['E'] }), always = world({ usual: new Set(['e loot']) });
  for (const { now, go } of [left, forbidden, always]) { show(now, '[E] Loot'); await go(6); assert.deepEqual(now.pressed, []); }
  // It was gone once, so it is a prompt after all.
  show(always.now, 'nothing'); await always.go(7);
  show(always.now, '[E] Loot'); await always.go(7);
  assert.ok(always.now.pressed.length > 0);
});

test('what was learned about a prompt is used the next time', async () => {
  const saved = {}, first = world({ saved, each: (game) => { if (game.pressed.at(-1)[1]) game.lines = []; } });
  show(first.now, '[E] Open crate');
  await first.go(8);
  assert.deepEqual(first.now.pressed, [['E', false], ['E', true]]);
  const second = world({ saved: JSON.parse(JSON.stringify(saved)), each: (game) => { game.lines = []; } });
  show(second.now, '[E] Open crate');
  await second.go(3);
  assert.deepEqual(second.now.pressed, [['E', true]]);
});

test('the PC notices words that come up, and learns which things give something', { skip: process.platform !== 'win32' }, (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-finds-')), program = path.join(folder, 'world.exe');
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/r:System.Web.Extensions.dll', '/out:' + program, path.join(root, 'native', 'Finds.cs'), path.join(__dirname, 'fixtures', 'finds-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const ran = spawnSync(program, { encoding: 'utf8', timeout: 30_000 });
  assert.equal(ran.status, 0, ran.stderr);
  const said = JSON.parse(ran.stdout);
  assert.ok(said.kept.length === 1 && said.kept[0][0] === 0xFFD020 && said.kept[0][2] >= 6, ran.stdout);
  assert.deepEqual(said.nothing, []);
  // A thing of 13 points in a picture of 3840 by 2160: found within three seconds, kept in view, and never with a look at every point of it.
  assert.ok(said.large.read < 350_000 && said.large.found >= 0 && said.large.found < 27 && said.large.kept === 20, ran.stdout);
  assert.ok(Math.abs(said.goal.first?.x - 450) < 8 && Math.abs(said.goal.first?.y - 200) < 8 && said.goal.given, ran.stdout);
  assert.deepEqual([said.foe.first, said.none.first], [null, null]);
  assert.ok(!said.before && said.came <= 240 && said.lit > 0 && said.stays > 1000 && said.gone === 0 && said.was > 0, ran.stdout);
});

test('a remark of the user changes it in the running play', async () => {
  const wishes = [], controller = new Controller(Object.assign(new EventEmitter(), { arm() {}, request: async () => true }), { speed: 'fast', approvals: 'important' });
  controller.display = 'D';
  const session = controller.start('Test', 'Test', 'control');
  session.playing = { window: '1', result: null, loot: { wants: (wish) => wishes.push(wish) } };
  await controller.heard(session, 'leave that stuff');
  await controller.heard(session, 'jump more');
  await controller.heard(session, 'okay, grab the loot');
  assert.deepEqual([wishes, session.loot], [['none', 'all'], 'all']);
});
