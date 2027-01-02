const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GameNotes, hintsFrom, rotation, whenOf } = require('../src/game-notes.cjs');
const { gameKey } = require('../src/protocol.cjs');

const fileFor = (t) => { const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-notes-')); t.after(() => fs.rmSync(folder, { recursive: true, force: true })); return path.join(folder, 'deep', 'game-notes.json'); };
const at = (text, x, y, width = text.length * 8) => ({ text, x, y, width, height: 20 });
const row = (words, y = 900, x = 300, step = 60) => words.map((word, i) => at(word, x + i * step, y));
// “Q: Dash” for each, with menu behind what belongs to a menu
const seen = (...lines) => hintsFrom(lines.map((line, i) => typeof line === 'string' ? at(line, 50, 40 + i * 300) : line)).map(({ keys, does, when }) => keys + (does ? ': ' + does : '') + (when ? ' menu' : '')).sort();
const same = (found, ...wanted) => assert.deepEqual(found, wanted.sort());
const WASD = ['W: move up', 'A: move left', 'S: move down', 'D: move right'];

test('Keys are read from any way a game writes them', () => {
  for (const [line, ...wanted] of [
    ['Q Dash', 'Q: Dash'], ['[E] Heal', 'E: Heal'], ['Press R to reload', 'R: reload'], ['Again (R)', 'R: Again menu'], ['LMB Light attack', 'LeftMouse: Light attack'], ['Right Click: Heavy', 'RightMouse: Heavy'],
    ['WASD move', ...WASD], ['W A S D', ...WASD], ['ZQSD: déplacement', 'Z: move up', 'Q: move left', 'S: move down', 'D: move right'], ['Arrow keys: steer', 'Up: move up', 'Left: move left', 'Down: move down', 'Right: move right'],
    ['Space - jump', 'Space: jump'], ['Hold Shift to sprint', 'Shift: sprint'], ['Hold Shift + W to climb', 'Shift+W: climb'], ['Q: Dash  E: Heal  Space: Jump', 'Q: Dash', 'E: Heal', 'Space: Jump'], ['[Q] Flurp [E] Blam', 'Q: Flurp', 'E: Blam'],
    ['Flurp [E]', 'E: Flurp'], ['Press Q to dash or E to heal', 'Q: dash', 'E: heal'], ['Press Q or E to rotate', 'Q: rotate', 'E: rotate'], ['Press 1-3 to use items', '1: use items', '2: use items', '3: use items'], ['Q Dash E Heal R Smoke', 'Q: Dash', 'E: Heal', 'R: Smoke'],
    ['Jump: Space', 'Space: Jump'], ['Reload R', 'R: Reload'], ['Inventory: I', 'I: Inventory menu'], ['Press ESC to quit', 'Escape: quit menu'], ['Click to start', 'LeftMouse: start menu'], ['Press Space', 'Space'],
    // A cooldown changes all the time.
    ['Q Dash 8s', 'Q: Dash'], ['[F] Smoke bomb (3.5)', 'F: Smoke bomb'],
    ['Drücke E, um zu öffnen', 'E: öffnen'], ['E drücken zum Öffnen', 'E: Öffnen'], ['Leertaste: Springen', 'Space: Springen'], ['Strg Ducken', 'Ctrl: Ducken'], ['Pulsa F para abrir', 'F: abrir'], ['Appuyez sur Espace pour sauter', 'Space: sauter'], ['按E键治疗', 'E: 治疗'], ['Eキーで回復', 'E: 回復'], ['Нажмите E чтобы открыть', 'E: открыть'],
  ]) same(seen(line), ...wanted);
  for (const { keys } of hintsFrom([at('LMB Slash', 0, 0), at('[Shift+W] Climb', 0, 300), at('Strg Ducken', 0, 600)])) for (const key of keys.split('+')) assert.ok(gameKey.safeParse(key).success, key);
});

test('Common reading mistakes are understood', () => {
  for (const [line, ...wanted] of [['IE] Heal', 'E: Heal'], ['[EI Heal', 'E: Heal'], ['[E Heal', 'E: Heal'], ['IRI Spin attack', 'R: Spin attack'], ['[l] Inventory', 'I: Inventory menu'], ['[1] Inventory', 'I: Inventory menu'], ['[0] Options', 'O: Options menu'], ['Ctrl Crouch', 'Ctrl: Crouch'], ['CtrI Crouch', 'Ctrl: Crouch']]) same(seen(line), ...wanted);
  same(seen(...row(['l', '2', '3', '4'])), '1', '2', '3', '4');
});

test('Ordinary words on the screen name no key', () => {
  for (const line of ['I run to the shop', 'A dash of salt', 'Press a button', 'PRESS A BUTTON', 'Hit 3 targets', 'Space Invaders', 'Return to base', 'Enter your name', 'Vitamin C', 'Plan B', 'Level 3', 'Heal 5', 'X: 120 Y: 45', 'Potion (3)', 'Ammo [3]', 'Arrows 12', 'Rank: S', 'E-mail us',
    'Shift work pays well', 'The home of champions', 'Left click here', 'Control point captured', 'Push on to the next castle', 'He has 3 lives', '3 Potions', 'A', 'Drive C: full', 'Use a potion to heal', 'Hold on', 'Up next: Boss', 'End of round 3', '']) same(seen(line));
  for (const bad of [undefined, null, 'Q Dash', [null, 3, {}, { text: 5 }, { text: 'Q' }]]) assert.deepEqual(hintsFrom(bad), []);
});

test('Key caps count when several stand together', () => {
  same(seen(...row(['Q', 'E', 'R', 'F'])), 'Q', 'E', 'R', 'F');
  same(seen(...row(['Q', 'E', 'R', 'F']), ...row(['Dash', 'Heal', 'Rage', 'Zorp'], 930)), 'Q: Dash', 'E: Heal', 'R: Rage', 'F: Zorp');
  same(seen(...row(['Dash', 'Heal', 'Rage'], 870), ...row(['Q', 'E', 'R'])), 'Q: Dash', 'E: Heal', 'R: Rage');
  // Cooldowns above them are no names.
  same(seen(...row(['8', '3', '12'], 870), ...row(['Z', 'X', 'C'])), 'Z', 'X', 'C');
  same(seen(at('Q W E R', 300, 900, 200), at('Slash Bolt Heal Ult', 290, 930, 220)), 'Q: Slash', 'W: Bolt', 'E: Heal', 'R: Ult');
  same(seen(at('W', 360, 800), ...row(['A', 'S', 'D'], 840, 320, 40)), ...WASD);
  same(seen(at('Jump', 200, 100), at('Space', 600, 100), at('Sprint', 200, 140), at('Shift', 600, 140), at('Interact', 200, 180), at('E', 600, 180)), 'Space: Jump', 'Shift: Sprint', 'E: Interact');
  // A list with a word that nobody knows
  same(seen(at('Q Wumble', 50, 100), at('E Heal', 50, 130), at('G Smoke', 50, 160)), 'Q: Wumble', 'E: Heal', 'G: Smoke');
});

test('Single letters of something else are no keys', () => {
  same(seen(...row(['W', 'N', 'E'], 20)));
  same(seen(...row(['A', 'B', 'C', 'D'])));
  same(seen(...row(['2', '4', '8', '2'])));
  same(seen(...row(['Q', 'T'])));
  same(seen(at('1', 100, 100), at('Anna', 140, 100), at('2', 100, 130), at('Bob', 140, 130), at('3', 100, 160), at('Carl', 140, 160)));
  same(seen(at('1 Anna', 100, 100), at('2 Bob', 100, 130), at('3 Carl', 100, 160)));
  same(seen(at('A: Paris', 100, 100), at('B: Rome', 100, 130), at('C: Berlin', 100, 160)));
  same(seen(...['CATSHOE', 'MIRPLQZ', 'BNUVKDE', 'OYWGHJX'].flatMap((word, i) => row([...word], 100 + i * 40))));
});

test('A result screen names keys for the menu', () => same(seen('Game Over', '[R] Nuggo'), 'R: Nuggo menu'));

test('When something helps follows from what it is called', () => {
  for (const [when, ...names] of [
    ['close', 'spin attack', 'Shield bash', 'Fire slash', 'Bite', 'Backstab', 'Kopfstoß Angriff', 'golpe fuerte', 'coup de pied'],
    ['far', 'Throw shield', 'poison potion', 'Dash', 'dash in', 'fireball', 'Charged shot', 'Leap', 'Attack from far', 'Zauberspruch', 'lanzar flecha'],
    ['danger', 'dash away', 'dodge roll', 'Block arrows', 'parry', 'Ausweichen', 'Escudo', '回避'],
    ['hurt', 'heal when hurt', 'drink flask', 'Cast heal', 'Poción', 'Medkit', '治疗'],
    ['often', 'Summon wolf', 'Blood rage', 'battle buff', 'Wibble', '', undefined],
  ]) for (const name of names) assert.equal(whenOf(name), when, String(name));
  assert.equal(whenOf('Wibble', () => 'close'), 'close');
  assert.equal(whenOf('Wibble', () => 'nonsense'), 'often');
});

test('Notes are kept, merged, and what the user said counts most', (t) => {
  const file = fileFor(t), notes = new GameNotes(file), front = { app: 'Gloomvault.exe', title: 'Gloomvault - 60 FPS' };
  assert.equal(notes.of(front), null);
  assert.equal(notes.told(front), null);
  notes.learn(front, { goal: 'reach floor 10', how: 'keys', move: { left: ['a'], quick: ['space bar'], up: ['nonsense'] }, controls: [{ keys: 'q', does: 'spin attack', every: 8 }, { keys: 'right mouse' }, { keys: 'W', does: 'move forward' }, { keys: 'blah' }, { keys: 'F', does: '' }], rules: ['Spikes hurt.', 'spikes hurt'] });
  let note = notes.of({ app: 'gloomvault', title: 'Gloomvault - 30 FPS' });
  assert.deepEqual([note.name, note.goal, note.how, note.move, note.rules], ['Gloomvault', 'reach floor 10', 'keys', { left: ['A'], up: ['W'], jump: ['Space'] }, ['spikes hurt']]);
  assert.deepEqual(note.controls, [{ keys: 'Q', does: 'spin attack', every: 8, from: 'ai' }, { keys: 'RightMouse', from: 'ai' }, { keys: 'F', from: 'ai' }]);
  // Nothing new does not lose what is known, and neither does a reading mistake.
  notes.learn(front, { goal: '', controls: [{ keys: 'Q' }] });
  notes.hints(front, [at('Q Spln', 0, 0), at('[F] Lantern', 0, 300)]);
  const control = (keys) => notes.of(front).controls.find((one) => one.keys === keys);
  assert.deepEqual(control('Q'), { keys: 'Q', does: 'spin attack', every: 8, from: 'ai' });
  assert.equal(control('F').does, 'Lantern');
  notes.learn(front, { controls: [{ keys: 'Q', does: 'block' }], goal: 'find the key' }, 'user');
  notes.learn(front, { controls: [{ keys: 'Q', does: 'kick', when: 'close', every: 3 }], goal: 'win' });
  assert.deepEqual([control('Q').does, control('Q').from, control('Q').when, notes.of(front).goal], ['block', 'user', undefined, 'find the key']);
  notes.learn(front, { controls: [{ keys: 'Q', does: 'parry' }] }, 'user');
  assert.equal(control('Q').does, 'parry');
  // The same key in a menu is another entry.
  notes.learn(front, { controls: [{ keys: 'F', does: 'play again' }] });
  assert.equal(notes.of(front).controls.filter(({ keys }) => keys === 'F').length, 2);
  note = notes.of(front);
  assert.deepEqual(new GameNotes(file).of(front), note);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['game-notes.json']);
});

