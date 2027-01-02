const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { ScreenMaps, labels } = require('../src/screen-maps.cjs');
const { WordSense } = require('../src/word-sense.cjs');
const { useSense } = require('../src/nearest.cjs');

const APP = { app: 'madeup.exe', title: 'Made Up 3' }, SMALL = { x: 0, y: 0, width: 1000, height: 600 }, LARGE = { x: 200, y: 50, width: 2200, height: 1300 };
function setup(t, options = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-screens-')), file = path.join(folder, 'screens.json');
  let time = Date.parse('2027-01-02T10:00:00Z');
  const make = () => { const maps = new ScreenMaps(file, { now: () => time, ...options }); t.after(() => clearTimeout(maps.timer)); return maps; };
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return { maps: make(), make, file, later: (ms) => { time += ms; } };
}
// words: [text, x, y] in thousandths of the window, the first one as the title
const draw = (words, { x, y, width, height } = SMALL) => words.map(([name, across, down], i) => {
  const wide = name.length * width * 0.008, tall = height * (i ? 0.03 : 0.05);
  return { name, x: x + across / 1000 * width - wide / 2, y: y + down / 1000 * height - tall / 2, width: wide, height: tall };
});
const column = (names, x = 600, y = 200) => names.map((name, i) => [name, x, y + i * 60]);
const TABS = [['Bag', 100, 950], ['Shop', 300, 950], ['Map', 500, 950], ['Close', 900, 50]];
const menu = [['Paused', 500, 100], ['Continue', 500, 300], ['Bag', 500, 400], ['Shop', 500, 500], ['Leave game', 500, 700]];
const bag = (gold, ...items) => [['Your things', 500, 60], ['Weight ' + gold / 10 + '/80', 200, 120], ['Gold ' + gold, 800, 120], ...TABS, ...column(items)];
const shop = (gold, ...items) => [['Old Tom’s wares', 500, 60], ['Gold ' + gold, 800, 120], ['Sell', 200, 200], ...TABS, ...column(items)];
const world = [['HP 90', 50, 950]];

function walk(maps, from, input, to, bounds = SMALL, more) {
  maps.see(APP, draw(from, bounds), bounds);
  maps.press(APP, input, bounds, more);
  return maps.see(APP, draw(to, bounds), bounds);
}

test('a screen is known again in another size, with other numbers and other things in it', (t) => {
  const { maps } = setup(t);
  const first = walk(maps, menu, { click: 'Bag' }, bag(120, 'Rope', 'Red apple', 'Lamp'));
  const second = walk(maps, menu, { click: 'Shop' }, shop(120, 'Iron hat', 'Boots', 'Long stick', 'Blue drink'));
  assert.notEqual(first.id, second.id);
  assert.equal(walk(maps, menu, { click: 'Bag' }, bag(99871, 'Shovel', 'Old coin'), LARGE).id, first.id);
  assert.equal(walk(maps, menu, { click: 'Shop' }, shop(5, 'Wool coat', 'Gloves', 'Belt', 'Ring', 'Green drink'), LARGE).id, second.id);
  // Without a press that says where it leads, by the words alone.
  for (const [drawn, { id }] of [[bag(7, 'Key', 'Torch', 'Bread'), first], [shop(31, 'Spoon', 'Fork'), second]]) assert.equal(maps.see(APP, draw(drawn, LARGE), LARGE)?.id, id);
  assert.equal(maps.apps.get('madeup').size, 3);
});

test('a letter that was read wrong changes nothing, and another screen with a few of the words is another one', (t) => {
  const { maps } = setup(t);
  const { id } = walk(maps, menu, { click: 'Bag' }, bag(1));
  assert.equal(maps.see(APP, draw(bag(1).map(([name, x, y]) => [name.replace('Your things', 'Your thlngs').replace('Shop', '5hop'), x, y])), SMALL).id, id);
  const settings = [['Options', 500, 60], ['Sound', 300, 200], ['Language', 300, 300], ['Controls', 300, 400], ['Map', 300, 500], ['Close', 900, 50]];
  assert.notEqual(maps.see(APP, draw(settings), SMALL).id, id);
  // Nothing to go by
  assert.equal(maps.see(APP, draw([['12:40', 1, 1], ['98%', 500, 500]]), SMALL), null);
  assert.equal(maps.see(APP, null, SMALL), null);
});

