const { words } = require('./match.cjs');

// Who is talking, from what an app shows while there is sound. It knows no apps, colors, or languages: a mark counts as
// "talking" only after it has come with the sound and gone with the silence several times, on whichever person it appears.
const KEEP = 15 * 60_000;
const HOLD = 400; // Pauses between words are not silence, and apps switch their mark off a little late.
const QUIET = 200; // What is left of a silence after that must last this long to say anything.
const BITS = 5; // Evidence wanted: 1 in 32 that it is chance, and more for every further mark that was tried.

const right = (box) => box.x + box.width, bottom = (box) => box.y + box.height;
const size = (box) => box.width * box.height;
const inside = (inner, outer, room = 8) => inner.x >= outer.x - room && inner.y >= outer.y - room && right(inner) <= right(outer) + room && bottom(inner) <= bottom(outer) + room;
const channels = (color) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
const apart = (a, b) => Math.max(...channels(a).map((value, i) => Math.abs(value - channels(b)[i])));
const full = (item) => item.state ? item.name + ', ' + item.state : item.name;
const counted = (text) => text.replace(/\p{N}+/gu, '#');
// A name can be all symbols, and those have no words to compare.
const plain = (text) => words(text).join(' ') || text.trim();
const same = (a, b) => plain(a) === plain(b);
const SPLIT = /\s*[,;:|()\n•·]+\s*|\s[-–—]\s/gu;
const tails = (name) => [...name.matchAll(SPLIT)].filter((match) => match.index).map((match) => ({ at: match.index, text: name.slice(match.index + match[0].length) }));

// "Sam, muted" and "Ann, muted": what several people share after their name is a state, in any language. Names come in every
// script and style, so nothing else about them is changed.
function plainName(name, others = []) {
  const elsewhere = new Set(others.filter((other) => !same(other, name)).flatMap((other) => tails(other).map((tail) => plain(tail.text))));
  const cut = tails(name).find((tail) => elsewhere.has(plain(tail.text)));
  return cut ? name.slice(0, cut.at) : name;
}

