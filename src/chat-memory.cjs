const { SECRET } = require('./memory.cjs');
const { distance } = require('./match.cjs');
const { likeness } = require('./word-sense.cjs');
const { theSense, direction, showsNames, meant, closenessOf } = require('./nearest.cjs');

// How much of a conversation is kept: messages, characters in all, and characters of one message.
const MOST = 2000, ROOM = 1_000_000, LONGEST = 60_000;
const BUDGET = 7000, RECENT = 8;
// A stretch of this many older messages is condensed at a time, when someone supplies a way to do that.
const STRETCH = 24, SUMMARY = 400;
const PIECE = 240, GAP = ' … ';
const MATCHED = 'Earlier in this conversation (parts that fit this request; where they disagree, the later one counts):';
const OUTLINE = 'Other earlier requests, oldest first: ', NEWEST = 'Newest messages:';

// How close in meaning an older question or its answer has to be to a request, also when the request asks about earlier or names somebody else.
// Something to do needs an earlier message less often than a question does.
const CLOSE = 0.53, CLOSE_ASKED = 0.46, CLOSE_BACK = 0.42, CLOSE_OTHER = 0.8;
const ASKS = /\?|^\W*(?:(?:and|so|but|und|y)\s+)?(?:wh(?:at|en|ere|ich|o|ose|y)|how|is|are|was|were|do|does|did|has|have|can|wer|wie|wann|wo|warum|welche\w*|wieviel|qu[eé]|qui[eé]n|cu[aá]\w+|d[oó]nde|c[oó]mo)\b/i;
// How alike they have to be at first sight to be compared word by word, and below what one shared word is a coincidence.
const GLANCE = 0.22, CHANCE = 0.15, COMPARED = 8, SENSED = 4;

// Words that say nothing about what a request is about.
const COMMON = new Set(('a about after again ago all also am an and any are as at be been before but by can could did do does doing don done earlier else for from gave get give go got had has have he her here him his how i if in into is it its just last let like ll ' +
  'made make me mean mention mentioned many more much my need new no not now of off ok okay on one ones open or our out over please previous previously put re really remember remind said same say set she should so some something still such talked tell than thank thanks that the their them then there these ' +
  'they thing things this those to told too try up us use used ve very want wanted was we were what when where which who why will with would yes yet you your').split(' '));
const BACK = /\b(?:before|earlier|previous(?:ly)?|again|ago|remember|remind|mentioned|talked about|the (?:first|last|other|same) (?:one|time|thing)|like last time|(?:did|have|had) (?:i|you|we)|(?:i|you|we) (?:said|told|asked|had|did|made|wanted|chose|picked))\b/i;
const FIRST = /\b(?:first|very beginning|at the start|in the beginning)\b/i;
const COUNTS = /\b(?:how (?:much|many|long|old|far|big)|when|what (?:time|date|day)|number|price|costs?|phone|address)\b/i;
const CORRECTS = /^(?:(?:oh|um|uh|ah|sorry|hey|but|so)[\s,.]+)*(?:and|also|plus|no|not|actually|wait|instead|rather|change|make (?:it|that)|correction|i meant)\b/i;
// Chinese, Japanese, and Thai have no spaces between words, so pairs of characters stand in for words there.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]+/gu;

const stem = (word) => {
  if (word.length <= 4 || /\p{N}/u.test(word)) return word;
  const short = word.replace(/ies$/, 'y').replace(/(?:ing|ed|es|s|e)$/, '');
  return short.length < 3 ? word : short.replace(/([^aeiouls])\1$/, '$1');
};
// Accents go, but the letters of Korean stay in one piece.
const flat = (text) => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');

