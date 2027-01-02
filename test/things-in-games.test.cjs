// What somebody has in a game: gold that is spent, things that must not be lost, and bags and shops that open in the middle of a round.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { existsSync, mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { gainsOf, isStock, numbersFrom } = require('../src/game-words.cjs');
const { rotation } = require('../src/game-notes.cjs');
const { Meaning } = require('../src/meaning.cjs');
const { useSense } = require('../src/nearest.cjs');
const { Playing } = require('../src/playing.cjs');
const { sortedKeys } = require('../src/play-keys.cjs');
const { PlayLearning } = require('../src/play-learning.cjs');
const { desktopTools, jsonSchema } = require('../src/protocol.cjs');
const { chooseTools } = require('../src/providers.cjs');
const { askedFor, controlRisk, covers, givesUp, questionRisk } = require('../src/risk.cjs');
const { awayIn, linesOf, whatItSays } = require('../src/round-words.cjs');
const { windowsKey } = require('../src/screen-keys.cjs');
const { WordSense } = require('../src/word-sense.cjs');

const root = path.resolve(__dirname, '..'), built = path.join(root, 'build', 'meaning'), sense = existsSync(path.join(built, 'words.bin'));
if (sense) useSense(new WordSense(built));

// ---- Gold ----

// Every number is read four times, as in a game where it stands for a while.
const total = (values, number) => gainsOf(values.flatMap((value) => Array(4).fill(value)).map((value, i) => ({ at: i * 30, values: [value] })), values.length * 120, { way: 1, most: 10_000, usual: 20, ...number }).total;

test('less gold or ammunition is no loss, whatever there was at first', () => {
  for (const label of ['Gold', 'COINS', 'Ammo', 'Wood', 'Münzen', 'Dinero', 'Золото', 'お金']) {
    assert.ok(isStock({ label }), label);
    assert.equal(total([0, 20, 520, 540, 300, 300, 320], { label, start: 0 }), 560, label);
    assert.equal(total([500, 520, 540, 300, 300, 320], { label, start: 500 }), 60, label);
  }
  // One that only goes down
  assert.equal(total([30, 29, 28, 12, 10], { label: 'Ammo', way: -1, start: 30 }), 0);
});

test('points that fall still count, and a number that begins again is a new round', () => {
  for (const label of ['Score', 'Points', 'Kills', 'Gold score']) {
    assert.ok(!isStock({ label }), label);
    assert.equal(total([100, 300, 500, 400, 420], { label, start: 0 }), 320, label);
    assert.equal(total([0, 100, 200, 0, 0, 50], { label, start: 0 }), 250, label);
  }
  assert.equal(total([0, 100, 200, 0, 0, 50], { label: 'Gold', start: 0 }), 250);
  const read = (label, values) => numbersFrom(values.map((value, i) => ({ at: i * 30, lines: [{ text: label + ' ' + value, box: { x: 0.1, y: 0.1, width: 0.1, height: 0.02 }, numbers: [{ value, box: { x: 0.15, y: 0.1, width: 0.05, height: 0.02 } }] }] })))[0];
  // Paying is no end of a round, and beginning from the start is.
  assert.deepEqual(read('Gold', [0, 50, 100, 150, 200, 250, 120, 120, 170, 220, 270]).falls, []);
  assert.equal(read('Gold', [0, 50, 100, 150, 200, 250, 0, 0, 50, 100, 150]).falls.length, 1);
  assert.equal(read('Score', [0, 50, 100, 150, 200, 250, 120, 120, 170, 220, 270]).falls.length, 1);
});

test('what was paid reaches neither the abilities nor the worth of a stretch, and a bag stops the clock', async () => {
  const sent = [], native = { request: async (method, fields) => { if (method === 'playGain') sent.push(fields.gain); return method === 'findWindows' ? [] : true; } };
  const owner = new PlayLearning({ file: path.join(os.tmpdir(), 'wormdive-none-' + process.pid, 'learning.json'), native });
  owner.save = () => {};
  const learner = await owner.begin({ app: 'game', title: 'Game', foreground: '1' }, { how: 'keys', fire: 'tap', abilities: [{ keys: 'Q' }] }, { handle: '1', area: { x: 0, y: 0, width: 100, height: 100 } });
  const paid = async (label) => {
    sent.length = 0;
    Object.assign(learner, { live: true, started: 0, gainAt: null, number: { label, way: 1, most: 10_000, usual: 20, start: 0 }, readings: [500, 500, 500, 500, 420, 420, 420, 420].map((value, i) => ({ at: i * 15, values: [value] })) });
    await learner.tellGain();
    return [sent[0] ?? 0, learner.points(0, 120)];
  };
  assert.deepEqual(await paid('Gold'), [0, 0]);
  // Without a name it can be the gold beside the picture of a coin.
  assert.deepEqual(await paid(''), [0, 0]);
  assert.deepEqual(await paid('Score'), [0, -80]);
  learner.live = false;
  learner.isAway(true);
  const at = learner.tick();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(learner.tick(), at);
  learner.isAway(false);
  assert.ok(learner.tick() - at <= 2);
});