test('Only what the user says about the game is kept', (t) => {
  const notes = new GameNotes(fileFor(t)), front = { app: 'Gloomvault' };
  for (const text of ['stop', 'Okay, go on please!', 'faster faster', 'yes', 'keep going', 'play again', 'weiter', 'mach weiter', 'go left', 'text Anna that I am late', 'my password is hunter two', 'write to me at a@b.example', '', null, 7]) notes.heard(front, text);
  assert.equal(notes.of(front), null);
  for (const text of ['The red barrels explode', 'the red barels explode please', 'you can not stand on the red barrels', 'heal below 30 percent', 'heal below 50 percent', 'Blaue Türen brauchen einen Schlüssel']) notes.heard(front, text);
  assert.deepEqual(notes.of(front).said, ['the red barels explode please', 'you can not stand on the red barrels', 'heal below 50 percent', 'Blaue Türen brauchen einen Schlüssel'], 'The newer one of two that answer the same question holds');
  notes.heard(front, 'x1 y '.repeat(200));
  assert.equal(notes.of(front).said.at(-1).length <= 200, true);
  for (let i = 0; i < 20; i++) notes.heard(front, 'room ' + i + ' has a chest');
  assert.deepEqual([notes.of(front).said.length, notes.of(front).said.at(-1)], [12, 'room 19 has a chest']);
});

