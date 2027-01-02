// Numbers on the screen and what each of them is: points, a stock such as coins or money, something with a limit such as a bag, or progress such as
// a level. Nothing here knows any app or game. What a number is comes from what the AI said about it once, from the words beside it, and from how
// it behaves, in this order. What is not clear stays unknown, because a wrong guess would spend, hold back, or call the AI for nothing.
//
// It takes the lines of linesOf() in game-words.cjs, each look with its time in milliseconds. Values stay in memory. Only what a number is gets kept.
const { numberIn } = require('./game-words.cjs');
const { kindByWords, simple } = require('./amount-words.cjs');
const { distance } = require('./match.cjs');
const { SECRET } = require('./memory.cjs');

const MOST = { tracks: 40, found: 60, kept: 12, steps: 40, uses: 40, samples: 12 };
// FRESH: for how long a value still counts that was not read again. CALLS: how soon the AI hears about the same number again.
const FRESH = 4000, GONE = 60_000, CALLS = 60_000, LATE = 300, HELD = 15_000, TRY = 1500;
// A share of the width is longer than the same share of the height.
const WIDE = 1.8;

// ---- Reading a line ----

const DATE = /(?<![\d.])\d{1,4}([-/.])\d{1,2}\1\d{1,4}(?![\d.]*\d)/g;
// Digits, also with a letter that looks like one among them, and groups with a narrow gap
const NUMBER = /\d{1,3}(?:\u202f\d{3})+(?!\d)|\d(?:[\d.,:'’OoIl|]*[\dOoIl|])?(?![\p{L}\d|]|[.,:'’]\d)|\d(?:[\d.,:'’]*\d)?/gu;
const SCALES = new Map([...[['k', 1e3], ['K', 1e3], ['M', 1e6], ['B', 1e9], ['T', 1e12], ['bn', 1e9], ['tsd', 1e3], ['mio', 1e6], ['mrd', 1e9], ['mil', 1e3], ['mln', 1e6], ['lakh', 1e5], ['crore', 1e7], ['тыс', 1e3], ['млн', 1e6], ['млрд', 1e9]],
  ...[['千', 1e3], ['천', 1e3], ['万', 1e4], ['萬', 1e4], ['만', 1e4], ['億', 1e8], ['亿', 1e8], ['억', 1e8]]]);
const LIMIT = /^\s*(?:\/|(?:out of|of|von|de|di|sur|van|av|af|из|od)(?=\s))\s*$/iu;
const letters = (text) => /\p{L}/u.test(text);

// Digits of every script as 0 to 9. They stand in rows of ten that begin at a place ending in 0 or 6.
const digits = (text) => text.replace(/\p{Nd}/gu, (one) => {
  const code = one.codePointAt(0), row = code & ~15;
  return code < 128 ? one : String(/\p{Nd}/u.test(String.fromCodePoint(row)) ? code - row : code - row - 6);
}).replace(/٬/g, ',').replace(/٫/g, '.').replace(/／/g, '/').replace(/：/g, ':').replace(/％/g, '%').replace(/\u00a0/g, '\u202f');

function valueOf(text) {
  const plain = text.replace(/\u202f/g, '').replace(/’/g, "'").replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
  // 0.125 has no thousands, and some countries write 1,00,000.
  if (/^0[.,]\d+$/.test(plain)) return Number(plain.replace(',', '.'));
  return /^\d{1,2}(?:,\d\d)+,\d{3}$/.test(plain) ? Number(plain.replace(/,/g, '')) : numberIn(plain);
}

// A name without what only separates it from its number. A single x means “times”.
const tidy = (text) => text.replace(/\p{Sc}/gu, ' ').replace(/[\s\u202f]+/g, ' ').replace(/^[^\p{L}]+|[^\p{L}\p{M}]+$/gu, '').replace(/(?:^|\s)[x×]$/i, '').replace(/[^\p{L}\p{M}]+$/u, '').slice(0, 40).trim();

function sized({ million, ...one }) {
  if (!million || one.label && !one.unit && !['stock', 'points'].includes(kindByWords(one.label)?.kind)) return one;
  return { ...one, value: Math.round(one.value * 1e6), grain: 1e6 / 10 ** (/\.(\d+)$/.exec(String(one.value))?.[1].length ?? 0) };
}

// The numbers of one line: { value, limit, percent, time, unit, grain, unsure, label, box }. grain: what the last digit stands for, 100 in 1.2k.
function amountsIn(line) {
  const seen = (line.numbers ?? []).map((one) => ({ ...one }));
  // “1 240” can also be two numbers. The gap between them says which, and linesOf has looked at it. Without that, nobody knows.
  let text = digits(String(line.text ?? '')).replace(/(?<![\d.,])\d{1,3}(?: \d{3})+(?![\d.,]*\d)/g, (found) => seen.some(({ value }) => value === Number(found.replace(/ /g, ''))) ? found.replace(/ /g, '\u202f') : line.numbers ? found : '\u0000'.repeat(found.length));
  text = text.replace(DATE, (found) => '\u0000'.repeat(found.length));
  const all = [];
  for (const match of text.matchAll(NUMBER)) {
    const [raw] = match, before = text.slice(0, match.index), plain = valueOf(raw);
    let end = match.index + raw.length, scale = 1;
    if (plain === null) continue;
    const word = /^( ?)(\p{L}+)\.?/u.exec(text.slice(end)), short = word && (SCALES.has(word[2]) && word[2].length === 1 ? !word[1] || word[2] > '⺀' : SCALES.has(word[2].toLowerCase()) && word[2].length > 1) ? word[2].length > 1 ? word[2].toLowerCase() : word[2] : word && SCALES.has(word[2][0]) && word[2][0] > '⺀' ? word[2][0] : '';
    if (short) { scale = SCALES.get(short); end += word[1].length + short.length; }
    // 1.2m is a million coins or a little more than a metre. The words beside it say which.
    const million = !short && /^m(?![\p{L}\d])/u.test(text.slice(end));
    if (million) end++;
    const percent = /^ ?%/.exec(text.slice(end));
    if (percent) end += percent[0].length;
    const sign = /(?:^|[\s:=(\p{Sc}])([-−])\s?\p{Sc}?\s?$/u.exec(before), decimals = scale > 1 ? /[.,](\d{1,2})$/.exec(raw)?.[1].length ?? 0 : 0, value = (sign ? -1 : 1) * (scale > 1 ? Math.round(Number(raw.replace(/\u202f/g, '').replace(',', '.')) * scale || plain * scale) : plain);
    const share = (at) => line.box.x + line.box.width * at / Math.max(1, text.length), known = seen.findIndex((one) => one.value === plain);
    all.push({ from: match.index, end, value, grain: scale / 10 ** decimals, unsure: /[OoIl|]/.test(raw), ...(million && { million }), percent: !!percent, time: /:/.test(raw), unit: /(\p{Sc})\s?[-−]?\s?$/u.exec(before)?.[1] ?? /^\s?(\p{Sc})/u.exec(text.slice(end))?.[1] ?? '',
      // “+50” tells what has just come and is no amount.
      popup: /\+\s?\p{Sc}?\s?$/u.test(before), box: known < 0 ? { ...line.box, x: share(match.index), width: share(end) - share(match.index) } : seen.splice(known, 1)[0].box });
  }
  const found = [];
  for (const one of all) {
    const last = found.at(-1);
    if (last && last.limit === undefined && !last.time && !one.time && LIMIT.test(text.slice(last.end, one.from))) Object.assign(last, { limit: one.value, end: one.end, unsure: last.unsure || one.unsure });
    else found.push(one);
  }
  const between = found.map(({ from }, i) => text.slice(found[i - 1]?.end ?? 0, from)), rest = text.slice(found.at(-1)?.end ?? 0), after = !letters(between[0] ?? '') && letters(rest);
  return found.map(({ from, end, ...one }, i) => {
    const next = between[i + 1] ?? rest;
    return { ...one, label: found.length === 1 ? whole(between[0], rest) : after ? tidy(next) : letters(between[i]) ? tidy(between[i]) : i === found.length - 1 ? tidy(rest) : '' };
  }).filter(({ popup }) => !popup).map(({ popup, ...one }) => one.label || one.unit ? sized(one) : one);
}

// “You have 3 new messages” needs both sides. “Coins 40 per day” does not, and a single sign such as 円 only counts.
function whole(before, rest) {
  const [one, other] = [before, rest].map(tidy);
  return !other || one && ([...other].length === 1 || kindByWords(one)) ? one : tidy(one + ' ' + other);
}

const right = ({ x, width }) => x + width, bottom = ({ y, height }) => y + height;
const gap = (from, to, other, until) => Math.max(0, other - to, from - until);

// Two boxes as one
const around = (a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, width: Math.max(right(a), right(b)) - x, height: Math.max(bottom(a), bottom(b)) - y }; };

// The words beside, above, or below a number that has none on its own line. Two that are about as near leave it open.
function labelBeside(box, lines) {
  const near = [];
  for (const { text, box: other, numbers } of lines) {
    if (numbers?.length || !letters(text) || /\p{Nd}/u.test(text) || text.length > 40) continue;
    const across = gap(box.x, right(box), other.x, right(other)) * WIDE, down = gap(box.y, bottom(box), other.y, bottom(other));
    // Only straight beside or straight above and below
    if (across > box.height * 0.3 && down > 0 || across > box.height * 2.5 || down > box.height * 1.5) continue;
    near.push({ text: tidy(text), far: across + down, box: other });
  }
  near.sort((a, b) => a.far - b.far);
  return near.length && (near.length === 1 || near[1].far > near[0].far * 1.5 + box.height * 0.2) ? near[0] : null;
}

function amountsOf(lines) {
  // area: where it has to be read again, with its name
  return lines.flatMap((line) => amountsIn(line).map((one) => {
    if (one.label) return { ...one, area: line.box };
    const beside = labelBeside(one.box, lines);
    return sized({ ...one, label: beside?.text ?? '', area: beside ? around(line.box, beside.box) : line.box });
  })).slice(0, MOST.found);
}

// What an app reports about its controls, as such lines. inside: of the window, in the same units.
const linesFromControls = (controls, inside) => controls.filter(({ width, height, hidden }) => width > 0 && height > 0 && !hidden).map(({ name, value, x, y, width, height, secret }) => ({
  text: [name, secret ? '' : value].filter((part, i, all) => typeof part === 'string' && part && (!i || part !== all[0])).join(': ').slice(0, 200), box: { x: (x - inside.x) / inside.width, y: (y - inside.y) / inside.height, width: width / inside.width, height: height / inside.height },
})).filter(({ text }) => text);

// ---- Names ----

const nameKey = (text) => simple(text).replace(/[^\p{L}\p{M}]+/gu, '');
// The reader misses a letter now and then.
const sameName = (a, b) => a === b || a.length > 4 && b.length > 4 && Math.abs(a.length - b.length) < 2 && distance(a, b) === 1;

// ---- One number over time ----

const LOOKALIKE = new Set(['06', '08', '09', '17', '14', '38', '56', '58', '59', '68', '69', '89', '27', '35']);
// Whether one is the other with a digit that was misread, lost, or added.
function misread(a, b) {
  const [one, other] = [a, b].map((value) => String(Math.abs(value)).replace('.', ''));
  if (one.length !== other.length) { const [long, short] = one.length > other.length ? [one, other] : [other, one]; return short.length > 1 && (long.startsWith(short) || long.endsWith(short)); }
  const off = [...one].flatMap((digit, i) => digit === other[i] ? [] : [[digit, other[i]].sort().join('')]);
  return off.length === 1 && LOOKALIKE.has(off[0]);
}

// Takes a new value only after readings that agree: two for a step as large as usual, more for a jump, and the most for what looks like a misread digit.
class Steady {
  constructor() { Object.assign(this, { value: null, at: null, readAt: null, sizes: [], next: null }); }

  get reach() {
    const sizes = [...this.sizes].sort((a, b) => a - b);
    return sizes.length > 2 ? Math.max(1, sizes[Math.floor(sizes.length * 0.8)] * 4) : Math.max(1, Math.abs(this.value ?? 0) * 0.1, ...sizes);
  }

  // Gives { from, to, since, at } when the value has changed: it came between since and at. from is null for the first one.
  read(value, at, { unsure = false, exact = false } = {}) {
    if (this.value !== null && value === this.value) { this.next = null; this.at = this.readAt = at; return null; }
    const { next, reach } = this, far = (one) => this.value !== null && Math.abs(one - this.value) > reach && at - this.at < 5000;
    if (exact) return this.take(value, at, at);
    if (next && next.value !== value) {
      // A number that runs is never read twice. Then a reading is confirmed by the next one that goes on in the same direction.
      const from = this.value ?? next.before, done = (next.value - from) * (value - next.value) > 0 && Math.abs(value - next.value) <= Math.max(reach, Math.abs(next.value - from) * 2) && !(far(next.value) && misread(this.value, next.value));
      const made = done ? this.take(next.value, next.first, at) : null;
      if (made || !unsure) this.next = { value, first: at, count: 1, before: next.value };
      return made;
    }
    if (!next && unsure) return null;
    this.next = next ? { ...next, count: next.count + 1 } : { value, first: at, count: 1 };
    return this.next.count < (far(value) ? misread(this.value, value) ? 4 : 3 : 2) ? null : this.take(value, this.next.first, at);
  }

  take(value, first, at) {
    const made = { from: this.value, to: value, since: this.at, at: first };
    if (made.from !== null) this.sizes = [...this.sizes, Math.abs(value - made.from)].slice(-20);
    Object.assign(this, { value, at: first, readAt: at, next: null });
    return made;
  }
}

// ---- What the AI says ----

const KINDS = ['points', 'stock', 'limit', 'progress', 'clock', 'ignore'];
// Short words that say a kind together with what matters about it
const SHORT = { room: { kind: 'limit', watch: 'full' }, power: { kind: 'limit' }, level: { kind: 'progress', watch: 'up' }, time: { kind: 'clock' } };
const NUMERAL = String.raw`[-−]?\d[\d.,']*(?:\s?[kKmMB](?!\p{L}))?`;
const numeral = (text) => { const [one] = amountsIn({ text, box: { x: 0, y: 0, width: 1, height: 1 } }); return one ? sized({ ...one, label: '' }).value : null; };

// “Gold: stock”, “1240: gold, stock”, “Arrows: stock, low 10”, “Budget: at 500”, “Q: costs 30 mana”. A number in front is what it shows now.
function saidOf(text) {
  const [, head, tail] = /^\s*([^:=]{1,40}?)\s*[:=]\s*(.{1,80}?)\s*$/u.exec(String(text ?? '')) ?? [];
  if (!head) return null;
  const cost = new RegExp('^(?:costs?|uses?|needs?)\\s+(' + NUMERAL + ')\\s+(.+)$', 'iu').exec(tail);
  if (cost) { const much = numeral(cost[1]), of = tidy(cost[2]); return much > 0 && of ? { ability: head, much, of } : null; }
  const made = {}, now = new RegExp('^' + NUMERAL + '$', 'u').test(head) ? numeral(head) : null;
  let rest = tail.replace(new RegExp('\\b(low|at)\\s+(' + NUMERAL + ')', 'giu'), (_, word, number) => { const at = numeral(number); if (at !== null) Object.assign(made, { watch: word.toLowerCase(), at }); return ' '; });
  rest = rest.replace(/\p{L}+/gu, (word) => {
    const one = word.toLowerCase();
    // “level, progress” is a name and its kind. Alone, it is both.
    if (KINDS.includes(one) && !made.kind) { made.kind = one; return ' '; }
    if (['low', 'full', 'up', 'done'].includes(one)) { made.watch ??= one; return ' '; }
    return word;
  });
  let name = now === null ? head : tidy(rest);
  const word = now === null ? rest : name, short = Object.keys(SHORT).find((one) => new RegExp('(?:^|[^\\p{L}])' + one + '(?![\\p{L}])', 'iu').test(word));
  if (short && !made.kind) { Object.assign(made, { ...SHORT[short], ...made }); if (now !== null && tidy(name.replace(new RegExp(short, 'i'), ''))) name = tidy(name.replace(new RegExp(short, 'i'), '')); }
  if (now !== null && name && !made.kind) Object.assign(made, { ...kindByWords(name), ...made });
  return (made.kind || made.watch) && name && !SECRET.test(name) ? { ...(now === null ? {} : { now }), name: name.slice(0, 30), ...made } : null;
}

// ---- All of them ----

const middleOf = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
const apart = (a, b) => { const [ax, ay] = middleOf(a), [bx, by] = middleOf(b); return Math.hypot((ax - bx) * WIDE, ay - by); };
// A number in the same place: on the same height, and over the same stretch. More digits make it wider to one side.
const samePlace = (a, b) => Math.abs(middleOf(a)[1] - middleOf(b)[1]) < Math.max(a.height, b.height) * 0.6 && gap(a.x, right(a), b.x, right(b)) * WIDE < a.height * 0.3;
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
// “Q:250” holds the key that the AI calls Q.
const abilityKey = (name) => String(name).toLowerCase().replace(/:\d+/g, '').replace(/\s+/g, ' ').trim(), sameAbility = (a, b) => abilityKey(a) === abilityKey(b);
const begins = (from, to, start) => from - start >= 3 && to - start <= (from - start) * 0.1;

class Amounts {
  // saved: what kept() gave. learned: also keep what numbers turned out to be by themselves. That is for games, because names in other programs can be private.
  constructor({ saved, learned = false } = {}) {
    Object.assign(this, { tracks: [], said: [], costs: [], uses: [], held: new Map(), learned, ids: 0, newRound: -Infinity });
    for (const one of (Array.isArray(saved?.amounts) ? saved.amounts : []).slice(0, MOST.kept)) {
      if (typeof one?.name !== 'string' || !KINDS.includes(one.kind) && !one.watch) continue;
      const box = one.box && ['x', 'y', 'width', 'height'].every((side) => one.box[side] >= 0 && one.box[side] <= 1) ? one.box : undefined;
      this.said.push({ name: one.name.slice(0, 30), ...(KINDS.includes(one.kind) && { kind: one.kind }), ...(['low', 'full', 'up', 'done', 'at'].includes(one.watch) && { watch: one.watch }), ...(Number.isFinite(one.at) && { at: one.at }), ...(typeof one.label === 'string' && one.label && { label: one.label.slice(0, 40) }), ...(box && { box }), by: one.by === 'learned' ? 'learned' : 'ai' });
    }
    for (const one of (Array.isArray(saved?.costs) ? saved.costs : []).slice(0, MOST.kept)) if (typeof one?.ability === 'string' && typeof one.of === 'string' && one.much > 0) this.costs.push({ ability: one.ability.slice(0, 40), of: one.of.slice(0, 30), said: Number(one.much), samples: [] });
  }

  // One look. exact: the app itself reported the text, so nothing is misread. Gives { changes, calls, round }: what changed, what the AI should hear of, and
  // whether a new round has begun.
  look(lines, at, { exact = false } = {}) {
    const found = amountsOf(lines), pairs = this.pair(found), changes = [], behind = [];
    for (const [one, track] of pairs) {
      Object.assign(track, { box: one.box, area: one.area ?? one.box, seenAt: at, percent: one.percent, time: one.time, unit: one.unit, grain: one.grain, raw: one.value });
      if (one.label && !track.label) track.label = one.label;
      const how = { unsure: one.unsure, exact };
      const before = track.limit.value, limit = one.limit === undefined ? null : track.limit.read(one.limit, at, how), same = track.steady.value, last = track.steady.at;
      const change = track.steady.read(one.value, at, how);
      // The rounds kept in reserve stand behind the loaded ones like a limit, but they get less when the first ones are filled up.
      if (before !== null && limit && limit.to < before) track.fellBehind = at;
      if (change && change.from !== null && change.to > change.from) track.roseAt = at;
      if (Math.abs((track.roseAt ?? -Infinity) - (track.fellBehind ?? Infinity)) < 5000) track.noLimit = true;
      track.behindHigh = Math.max(track.behindHigh ?? 0, track.limit.value ?? 0);
      if (change) { if (change.from === null) Object.assign(track, { start: change.to, high: change.to, low: change.to, steps: [{ at: change.at, value: change.to }] }), this.prime(track); else changes.push({ track, ...change }); }
      if (limit && limit.from !== null) { if (limit.to > limit.from) track.grewAt = at; if (!change) behind.push(track); }
      this.costsSeen(track, same, last, at, change);
    }
    const again = changes.filter(({ track, from, to }) => begins(from, to, track.start)), fresh = at - this.newRound < 8000;
    // Coins and wood can be spent down to nothing together. That alone is no new round.
    const round = !fresh && again.length > 1 && again.some(({ track }) => !['stock', 'limit'].includes(this.what(track).kind));
    if (round) this.newRound = at;
    const calls = [], told = changes.map((change) => this.changed(change, at, fresh && change.track.roundSeen !== this.newRound || round, calls));
    // The limit alone has changed, or was understood a moment later than its number.
    for (const track of behind) this.matters(track, { from: track.steady.value, to: track.steady.value, what: 'same', limit: this.limitOf(track) }, at, calls);
    this.tracks = this.tracks.filter((track) => at - track.seenAt < GONE || track.said);
    return { changes: told, calls, round };
  }

  // Somebody knows that a round begins. What changes right after it was neither spent nor lost.
  round(at) { this.newRound = at; }

  // Which number of this look is which of before: by its name wherever it stands, and by its place if it has none.
  pair(found) {
    const pairs = [], open = new Set(this.tracks), rest = new Set(found), close = [];
    const take = (one, track) => { pairs.push([one, track]); open.delete(track); rest.delete(one); };
    for (const one of found) for (const track of this.tracks) {
      const key = nameKey(one.label), other = nameKey(track.label);
      if (key && other && sameName(key, other)) close.push({ one, track, far: apart(one.box, track.box), twins: found.filter(({ label }) => sameName(nameKey(label), key)).length + this.tracks.filter(({ label }) => sameName(nameKey(label), key)).length });
    }
    // Two with one name are told apart by their places. When both have moved, nobody knows.
    for (const { one, track, far, twins } of close.sort((a, b) => a.far - b.far)) if (rest.has(one) && open.has(track) && (twins === 2 || far < 0.15)) take(one, track);
    for (const one of [...rest]) { const track = [...open].find((other) => (!one.label || !other.label) && samePlace(one.box, other.box)); if (track) take(one, track); }
    // Without a name, the same value somewhere else is the same number only if nothing else could be.
    for (const one of [...rest]) {
      if (one.label || Math.abs(one.value) < 10) continue;
      const fits = (other) => !other.label && Math.abs(other.box.height - one.box.height) < one.box.height * 0.3, mine = [...open].filter((track) => fits(track) && track.steady.value === one.value);
      if (mine.length === 1 && [...rest].filter((other) => !other.label && other.value === one.value).length === 1) take(one, mine[0]);
    }
    for (const one of rest) {
      if (one.unsure) continue;
      if (this.tracks.length >= MOST.tracks) { const old = [...open].filter((track) => !track.said).sort((a, b) => a.seenAt - b.seenAt)[0]; if (!old) continue; open.delete(old); this.tracks = this.tracks.filter((track) => track !== old); }
      const track = { id: ++this.ids, label: one.label, box: one.box, steady: new Steady(), limit: new Steady(), steps: [], falls: 0, rises: 0, highs: 0, backs: 0, tops: 0, calledAt: -Infinity, off: new Set(), said: null };
      track.said = this.said.find((said) => said.label ? sameName(nameKey(said.label), nameKey(one.label)) && (!said.box || apart(said.box, one.box) < 0.15) : said.box ? !one.label && samePlace(one.box, said.box) : sameName(nameKey(said.name), nameKey(one.label))) ?? null;
      this.tracks.push(track);
      pairs.push([one, track]);
    }
    return pairs;
  }

  // { kind, watch, at, by }. kind is null when nobody knows.
  what(track) {
    const { said } = track, words = kindByWords(track.label ?? '');
    if (said?.kind && said.by === 'ai') return { watch: words?.kind === said.kind ? words.watch : undefined, ...said };
    const shown = track.time ? { kind: 'clock' } : this.behaves(track), limited = track.limit.value !== null && !track.noLimit;
    // Points that somebody spends again and again are money, whatever they are called.
    let found = words?.kind === 'points' && shown?.kind === 'stock' ? { ...shown, by: 'behavior' } : words ? { ...words, by: 'words' } : shown ? { ...shown, by: 'behavior' } : said?.by === 'learned' ? said : limited ? { kind: 'limit', by: 'sign' } : { kind: null };
    if (said?.watch) found = { ...found, watch: said.watch, at: said.at };
    return found;
  }

  behaves(track) {
    const { steps, rises, falls, backs, highs, tops, limit, noLimit } = track;
    if (steps.length > 9 && !falls && !backs || steps.length > 9 && !rises) {
      // A clock runs at the same pace whatever anybody does.
      const paces = steps.slice(1).map((step, i) => Math.abs(step.value - steps[i].value) / Math.max(1, step.at - steps[i].at)), even = median(paces);
      if (Math.abs(even * 1000 - 1) < 0.2 && paces.filter((pace) => Math.abs(pace - even) <= even * 0.35).length > paces.length * 0.8) return { kind: 'clock' };
    }
    const limited = limit.value !== null && !noLimit;
    if (falls > 1 && rises > 2 && highs > 1 && !limited) return { kind: 'stock' };
    // It comes back to the same top and never gets over it.
    if (falls > 1 && tops > 1 && !highs) return { kind: 'limit' };
    return backs > 1 && !falls && rises > 5 ? { kind: limited ? 'progress' : 'points' } : null;
  }

  changed({ track, from, to, since, at: first }, at, fresh, calls) {
    const before = this.what(track), { kind } = before, size = to - from, limit = this.limitOf(track), again = begins(from, to, track.start) || kind === 'progress' && limit !== null && to < from / 2, top = limit ?? (track.high > track.start || track.falls ? track.high : null);
    let what = size > 0 ? 'gain' : ['stock', 'limit'].includes(kind) ? 'spent' : 'fell';
    if (fresh) { what = 'reset'; track.roundSeen = this.newRound; }
    else if (size < 0 && again && (kind === 'points' || kind === 'progress')) what = 'reset';
    else if (size > 0 && top !== null && to >= top && size >= (top - track.low) * 0.3 && track.falls && (kind === 'limit' || kind === 'stock' && (limit !== null || before.watch === 'low'))) what = 'refill';
    if (what === 'reset') { track.start = track.low = to; track.steps = []; if (again) track.backs++; }
    else if (size < 0) { if (again && !kind) track.backs++; else track.falls++; }
    else { track.rises++; if (track.falls && to > track.high) track.highs++; if (track.falls && to === track.high) track.tops++; }
    track.high = what === 'reset' && kind !== 'limit' ? to : Math.max(track.high, to);
    track.low = Math.min(track.low, to);
    track.steps = [...track.steps, { at: first, value: to }].slice(-MOST.steps);
    if (what === 'reset' && again && !fresh) track.againAt = at;
    this.matters(track, { from, to, what, limit }, at, calls);
    const now = this.what(track).kind;
    // A stock that gets less was used. Only points are a loss for sure.
    return { name: this.nameOf(track), kind: now, from, to, change: size, what, since, at: first, loss: what === 'reset' || size > 0 || now === 'stock' ? false : now === 'points' ? true : null };
  }

  limitOf(track) { return track.noLimit ? null : track.limit.value ?? (track.percent ? 100 : this.what(track).kind === 'limit' && track.tops > 1 ? track.high : null); }

  // Calls the AI only when a limit is crossed, and again only after the number has clearly been on the other side.
  matters(track, { from, to, what, limit }, at, calls) {
    const { kind, watch, at: mark } = this.what(track), call = (name) => {
      if (track.off.has(name) || name !== 'reached' && at - track.calledAt < CALLS) return;
      track.off.add(name);
      track.calledAt = at;
      calls.push({ name: this.nameOf(track), what: name, value: to, ...(limit !== null && { limit }), ...(track.said?.by === 'ai' && { asked: true }) });
    };
    if (kind === 'ignore' || kind === 'clock' && watch !== 'at') return;
    if (watch === 'at' && Number.isFinite(mark)) { if (what !== 'reset' && (from < mark) !== (to < mark)) { track.off.delete('reached'); call('reached'); } return; }
    if (what === 'reset') track.off.clear();
    // The bar of experience begins again with more room in it: that is the next level.
    if (kind === 'progress' && Math.abs((track.againAt ?? -Infinity) - (track.grewAt ?? Infinity)) < 5000) { track.againAt = undefined; call('up'); }
    if (what === 'reset') return;
    // Of what is loaded and kept in reserve, the reserve runs out. A limit that was never even half reached may be such a reserve.
    const left = track.noLimit && track.limit.value !== null && !Number.isFinite(mark) ? track.limit.value : to, most = left !== to ? track.behindHigh : limit ?? track.high, low = Number.isFinite(mark) ? mark : limit !== null && track.high < limit / 2 ? null : most * 0.2;
    if (watch === 'full' && limit !== null) { if (to >= limit) call('full'); else if (to < limit * 0.9) track.off.delete('full'); }
    if (watch === 'low' && low !== null) { if (left <= low) call('low'); else if (left > low * 1.5) track.off.delete('low'); }
    if (watch === 'up' && to > from) { track.off.delete('up'); call('up'); }
    if (watch === 'done' && limit !== null) { if (to >= limit) call('done'); else track.off.delete('done'); }
  }

  // What is already full or low when somebody first sees it is no news.
  prime(track) {
    const { value } = track.steady, { calledAt } = track;
    if (value === null) return;
    this.matters(track, { from: value, to: value, what: 'same', limit: this.limitOf(track) }, Infinity, []);
    track.calledAt = calledAt;
  }

  nameOf(track) { return track.said?.name ?? this.ownName(track); }

  // Two with the same words are “HP left” and “HP right”. With more than three, nobody could tell them apart by a word.
  ownName(track) {
    const key = nameKey(track.label), all = key ? this.tracks.filter((other) => sameName(nameKey(other.label), key) && Math.abs(other.seenAt - track.seenAt) <= FRESH) : [];
    if (all.length < 2 || all.length > 3) return all.length > 3 ? null : track.label || null;
    const [xs, ys] = [0, 1].map((side) => all.map(({ box }) => middleOf(box)[side])), wide = (list) => Math.max(...list) - Math.min(...list), across = wide(xs) * WIDE > wide(ys);
    const order = all.map((other, i) => [other, (across ? xs : ys)[i]]).sort((a, b) => a[1] - b[1]).map(([other]) => other), words = across ? ['left', 'right'] : ['top', 'bottom'];
    return track.label + ' ' + (order[0] === track ? words[0] : order.at(-1) === track ? words[1] : 'middle');
  }

  // The places that have to be read to follow what matters: what the AI named, what it wants to hear of, and what abilities may cost. Those that lie
  // together are one.
  watched(abilities = false) {
    const areas = [];
    for (const track of this.tracks) {
      const { kind, watch } = this.what(track);
      if (!track.area || kind === 'ignore' || !(track.said || watch || abilities && ['stock', 'limit'].includes(kind) && this.nameOf(track))) continue;
      const size = ({ width, height }) => width * height, near = areas.findIndex((area) => size(around(area, track.area)) < (size(area) + size(track.area)) * 2);
      if (near < 0) areas.push(track.area); else areas[near] = around(areas[near], track.area);
    }
    return areas.slice(0, 6);
  }

  // ---- What an ability costs ----

  // An ability was used, as often as count says, since the last time this was asked.
  used(ability, at, count = 1) { this.uses = [...this.uses, { ability, at, count }].slice(-MOST.uses); }

  costsSeen(track, same, last, at, change) {
    if (!this.uses.length || last === null || same === null || !['stock', 'limit'].includes(this.what(track).kind) || !this.nameOf(track)) return;
    // Nothing is known while a new value still waits for a second look.
    if (!change && track.steady.at !== at) return;
    const from = track.costAt ?? last - LATE, to = change ? change.at : at - LATE, mine = this.uses.filter((use) => use.at > from && use.at <= to);
    track.costAt = Math.max(from, to);
    // Something came at the same time, so the cost does not show.
    if (change?.to > change?.from) return;
    // With two abilities at once, nobody knows which one it was.
    if (!mine.length || new Set(mine.map(({ ability }) => abilityKey(ability))).size > 1) return;
    const count = mine.reduce((sum, use) => sum + use.count, 0), name = this.nameOf(track);
    let cost = this.costs.find((one) => sameAbility(one.ability, mine[0].ability) && sameName(nameKey(one.of), nameKey(name)));
    if (!cost) { if (!change) return; if (this.costs.length >= 3 * MOST.kept) this.costs.splice(Math.max(0, this.costs.findIndex((one) => !one.said)), 1); this.costs.push(cost = { ability: mine[0].ability, of: name, samples: [] }); }
    cost.samples = [...cost.samples, change ? Math.max(0, change.from - change.to) / count : 0].slice(-MOST.samples);
  }

  // What it costs, or null. What was seen several times counts more than what was said.
  costOf(cost) {
    const { samples, said = null } = cost;
    if (samples.length < 3) return said;
    const much = median(samples), fits = samples.filter((one) => Math.abs(one - much) <= Math.max(1, much * 0.2)).length;
    return fits * 3 < samples.length * 2 ? null : much || null;
  }

  // Whether there is enough for an ability: true, false, or null when that is not known.
  affords(ability, at) {
    let known = null;
    for (const cost of this.costs) {
      if (!sameAbility(cost.ability, ability)) continue;
      const much = this.costOf(cost), now = much && this.get(cost.of, at);
      if (!now || now.old) continue;
      if (now.value < much) return false;
      known = true;
    }
    return known;
  }

  // The abilities to hold back now. Each gets a try now and then, so that a mistake about its cost does not stay for ever.
  withhold(abilities, at) {
    return abilities.filter((ability) => {
      if (this.affords(ability, at) !== false) { this.held.delete(ability); return false; }
      const since = this.held.get(ability) ?? at;
      this.held.set(ability, at - since > HELD + TRY ? at : since);
      return at - since <= HELD || at - since > HELD + TRY;
    });
  }

  // ---- Asked from outside ----

  // From the AI, each as saidOf() reads it. Gives those that fit nothing or more than one number.
  tell(texts) {
    const unclear = [];
    for (const text of texts.slice(0, MOST.kept)) {
      const said = saidOf(text);
      if (!said) { unclear.push(String(text)); continue; }
      if (said.ability) { const old = this.costs.find((one) => sameAbility(one.ability, said.ability) && nameKey(one.of) === nameKey(said.of)); if (old) old.said = said.much; else this.costs.push({ ability: said.ability, of: said.of, said: said.much, samples: [] }); continue; }
      const { now, ...one } = said, key = nameKey(one.name);
      let mine = this.tracks.filter((track) => now === undefined ? sameName(nameKey(track.label), key) || nameKey(this.nameOf(track)) === key : track.raw === now || track.steady.value === now);
      // The AI saw it a moment ago, and it may have moved on a little. Then it must be the only one that is near.
      if (now !== undefined && !mine.length) mine = this.tracks.filter(({ raw }) => Math.abs(raw - now) <= Math.abs(now) * 0.05);
      if (now !== undefined && mine.length !== 1) { unclear.push(String(text)); continue; }
      const entry = { ...one, by: 'ai' };
      // Without words of its own, only the place tells the next time which one it is. With words, those do.
      const [first] = mine, twin = first?.label && this.ownName(first) !== first.label;
      if (now !== undefined && !first.label || mine.length === 1 && twin) entry.box = first.box;
      if (mine.length === 1 && first.label && (now !== undefined || twin)) entry.label = first.label;
      this.said = [...this.said.filter((other) => nameKey(other.name) !== nameKey(entry.name) && !mine.some((track) => track.said === other)), entry].slice(-MOST.kept);
      for (const track of mine) { track.said = entry; track.off.clear(); this.prime(track); }
    }
    return unclear;
  }

  // { name, kind, value, limit, grain, pace, old } of the only amount with this name, or null. pace: how much comes or goes in a second by itself.
  get(name, at = -Infinity) {
    const key = nameKey(name), fits = this.tracks.filter((track) => track.steady.value !== null && key && (nameKey(this.nameOf(track)) === key || sameName(nameKey(track.label), key))), now = fits.filter((track) => at - track.seenAt <= FRESH), [track] = now.length ? now : fits;
    if (!track || (now.length || fits.length) > 1) return null;
    return this.shown(track, at);
  }

  shown(track, at) {
    const steps = track.steps.slice(-8), span = steps.length > 2 ? (steps.at(-1).at - steps[0].at) / 1000 : 0;
    return { name: this.nameOf(track), kind: this.what(track).kind, value: track.steady.value, limit: this.limitOf(track), grain: track.grain, pace: span > 0 ? (steps.at(-1).value - steps[0].value) / span : 0, old: at - (track.steady.readAt ?? -Infinity) > FRESH };
  }

  list(at) { return this.tracks.filter((track) => track.steady.value !== null && at - track.seenAt <= FRESH).map((track) => this.shown(track, at)); }

  // For the AI, in a few words: “coins 1240, mana 40/100”. Only what is known.
  told(at) {
    const all = this.list(at).filter(({ name, kind, old }) => name && kind && !['clock', 'ignore'].includes(kind) && !old && !SECRET.test(name)).map(({ name, value, limit }) => name + ' ' + value + (limit === null ? '' : '/' + limit));
    while (all.join(', ').length > 200) all.pop();
    return all.join(', ');
  }

  // For the next time: what was said about numbers and what abilities cost. Never a value, and no name that could be private.
  kept() {
    const plain = (name) => !!name && !SECRET.test(name) && !/\d{3}|@/.test(name), round = (value) => Math.round(value * 1000) / 1000, amounts = [];
    for (const { box, label, by, ...one } of this.said) if (plain(one.name)) amounts.push({ ...one, ...(label && plain(label) && { label }), ...(box && { box: Object.fromEntries(Object.entries(box).map(([side, value]) => [side, round(value)])) }), by });
    if (this.learned) for (const track of this.tracks) {
      const { kind, by } = this.what(track);
      if (by === 'behavior' && kind !== 'clock' && plain(track.label) && !amounts.some(({ name }) => nameKey(name) === nameKey(track.label))) amounts.push({ name: track.label.slice(0, 30), kind, by: 'learned' });
    }
    return { amounts: amounts.slice(0, MOST.kept), costs: this.costs.map((cost) => ({ ability: cost.ability, of: cost.of, much: this.costOf(cost) })).filter(({ much, of }) => much && plain(of)).slice(0, MOST.kept) };
  }
}

module.exports = { Amounts, amountsIn, amountsOf, linesFromControls, saidOf, nameKey, sameName };
