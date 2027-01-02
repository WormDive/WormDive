// Makes a whole plan for playing out of what the AI said. A refused call costs seconds in which a game goes on, so what is missing is taken
// from the running play, from the last time, and from what is known about the game, and what was said in a sentence is read as one. What was
// filled in or left out is told, so the AI can put it right while it already plays.
const { stepsFrom } = require('./action-steps.cjs');
const { sortedKeys, withoutPageKeys, withoutForbidden, unwanted, walksFreely, NO_RUNNER, STOPS } = require('./play-keys.cjs');

const { clausesOf, about, TWICE } = require('./play-words.cjs');

const MOST_ABILITIES = 12;
// Names of keys that are mostly meant as plain words
const WORDS = /^(?:dash|slash|dot|comma|quote|period|plus|minus|equals?|mute|command|option|back|home|end|insert|delete|apps|hyphen|super|play|pause)$/i;
const MOUSE = [[/\b(?:left[ -]?(?:mouse(?:[ -]?(?:button|click))?|click|button)|lmb|mouse ?1|m1)\b/gi, 'LeftMouse'], [/\b(?:right[ -]?(?:mouse(?:[ -]?(?:button|click))?|click|button)|rmb|mouse ?2|m2)\b/gi, 'RightMouse'], [/\b(?:middle[ -]?(?:mouse(?:[ -]?(?:button|click))?|click|button)|mmb|mouse ?3)\b/gi, 'MiddleMouse'], [/\bspace[ -]bar\b/gi, 'Space'], [/\ba (?=(?:key|button)\b)/g, 'some '], [/\b(shift|ctrl|control|alt|tab|enter|space)[ -]key\b/gi, '$1']];
const NAMED = String.raw`LeftMouse|RightMouse|MiddleMouse|Space|Shift|Ctrl|Alt|Tab|Enter|F\d{1,2}`;
// “Use 2 mana” and “take a knight” name no key. A letter in the middle of a sentence is a key when it stands in quotes, beside the word key, or as a capital that is no word of its own.
const IN_WORDS = new RegExp(String.raw`["“'‘\[(]\s*([A-Za-z\d])\s*["”'’\])]|\b(${NAMED})\b|\b(?:press|key|keys)\s+([B-HJ-Z])\b(?!['’])|\b(?:press|key|keys|hit|tap|hold|use|using|with)\s+([A-Za-z\d])\b(?=\s*(?:$|[,.;:!?)\]+/&]|(?:to|for|when|while|if|as|and|or|on|near|at|in|once|twice|again|before|after|then|keys?|button)\b))|\b([A-Za-z\d])(?=\s+keys?\b)|(?<![\p{L}\d'’])([B-HJ-Z])(?![\p{L}\d'’])|(?<=[/+]\s*)([A-Z])\b`, 'giu');
const SETS = [[/\bWASD\b/i, { left: ['A'], right: ['D'], up: ['W'], down: ['S'] }], [/\barrow(?:s\b|[ -]keys?\b)/i, { left: ['Left'], right: ['Right'], up: ['Up'], down: ['Down'] }]];
const WHEN = [['hurt', /\b(?:hurt|low (?:on )?(?:health|hp|life)|(?:health|hp|life) is low|wounded|when weak)\b/i], ['danger', /\b(?:danger|threat(?:ened)?|(?:being |when )attacked|incoming|about to (?:be )?hit)\b/i], ['close', /\b(?:close|near(?:by)?|within reach|in reach|point.blank|next to)\b/i], ['far', /\b(?:far(?: away)?|out of reach|from a distance|at a distance|long range)\b/i], ['often', /\b(?:often|always|whenever (?:it is )?ready|when ready|constantly|all the time)\b/i]];
const EVERY = /\(?\b(?:every|cooldown(?: of| is)?:?|cd:?|recharges? (?:in|after)|ready (?:again )?after)\s*(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)?\b\)?|\b(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)\s*(?:cooldown|cd)\b/i;
// Said of the game as a whole. It walks and strikes without being told.
const tidy = (text) => (text.includes('(') ? text : text.replaceAll(')', '')).replace(/\s+/g, ' ').replace(/\(\s*[,;]?\s*\)/g, '').replace(/\s+([,;.)])/g, '$1').replace(/(?:[,;]\s*)+(?=[,;)])/g, '').replace(/^[\s,;:.–—=-]+|[\s,;:.–—=-]+$/g, '').replace(/^(?:(?:for|to|is|does|and|or|use|press|hold|an?|the)\s+)+(?=\S)/i, '').trim();