// Every word that carries meaning, with whether it looks like a name or a number.
function wordsOf(raw) {
  const text = flat(raw), found = [];
  for (const match of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    const [shown] = match, lower = shown.toLowerCase();
    const runs = lower.match(UNSPACED);
    if (runs) {
      for (const run of runs) {
        const letters = [...run];
        if (letters.length === 1) found.push({ term: run, shown: run, name: false });
        for (let i = 1; i < letters.length; i++) found.push({ term: letters[i - 1] + letters[i], shown: letters[i - 1] + letters[i], name: false });
      }
      const rest = lower.replace(UNSPACED, ' ').trim();
      if (rest) for (const part of rest.split(/\s+/)) found.push({ term: stem(part), shown: part, name: false });
      continue;
    }
    const number = /\p{N}/u.test(lower);
    if (!number && (lower.length < 2 || COMMON.has(lower))) continue;
    const starts = !match.index || /[.!?:;"“”\n]\s*$/.test(text.slice(Math.max(0, match.index - 3), match.index));
    found.push({ term: stem(lower), shown, name: number || !starts && /^\p{Lu}/u.test(shown) });
  }
  return found;
}

// Never leave half of an emoji behind.
const head = (text, length) => text.slice(0, Math.max(0, length)).replace(/[\uD800-\uDBFF]$/, '');
const tail = (text, length) => length > 0 ? text.slice(-length).replace(/^[\uDC00-\uDFFF]/, '') : '';
const middle = (text, length) => text.length <= length ? text
  : length <= GAP.length ? head(text, length)
    : head(text, Math.ceil((length - GAP.length) * 0.6)) + GAP + tail(text, Math.floor((length - GAP.length) * 0.4));
const oneLine = (text) => text.replace(/\s+/g, ' ').trim();
const atWord = (text, length) => text.length <= length ? text : head(text, length - 1).replace(/\s+\S*$/, '') + '…';

// Sentences and lines, none longer than PIECE.
function split(text) {
  const pieces = [];
  let start = 0;
  const cut = (end) => {
    while (end - start > PIECE) {
      const space = text.lastIndexOf(' ', start + PIECE), to = space > start + PIECE / 2 ? space + 1 : start + PIECE;
      pieces.push({ start, end: to });
      start = to;
    }
    if (end > start) pieces.push({ start, end });
    start = end;
  };
  for (const match of text.matchAll(/[.!?]+(?=\s)|[。！？]+|\n+/g)) cut(match.index + match[0].length);
  cut(text.length);
  for (const piece of pieces) piece.terms = new Set(wordsOf(text.slice(piece.start, piece.end)).map(({ term }) => term));
  return pieces;
}

// The start, the end, and the sentences that fit the request, in at most "length" characters.
function excerpt(item, wanted, length, { start = 0.3, end = 0.2 } = {}) {
  const { text } = item;
  if (text.length <= length) return text;
  const pieces = item.pieces ??= split(text);
  let fits = pieces.map((piece) => ({ piece, score: [...wanted].reduce((sum, [term, weight]) => sum + (piece.terms.has(term) ? weight : 0), 0) }))
    .filter(({ score }) => score).sort((a, b) => b.score - a.score || b.piece.start - a.piece.start);
  // Chosen for its meaning, so the sentence that is closest to the request is the one to show.
  if (!fits.length && wanted.of && length >= 80) {
    const near = pieces.slice(0, 60).map((piece) => { const of = direction(text.slice(piece.start, piece.end)); return { piece, score: of ? likeness(of, wanted.of) : 0 }; }).reduce((a, b) => b.score > a.score ? b : a);
    if (near.score >= GLANCE) fits = [near];
  }
  if (!fits.length || length < 80) return middle(text, length);
  let left = length;
  const ranges = [];
  const take = (from, to) => {
    // Each range may need a mark on both sides.
    const room = left - 2 * GAP.length;
    if (room < 20) return;
    const until = Math.min(to, from + room);
    ranges.push([from, until]);
    left -= until - from + 2 * GAP.length;
  };
  take(0, Math.floor(length * start));
  if (end) take(text.length - Math.floor(length * end), text.length);
  for (const { piece } of fits) take(piece.start, piece.end);
  ranges.sort((a, b) => a[0] - b[0]);
  const joined = [];
  for (const [from, to] of ranges) {
    if (joined.length && from <= joined.at(-1)[1]) joined.at(-1)[1] = Math.max(joined.at(-1)[1], to);
    else joined.push([from, to]);
  }
  const parts = joined.map(([from, to]) => text.slice(from, to).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '').trim());
  return parts.join(GAP) + (joined.at(-1)[1] < text.length ? GAP.trimEnd() : '');
}

