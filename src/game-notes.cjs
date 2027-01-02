const fs = require('node:fs');
const path = require('node:path');
const { gameOf } = require('./game-setups.cjs');
const { allowed, sortedKeys } = require('./play-keys.cjs');
const { hintsFrom, keyName, windowsKey, keysOf, helpsWhen, inMenu, canHarm, jumps, reloads, known, fold, onceOnly } = require('./screen-keys.cjs');
const { stopsPlay, vents, tokensOf, clausesOf, about } = require('./play-words.cjs');
const { closenessOf, meant, theSense } = require('./nearest.cjs');

// What is known about a game, so that nobody has to say it twice: its goal, its keys and what they do, its bars, its rules, and what the user said
// about it. Any of it can come from the screen, from the AI, or from the user, and what the user said counts most. What a key was only seen to do counts least.
const MOST = { games: 80, controls: 20, bars: 5, rules: 12, said: 12, never: 12 };
const WAYS = ['left', 'right', 'up', 'down', 'jump', 'reload'], HOW = ['camera', 'cursor', 'keys'], WHEN = ['close', 'far', 'danger', 'hurt', 'often', 'menu'], BETTER = ['more', 'less', 'neither'];
const RANK = { seen: -1, screen: 0, ai: 1, user: 2 };

const short = (text, most) => typeof text === 'string' || typeof text === 'number' ? String(text).replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, most).trim() : '';
const listOf = (value) => Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
const today = () => new Date().toISOString().slice(0, 10);

// Two entries for one key: what it does in the game, and what it does in a menu.
const inMenus = ({ when }) => when === 'menu';
const placeOf = (keys) => keys.toLowerCase().split(' ').map((one) => one.split('+').sort().join('+')).join(' ');
const sameControl = (a, b) => inMenus(a) === inMenus(b) && placeOf(a.keys) === placeOf(b.keys);

// What a key did to the own figure, as it was measured while it played: see native/Bout.cs. ahead and up are in sizes of the figure, and hits only
// belong to attacks. ENOUGH: uses before that says anything. CLEAR: how far it has to move. OFTEN: older uses count less beyond that, because
// another figure can do something else with the same key.
const ENOUGH = 4, CLEAR = 0.7, OFTEN = 60;
function measuredOf(given) {
  const { uses, ahead, up, hits } = given ?? {}, whole = (value) => Number.isInteger(value) && value >= 0 && value <= 1e5, far = (value) => Number.isFinite(value) ? Math.round(Math.max(-9, Math.min(9, value)) * 10) / 10 : 0;
  return whole(uses) && uses > 0 ? { uses, ahead: far(ahead), up: far(up), ...(whole(hits) && { hits: Math.min(hits, uses) }) } : null;
}
// Both together. Where only one of them counted hits, only that one says something about them.
function bothOf(a, b) {
  if (!a || !b) return b ?? a ?? null;
  const uses = a.uses + b.uses, middle = (name) => (a[name] * a.uses + b[name] * b.uses) / uses;
  return measuredOf(a.hits === undefined !== (b.hits === undefined) ? a.hits === undefined ? b : a : { uses, ahead: middle('ahead'), up: middle('up'), ...(a.hits !== undefined && { hits: a.hits + b.hits }) });
}
const lessOf = (one) => one && one.uses > OFTEN ? measuredOf({ ...one, uses: OFTEN, ...(one.hits !== undefined && { hits: Math.round(one.hits * OFTEN / one.uses) }) }) : one;
const wayItGoes = ({ ahead, up }) => ahead >= CLEAR ? 'moves it forward' : ahead <= -CLEAR ? 'moves it back' : '';
// What it does in plain words, or nothing when that is not clear. An attack that goes up is no jump, or it would be pressed to jump.
function seenDoing(one) {
  if (!one || one.uses < ENOUGH) return '';
  // A single hit can belong to something else.
  if (one.hits >= 2) return 'hits' + (one.up >= CLEAR ? ' and goes up' : '');
  return one.up >= CLEAR ? one.hits === undefined ? 'jumps up' : 'goes up' : wayItGoes(one);
}
const seenWords = (one) => !one || one.uses < ENOUGH ? '' : [one.hits !== undefined && 'hit ' + one.hits + ' of ' + one.uses, one.up >= CLEAR && 'goes up', wayItGoes(one)].filter(Boolean).join(', ');

