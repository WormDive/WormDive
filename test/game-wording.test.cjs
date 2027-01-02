const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { Meaning } = require('../src/meaning.cjs');
const { parseCommand } = require('../src/local-commands.cjs');
const { besidesGame, chooseTools } = require('../src/providers.cjs');
const { desktopTools, jsonSchema } = require('../src/protocol.cjs');

const built = path.join(__dirname, '..', 'build', 'meaning'), ready = fs.existsSync(path.join(built, 'groups.bin'));
const meaning = ready ? new Meaning(built, path.join(os.tmpdir(), 'wormdive-none.json')) : null;
const tools = Object.entries(desktopTools).map(([name, { description, schema }]) => ({ name, description, schema: jsonSchema(schema) }));
const choose = (said, more) => {
  const chances = meaning.groupsOf(said);
  return chooseTools(tools, [said, more?.plays ? 'game' : ''].join('\n'), (examples) => meaning.near(said, examples), { chances, said, inGame: true, beside: besidesGame(said, meaning.sense, chances), ...more });
};
const has = ({ tools: list }, wanted) => list.some(({ name }) => name === wanted);

// Starting, practicing, menus, corrections, praise, and going on. Nobody says what has to be done for it.
const PLAYING = ['time to practice', 'load us into a match', 'pick whoever you want', 'go to the next map', 'back to the main menu', 'skip the intro', 'you walked right off the edge', 'be more aggressive', 'quit doing that', 'use your stuff', 'nice one, keep that up', 'again but smarter', 'you forgot to block',
  'call for backup', 'buy something from the store', 'talk to the shopkeeper', 'pick up that letter', 'put it on easy', 'look at the command list', 'hit the notes in time with the song', 'start when the timer hits zero',
  'okay so um what I want is like we’re gonna practice for a bit you know before we do the real thing', 'yeah so the thing is you you keep running off the side like every single time so stop that', 'no no wait not that one the other mode the one where it’s just bots',
  'so basically I don’t know the controls either so you’re gonna have to look them up or find them in the settings', 'I mean it’s fine but like you never use any of your special moves you just stand there and punch', 'that was actually really good like way better than before so just keep doing what you’re doing',
  'it says ready up or something so just click that and get us going', 'wait why are you just standing there like do something go after him'];
// What each of these needs, although a game is in front.
const OTHER = { 'answer the mail from my landlord': 'use_connection', 'put on some relaxing music': 'run_plan', 'find the invoice I saved last week': 'find_files', 'where did I put my resume file': 'find_files', 'set a timer for twenty minutes': 'run_plan', 'look up the weather for tomorrow': 'read_web', 'let my brother know I am almost done': 'type_text',
  'my wifi is slow, check it': 'run_plan', 'write a thank you letter to my teacher': 'write_file', 'oh and um before I forget can you uh send that report over to my boss by email': 'use_connection', 'hey so while this is going can you like put on that playlist I had yesterday': 'run_plan',
  'okay random thing but can you find that pdf with the insurance stuff on my computer': 'find_files', 'how much is a flight to Lisbon next month': 'read_web' };

test('with a game in front, its tools are there for any words about it, and the others for other work', { skip: !ready }, () => {
  assert.deepEqual(PLAYING.filter((said) => !has(choose(said), 'play')), []);
  assert.deepEqual(Object.entries(OTHER).filter(([said, needs]) => !has(choose(said), needs) || choose(said).kinds.includes('games')).map(([said]) => said), []);
  const during = choose('where did I put my resume file', { plays: true });
  assert.ok(has(during, 'find_files') && has(during, 'play'), 'While it plays, the play can still be changed');
});

const words = (...list) => list.map((text, i) => ({ text, x: 400, y: 100 + i * 60, width: 200, height: 30, words: [] }));
// A pretend PC with one window in front.
function pc({ app = 'unheard', title = 'Unheard', controls = [], lines = [], game = false, slow = 0, own = false } = {}) {
  const asked = [], bounds = { x: 0, y: 0, width: 1000, height: 800 }, front = { foreground: '7', process: 70, own: false, here: true, app, title, bounds, display: 'D' };
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields) {
    asked.push(method);
    if (method === 'state') return own ? { foreground: '1', process: 1, own: true, app: 'wormdive', title: '' } : front;
    if (method === 'peek') return { window: '7', process: 70, app, title };
    if (method === 'machine') { if (slow) await new Promise((resolve) => { setTimeout(resolve, slow); }); return { apps: [{ file: app + '.exe', front: true, game, full: true }, { file: 'other.exe', front: false, game: true }] }; }
    if (method === 'controls') return { ...front, controls: controls.map((name, i) => ({ name, kind: 'button', x: 10, y: 50 + i * 30, width: 80, height: 20, hidden: false })), rest: [], text: '' };
    if (method === 'view') return { inside: bounds, words: lines, sign: 's' };
    return method === 'browsers' ? [] : {};
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D' });
  return { controller, asked, lines, mind: (said = 'do it', more) => controller.gameInMind(said, more) };
}

