const { clock, lasting, moment } = require('./when.cjs');

// Questions with one exact answer that a PC can work out by itself: sums in words, units, dates, times elsewhere, and chance.
// Every rule covers the whole sentence. Whatever needs a source, such as an exchange rate or the sunset, is for the AI.
const DAY = 86_400_000;
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }, BIG = { hundred: 100, thousand: 1000, million: 1e6, billion: 1e9 };
const WORD = [...ONES, ...Object.keys(TENS), ...Object.keys(BIG)].join('|');
const N = String.raw`(-?\d+(?:\.\d+)?)`;

// "Two hundred and five" is 205, and "three and a half" is 3.5.
function digits(text) {
  return text.replace(/(\d),(?=\d{3}\b)/g, '$1').replace(new RegExp(String.raw`\b(?:(?:an? )(?=hundred|thousand|million|billion))?(?:${WORD})(?:(?:[\s-]+(?:and\s+)?)(?:${WORD}))*\b`, 'g'), (found) => {
    const list = found.replace(/^an? /, '').split(/[\s-]+/).filter((word) => word !== 'and');
    let total = 0, part = 0, last = Infinity;
    for (const word of list) {
      const size = BIG[word];
      if (size === 100) { part = (part || 1) * 100; last = 100; continue; }
      if (size) { total += (part || 1) * size; part = 0; last = Infinity; continue; }
      const value = TENS[word] ?? ONES.indexOf(word);
      // "Four eight" are two numbers, and so are "twenty twenty".
      if (last <= 19 || last < 100 && value > 9) return found;
      part += value;
      last = value;
    }
    return String(total + part);
  }).replace(/(\d+) and a half\b/g, '$1.5').replace(/(\d+) and a quarter\b/g, '$1.25').replace(/(\d+) and three quarters\b/g, '$1.75');
}

const show = (value) => {
  const near = Number(value.toPrecision(Math.abs(value) >= 1000 ? 9 : 5));
  return { text: near.toLocaleString('en-US', { maximumFractionDigits: Math.abs(near) >= 1 ? 3 : 8 }), exact: Math.abs(near - value) <= Math.abs(value) * 1e-10 && Number(near.toFixed(Math.abs(near) >= 1 ? 3 : 8)) === near };
};
const that = (value, unit = '') => { const { text, exact } = show(value); return 'That’s ' + (exact ? '' : 'about ') + text + unit + '.'; };
const money = (value) => '$' + value.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 });