test('Everything has a limit, and foreign values do no harm', (t) => {
  const notes = new GameNotes(fileFor(t)), front = { app: 'Gloomvault' }, letters = [...'BCEFGHIJKLMNOPQRTUVXYZ'];
  notes.learn(front, { controls: [{ keys: 'B', does: 'bite' }] }, 'user');
  notes.learn(front, { controls: letters.map((keys) => ({ keys, does: 'thing ' + keys })), rules: Array.from({ length: 30 }, (_, i) => 'rule ' + i), bars: Array.from({ length: 9 }, (_, i) => ({ what: 'bar', x: 0, y: i * 50, toX: 100, toY: i * 50 + 20, better: 'more' })) });
  const note = notes.of(front);
  assert.deepEqual([note.controls.length, note.rules.length, note.bars.length], [20, 12, 5]);
  assert.equal(note.controls.find(({ keys }) => keys === 'B').does, 'bite');
  for (const bad of [null, undefined, 5, 'x', [], { controls: 'Q', move: 7, bars: [null, { x: 'a' }, { x: 5, y: 5, toX: 2, toY: 9 }], rules: [{}], goal: {}, how: 'magic' }, { controls: [null, 3, { keys: {} }, { keys: ['ctrl', 'c'], does: 9, every: -2, when: 'x' }] }]) { notes.learn(front, bad); notes.learn(bad, { goal: 'x' }); notes.hints(front, bad); notes.told(bad); }
  for (let i = 0; i < 90; i++) notes.learn({ app: 'game' + i }, { goal: 'win' });
  assert.equal(notes.items.length, 80);
  assert.equal(notes.items[0].name, 'game89');
});