test('a game that was never played counts as soon as it is in front', async () => {
  assert.equal(await pc({ game: true }).mind(), true, 'Windows knows it');
  for (const lines of [['Play', 'Options', 'Quit'], ['Press any button'], ['Training', 'Versus', 'Settings'], ['Neues Spiel', 'Optionen', 'Beenden'], ['Select your character', 'Ready'], ['Single Player', 'Multiplayer', 'Credits']])
    assert.equal(await pc({ lines: words(...lines) }).mind(), true, lines.join());
});

test('an ordinary app, a video, and a page are no game', async () => {
  for (const one of [{}, { lines: words('File', 'Edit', 'View', 'Play', 'Options', 'Quit') }, { lines: words('Play', 'Settings') }, { lines: words('And then I told him to start', 'the engine') }, { app: 'chrome', title: 'Game reviews', game: true },
    { controls: ['Play', 'Options', 'Quit', 'Save', 'New game', 'Training', 'Search', 'Close'], lines: words('Play', 'Options', 'Quit') }]) assert.equal(await pc(one).mind(), false, JSON.stringify(one));
  assert.equal(await pc({ game: true }).mind('open the settings', { opens: true }), false);
  assert.equal(await pc({ game: true }).mind('put that into a file'), false);
  assert.equal(await pc({ game: true }).mind('look at the list of commands'), true);
});

test('a window is looked at once, and one that still loads is looked at again', async () => {
  const known = pc({ game: true });
  await known.mind(); await known.mind();
  assert.equal(known.asked.filter((method) => method === 'machine').length, 1);
  const loading = pc();
  assert.equal(await loading.mind(), false);
  loading.lines.push(...words('New game', 'Options'));
  assert.equal(await loading.mind(), false);
  loading.controller.gameSeen.time -= 30_000;
  assert.equal(await loading.mind(), true);
});

test('a request does not wait long for that', async () => {
  const slow = pc({ game: true, slow: 1500 }), began = Date.now();
  assert.equal(await slow.mind(), false);
  assert.ok(Date.now() - began < 1400);
  await new Promise((resolve) => { setTimeout(resolve, 900); });
  assert.equal(await slow.mind(), true);
});

test('the game behind the window in which the user types counts', async () => {
  assert.equal(await pc({ game: true, own: true }).mind(), true);
  assert.equal(await pc({ own: true }).mind(), false);
});

test('words about the game are not carried out as something else, and words about the PC are at once', { skip: !ready }, async () => {
  const taken = async (said, one, guessed = null) => {
    const { controller, asked } = pc(one);
    Object.assign(controller.plan, { meaning, installed: [{ name: 'Discord' }, { name: 'Calculator' }] });
    const steps = parseCommand(guessed ?? said);
    assert.ok(steps, said);
    // While somebody talks or types, the window is looked at already.
    await controller.lookAhead();
    asked.length = 0;
    return [await controller.meantForGame(said, steps, { guessed: !!guessed }), asked.length];
  };
  const game = { game: true };
  for (const [said, deed] of [['let’s do some training', 'watch me do a task'], ['start it up', 'go to the top of the page'], ['be more aggressive', 'turn the volume down'], ['stop standing still', 'take a screenshot']]) {
    assert.equal((await taken(said, game, deed))[0], true, said);
    assert.equal((await taken(said, {}, deed))[0], false, said + ', with no game');
  }
  for (const said of ['press start already', 'reload', 'go back', 'open the door', 'close the menu', 'close it', 'close that', 'go to the top']) assert.equal((await taken(said, game))[0], true, said);
  for (const said of ['turn it up', 'volume up', 'open Discord', 'open the calculator', 'press space', 'take a screenshot', 'mute', 'close the window', 'set a timer for ten minutes']) assert.deepEqual(await taken(said, game), [false, 0], said);
  assert.equal((await taken('can you put some music on', game, 'play'))[0], false);
});