// Each unit in one base unit of its kind, with the names people use for it. The first name is the one that is said.
const UNITS = {
  length: { meter: [1, 'metre', 'm'], kilometer: [1000, 'kilometre', 'km'], centimeter: [0.01, 'centimetre', 'cm'], millimeter: [0.001, 'millimetre', 'mm'], mile: [1609.344, 'mi'], yard: [0.9144, 'yd'], foot: [0.3048, 'feet', 'ft'], inch: [0.0254, 'inches', 'in'], 'nautical mile': [1852], 'light year': [9.4607304725808e15] },
  weight: { kilogram: [1, 'kilo', 'kg'], gram: [0.001, 'g'], milligram: [1e-6, 'mg'], pound: [0.45359237, 'lb', 'lbs'], ounce: [0.028349523125, 'oz'], stone: [6.35029318, 'stones'], ton: [907.18474, 'short ton'], tonne: [1000, 'metric ton'] },
  volume: { liter: [1, 'litre', 'l'], milliliter: [0.001, 'millilitre', 'ml'], gallon: [3.785411784, 'gal'], quart: [0.946352946], pint: [0.473176473], cup: [0.2365882365], 'fluid ounce': [0.0295735295625, 'fl oz'], tablespoon: [0.01478676478125, 'tbsp'], teaspoon: [0.00492892159375, 'tsp'] },
  area: { 'square meter': [1, 'square metre', 'sqm', 'm2'], 'square kilometer': [1e6, 'square kilometre'], 'square foot': [0.09290304, 'square feet', 'sq ft', 'sqft'], 'square inch': [0.00064516, 'square inches'], 'square yard': [0.83612736], 'square mile': [2589988.110336], acre: [4046.8564224], hectare: [10000, 'ha'] },
  speed: { 'mile per hour': [0.44704, 'mph', 'miles per hour', 'miles an hour'], 'kilometer per hour': [1 / 3.6, 'kph', 'kmh', 'km/h', 'kilometers per hour', 'kilometres per hour', 'kilometers an hour'], 'meter per second': [1, 'm/s', 'meters per second', 'metres per second'], knot: [0.514444444] },
  time: { second: [1, 'sec'], millisecond: [0.001, 'ms'], minute: [60, 'min'], hour: [3600, 'hr'], day: [86400], week: [604800] },
  data: { byte: [1], kilobyte: [1e3, 'kb'], megabyte: [1e6, 'mb', 'meg'], gigabyte: [1e9, 'gb', 'gig'], terabyte: [1e12, 'tb'] },
};
const KNOWN = new Map();
for (const [kind, units] of Object.entries(UNITS)) for (const [name, [size, ...more]] of Object.entries(units)) for (const one of [name, ...more]) for (const said of [one, one.length > 2 && !/s$/.test(one) ? one + 's' : one]) if (!KNOWN.has(said)) KNOWN.set(said, { kind, name, size });
const WARM = { c: 'Celsius', celsius: 'Celsius', centigrade: 'Celsius', f: 'Fahrenheit', fahrenheit: 'Fahrenheit', kelvin: 'kelvin' };
const quoted = (words) => [...words].sort((a, b) => b.length - a.length).map((word) => word.replace(/[/]/g, '\\$&')).join('|');
const UNIT = `(${quoted(KNOWN.keys())})`, HEAT = `(?:degrees? )?(${quoted(Object.keys(WARM))})`, AMOUNT = String.raw`(?:${N} ?|(an?|half an?|a quarter of an?) )`;
const IRREGULAR = { foot: 'feet', inch: 'inches', 'square foot': 'square feet', 'square inch': 'square inches', stone: 'stone' };
const many = (name) => IRREGULAR[name] ?? (/ per /.test(name) ? name.replace(' per ', 's per ') : name + 's');
const amountOf = (number, words) => number !== undefined ? Number(number) : /half/.test(words) ? 0.5 : /quarter/.test(words) ? 0.25 : 1;

function converted(value, from, into) {
  let a = KNOWN.get(from), b = KNOWN.get(into);
  if (!a || !b) return null;
  // An ounce of something that is measured in cups is a fluid ounce.
  if (a.kind === 'volume' && b.name === 'ounce') b = KNOWN.get('fluid ounce');
  if (b.kind === 'volume' && a.name === 'ounce') a = KNOWN.get('fluid ounce');
  if (a.kind !== b.kind || a === b || a.name === b.name) return null;
  const result = value * a.size / b.size, { text, exact } = show(result), name = text === '1' ? b.name : many(b.name);
  let more = '';
  if (b.name === 'foot' && !Number.isInteger(result) && result > 1 && result < 100) {
    const inches = Math.round(result * 12);
    more = ', or ' + Math.floor(inches / 12) + ' feet ' + inches % 12;
  }
  // Windows counts in steps of 1,024.
  const steps = a.kind === 'data' ? Math.round(Math.log10(a.size / b.size) / 3) : 0;
  if (steps > 0) more = ', or ' + (value * 1024 ** steps).toLocaleString('en-US') + ' the way Windows counts';
  return 'That’s ' + (exact ? '' : 'about ') + text + ' ' + name + more + '.';
}

function degrees(value, from, into) {
  const a = WARM[from], b = WARM[into ?? (WARM[from] === 'Celsius' ? 'f' : 'c')];
  if (a === b) return null;
  const c = a === 'Celsius' ? value : a === 'kelvin' ? value - 273.15 : (value - 32) / 1.8, result = b === 'Celsius' ? c : b === 'kelvin' ? c + 273.15 : c * 1.8 + 32;
  const text = (Math.round(result * 10) / 10).toLocaleString('en-US');
  return c < -273.15 ? null : 'That’s ' + (Math.abs(result * 10 - Math.round(result * 10)) < 1e-9 ? '' : 'about ') + text + (b === 'kelvin' ? ' kelvin.' : ' degrees ' + b + '.');
}