test('A damaged or changed file is no obstacle', (t) => {
  const file = fileFor(t);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const text of ['{ broken', 'null', '"x"', '[null, 5, {"id":"a"}, {"id":1}]']) { fs.writeFileSync(file, text); assert.deepEqual(new GameNotes(file).items, []); }
  fs.writeFileSync(file, JSON.stringify([{ id: 1, game: 'a', controls: { keys: 'Q' }, move: [], rules: 'one', extra: 1 }, { id: 1, game: 'b' }, { id: 2, game: 'a' }]));
  const notes = new GameNotes(file);
  assert.deepEqual([notes.items.length, notes.items[0].controls, notes.items[0].rules, notes.items[0].extra], [1, [{ keys: 'Q', from: 'ai' }], ['one'], undefined]);
});

test('The AI gets it short', (t) => {
  const notes = new GameNotes(fileFor(t)), front = { app: 'Gloomvault' };
  notes.learn(front, { move: { left: ['A'], jump: ['Space'] }, controls: [{ keys: 'Q', does: 'spin attack', when: 'close', every: 8 }, { keys: 'F' }, { keys: 'G' }] });
  assert.deepEqual(notes.told(front), { move: 'left A, jump Space', controls: ['Q: spin attack (close, every 8 s)', 'F, G: not known what it does'] });
});

