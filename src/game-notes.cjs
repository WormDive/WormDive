const fs = require('node:fs');
const path = require('node:path');
const { gameOf } = require('./game-setups.cjs');
const { hintsFrom, keyName, windowsKey, keysOf, helpsWhen, inMenu, canHarm, jumps, reloads, known, fold } = require('./screen-keys.cjs');

// What is known about a game, so that nobody has to say it twice: its goal, its keys and what they do, its bars, its rules, and what the user said
// about it. Any of it can come from the screen, from the AI, or from the user, and what the user said counts most.
const MOST = { games: 80, controls: 20, bars: 5, rules: 12, said: 12 };
const WAYS = ['left', 'right', 'up', 'down', 'jump', 'reload'], HOW = ['camera', 'cursor', 'keys'], WHEN = ['close', 'far', 'danger', 'hurt', 'often', 'menu'], BETTER = ['more', 'less', 'neither'];
const RANK = { screen: 0, ai: 1, user: 2 };

const short = (text, most) => typeof text === 'string' || typeof text === 'number' ? String(text).replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, most).trim() : '';
const listOf = (value) => Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
const today = () => new Date().toISOString().slice(0, 10);

// Two entries for one key: what it does in the game, and what it does in a menu.
const inMenus = ({ when }) => when === 'menu';
const placeOf = (keys) => keys.toLowerCase().split(' ').map((one) => one.split('+').sort().join('+')).join(' ');
const sameControl = (a, b) => inMenus(a) === inMenus(b) && placeOf(a.keys) === placeOf(b.keys);

function controlOf(given, from) {
  const keys = keysOf(given?.keys), does = short(given?.does, 80), every = Number(given?.every);
  if (!keys) return null;
  const when = WHEN.includes(given.when) ? given.when : inMenu(does) ? 'menu' : undefined;
  return { keys, ...(does && { does }), ...(when && { when }), ...(every > 0 && every <= 3600 && { every: Math.round(every * 10) / 10 }), from };
}

// “W: move forward” belongs to the keys that walk.
const WALKS = /^(?:(?:move|walk|run|go|steer|turn|strafe|step)\s+)?(left|right|up|down|forwards?|backwards?|back)$/;
const TOWARD = { forward: 'up', forwards: 'up', back: 'down', backward: 'down', backwards: 'down' };
function wayOf({ keys, does, when }) {
  const way = !when && !/[+ :]/.test(keys) && WALKS.exec(fold(does ?? '').trim())?.[1];
  return way ? TOWARD[way] ?? way : null;
}

function barOf(given) {
  const box = ['x', 'y', 'toX', 'toY'].map((side) => Math.round(Number(given?.[side] ?? NaN)));
  if (!box.every((one) => one >= 0 && one <= 1000) || box[2] <= box[0] || box[3] <= box[1]) return null;
  return { what: short(given.what, 40) || 'bar', x: box[0], y: box[1], toX: box[2], toY: box[3], better: BETTER.includes(given.better) ? given.better : 'neither' };
}
const sameBar = (a, b) => a.what !== 'bar' && a.what.toLowerCase() === b.what.toLowerCase() || ['x', 'y', 'toX', 'toY'].every((side) => Math.abs(a[side] - b[side]) <= 15);