// The keys that a text names, in its order.
function keysIn(text, keyFor) {
  text = text.replace(/\b(click)ing\b/gi, '$1');
  for (const [words, name] of MOUSE) text = text.replace(words, name);
  const named = [...new Set([...text.matchAll(IN_WORDS)].map((match) => match.slice(1).find(Boolean)).map((one) => one.length === 1 ? one.toUpperCase() : one).filter((one) => !WORDS.test(one) && keyFor(one)))];
  // “Don't Q there” and “never ever E”: at its end or beside such a word, a single capital is a key too.
  return named.length ? named : [...new Set([...text.matchAll(/(?<![\p{L}\d'])([A-Z\d])(?![\p{L}\d'])/gu)].map(([, one]) => one).filter((one) => one !== 'I' && one !== 'A' && keyFor(one)))];
}

// What a person says about keys. “Do not press Q” is no explanation of Q. Gives never and again, the keys that are forbidden and allowed once more, the
// clauses that say so without a key, rest, the text without all of that, and unclear, whether something in it only holds at times.
function saidOfKeys(said, keyFor) {
  const made = { never: [], again: [], neverOf: [], againOf: [], unclear: false, rest: '' }, rest = [], parts = clausesOf(said), kinds = parts.map(about);
  parts.forEach((part, i) => {
    const kind = kinds[i];
    const keys = keysIn(part, keyFor);
    // Who says to press a key allows it.
    if (!kind) { if (/^\W*(?:(?:so|and|just|now|please|okay|ok|no|yes|yeah|well)\W+)*(?:use|press|hit|hold|tap|push)\b/i.test(part)) made.again.push(...keys); rest.push(part); return; }
    // “You can use Q again to block” explains it as well.
    if (kind === 'again') { made.again.push(...keys); if (!keys.length) made.againOf.push(part); else if (/\b(?:to|for) (?!use\b|press\b)\p{L}/u.test(part)) rest.push(part.replace(/\bagain\b/i, '')); return; }
    if (kind === 'unclear') made.unclear = true;
    if (kind === 'never') { made.never.push(...keys); if (!keys.length) made.neverOf.push(part); }
  });
  return { ...made, rest: (kinds.every((kind) => !kind) ? String(said ?? '') : rest.join('. ')).replace(TWICE, '').trim() };
}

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
    // A long remark is about many things, and a letter in it may be no key at all.
    if (found.length === 1 && text.split(' ').length > 14 && !new RegExp(String.raw`["“'‘\[(]\s*${found[0]}\s*["”'’\])]|\b(?:press|key|button|hit|tap|hold|use|with)\s+${found[0]}\b|\b${found[0]}\s+(?:key|button|is|does)\b`, 'i').test(text)) { rest.push(text.slice(0, 80)); continue; }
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

// Only a place on the screen. One that stands for who is there now (pick) and a name over a figure (name) are followed.
const still = (one) => one.atX !== undefined && !one.pick && !one.name && !one.object && !one.color && one.colorX === undefined && one.imageX === undefined;
// A figure cannot fight or collect a place, but the AI means who stands there. native takes the color that only this one has, and follows it.
const FOLLOWED = 'A fixed place in target was taken as who or what stands there now, and it is followed from there. Call play again with another target if it follows the wrong one. To only go somewhere, use walk.';
const followed = (target) => target?.some(still) ? target.map((one) => still(one) ? { ...one, pick: true } : one) : null;
const WALKS = { left: ['A'], right: ['D'], up: ['W'], down: ['S'] };

