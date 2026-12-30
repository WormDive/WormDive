const { likeness } = require('./word-sense.cjs');

// Picks what fits a request by its meaning as well as by its words: notes, steps that worked, older messages, and the tools of a server.
// The one word list that this program has loaded, for everything that picks what fits a request. Without it the words alone decide.
let shared = null;
const useSense = (sense) => { shared = sense; known.clear(); wordsSeen.clear(); };
const theSense = () => shared;

const KEPT_TEXTS = 6000, KEPT_WORDS = 8000;
const known = new Map(), wordsSeen = new Map();
const flat = (text) => String(text ?? '').normalize('NFKD').replace(/\p{Mn}/gu, '').normalize('NFC');
// deleteFile, delete_file, and delete-file are the same words.
const list = (text) => flat(text).replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 ').toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];

function wordOf(word) {
  let one = wordsSeen.get(word);
  if (one) return one;
  const { of, size } = shared.measure(word);
  one = { word, stem: word.length > 4 ? word.replace(/(?:ing|ed|es|s|e)$/, '') : word, of, size };
  if (wordsSeen.size >= KEPT_WORDS) wordsSeen.clear();
  wordsSeen.set(word, one);
  return one;
}

// Words with opposite meanings stand in the same places, so their numbers are alike. These few have to be told apart by name.
const OPPOSITES = [
  ['enable activate start begin show display add create make new insert install allow connect pair join play resume open merge combine einschalten aktivieren starten anzeigen einblenden hinzufugen erstellen verbinden offnen activar activa iniciar mostrar muestra anadir crear crea conectar abrir unir',
    'disable deactivate stop end hide remove delete erase uninstall block disconnect leave close pause quit cancel clear clean wipe split ausschalten deaktivieren stoppen beenden ausblenden verbergen entfernen loschen trennen teilen schliessen desactivar detener ocultar quitar borrar eliminar desconectar cerrar dividir'],
  ['bigger larger increase raise enlarge louder brighter higher grosser lauter heller aumentar', 'smaller shrink decrease reduce quieter dimmer lower kleiner leiser dunkler reducir'],
  ['upload', 'download'], ['light bright hell claro', 'dark dunkel oscuro'], ['before', 'after'],
].map((pair) => pair.map((words) => new Set(words.split(' '))));
// Without its own opposite in the other text, "stop sharing" is still the opposite of "share".
const ENDS = new Set('stop end quit leave cancel undo stoppen beenden aufhoren detener dejar'.split(' '));
// Deleting something is close to nothing else that is done with it.
const REMOVES = new Set('delete remove erase uninstall wipe loschen entfernen borrar eliminar quitar'.split(' ')), SAME_DEED = 0.18;
const removes = (a, b) => a.words.some(({ word, of }) => REMOVES.has(word) && !b.words.some((other) => likeness(of, other.of) >= SAME_DEED));
const TURNS = /\b(?:turn|switch|put|schalte|mach|stell)\b[^.!?]*?\b(on|off|up|down|an|ein|aus)\b/;
const TURNED = { on: 'enable', an: 'enable', ein: 'enable', off: 'disable', aus: 'disable', up: 'increase', down: 'decrease' };
// Mute and unmute, connect and disconnect, einblenden and ausblenden.
const undoes = (a, b) => /^(?:un|dis(?!play)|des?)/.test(a) && b.length > 3 && a.length > b.length && a.length - b.length < 4 && a.endsWith(b) || /^aus/.test(a) && /^(?:ein|an)/.test(b) && b.replace(/^(?:ein|an)/, '') === a.slice(3);

function opposed(a, b) {
  for (const { word } of a.words) for (const { word: other } of b.words) if (undoes(word, other) || undoes(other, word)) return true;
  if (a.ends !== b.ends && !((a.ends ? b : a).sides[0] & 2)) return true;
  if (removes(a, b) || removes(b, a)) return true;
  return OPPOSITES.some((_, i) => { const x = a.sides[i], y = b.sides[i]; return x && y && !(x & y); });
}