// ---- Keys ----

const pressed = (does, from = 'ai') => rotation({ controls: [{ keys: 'X', does, from }] }).abilities.length;
const LOST = ['salvage', 'dismantle', 'destroy item', 'drop gold', 'drop weapon', 'throw away weapon', 'sell', 'scrap gear', 'discard', 'Gegenstand zerlegen', 'Waffe fallen lassen', 'tirar arma', 'jeter objet', 'продать', 'アイテムを捨てる', '分解'];
const MOVES = ['drop down', 'drop bomb', 'drop kick', 'drop turret', 'upgrade', 'upgrade tower', 'destroy the tower', 'destroy enemies', 'break guard', 'dismantle trap', 'throw item', 'throw grenade', 'swap weapon', 'pick up / drop item', 'loot', 'heavy attack', 'use item'];

test('a key that sells, drops, or destroys something is never pressed by itself or tried', () => {
  for (const does of LOST) {
    for (const from of ['ai', 'screen']) assert.equal(pressed(does, from), 0, does);
    for (const when of [undefined, 'learn', 'often']) assert.deepEqual(sortedKeys({ keys: {}, abilities: [{ keys: 'X', does, when }] }, windowsKey).harmful, ['X'], does + ' ' + when);
  }
  if (sense) for (const does of ['dispose of item', 'junk item', 'ditch weapon']) assert.equal(pressed(does), 0, does);
});

test('moves that sound alike stay', () => {
  for (const does of MOVES) {
    for (const from of ['ai', 'screen']) assert.equal(pressed(does, from), 1, does);
    assert.deepEqual(sortedKeys({ keys: {}, abilities: [{ keys: 'X', does }] }, windowsKey).harmful, [], does);
  }
  // Somebody said when it helps, so it is an attack.
  assert.deepEqual(sortedKeys({ keys: {}, abilities: [{ keys: 'X', does: 'destroy', when: 'close' }] }, windowsKey).harmful, []);
});

// ---- Clicks ----

const kind = (name, of = 'button') => controlRisk({ kind: of, name })?.kind;

test('a button that gives something away is known, and ordinary ones stay ordinary', () => {
  for (const name of ['Sell', 'Sell all', 'Sell Old Sword', 'Drop', 'Drop item', 'Salvage', 'Destroy', 'Dismantle gear', 'Verkaufen', 'Vender todo', 'Détruire', '出售', '버리기']) assert.equal(kind(name), 'part', name);
  for (const [name, is] of [['Buy', 'buy'], ['Purchase', 'buy'], ['Kaufen', 'buy'], ['Discard', 'delete'], ['Delete', 'delete'], ['Send', 'send']]) assert.equal(kind(name), is, name);
  for (const name of ['Sell on our site', 'How to sell', 'Best sellers', 'Move to trash', 'Trash', 'Junk', 'Drop files here', 'Drop shadow', 'Dropdown', 'Page break', 'Break all links', 'Remove', 'Remove item', 'Move item', 'All items', 'Upgrade', 'Equip', 'Burn disc', 'Scrapbook', 'Archive', 'Clear']) assert.equal(kind(name), undefined, name);
  assert.equal(kind('Sell', 'link'), undefined);
});

