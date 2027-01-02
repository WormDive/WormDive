// Ways through screens that an app draws by itself: learned beside other work, gone by the PC itself, and never through anything that costs something.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { GameNotes } = require('../src/game-notes.cjs');
const { ScreenMaps } = require('../src/screen-maps.cjs');
const { ScreenWays } = require('../src/screen-ways.cjs');
const { Meaning } = require('../src/meaning.cjs');
const { useSense } = require('../src/nearest.cjs');

const built = path.join(__dirname, '..', 'build', 'meaning'), ready = fs.existsSync(path.join(built, 'words.bin'));
const meaning = ready ? new Meaning(built, path.join(os.tmpdir(), 'wormdive-none.json')) : null;
if (meaning) useSense(meaning.sense);

const BOUNDS = { x: 0, y: 0, width: 1000, height: 800 };
// Each screen: its words with their places, and what leads on from it.
const SCREENS = {
  world: { words: [], on: { Escape: 'menu', Tab: 'bag' } },
  menu: { words: [['Paused', 500, 80, 60], ['Continue', 500, 250], ['Bag', 500, 350], ['Market', 500, 450], ['Leave game', 500, 700]], on: { Escape: 'world', Bag: 'bag', Market: 'market', 'Leave game': 'desktop' } },
  bag: { words: [['Your things', 500, 80, 60], ['Weight 12/80', 150, 150], ['Rope', 300, 300], ['Lantern', 300, 380]], on: { Tab: 'world', Escape: 'world' } },
  market: { words: [['Old Tom’s wares', 500, 80, 60], ['Gold 120', 850, 150], ['Iron hat', 300, 300], ['Buy for 50', 700, 300], ['Recipes', 150, 700]], on: { Escape: 'menu', 'Buy for 50': 'bought', Recipes: 'recipes' } },
  recipes: { words: [['Cook book', 500, 80, 60], ['Soup', 300, 300], ['Bread', 300, 380], ['Stew', 300, 460]], on: { Escape: 'market' } },
  bought: { words: [['Thank you', 500, 80, 60], ['Come again', 500, 400], ['New quests', 500, 500]], on: { Escape: 'market' } },
};
function pc(t, { app = 'madeup', title = 'Made Up', screens = structuredClone(SCREENS) } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-ways-'));
  const pressed = [], asked = [], state = { at: 'world' };
  const front = () => ({ foreground: '7', process: 70, own: false, here: true, app, title, bounds: BOUNDS, display: 'D' });
  const lines = () => screens[state.at].words.map(([text, x, y, height = 30]) => ({ text, x: x - text.length * 6, y: y - height / 2, width: text.length * 12, height, words: [] }));
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, { action, read } = {}) {
    asked.push(method + (read ? ' ' + read : ''));
    if (method === 'state') return front();
    if (method === 'peek') return { window: '7', process: 70, app, title };
    if (method === 'controls') return { ...front(), controls: [], rest: [], text: '' };
    if (method === 'view') return { inside: BOUNDS, words: lines(), sign: state.at };
    if (method === 'machine') return { apps: [] };
    if (method === 'action') {
      const x = action.x * (BOUNDS.width - 1) / 1000, y = action.y * (BOUNDS.height - 1) / 1000, what = action.type === 'press' ? action.keys.join('+') : lines().find((one) => x >= one.x && x <= one.x + one.width && Math.abs(y - one.y - one.height / 2) < 25)?.text ?? 'nothing';
      pressed.push(what);
      state.at = screens[state.at].on[what] ?? state.at;
      return 'sure';
    }
    return method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : ['findWindows', 'apps', 'browsers'].includes(method) ? [] : true;
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {}, notes: new GameNotes(path.join(folder, 'notes.json')) }), { plan } = controller;
  plan.meaning = meaning;
  plan.installed = [{ name: 'Writer' }];
  plan.apps = async () => plan.installed;
  const maps = new ScreenMaps(path.join(folder, 'screens.json')), ways = plan.screens = new ScreenWays(plan, maps);
  t.after(() => { clearTimeout(maps.timer); fs.rmSync(folder, { recursive: true, force: true }); });
  const session = controller.start('Test', 'Test', 'control');
  const look = async () => plan.picture(await plan.controls(false, false));
  const put = async (what, seen = true) => {
    const line = lines().find(({ text }) => text === what), frame = { ...front(), id: 'f' };
    await controller.input(session, frame, line ? { type: 'click', x: (line.x + line.width / 2), y: (line.y + line.height / 2) / 0.8, count: 1 } : { type: 'press', keys: [what] }, undefined, 0);
    if (seen) await look();
  };
  // What somebody did once with the AI.
  const walk = async (...steps) => { await look(); for (const step of steps) await put(step); pressed.length = asked.length = 0; };
  const steps = (text) => plan.stepsFor(text, undefined), run = (list) => controller.runTool(session, 'run_plan', { steps: list }, undefined, true).then(({ text }) => text);
  return { controller, plan, maps, ways, session, state, pressed, asked, screens, look, put, walk, steps, run, front };
}
const ALL = ['Escape', 'Market', 'Recipes', 'Escape', 'Escape', 'Escape'];