const ASKED = String.raw`(?:(?:what(?:.s| is| are)|how much is|calculate|work out|figure out|tell me) )?(?:the )?`;
const SUMS = [
  [String.raw`${ASKED}(square|cube) root of ${N}`, (kind, a) => kind === 'square' ? a >= 0 && that(Math.sqrt(a)) : that(Math.cbrt(a))],
  [String.raw`${ASKED}${N} (?:to the power of|to the|raised to(?: the power of)?) ${N}(?:st|nd|rd|th)?(?: power)?`, (a, b) => that(a ** b)],
  [String.raw`${ASKED}${N} cubed`, (a) => that(a ** 3)],
  [String.raw`${ASKED}${N} ?(?:%|percent) off(?: of)? \$?${N}(?: dollars| bucks)?`, (a, b) => a <= 100 && 'That’s ' + money(b * (1 - a / 100)) + ', so you save ' + money(b * a / 100) + '.'],
  [String.raw`${ASKED}(?:an? )?${N} ?(?:%|percent) tip (?:on|for|of) (?:an? )?\$?${N}(?: dollars?| bucks)?(?: bill| check)?`, (a, b) => { const tip = Math.round(b * a + 1e-7) / 100; return a <= 100 && 'The tip is ' + money(tip) + ', which makes ' + money(b + tip) + ' in all.'; }],
  [String.raw`(?:if )?(?:the |my |our )?bill (?:is|was|comes to) \$?${N}(?: dollars?| bucks)?,? (?:and )?(?:what.?s|what is|how much is|what would be) (?:an? |the )?${N} ?(?:%|percent) tip`, (a, b) => { const tip = Math.round(a * b + 1e-7) / 100; return b <= 100 && 'The tip is ' + money(tip) + ', which makes ' + money(a + tip) + ' in all.'; }],
  [String.raw`${ASKED}(half|a third|a quarter|an? (?:fourth|fifth|eighth|tenth)|three quarters|2 thirds|3 quarters|3 fourths) of \$?${N}`, (part, a) => that(a * ({ half: 1 / 2, 'a third': 1 / 3, 'a quarter': 1 / 4, 'a fourth': 1 / 4, 'a fifth': 1 / 5, 'an eighth': 1 / 8, 'a tenth': 1 / 10, '2 thirds': 2 / 3 }[part] ?? 3 / 4))],
  [String.raw`${ASKED}${N} (?:plus|\+) ${N} ?(?:%|percent)`, (a, b) => that(a * (1 + b / 100))],
  [String.raw`${ASKED}${N} (?:minus|-) ${N} ?(?:%|percent)`, (a, b) => that(a * (1 - b / 100))],
  [String.raw`(?:what|how many) percent(?:age)? of ${N} is ${N}`, (a, b) => a && that(b / a * 100, '%')],
  [String.raw`(?:what|how many) percent(?:age)? is ${N} (?:out )?of ${N}`, (a, b) => b && that(a / b * 100, '%')],
  [String.raw`(?:split|divide) (\$)?${N}( dollars| bucks)? (?:between|among|by|into|with|across) (?:the )?${N}(?: of us| people| persons?| friends| ways| parts)?`, (sign, a, word, b) => b > 0 && (sign || word ? 'That’s ' + (Number.isInteger(a / b * 100) ? '' : 'about ') + money(a / b) + ' each.' : that(a / b))],
  [String.raw`${ASKED}${N} ?\/ ?${N} (?:as|in|to) (?:an? )?(decimal|percent(?:age)?)`, (a, b, kind) => b && (kind === 'decimal' ? that(a / b) : that(a / b * 100, '%'))],
  [String.raw`${ASKED}(?:average|mean) of ((?:-?\d+(?:\.\d+)?(?:,? and |, ?| ))+-?\d+(?:\.\d+)?)`, (list) => { const all = list.match(/-?\d+(?:\.\d+)?/g).map(Number); return that(all.reduce((sum, one) => sum + one, 0) / all.length); }],
  [String.raw`${ASKED}${N} factorial`, (a) => Number.isInteger(a) && a >= 0 && a <= 18 && that(Array.from({ length: a }, (_, i) => i + 1).reduce((all, one) => all * one, 1))],
  [String.raw`(?:${ASKED}|convert )${N} (?:in|to|into|as) (hex|hexadecimal|binary)`, (a, kind) => Number.isInteger(a) && a >= 0 && 'That’s ' + a.toString(kind === 'binary' ? 2 : 16).toUpperCase() + ' in ' + (kind === 'binary' ? 'binary' : 'hex') + '.'],
];