// Words that change nothing about what a sentence says
const FILLERS = new Set('a an the please ok okay so well just now then like really also you your can could should i it is and hey no yes yeah to'.split(' '));
const wordsOf = (text) => fold(text).replace(/n['’]t\b/g, ' not').match(/[\p{L}\p{N}]+/gu) ?? [];
function oneLetterOff(a, b) {
  if (a.length < 5 || Math.abs(a.length - b.length) > 1 || /\d/.test(a + b)) return false;
  let at = 0;
  while (at < a.length && a[at] === b[at]) at++;
  return a.slice(at + 1) === b.slice(at + 1) || a.slice(at) === b.slice(at + 1) || a.slice(at + 1) === b.slice(at);
}
// The same sentence again, with other small words or a mistake of the speech recognition. A number or a “not” makes it another one.
function sameSaying(one, other) {
  const [a, b] = [one, other].map((text) => { const all = wordsOf(text), rest = all.filter((word) => !FILLERS.has(word)); return rest.length ? rest : all; });
  return a.length === b.length && a.every((word, i) => word === b[i] || oneLetterOff(word, b[i]));
}
const added = (list, text, most) => [...list.filter((one) => !sameSaying(one, text)), text].slice(-most);

// Said to steer, and over with that. Only when nothing else is said.
const STEERING = new Set(('stop halt wait pause resume continue go on keep going carry play playing start begin again retry restart round next one more another new game faster slower quick quicker quickly hurry up slow down speed '
  + 'yes yeah yep yup no nope nah ok okay sure fine right alright please thanks thank you good great nice cool perfect awesome well done job better bad wow lol oh hey hi hello come let lets s us do it that this is the a an and i me my now just then there here '
  + 'left back forward forwards move attack fight shoot fire jump run try focus careful watch out win quit exit enough done cancel never mind worm wormdive dive '
  + 'stopp halt warte pausiere weiter mach los schneller langsamer ja nein gut super danke bitte nochmal noch mal eine runde spiel spiele aufhoren hor auf '
  + 'para espera pausa sigue continua vamos rapido mas lento si bien gracias por favor otra vez juega arrete attends continue vite plus lentement oui non bien merci encore une fois joue').split(' '));
// Meant for something else than the game, or nothing to be kept.
const ELSEWHERE = /^(?:(?:hey|ok|okay|please|can you|could you|also|and|then)\s+)*(?:send|text|message|email|e-mail|mail|call|dm|write|reply|answer|remind|open|close|google|search|look up|order|buy|download|install|turn (?:on|off|up|down)|set (?:the|a) (?:volume|timer|alarm|brightness)|play (?:some |the )?(?:music|song)|what time|what s the (?:time|weather|date))\b/;
const PRIVATE = /\S@\S+\.\S|https?:|www\.|\b(?:password|passwort|contrase|mot de passe|pin code|api key|credit card|kreditkarte)|\d[\d -]{8,}\d/i;
function aboutGame(text) {
  const all = wordsOf(text);
  // One word alone steers, in any language.
  return all.length > 1 && !all.every((word) => STEERING.has(word)) && !ELSEWHERE.test(all.join(' ')) && !PRIVATE.test(text);
}

// A browser shows the page. Otherwise it is the program, or the game in it that somebody has named: “program/game”.
function nameOf(game, { app, title }) {
  if (!game.includes('/')) return short(app, 80).replace(/\.exe$/i, '');
  return short(title, 200).replace(/\s[-–—|]\s(?:google chrome|microsoft.? edge|mozilla firefox|brave|opera|vivaldi)[^-–—|]*$/i, '').slice(0, 80).trim() || game.slice(game.indexOf('/') + 1, 81);
}
const keyOf = (front) => { const game = front && typeof front === 'object' ? gameOf(front) : ''; return game.endsWith('/') ? '' : game.slice(0, 300); };
const empty = (game, name) => ({ id: 0, game, name, goal: '', how: undefined, move: {}, controls: [], bars: [], rules: [], said: [], byUser: [], when: today() });

// The more certain first when there are too many: what the user said, then the AI, then what the screen shows with a meaning.
function fewest(controls) {
  if (controls.length <= MOST.controls) return controls;
  const worth = (one, i) => RANK[one.from] * 1000 + (one.does ? 500 : 0) + i, kept = new Set(controls.map((one, i) => [one, worth(one, i)]).sort(([, a], [, b]) => b - a).slice(0, MOST.controls).map(([one]) => one));
  return controls.filter((one) => kept.has(one));
}

function withControl(controls, made) {
  const at = controls.findIndex((one) => sameControl(one, made)), had = controls[at];
  if (!had) return [...controls, made];
  const again = fold(had.does ?? '') === fold(made.does ?? ''), over = made.does && !again && (!had.does || RANK[made.from] > RANK[had.from] || made.from === had.from && (made.from !== 'screen' || !known(had.does) && known(made.does)));
  let now;
  // Another meaning brings its own time to use it.
  if (over) now = had.does ? made : { ...had, ...made };
  // A reading mistake or a guess does not replace what is known better. It only fills in what is missing.
  else if (made.does && !again || RANK[made.from] < RANK[had.from]) now = made.does && !again ? had : { ...made, ...had };
  else now = { ...had, ...made, ...(!made.does && { from: had.from }) };
  return controls.map((one, i) => i === at ? now : one);
}

// A note with more in it. from: who says it.
function merged(note, part, from) {
  const made = { ...note, move: { ...note.move }, byUser: [...note.byUser] }, mine = (name) => from === 'user' || !note.byUser.includes(name);
  const told = (name) => { if (from === 'user' && !made.byUser.includes(name)) made.byUser.push(name); };
  for (const [name, most] of [['name', 80], ['goal', 300]]) { const text = short(part?.[name], most); if (text && mine(name) && (from !== 'screen' || !note[name])) { made[name] = text; told(name); } }
  if (HOW.includes(part?.how) && mine('how')) { made.how = part.how; told('how'); }
  const walk = (way, keys) => {
    const list = [...new Set(listOf(keys).map(windowsKey).filter(Boolean))].slice(0, 2);
    if (list.length && mine('move.' + way) && (from !== 'screen' || !made.move[way])) { made.move[way] = list; told('move.' + way); }
  };
  const moves = part?.move && typeof part.move === 'object' ? part.move : {};
  // The play tool calls it quick.
  for (const way of WAYS) walk(way, moves[way] ?? (way === 'jump' ? moves.quick : undefined));
  for (const one of listOf(part?.controls).slice(0, 60)) {
    const control = controlOf(one, from), way = control && wayOf(control);
    if (way) walk(way, control.keys);
    else if (control) made.controls = withControl(made.controls, control);
  }
  made.controls = fewest(made.controls);
  for (const one of listOf(part?.bars).slice(0, 20)) { const bar = barOf(one); if (bar) made.bars = [...made.bars.filter((other) => !sameBar(other, bar)), bar].slice(-MOST.bars); }
  for (const [name, most] of [['rules', 160], ['said', 200]]) for (const one of listOf(part?.[name]).slice(0, 40)) { const text = short(one, most); if (text) made[name] = added(made[name], text, MOST[name]); }
  return made;
}

// A saved note as it has to be, or null. Somebody may have changed the file, or a newer version wrote it.
function readNote(raw) {
  if (!Number.isInteger(raw?.id) || raw.id < 1 || typeof raw.game !== 'string' || !raw.game) return null;
  let note = { ...empty(raw.game.slice(0, 300), short(raw.name, 80) || raw.game.slice(0, 80)), id: raw.id };
  const { controls, name, ...rest } = raw;
  note = merged(note, rest, 'ai');
  for (const one of listOf(controls).slice(0, 60)) note = merged(note, { controls: [one] }, Object.hasOwn(RANK, one?.from) ? one.from : 'ai');
  return { ...note, byUser: listOf(raw.byUser).filter((one) => typeof one === 'string').slice(0, 12), when: /^\d{4}-\d\d-\d\d$/.test(raw.when) ? raw.when : today() };
}

const worded = ({ keys, does, when, every }) => keys + (does ? ': ' + does : '') + (when || every ? ' (' + [when, every && 'every ' + every + ' s'].filter(Boolean).join(', ') + ')' : '');
const filled = (fields) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value && (!Array.isArray(value) || value.length)));

