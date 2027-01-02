// Understands what the AI means with the input of a tool, although it is not written exactly as the tool wants it. Every refused call
// costs seconds and tokens. What is clear is put right, and the result says what was changed. What would act somewhere else, or do
// more than was asked, is never changed: places on the screen, recipients, text, file names, and numbers that pick something.

const { hexOf } = require('./drawing.cjs');

const NAMED = {
  red: '#ff0000', green: '#00c000', blue: '#0060ff', yellow: '#ffe000', orange: '#ff8c00', purple: '#8000ff', pink: '#ff60b0', white: '#ffffff', black: '#000000', gray: '#808080', grey: '#808080', cyan: '#00e0ff', brown: '#8b5a2b', gold: '#ffc800', lime: '#80ff00', magenta: '#ff00ff',
  violet: '#8f00ff', indigo: '#4b0082', navy: '#000080', teal: '#008080', turquoise: '#40e0d0', aqua: '#00ffff', maroon: '#800000', crimson: '#dc143c', coral: '#ff7f50', salmon: '#fa8072', olive: '#808000', silver: '#c0c0c0', beige: '#f5f5dc', tan: '#d2b48c', amber: '#ffbf00',
};
const COLOR = '/^#[a-fA-F0-9]{6}$/';

// A color in words: “gold yellow”, “dark red”, “golden yellow and orange”. Every word has to say something about a color, or it means something else.
const SHADES = { light: 0.45, pale: 0.45, pastel: 0.45, lighter: 0.45, dark: -0.4, deep: -0.4, darker: -0.4 }, PLAIN = /^(?:bright|pure|solid|plain|neon|vivid|medium|strong|a|an|the|very|color|colour|colored|coloured|tone|shade|of)$/;
// Two colors further apart than this have no middle that anybody could see: red and blue are not purple.
const ALIKE = 150;
// “Blue green” is one color, so there they may be further apart. “Red blue” is not, and then the last word is what it is.
const ONE_COLOR = 300;
const channels = (color) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)), written = (parts) => '#' + parts.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('');
const between = (a, b, most = ALIKE, far = a) => { const [one, other] = [a, b].map(channels); return Math.hypot(...one.map((part, i) => part - other[i])) > most ? far : written(one.map((part, i) => (part + other[i]) / 2)); };
function namedColor(word) {
  for (const name of [word, word.replace(/en$/, ''), word.replace(/(?:d?d)?ish$/, (end) => end.startsWith('dd') ? 'd' : ''), word.replace(/ish$/, 'e')]) { const found = NAMED[name] ?? (hexOf(name) && '#' + hexOf(name)); if (found) return found; }
  return null;
}
function colorInWords(said) {
  const parts = said.replace(/[-_]/g, ' ').split(/\s*(?:[,/&+]|\b(?:and|or|with)\b)\s*/).map((part) => {
    const words = part.split(/\s+/).filter((word) => word && !PLAIN.test(word)), whole = words.length > 1 && hexOf(words.join(' '));
    if (whole) return '#' + whole;
    let shade = 0, color = null, slight = false;
    for (const word of words) {
      if (Object.hasOwn(SHADES, word)) { shade = SHADES[word]; continue; }
      const next = namedColor(word);
      if (!next) return null;
      // “Reddish brown” is a brown.
      color = !color || slight ? next : /ish$/.test(word) ? color : between(color, next, ONE_COLOR, next);
      slight = /ish$/.test(word);
    }
    return color && written(channels(color).map((one) => shade > 0 ? one + (255 - one) * shade : one * (1 + shade)));
  });
  return parts.includes(null) ? null : parts.reduce((all, one) => between(all, one));
}

// #rrggbb for a color in any usual form, or null
function colorOf(value) {
  const said = value.trim().toLowerCase(), hex = /^#?([\da-f]{3}|[\da-f]{6})(?:[\da-f]{2})?$/.exec(said)?.[1] ?? /(?:#|\b0x)([\da-f]{6})\b/.exec(said)?.[1];
  if (hex) return '#' + (hex.length === 3 ? hex.replace(/./g, '$&$&') : hex);
  const parts = /^(?:rgba?)?\s*\(?\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\b/.exec(said)?.slice(1).map(Number);
  if (parts?.every((part) => part < 256)) return '#' + parts.map((part) => part.toString(16).padStart(2, '0')).join('');
  return said.length > 60 ? null : colorInWords(said);
}

// Fields left empty mean that they are not wanted.
function tidied(value, name) {
  if (Array.isArray(value)) return value.map((one) => tidied(one));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key, one]) => one !== null && one !== undefined && !(one === '' && /^(?:frameId|reply|note|color|background|object)$/.test(key))).map(([key, one]) => [key, tidied(one, key)]));
  return /^(?:color|background)$/.test(name) && typeof value === 'string' ? colorOf(value) ?? value : value;
}