// What a text says, worked out once and kept.
function meant(text) {
  let one = known.get(text);
  if (one) return one;
  const all = list(text), turned = TURNED[TURNS.exec(all.join(' '))?.[1]], signs = turned ? [...all, turned] : all;
  one = { text, of: shared.of(all.join(' ')), words: all.map(wordOf), ends: all.some((word) => ENDS.has(word)),
    sides: OPPOSITES.map((pair) => pair.reduce((sum, side, i) => sum | (signs.some((word) => side.has(word)) ? 1 << i : 0), 0)) };
  if (known.size >= KEPT_TEXTS) known.clear();
  known.set(text, one);
  return one;
}

// How much of the words of one text the other one also says, in the same or in other words. With what is left without the best word,
// because one word in common, such as the browser in "open the browser" and "change the default browser", says little.
function covered(a, b) {
  let sum = 0, whole = 0, best = null, most = 0;
  for (const word of a) {
    let near = 0;
    for (const other of b) near = Math.max(near, word.stem === other.stem ? 1 : likeness(word.of, other.of));
    sum += near * word.size;
    whole += word.size;
    if (near * word.size > most) { most = near * word.size; best = word; }
  }
  return { all: whole ? sum / whole : 0, rest: !best ? 0 : whole > best.size ? (sum - most) / (whole - best.size) : null };
}

// { all, rest }, both from 0 (unrelated) to 1 (the same). Null when nothing can be said.
function closeness(a, b) {
  if (!a.of || !b.of) return null;
  const there = covered(a.words, b.words), back = covered(b.words, a.words), rests = [there.rest, back.rest].filter((rest) => rest !== null);
  return { all: (likeness(a.of, b.of) + there.all + back.all) / 3, rest: rests.length ? rests.reduce((sum, rest) => sum + rest, 0) / rests.length : there.all };
}

// Fingers and speech recognition miss or swap a letter. A word that is in no word list and nearly one of the words that are there is that one.
function mended(text, there) {
  if (!shared) return text;
  let all = null;
  return String(text ?? '').replace(/[\p{L}\p{M}]{5,}/gu, (shown) => {
    const word = flat(shown).toLowerCase();
    if (shared.names.has(word)) return shown;
    all ??= there();
    if (all.has(word)) return shown;
    for (const other of all) if (other[0] === word[0] && other.length > 4 && Math.abs(other.length - word.length) < 2 && slip(word, other)) return other;
    return shown;
  });
}
function slip(a, b) {
  let from = 0;
  while (from < a.length && a[from] === b[from]) from++;
  const x = a.slice(from), y = b.slice(from);
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2);
}

// What stands after one of these and is written like a name, or is an app that is known, is where something is to be done.
const PLACE = /(?:^|[\s,])(in|on|with|from|using|via|en|con|mit|bei|auf|aus)\s+(?:the\s+|my\s+)?([\p{L}\p{N}][^,.!?\n]*)/giu;
// "With photos" says what, and "in Photos" says where.
const INSIDE = /^(?:in|on|using|via|en|bei|auf)$/i;
// German writes every noun with a capital letter, so there a capital letter does not show a name.
const GERMAN = /(?:^|\s)(?:der|das|den|dem|des|ein|eine|einen|einem|einer|mein\p{L}*|ist|und|wie|wo|wer|wann|auf|aus|mit|bei|im|vom|zum|zur|von|für|nicht|ich)(?=\s|$)/iu;
const showsNames = (text) => !GERMAN.test(text);

// An app is called by its whole name or by the last word of it: Teams for Microsoft Teams.
const callsOf = (app) => { const words = list(app); return words.length ? [words.join(' '), words.at(-1)] : []; };

// An app that the request names, when it is not this one.
function elsewhere(request, own, apps) {
  const shown = showsNames(request);
  for (const [, where, what] of request.matchAll(PLACE)) {
    const words = list(what).slice(0, 4), [name] = words;
    if (!name || name.length < 2 || own.has(name)) continue;
    if (shown && /^\p{Lu}/u.test(what) || INSIDE.test(where) && words.some((_, i) => apps.has(words.slice(0, i + 1).join(' ')))) return name;
  }
  return null;
}