test('only a plain wish of the user stands for the question', () => {
  for (const [said, deed, all] of [['sell my junk', 'sell'], ['verkauf den ganzen Schrott', 'sell'], ['sell everything grey', 'sell', true], ['drop the sword for me', 'drop'], ['please dismantle the old armor', 'destroy'], ['Get rid of all the trash in my bag', 'drop', true]]) assert.ok(askedFor(said, { deed, all }), said);
  for (const [said, deed, all] of [['sell my junk', 'sell', true], ['how do I sell this', 'sell'], ['do not sell anything', 'sell'], ['get better gear', 'sell'], ['clean up my bag', 'destroy'], ['what would it bring if I sell it?', 'sell'], ['sell the sword', 'drop']]) assert.ok(!askedFor(said, { deed, all }), said);
  assert.ok(covers('Sell the 12 grey things?', { kind: 'part', deed: 'sell', name: 'Sell' }) && !covers('Sell the 12 grey things?', { kind: 'part', deed: 'destroy', name: 'Destroy' }));
  assert.equal(questionRisk('Destroy Old Sword? Yes No', 'Yes').deed, 'destroy');
  assert.equal(questionRisk('Buy this pack for 500 gems?', 'OK').kind, 'buy');
  for (const text of ['Leave the match? Yes', 'Buy Sell Trade', 'Destroy the tower?']) assert.equal(questionRisk(text, 'Yes'), null, text);
  assert.equal(givesUp('destroy the tower'), null);
});

// An app that describes nothing. there: the words on the screen, each as [text, x, y] in pixels.
function drawn({ there = [], under = null, request = '', approvals = 'risky', answer = true } = {}) {
  const area = { x: 0, y: 0, width: 1001, height: 1001 }, asked = [], reads = [], clicks = [], front = { foreground: '1', process: 10, own: false, title: 'Game', app: 'game', here: true, bounds: area };
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
    if (method === 'action') { clicks.push(fields.action); return true; }
    if (method === 'findWindows') return [{ handle: '1', area }];
    if (method === 'view') {
      reads.push(fields);
      const { x, y, width, height } = { x: fields.screen.x / 1000, y: fields.screen.y / 1000, width: fields.screen.width / 1000, height: fields.screen.height / 1000 };
      return { inside: area, words: there.filter(([, left, top]) => left >= x * 1000 && left <= (x + width) * 1000 && top >= y * 1000 && top <= (y + height) * 1000).map(([text, left, top]) => ({ text, x: left - 30, y: top - 8, width: 60, height: 16, words: [] })) };
    }
    if (method === 'elementAt') return under;
    if (method === 'state') return front;
    if (method === 'controls') return { ...front, controls: [], rest: [], text: '' };
    return method === 'idle' ? 60_000 : ['focused', 'written', 'track'].includes(method) ? null : ['apps', 'browsers'].includes(method) ? [] : true;
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals }), { display: 'D', pump: async () => {} });
  controller.question = async (_, reason) => { asked.push(reason); return answer; };
  const session = Object.assign(controller.start('Test', 'Test', 'control'), { request });
  const click = async (name, x = 500, y = 500) => {
    session.lastFrame = session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: area };
    return (await controller.runTool(session, 'click', { frameId: 'f', x, y, ...(name && { name }) })).text;
  };
  return { asked, reads, clicks, click, session, controller };
}

test('the word of the AI and the words on the screen count where an app draws its own buttons', async (t) => {
  const open = (options) => { const task = drawn(options); t.after(() => task.controller.stop()); return task; };
  // Its own word is enough, and nothing is read.
  const named = open();
  await named.click('Buy');
  assert.deepEqual([named.asked.length, named.reads.length, named.clicks.length], [1, 0, 1]);
  assert.match(named.asked[0], /“Buy”.*pay or order/);
  // Nobody said what it is.
  const silent = open({ there: [['Purchase', 500, 500], ['Equip', 500, 300]] });
  await silent.click();
  await silent.click(null, 500, 300);
  assert.deepEqual([silent.asked.length, silent.reads.length], [1, 2]);
  // “Yes” agrees to what stands over it.
  const yes = open({ there: [['Destroy Old Sword?', 500, 400], ['Yes', 450, 500]] });
  await yes.click('Yes', 450, 500);
  assert.match(yes.asked[0], /“Yes” under “Destroy Old Sword\?”.*destroy/);
  // The page of a game in a browser is a document with the name of the page.
  const page = open({ under: { kind: 'document', name: 'Some game' } });
  await page.click('Sell');
  assert.equal(page.asked.length, 1);
  const no = open({ answer: false });
  assert.equal((await no.click('Buy')).declined, true);
  assert.equal(no.clicks.length, 0);
});