test('the way to a screen and out of it is known the next time, also after a restart', async (t) => {
  const { maps, make } = setup(t);
  walk(maps, world, { keys: 'Escape' }, menu);
  walk(maps, menu, { click: 'Shop' }, shop(10, 'Hat'));
  walk(maps, shop(10, 'Hat'), { click: 'Close' }, menu);
  walk(maps, menu, { keys: 'Escape' }, world);
  const found = maps.find('open the shop', APP);
  assert.deepEqual(found.path.map(({ keys, click }) => keys ?? click), ['Escape', 'Shop']);
  assert.match(maps.told(APP).knownWays.join(), /“Shop” by Escape, then “Shop”/);
  await maps.write();
  const again = make();
  await again.load();
  assert.equal(again.find('open the shop', APP), null, 'Nobody has looked yet, so nobody knows where it starts');
  again.see(APP, draw(world), SMALL);
  assert.deepEqual(again.find('go to the shop', APP).path.map(({ keys, click }) => keys ?? click), ['Escape', 'Shop']);
  again.see(APP, draw(shop(3, 'Cup')), SMALL);
  assert.deepEqual([again.told(APP).screen, again.told(APP).leaveBy], ['Shop', '“Close”']);
  assert.deepEqual(again.find('shop', APP).path, [], 'It is there already');
});

test('a key that is known to do something says what its screen is for, and the same key leaves it', (t) => {
  const { maps } = setup(t), chart = [['Region of Nowhere', 500, 60], ['Village', 300, 400], ['Harbor', 700, 500], ['Legend', 900, 900]];
  walk(maps, world, { keys: ['M'] }, chart, SMALL, { does: 'World map' });
  walk(maps, chart, { keys: ['M'] }, world);
  walk(maps, world, { keys: ['I'] }, bag(4, 'Rope'), SMALL, { does: 'Inventory' });
  assert.deepEqual([maps.told(APP).screen], ['Inventory']);
  walk(maps, bag(4, 'Rope'), { keys: ['I'] }, world);
  walk(maps, world, { keys: ['M'] }, chart);
  assert.equal(maps.told(APP).leaveBy, 'M');
  assert.deepEqual(maps.find('inventory', APP).path.map(({ keys }) => keys), ['M', 'I']);
});

test('a screen that takes a moment to open is still the one that the press opened', (t) => {
  const { maps, later } = setup(t);
  maps.see(APP, draw(menu), SMALL);
  maps.press(APP, { click: 'Shop' }, SMALL);
  maps.see(APP, draw(menu), SMALL);
  later(700);
  maps.see(APP, draw([['Loading', 500, 500]]), SMALL);
  later(700);
  const { id } = maps.see(APP, draw(shop(1, 'Hat', 'Cup')), SMALL);
  const screens = maps.apps.get('madeup');
  assert.deepEqual(screens.get(id).ways.map(({ step }) => step), [{ click: 'Shop' }]);
  assert.ok([...screens.values()].every(({ out }) => !out), 'A moment without words is no way out');
  // Long after it, nobody knows what opened a screen.
  maps.press(APP, { click: 'Map' }, SMALL);
  later(60_000);
  assert.deepEqual(maps.apps.get('madeup').get(maps.see(APP, draw([['Credits', 500, 60], ['Music', 300, 300], ['Thanks', 300, 500]]), SMALL).id).ways, []);
});