// How close it has to be, and how much the words besides the best one and the name of the app add to that. Tuned on one half of test/fixtures/by-meaning.cjs.
const CLOSE = 0.54, REST = 0.6, NAMED = 0.2, LOOK = 24;
// What is much less close than the best one only costs tokens.
const BEHIND = 0.8;
// The word list is an English one, in which other alphabets are single letters. There the words alone decide.
const LATIN = /^[^\p{L}]*\p{Script=Latin}(?:[^\p{L}]|\p{Script=Latin})*$/u;
// "Write the letter, then export it as PDF" is two things, and each has a note of its own.
const NEXT = /[.!?;,:\n]+|\s(?:and|then|und|dann|y|luego)\s/iu, CLAUSES = 12;

const wordSet = (entries) => new Set(entries.flatMap(({ text, app }) => [...meant(text).words, ...meant(app ?? '').words].map(({ word }) => word)));
const partsOf = (said) => { const parts = said.split(NEXT).map((part) => part.trim()).filter((part) => part.includes(' ')).slice(0, CLAUSES); return parts.length > 1 ? [said, ...parts] : [said]; };

const prepare = (texts) => { if (shared) texts.forEach(meant); };

// entries: [{ text, app }]. apps: names of other apps that are known. Gives [{ entry, score }], the best first, or null when only the words can decide.
function nearest(request, entries, { apps = [] } = {}) {
  if (!shared || !LATIN.test(request)) return null;
  const said = mended(request, () => wordSet(entries)), words = new Set(list(said)), others = new Set([...new Set([...entries.map(({ app }) => app ?? ''), ...apps])].flatMap(callsOf));
  const best = new Map();
  for (const part of partsOf(said)) {
    const { of } = meant(part), without = new Map();
    if (!of) continue;
    const found = [];
    for (const entry of entries) {
      const own = meant(entry.text), named = !!entry.app && meant(entry.app).words.some(({ word }) => words.has(word));
      if (own.of) found.push({ entry, own, named, near: likeness(of, own.of) + (named ? NAMED : 0) });
    }
    for (const { entry, own, named } of found.sort((a, b) => b.near - a.near).slice(0, LOOK)) {
      // The name of the app says where, not what.
      const app = new Set(list(entry.app)), key = named ? entry.app : '';
      if (!without.has(key)) without.set(key, named ? meant(list(part).filter((word) => !app.has(word)).join(' ')) : meant(part));
      const asked = without.get(key), close = closeness(asked, own), score = close ? close.all + close.rest * REST + (named ? NAMED : 0) : 0;
      if (score < CLOSE || score <= best.get(entry) || opposed(asked, own) || !named && elsewhere(said, new Set([...app, ...own.words.map(({ word }) => word)]), others)) continue;
      best.set(entry, score);
    }
  }
  const fits = [...best].map(([entry, score]) => ({ entry, score })).sort((a, b) => b.score - a.score);
  return fits.filter(({ score }) => score >= fits[0].score * BEHIND);
}

const closenessOf = (a, b) => { const close = closeness(a, b); return close ? close.all + close.rest * REST : 0; };
// Only the direction, for many texts that are compared at once.
const direction = (text) => shared && LATIN.test(text) ? shared.of(list(text).join(' ')) : null;

// For a search with a few words. Something always comes back when there is anything close to it, the best first.
const FOUND = 0.25, WITHIN = 0.6, MOST_FOUND = 12;
function search(request, entries) {
  if (!shared || !LATIN.test(request)) return null;
  const asked = meant(mended(request, () => wordSet(entries)));
  if (!asked.of) return null;
  const found = entries.flatMap((entry) => {
    const own = meant(entry.text), name = meant(entry.name ?? '');
    if (!own.of || opposed(asked, own)) return [];
    const all = likeness(asked.of, own.of), score = (all + Math.max(all, name.of ? likeness(asked.of, name.of) : 0) + covered(asked.words, own.words).all) / 3;
    return score >= FOUND ? [{ entry, score }] : [];
  }).sort((a, b) => b.score - a.score);
  return found.filter(({ score }) => score >= found[0].score * WITHIN).slice(0, MOST_FOUND);
}

module.exports = { useSense, theSense, prepare, nearest, search, direction, showsNames, meant, closeness, closenessOf, opposed, mended };
