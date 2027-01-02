const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { GameNotes } = require('../src/game-notes.cjs');
const { parseCommand } = require('../src/local-commands.cjs');

// A pretend PC with one window in front. What it shows can be changed.
function pc(shows = {}) {
  const asked = [], bounds = { x: 0, y: 0, width: 1000, height: 800 }, now = { app: 'unheard', title: 'Unheard', window: '7', names: [], lines: [], listed: false, slow: 0, ...shows };
  const front = () => ({ foreground: now.window, process: 70, own: false, here: true, app: now.app, title: now.title, bounds, display: 'D' });
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method) {
    asked.push(method);
    if (method === 'state') return front();
    if (method === 'peek') return { window: now.window, process: 70, app: now.app, title: now.title };
    if (method === 'machine') { if (now.slow) await new Promise((resolve) => { setTimeout(resolve, now.slow); }); return { apps: [{ file: now.app + '.exe', front: true, game: now.listed }] }; }
    if (method === 'controls') return { ...front(), controls: now.names.map((name, i) => ({ name, kind: 'button', x: 10, y: 50 + i * 30, width: 80, height: 20, hidden: false })), rest: [], text: '' };
    if (method === 'view') return { inside: bounds, words: now.lines.map((text, i) => ({ text, x: 400, y: 20 + i * 40, width: 200, height: 30, words: [] })), sign: 's' };
    return method === 'browsers' ? [] : {};
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D' });
  return { controller, asked, now, mind: (said = 'do it') => controller.gameInMind(said), plainly: (said) => controller.meantForGame(said, parseCommand(said)) };
}
const BUTTONS = ['Home', 'Insert', 'Layout', 'Review', 'Share', 'Comments', 'Zoom', 'Close'];

const GAMES = {
  'a menu': { lines: ['Play', 'Options', 'Quit'] }, 'a title screen': { lines: ['Moss Valley', 'Press any button'] }, 'a title screen with the maker below': { lines: ['Moss Valley', 'Press Start', '© 2031 Pebble Works', 'v1.2'] },
  'modes': { lines: ['Training', 'Versus', 'Settings'] }, 'players': { lines: ['Single Player', 'Multiplayer', 'Credits'] }, 'a choice': { lines: ['Select your character', 'Ready'] }, 'German': { lines: ['Neues Spiel', 'Optionen', 'Beenden'] }, 'Spanish': { lines: ['Nueva partida', 'Opciones', 'Salir'] },
  'a long menu': { lines: ['Continue', 'New Game', 'Load Game', 'Settings', 'Extras', 'Exit'] }, 'a round': { lines: ['Round 2', 'HP 80/100', 'Time 1:30'] }, 'points and lives': { lines: ['Score 1200', 'Lives 3', 'Level 2'] }, 'the end of a round': { lines: ['Game Over', 'Score 300', 'Retry', 'Quit'] },
  'full screen and in the list, without words': { listed: true }, 'in the list, with a few buttons of its window': { listed: true, names: ['Minimize', 'Maximize', 'Close'] }, 'in a page': { app: 'chrome', title: 'Moss Valley', lines: ['New Game', 'Continue', 'Options'] },
};
const OTHERS = {
  'a slide': { title: 'Slide show', lines: ['Training', 'January 2031'] }, 'a slide with one word': { lines: ['Practice'] }, 'a slide with a list': { lines: ['Practice', 'Options for the team', 'Questions'] }, 'a film': { title: 'film.mkv', lines: ['Level 3'] }, 'subtitles': { lines: ['Solo'] },
  'a film with an end': { lines: ['You won', 'Time 3:20'] }, 'a course on another PC': { lines: ['Training', 'Settings', 'Course', 'Reports', 'People'] }, 'a shared screen': { lines: ['Training', 'Agenda', 'Questions'] }, 'a player': { lines: ['Play', 'Settings'] },
  'a setup on another PC': { lines: ['Press any key to continue'] }, 'a start of a PC': { lines: ['Press Enter to boot', 'Options'] }, 'an editor': { lines: ['File', 'Edit', 'View', 'Play', 'Options', 'Quit'] }, 'a tool to make games that is in the list': { listed: true, names: BUTTONS }, 'an office app': { names: BUTTONS },
  'a page about games': { app: 'chrome', title: 'Game reviews', listed: true, names: BUTTONS }, 'a settings page with keys': { title: 'Keyboard', names: ['Controls', 'Keyboard', 'Mouse', 'Shortcuts', 'Language', 'Reset', 'Close'] },
  'a long scan with a chapter': { lines: ['Training', 'Practice', 'Settings', ...Array.from({ length: 14 }, (_, i) => 'Some words of line ' + 'abcdefghijklmn'[i])] },
};

test('a new game is found by its menu, its rounds, or the list of Windows', async () => {
  const missed = [];
  for (const [name, shows] of Object.entries(GAMES)) if (!await pc(shows).mind()) missed.push(name);
  assert.deepEqual(missed, []);
});

