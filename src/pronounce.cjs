// Turns written text into the sounds the reply voice expects. The word list has most words.
// Endings, numbers, abbreviations, joined words, and made-up names are worked out here.
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const ORDINALS = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };

function number(value) {
  if (value < 20) return ONES[value];
  if (value < 100) return TENS[Math.floor(value / 10)] + (value % 10 ? ' ' + ONES[value % 10] : '');
  for (const [size, name] of [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1000, 'thousand'], [100, 'hundred']])
    if (value >= size) return number(Math.floor(value / size)) + ' ' + name + (value % size ? ' ' + number(value % size) : '');
}

function ordinal(value) {
  const parts = number(value).split(' ');
  const last = parts.pop();
  return [...parts, ORDINALS[last] ?? last.replace(/y$/, 'ie') + 'th'].join(' ');
}

const digits = (text) => [...text].map((digit) => ONES[digit]).join(' ');
const whole = (text) => text.length > 15 || /^0\d/.test(text) ? digits(text) : number(Number(text));
const year = (value) => value % 1000 < 10 ? number(value) :
  number(Math.floor(value / 100)) + ' ' + (value % 100 === 0 ? 'hundred' : (value % 100 < 10 ? 'oh ' : '') + number(value % 100));

function plainWords(text) {
  return text.normalize('NFKC')
    .replace(/[’‘]/g, "'").replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/([$€£])(\d+)(?:\.(\d\d))?\b/g, (_, sign, main, cents) => {
      const unit = { $: 'dollar', '€': 'euro', '£': 'pound' }[sign];
      return whole(main) + ' ' + unit + (main === '1' ? '' : 's') + (cents && cents !== '00' ? ' and ' + number(Number(cents)) : '');
    })
    .replace(/\b(\d{1,2}):(\d\d)\b/g, (_, hour, minute) => number(Number(hour)) + (minute === '00' ? " o'clock" : ' ' + (minute[0] === '0' ? 'oh ' : '') + number(Number(minute))))
    .replace(/\b(\d{1,12})(?:st|nd|rd|th)\b/gi, (_, value) => ordinal(Number(value)))
    .replace(/\b(\d+)\.(\d+)/g, (_, main, part) => whole(main) + ' point ' + digits(part))
    .replace(/\b(1[1-9]\d\d|20\d\d)\b/g, (value) => year(Number(value)))
    .replace(/\d+/g, (value) => ' ' + whole(value) + ' ')
    .replace(/%/g, ' percent ').replace(/&/g, ' and ').replace(/\+/g, ' plus ').replace(/@/g, ' at ').replace(/=/g, ' equals ')
    .replace(/(\p{L})\.(?=\p{L})/gu, '$1 dot ').replace(/[\\/_]+/g, ' ')
    .replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 ').replace(/\s+/g, ' ').trim();
}

const VOICELESS = /[ptkfθ]$/, HISSING = /[szʃʒʧʤ]$/;
const plural = (sound) => sound + (HISSING.test(sound) ? 'ᵻz' : VOICELESS.test(sound) ? 's' : 'z');
const past = (sound) => sound + (/[td]$/.test(sound) ? 'ᵻd' : /[ptkfθsʃʧ]$/.test(sound) ? 't' : 'd');

// A plain English guess for a word nothing else explains.
const LETTERS = [['tion', 'ʃən'], ['igh', 'I'], ['sch', 'sk'], ['th', 'θ'], ['sh', 'ʃ'], ['ch', 'ʧ'], ['ph', 'f'], ['wh', 'w'], ['ck', 'k'], ['ng', 'ŋ'],
  ['qu', 'kw'], ['oo', 'u'], ['ee', 'i'], ['ea', 'i'], ['ai', 'A'], ['ay', 'A'], ['oa', 'O'], ['ow', 'O'], ['ou', 'W'], ['oi', 'Y'], ['oy', 'Y'], ['au', 'ɔ'], ['aw', 'ɔ'],
  ['er', 'əɹ'], ['ar', 'ɑɹ'], ['or', 'ɔɹ'], ['ir', 'ɜɹ'], ['ur', 'ɜɹ'], ['a', 'æ'], ['b', 'b'], ['c', 'k'], ['d', 'd'], ['e', 'ɛ'], ['f', 'f'], ['g', 'ɡ'], ['h', 'h'],
  ['i', 'ɪ'], ['j', 'ʤ'], ['k', 'k'], ['l', 'l'], ['m', 'm'], ['n', 'n'], ['o', 'ɑ'], ['p', 'p'], ['q', 'k'], ['r', 'ɹ'], ['s', 's'], ['t', 't'], ['u', 'ʌ'], ['v', 'v'],
  ['w', 'w'], ['x', 'ks'], ['y', 'i'], ['z', 'z']];