const HEAD = String.raw`(?:(?:what(?:.s| is)|how much is|convert|change|turn) )?`;
const MEASURES = [
  [String.raw`how many ${UNIT} (?:(?:are |is )?(?:there )?in|is|are|make(?: up)?|equals?) ${AMOUNT}${UNIT}`, (into, number, words, from) => converted(amountOf(number, words), from, into)],
  [String.raw`${HEAD}${AMOUNT}${UNIT} (?:to|in|into|as) ${UNIT}`, (number, words, from, into) => converted(amountOf(number, words), from, into)],
  [String.raw`${HEAD}${N} ?(?:foot|feet|ft|') ?${N}(?: ?(?:inch|inches|in|"))? (?:to|in|into|as) ${UNIT}`, (feet, inches, into) => inches < 12 && converted(feet * 12 + inches, 'inch', into)],
  [String.raw`${HEAD}${N} ?°? ?${HEAT} (?:to|in|into|as) ${HEAT}`, (value, from, into) => degrees(value, from, into)],
  [String.raw`${HEAD}${N} degrees (?:to|in|into) ${HEAT}`, (value, into) => WARM[into] !== 'kelvin' && degrees(value, WARM[into] === 'Celsius' ? 'f' : 'c', into)],
];

const CHANCE = [
  [String.raw`(?:flip|toss|throw) a coin(?: for me)?|heads or tails|coin (?:flip|toss)`, (_now, random) => random() < 0.5 ? 'Heads.' : 'Tails.'],
  [String.raw`(?:roll|throw) (?:a|the|one) (?:dice|die)`, (_now, random) => 'You rolled a ' + (1 + Math.floor(random() * 6)) + '.'],
  [String.raw`(?:roll|throw) (?:a )?(?:2|a pair of|the) dice`, (_now, random) => { const [a, b] = [0, 0].map(() => 1 + Math.floor(random() * 6)); return 'You rolled ' + a + ' and ' + b + ', so ' + (a + b) + '.'; }],
  [String.raw`(?:roll|throw) a d ?(\d{1,3})`, (sides, _now, random) => sides > 1 && 'You rolled a ' + (1 + Math.floor(random() * sides)) + '.'],
  [String.raw`(?:pick|choose|give me|tell me|generate|say) (?:me )?(?:a |any )?(?:random )?number (?:between|from) (\d{1,9}) (?:and|to|through) (\d{1,9})`, (a, b, _now, random) => b > a && 'I picked ' + (a + Math.floor(random() * (b - a + 1))).toLocaleString('en-US') + '.'],
];

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'], WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const nth = (year, month, weekday, count) => { const first = new Date(year, month, 1).getDay(); return new Date(year, month, 1 + (weekday - first + 7) % 7 + (count - 1) * 7); };
function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30, l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return new Date(year, Math.floor((h + l - 7 * m + 114) / 31) - 1, (h + l - 7 * m + 114) % 31 + 1);
}
const on = (month, day) => (year) => new Date(year, month - 1, day);
const EVERYWHERE = { christmas: on(12, 25), 'christmas day': on(12, 25), 'christmas eve': on(12, 24), xmas: on(12, 25), 'new years': on(1, 1), 'new year': on(1, 1), 'new years day': on(1, 1), 'new years eve': on(12, 31), halloween: on(10, 31), 'valentines day': on(2, 14), valentines: on(2, 14), 'st patricks day': on(3, 17), 'april fools': on(4, 1), 'april fools day': on(4, 1), 'boxing day': on(12, 26),
  easter, 'easter sunday': easter, 'good friday': (year) => new Date(easter(year).getTime() - 2 * DAY + DAY / 2), 'easter monday': (year) => new Date(easter(year).getTime() + DAY + DAY / 2) };