test('ordinary clicks ask nothing and read nothing', async (t) => {
  const task = drawn({ there: [['Buy', 500, 300]] });
  t.after(() => task.controller.stop());
  for (const name of ['Play', 'Old Sword', 'Equip', 'the green button', 'Next page']) await task.click(name);
  assert.deepEqual([task.asked.length, task.reads.length, task.clicks.length], [0, 0, 5]);
  const told = drawn({ under: { kind: 'button', name: 'Next', x: 480, y: 490, width: 40, height: 20 } });
  t.after(() => told.controller.stop());
  await told.click();
  assert.deepEqual([told.asked.length, told.reads.length], [0, 0]);
  const full = drawn({ approvals: 'never', there: [['Buy', 500, 500]] });
  t.after(() => full.controller.stop());
  await full.click();
  assert.deepEqual([full.asked.length, full.reads.length], [0, 0]);
});

test('selling is asked once for a task, and not at all when the user wanted it, but buying each time', async (t) => {
  const open = (options) => { const task = drawn(options); t.after(() => task.controller.stop()); return task; };
  const some = open({ request: 'get me better gear' });
  await some.click('Sell'); await some.click('Sell'); await some.click('Sell Old Sword');
  assert.equal(some.asked.length, 1);
  await some.click('Sell all');
  await some.click('Salvage');
  assert.equal(some.asked.length, 3);
  const wanted = open({ request: 'sell my junk' });
  await wanted.click('Sell');
  assert.equal(wanted.asked.length, 0);
  await wanted.click('Sell all');
  assert.equal(wanted.asked.length, 1);
  const buys = open({ request: 'buy the best sword' });
  await buys.click('Buy'); await buys.click('Buy');
  assert.equal(buys.asked.length, 2);
});

// ---- Away ----

test('a bag, shop, map, or pause is no end of a round, and real ends stay ends', () => {
  for (const text of ['Inventory\nEquipment\nOptions\nSell', 'Shop\nBuy\nSell', 'World map\nLegend', 'Paused\nResume\nRestart\nMain menu', 'Inventar\nAusrüstung', 'Tienda\nComprar', '背包\n装备', 'Pausa\nReanudar']) assert.equal(awayIn(text)?.sure, true, text);
  for (const text of ['Options', 'Shop', 'Settings']) assert.equal(awayIn(text)?.sure, false, text);
  for (const text of ['Options', 'Settings', 'Optionen']) assert.equal(whatItSays(text), null, text);
  for (const text of ['Game over\nShop\nPlay again', 'Victory\nInventory', 'You died\nInventory', 'Play again\nOptions', 'Main menu\nShop\nOptions', 'Score 12', 'Reloading', 'Headshot', 'Bob killed Alice', '']) assert.equal(awayIn(text), null, text);
  // What stood there all the time belongs to the game.
  assert.equal(awayIn('Shop\nInventory', new Set(linesOf('Shop\nInventory'))), null);
  for (const text of ['Game over\nOptions', 'Main menu\nOptions', 'Play again']) assert.equal(whatItSays(text)?.kind, 'over', text);
});

function pretend(first = {}) {
  const asked = [], world = { asked, text: 'Score 12', idle: 60_000, state: { seconds: 5, targetSeenPercent: 80, sinceTargetSeconds: 0, scenes: 0, shots: 20, hits: 18, ...first } };
  let end;
  const native = { async request(method, fields = {}) {
    asked.push([method, fields]);
    if (method === 'tellPlay') world.state.resting = fields.what ?? world.own ?? undefined;
    if (method === 'playing') return { ...world.state };
    if (method === 'quit') end({ ended: fields.why });
    return method === 'idle' ? world.idle : true;
  } };
  world.play = new Playing({ native, allowed: new Set(), run: new Promise((resolve) => { end = resolve; }), goal: { how: 'keys', fire: 'tap' }, words: async () => world.text, pace: 5 });
  world.look = async (state = {}, text = world.text) => { Object.assign(world.state, state); world.text = text; world.play.readAt = 0; await world.play.signs(await world.play.state()); };
  world.told = () => asked.filter(([method]) => method === 'tellPlay').map(([, { what }]) => what ?? null);
  return world;
}

