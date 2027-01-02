const { setTimeout: delay } = require('node:timers/promises');

// Finds the words that stand over a figure while a game is played, such as the name of a player, so that somebody can say “I am the one with my name over
// my head”. The words are read from the window beside the play, and native/Kit.cs finds the figure below them. Nothing here knows what kind of game it is.

const PACE = 120, OFTEN = 350, SELDOM = 900, RARELY = 2000, SURE = 3, IN_VAIN = 12;
// Lengths are in thousandths of the window. Reading the same words again puts them up to SAME beside where they were.
const SAME = 6, WENT = 12, STEP = 250, EDGE = 130;

// A word as it is compared: without accents, signs, and gaps, and with one way to write what a reader of pictures mixes up. from: where each
// letter was. digits: which ones are digits.
function folded(text) {
  const signs = [], from = [], digits = [], all = [...String(text ?? '')], only = all.some((one) => /[\p{L}\p{N}]/u.test(one));
  let at = 0;
  for (const one of all) {
    for (const sign of one.normalize('NFKD').replace(/\p{Mn}/gu, '').toLowerCase()) if (only ? /[\p{L}\p{N}]/u.test(sign) : sign.trim()) { signs.push({ 0: 'o', 1: 'l', i: 'l' }[sign] ?? sign); digits.push(/\d/.test(sign)); from.push(at); }
    at += one.length;
  }
  return { signs, from, digits };
}

// Whether one letter more, less, or another one is all that is different. Another digit, or one more, is another name.
function nearly({ signs: a, digits: inA }, { signs: b, digits: inB }) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const rest = (list, skip) => list.slice(i + skip).join('');
  // What looks like a digit counts as one here.
  const digit = (list, known) => known[i] || 'ol'.includes(list[i]);
  if (a.length === b.length) return !((inA[i] || inB[i]) && digit(a, inA) && digit(b, inB)) && rest(a, 1) === rest(b, 1);
  const [long, short, known] = a.length > b.length ? [a, b, inA] : [b, a, inB];
  return !known.slice(i).some(Boolean) && rest(long, 1) === rest(short, 0);
}