test('Many games under one program are kept apart', (t) => {
  const notes = new GameNotes(fileFor(t)), plain = { app: 'Arcadebox.exe', title: 'Arcadebox' }, named = (name) => ({ app: 'Arcadebox/' + name, title: name });
  notes.learn(named('Pirate Bay Duel'), { controls: [{ keys: 'Q', does: 'parry' }] }, 'user');
  notes.learn(named('Moon Farm'), { goal: 'grow' });
  assert.deepEqual(notes.namesIn(plain), ['Moon Farm', 'Pirate Bay Duel']);
  assert.deepEqual(notes.namesIn({ app: 'Arcade' }), []);
  assert.equal(notes.of(plain), null);
  notes.learn(plain, { goal: 'sink ships', controls: [{ keys: 'Q', does: 'kick' }, { keys: 'E', does: 'cannon' }] });
  notes.heard(plain, 'the black ship is the boss');
  const moved = notes.moveTo(plain, named('Pirate Bay Duel'));
  assert.deepEqual([moved.name, moved.goal, moved.said, moved.controls.map(({ keys, does }) => keys + ' ' + does)], ['Pirate Bay Duel', 'sink ships', ['the black ship is the boss'], ['Q parry', 'E cannon']]);
  assert.equal(notes.of(plain), null);
  notes.learn(plain, { goal: 'hop' });
  assert.equal(notes.moveTo(plain, named('Frog Road')).name, 'Frog Road');
  assert.equal(new Set(notes.items.map(({ id }) => id)).size, 3);
  assert.equal(notes.moveTo(plain, named('Nothing Yet')), null);
});

test('While playing, only what is safe is pressed', (t) => {
  const notes = new GameNotes(fileFor(t)), front = { app: 'Gloomvault' };
  notes.learn(front, { move: { left: ['A'], right: ['D'] }, controls: [{ keys: 'Q', does: 'spin attack', every: 8 }, { keys: 'J J K' }, { keys: 'Space', does: 'jump' }, { keys: 'R', does: 'reload' }, { keys: 'E', does: 'heal' }, { keys: 'T', does: 'chat' }, { keys: 'G', does: 'drop item' }, { keys: 'B', does: 'open shop' }, { keys: 'Esc' },
    { keys: 'Enter' }, { keys: 'Tab', does: 'parry' }, { keys: 'Alt+F4' }, { keys: 'A', does: 'dodge' }, { keys: 'M', does: 'map' }, { keys: '1', does: 'smite', when: 'far' }] });
  const { keys, abilities } = rotation(notes.of(front));
  assert.deepEqual(keys, { left: ['A'], right: ['D'], quick: ['Space'], reload: ['R'] });
  assert.deepEqual(abilities, [{ keys: 'Q', does: 'spin attack', when: 'close', every: 8 }, { keys: 'J J K', when: 'often' }, { keys: 'E', does: 'heal', when: 'hurt' }, { keys: 'Tab', does: 'parry', when: 'danger' }, { keys: '1', does: 'smite', when: 'far' }]);
  assert.deepEqual(rotation(null), { keys: {}, abilities: [] });
});