test('the play waits for a bag and goes on after it', async () => {
  const world = pretend();
  await world.look();
  await world.look({ sinceTargetSeconds: 3 }, 'Inventory\nEquipment\nOptions\nSell');
  assert.match(world.told()[0], /^away: .*inventory/);
  await world.look({}, 'Map\nLegend\nOptions');
  await world.look({ sinceTargetSeconds: 0 }, 'Score 12');
  assert.deepEqual(world.told().slice(1), [null]);
  assert.equal(world.play.result, null);
  // It can still end in there.
  await world.look({ sinceTargetSeconds: 3 }, 'Inventory\nEquipment');
  await world.look({}, 'Game over\nPlay again');
  assert.match((await world.play.done).ended, /game over|play again/);
});

test('one word over a door stops nothing, and “Options” alone ends nothing', async () => {
  const world = pretend();
  await world.look();
  await world.look({ sinceTargetSeconds: 3 }, 'Shop');
  await world.look({ sinceTargetSeconds: 3 }, 'Options');
  assert.deepEqual(world.told(), []);
  world.own = 'the mouse pointer came back, as in a menu';
  await world.look({ resting: world.own }, 'Options');
  assert.match(world.told()[0], /^away: /);
  assert.equal(world.play.result, null);
  // The game is back, and the word belongs to it.
  delete world.own;
  world.play.checkedAt -= 20_000;
  await world.look();
  assert.equal(world.state.resting, undefined);
});

test('a bag that nobody needs is told to the AI once, and never while the user is at it', async () => {
  const world = pretend(), over = new AbortController();
  await world.look();
  await world.look({ sinceTargetSeconds: 3 }, 'Inventory\nEquipment');
  world.play.openSince -= 30_000;
  world.idle = 1000;
  assert.equal(await world.play.leftOpen(), null);
  world.idle = 60_000;
  const told = await world.play.guard(over.signal);
  assert.match(told.warning, /has been open.*close it/);
  assert.equal(await world.play.leftOpen(), null);
});

test('the hands rest for minutes in a bag, with and without a camera, and the clock stops', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-away-')), program = path.join(folder, 'away.exe');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  // Referee.cs also holds what learns to jump, which needs Pilot.cs.
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, ...['Pilot.cs', 'Referee.cs', 'Tactics.cs'].map((name) => path.join(root, 'native', name)), path.join(__dirname, 'fixtures', 'away-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const seen = Object.fromEntries(spawnSync(program, { encoding: 'utf8' }).stdout.trim().split('\n').map(JSON.parse).map((one) => [one.name, one]));
  for (const way of ['camera', 'keys']) {
    const bag = seen[way + ' bag'], forgotten = seen[way + ' forgotten'], unread = seen[way + ' unread'];
    assert.ok(bag.over === -1 && bag.rest >= 0 && bag.rest < 3000 && bag.again >= 0 && bag.again < 2500 && bag.wrong === 0, JSON.stringify(bag));
    assert.ok(bag.away > 57_000 && bag.away < 60_500, JSON.stringify(bag));
    assert.ok(forgotten.over > 170_000 && forgotten.over < 190_000, JSON.stringify(forgotten));
    // Without words it is as before.
    assert.ok(unread.over > 9000 && unread.over < 14_000 && unread.away === 0, JSON.stringify(unread));
  }
  assert.deepEqual([seen['figure there'].held, seen['nothing there'].held], [false, true]);
});

// ---- Tools ----

test('what lies in a bag can be dragged and scrolled, and other rounds carry nothing more', { skip: !sense }, () => {
  const meaning = new Meaning(built, path.join(os.tmpdir(), 'wormdive-none.json')), tools = Object.entries(desktopTools).map(([name, tool]) => ({ name, description: tool.description, schema: jsonSchema(tool.schema) }));
  const choose = (text) => { const { tools: chosen, note } = chooseTools(tools, text, (examples) => meaning.near(text, examples), { chances: meaning.groupsOf(text), inGame: true }); return { names: chosen.map(({ name }) => name), note }; }, HANDS = ['move', 'drag', 'scroll', 'perform_steps'];
  for (const text of ['sell my junk', 'get better armor', 'sort out my bag', 'put the new helmet on', 'spend my coins on something good', 'verkauf den Schrott']) { const { names, note } = choose(text); assert.ok(HANDS.every((name) => names.includes(name)) && /Play rests while a bag/.test(note), text); }
  for (const text of ['play this round', 'win this match', 'jump more', 'go left', 'you missed most of the targets', 'try the next round']) { const { names, note } = choose(text); assert.ok(!HANDS.some((name) => names.includes(name)) && !/Play rests/.test(note), text); }
});