// One target without a list around it, or only its color, is as clear.
function listed(input) {
  const whole = (one) => typeof one === 'string' ? { color: one } : one, list = (value) => value === undefined ? value : [value].flat().map(whole);
  return input && typeof input === 'object' ? Object.fromEntries(Object.entries(input).map(([name, value]) => [name, ['target', 'avoid'].includes(name) ? list(value) : name === 'me' ? whole(value) : value])) : input;
}

// Places and numbers that say which one
const PLACE = /^(?:x|y|dx|dy|\w*[XY])$/, PICKS = /^(?:id|tab|tabs|index|nth|which|shape|item)$/;
// More of these does more than was asked. With zero of them, nothing was wanted.
const AMOUNT = /^(?:count|times|rounds|limit|repeat|minutes|level|amount)$/;
// Lists that are as good when they are shorter
const SHORTER = /^(?:left|right|up|down|quick|reload|target|avoid|boxes|wrong|alike|names)$/;
// Words that only go to the user as a remark, and fields in which an AI thinks aloud
// Texts of which a few words less change nothing that is done. Elsewhere a name says which thing is meant, and has to be whole.
const SPARE = { say: ['text'], play: ['game', 'about'], click: ['name'], press_keys: ['name'] };
const REMARK = /^(?:reply|note)$/, ALOUD = /^(?:reply|note|notes|reason|reasoning|thought|thoughts|why|explanation|comment|comments|description|purpose|intent|frameId|more|look|action_summary)$/;
// Only these look, show, or play. With all others an unknown field may say where, whom, or under which condition.
const HARMLESS = new Set(['observe', 'read_controls', 'look_over', 'find_windows', 'find_files', 'recent_sound', 'recent_screen', 'read_web', 'play', 'walk', 'react', 'learn_object', 'find_objects', 'turn_view', 'watch_motion', 'highlight', 'annotate', 'say', 'clear_annotations', 'draw', 'draw_picture']);

const camel = (name) => name.replace(/[_\- ]+(\w)/g, (_, letter) => letter.toUpperCase());
const bare = (text) => String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const short = (value) => { const text = typeof value === 'string' ? '“' + value + '”' : JSON.stringify(value) ?? 'nothing'; return text.length > 40 ? text.slice(0, 40) + '…' : text; };
// A choice with few ways is listed. All keys would fill a page.
const choices = (values) => values.length <= 24 ? 'one of: ' + values.join(', ') : 'a usual name, such as Ctrl, Enter, Space, A, or F5';

function numberIn(text, name) {
  const [, digits, unit] = /^([+-]?\d+(?:\.\d+)?)\s*(%|px|s|sec|secs|seconds?|ms|milliseconds?)?$/i.exec(text.trim()) ?? [];
  if (digits === undefined) return null;
  const inMs = /Ms$/.test(name), inSeconds = /seconds$/i.test(name);
  if (/^m/i.test(unit ?? '') ? !inMs : /^s/i.test(unit ?? '') ? !inSeconds : false) return null;
  return Number(digits);
}