class GameNotes {
  constructor(file) {
    this.file = file;
    this.items = [];
    try {
      const ids = new Set(), games = new Set();
      for (const raw of listOf(JSON.parse(fs.readFileSync(file, 'utf8')))) {
        const note = readNote(raw);
        if (note && !ids.has(note.id) && !games.has(note.game)) { ids.add(note.id); games.add(note.game); this.items.push(note); }
      }
      this.items.length = Math.min(this.items.length, MOST.games);
    } catch { /* Nothing was noted yet, or the file is damaged. */ }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.items, null, 1), { mode: 0o600 });
    fs.renameSync(this.file + '.tmp', this.file);
  }

  // front: { app, title } of the game
  of(front) { const game = keyOf(front); return game ? this.items.find((one) => one.game === game) ?? null : null; }

  learn(front, part, from = 'ai') {
    const game = keyOf(front);
    if (!game) return null;
    const had = this.items.find((one) => one.game === game), note = had ?? empty(game, nameOf(game, front)), made = merged(note, part, Object.hasOwn(RANK, from) ? from : 'ai');
    if (JSON.stringify(made) === JSON.stringify(note)) return had ?? null;
    made.id ||= Math.max(0, ...this.items.map(({ id }) => id)) + 1;
    made.when = today();
    this.items = [made, ...this.items.filter((one) => one !== had)].slice(0, MOST.games);
    this.save();
    return made;
  }

  // What the user says while the game is played
  heard(front, text) { return typeof text === 'string' && aboutGame(text) ? this.learn(front, { said: [text] }, 'user') : this.of(front); }

  // lines: see hintsFrom
  hints(front, lines) { const controls = hintsFrom(lines); return controls.length ? this.learn(front, { controls }, 'screen') : this.of(front); }

  // For the AI
  told(front) {
    const note = this.of(front);
    if (!note) return null;
    const { goal, how, move, controls, bars, rules, said } = note, clear = controls.filter(({ does }) => does), other = controls.filter(({ does }) => !does);
    const made = filled({ goal, how, move: WAYS.filter((way) => move[way]).map((way) => way + ' ' + move[way].map(keyName).join('/')).join(', '),
      controls: [...clear.map(worded), ...(other.length ? [other.map(worded).join(', ') + ': not known what it does'] : [])], bars, rules, said });
    return Object.keys(made).length ? made : null;
  }

  // Some programs run many games under one name. The games that are noted under the program in front, the newest first.
  namesIn(front) { const game = keyOf(front); return game ? this.items.filter((one) => one.game.startsWith(game + '/')).map(({ name }) => name) : []; }

  // What was noted before anybody said which game it is belongs to this game from now on.
  moveTo(front, namedFront) {
    const from = this.of(front), game = keyOf(namedFront);
    if (!from || !game || from.game === game) return this.of(namedFront);
    const had = this.items.find((one) => one.game === game), { controls, byUser, name: _, ...rest } = from;
    let made = had ?? { ...empty(game, nameOf(game, namedFront)), id: from.id };
    // What the user said of one game must not be lost to a guess about the same one.
    const mine = filled({ goal: byUser.includes('goal') && from.goal, how: byUser.includes('how') && from.how }), move = Object.fromEntries(Object.entries(from.move).filter(([way]) => byUser.includes('move.' + way)));
    made = merged(merged(made, rest, 'ai'), { ...mine, move }, 'user');
    for (const one of controls) made = merged(made, { controls: [one] }, one.from);
    made.when = today();
    this.items = [made, ...this.items.filter((one) => one !== had && one !== from)];
    this.save();
    return made;
  }

  get(id) { return this.items.find((one) => one.id === id) ?? null; }

  // For the page. part and value name an entry for removePart.
  list() {
    return this.items.map(({ id, name, goal, move, controls, rules, said, bars, when }) => ({ id, name, when,
      parts: [
        ...(goal ? [{ part: 'goal', value: '', text: goal }] : []),
        ...(Object.keys(move).length ? [{ part: 'move', value: '', text: WAYS.filter((way) => move[way]).map((way) => way + ' ' + move[way].map(keyName).join(' or ')).join(', ') }] : []),
        ...controls.map((one) => ({ part: 'controls', value: placeOf(one.keys) + (inMenus(one) ? '|menu' : ''), ...one })),
        ...bars.map(({ what, x, y }) => ({ part: 'bars', value: what + '|' + x + '|' + y, text: what })),
        ...rules.map((text) => ({ part: 'rules', value: text, text })), ...said.map((text) => ({ part: 'said', value: text, text })),
      ] }));
  }

  removePart(id, part, value) {
    const note = this.get(id), fields = ['goal', 'move', 'controls', 'bars', 'rules', 'said'];
    if (!note || !fields.includes(part)) return;
    if (part === 'goal') note.goal = '';
    else if (part === 'move') note.move = {};
    else {
      const names = { controls: (one) => placeOf(one.keys) + (inMenus(one) ? '|menu' : ''), bars: ({ what, x, y }) => what + '|' + x + '|' + y };
      note[part] = note[part].filter((one) => (names[part]?.(one) ?? one) !== value);
    }
    note.byUser = note.byUser.filter((one) => one.split('.')[0] !== part);
    this.save();
  }

  remove(id) { this.items = this.items.filter((one) => one.id !== id); this.save(); }
  clear() { this.items = []; this.save(); }
}