const timeOf = (at) => { const time = at instanceof Date ? at.getTime() : typeof at === 'string' ? Date.parse(at) : at; return Number.isFinite(time) ? time : undefined; };
// What a message is about, worked out when it comes in so that no request waits for it. A long one has several parts.
const sensed = (item) => item.pieces ? item.pieces.slice(0, SENSED).map(({ start, end }) => direction(item.text.slice(start, end))) : [direction(item.text)];
// Only worth its characters when it was a while ago.
function ago(at, now) {
  const hours = (now - at) / 3_600_000;
  if (!(hours >= 1)) return '';
  const [count, unit] = hours < 48 ? [Math.round(hours), 'hour'] : [Math.round(hours / 24), 'day'];
  return '(' + count + ' ' + unit + (count === 1 ? '' : 's') + ' ago) ';
}

// The conversation of this run. For each request it finds the parts worth sending, on this PC and without any AI.
class ChatMemory {
  constructor({ summarize } = {}) {
    this.summarize = summarize;
    this.reset();
  }

  reset() {
    this.items = [];
    this.byId = new Map();
    // What was asked, together with what was answered.
    this.turns = [];
    // Which messages have a word, oldest first.
    this.places = new Map();
    this.known = new Map();
    this.summaries = [];
    this.size = 0;
    this.next = 1;
    this.hidden = null;
    this.condensing = null;
    this.triedAt = 0;
  }

  clear() { this.reset(); }

  add({ role, text, at, secret } = {}) {
    const added = this.keep({ role, text, at, secret });
    if (added) this.condense();
    return added;
  }