function controlOf(given, from) {
  const keys = keysOf(given?.keys), does = short(given?.does, 80), every = Number(given?.every);
  if (!keys) return null;
  const when = WHEN.includes(given.when) ? given.when : inMenu(does) ? 'menu' : undefined, measured = measuredOf(given.measured);
  return { keys, ...(does && { does }), ...(when && { when }), ...(every > 0 && every <= 3600 && { every: Math.round(every * 10) / 10 }), ...(measured && { measured }), from };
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
// Words that turn advice around or change how much of it: always and never, 30 and 50, left and right. Each row is one question with several answers.
const AXES = ['close closer near nearer next far farther further away back distance apart', 'aggressive aggressively offensive offensively defensive defensively passive passively safe safely careful carefully cautious cautiously patient', 'left right', 'first last second',
  'up down high low higher lower upper above below', 'fast faster slow slower quick quickly slowly', 'early earlier late later'].map((row) => new Set(row.split(' ')));
const TURNS = new Set('always never not do dont stop quit avoid keep only more less often sometimes again anymore instead use using try go get stay be play start much most at all for with of in on to from by him her them his their it that this one ones my me we us you your please now just really bit little the a an and so'.split(' '));
const FACT = /^(?:(?:the|a|an|this|that|these|those|it|he|she|they|there|his|her|its|their|my|your|i|we|some|all|every|each|\p{L}+ \d+)\b(?! (?:should|need|must|have to))|\p{L}+ (?:is|are|was|has|have|means?|gives?|does|can|cannot|explodes?|hurts?|heals?)\b)/u;
const TO_DO = /^(?:(?:so|and|well|ok|okay|no|yes|yeah|like|um|uh|now|please|maybe|just|actually|i (?:think|mean|said))\s+)*(?:(?:you|we) (?:should|need to|have to|must|gotta|got to|can|could|better)|i (?:want|need) you to|try to|let s|let us)?\s*/;
const CONDITION = /\b(?:when|while|if|once|until|unless|before|after|as soon as)\b.*$/;
const contentOf = (text) => { const words = tokensOf(text).filter((word) => !TURNS.has(word)); return { words: words.filter((word) => !/^\d/.test(word) && !AXES.some((row) => row.has(word))), turns: AXES.map((row) => words.some((word) => row.has(word))) }; };
const sameWords = (a, b) => a.length === b.length && a.every((word) => b.some((other) => other === word || oneLetterOff(word, other)));
// Whether the newer one is about the same question as the older one, so that only the newer one holds.
function replaces(newer, older) {
  const plain = (text) => wordsOf(text).join(' ').replace(TO_DO, ''), [a, b] = [plain(newer), plain(older)], [one, other] = [a, b].map((text) => contentOf(text.replace(CONDITION, '')));
  const facts = [a, b].map((text) => FACT.test(text)), not = [a, b].map((text) => /\b(?:not|never|no|cannot)\b/.test(text));
  if (facts[0] !== facts[1]) return false;
  // Facts contradict each other only when one denies what the other says.
  if (facts[0]) return not[0] !== not[1] && one.words.length > 0 && sameWords(contentOf(a).words, contentOf(b).words) && one.turns.every((turn, i) => turn === other.turns[i]);
  const [whenA, whenB] = [a, b].map((text) => contentOf(CONDITION.exec(text)?.[0] ?? '').words);
  if (whenA.length && whenB.length && !sameWords(whenA, whenB)) return false;
  // “Stay close to him” and “keep your distance”
  if (one.turns.some((turn, i) => turn && other.turns[i]) && (!one.words.length || !other.words.length || sameWords(one.words, other.words))) return true;
  if (!one.words.length || !other.words.length) return false;
  return sameWords(one.words, other.words) || !!theSense() && one.words.length === other.words.length && one.words.filter((word) => other.words.includes(word)).length * 2 >= one.words.length && closenessOf(meant(one.words.join(' ')), meant(other.words.join(' '))) >= 1.25;
}
// turning: what the user said, where a new remark takes the place of an older one about the same question.
const added = (list, text, most, turning = false) => [...list.filter((one) => !sameSaying(one, text) && !(turning && replaces(text, one))), text].slice(-most);

// What is only true at this moment. Among the rules of a game it would be wrong the next time. A sentence with a condition, or one that says how
// something is done, is a rule.
const MOMENT = /^(?:(?:so|and|but|ok|okay)\W+)*(?:currently|right now|at the moment|at present|for now|now|as of now)\b|\b(?:is|are|am|['’]?re|['’]?s) (?:currently|right now|at the moment)\b|\b(?:right now|at the moment|for the moment)\W*$/i;
const PLACE = /^(?:this|it|that|we|you|i|the (?:screen|game|player|figure|character|round|match|window))\b(?: (?:screen|view|page))?(?:['’](?:s|re|m)| is| are| am| shows?) (?:still |only |just |back |now |not |in |at |on |inside |a |an |the |main |pause |start |game )*(?:\p{L}+ )?(?:lobby|menu|title screen|loading|home screen|hub|paused|waiting|over|dead|results? screen|end screen|shop)(?!\p{L})/iu;
const LEVEL = /^(?:(?:the|my|our|own|your|his|her|player|current) )*(?:health|hp|life|lives|mana|energy|stamina|ammo|ammunition|shield|armou?r)\b(?: bar)?(?: is| are|['’]s) (?:very |now |too |almost |nearly |still |quite |at )*(?:low|full|empty|critical|high|gone|\d+)/i;
const ONWARD = /^(?:(?:please|now|then|just|let['’]?s) )*(?:continue|resume|carry on|go on|keep (?:going|playing|it up|this up|doing|at it)|(?:start|begin|do|play|try) (?:a |the |an )?(?:fresh|new|another|next)\b|(?:start|begin|try) (?:over|again|fresh)|restart|retry)\b/i;
const IF = /^(?:when|whenever|while|if|once|until|unless|before|after|as soon as|every time|each time)\b/i, BY = /\b(?:press|click|hold|tap|key|button|by|with|using)\b/i;
const momentary = (text) => MOMENT.test(text) || !IF.test(text) && !/\b(?:when|whenever|if)\b/i.test(text) && (PLACE.test(text) || LEVEL.test(text) || ONWARD.test(text) && !BY.test(text));
// Words of a rule that only join the others. Every other word that differs, a number, a key, or a “not” makes it another rule.
const JOINS = new Set('a an the to of for with by in on at from and or is are be it its this that you your use uses using used press presses pressing key keys button buttons control controls do does can will should must always have has'.split(' '));
const DIFFERS = /^(?:\d+|not|never|no|none|only|without|avoid|cannot)$/;
function sameRule(newer, older) {
  const stem = (word) => word.length > 4 ? word.replace(/(?:ing|ed|es|s)$/, '') : word, [a, b] = [newer, older].map((text) => [...new Set(wordsOf(text).filter((word) => !JOINS.has(word)).map(stem))]);
  if (!a.length || !b.length) return sameSaying(newer, older);
  const off = (list, other) => list.filter((word) => !other.some((one) => one === word || oneLetterOff(one, word))), [more, less] = [off(a, b), off(b, a)];
  // Words on both sides that the other one does not have are two different things, such as two colors.
  if (more.length && less.length || [...more, ...less].some((word) => DIFFERS.test(word) || AXES.some((row) => row.has(word)))) return false;
  return Math.min(a.length, b.length) >= Math.max(a.length, b.length) * 0.75;
}
const withRule = (rules, text, from) => from !== 'user' && momentary(text) ? rules : [...rules.filter((one) => !sameRule(text, one)), text].slice(-MOST.rules);

// Said to steer, and over with that. Only when nothing else is said.
const STEERING = new Set(('stop halt wait pause resume continue go on keep going carry play playing start begin again retry restart round next one more another new game faster slower quick quicker quickly hurry up slow down speed '
  + 'yes yeah yep yup no nope nah ok okay sure fine right alright please thanks thank you good great nice cool perfect awesome well done job better bad wow lol oh hey hi hello come let lets s us do it that this is the a an and i me my now just then there here '
  + 'left back forward forwards move attack fight shoot fire jump run try focus careful watch out win quit exit enough done cancel never mind worm wormdive dive '
  + 'stopp halt warte pausiere weiter mach los schneller langsamer ja nein gut super danke bitte nochmal noch mal eine runde spiel spiele aufhoren hor auf '
  + 'para espera pausa sigue continua vamos rapido mas lento si bien gracias por favor otra vez juega arrete attends continue vite plus lentement oui non bien merci encore une fois joue').split(' '));
// Meant for something else than the game, or nothing to be kept.
const ELSEWHERE = /^(?:(?:hey|ok|okay|please|can you|could you|also|and|then)\s+)*(?:send|text|message|email|e-mail|mail|call|dm|write|reply|answer|remind|open|close|google|search|look up|order|buy|download|install|turn (?:on|off|up|down)|set (?:the|a) (?:volume|timer|alarm|brightness)|play (?:some |the )?(?:music|song)|what time|what s the (?:time|weather|date))\b/;
const PRIVATE = /\S@\S+\.\S|https?:|www\.|\b(?:password|passwort|contrase|mot de passe|pin code|api key|credit card|kreditkarte)|\d[\d -]{8,}\d/i;
// A question wants an answer. What the speaker does or has to do is nothing about the game.
const ASKS = /^(?:(?:so|and|but|wait|hey|okay|ok|um|uh|well|like|no)\W+)*(?:who|what|when|where|which|whose|how|is|are|am|do(?!n)|does|did|was|were|can i|will|has|have you)\b(?! not\b)(?!.*\b(?:means?|because)\b)(?!.*,)|\?\s*$/i, ABOUT_ME = /^(?:(?:so|and|but|okay|ok|well|oh|um|uh|no|yeah)\W+)*i(?:['’]?m| am| was|['’]?ve| have| had| gotta| got to|['’]?ll| will| like| love| hate| feel)\b(?!.*\byou\b)/i;
const ON_PC = /\b(?:volume|brightness|wi-?fi|bluetooth|(?:this|next|last|another) (?:song|track)|microphone)\b/i;
function aboutGame(text) {
  if (vents(text) || stopsPlay(text) || ASKS.test(text.trim()) || ABOUT_ME.test(text.trim()) || ON_PC.test(text)) return false;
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
// The form in which notes are saved. Older ones are put right once: KEYS_RIGHT since jump keys are only those that jump, and FORMAT since hits are counted
// right. Before that, an opponent who only moved fast counted as one who was hit.
const KEYS_RIGHT = 2, FORMAT = 3;
const empty = (game, name) => ({ id: 0, format: FORMAT, game, name, goal: '', how: undefined, move: {}, controls: [], bars: [], rules: [], said: [], never: [], byUser: [], when: today() });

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
  // What was measured stays, whatever it is called.
  const measured = made.measured ?? had.measured;
  return controls.map((one, i) => i === at ? { ...now, ...(measured && { measured }) } : one);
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
  // What the play tool calls quick can be any key: a dodge, or an attack that somebody put in the wrong place. Only Space says by itself that it jumps.
  for (const way of WAYS) walk(way, moves[way] ?? (way === 'jump' && listOf(moves.quick).length === 1 && windowsKey(listOf(moves.quick)[0]) === 'Space' ? moves.quick : undefined));
  for (const one of listOf(part?.controls).slice(0, 60)) {
    const control = controlOf(one, from), way = control && wayOf(control);
    if (way) walk(way, control.keys);
    else if (control) made.controls = withControl(made.controls, control);
  }
  made.controls = fewest(made.controls);
  for (const one of listOf(part?.bars).slice(0, 20)) { const bar = barOf(one); if (bar) made.bars = [...made.bars.filter((other) => !sameBar(other, bar)), bar].slice(-MOST.bars); }
  for (const [name, most] of [['rules', 160], ['said', 200]]) for (const one of listOf(part?.[name]).slice(0, 40)) { const text = short(one, most); if (text) made[name] = name === 'rules' ? withRule(made.rules, text, from) : added(made.said, text, MOST.said, true); }
  if (from === 'user') {
    const again = listOf(part?.again).map(keysOf).filter(Boolean).map(placeOf), never = listOf(part?.never).slice(0, 40).map(keysOf).filter(Boolean);
    made.never = [...new Set([...made.never.filter((keys) => !again.includes(placeOf(keys))), ...never])].slice(-MOST.never);
  }
  return made;
}

// A saved note as it has to be, or null. Somebody may have changed the file, or a newer version wrote it.
function readNote(raw) {
  if (!Number.isInteger(raw?.id) || raw.id < 1 || typeof raw.game !== 'string' || !raw.game) return null;
  let note = { ...empty(raw.game.slice(0, 300), short(raw.name, 80) || raw.game.slice(0, 80)), id: raw.id };
  note.never = [...new Set(listOf(raw.never).map(keysOf).filter(Boolean))].slice(-MOST.never);
  const { controls, name, never: _never, ...rest } = raw, jump = listOf(rest.move?.jump);
  // An earlier version took attack keys for jump keys. Two keys without Space came from there. What was written since then is right.
  const old = !(raw.format >= KEYS_RIGHT), miscounted = !(raw.format >= FORMAT);
  if (old && jump.length > 1 && !jump.includes('Space') && !listOf(raw.byUser).includes('move.jump')) rest.move = Object.fromEntries(Object.entries(rest.move).filter(([way]) => way !== 'jump'));
  note = merged(note, rest, 'ai');
  // A whole sentence is no name of what a key does. It came from a word that looked like a key.
  for (let one of listOf(controls).slice(0, 60)) {
    if (miscounted && one) { if (one.from === 'seen' && /^hits/.test(one.does)) continue; const { measured: _, ...rest } = one; one = rest; }
    if (!(old && one?.from === 'user' && wordsOf(one.does ?? '').length > 9)) note = merged(note, { controls: [one] }, Object.hasOwn(RANK, one?.from) ? one.from : 'ai');
  }
  return { ...note, byUser: listOf(raw.byUser).filter((one) => typeof one === 'string').slice(0, 12), when: /^\d{4}-\d\d-\d\d$/.test(raw.when) ? raw.when : today() };
}

const worded = ({ keys, does, when, every, measured }) => keys + (does ? ': ' + does : '') + (when || every ? ' (' + [when, every && 'every ' + every + ' s'].filter(Boolean).join(', ') + ')' : '') + (seenWords(measured) && (does || when || every ? '; ' : ': ') + 'seen: ' + seenWords(measured));
const filled = (fields) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value && (!Array.isArray(value) || value.length)));

// “Do not use the heavy attack” is about the key that is called so, and “do not jump into the water” is not about the one that jumps.
const DEED = new Set('not never stop quit avoid no more use using press pressing do doing can may again should want need again hit button key move moves attack attacks ability skill thing please anymore now of with at all ever the fine okay good'.split(' '));
function calls(said, does) {
  if (!does) return false;
  const stem = (word) => word.length > 4 ? word.replace(/(?:ing|ed|es|s)$/, '') : word, [names, all] = [does, said].map((text) => wordsOf(text).filter((word) => !FILLERS.has(word)));
  const called = names.map(stem);
  return called.length > 0 && called.every((word) => all.some((other) => stem(other) === word)) && all.every((word) => called.includes(stem(word)) || DEED.has(word));
}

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

  // What the keys did to the own figure. list: keysDo of native, which counts up within a round. round: anything that names that round, so that
  // nothing is counted twice when this is called again and again.
  saw(front, list, round) {
    const game = keyOf(front);
    if (!game || !Array.isArray(list)) return null;
    const had = this.items.find((one) => one.game === game), note = had ?? empty(game, nameOf(game, front));
    // Kept beside the notes, because a round does not outlive the program.
    if (this.round?.name !== round || this.round.game !== game) this.round = { name: round, game, keys: new Map() };
    let { controls } = note;
    for (const one of list.slice(0, 40)) {
      const keys = keysOf(one?.keys), now = measuredOf(one);
      if (!keys || !now) continue;
      const at = controls.findIndex((other) => sameControl(other, { keys })), old = controls[at], seen = this.round.keys.get(placeOf(keys)) ?? { before: lessOf(old?.measured), last: null };
      // It began again at zero, such as in a window of another size.
      if (seen.last && now.uses < seen.last.uses) seen.before = lessOf(bothOf(seen.before, seen.last));
      seen.last = now;
      this.round.keys.set(placeOf(keys), seen);
      if (now.uses < ENOUGH) continue;
      const measured = bothOf(seen.before, now), does = seenDoing(measured), known = old && (old.from === 'user' || old.does && old.from !== 'seen');
      // The keys that walk are known already, and what shows nothing new needs no line of its own.
      if (!old && (!does || Object.values(note.move).some((walk) => walk.includes(windowsKey(keys))))) continue;
      const { does: _, ...rest } = old ?? { keys };
      const made = known ? { ...old, measured } : { ...rest, ...(does && { does }), measured, from: does ? 'seen' : rest.from };
      controls = old ? controls.map((other, i) => i === at ? made : other) : [...controls, made];
    }
    controls = fewest(controls);
    if (JSON.stringify(controls) === JSON.stringify(note.controls)) return had ?? null;
    const made = { ...note, controls, when: today() };
    made.id ||= Math.max(0, ...this.items.map(({ id }) => id)) + 1;
    this.items = [made, ...this.items.filter((one) => one !== had)].slice(0, MOST.games);
    this.save();
    return made;
  }

  // What the user says while the game is played
  // keys: see saidOfKeys in play-plan.cjs, which keys are not to be pressed any more, or may be again. fits: false when it is about something else.
  heard(front, text, { never = [], again = [], neverOf = [], againOf = [], unclear = false, rest } = {}, fits = true) {
    const note = this.of(front), called = (parts, controls) => parts.flatMap((part) => controls.filter(({ does }) => calls(part, does)).map(({ keys }) => keys));
    const part = { never: [...never, ...called(neverOf, note?.controls ?? [])], again: [...again, ...called(againOf, note?.controls ?? [])], };
    // What was only about such a key stands in never. Among what was said it would still hold after the key is allowed again.
    const told = rest === '' && !unclear && [...neverOf, ...againOf].every((one) => called([one], note?.controls ?? []).length) && (part.never.length || part.again.length);
    if (typeof text === 'string' && fits && !told && aboutGame(text)) part.said = [text];
    if (note && part.again.length) note.said = note.said.filter((one) => !part.again.some((keys) => clausesOf(one).some((clause) => about(clause) === 'never' && new RegExp('(?<![\\p{L}\\d])' + keys.replace(/[^\p{L}\d]/gu, '\\$&') + '(?![\\p{L}\\d])', keys.length > 1 ? 'iu' : 'u').test(clause))));
    return part.never.length || part.again.length || part.said ? this.learn(front, part, 'user') : note;
  }

  // lines: see hintsFrom
  hints(front, lines) { const controls = hintsFrom(lines); return controls.length ? this.learn(front, { controls }, 'screen') : this.of(front); }

  // For the AI
  told(front) {
    const note = this.of(front);
    if (!note) return null;
    const { goal, how, move, controls, bars, rules, said, never } = note, clear = controls.filter(({ does, measured }) => does || seenWords(measured)), other = controls.filter((one) => !clear.includes(one));
    const made = filled({ goal, how, move: WAYS.filter((way) => move[way]).map((way) => way + ' ' + move[way].map(keyName).join('/')).join(', '),
      controls: [...clear.map(worded), ...(other.length ? [other.map(worded).join(', ') + ': not known what it does'] : [])], bars, rules, said, ...(never.length && { neverPress: never.join(', ') + '. The user does not want that' }) });
    return Object.keys(made).length ? made : null;
  }

  // Some programs run many games under one name. The games that are noted under the program in front, the newest first.
  namesIn(front) { const game = keyOf(front); return game ? this.items.filter((one) => one.game.startsWith(game + '/')).map(({ name }) => name) : []; }

  // What was noted before anybody said which game it is belongs to this game from now on.
  moveTo(front, namedFront) {
    const from = this.of(front), game = keyOf(namedFront);
    if (!from || !game || from.game === game) return this.of(namedFront);
    const had = this.items.find((one) => one.game === game), { controls, byUser, never, name: _, ...rest } = from;
    let made = had ?? { ...empty(game, nameOf(game, namedFront)), id: from.id };
    // What the user said of one game must not be lost to a guess about the same one.
    const mine = filled({ goal: byUser.includes('goal') && from.goal, how: byUser.includes('how') && from.how }), move = Object.fromEntries(Object.entries(from.move).filter(([way]) => byUser.includes('move.' + way)));
    made = merged(merged(made, rest, 'ai'), { ...mine, move, never }, 'user');
    for (const one of controls) made = merged(made, { controls: [one] }, one.from);
    made.when = today();
    this.items = [made, ...this.items.filter((one) => one !== had && one !== from)];
    this.save();
    return made;
  }

  get(id) { return this.items.find((one) => one.id === id) ?? null; }

  // For the page. part and value name an entry for removePart.
  list() {
    return this.items.map(({ id, name, goal, move, controls, rules, said, never, bars, when }) => ({ id, name, when,
      parts: [
        ...(goal ? [{ part: 'goal', value: '', text: goal }] : []),
        ...(Object.keys(move).length ? [{ part: 'move', value: '', text: WAYS.filter((way) => move[way]).map((way) => way + ' ' + move[way].map(keyName).join(' or ')).join(', ') }] : []),
        ...controls.map((one) => ({ part: 'controls', value: placeOf(one.keys) + (inMenus(one) ? '|menu' : ''), ...one })),
        ...never.map((keys) => ({ part: 'controls', value: 'never|' + placeOf(keys), text: keys + ': not to be pressed' })),
        ...bars.map(({ what, x, y }) => ({ part: 'bars', value: what + '|' + x + '|' + y, text: what })),
        ...rules.map((text) => ({ part: 'rules', value: text, text })), ...said.map((text) => ({ part: 'said', value: text, text })),
      ] }));
  }

  removePart(id, part, value) {
    const note = this.get(id), fields = ['goal', 'move', 'controls', 'bars', 'rules', 'said'];
    if (!note || !fields.includes(part)) return;
    if (part === 'goal') note.goal = '';
    else if (part === 'move') note.move = {};
    else if (part === 'controls' && String(value).startsWith('never|')) note.never = note.never.filter((keys) => 'never|' + placeOf(keys) !== value);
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
  const { left, right, up, down, jump, reload } = note?.move ?? {}, keys = { left, right, up, down, quick: jump, reload }, abilities = [], controls = listOf(note?.controls);
  // What only the screen has named can come from a menu. It is not tried where the same key opens something in one, or where it is known with what to fight.
  const fights = controls.some(({ does, when, from }) => (from === 'ai' || from === 'user') && when !== 'menu' && (when || helpsWhen(does)));
  const inMenuToo = (pressed) => controls.some((one) => inMenus(one) && placeOf(one.keys) === placeOf(pressed));
  for (const { keys: pressed, does, when, every, from } of controls) {
    const one = !/[+ :]/.test(pressed) && windowsKey(pressed);
    if (when === 'menu' || NEVER.test(pressed) || canHarm(does) || RARELY.test(pressed) && !helpsWhen(does)) continue;
    if (one && jumps(does)) { keys.quick ??= [one]; continue; }
    if (one && reloads(does)) { keys.reload ??= [one]; continue; }
    if (from === 'screen' && !when && !helpsWhen(does) && (fights || inMenuToo(pressed))) continue;
    abilities.push({ keys: pressed, ...(does && { does }), when: when ?? (onceOnly({ does, when }) || (from === 'screen' || from === 'seen') && !helpsWhen(does) ? 'learn' : whenOf(does, judge)), ...(every && { every }) });
  }
  const never = listOf(note?.never), sorted = sortedKeys({ keys: filled(keys), abilities, never }, windowsKey);
  return { keys: filled(sorted.keys), abilities: sorted.abilities, ...(never.length && { never }) };
}

module.exports = { GameNotes, hintsFrom, rotation, whenOf, allowed };