test('The page can take out one entry, a game, or all', (t) => {
  const file = fileFor(t), notes = new GameNotes(file), front = { app: 'Gloomvault' };
  notes.learn(front, { goal: 'win', move: { left: ['A'] }, controls: [{ keys: 'R', does: 'rage' }, { keys: 'R', does: 'retry' }], bars: [{ what: 'own health', x: 1, y: 1, toX: 90, toY: 9, better: 'more' }], rules: ['Spikes hurt'], said: ['bats are fast'] });
  const [{ id, name, parts }] = notes.list();
  assert.deepEqual([name, parts.length], ['Gloomvault', 7]);
  const menu = parts.find(({ when }) => when === 'menu');
  notes.removePart(id, menu.part, menu.value);
  assert.deepEqual(notes.of(front).controls.map(({ does }) => does), ['rage']);
  notes.removePart(id, 'id', '1');
  for (const { part, value } of parts) notes.removePart(id, part, value);
  assert.deepEqual(new GameNotes(file).list()[0].parts, []);
  assert.equal(notes.told(front), null);
  notes.remove(id);
  notes.learn(front, { goal: 'win' });
  notes.clear();
  assert.deepEqual(new GameNotes(file).items, []);
});

test('a note with attack keys saved as jump keys, or with a whole remark as the meaning of a key, is put right', (t) => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { GameNotes } = require('../src/game-notes.cjs');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-note-')), file = path.join(folder, 'n.json');
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const note = { id: 1, game: 'a/fight', name: 'Fight', move: { left: ['Left'], jump: ['X', 'C'] }, controls: [{ keys: 'X', from: 'ai' }, { keys: 'I', does: 'Okay, perfect. So now what I want you to do is', from: 'user' }], rules: [], said: [], byUser: [] };
  fs.writeFileSync(file, JSON.stringify([note, { ...note, id: 2, game: 'a/other', move: { jump: ['Space', 'C'] } }]));
  const [one, two] = new GameNotes(file).items;
  assert.deepEqual([one.move.jump, one.move.left, one.controls.map(({ keys }) => keys), two.move.jump], [undefined, ['Left'], ['X'], ['Space', 'C']]);
});

test('what the user explained about a key at length is still there after a restart', (t) => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { GameNotes } = require('../src/game-notes.cjs');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-note-')), file = path.join(folder, 'n.json'), front = { app: 'C:\\games\\fight.exe', title: 'Fight' };
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  new GameNotes(file).learn(front, { controls: [{ keys: 'Q', does: 'it is my shield and I use it when he hits me hard' }] }, 'user');
  assert.match(new GameNotes(file).of(front).controls.find(({ keys }) => keys === 'Q').does, /shield/);
});

