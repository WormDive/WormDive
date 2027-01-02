// Everyday words that also mean something in a game, from what is said to what is done: the joints between talk, screens, music, and play.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { ScreenMaps } = require('../src/screen-maps.cjs');
const { ScreenWays } = require('../src/screen-ways.cjs');
const { Meaning } = require('../src/meaning.cjs');
const { Pc } = require('../src/pc.cjs');
const { useSense } = require('../src/nearest.cjs');
const { parseCommand } = require('../src/local-commands.cjs');
const { stopsPlay } = require('../src/play-words.cjs');
const { chooseTools, besidesGame } = require('../src/providers.cjs');
const { desktopTools, jsonSchema } = require('../src/protocol.cjs');
const SAYINGS = require('./fixtures/everyday-sayings.cjs');

const built = path.join(__dirname, '..', 'build', 'meaning'), skip = !fs.existsSync(path.join(built, 'deeds.bin'));
const meaning = skip ? null : new Meaning(built, path.join(os.tmpdir(), 'wormdive-none.json'));
if (meaning) useSense(meaning.sense);
const BOUNDS = { x: 0, y: 0, width: 1000, height: 1000 };
const wrong = (list, is) => Promise.all(list.map(async (text) => await is(text) ? null : text)).then((all) => all.filter(Boolean));

// Windows from front to back. media: what has music or a video ready, and sounds: what is in the mixer.
function pc(windows, { games = [], media = [], sounds = [], slow = 0 } = {}) {
  const asked = [], all = windows.map((one, i) => ({ title: one.app, process: i + 10, handle: String(i + 1), minimized: false, focused: !i, owner: null, display: 'D', ...one }));
  const state = () => ({ foreground: all[0].handle, process: all[0].process, app: all[0].app, title: all[0].title, own: false, here: true, bounds: BOUNDS, display: 'D' });
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
    asked.push(method + (fields.act ? ' ' + fields.act : ''));
    if (method === 'state') return state();
    if (method === 'findWindows') return all;
    if (method === 'controls') return { ...state(), controls: [], rest: [], text: '' };
    if (method === 'machine' && fields.act === 'running') { if (slow) await new Promise((resolve) => { setTimeout(resolve, slow); }); return { game: true, processes: [], windows: all.filter(({ app }) => games.includes(app)) }; }
    if (method === 'machine' && fields.act === 'mixer') return { apps: sounds.map((file) => ({ file, own: false, game: false, windows: false })) };
    return ['apps', 'browsers'].includes(method) ? [] : null;
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {} });
  Object.assign(controller.plan, { meaning, installed: [{ name: 'Writer' }], pc: { media: async () => { asked.push('media'); return media; } } });
  return { controller, asked, all };
}
// Whether the AI gets it, as turn() in main.cjs finds out: the plain words first, and then what they are close to.
async function goesToAi({ controller }, text) {
  const steps = parseCommand(text);
  if (steps) return controller.meantForGame(text, steps);
  const like = meaning.understand(text, ['Writer']), near = like && parseCommand(like.say);
  return !near || controller.meantForGame(text, near, { guessed: true });
}

test('a screen is only opened when nothing else is asked for', { skip }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-every-')), { controller } = pc([{ app: 'madeup' }]), { plan } = controller, maps = new ScreenMaps(path.join(folder, 'screens.json')), ways = plan.screens = new ScreenWays(plan, maps);
  t.after(() => { clearTimeout(maps.timer); fs.rmSync(folder, { recursive: true, force: true }); });
  controller.knowsGame = () => true;
  const seen = await plan.state(), look = (...names) => ways.saw(seen, names.map((text, i) => ({ text, x: 400, y: 60 + i * 120, width: text.length * 12, height: i ? 24 : 60, words: [] }))), press = (text, y) => ways.press(seen, { type: 'click', x: 420, y }, { name: text, kind: 'text' });
  const NAMES = ['Market', 'Armor', 'Junk', 'Quests', 'Settings', 'Map', 'Skill tree'];
  for (const name of NAMES) { look('Paused', ...NAMES); press(name, 200); look(name, name + ' first', name + ' second', name + ' third'); }
  const only = async (text) => !!(await plan.stepsFor(text, parseCommand(text) && !await controller.meantForGame(text, parseCommand(text)) ? parseCommand(text) : undefined));
  for (const { opens, works } of [SAYINGS.screens, SAYINGS.later?.screens].filter(Boolean)) {
    assert.deepEqual(await wrong(works, async (text) => !await only(text)), [], 'These are not done when the screen is open');
    assert.deepEqual(await wrong(opens, only), [], 'These need no AI');
  }
});

test('loudness is no end of a game, and what may be a thing in it is asked', { skip }, async () => {
  for (const { loud, ends, asks, on } of [SAYINGS.talk, SAYINGS.later?.talk].filter(Boolean)) {
    const quiet = (text) => { const steps = parseCommand(text); return stopsPlay(text) === null && steps?.length && steps.every((step) => step.do === 'pc' && ['volume', 'mute', 'app sound'].includes(step.target) || step.do === 'press' && /^Volume/.test(step.keys[0])); };
    assert.deepEqual(await wrong(loud, quiet), [], 'loud');
    assert.deepEqual(await wrong(ends, (text) => stopsPlay(text) === 'stop'), [], 'ends');
    assert.deepEqual(await wrong(asks, (text) => stopsPlay(text) === 'maybe'), [], 'asks');
    assert.deepEqual(await wrong(on, (text) => stopsPlay(text) === null), [], 'on');
  }
});