// These are on other days elsewhere, so they only count for somebody who lives there.
const AMERICAN = { thanksgiving: (year) => nth(year, 10, 4, 4), 'thanksgiving day': (year) => nth(year, 10, 4, 4), 'black friday': (year) => new Date(nth(year, 10, 4, 4).getTime() + DAY + DAY / 2), 'mothers day': (year) => nth(year, 4, 0, 2), 'fathers day': (year) => nth(year, 5, 0, 3), 'labor day': (year) => nth(year, 8, 1, 1), 'independence day': on(7, 4), 'the fourth of july': on(7, 4), 'fourth of july': on(7, 4),
  'memorial day': (year) => { const last = new Date(year, 5, 0); return new Date(year, 4, last.getDate() - (last.getDay() + 6) % 7); }, juneteenth: on(6, 19), 'veterans day': on(11, 11), 'presidents day': (year) => nth(year, 1, 1, 3), 'martin luther king day': (year) => nth(year, 0, 1, 3) };
const zonesOf = (region) => { const place = new Intl.Locale('und-' + region); return place.getTimeZones?.() ?? place.timeZones ?? []; };
const here = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const midnight = (time) => new Date(new Date(time).setHours(0, 0, 0, 0));
const between = (a, b) => Math.round((midnight(b) - midnight(a)) / DAY);
const say = (date, now) => date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', ...(date.getFullYear() !== new Date(now).getFullYear() && { year: 'numeric' }) });
const count = (value, name) => value.toLocaleString('en-US') + ' ' + name + (value === 1 ? '' : 's');