test('what is only true at the moment is no rule, and the same rule in other words takes the place of the older one', (t) => {
  const file = fileFor(t), front = { app: 'Gloomvault' }, rulesOf = (...rules) => { const notes = new GameNotes(fileFor(t)); for (const one of rules) notes.learn(front, { rules: [one] }); return notes.of(front)?.rules ?? []; };
  const passing = ['Currently in the lobby, not fighting.', 'Health is low, prioritize survival.', 'This is the lobby, not a match.', 'Continue as the knight.', 'Now in wave 3.', 'Start a fresh run.', 'We are still in the main menu.', 'The game is paused.', 'Keep going.', 'The player is waiting for a match right now.', 'Our HP is at 20.', 'The screen shows the title screen.'];
  for (const one of passing) assert.deepEqual(rulesOf(one), [], one);
  const lasting = ['When health is low, drink a potion.', 'Keep away from the edge.', 'The lobby has a door that starts a match.', 'Start a new round by pressing Enter.', 'Health refills between rounds.', 'This is a fight on a platform.', 'Spikes hurt.', 'Press R to restart.', 'It is over when the timer ends, if nobody won.'];
  for (const one of lasting) assert.deepEqual(rulesOf(one), [one], one);
  const keys = ['Controls: A and D move, W jumps, X attacks, C is special.', 'The keys are A/D to move, W to jump, X to attack, C for special.', 'Use A, D to move, W to jump, X to attack and C for special.'];
  assert.deepEqual(rulesOf(...keys), [keys[2]]);
  for (const two of [['Red coins give points.', 'Blue coins give points.'], ['Q does a heavy attack.', 'E does a heavy attack.'], ['The boss has 3 lives.', 'The boss has 5 lives.'], ['Touch the green doors.', 'Never touch the green doors.'], ['Stay on the left side of the bridge.', 'Stay on the right side of the bridge.']]) assert.deepEqual(rulesOf(...two), two);
  // An older file is put right when it is read, and what the user said stays as it is.
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify([{ id: 1, format: 2, game: 'gloomvault', name: 'Gloomvault', rules: [passing[0], keys[0], 'Spikes hurt.', passing[2], keys[1], keys[2]], said: ['health is low so be careful'] }]));
  const [old] = new GameNotes(file).items;
  assert.deepEqual([old.rules, old.said], [['Spikes hurt.', keys[2]], ['health is low so be careful']]);
});

test('Words of a menu are not pressed in a fight, and what names an ability still is', (t) => {
  const notes = new GameNotes(fileFor(t)), of = (app) => rotation(notes.of({ app })).abilities.map(({ keys, when }) => keys + ' ' + when);
  // Only a menu was read so far. The same key opens something there, so it is no ability here either.
  notes.learn({ app: 'Mudfort' }, { controls: [{ keys: 'O', does: 'resume' }, { keys: 'O', does: 'send a sticker' }, { keys: 'N', does: 'champion' }, { keys: 'Q', does: 'spin attack' }] }, 'screen');
  assert.deepEqual(of('Mudfort'), ['Q close', 'N learn']);
  // Once it is known with what to fight, nothing is tried any more that only a page has named.
  notes.learn({ app: 'Mudfort' }, { controls: [{ keys: 'X', does: 'heavy attack' }] }, 'ai');
  notes.learn({ app: 'Mudfort' }, { controls: [{ keys: 'F', does: 'dash' }] }, 'screen');
  assert.deepEqual(of('Mudfort'), ['Q close', 'X close', 'F far']);
  // What the AI or the user has named is used all the same.
  notes.learn({ app: 'Mudfort' }, { controls: [{ keys: 'N', does: 'champion' }] }, 'user');
  assert.ok(of('Mudfort').some((one) => one.startsWith('N ')));
});

test('What was measured with wrong counts is taken out once, and what is measured since then stays', (t) => {
  const file = fileFor(t), front = { app: 'mudfort' }, measured = { uses: 20, ahead: 0, up: 0, hits: 15 };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify([{ id: 1, format: 2, game: 'mudfort', name: 'Mudfort', goal: 'win', move: { jump: ['J', 'K'] }, said: ['the red one is me'], never: ['P'], byUser: [], controls: [{ keys: 'X', does: 'kick', from: 'ai', measured }, { keys: 'C', does: 'hits', from: 'seen', measured }, { keys: 'V', does: 'jumps up', from: 'seen', measured: { uses: 9, ahead: 0, up: 2 } }] }]));
  const notes = new GameNotes(file), note = notes.of(front);
  assert.deepEqual(note.controls, [{ keys: 'X', does: 'kick', from: 'ai' }, { keys: 'V', does: 'jumps up', from: 'seen' }]);
  assert.deepEqual([note.goal, note.said, note.never, note.move.jump], ['win', ['the red one is me'], ['P'], ['J', 'K']]);
  notes.saw(front, [{ keys: 'X', uses: 8, ahead: 0, up: 0, hits: 3 }], 'one');
  assert.equal(new GameNotes(file).of(front).controls[0].measured.hits, 3);
});