// Scripts without gaps between words have no edges of words.
const letter = (sign) => !!sign && /[\p{L}\p{N}]/u.test(sign) && !/[\u3040-\u9fff\uac00-\ud7af]/.test(sign);
const SLIM = /[iljIt1.,:;'|!()[\]\s]/, BROAD = /[mwMW@%]/;
const wideness = (text) => [...text].reduce((sum, one) => sum + (SLIM.test(one) ? 0.5 : BROAD.test(one) ? 1.4 : 1), 0);

// Where the name stands in a line: { x, y, width, height, exact, alone, chat }, or null. In a longer line its box is estimated from the letters.
function nameIn(name, line) {
  const text = String(line?.text ?? ''), sought = folded(name), wanted = sought.signs, { signs, from, digits } = folded(text);
  if (!wanted.length || !signs.length || ![line.x, line.y, line.width, line.height].every(Number.isFinite)) return null;
  const size = wanted.length, lengths = size >= 4 ? [size, size - 1, size + 1] : [size];
  let best = null;
  for (const long of lengths) for (let i = 0; i + long <= signs.length; i++) {
    const part = signs.slice(i, i + long), exact = long === size && part.every((sign, at) => sign === wanted[at]);
    if (best && !exact || !exact && (size < 4 || !nearly({ signs: part, digits: digits.slice(i, i + long) }, sought))) continue;
    const start = from[i], last = from[i + long - 1], end = last + String.fromCodePoint(text.codePointAt(last)).length;
    if (letter(text[start - 1]) && letter(text[start]) || letter(text[end]) && letter(text[end - 1])) continue;
    best = { start, end, exact, others: signs.length - long };
    if (exact) break;
  }
  if (!best) return null;
  const { start, end, exact, others } = best, whole = wideness(text) || 1, left = wideness(text.slice(0, start)) / whole, share = wideness(text.slice(start, end)) / whole;
  return { x: line.x + line.width * left, y: line.y, width: line.width * share, height: line.height, exact, alone: others <= 4, chat: /^\s*[:：>»]\s*\S/u.test(text.slice(end)) };
}

const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
const apart = (one, spot) => { const [x, y] = middle(one); return Math.hypot(x - spot.x, y - spot.y); };
const atEdge = ({ x, y }) => x < EDGE || x > 1000 - EDGE || y < EDGE || y > 1000 - EDGE;

// The same name often also stands in a corner, in a list, or in what somebody wrote. Remembers each place where it was read, to tell which one belongs to a figure.
class Spots {
  constructor() { this.list = []; this.last = null; this.unsure = 0; }

  // A new round: what always stands there still does, and everything else is somewhere else.
  again() { this.list = this.list.filter(({ display }) => display); this.last = null; this.unsure = 0; }

  // found: what nameIn gave for the lines of one picture. Gives the one over the figure, or null.
  choose(found) {
    const left = new Set(found), free = new Set(this.list), match = (most) => {
      const pairs = [...left].flatMap((one) => [...free].map((spot) => ({ one, spot, far: apart(one, spot) }))).filter(({ far }) => far < most).sort((a, b) => a.far - b.far);
      for (const { one, spot, far } of pairs) {
        if (!left.has(one) || !free.has(spot)) continue;
        left.delete(one); free.delete(spot);
        [spot.x, spot.y] = middle(one);
        if (Math.hypot(spot.x - spot.fromX, spot.y - spot.fromY) > WENT) Object.assign(spot, { moved: true, display: false });
        // Small steps in one direction add up only as long as the thing is new, so that an estimated box does not seem to walk.
        Object.assign(spot, { still: far < SAME ? spot.still + 1 : 0, missed: 0, one });
      }
    };
    for (const spot of this.list) spot.one = null;
    // What is where it was comes first. Only then can something else have gone from one place to another.
    match(SAME); match(STEP);
    for (const one of left) { const [x, y] = middle(one); this.list.push({ x, y, fromX: x, fromY: y, still: 0, moved: false, display: false, missed: 0, one }); }
    for (const spot of free) spot.missed++;
    const seen = this.list.filter(({ one }) => one);
    // While one of them goes around, the one that stays is only a display.
    if (seen.some(({ moved, still }) => moved && !still)) for (const spot of seen) if (!spot.moved && spot.still) spot.display = true;
    this.list = this.list.filter((spot) => spot.missed < (spot.display ? 60 : 4));
    const good = seen.filter((spot) => !spot.display && !spot.one.chat && !(atEdge(spot) && !spot.moved && spot.still >= 6)).map((spot) => ({ spot, worth:
      (spot.moved ? 4 : spot.still >= 3 ? -1 : 0) + (spot.one.alone ? 1.5 : 0) + (spot.one.exact ? 1 : 0) + (spot === this.last ? 1 : 0) - (atEdge(spot) ? 1.5 : 0) - Math.hypot(spot.x - 500, spot.y - 500) / 700 })).sort((a, b) => b.worth - a.worth);
    // Two that are alike: a moment later one of them has moved.
    if (good.length > 1 && !good[0].spot.moved && good[0].worth - good[1].worth < 1 && this.unsure++ < 3) return null;
    this.last = good[0]?.spot ?? null;
    return this.last?.one ?? null;
  }
}

// lines: in thousandths of the window. others: the other names that are looked for, so that a line with one of them exactly is not taken for a misread one.
const foundIn = (name, lines, others = []) => lines.map((line) => { const one = nameIn(name, line); return one && !one.exact && others.some((other) => nameIn(other, line)?.exact) ? null : one; }).filter(Boolean);

class NameTags {
  // ask: native's playAround. read: { lines, at }, the lines of the window and when its picture was taken, or null. tell: says something to the AI once.
  constructor({ ask, read, tell, now = Date.now, rest = (time) => delay(time) }) { Object.assign(this, { ask, read, tell, now, rest, list: [], readAt: -Infinity, takenAt: null, began: null, running: false }); }

  // names: [{ name, kind }], kind as for native/Skills.cs: 0 a target, 2 the own figure. What is looked for already goes on.
  wants(names) {
    const key = ({ name, kind }) => kind + folded(name).signs.join('');
    this.list = names.map((one) => this.list.find((old) => key(old) === key(one)) ?? { ...one, spots: new Spots(), hits: 0, misses: 0, ever: false, told: false });
  }

  get gap() {
    const open = this.list.filter(({ told, ever }) => !told || ever);
    return !open.length ? RARELY : open.every(({ hits }) => hits >= SURE) ? SELDOM : OFTEN;
  }

  // Whether the name of the own figure is no longer over one: it is not read any more, or it stands still, as in a table.
  get lostOwn() { const own = this.list.find(({ kind }) => kind === 2); return !!own?.ever && (own.misses >= 3 || (own.spots.last?.still ?? 0) >= 4); }

  async step() {
    if (!this.list.length || this.now() - this.readAt < this.gap) return;
    const seen = await this.ask({});
    if (seen?.resting) return;
    if (seen && seen.began !== this.began) { this.began = seen.began; for (const one of this.list) { one.spots.again(); one.hits = 0; } }
    this.readAt = this.now();
    const read = await this.read();
    // The same picture twice says nothing new.
    if (!read?.lines || read.at === this.takenAt) return;
    this.takenAt = read.at;
    const names = [];
    for (const one of this.list) {
      const found = foundIn(one.name, read.lines, this.list.filter((other) => other !== one).map(({ name }) => name)), tag = one.spots.choose(found);
      // Two places that cannot be told apart yet were read all the same.
      if (tag) { Object.assign(one, { hits: one.hits + 1, misses: 0, ever: true }); names.push({ kind: one.kind, name: one.name, ...Object.fromEntries(['x', 'y', 'width', 'height'].map((side) => [side, Math.min(1, Math.max(0, tag[side] / 1000))])) }); continue; }
      one.misses++;
      if (one.misses > 1) one.hits = 0;
      if (!one.ever && !one.told && one.misses >= IN_VAIN) {
        one.told = true;
        this.tell('“' + one.name + '” cannot be read over a figure, so it does not help to find ' + (one.kind === 2 ? 'the own figure' : 'that target') + '. Give ' + (one.kind === 2 ? 'me' : 'target') + ' by a color that only it has or by a learned object instead, or let the user turn on names in the settings of the game. The play goes on.');
      }
    }
    if (names.length) { const age = Math.max(0, Math.round(this.now() - read.at)); await this.ask({ names: names.map((one) => ({ ...one, age })) }); }
  }

  // Ends with the play, and as soon as no name is wanted any more.
  async run(over) {
    if (this.running) return;
    this.running = true;
    try {
      for (let bad = 0; this.list.length && !over() && bad < 20;) {
        // Between two rounds nothing plays, and then there is nothing to ask.
        try { await this.step(); bad = 0; } catch (error) { if (!/^Nothing is (?:playing|being played)/.test(error?.message ?? '')) bad++; }
        await this.rest(PACE);
      }
    } finally { this.running = false; }
  }
}

// The names in what native is asked to look for
const namesIn = (things = []) => things.filter(({ name, kind }) => name && kind !== 1).map(({ name, kind }) => ({ name, kind }));

module.exports = { NameTags, Spots, nameIn, foundIn, folded, nearly, namesIn };