// A day as people name it. past: the last one and not the next. Null when it is none.
function dayOf(said, now, { past = false, us = zonesOf('US').includes(here()) } = {}) {
  const text = said.replace(/^(?:on|the) (?!fourth of july)/, '').replace(/['’]/g, '').replace(/\./g, '').trim(), today = midnight(now), year = today.getFullYear();
  const near = (of) => { const date = of(year); return past ? date > today ? of(year - 1) : date : date < today ? of(year + 1) : date; };
  if (/^(?:today|tomorrow|yesterday)$/.test(text)) return new Date(year, today.getMonth(), today.getDate() + { today: 0, tomorrow: 1, yesterday: -1 }[text]);
  const [, name, which] = /^(.+?)(?: (this year|next year|last year|(?:in |of )?\d{4}))?$/.exec(text), exact = which && (/\d/.test(which) ? Number(which.match(/\d{4}/)[0]) : year + { this: 0, next: 1, last: -1 }[which.slice(0, 4).trim()]);
  const known = EVERYWHERE[name] ?? (us ? AMERICAN[name] : undefined);
  if (known) return midnight(exact ? known(exact) : near(known));
  const found = new RegExp(`^(${MONTHS.map((month) => month.slice(0, 3) + `(?:${month.slice(3) || ''})?`).join('|')}|sept) (\\d{1,2})(?:st|nd|rd|th)?,?$`).exec(name) ?? (/^(\d{1,2})(?:st|nd|rd|th)?(?: of)? ([a-z]+)$/.exec(name) ?? []).toSpliced(1, 2, ...(/^(\d{1,2})(?:st|nd|rd|th)?(?: of)? ([a-z]+)$/.exec(name)?.slice(1).reverse() ?? []));
  const month = found[1] ? MONTHS.findIndex((one) => one.startsWith(found[1].slice(0, 3)) && (found[1] === 'sept' || one === found[1] || found[1].length === 3)) : -1, day = Number(found[2]);
  if (month >= 0 && day) {
    const of = (one) => new Date(one, month, day), date = exact ? of(exact) : near(of);
    return date.getDate() === day ? date : null;
  }
  const weekday = WEEK.indexOf(name.replace(/^(?:this|this coming|the coming|coming) /, ''));
  return weekday < 0 || exact ? null : new Date(year, today.getMonth(), today.getDate() + (past ? -((today.getDay() - weekday + 7) % 7 || 7) : (weekday - today.getDay() + 7) % 7 || 7));
}

const SHORT = { nyc: 'new york', la: 'los angeles', utc: 'utc', gmt: 'utc', 'the uk': 'united kingdom', uk: 'united kingdom', england: 'united kingdom', uae: 'united arab emirates', 'the netherlands': 'netherlands', 'the philippines': 'philippines', holland: 'netherlands', korea: 'south korea', 'eastern time': 'new york', 'central time': 'chicago', 'mountain time': 'denver', 'pacific time': 'los angeles' };
let places = null;
// The time zone of a city or of a country that has only one. Windows and Electron bring that list along.
function zoneOf(said) {
  const name = SHORT[said] ?? said, plain = (text) => text.normalize('NFKD').replace(/\p{Mn}/gu, '').toLowerCase().replace(/[_-]/g, ' ');
  if (name === 'utc') return 'UTC';
  if (!places) {
    places = new Map();
    for (const zone of Intl.supportedValuesOf('timeZone')) places.set(plain(zone.split('/').at(-1)), zone);
    for (const [city, old] of [['kolkata', 'calcutta'], ['kyiv', 'kiev'], ['ho chi minh city', 'saigon'], ['yangon', 'rangoon'], ['kathmandu', 'katmandu']]) if (!places.has(city) && places.has(old)) places.set(city, places.get(old));
    const names = new Intl.DisplayNames('en', { type: 'region' });
    for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) {
      const code = String.fromCharCode(a, b);
      let country;
      try { country = names.of(code); } catch { continue; }
      if (country === code || places.has(plain(country))) continue;
      const zones = zonesOf(code), shown = (zone, at) => new Date(at).toLocaleString('en-US', { timeZone: zone });
      // One time in the whole country, in summer and in winter.
      if (zones.length && zones.every((zone) => [0, 182].every((days) => shown(zone, 1.79e12 + days * DAY) === shown(zones[0], 1.79e12 + days * DAY)))) places.set(plain(country), zones[0]);
    }
  }
  return places.get(plain(name));
}

const IS = String.raw`(?:what(?:.s| is| was)|when(?:.s| is| was))`, THERE = String.raw`(?:are (?:there |left )?|is it |do (?:i|we) have |left |more )*(?:left )?`;
const DATES = [
  [String.raw`how (?:many (days?|weeks?|months?|sleeps)|(long)) ${THERE}(?:until|till|til|to|before) (.{3,40})`, (unit, long, said, now, options) => {
    const time = long && /^(?:\d{1,2}(?::\d{2})?(?: ?[ap]\.?m\.?)?(?: o.?clock)?|noon|midnight)$/.test(said) ? moment(said, null, now) : null;
    if (time) return 'It’s ' + lasting(time - now) + ' until ' + clock(time) + '.';
    const date = dayOf(said, now, options);
    return !date ? null : left(between(now, date), unit, date, now, 'until');
  }],
  [String.raw`how (?:many (days?|weeks?|months?)|(long)) (?:has it been|is it|has passed|have passed|ago was|ago is)?(?: ?since)? ?(.{3,40})`, (unit, long, said, now, options) => {
    const date = dayOf(said.replace(/^since /, ''), now, { ...options, past: true });
    return date && date <= now ? left(between(date, now), unit, date, now, 'since') : null;
  }, /since|ago/],
  [String.raw`(?:${IS} (?:the )?date (?:is |was )?(?:on |for |of )?|(?:what|which) date is (?:on )?|when is |what.?s )(next|this|this coming|the coming|last) (${WEEK.join('|')})`, (which, weekday, now) => {
    const day = WEEK.indexOf(weekday), ahead = (day - new Date(now).getDay() + 7) % 7 || 7, at = (days) => say(new Date(midnight(now).setDate(new Date(now).getDate() + days)), now);
    if (which === 'last') return 'Last ' + at(ahead - 7 ? ahead - 7 : -7) + '.';
    // In the middle of a week, “next Friday” means either of two to people.
    return which !== 'next' || ahead === 7 ? 'That’s ' + at(ahead) + '.' : 'This ' + at(ahead) + ', and the one after that is ' + at(ahead + 7).replace(/^\w+, /, '') + '.';
  }],
  [String.raw`${IS} (?:the )?(?:date|day) (?:of |on |for )?(tomorrow|yesterday)`, (said, now) => { const text = say(dayOf(said, now), now); return (said === 'tomorrow' ? 'Tomorrow is ' : 'Yesterday was ') + text + '.'; }],
  [String.raw`(?:what|which) (?:day|weekday|day of the week) (?:of the week )?(?:is|was|will|does|did) (.{3,40}?)(?: (?:be|fall|land)(?: on)?| on)?`, (said, now, options) => {
    const date = /^(?:it|today|that|this)\b/.test(said) ? null : dayOf(said, now, options);
    return date && say(date, now) + '.';
  }],
  [String.raw`(?:when|what day|what date) (?:is|.s|was) (.{3,40})`, (said, now, options) => { const date = WEEK.includes(said) || /^(?:today|tomorrow|yesterday)$/.test(said) ? null : dayOf(said, now, options); return date && 'That’s ' + say(date, now) + '.'; }],
  [String.raw`(?:${IS}|(?:what|which) (?:date|day) (?:is|was|will it be)|when is|(?:what|which) (?:will|would) (?:the (?:date|day)|it) be)(?: the date)?(?: in)? (\d{1,4}|an?) (day|week|month|year)s?(?: (from (?:now|today)|ago|before today|after today))?`, (number, unit, way, now, _options, all) => {
    // “What is 3 days” asks for something else.
    if (!way && !/ in (?:\d|an? )/.test(all)) return null;
    const date = midnight(now), by = (Number(number) || 1) * (/ago|before/.test(way) ? -1 : 1), day = date.getDate();
    if (unit === 'day' || unit === 'week') date.setDate(day + by * (unit === 'week' ? 7 : 1));
    else {
      date.setDate(1);
      date.setMonth(date.getMonth() + by * (unit === 'year' ? 12 : 1));
      date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()));
    }
    return 'That’s ' + say(date, now) + '.';
  }],
  [String.raw`(?:how old (?:is|are|would|am) (?:someone|somebody|a person|you|i|be)(?: be)?(?: if)?(?: (?:i|you|they) (?:was|were))? born in|how old am i if i was born in) (\d{4})`, (born, now) => {
    const age = new Date(now).getFullYear() - born;
    return age > 0 && age < 130 && 'That’s ' + (age - 1) + ' or ' + age + ', depending on the birthday.';
  }],
  [String.raw`(?:what|which) week (?:of the year |number )?(?:is it|is this|are we in)(?: now| right now)?|${IS} the week number`, (now) => {
    const date = new Date(midnight(now).getTime() + DAY / 2);
    date.setDate(date.getDate() + 3 - (date.getDay() + 6) % 7);
    return 'It’s week ' + (1 + Math.round(((date - new Date(date.getFullYear(), 0, 4, 12)) / DAY - 3 + (new Date(date.getFullYear(), 0, 4).getDay() + 6) % 7) / 7)) + ' of ' + date.getFullYear() + ', counted from Monday.';
  }],
  [String.raw`how many days (?:are (?:there )?|does |has )?(?:in )?(this month|${MONTHS.join('|')})(?: have)?(?: (?:in )?(\d{4}|this year))?`, (said, year, now) => {
    const date = new Date(now), month = said === 'this month' ? date.getMonth() : MONTHS.indexOf(said), days = new Date(Number(year) || date.getFullYear(), month + 1, 0).getDate();
    return said === 'february' && !year ? 'It has 28 days, or 29 in a leap year. This year it has ' + days + '.' : 'It has ' + days + ' days.';
  }],
  [String.raw`how many (days|weeks) (?:are (?:there )?|is it )?(?:between|from) (.{3,30}) (?:and|to|until) (.{3,30})`, (unit, from, to, now, options) => {
    const a = dayOf(from, now, options), b = a && dayOf(to, a.getTime(), options), days = b && between(a, b);
    return !days || days < 0 ? null : 'It’s ' + (unit === 'weeks' && days >= 7 ? count(Math.floor(days / 7), 'week') + (days % 7 ? ' and ' + count(days % 7, 'day') : '') : count(days, 'day')) + ' from ' + say(a, now) + ' to ' + say(b, now) + '.';
  }],
  [String.raw`(?:is|was|will) (\d{4}|this year|this) (?:be )?a leap year`, (said, now) => { const year = Number(said) || new Date(now).getFullYear(); return new Date(year, 1, 29).getMonth() === 1 ? 'Yes, ' + year + ' is a leap year.' : 'No, ' + year + ' is not a leap year.'; }],
  [String.raw`(?:what time is it|${IS} the (?:current )?time|what time)(?: right now| now| currently)? (?:in|for) (.{2,40}?)(?: right now| now| at the moment| currently)?`, (said, now) => {
    const zone = zoneOf(said);
    if (!zone) return null;
    const at = (options) => new Date(now).toLocaleString('en-US', { timeZone: zone, ...options }), there = at({ weekday: 'long' }), own = new Date(now).toLocaleString('en-US', { weekday: 'long' });
    return 'It’s ' + at({ hour: 'numeric', minute: '2-digit' }) + (there === own ? '' : ' on ' + there) + ' there.';
  }],
];
function left(days, unit, date, now, way) {
  const name = (unit ?? 'day').replace(/s$/, ''), day = say(date, now).replace(/^(\w+), /, '$1, ');
  if (!days) return 'That’s today.';
  if (name === 'week' && days >= 7) { const weeks = Math.floor(days / 7), rest = days % 7; return 'It’s ' + count(weeks, 'week') + (rest ? ' and ' + count(rest, 'day') : '') + ' ' + way + ' ' + day + '.'; }
  if (name === 'month') return null;
  return 'It’s ' + count(days, name === 'sleep' ? 'sleep' : 'day') + ' ' + way + ' ' + day + '.';
}