test('a way that was gone once is gone again without the AI, in other words too', { skip: !ready }, async (t) => {
  const one = pc(t);
  await one.walk(...ALL);
  for (const text of ['open the market', 'go to the market please', 'take me to the market']) {
    Object.assign(one.state, { at: 'world' });
    one.pressed.length = 0;
    const list = await one.steps(text);
    assert.deepEqual(list, [{ do: 'use', request: text, seconds: 1 }], text);
    const { completed, stopped } = await one.run(list);
    assert.equal(stopped, undefined, text);
    assert.deepEqual([one.pressed, one.state.at, completed.length], [['Escape', 'Market'], 'market', 1], text);
  }
  assert.match((await one.run(await one.steps('open the market'))).completed[0], /open already/);
  // From where it is now
  one.pressed.length = 0;
  await one.run(await one.steps('show me the recipes'));
  assert.deepEqual(one.pressed, ['Recipes']);
});

test('what names no known screen costs no look and goes its usual way', { skip: !ready }, async (t) => {
  const one = pc(t);
  await one.walk(...ALL);
  for (const text of ['attack the guard', 'write a letter to my aunt', 'what does the market sell?', 'buy the iron hat', 'open Writer']) assert.equal(await one.steps(text), null, text);
  assert.ok(!one.asked.some((method) => method.startsWith('view')), 'Nothing was read for it');
  const empty = pc(t);
  assert.equal(await empty.steps('open the market'), null);
  assert.ok(!empty.asked.some((method) => method.startsWith('view')));
});

test('a way that has changed is noted, and the AI takes over', { skip: !ready }, async (t) => {
  const one = pc(t);
  await one.walk(...ALL);
  one.screens.menu.on.Market = 'menu';
  const list = await one.steps('open the market'), { completed, stopped } = await one.run(list);
  assert.deepEqual([completed, one.state.at], [[], 'menu']);
  assert.match(stopped, /pressed Escape[^]*did not lead where it did before/);
  Object.assign(one.state, { at: 'world' });
  await one.run(list);
  one.pressed.length = 0;
  Object.assign(one.state, { at: 'menu' });
  await one.run(list);
  assert.deepEqual(one.pressed, [], 'After the second time it is forgotten');
});

test('no way leads through buying or quitting, a yes, or a key that the user forbids', { skip: !ready }, async (t) => {
  const one = pc(t);
  await one.walk('Escape', 'Market');
  one.controller.askReview = async () => true;
  await one.put('Buy for 50');
  assert.equal(one.state.at, 'bought');
  const all = [...one.maps.apps.get('madeup').values()];
  assert.ok(all.some(({ words }) => words.some(({ name }) => name === 'New quests')));
  assert.ok(!JSON.stringify(all.flatMap(({ ways }) => ways)).includes('Buy'));
  assert.ok(all.find(({ words }) => words.some(({ name }) => name === 'New quests')).ways.length === 0);
  // “Keep it?” “Yes” is none either.
  const asks = pc(t, { screens: { ...structuredClone(SCREENS), world: { words: [['Do you want to buy this hat?', 500, 300], ['Hat', 300, 400], ['Yes', 400, 500], ['Later', 600, 500]], on: { Yes: 'bag', E: 'bag' } } } });
  await asks.walk('Yes');
  asks.state.at = 'world';
  await asks.walk('E');
  assert.ok(![...asks.maps.apps.get('madeup').values()].some(({ ways }) => ways.length));
  const keys = pc(t);
  await keys.walk('Tab', 'Tab');
  keys.controller.notes.learn(keys.front(), { controls: [{ keys: 'Tab', does: 'bag' }], never: ['Tab'] }, 'user');
  await keys.look();
  assert.equal(keys.ways.maps.find('your things', keys.front(), keys.ways.about(keys.front()).more), null);
  await keys.run([{ do: 'use', request: 'open your things', seconds: 1 }]);
  assert.deepEqual(keys.pressed, []);
});

test('only what was seen right before and after one press is a way', { skip: !ready }, async (t) => {
  const one = pc(t);
  await one.look();
  await one.put('Escape', false);
  await one.put('Market');
  assert.equal(one.state.at, 'market');
  assert.ok(![...one.maps.apps.get('madeup').values()].some(({ ways }) => ways.length));
});

test('the AI gets the way in a few words, only for a request that needs that screen', { skip: !ready }, async (t) => {
  const one = pc(t);
  await one.walk(...ALL);
  await one.look();
  one.session.request = 'sell the old rope at the market';
  const way = one.ways.hint(one.session, '7');
  assert.equal(way, 'Market: Escape, then “Market”');
  assert.equal((await one.plan.read({})).knownWay, undefined, 'The world has no words to read');
  await one.put('Escape');
  assert.equal((await one.plan.read({})).knownWay, 'Market: “Market”');
  one.session.request = 'jump over the fence';
  assert.ok(!('knownWay' in await one.plan.read({})));
  one.session.request = 'sell the old rope at the market';
  await one.put('Escape', false);
  assert.equal(one.ways.hint(one.session, '7'), '', 'Nobody has looked since the last press');
});

test('during a play nothing is opened, hidden windows are not kept, and a page only when it is a game', { skip: !ready }, async (t) => {
  const one = pc(t);
  await one.walk(...ALL);
  one.controller.playing = () => ({});
  assert.equal(await one.ways.go(one.session, 'open the market'), null);
  assert.deepEqual(one.pressed, []);
  delete one.controller.playing;
  one.controller.watcher = { hidden: () => true };
  assert.equal(await one.steps('open the market'), null);
  assert.equal(one.maps.apps.size, 0);
  const page = pc(t, { app: 'chrome', title: 'Made Up - Google Chrome' });
  await page.walk(...ALL);
  assert.equal(page.maps.apps.size, 0);
  page.controller.seemsGame = () => true;
  await page.walk(...ALL);
  assert.deepEqual([...page.maps.apps.keys()], ['chrome/made up']);
});