test('slides, films, courses, and tools are no game', async () => {
  const taken = [];
  for (const [name, shows] of Object.entries(OTHERS)) if (await pc(shows).mind()) taken.push(name);
  assert.deepEqual(taken, []);
});

test('a window that looked like a game for a moment is looked at again', async () => {
  const film = pc({ title: 'evening.mkv', lines: ['New Game', 'Options'] });
  assert.equal(await film.mind(), true);
  film.now.lines = ['And then they went home'];
  assert.equal(await film.mind(), true, 'Not at every request');
  film.controller.gameSeen.time -= 200_000;
  assert.equal(await film.mind(), false);
  const next = pc({ title: 'one.mkv', lines: ['New Game', 'Options'] });
  await next.mind();
  Object.assign(next.now, { title: 'two.mkv', lines: ['Some words'] });
  assert.equal(await next.mind(), false, 'Another film in the same window');
});

test('a count in the title is no new window', async () => {
  const game = pc({ title: 'Moss Valley (60 fps)', listed: true });
  await game.mind();
  game.now.title = 'Moss Valley (58 fps)';
  game.asked.length = 0;
  assert.equal(await game.mind(), true);
  assert.deepEqual(game.asked, ['state']);
});

const PLAIN = ['scroll down', 'go back', 'copy that', 'paste it', 'save it', 'undo', 'redo', 'zoom in', 'select all', 'refresh', 'go to the top'];
test('plain commands for an ordinary app are carried out at once, also right after a game', async () => {
  const office = pc({ app: 'letters', title: 'Letter', names: BUTTONS, slow: 2000 });
  Object.assign(office.controller, { playedAt: Date.now() - 60_000, playedIn: '9|moss' });
  // The words themselves are read once before, because that loads its rules.
  for (const said of PLAIN) parseCommand(said);
  const began = performance.now();
  for (const said of PLAIN) assert.equal(await office.plainly(said), false, said);
  assert.ok(performance.now() - began < 300);
  assert.ok(!office.asked.some((method) => ['machine', 'controls', 'view'].includes(method)), 'Nothing is looked at for them');
});

test('the same commands right after a round belong to the game while it is in front', async () => {
  const game = pc({ app: 'moss', title: 'Moss Valley' });
  Object.assign(game.controller, { playedAt: Date.now() - 60_000, playedIn: '7|moss' });
  assert.equal(await game.plainly('go back'), true);
  Object.assign(game.now, { app: 'letters', window: '8' });
  assert.equal(await game.plainly('go back'), false);
  // In a browser it is the page that counts.
  const page = pc({ app: 'chrome', title: 'Moss Valley - Google Chrome', names: BUTTONS }), { controller } = page;
  Object.assign(controller, { playedAt: Date.now() - 60_000, playedIn: controller.gameKey(await controller.behindOwn()) });
  assert.equal(await page.mind(), true);
  page.now.title = 'Inbox - Google Chrome';
  assert.equal(await page.mind(), false);
});

test('a look that was begun while the user talked serves the command', async () => {
  const game = pc({ listed: true });
  await game.controller.lookAhead();
  game.asked.length = 0;
  assert.equal(await game.plainly('go back'), true);
  assert.deepEqual(game.asked, ['state']);
});

test('two that ask at the same time share one look', async () => {
  const slow = pc({ listed: true, slow: 1500 }), began = Date.now();
  assert.equal(await slow.mind(), false);
  assert.equal(await slow.mind(), false);
  assert.ok(Date.now() - began < 1400, 'The second one does not wait once more');
  assert.equal(slow.asked.filter((method) => method === 'machine').length, 1);
  await new Promise((resolve) => { setTimeout(resolve, 800); });
  assert.equal(await slow.mind(), true);
});

test('the keys of an ordinary app make no game of it', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-keys-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const opened = async (shows, kinds = ['games']) => {
    const one = pc(shows), session = { kinds, abort: new AbortController() };
    one.controller.notes = new GameNotes(path.join(folder, Math.random() + '.json'));
    await one.controller.sawKeys(session, 'Keyboard shortcuts');
    return { ...one, notes: one.controller.notes.items };
  };
  const office = ['Ctrl+B: Bold text', 'Ctrl+K: Insert link', 'F2: Edit cell', 'Ctrl+X: Cut'];
  for (const shows of [{ app: 'sheets', names: BUTTONS, lines: office }, { app: 'sheets', lines: office }]) {
    const sheet = await opened(shows);
    assert.deepEqual(sheet.notes, []);
    assert.equal(await sheet.mind('make it bold'), false);
  }
  assert.deepEqual((await opened({ app: 'sheets', lines: office }, [])).asked, ['state']);
  assert.ok((await opened({ app: 'moss', lines: ['Z: Dodge', 'C: Kick', 'E: Interact'] })).notes[0]?.controls.length > 1, 'A game that was opened a moment ago');
  assert.ok((await opened({ app: 'moss', listed: true, lines: ['E: Interact', 'F: Torch'] })).notes[0]?.controls.length);
});
