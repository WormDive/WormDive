const { canHarm, jumps, onceOnly, helpsWhen, windowsKey } = require('./screen-keys.cjs');

// Which key is pressed for what while something plays. Every list of keys comes through here: a new play, a change to a running one, a setup that
// was saved, and what the notes of a game say. What is decided somewhere else would differ one day, and then the same key pauses the game in one of them.
const ESCAPES = /\b(?:jump|hop|dodge|dash|roll|block|parry|evade|duck|fly|flap)/i;
const LEAVES = /^(?:Escape|PrintScreen|Apps|Volume\w+|Media\w+|Browser\w+)$/;
const STOPS = ' stops the game or leaves it, so play does not press it.';

// “Dash”, “leap over the gap”, and “jump near the edge” are ways to get past something, also for a figure that always runs. “Dash attack” is more than that.
const PASSES = /\b(?:jump|hop|dodg|dash|roll|block|parry|evad|duck|fly|flap|leap|slid|grappl|boost)\p{L}*/giu, WHERE = /\b(?:when |if )?(?:close|near(?:by)?|far(?: away)?|distan(?:ce|t))\b/gi, COLLECTS = /^\W*(?:collect|gather|grab|pick(?: up)?)\b/i;
function strikes({ does, when } = {}) {
  if (when === 'menu') return false;
  const near = ['close', 'far'].includes(when), text = String(does ?? '').trim();
  if (!text) return near;
  if (canHarm(text) || COLLECTS.test(text)) return false;
  const rest = text.replace(PASSES, ' ');
  return ['close', 'far'].includes(helpsWhen(rest.replace(WHERE, ' '))) || near && rest === text;
}

// Whether a figure walks freely or has an opponent, so that the way to play for what always runs forward by itself (runs) is wrong for it: it would only
// jump and dodge in place. given: the call, with what its actions do in told. A target alone says nothing there, because it is often given for what has to be
// dodged. setups: other ways in which this game is or was played, and there a target counts. controls: what is known about its keys.
function walksFreely({ given = {}, told = [], setups = [], controls = [] }) {
  const ground = ({ seen, fire }) => !!seen || !!fire && fire !== 'none', keysOf = ({ abilities }) => Array.isArray(abilities) ? abilities : [];
  return ground(given) || [...told, ...keysOf(given), ...controls].some(strikes)
    || setups.some((one) => one?.how === 'keys' && (ground(one) || !!one.target?.length || keysOf(one).some(strikes)));
}
const NO_RUNNER = 'runs is only for a figure that always runs forward by itself. This one walks freely or has an opponent, so runs was left out: it would only jump and dodge in place. Say who the opponent is in target, and in actions which keys strike. It walks there and fights by itself.';

// never: the keys that the user does not want pressed. Gives a test for a key, or for several that are pressed together or one after another.
function allowed(never) {
  const parts = (keys) => String(keys).replace(/:\d+(?:ms)?/g, '').split(/[\s,>]+/).filter(Boolean).map((one) => one.split('+').map((key) => windowsKey(key) ?? key.toLowerCase())), not = [never ?? []].flat().map(parts);
  return (keys) => { const all = parts(keys); return !not.some((list) => list.every((together) => all.some((one) => together.every((key) => one.includes(key))))); };
}

// Takes out of a goal every key that the user does not want pressed, whoever named it. left: gets those that were taken out.
function withoutForbidden(goal, never, left = new Set()) {
  if (!never?.length) return goal;
  const free = allowed(never), keep = (keys) => free(keys) || !left.add(keys), made = { ...goal };
  if (goal.keys) made.keys = Object.fromEntries(Object.entries(goal.keys).map(([way, list]) => [way, [list ?? []].flat().filter(keep)]).filter(([, list]) => list.length));
  for (const [name, keysOf] of [['abilities', ({ keys }) => keys], ['actions', (keys) => String(keys).split(/:(?!\d)| - /)[0]]]) if (goal[name]) { made[name] = goal[name].filter((one) => keep(keysOf(one))); if (!made[name].length) delete made[name]; }
  if (goal.fire && goal.fire !== 'none' && !keep(goal.fireWith ?? 'LeftMouse')) { made.fire = 'none'; delete made.fireWith; }
  return made;
}
const unwanted = (left) => 'The user does not want ' + [...left].join(', ') + ' pressed, so it was left out. Do not press it in another way either.';