// given: the call. known: { running, before, latest, move, abilities, note, pointer }, the play that runs now, the setup the AI named, the last one of
// this game, what its notes say, and whether the mouse pointer can be seen. Gives the goal, and what was filled in or left out, in words.
function completed(given, known, keyFor) {
  const goal = Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)), notes = [], { running, latest, pointer } = known;
  const walking = (keys) => ['left', 'right', 'up', 'down'].some((name) => keys?.[name]);
  const said = actionsIn(goal.actions ?? [], keyFor), same = (one) => one?.how && (!goal.how || one.how === goal.how) ? one : null;
  delete goal.actions;
  if (said.rest.length) notes.push('In actions, ' + said.rest.map((one) => '“' + one + '”').join(', ') + ' names no key, so it was left out. It walks, aims, and strikes by itself. Write only keys there, each with what it does.');
  if (said.move) goal.keys = { ...said.move, ...goal.keys };
  // How it is controlled
  if (!goal.how) {
    // Keys to walk and nothing for a mouse: there is nothing to click.
    const onlyKeys = walking(goal.keys) && !goal.target?.length && !goal.fire && !goal.fireWith && !goal.area && ![...said.told.map(({ keys }) => keys), ...said.plain].some((keys) => /Mouse|Button/i.test(keys));
    goal.how = running?.how ?? (goal.runs || onlyKeys ? 'keys' : goal.targetsFrom ? 'camera' : null) ?? latest?.how ?? known.how ?? (pointer === false ? 'camera' : goal.me || goal.keys && !goal.fireWith && pointer !== true ? 'keys' : 'cursor');
    if (!running) notes.push('how was not given, so it plays with how ' + goal.how + '.');
  }
  const { how } = goal, from = same(running) ?? same(latest);
  // What else is known about keys, and the keys of the play before, all sorted in the same way. What was said about it before is only left out when
  // other keys are named for a game that does not run now.
  const about = [...(known.abilities ?? []), ...(known.note?.controls ?? [])], carried = [...(goal.abilities ?? []), ...(from?.abilities && !goal.abilities && (!given.actions?.length || from === running) ? from.abilities : [])];
  delete goal.abilities;
  const { never } = known, left = new Set();
  const first = sortedKeys({ keys: goal.keys, abilities: said.told, about, never, left, how }, keyFor), before = sortedKeys({ keys: from?.keys ?? known.move, abilities: carried, about: [...said.told, ...about], never, left, how }, keyFor), { jump } = first;
  if (goal.keys || jump) goal.keys = first.keys;
  const moved = first.moved.filter((key) => !said.told.some(({ keys }) => keyFor(keys) === key) && !said.plain.some((keys) => keyFor(keys) === key));
  if (first.moved.length) notes.push('quick is only for one key that jumps or dodges, so ' + first.moved.join(', ') + ' is used as an ability.');
  // What only makes sense in another way of playing
  const free = how === 'keys' && walksFreely({ given, told: said.told, setups: [running, known.before, latest], controls: about });
  if (how !== 'keys') delete goal.runs;
  else if (free && goal.runs) { delete goal.runs; notes.push(NO_RUNNER); }
  // The next round is played like the one before, unless something else is said.
  else if (from && !given.target?.length && !given.avoid?.length && !given.actions?.length) {
    if (given.runs === undefined && from.runs && !free) goal.runs = true;
    else if (!goal.runs && from.actions && !said.plain.length) said.plain.push(...from.actions);
  }
  // All of it by color or by place, or all of it by what was learned
  if (how !== 'keys' && goal.target?.length > 1 && new Set(goal.target.map(({ object }) => !!object)).size > 1) {
    const learned = goal.target.filter(({ object }) => object);
    notes.push('Learned objects and other targets do not go together, so only ' + learned.map(({ object }) => '“' + object + '”').join(', ') + ' counts.');
    goal.target = learned;
  }
  if (!goal.runs) {
    const picked = how === 'keys' && followed(goal.target);
    if (picked) { goal.target = picked; notes.push(FOLLOWED); }
    if (!goal.target?.length && !(how === 'keys' && goal.avoid?.length)) {
      if (from?.target?.length && !from.target.every(still)) { goal.target = from.target; goal.avoid ??= from.avoid; notes.push('It goes for the same targets as before.'); }
      else if (how !== 'camera') { goal.moving = true; if (goal.target?.length === 0) delete goal.target; }
    }
    // Where a runner has its feet says nothing about a figure that walks.
    if (!goal.me && from?.me && !(from.runs && still(from.me)) && (how === 'keys' || goal.keys || from.keys)) goal.me = from.me;
    // A figure that walks hardly ever stays at one place of the screen. So it is looked for by what follows the keys, and the place only counts until then.
    if (how === 'keys' && (!goal.me || still(goal.me)) || goal.target?.some(({ pick, name }) => pick || name)) goal.moving = true;
  }
  // A name stands over the figure and not on it, so what belongs to it is found by what moves.
  if (goal.me?.name) goal.moving = true;
  // No keys at all, said on purpose: it stays where it is.
  const stands = how !== 'keys' && !!given.keys && !Object.keys(given.keys).length;
  if (!stands && !Object.keys(goal.keys ?? {}).some((name) => ['left', 'right', 'up', 'down'].includes(name))) {
    const { keys } = before;
    if (Object.keys(keys).length) goal.keys = { ...keys, ...goal.keys };
    else if (how === 'keys' && !said.plain.length && !Object.keys(goal.keys ?? {}).length) { goal.keys = WALKS; notes.push('keys were not given, so it walks with W, A, S, and D. Give keys if that is wrong.'); }
  }
  // Another way of playing presses quick for nothing by itself. There it is an ability for when something comes near.
  if (how !== 'keys' && goal.keys?.quick) {
    const { quick, ...others } = goal.keys;
    goal.keys = others;
    for (const key of quick) {
      const had = said.told.find(({ keys }) => keyFor(keys) === key);
      if (had) had.when ??= 'danger'; else said.told.push({ keys: key, does: 'jump or dodge', when: 'danger' });
    }
    if (!Object.keys(others).length && !stands) delete goal.keys;
  }
  if (how !== 'keys') {
    const ground = ['seen', 'stay'].filter((name) => given[name] !== undefined);
    if (ground.length) notes.push(ground.join(' and ') + ' only counts with how keys. To keep it where it stands, give keys as {}, and for a way with edges use walk.');
  }
  // It can only collect, touch, or strike from close what it walks up to.
  if (how !== 'keys' && goal.keys?.up && goal.target?.length && (goal.fire === 'none' || said.told.some(({ keys, when }) => when === 'close' && keyFor(keys) === keyFor(goal.fireWith ?? 'LeftMouse')))) goal.approach = true;
  if (how === 'camera' && !stands && !['left', 'right', 'up', 'down'].some((name) => goal.keys?.[name])) notes.push('No keys to walk are known, so it only turns and aims. If this game lets one walk, give them in keys.');
  for (const name of ['seen', 'stay']) if (goal[name] === undefined && from === running && from?.[name]) goal[name] = from[name];
  goal.seen ??= from?.seen;
  // A single key that is known and was not named
  for (const name of ['quick', 'reload']) if (how === 'keys' ? name === 'quick' : name === 'reload') if (walking(goal.keys) && !goal.keys[name] && before.keys[name] && !Object.values(goal.keys).flat().includes(before.keys[name][0])) goal.keys = { ...goal.keys, [name]: before.keys[name] };
  if (goal.runs && (said.told.length || said.plain.length)) { const left = said.told.filter(({ keys }) => keys !== jump?.keys).map(({ keys }) => keys).concat(said.plain); if (left.length) notes.push('While it runs by itself, it only dodges and jumps, so ' + left.join(', ') + ' is not pressed. Use react for those.'); }
  for (const name of ['health', 'gauges', 'area']) if (goal[name] === undefined && from?.[name] && (name !== 'area' || from === running)) goal[name] = from[name];
  if (from === running && from) for (const name of ['fire', 'fireWith', 'targetsFrom', 'prefer']) goal[name] ??= from[name];
  // Keys alone, with a figure: when each of them helps is found out by trying. Where it is known what they do, they are used from the start.
  const learns = how === 'keys' && !goal.runs && said.plain.length && !said.told.length && !known.abilities?.length && !before.abilities.length;
  const all = sortedKeys({ keys: goal.keys, abilities: [...said.told, ...[...said.plain, ...moved].map((keys) => ({ keys })), ...withoutPageKeys([...(known.abilities ?? []), ...before.abilities], said.told)], about, never, left, how,
    fire: goal.fire && goal.fire !== 'none' ? keyFor(goal.fireWith ?? 'LeftMouse') : null }, keyFor), stops = [...new Set([...all.harmful, ...before.harmful])];
  if (goal.keys || all.jump) goal.keys = all.keys;
  if (stops.length && !goal.runs) notes.push(stops.join(', ') + STOPS);
  if (learns) { const left = [...said.plain, ...moved].filter((keys) => !all.harmful.includes(keys)).slice(0, 12); if (left.length) goal.actions = left; }
  else {
    if (all.abilities.length && !goal.runs) goal.abilities = all.abilities;
    // With abilities that strike, native/Kit.cs keeps the distance that fits them, and steps back in danger.
    if (goal.abilities?.some(({ when }) => !['danger', 'hurt', 'learn'].includes(when))) delete goal.approach;
  }
  // And the key that strikes, and what is learned by trying
  const clean = withoutForbidden(goal, never, left);
  if (left.size) notes.push(unwanted(left));
  return { goal: Object.fromEntries(Object.entries(clean).filter(([, value]) => value !== undefined)), notes, told: said.told };
}

module.exports = { saidOfKeys, actionsIn, kitOf, completed, followed, FOLLOWED };