test('what no longer fits is dropped', (t) => {
  const { maps } = setup(t);
  const { id } = walk(maps, menu, { click: 'Bag' }, bag(1, 'Rope', 'Lamp', 'Apple'));
  for (const item of ['Coat', 'Spoon', 'Brick', 'Feather']) walk(maps, menu, { click: 'Bag' }, bag(2, item));
  const words = () => maps.apps.get('madeup').get(id).words.filter(({ of }) => of >= 3).map(({ name }) => name);
  assert.ok(!words().includes('Rope') && words().includes('Your things'), words().join());
  // After an update the button leads elsewhere. Once can be a mistake.
  const other = [['Crafting', 500, 60], ['Recipes', 200, 300], ['Materials', 200, 400], ['Create', 800, 800]];
  const leads = () => maps.apps.get('madeup').get(id)?.ways.length;
  walk(maps, menu, { click: 'Bag' }, other);
  assert.equal(leads(), 1);
  walk(maps, menu, { click: 'Bag' }, other);
  assert.equal(leads(), 0);
  // The same when whoever took the way says that it led nowhere.
  maps.see(APP, draw(menu), SMALL);
  const [step] = maps.find('crafting', APP).path;
  maps.missed(APP, step.to, step);
  maps.missed(APP, step.to, step);
  assert.equal(maps.find('crafting', APP), null);
});

test('a thing without words is found by its place, and what buys, sends, or deletes is no way', (t) => {
  const { maps } = setup(t), pages = [['Export', 500, 60], ['Format', 200, 300], ['Quality', 200, 400], ['Folder', 200, 500]];
  walk(maps, menu, { x: 2000, y: 100 }, pages, LARGE);
  maps.see(APP, draw(menu), SMALL);
  const [step] = maps.find('the export page', APP).path;
  assert.deepEqual([step.x, step.y], [818, 38]);
  assert.match(maps.told(APP).knownWays.join(), /“Export” by a click at 82% across and 4% down/);
  for (const click of ['Buy now', 'Delete', 'Send']) assert.deepEqual(maps.apps.get('madeup').get(walk(maps, menu, { click }, [['Receipt ' + click, 500, 60], ['Ready ' + click, 200, 300], ['Number ' + click, 200, 400]]).id).ways, [], click);
});

test('nothing private is kept, and nothing of what is hidden, turned off, or a web page', async (t) => {
  const { maps, file } = setup(t);
  maps.see(APP, draw([['Inbox', 500, 60], ['bob@example.com', 200, 200], ['Dear Ann, the results are here', 200, 260], ['Bob: see you', 200, 300], ['Password hunter2', 200, 340], ['4412 8831 9902', 200, 380], ['Reply', 700, 800], ['Archive', 800, 800]]), SMALL);
  await maps.write();
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /Archive/);
  assert.doesNotMatch(text, /example|Ann|Bob|hunter2|4412|8831/);
  const page = { app: 'chrome.exe', title: 'Some page - Google Chrome' };
  assert.equal(maps.see(page, draw(menu), SMALL), null);
  assert.ok(maps.see(page, draw(menu), SMALL, { game: true }));
  assert.equal(maps.see({ app: 'secret.exe', title: 'x' }, draw(menu), SMALL, { hidden: true }), null);
  assert.equal(maps.see({ ...APP, own: true }, draw(menu), SMALL), null);
  const off = setup(t, { on: () => false }).maps;
  assert.equal(off.see(APP, draw(menu), SMALL), null);
  await maps.clear();
  assert.equal(fs.readFileSync(file, 'utf8'), '{}');
});

