// Makes a whole plan for playing out of what the AI said. A refused call costs seconds in which a game goes on, so what is missing is taken
// from the running play, from the last time, and from what is known about the game, and what was said in a sentence is read as one. What was
// filled in or left out is told, so the AI can put it right while it already plays.
const { stepsFrom } = require('./action-steps.cjs');

const MOST_ABILITIES = 12;
// Names of keys that are mostly meant as plain words
const WORDS = /^(?:dash|slash|dot|comma|quote|period|plus|minus|equals?|mute|command|option|back|home|end|insert|delete|apps|hyphen|super|play|pause)$/i;
const MOUSE = [[/\b(?:left[ -]?(?:mouse(?:[ -]?(?:button|click))?|click|button)|lmb|mouse ?1|m1)\b/gi, 'LeftMouse'], [/\b(?:right[ -]?(?:mouse(?:[ -]?(?:button|click))?|click|button)|rmb|mouse ?2|m2)\b/gi, 'RightMouse'], [/\b(?:middle[ -]?(?:mouse(?:[ -]?(?:button|click))?|click|button)|mmb|mouse ?3)\b/gi, 'MiddleMouse'], [/\bspace[ -]bar\b/gi, 'Space'], [/\b(shift|ctrl|control|alt|tab|enter|space)[ -]key\b/gi, '$1']];
const NAMED = String.raw`LeftMouse|RightMouse|MiddleMouse|Space|Shift|Ctrl|Alt|Tab|Enter|F\d{1,2}`;
// A letter in the middle of a sentence is a key when it stands in quotes, beside the word key, or as a capital that is no word of its own.
const IN_WORDS = new RegExp(String.raw`["“'‘\[(]\s*([A-Za-z\d])\s*["”'’\])]|\b(${NAMED})\b|\b(?:press|key|keys|hit|tap|hold|use|using|with)\s+([A-Za-z\d])\b(?!['’])|\b([A-Za-z\d])(?=\s+keys?\b)|(?<![\p{L}\d'’])([B-HJ-Z])(?![\p{L}\d'’])|(?<=[/+,]\s*)([A-Z])\b`, 'giu');
const SETS = [[/\bWASD\b/i, { left: ['A'], right: ['D'], up: ['W'], down: ['S'] }], [/\barrow(?:s\b|[ -]keys?\b)/i, { left: ['Left'], right: ['Right'], up: ['Up'], down: ['Down'] }]];
const WHEN = [['hurt', /\b(?:hurt|low (?:on )?(?:health|hp|life)|(?:health|hp|life) is low|wounded|when weak)\b/i], ['danger', /\b(?:danger|threat(?:ened)?|(?:being |when )attacked|incoming|about to (?:be )?hit)\b/i], ['close', /\b(?:close|near(?:by)?|within reach|in reach|point.blank|next to)\b/i], ['far', /\b(?:far(?: away)?|out of reach|from a distance|at a distance|long range)\b/i], ['often', /\b(?:often|always|whenever (?:it is )?ready|when ready|constantly|all the time)\b/i]];
const EVERY = /\(?\b(?:every|cooldown(?: of| is)?:?|cd:?|recharges? (?:in|after)|ready (?:again )?after)\s*(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)?\b\)?|\b(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)\s*(?:cooldown|cd)\b/i;
// Said of the game as a whole. It walks and strikes without being told.
const tidy = (text) => (text.includes('(') ? text : text.replaceAll(')', '')).replace(/\s+/g, ' ').replace(/\(\s*[,;]?\s*\)/g, '').replace(/\s+([,;.)])/g, '$1').replace(/(?:[,;]\s*)+(?=[,;)])/g, '').replace(/^[\s,;:.–—=-]+|[\s,;:.–—=-]+$/g, '').replace(/^(?:(?:for|to|is|does|and|or|use|press|hold|an?|the)\s+)+(?=\S)/i, '').trim();