const LONG = { a: 'A', e: 'i', i: 'I', o: 'O', u: 'u' };

function guess(word) {
  let text = word.normalize('NFD').replace(/[^a-z]/g, '').replace(/([b-df-hj-np-tv-z])\1/g, '$1');
  let sound = '';
  while (text) {
    const long = /^([aeiou])[b-df-hj-np-tv-z]e$/.exec(text);
    if (long) { sound += LONG[long[1]] + guess(text[1]); break; }
    const [letters, value] = LETTERS.find(([start]) => text.startsWith(start));
    sound += value;
    text = text.slice(letters.length);
  }
  return /[ˈ]/.test(sound) ? sound : sound.replace(/[AIOWYɑæɛɪɔʌɜiuə]/, 'ˈ$&');
}

// Sounds people make with a closed mouth. They have no vowels, but are not letters to spell out.
const HUMS = { mm: 'ˈm', mmm: 'ˈmm', mhm: 'əmhˈm', hmm: 'hˈmm', hm: 'hˈm' };

function wordSound(raw, lookup) {
  const word = raw.toLowerCase();
  if (Object.hasOwn(HUMS, word)) return HUMS[word];
  const known = lookup(word);
  // "IT" and "US" in capitals are letters only when they are not ordinary words.
  if (known) return known;
  if (/^\p{Lu}{2,5}s?$/u.test(raw) || !/[aeiouy]/.test(word)) {
    const letters = [...word.replace(/[^a-z]/g, '')];
    const several = /^\p{Lu}+s$/u.test(raw) && letters.pop();
    const sound = letters.map((letter) => letter === 'a' ? 'ˈA' : lookup(letter) ?? '').join(' ');
    return several ? plural(sound) : sound;
  }
  const base = (...stems) => stems.map(lookup).find(Boolean);
  let match;
  if ((match = /^(.+)'s$/.exec(word))) return plural(wordSound(match[1], lookup));
  if ((match = /^(.+)'$/.exec(word))) return wordSound(match[1], lookup);
  if ((match = /^(.{2,})ed$/.exec(word))) {
    const sound = base(match[1], match[1] + 'e', match[1].replace(/i$/, 'y'), match[1].replace(/(.)\1$/, '$1'));
    if (sound) return past(sound);
  }
  if ((match = /^(.{2,})ing$/.exec(word))) {
    const sound = base(match[1], match[1] + 'e', match[1].replace(/(.)\1$/, '$1'));
    if (sound) return sound + 'ɪŋ';
  }
  if ((match = /^(.{2,}?)(?:es|s)$/.exec(word))) {
    const sound = base(word.slice(0, -1), match[1], match[1].replace(/i$/, 'y'));
    if (sound) return plural(sound);
  }
  if ((match = /^(.{3,})ly$/.exec(word)) && base(match[1])) return base(match[1]) + 'li';
  if ((match = /^(.{3,})er$/.exec(word)) && base(match[1], match[1] + 'e')) return base(match[1], match[1] + 'e') + 'əɹ';
  for (let cut = word.length - 3; cut >= 3; cut--) {
    const first = lookup(word.slice(0, cut)), second = lookup(word.slice(cut));
    if (first && second) return first + second.replace(/ˈ/g, 'ˌ');
  }
  return guess(word);
}

function pronounce(text, lookup) {
  let sound = '';
  for (const [part] of plainWords(text).matchAll(/[\p{L}\p{M}]+(?:'[\p{L}]+)*'?|[.,!?;:…—]|\s[-–]\s/gu)) {
    if (/^[.,!?;:…—]$/.test(part)) sound = sound.trimEnd() + part + ' ';
    else if (/[-–]/.test(part)) sound = sound.trimEnd() + ', ';
    else sound += wordSound(part, lookup) + ' ';
  }
  return sound.trim();
}

module.exports = { pronounce, plainWords };