// Tries to put one problem right. Gives what it changed in words, '' when that is not worth a word, or null when it cannot.
function repair(issue, input, tool) {
  const { code, path } = issue, name = String(path.at(-1) ?? ''), holder = path.slice(0, -1).reduce((part, key) => part?.[key], input);
  const where = path.map((part) => typeof part === 'number' ? part + 1 : part).join(' '), at = path.length ? holder?.[path.at(-1)] : input;
  // For a number in a list, the name of the list says what it is.
  const named = typeof path.at(-1) === 'number' ? String(path.findLast((part) => typeof part === 'string') ?? '') : name;
  const put = (value, words = '') => { holder[path.at(-1)] = value; return words; };
  if (code === 'unrecognized_keys') {
    const told = [];
    for (const key of issue.keys) {
      const right = tool === 'draw_picture' && key === 'd' ? 'path' : camel(key);
      if (right !== key && !(right in at)) { at[right] = at[key]; delete at[key]; continue; }
      if (!HARMLESS.has(tool) && !ALOUD.test(key)) return null;
      delete at[key];
      if (!ALOUD.test(key)) told.push(key);
    }
    return told.length ? 'left out ' + told.join(', ') + ', which this tool does not know' : '';
  }
  if (!path.length || !holder || typeof holder !== 'object') return null;
  if (code === 'invalid_type') {
    const { expected } = issue;
    if (at === undefined) return null;
    if (['int', 'integer', 'number'].includes(expected) && typeof at === 'number' && Number.isFinite(at)) return PICKS.test(named) ? null : put(Math.round(at));
    if (['int', 'integer', 'number'].includes(expected) && typeof at === 'string') { const value = numberIn(at, named); return value === null ? null : put(value); }
    if (expected === 'boolean' && /^(?:true|false|yes|no)$/i.test(String(at))) return put(/^(?:true|yes)$/i.test(at));
    if (expected === 'string' && typeof at === 'number') return put(String(at));
    if (['array', 'object', 'record'].includes(expected) && typeof at === 'string' && /^\s*[[{]/.test(at)) { try { const value = JSON.parse(at); return put(value); } catch { return null; } }
    if (expected === 'array' && /^keys$/.test(name) && typeof at === 'string') return put(keysIn(at));
    if (expected === 'array' && at !== '' && ['string', 'object', 'number'].includes(typeof at)) return put([at]);
    return null;
  }
  if (code === 'invalid_value' || code === 'invalid_union') {
    // “Ctrl+C” in one piece
    if (Array.isArray(holder) && typeof at === 'string' && named === 'keys' && at.length > 1 && /[+]/.test(at)) { holder.splice(path.at(-1), 1, ...keysIn(at)); return ''; }
    const fit = typeof at === 'string' ? (issue.values ?? []).filter((value) => bare(value) === bare(at)) : [];
    return fit.length === 1 && fit[0] !== at ? put(fit[0]) : null;
  }
  if (code === 'invalid_format' && typeof at === 'string') {
    if (issue.pattern === COLOR) {
      const color = colorOf(at);
      if (color) return put(color);
      // A mark is as useful in the usual color. What is looked for by its color is not.
      if (!['highlight', 'annotate', 'say'].includes(tool)) return null;
      delete holder[name];
      return where + ' ' + short(at) + ' is no color, so the usual one was taken';
    }
    if (name === 'ref') { const inside = /^[\s[<(#"'@]*(?:ref\s*[=:]\s*)?["']?((?:\d+\.)?[a-z]{2}\d+)[\s\])>"']*$/i.exec(at)?.[1]; return inside && inside !== at ? put(inside.toLowerCase()) : null; }
    if (name === 'url' && /^(?:[a-z\d-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i.test(at.trim())) return put('https://' + at.trim());
    return null;
  }
  if (code === 'too_big' || code === 'too_small') {
    const big = code === 'too_big', limit = big ? issue.maximum : issue.minimum;
    if (issue.origin === 'number' || issue.origin === 'int') {
      if (!Number.isFinite(at) || PLACE.test(named) && !/^d[xy]$/.test(named) || PICKS.test(named) || !big && (AMOUNT.test(named) || at < 0 && limit >= 0)) return null;
      return put(limit, where + ' was ' + at + ', and ' + limit + ' is the ' + (big ? 'most' : 'least'));
    }
    if (issue.origin === 'array' && big && SHORTER.test(name)) return put(at.slice(0, limit), 'only the first ' + limit + ' of ' + where + ' were taken');
    if (issue.origin === 'string' && big && (REMARK.test(name) || Object.hasOwn(SPARE, tool) && SPARE[tool].includes(name))) return put(at.slice(0, limit - 1).replace(/\s+\S*$/, '') + '…');
    // Nothing in it is the same as leaving it out. If it is needed, the next look says so.
    if (!big && (at === '' || Array.isArray(at) && !at.length && HARMLESS.has(tool)) && name && !Array.isArray(holder)) { delete holder[name]; return ''; }
  }
  return null;
}

const keysIn = (text) => text === '+' ? ['+'] : text.split(/\s*\+\s*(?=.)|\s*,\s*(?=\S)/).filter(Boolean);

// What is wrong, in words that say what to give
function plainly(issues, input) {
  const said = issues.map((issue) => {
    const { code, path } = issue, where = path.map((part) => typeof part === 'number' ? part + 1 : part).join(' ') || 'The input', value = path.reduce((part, key) => part?.[key], input);
    const limits = { string: ' characters', array: ' entries' }[issue.origin] ?? '';
    if (code === 'unrecognized_keys') return (path.length ? where + ': ' : '') + issue.keys.join(', ') + ' is not known here. Leave it out, or use another field';
    if (code === 'invalid_type') return where + (value === undefined ? ' is missing. It has to be ' : ' is ' + short(value) + ' and has to be ') + ({ int: 'a whole number', number: 'a number', string: 'text', array: 'a list', object: 'an object', boolean: 'true or false' }[issue.expected] ?? issue.expected);
    if (code === 'invalid_value') return where + (value === undefined ? ' is missing. Give ' : ' is ' + short(value) + '. Give ') + choices(issue.values);
    if (code === 'invalid_union') return where + ' is ' + short(value) + ', which is not known. Give ' + choices([...new Set((issue.errors ?? []).flat().flatMap(({ values = [] }) => values))]);
    if (code === 'too_big') return where + ' is too ' + (limits ? 'long' : 'large') + '. At most ' + issue.maximum + limits;
    if (code === 'too_small') return where + (value === '' ? ' is empty' : ' is too ' + (limits ? 'short' : 'small') + '. At least ' + issue.minimum + limits);
    if (code === 'invalid_format') return where + ' is ' + short(value) + ', which has the wrong form' + (issue.pattern === COLOR ? '. Give a color as #rrggbb' : path.at(-1) === 'ref' ? '. Give the short name from read_web, such as ab12' : path.at(-1) === 'url' ? '. Give a whole address with https://' : '');
    return (path.length ? where + ': ' : '') + String(issue.message).replace(/\.$/, '');
  });
  return [...new Set(said)].slice(0, 4).join('. ') + '. Nothing was performed.';
}

// current: gives the id of the look that the AI has now, or null. Only asked when none was given.
function fitted({ schema }, given, tool, current = () => null) {
  if (typeof given === 'string' && /^\s*\{/.test(given)) try { given = JSON.parse(given); } catch { /* Said below */ }
  const first = schema.safeParse(given);
  if (first.success) return { input: first.data, changed: [] };
  const input = tidied(tool === 'play' ? listed(given) : given), changed = [];
  for (let round = 0; ; round++) {
    const now = schema.safeParse(input);
    if (now.success) return { input: now.data, changed };
    let some = false;
    // The same value can have several problems. Once it was changed, the next look says what is left.
    const seen = new Set();
    const open = now.error.issues.filter((issue) => {
      const { code, path } = issue;
      if (code === 'invalid_type' && path.length === 1 && path[0] === 'frameId' && input.frameId === undefined) { const id = current(input); if (id) { input.frameId = id; some = true; return false; } return true; }
      const spot = path.join(' ');
      if (seen.has(spot)) return false;
      const done = round < 6 && input && typeof input === 'object' ? repair(issue, input, tool) : null;
      if (done === null) return true;
      seen.add(spot);
      some = true;
      if (done) changed.push(done);
      return false;
    });
    // One wrong shape does not keep a whole picture from being drawn. It stays empty, so the numbers of the others still fit.
    const bad = tool === 'draw_picture' && open.every(({ path }) => path[0] === 'shapes' && typeof path[1] === 'number') ? [...new Set(open.map(({ path }) => path[1]))] : [];
    if (bad.length && bad.length < input.shapes.length && round < 6) {
      changed.push('left out a shape: ' + plainly(open, input).replace(' Nothing was performed.', ''));
      for (const index of bad) input.shapes[index] = {};
      continue;
    }
    // One that cannot be put right ends it, and then nothing at all happens.
    if (open.length || !some) throw new Error(plainly(open.length ? open : now.error.issues, input));
  }
}

module.exports = { fitted, plainly, colorOf };