// What stays the same in "Sam, speaking" and "Sam, not speaking", or in "Speaking: Sam" and "Sam".
function lasting(texts) {
  const shared = (lists) => {
    let length = 0;
    while (lists.every((list) => length < list.length && list[length] === lists[0][length])) length++;
    // Not the first letters of a word that differs further on.
    const part = (letter) => /[\p{L}\p{N}\p{M}]/u.test(letter ?? '');
    if (!lists.some((list) => list.length === length)) while (length && part(lists[0][length - 1]) && lists.some((list) => part(list[length]))) length--;
    return lists[0].slice(0, length);
  };
  const lists = texts.map((text) => [...text]);
  const start = shared(lists).join(''), end = shared(lists.map((list) => [...list].reverse())).reverse().join('');
  const tidy = (text) => texts.includes(text) ? text : text.replace(/^[\s,;:|()•·–—-]+|[\s,;:|(•·–—-]+$/gu, '');
  // The name comes first in most apps, and the state after it can share an ending too.
  return tidy(start) || tidy(end);
}

// The name that belongs to an outline: that of the tile it runs around, a label in it, the row it is in, a label next to it,
// or the larger tile that holds nobody else.
function nameAt(outline, items) {
  // Icon fonts use private characters.
  const labels = items.filter((item) => /[^\s\p{Co}]/u.test(item.name));
  const around = labels.filter((item) => inside(outline, item)).sort((a, b) => size(a) - size(b));
  // Buttons say what they do. The person is a label, and no other label reads the same.
  const people = labels.filter((item) => item.kind !== 'Button');
  const others = people.map((item) => item.name);
  const clean = (item) => plainName(item.name, others);
  if (around[0] && size(around[0]) <= size(outline) * 1.7) return clean(around[0]);
  const within = people.filter((item) => inside(item, outline, 2) && others.filter((name) => same(name, item.name)).length <= (item.kind === 'Text' ? 2 : 1));
  if (within.length) return clean(within.sort((a, b) => size(b) - size(a))[0]);
  const alone = around.filter((item) => item.kind !== 'Button' && !people.some((other) => other !== item && inside(other, item, 2) && size(other) < size(item) && !plain(item.name).includes(plain(other.name))));
  const row = alone.find((item) => item.height <= outline.height * 2.5 || item.width <= outline.width * 2.5);
  if (row) return clean(row);
  const beside = people.map((item) => {
    const across = item.x - right(outline), down = item.y - bottom(outline);
    const level = Math.abs(item.y + item.height / 2 - outline.y - outline.height / 2) < outline.height / 2;
    const centered = Math.abs(item.x + item.width / 2 - outline.x - outline.width / 2) < outline.width / 2;
    return { item, away: level && across >= -2 ? across : centered && down >= -2 ? down : Infinity };
  }).filter((entry) => entry.away <= Math.min(40, outline.height)).sort((a, b) => a.away - b.away);
  if (beside.length) return clean(beside[0].item);
  const tile = alone.find((item) => item.kind !== 'Window' && item.kind !== 'Pane' && item.kind !== 'Document');
  return tile ? clean(tile) : '';
}

// How surely two yes/no facts go together, in bits (a G-test on how often each pair occurred).
function evidence(both, first, second, neither) {
  const total = both + first + second + neither;
  if (!total || both * neither <= first * second) return 0;
  const part = (count, row, column) => count ? count * Math.log2(count * total / (row * column)) : 0;
  return part(both, both + first, both + second) + part(first, both + first, first + neither) +
    part(second, second + neither, both + second) + part(neither, second + neither, first + neither);
}

class Talking {
  constructor() { this.reset(); }

  reset() {
    this.window = '';
    this.samples = [];
    this.items = [];
    this.texts = new Map();
    this.colors = new Map();
    this.marks = null;
  }

  // What to ask the desktop helper next.
  request() {
    return { duration: 1000, gap: 100, ...(this.window ? { window: this.window } : { fresh: true }) };
  }

  // Takes one answer of the helper.
  add(look) {
    if (!look?.window) { this.window = ''; return; }
    if (this.window && this.window !== look.window) this.reset();
    this.window = look.window;
    this.marks = null;
    const readings = [...(look.names ?? [])];
    const shapes = new Map((look.outlines ?? []).map((outline) => [outline.id, outline]));
    const named = new Map();
    const read = (reading) => {
      this.items = reading.items;
      named.clear();
      for (const item of reading.items) {
        const known = this.texts.get(item.id) ?? { all: new Map(), names: new Set() };
        // A counter or a clock is not a state.
        const text = counted(full(item));
        if (known.all.size < 12 && !known.all.has(text)) { known.all.set(text, full(item)); known.names.add(item.name); }
        this.texts.set(item.id, known);
      }
    };
    // The first names arrive a little after the first pictures.
    if (!this.items.length && readings.length) read(readings.shift());
    for (const sample of look.samples) {
      while (readings.length && readings[0].at <= sample.at) read(readings.shift());
      const on = [];
      for (const id of sample.on) {
        const outline = shapes.get(id);
        if (!outline) continue;
        if (!named.has(id)) named.set(id, nameAt(outline, this.items));
        on.push({ mark: this.color(outline.color), name: named.get(id) });
      }
      const said = this.items.filter((item) => this.texts.get(item.id)?.all.size > 1).map((item) => ({ id: item.id, text: counted(full(item)), item }));
      this.samples.push({ at: sample.at, sound: sample.sound, microphone: sample.microphone ?? 0, on, said });
    }
    for (const reading of readings) read(reading);
    const oldest = (this.samples.at(-1)?.at ?? 0) - KEEP;
    if (this.samples[0]?.at < oldest) this.samples = this.samples.filter((sample) => sample.at >= oldest);
    if (this.texts.size > 5000) this.texts = new Map(this.items.map((item) => [item.id, this.texts.get(item.id)]));
  }

  // The app draws the same mark around everybody, so what is learned from one person counts for all.
  color(value) {
    if (this.colors.has(value)) return this.colors.get(value);
    const [near] = [...new Set(this.colors.values())].map((known) => ({ known, away: apart(known, value) })).filter((one) => one.away <= 16).sort((a, b) => a.away - b.away);
    this.colors.set(value, near?.known ?? value);
    return near?.known ?? value;
  }

  // Which names each possible mark was on, moment by moment.
  candidates() {
    const found = new Map();
    const put = (mark, at, name) => {
      if (!found.has(mark)) found.set(mark, new Map());
      const moments = found.get(mark);
      if (!moments.has(at)) moments.set(at, new Set());
      if (name) moments.get(at).add(name);
    };
    // Words that come and go in the text of one person, and what stays.
    const changing = new Map(), settled = new Map();
    for (const [id, { all, names }] of this.texts) {
      if (all.size < 2) continue;
      const lists = [...all.keys()].map(words), name = lasting([...names]);
      changing.set(id, { name, loose: [...new Set(lists.flat())].filter((word) => !lists.every((list) => list.includes(word))) });
      if (name) for (const other of names) settled.set(other, name);
    }
    this.samples.forEach((sample, at) => {
      for (const { mark, name } of sample.on) put(mark, at, settled.get(name) ?? name);
      for (const { id, text, item } of sample.said) {
        const change = changing.get(id);
        if (!change?.name) continue;
        const have = words(text);
        const others = this.items.filter((other) => other.id !== item.id).map((other) => other.name);
        // "Not speaking" turns into "speaking": a word that goes away can be the mark too.
        for (const word of change.loose) put((have.includes(word) ? '+' : '-') + word, at, plainName(change.name, others));
      }
    });
    return found;
  }

  // Loud and silent stretches. Your own voice lights up your own mark, so the microphone counts as sound here.
  stretches() {
    const loud = (key) => {
      const levels = this.samples.map((sample) => sample[key]).filter((level) => level > 0).sort((a, b) => a - b);
      const limit = Math.max(0.002, (levels[Math.floor(levels.length * 0.9)] ?? 0) * 0.08);
      return this.samples.map((sample) => sample[key] > limit);
    };
    const sound = loud('sound'), microphone = loud('microphone');
    const list = [];
    let last = -Infinity;
    this.samples.forEach((sample, at) => {
      const heard = sound[at] || microphone[at];
      if (heard) last = sample.at;
      const active = heard || sample.at - last <= HOLD;
      const current = list.at(-1);
      if (current?.active === active && sample.at - this.samples[current.to].at < 1500) current.to = at;
      else list.push({ active, from: at, to: at });
    });
    return { list, sound, microphone };
  }

  // The marks that mean talking, with the evidence for each.
  learn() {
    if (this.marks) return this.marks;
    const { list, sound, microphone } = this.stretches();
    const candidates = this.candidates();
    const useful = list.filter((one) => one.active || this.samples[one.to].at - this.samples[one.from].at >= QUIET);
    const found = [];
    for (const [mark, moments] of candidates) {
      if (moments.size < 3) continue;
      let both = 0, soundOnly = 0, markOnly = 0, neither = 0, quiet = 0, quietOn = 0;
      for (const { active, from, to } of useful) {
        let on = 0;
        for (let at = from; at <= to; at++) if (moments.has(at)) on++;
        const shown = on / (to - from + 1) > 0.4;
        if (active) { if (shown) both++; else soundOnly++; }
        else {
          if (shown) markOnly++; else neither++;
          quiet += to - from + 1;
          quietOn += on;
        }
      }
      if (both + markOnly >= 3) found.push({ mark, moments, fits: both >= 3 && quietOn <= quiet * 0.2, bits: evidence(both, soundOnly, markOnly, neither) });
    }
    // The more marks of one sort there are to choose from, the easier one of them fits by chance.
    const sort = (one) => one.mark[0] === '#', drawn = found.filter(sort).length;
    const needed = (one) => BITS + Math.log2(1 + (sort(one) ? drawn : found.length - drawn));
    const best = Math.max(0, ...found.filter((one) => one.fits).map((one) => one.bits));
    this.marks = found.filter((one) => one.fits && one.bits >= Math.max(needed(one), best / 2));
    this.marks.sort((a, b) => b.bits - a.bits);
    this.marks.sound = sound;
    this.marks.microphone = microphone;
    return this.marks;
  }

  // The names that go with the sound between two moments (milliseconds since 1970), most likely first. Empty when unsure.
  who(from, to) {
    const marks = this.learn();
    if (!marks.length) return [];
    const totals = new Map();
    let heard = 0;
    this.samples.forEach((sample, at) => {
      if (sample.at < from || sample.at > to || !marks.sound[at]) return;
      heard++;
      const names = new Set(marks.flatMap(({ moments }) => [...(moments.get(at) ?? [])]));
      for (const name of names) totals.set(name, (totals.get(name) ?? 0) + 1);
    });
    if (heard < 2) return [];
    const own = this.self();
    return [...totals].map(([name, count]) => ({ name, share: count / heard, sure: Math.min(0.99, 1 - 2 ** -(marks[0].bits - 2)) }))
      .filter((entry) => entry.share >= 0.3 && entry.name !== own).sort((a, b) => b.share - a.share);
  }

  // The name of the user in this call: its mark comes with the microphone while the app itself is silent.
  self() {
    const marks = this.learn();
    const counts = new Map();
    this.samples.forEach((_, at) => {
      if (marks.sound[at] === marks.microphone[at]) return;
      for (const name of new Set(marks.flatMap(({ moments }) => [...(moments.get(at) ?? [])]))) {
        const count = counts.get(name) ?? { microphone: 0, sound: 0 };
        count[marks.sound[at] ? 'sound' : 'microphone']++;
        counts.set(name, count);
      }
    });
    const [best] = [...counts].filter(([, count]) => count.microphone >= 10 && count.microphone > count.sound * 3).sort((a, b) => b[1].microphone - a[1].microphone);
    return best?.[0] ?? '';
  }
}

module.exports = { Talking, evidence, lasting, nameAt, plainName };