test('“play this” is about the game that is open, and music stays music', { skip }, async () => {
  for (const { game, media } of [SAYINGS.behind, SAYINGS.later?.behind].filter(Boolean)) {
    const open = pc([{ app: 'writer' }, { app: 'dustrun' }], { games: ['dustrun'] });
    assert.deepEqual(await wrong(game, (text) => goesToAi(open, text)), [], 'game');
    assert.deepEqual(await wrong(media, async (text) => parseCommand(text) ? !await open.controller.meantForGame(text, parseCommand(text)) : true), [], 'media');
  }
});

test('with a game and music, what was used last counts', { skip }, async () => {
  const song = { app: 'Tunes.exe', playing: false, title: 'Blue' }, clip = { app: 'web', playing: true, title: 'How to bake bread' }, here = (windows, more, set) => { const one = pc(windows, { games: ['dustrun'], ...more }); set?.(one.controller); return goesToAi(one, 'play this'); };
  const game = { app: 'dustrun' }, player = { app: 'tunes' }, page = { app: 'chrome', title: 'How to bake bread - Tube - Google Chrome' }, other = { app: 'chrome', title: 'News - Google Chrome' }, writer = { app: 'writer' };
  assert.equal(await here([player, game], { media: [song], sounds: ['tunes.exe'] }), false, 'Its player is in front');
  assert.equal(await here([writer, game, player], { media: [{ ...song, playing: true }], sounds: ['tunes.exe'] }), true, 'The game was used after it');
  assert.equal(await here([writer, player, game], { media: [{ ...song, playing: true }], sounds: ['tunes.exe'] }), false, 'It plays, and was used after the game');
  assert.equal(await here([writer, { ...player, minimized: true }, game], { media: [{ ...song, playing: true }], sounds: ['tunes.exe'] }), true, 'Not clear');
  assert.equal(await here([page, game], { media: [clip], sounds: ['chrome.exe'] }), false, 'The video is the page in front');
  assert.equal(await here([other, game], { media: [clip], sounds: ['chrome.exe'] }), true, 'Another page is in front');
  assert.equal(await here([writer, game], {}, (controller) => { controller.plan.pc.mediaAt = Date.now() - 60_000; }), false, 'Music was just played from here');
  assert.equal(await here([writer, game], {}, (controller) => { controller.plan.pc.mediaAt = Date.now() - 60_000; controller.playedAt = Date.now() - 5000; }), true, 'The game was played after that');
});

test('without an open game nothing waits, and music plays at once', { skip }, async () => {
  const one = pc([{ app: 'writer' }, { app: 'tunes' }], { slow: 300, media: [{ app: 'tunes', playing: true, title: 'Blue' }], sounds: ['tunes.exe'] });
  // While somebody types or talks
  await one.controller.lookAhead();
  one.asked.length = 0;
  const began = Date.now();
  for (const text of ['play this', 'keep playing', 'play', 'continue']) assert.equal(await one.controller.meantForGame(text, parseCommand(text) ?? [{ do: 'pc', target: 'play' }]), false, text);
  assert.ok(Date.now() - began < 200);
  assert.ok(!one.asked.some((what) => /running|mixer|media/.test(what)), one.asked.join());
  // A window that came since can be a game.
  one.all.push({ app: 'dustrun', title: 'Dustrun', process: 90, handle: '90', minimized: false });
  await one.controller.meantForGame('play this', parseCommand('play this'));
  assert.equal(one.asked.filter((what) => /running/.test(what)).length, 1);
});

test('the AI has what it needs to go on with that game', { skip }, async () => {
  const one = pc([{ app: 'writer' }, { app: 'dustrun' }], { games: ['dustrun'] });
  assert.equal(await goesToAi(one, 'play this'), true);
  assert.deepEqual([one.controller.openGame.name, await one.controller.gameInMind('play this'), await one.controller.gameInMind('write a letter')], ['dustrun', true, false]);
  const tools = Object.entries(desktopTools).map(([name, { description, schema }]) => ({ name, description, schema: jsonSchema(schema) })), chances = meaning.groupsOf('play this');
  const names = chooseTools(tools, 'play this', () => false, { chances, said: 'play this', inGame: true, beside: besidesGame('play this', meaning.sense, chances) }).tools.map(({ name }) => name);
  assert.ok(names.includes('play') && names.includes('run_plan'));
});

test('what has music ready is read with its app and its title', async () => {
  const made = Object.assign(Object.create(Pc.prototype), { shell: async () => 'Tunes.exe\tPlaying\tBlue: part 2\r\nweb!App\tPaused\t\r\nnone' });
  assert.deepEqual(await made.media(), [{ app: 'Tunes.exe', playing: true, title: 'Blue: part 2' }, { app: 'web!App', playing: false, title: '' }]);
});