const whole = (rules) => rules.map(([words, work, only]) => ({ words: new RegExp('^(?:' + words + ')$'), work, only }));
const RULES = { sums: whole([...SUMS, ...MEASURES]), dates: whole(DATES), chance: whole(CHANCE) };
const MAYBE = /\d|\b(?:how|what|which|when|is|was|will|convert|change|turn|split|divide|square|cube|average|mean|half|flip|toss|coin|heads|roll|throw|pick|choose|give|tell|generate|say)\b/;

// The answer in a sentence, or null when it is not one of these questions.
function reckon(raw, { now = Date.now(), random = Math.random, us } = {}) {
  const said = String(raw).toLowerCase().replace(/[’‘]/g, "'").replace(/[?!.\s]+$/, '').replace(/^(?:so|hey|okay|ok|um+|uh+|and|please|quick question)[\s,]+/, '').replace(/^(?:(?:can|could) you )?(?:tell me|calculate for me|do you know) (?=what|how|when)/, '').replace(/^(when|how|where)'s /, '$1 is ').replace(/^current time (?=in )/, 'what is the time ').replace(/^(how (?:tall|far|heavy|long|big|much|old|fast)) is (?=\d)/, 'what is ').replace(/^what is (\d+)k (?=(?:in|to) (?:miles|km|kilomet))/, 'what is $1 km ').replace(/\s+/g, ' ').trim();
  if (!said || said.length > 120) return null;
  const text = digits(said), spread = (match) => match.slice(1);
  if (!MAYBE.test(text)) return null;
  const numbers = (list) => list.map((one) => one !== undefined && /^-?\d+(?:\.\d+)?$/.test(one) ? Number(one) : one);
  for (const { words, work } of RULES.sums) { const match = words.exec(text), answer = match && work(...numbers(spread(match))); if (answer && !/NaN|Infinity|∞/.test(answer)) return answer; }
  for (const { words, work, only } of RULES.dates) {
    const match = (!only || only.test(text)) && words.exec(text), answer = match && work(...spread(match), now, { ...(us !== undefined && { us }) }, text);
    if (answer) return answer;
  }
  for (const { words, work } of RULES.chance) { const match = words.exec(text), answer = match && work(...numbers(spread(match)), now, random); if (answer) return answer; }
  return null;
}

module.exports = { reckon, digits };