  keep({ role, text, at, secret, id = this.next }) {
    if (role !== 'user' && role !== 'model' || typeof text !== 'string' || !text) return false;
    if (role === 'user') this.hidden = null;
    if (secret || SECRET.test(text)) {
      // The answer must not repeat it either, and does not belong to the question before it.
      this.hidden = [...this.hidden ?? [], ...text.split(/\s+/).map((word) => word.replace(/^\P{L}*(?=\p{L})|[.,;:!?"'”’)]+$/gu, '')).filter((word) => word.length > 3 && /\d/.test(word))];
      return false;
    }
    if (this.hidden?.some((word) => text.includes(word))) return false;
    const item = { id, role, text: middle(text, LONGEST), at: timeOf(at) };
    this.next = id + 1;
    if (item.text.length > PIECE) item.pieces = split(item.text);
    const words = wordsOf(item.text);
    item.terms = new Set(words.map(({ term }) => term));
    if (theSense()) item.of = sensed(item);
    for (const { term, shown, name } of words) {
      const word = this.known.get(term);
      if (!word) this.known.set(term, { shown, name });
      else if (name) word.name = true;
    }
    for (const term of item.terms) {
      const place = this.places.get(term);
      if (place) place.push(id); else this.places.set(term, [id]);
    }
    const apart = this.hidden && !this.hidden.apart;
    if (apart) this.hidden.apart = true;
    if (role === 'user' || apart || !this.turns.length) this.turns.push({ items: [] });
    item.turn = this.turns.at(-1);
    item.turn.items.push(item);
    this.items.push(item);
    this.byId.set(id, item);
    this.size += item.text.length;
    while (this.items.length > MOST || this.size > ROOM) this.drop(this.items[0]);
    return true;
  }

  drop(item) {
    this.items.splice(this.items.indexOf(item), 1);
    this.byId.delete(item.id);
    this.size -= item.text.length;
    for (const term of item.terms) {
      const place = this.places.get(term);
      place.splice(place.indexOf(item.id), 1);
      if (!place.length) { this.places.delete(term); this.known.delete(term); }
    }
    const { items } = item.turn;
    items.splice(items.indexOf(item), 1);
    if (!items.length) this.turns.splice(this.turns.indexOf(item.turn), 1);
  }

  // Words that turned out to be meant for someone else leave the conversation again.
  remove(text) {
    const item = this.items.findLast((entry) => entry.role === 'user' && entry.text === text);
    if (item) this.drop(item);
    return !!item;
  }

  // The words of a request that the older part knows, and how much each one says.
  wanted(request, count) {
    const seen = new Map(), missing = [];
    const text = request.length > 4000 ? head(request, 3000) + ' ' + tail(request, 1000) : request;
    for (const { term } of wordsOf(text)) if (!seen.has(term)) seen.set(term, 0);
    const weigh = (term) => Math.log(1 + count / this.places.get(term).length) * (this.known.get(term)?.name ? 1.3 : 1);
    const wanted = new Map();
    let whole = 0;
    for (const term of seen.keys()) {
      if (this.places.has(term)) { const weight = weigh(term); wanted.set(term, weight); whole += weight; }
      else missing.push(term);
    }
    // A word that never came up says little about whether the rest fits.
    // Speech recognition misspells, and some languages join words, so a close word also counts, but less.
    for (const term of missing.slice(0, 6)) {
      whole += Math.log(1 + count) / 4;
      if (term.length < 4 || /\p{N}/u.test(term)) continue;
      let close = 0;
      for (const other of this.places.keys()) {
        if (close >= 3) break;
        if (wanted.has(other) || !(other.startsWith(term) || other.length >= 4 && term.startsWith(other) ||
          term.length >= 5 && other[0] === term[0] && Math.abs(other.length - term.length) <= 1 && distance(term, other) === 1)) continue;
        wanted.set(other, weigh(other) * 0.6);
        close++;
      }
    }
    // A long pasted request is about its rarest words.
    return { whole, wanted: new Map([...wanted].sort((a, b) => b[1] - a[1]).slice(0, 40)) };
  }

  // The older questions that share enough with a request, the best first.
  matches(request, wanted, whole, older, before, back) {
    const found = new Map();
    for (const [term, weight] of wanted) {
      for (const id of this.places.get(term)) {
        if (id >= before) break;
        const { turn, role, terms } = this.byId.get(id);
        const hits = found.get(turn) ?? new Map();
        found.set(turn, hits);
        // A pasted document has nearly every word, so one word in it says less.
        const worth = weight * (role === 'user' ? 1 : 0.85) / (1 + Math.max(0, Math.log2(terms.size / 60)) * 0.15);
        hits.set(term, Math.max(worth, hits.get(term) ?? 0));
      }
    }
    const senses = this.close(request, wanted, older, before, back);
    const rare = Math.max(2, older.length * 0.04), counts = COUNTS.test(request), scored = [];
    older.forEach((turn, index) => {
      const hits = found.get(turn) ?? new Map(), close = senses?.close.get(turn) ?? 0;
      if (!hits.size && !close) return;
      const sum = [...hits.values()].reduce((total, worth) => total + worth, 0);
      const telling = hits.size > 1 || [...hits.keys()].some((term) => this.known.get(term).name || this.places.get(term).length <= rare * 2);
      // One shared word is often a coincidence, so it has to be a good part of what was asked.
      if (!close && !back && (!telling || sum < whole * (hits.size > 1 ? 0.3 : 0.45))) return;
      // "This page" in a request has nothing to do with the page that a train was on.
      if (!close && !back && hits.size === 1 && senses?.glance.get(turn) < CHANCE && ![...hits.keys()].some((term) => this.known.get(term).name)) return;
      const digits = counts && turn.items.some(({ id, text }) => id < before && /\d/.test(text));
      scored.push({ turn, index, hits, close, score: (sum + close * Math.max(whole, 1)) * (1 + 0.3 * (index + 1) / older.length) * (digits ? 1.2 : 1) });
    });
    return scored.sort((a, b) => b.score - a.score || b.index - a.index);
  }

  // Which older questions mean something close to a request, in whatever words, and how alike all of them are at first sight.
  close(request, wanted, older, before, back) {
    const of = wanted.of = theSense() ? direction(head(request, 1000)) : null;
    if (!of) return null;
    const glance = new Map(), close = new Map();
    for (const turn of older) {
      let most = -1;
      for (const item of turn.items) if (item.id < before) for (const one of item.of ??= sensed(item)) if (one) most = Math.max(most, likeness(of, one));
      // Without a direction, as in other alphabets, nothing is known about it.
      if (most > -1) glance.set(turn, most);
    }
    const names = showsNames(request) ? wordsOf(request).filter(({ term, name }) => name || this.known.get(term)?.name).map(({ term }) => term) : [], asked = meant(head(request, 1000)), asks = ASKS.test(request);
    for (const [turn] of [...glance].filter(([, near]) => near >= GLANCE).sort((a, b) => b[1] - a[1]).slice(0, COMPARED)) {
      const items = turn.items.filter(({ id }) => id < before), texts = items.slice(0, 2).map(({ text }) => head(text, PIECE));
      const most = Math.max(...new Set([texts[0], texts.join(' ')].map((text) => closenessOf(asked, meant(text)))));
      // A call to Anna is not a call to Priya, and the 14th is not the 21st.
      const other = names.length && !names.some((term) => items.some(({ terms }) => terms.has(term)));
      if (most >= (other ? CLOSE_OTHER : back ? CLOSE_BACK : asks ? CLOSE_ASKED : CLOSE)) close.set(turn, Math.min(1, most));
    }
    return { glance, close };
  }

  // Which older turns to show, the most useful first.
  choose(request, scored, older, back) {
    const chosen = new Set(), add = (turn) => { if (turn && chosen.size < 12) chosen.add(turn); };
    if (back && FIRST.test(request)) add(older[0]);
    const closest = Math.max(...scored.map(({ close }) => close));
    const best = scored.filter(({ score, close }) => score >= scored[0].score * 0.5 || close && close >= closest * 0.8).slice(0, 5);
    const follows = [];
    for (const { turn, index, hits } of best) {
      add(turn);
      // What was said last about the same thing may have changed it.
      const [strongest] = [...hits].sort((a, b) => b[1] - a[1])[0] ?? [];
      if (strongest) add(scored.filter((other) => other.hits.has(strongest)).reduce((last, other) => other.index > last.index ? other : last).turn);
      // "Fix that" needs what came before it, and "no, make it blue" changes what came before.
      if (this.leans(turn)) follows.push(older[index - 1]);
      for (let next = index + 1; next <= index + 2 && this.leans(older[next]); next++) follows.push(older[next]);
    }
    follows.forEach(add);
    // "Do it like before" names nothing, so the last things that left the newest messages are the best guess.
    if (back && !best.length) older.slice(-2).reverse().forEach(add);
    return chosen;
  }

  // Whether a request only makes sense together with the one before it.
  leans(turn) {
    const [first] = turn?.items ?? [];
    return first?.role === 'user' && first.text.length <= 160 && (first.terms.size <= 1 || CORRECTS.test(first.text));
  }

  outline(turns, before, room) {
    const entries = [], seen = new Set();
    let left = room - OUTLINE.length - 1, shown = 0;
    const put = (text) => { if (!text || text.length + 2 > left) return false; entries.unshift(text); left -= text.length + 2; return true; };
    const summaries = this.summaries.filter(({ to }) => to < before).reverse();
    let summary = 0, rest = turns.length;
    while (rest > 0) {
      const { items } = turns[rest - 1], [item] = items;
      const covering = summaries.findIndex(({ from, to }) => item.id >= from && item.id <= to);
      if (covering >= 0) {
        if (covering >= summary) { put(atWord(summaries[covering].text, Math.max(40, Math.min(left - 2, SUMMARY >> covering)))); summary = covering + 1; }
        rest--;
        continue;
      }
      if (shown >= 9 || left < 60) break;
      rest--;
      const line = item.role === 'user' ? oneLine(head(item.text, 400)) : '', same = line.toLowerCase();
      // "Send it" says nothing on its own.
      if (!line || !item.terms.size || this.leans(turns[rest]) || seen.has(same)) continue;
      seen.add(same);
      if (!put(shown < 3 ? atWord(line, 70) : this.gist(line, 32))) break;
      shown++;
    }
    // Of everything before that, only what came up more than once.
    if (rest > 0) {
      const often = new Map(), old = turns.slice(0, rest).filter(({ items: [{ id }] }) => !summaries.some(({ from, to }) => id >= from && id <= to));
      for (const { items: [item] } of old.slice(-400)) if (item.role === 'user' && !item.pieces) for (const term of item.terms) often.set(term, (often.get(term) ?? 0) + 1);
      const topics = [...often].filter(([term, count]) => count > 1 && this.known.has(term)).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([term]) => this.known.get(term).shown);
      if (old.length) put(atWord(old.length + ' more' + (topics.length ? ' (' + topics.join(', ') + ')' : ''), 100)) || put(old.length + ' more');
    }
    return entries.length ? OUTLINE + entries.join('; ') + '.' : '';
  }

  // The words of a request that say the most, in their order.
  gist(line, room) {
    const weight = (word) => { const [first] = wordsOf(word); return first ? 1 / (this.places.get(first.term)?.length ?? 1) * (this.known.get(first.term)?.name ? 2 : 1) : 0; };
    const words = line.split(' ').slice(0, 40).map((word, index) => ({ word: word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, ''), index })).map((entry) => ({ ...entry, weight: weight(entry.word) })).filter((entry) => entry.weight);
    let left = room;
    const kept = words.sort((a, b) => b.weight - a.weight).filter(({ word }) => { if (word.length + 1 > left) return false; left -= word.length + 1; return true; });
    return kept.length ? kept.sort((a, b) => a.index - b.index).map(({ word }) => word).join(' ') : atWord(line, room);
  }

  context(request = '', { budget = BUDGET, recent = RECENT, now = Date.now() } = {}) {
    budget = Number.isFinite(budget) ? Math.floor(budget) : BUDGET;
    recent = Number.isFinite(recent) ? Math.max(1, Math.floor(recent)) : RECENT;
    if (budget <= 0 || !this.items.length) return '';
    request = String(request ?? '');
    const newest = this.items.slice(-recent), before = newest[0].id;
    const needed = newest.reduce((sum, { role, text }) => sum + role.length + text.length + 3, -1);
    const older = [];
    for (const turn of this.turns) { if (turn.items[0].id >= before) break; older.push(turn); }
    if (!older.length && needed <= budget) return newest.map(({ role, text }) => role + ': ' + text).join('\n');
    const { wanted, whole } = this.wanted(request, this.items.length);
    const parts = [];
    if (older.length && budget >= 600) {
      const back = BACK.test(request), scored = this.matches(request, wanted, whole, older, before, back);
      const chosen = scored.length || back ? this.choose(request, scored, older, back) : new Set();
      const spare = budget - needed - NEWEST.length - 3;
      const share = Math.floor(budget * 0.4), small = Math.floor(budget * 0.08);
      const matched = this.show(chosen, older, wanted, before, Math.min(share, Math.max(spare - small, budget * (back ? 0.3 : 0.2))), now);
      if (matched.text) parts.push(matched.text);
      const outline = this.outline(older.filter((turn) => !matched.shown.has(turn)), before, Math.min(back ? 700 : 450, small + (this.summaries.length ? small : 0)));
      if (outline) parts.push(outline);
      if (parts.length) parts.push(NEWEST);
    }
    const used = parts.reduce((sum, part) => sum + part.length + 1, 0);
    return [...parts, ...this.latest(newest, wanted, budget - used)].join('\n').slice(0, budget);
  }

  // Chosen turns in time order, as many as there is room for.
  show(chosen, older, wanted, before, room, now) {
    const shown = new Map(), seen = new Set();
    let left = room - MATCHED.length;
    for (const turn of chosen) {
      const items = turn.items.filter(({ id }) => id < before);
      const same = items.map(({ text }) => text.toLowerCase()).join('\n');
      if (seen.has(same)) continue;
      seen.add(same);
      // The first one gets the most room, and nothing smaller than a sentence is worth showing.
      const most = Math.min(shown.size ? 700 : 1200, left);
      if (most < 100) break;
      const each = Math.floor(most / Math.min(items.length, 3)) - 30;
      const lines = [];
      let length = 0;
      for (const item of items) {
        const line = (item === items[0] && item.at ? ago(item.at, now) : '') + item.role + ': ' + excerpt(item, wanted, Math.max(40, each), { start: 0.15, end: 0 });
        if (length + line.length + 1 > most) break;
        lines.push(line);
        length += line.length + 1;
      }
      if (!lines.length) continue;
      shown.set(turn, lines.join('\n'));
      left -= length;
    }
    return { shown, text: shown.size ? [MATCHED, ...older.filter((turn) => shown.has(turn)).map((turn) => shown.get(turn))].join('\n') : '' };
  }

  // The newest messages word for word. Only when they do not fit, the longest ones are shortened, all to the same length.
  latest(newest, wanted, room) {
    let items = newest;
    const extra = (list) => list.reduce((sum, { role }) => sum + role.length + 3, -1);
    while (items.length > 1 && (room - extra(items)) / items.length < 40) items = items.slice(1);
    let left = room - extra(items), most = Infinity;
    const lengths = items.map(({ text }) => text.length).sort((a, b) => a - b);
    for (let i = 0; i < lengths.length; i++) {
      const even = Math.floor(left / (lengths.length - i));
      if (lengths[i] > even) { most = even; break; }
      left -= lengths[i];
    }
    return items.map((item) => item.role + ': ' + (most === Infinity ? item.text : excerpt(item, wanted, Math.max(0, most))));
  }

  // Condenses the next older stretch, after the caller has gone on. Nothing ever waits for it.
  condense() {
    if (typeof this.summarize !== 'function' || this.condensing || this.next < this.triedAt) return;
    const from = (this.summaries.at(-1)?.to ?? 0) + 1;
    const open = this.items.filter(({ id }) => id >= from).slice(0, -RECENT);
    // A stretch ends with an answer, so that no question is parted from it.
    let end = Math.min(open.length, STRETCH + 6);
    while (end >= STRETCH && open[end]?.role === 'model') end--;
    if (end < STRETCH) return;
    const stretch = open.slice(0, end), places = this.places;
    const text = stretch.map(({ role, text }) => role + ': ' + middle(text, 600)).join('\n');
    const failed = () => { this.triedAt = this.next + STRETCH; };
    const work = this.condensing = new Promise((resolve) => { setImmediate(resolve); }).then(() => this.summarize(text)).then((answer) => {
      // A cleared conversation has other places.
      if (this.places !== places) return;
      const short = typeof answer === 'string' ? oneLine(answer) : '';
      if (!short || SECRET.test(short)) return failed();
      this.summaries = [...this.summaries.slice(-19), { from: stretch[0].id, to: stretch.at(-1).id, text: atWord(short, SUMMARY) }];
    }).catch(() => { if (this.places === places) failed(); }).finally(() => { if (this.condensing === work) this.condensing = null; });
  }

  toJSON() {
    return { version: 1, items: this.items.map(({ id, role, text, at }) => ({ id, role, text, ...(at !== undefined && { at }) })), summaries: this.summaries.map((summary) => ({ ...summary })) };
  }

  // Takes what toJSON gave, as an object or as text. Whatever is not right in it is left out.
  static from(json, options) {
    const memory = new ChatMemory(options);
    let data = json;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch { return memory; } }
    if (data?.version !== 1 || !Array.isArray(data.items)) return memory;
    const whole = (id) => Number.isSafeInteger(id) && id > 0 && id < 2 ** 50;
    for (const item of data.items.slice(-MOST)) if (whole(item?.id) && item.id >= memory.next) memory.keep({ id: item.id, role: item.role, text: item.text, at: item.at });
    let last = 0;
    for (const { from, to, text } of (Array.isArray(data.summaries) ? data.summaries.slice(-20) : []).filter(Boolean)) {
      if (!whole(from) || !whole(to) || from <= last || to < from || to >= memory.next || typeof text !== 'string' || !text.trim() || SECRET.test(text)) continue;
      memory.summaries.push({ from, to, text: atWord(oneLine(text), SUMMARY) });
      last = to;
    }
    return memory;
  }
}

module.exports = { ChatMemory };