// keys: those that walk, jump, and reload, as the play tool takes them. abilities: { keys, does, when, every }, the most important first.
// about: what else is known about keys, in the same form. fire: the key that strikes already. how: the way of playing, if jumping with quick is possible.
// never: what the user does not want pressed, and left: a set that gets what was taken out for it.
// Gives keys and abilities as they can be played, moved, the keys that were wrong in quick, and harmful, what would stop the game.
function sortedKeys({ keys, abilities = [], about = [], never = [], left, fire = null, how }, keyFor) {
  const nameOf = (pressed) => keyFor(pressed) ?? String(pressed).replace(/\s+/g, ' ').trim().toLowerCase(), list = [], free = withoutForbidden({ keys: keys ?? {}, abilities: abilities.filter((one) => typeof one?.keys === 'string' && one.keys.trim()) }, never, left), made = { ...free.keys };
  const add = (one) => {
    const had = list.find((other) => nameOf(other.keys) === nameOf(one.keys));
    if (!had) { list.push({ ...one }); return; }
    // That nobody knew when it helps says nothing any more once somebody says what it does.
    const learned = one.when === 'learn' && had.does && !one.does;
    had.does ??= one.does; if (!learned) had.when ??= one.when; had.every ??= one.every;
  };
  for (const one of free.abilities ?? []) add(one);
  const known = (pressed) => [...list, ...about].find(({ keys: other, does }) => does && nameOf(other) === nameOf(pressed));
  // quick is one key that jumps or dodges. Keys that do something else, and several at once, are abilities.
  const quick = Array.isArray(made.quick) ? made.quick : [], moved = quick.filter((key) => { const one = known(key); return one ? one.when !== 'danger' && !ESCAPES.test(one.does) && !jumps(one.does) : quick.length > 1 && key !== 'Space'; });
  if (moved.length) { made.quick = quick.filter((key) => !moved.includes(key)); for (const key of moved) add({ keys: key }); }
  if (!made.quick?.length) delete made.quick;
  for (const one of list) {
    const other = about.find(({ keys: pressed }) => nameOf(pressed) === nameOf(one.keys));
    if (!other || other.when === 'menu' && one.does) continue;
    one.does ??= other.does; one.when ??= other.when; one.every ??= other.every;
  }
  // A key that jumps is pressed for that, and not every few seconds.
  const jump = how === 'keys' && !made.quick && list.find(({ keys: pressed, does, when }) => (!when || when === 'danger') && keyFor(pressed) && jumps(does));
  if (jump) made.quick = [keyFor(jump.keys)];
  const taken = new Set([...Object.values(made).flat(), ...(fire ? [fire] : [])]), open = list.filter((one) => !taken.has(keyFor(one.keys)));
  const leaves = (one) => one.keys.split(/[\s,+>]+/).some((part) => LEAVES.test(keyFor(part.replace(/:\d+(?:ms)?$/, '')) ?? '')) && !helpsWhen(one.does);
  const harmful = open.filter((one) => one.when === 'menu' || onceOnly(one) && canHarm(one.does) || leaves(one));
  // Nobody said when it helps. native/Kit.cs tries it now and then in different moments, and keeps those in which it did.
  const tried = (one) => one.when === 'learn' || onceOnly(one), fine = open.filter((one) => !harmful.includes(one)).map((one) => Object.fromEntries(Object.entries(one).filter(([, value]) => value !== undefined)));
  return { keys: made, abilities: [...fine.filter((one) => !tried(one)), ...fine.filter(tried).map((one) => ({ ...one, when: 'learn' }))], moved, harmful: harmful.map(({ keys: pressed }) => pressed), jump: jump || null };
}

// A key that only a page of the game has named, such as one for a sticker or for the next character, has nothing to do in a fight. It is tried all the same
// where nobody knows any better. Words that are known, such as “change view”, were said on purpose. said: more that is known about the keys, such as what this very call says.
const helpsInFight = ({ does, when }) => ['close', 'far', 'danger', 'hurt'].includes(when) || !!helpsWhen(does);
const withoutPageKeys = (abilities, said = []) => [...abilities, ...said].some((one) => one.when !== 'menu' && helpsInFight(one)) ? abilities.filter((one) => one.when !== 'learn' || helpsInFight(one) || onceOnly({ does: one.does })) : abilities;

module.exports = { withoutPageKeys, walksFreely, NO_RUNNER, allowed, withoutForbidden, unwanted, sortedKeys, STOPS };