// When something helps, from what it is called. judge: another way to tell it, for words that are not known here.
function whenOf(does, judge) {
  const found = helpsWhen(does);
  if (found || typeof judge !== 'function' || !short(does, 80)) return found ?? 'often';
  const judged = judge(does);
  return judged !== 'menu' && WHEN.includes(judged) ? judged : 'often';
}

// Keys that open, close, or leave something in most games. Enter and Tab count only when they are said to be for a fight.
const NEVER = /(?:^|[+ ])(?:Escape|Win|Apps|PrintScreen|Volume\w+|Media\w+|Delete)(?=$|[+ :])|Alt\+(?:F4|Tab|Enter)|F4\+Alt|Ctrl\+(?:W|Q|F4)(?=$|[ :])/, RARELY = /(?:^|[+ ])(?:Enter|Tab|F\d+|Backspace)(?=$|[+ :])/;
// What of a note can be used while it plays: the keys as the play tool takes them, and what else can be pressed and when.
function rotation(note, judge) {
  const { left, right, up, down, jump, reload } = note?.move ?? {}, keys = { left, right, up, down, quick: jump, reload }, abilities = [];
  for (const { keys: pressed, does, when, every } of listOf(note?.controls)) {
    const one = !/[+ :]/.test(pressed) && windowsKey(pressed);
    if (when === 'menu' || NEVER.test(pressed) || canHarm(does) || RARELY.test(pressed) && !helpsWhen(does)) continue;
    if (one && jumps(does)) { keys.quick ??= [one]; continue; }
    if (one && reloads(does)) { keys.reload ??= [one]; continue; }
    abilities.push({ keys: pressed, ...(does && { does }), when: when ?? whenOf(does, judge), ...(every && { every }) });
  }
  const walks = new Set(Object.values(keys).flat());
  return { keys: filled(keys), abilities: abilities.filter(({ keys: pressed }) => !walks.has(windowsKey(pressed))) };
}

module.exports = { GameNotes, hintsFrom, rotation, whenOf };