// Reads what the AI or a person wrote about keys: “J”, “L:250”, “down toward+J”, “Q: spin attack, close, every 8 s”, “use right click and E”.
// keyFor: a name as Windows calls it, or null. Gives plain, those that are only keys, told, those with a meaning, move, the keys that walk, and
// rest, what names no key.
function actionsIn(list, keyFor) {
  const plain = [], told = [], rest = [];
  let move = null;
  const key = (part) => WORDS.test(part) ? null : keyFor(part);
  const whole = (text) => {
    const tokens = text.trim().split(/[\s,>]+/).filter(Boolean);
    return tokens.length > 0 && tokens.length <= 12 && tokens.every((token) => token.replace(/:\d{1,4}(?:ms)?$/, '').split('+').filter(Boolean).every((part) => /^(?:towards?|forwards?|away|back|backwards?|up|down)$/i.test(part) || key(part)));
  };
  // Several keys with one meaning, such as Q/E
  const each = (text) => text.split(/\s*(?:\/|&|\bor\b|\band\b)\s*/i).map((one) => one.replace(/^[["'“(]+|[\]"'”)]+$/g, '').trim()).filter(Boolean);
  const keep = (keys, words) => {
    const every = EVERY.exec(words), meaning = every ? words.replace(EVERY, '') : words, when = WHEN.find(([, fits]) => fits.test(meaning))?.[0];
    // One word that only says when is no meaning.
    const does = tidy(meaning.replace(/(?:^|[,;(])\s*(?:when |if )?(?:close|near|far|danger|hurt|often|always)\s*(?=$|[,;)])/gi, ''));
    for (const one of keys) if (!told.some((other) => other.keys === one)) told.push({ keys: one, ...(does && { does: does.slice(0, 60) }), ...(when && { when }), ...(every && { every: Number(every[1] ?? every[2]) }) });
  };
  for (const given of list) {
    let text = String(given ?? '').replace(/\s+/g, ' ').trim();
    for (const [words, name] of MOUSE) text = text.replace(words, name);
    if (!text) continue;
    if (whole(text)) { plain.push(text); continue; }
    const set = SETS.find(([fits]) => fits.test(text));
    if (set) {
      move ??= set[1];
      text = text.replace(set[0], '').trim();
      // “WASD to move” says nothing else.
      if (!new RegExp(IN_WORDS.source, 'iu').test(text.replace(/\b(?:use|press|keys?|to|for)\b/gi, ''))) continue;
    }
    const [, head, tail] = /^(.{1,40}?)\s*(?::(?!\d)|=|\s[-–—]\s|\()\s*(.+)$/.exec(text) ?? [];
    if (head && each(head).length && each(head).every(whole)) { keep(each(head), tail); continue; }
    if (head && each(tail).length && each(tail).every(whole)) { keep(each(tail), head); continue; }
    const first = /^(\S+)\s+(.+)$/.exec(text);
    if (first && !/^[ai]$/i.test(first[1]) && (new RegExp('^(?:' + NAMED + ')$', 'i').test(first[1]) || /^[A-Z\d]$/.test(first[1])) && !/^(?:and|or|,|&|\/)/i.test(first[2])) { keep([first[1]], first[2]); continue; }
    const found = [...new Set([...text.matchAll(IN_WORDS)].map((match) => match.slice(1).find(Boolean)).map((one) => one.length === 1 ? one.toUpperCase() : one).filter((one) => key(one)))];
    if (!found.length) { rest.push(text.slice(0, 80)); continue; }
    // With several keys in one sentence, nobody knows which one does what.
    keep(found, found.length > 1 ? (EVERY.exec(text)?.[0] ?? '') : tidy(text.replace(IN_WORDS, ' ')));
  }
  return { plain, told, rest, move };
}

// The abilities as steps for native/Kit.cs, or null. What does not fit any more is left out, and the first ones are the most important.
function kitOf(abilities, keys, keyFor, whenOf = () => 'often') {
  const taken = [], left = [];
  let made = null;
  for (const one of abilities.slice(0, MOST_ABILITIES)) {
    try { made = stepsFrom([...taken, one].map((ability) => ability.keys), keys, keyFor); taken.push(one); } catch { left.push(one.keys); }
  }
  if (!made) return { kit: null, left };
  made = stepsFrom(taken.map((ability) => ability.keys), keys, keyFor);
  return { left, kit: { buttons: made.buttons, list: made.list.map(({ name, steps }) => {
    const { does, when, every } = taken.find((one) => one.keys.trim().replace(/[|\t]/g, '') === name) ?? {};
    return { name, steps, when: when && when !== 'menu' ? when : whenOf(does ?? ''), every: Math.round((every ?? 0) * 1000) };
  }) } };
}

const still = (one) => one.atX !== undefined && !one.object && !one.color && one.colorX === undefined && one.imageX === undefined;
const WALKS = { left: ['A'], right: ['D'], up: ['W'], down: ['S'] };

// given: the call. known: { running, before, latest, move, abilities, pointer }, the play that runs now, the setup the AI named, the last one of
// this game, what its notes say, and whether the mouse pointer can be seen. Gives the goal, and what was filled in or left out, in words.
function completed(given, known, keyFor) {
  const goal = Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)), notes = [], { running, latest, pointer } = known;
  const said = actionsIn(goal.actions ?? [], keyFor), same = (one) => one?.how && (!goal.how || one.how === goal.how) ? one : null;
  delete goal.actions;
  if (said.rest.length) notes.push('In actions, ' + said.rest.map((one) => '“' + one + '”').join(', ') + ' names no key, so it was left out. It walks, aims, and strikes by itself. Write only keys there, each with what it does.');
  if (said.move) goal.keys = { ...said.move, ...goal.keys };
  // How it is controlled
  if (!goal.how) {
    goal.how = running?.how ?? (goal.runs ? 'keys' : goal.targetsFrom ? 'camera' : null) ?? latest?.how ?? known.how ?? (pointer === false ? 'camera' : goal.me || goal.keys && !goal.fireWith && pointer !== true ? 'keys' : 'cursor');
    if (!running) notes.push('how was not given, so it plays with how ' + goal.how + '.');
  }
  const { how } = goal, from = same(running) ?? same(latest);
  // What only makes sense in another way of playing
  if (how !== 'keys') delete goal.runs;
  // All of it by color or by place, or all of it by what was learned
  if (how !== 'keys' && goal.target?.length > 1 && new Set(goal.target.map(({ object }) => !!object)).size > 1) {
    const learned = goal.target.filter(({ object }) => object);
    notes.push('Learned objects and other targets do not go together, so only ' + learned.map(({ object }) => '“' + object + '”').join(', ') + ' counts.');
    goal.target = learned;
  }
  if (!goal.runs) {
    // To walk to one place only says where, and it may be over an edge.
    if (how === 'keys' && goal.target?.length && goal.target.every(still) && !goal.avoid?.length) {
      delete goal.target;
      notes.push('A fixed place is nothing that a figure can fight or collect, so it was left out. To only go somewhere, use walk.');
    }
    if (!goal.target?.length && !(how === 'keys' && goal.avoid?.length)) {
      if (from?.target?.length && !from.target.every(still)) { goal.target = from.target; goal.avoid ??= from.avoid; notes.push('It goes for the same targets as before.'); }
      else if (how !== 'camera') { goal.moving = true; if (goal.target?.length === 0) delete goal.target; }
    }
    if (!goal.me && from?.me && (how === 'keys' || goal.keys || from.keys)) goal.me = from.me;
    if (!goal.me && how === 'keys') goal.moving = true;
  }
  if (!Object.keys(goal.keys ?? {}).some((name) => ['left', 'right', 'up', 'down'].includes(name))) {
    const keys = from?.keys ?? known.move;
    if (keys && Object.keys(keys).length) goal.keys = { ...keys, ...goal.keys };
    else if (how === 'keys' && !said.plain.length && !Object.keys(goal.keys ?? {}).length) { goal.keys = WALKS; notes.push('keys were not given, so it walks with W, A, S, and D. Give keys if that is wrong.'); }
  }
  for (const name of ['health', 'gauges', 'area']) if (goal[name] === undefined && from?.[name] && (name !== 'area' || from === running)) goal[name] = from[name];
  if (from === running && from) for (const name of ['fire', 'fireWith', 'targetsFrom', 'prefer']) goal[name] ??= from[name];
  // Keys alone, with a figure: when each of them helps is found out by trying. Where it is known what they do, they are used from the start.
  const learns = how === 'keys' && !goal.runs && said.plain.length && !said.told.length && !known.abilities?.length;
  if (learns) goal.actions = said.plain.slice(0, 12);
  else {
    const walks = new Set([...Object.values(goal.keys ?? {}).flat(), ...(goal.fire && goal.fire !== 'none' ? [keyFor(goal.fireWith ?? 'LeftMouse')] : [])]), all = [...said.told, ...said.plain.map((keys) => ({ keys }))];
    for (const one of known.abilities ?? []) {
      const had = all.find((other) => other.keys.toLowerCase() === one.keys.toLowerCase());
      if (had) { had.does ??= one.does; had.when ??= one.when; had.every ??= one.every; } else all.push(one);
    }
    const list = all.filter(({ keys }) => !walks.has(keyFor(keys)));
    if (list.length && !goal.runs) goal.abilities = list;
  }
  return { goal: Object.fromEntries(Object.entries(goal).filter(([, value]) => value !== undefined)), notes, told: said.told };
}

module.exports = { actionsIn, kitOf, completed };