test('of another PC and of hidden windows nothing is kept at all, also not what was kept before', async (t) => {
  const { maps, file } = setup(t), text = () => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  for (const [i, extra] of [{ remote: true }, { title: 'office-7 - Remote Desktop' }, { about: 'VNC viewer' }, { hidden: true }].entries()) assert.equal(maps.see({ app: 'far' + i + '.exe', title: 'x', ...extra }, draw(menu), SMALL), null);
  // The desktop inside of it shows what it is, whatever the app is called.
  const clock = [['10:42', 960, 940], ['1/2/2027', 960, 970]], FAR = { app: 'glass.exe', title: 'Session 4' };
  maps.see(FAR, draw([...menu, ['Ann', 200, 200]]), SMALL);
  await maps.write();
  assert.match(text(), /Ann/);
  assert.equal(maps.see(FAR, draw([...menu, ...clock]), SMALL), null);
  assert.equal(maps.see({ app: 'other.exe', title: 'x' }, draw([...menu, ['Recycle Bin', 50, 80]]), SMALL), null);
  await maps.write();
  assert.equal(text(), '{}');
  assert.equal(maps.see(FAR, draw(menu), SMALL), null, 'It stays that way');
  // Also when it was kept by an earlier start and is hidden before the file was read.
  const later = setup(t);
  fs.writeFileSync(later.file, JSON.stringify({ glass: { 1: { words: [{ name: 'Ann', x: 1, y: 1, n: 1, of: 1 }] } } }));
  later.maps.see({ ...FAR, hidden: true }, draw(menu), SMALL);
  await later.maps.write();
  assert.equal(fs.readFileSync(later.file, 'utf8'), '{}');
  // A game may show what time it is.
  assert.ok(maps.see(APP, draw([...menu, ['10:42', 960, 940]]), SMALL));
});

test('a file that is damaged or from elsewhere does no harm, and the number of screens is limited', async (t) => {
  for (const content of ['{oops', '[]', 'null', '{"madeup":{"1":null,"2":{"words":[{"name":5}]},"3":{"words":[{"name":"Bag","x":1,"y":1,"n":1,"of":1}],"ways":[{"from":1},null]}}}']) {
    const { maps, file } = setup(t);
    fs.writeFileSync(file, content);
    await maps.load();
    assert.ok(maps.see(APP, draw(menu), SMALL), content);
  }
  const { maps } = setup(t), letters = 'abcdefghijklmnopqrstuvwxyz';
  for (let i = 0; i < 60; i++) { const word = letters[i % 26].repeat(4) + letters[i % 7].repeat(3); maps.see(APP, draw([[word + 'one' + letters[i % 5], 500, 60], [word + 'two', 200, 300], [word + 'six', 200, 500]]), SMALL); }
  assert.ok(maps.apps.get('madeup').size <= 40);
  assert.ok(JSON.stringify(maps.told(APP) ?? {}).length < 1200);
});

test('a screen is found by what it is called in other words, and not by words that only sound like it', (t) => {
  let sense; try { sense = new WordSense(path.join(__dirname, '..', 'build', 'meaning')); } catch { return t.skip('Run "npm run setup:voice" first.'); }
  useSense(sense);
  t.after(() => useSense(null));
  const { maps } = setup(t), pages = [['Export', 500, 60], ['Format', 200, 300], ['Quality', 200, 400], ['Folder', 200, 500]], tools = [['Settings', 500, 60], ['Sound', 200, 300], ['Language', 200, 400], ['Display', 200, 500]];
  walk(maps, menu, { click: 'Shop' }, shop(1, 'Hat'));
  walk(maps, menu, { click: 'Export' }, pages);
  walk(maps, menu, { click: 'Settings' }, tools);
  maps.see(APP, draw(menu), SMALL);
  for (const [request, name] of [['go to the shop', 'Shop'], ['show me the store', 'Shop'], ['take me to the export page', 'Export'], ['can you open the settings', 'Settings'], ['bring up the preferences', 'Settings']]) assert.equal(maps.find(request, APP)?.name, name, request);
  for (const request of ['shoot the guard', 'write a letter to my aunt', 'how tall is the tower', 'jump', 'what does the shop owner say']) assert.equal(maps.find(request, APP), null, request);
});

test('places are measured in the window', () => {
  const [small, large] = [SMALL, LARGE].map((bounds) => labels(draw([['Level 12', 250, 500], ['Gold: 1,250', 800, 100]], bounds), bounds).map(({ name, x, y }) => [name, x, y]));
  assert.deepEqual(small, [['Level', 250, 500], ['Gold', 800, 100]]);
  assert.deepEqual(large, small);
});
