// Words and numbers in the picture of a game: which words show that a round is over, and which number is the score.
// Nothing here knows any game or language. It is found in what was seen while the person played.
//
// A reading is { at, lines }: when it was seen, and { text, box, numbers: [{ value, box, unsure }] } for each line of text.
// at counts moments of a recording or ticks of a round. A box is { x, y, width, height } as shares of the window, 0 to 1.
const { setTimeout: delay } = require('node:timers/promises');
const { likeness } = require('./word-sense.cjs');
const { kindByWords, isStock } = require('./amount-words.cjs');

const RATE = 30, GAP = 45, PAUSE = 250, LARGE = 0.35;

const right = ({ x, width }) => x + width, bottom = ({ y, height }) => y + height;
const around = (boxes) => {
  const x = Math.min(...boxes.map((box) => box.x)), y = Math.min(...boxes.map((box) => box.y));
  return { x, y, width: Math.max(...boxes.map(right)) - x, height: Math.max(...boxes.map(bottom)) - y };
};
const wider = ({ x, y, width, height }, across, down) => {
  const left = Math.max(0, x - across), top = Math.max(0, y - down);
  return { x: left, y: top, width: Math.min(1, x + width + across) - left, height: Math.min(1, y + height + down) - top };
};
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;

// ---- Reading ----

// Letters that the reader takes digits for, and the other way round. A 0 with a line through it often becomes an e.
const DIGITS = { O: 0, o: 0, D: 0, Q: 0, e: 0, 'ø': 0, 'Ø': 0, l: 1, I: 1, '|': 1, i: 1, Z: 2, z: 2, A: 4, S: 5, s: 5, b: 6, G: 6, B: 8, g: 9, q: 9 }, LETTERS = { 0: 'o', 1: 'l', 5: 's', 8: 'b' };

// 1,240 and 12:34 (in seconds) and SCORE:0O7 are numbers, too. Null when there is none.
// guess: also takes a short word for a number if each letter could be a misread digit, such as "le" for 10.
function numberIn(text, guess = false) {
  let part = String(text).replace(/^[^:=]*\p{L}[^:=]*[:=](?=.)/u, '');
  const swapped = Array.from(part, (letter) => DIGITS[letter] ?? letter).join('');
  if (/^[\d.,:']+$/.test(swapped) && (guess ? part.length <= 4 : /\d/.test(part))) part = swapped;
  const [found] = /\d[\d.,:']*/.exec(part) ?? [];
  if (!found) return null;
  const clean = found.replace(/[.,:']+$/, '');
  if (/^\d{1,3}(?::\d\d){1,2}(?:\.\d+)?$/.test(clean)) return clean.split(':').reduce((sum, value) => sum * 60 + Number(value), 0);
  const digits = clean.replace(/[.,'](?=\d{3}(?!\d))/g, '').replace(',', '.');
  return /^\d{1,12}(?:\.\d{1,3})?$/.test(digits) ? Number(digits) : null;
}

// The answer of the helper as lines with their places in the window.
function linesOf({ inside, words } = {}) {
  if (!inside?.width || !inside.height || !Array.isArray(words)) return [];
  const share = (value) => Math.round(value * 10_000) / 10_000;
  const box = ({ x, y, width, height }) => ({ x: share((x - inside.x) / inside.width), y: share((y - inside.y) / inside.height), width: share(width / inside.width), height: share(height / inside.height) });
  return words.map((line) => {
    const parts = [];
    for (const word of line.words?.length ? line.words : [line]) {
      const before = parts.at(-1);
      // Some games write 1 240 with a gap.
      if (before && /^\d{1,3}(?:[ ]\d{3})*$/.test(before.text) && /^\d{3}$/.test(word.text) && word.x - before.x - before.width < word.height * 0.6) Object.assign(before, { text: before.text + ' ' + word.text, width: word.x + word.width - before.x });
      else parts.push({ ...word });
    }
    return { text: line.text, box: box(line), numbers: parts.map((part) => {
      const text = part.text.replace(/ /g, ''), value = numberIn(text);
      return value === null ? { value: numberIn(text, true), box: box(part), unsure: true } : { value, box: box(part) };
    }).filter(({ value }) => value !== null) };
  });
}

// ---- Words ----

// Only the letters, because spaces and signs are often misread. Numbers are left out: a final score is another one each time.
function lettersOf(text) {
  const list = String(text).normalize('NFKC').split(/\s+/), counts = list.some((word) => (word.match(/\d/g)?.length ?? 0) * 2 >= Math.max(1, word.length));
  return list.map((word) => {
    // Beside a number, "e" and "le" are most likely more of its digits.
    if (!/\p{L}/u.test(word) || (word.match(/\d/g)?.length ?? 0) * 2 >= word.length || counts && word.length <= 4 && Array.from(word).every((letter) => /\d/.test(letter) || letter in DIGITS)) return '';
    return word.toLowerCase().replace(/[0158]/g, (digit) => LETTERS[digit]);
  }).join('').replace(/[^\p{L}\p{M}]+/gu, '');
}

// How many letters differ from the place in the text that fits best.
function apartIn(text, wanted) {
  let row = new Array(text.length + 1).fill(0);
  for (let i = 1; i <= wanted.length; i++) {
    const next = [i];
    for (let j = 1; j <= text.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (wanted[i - 1] === text[j - 1] ? 0 : 1)));
    row = next;
  }
  return Math.min(...row);
}
const allowed = (wanted) => wanted.length < 5 ? 0 : Math.floor(wanted.length / 4);
const saysIt = (text, wanted) => text.includes(wanted) || allowed(wanted) > 0 && text.length >= wanted.length - allowed(wanted) && apartIn(text, wanted) <= allowed(wanted);
// Which letters a text has at all, as bits. Two texts that differ in many of these need no closer look.
const setOf = (text) => { let bits = 0; for (let i = 0; i < text.length; i++) bits |= 1 << text.charCodeAt(i) % 31; return bits; };
const differ = (a, b) => { let bits = a ^ b, count = 0; for (; bits; bits &= bits - 1) count++; return count; };
const same = (a, b) => a === b || allowed(a) > 0 && Math.abs(a.length - b.length) <= allowed(a) && apartIn(b, a) <= allowed(a) && apartIn(a, b) <= allowed(b);

// Which of the phrases is among these lines, or null.
function phraseIn(lines, phrases) {
  const texts = lines.map(({ text }) => lettersOf(text)).filter(Boolean);
  let best = null, least = Infinity;
  for (const phrase of phrases) for (const wanted of new Set([phrase.text, ...phrase.texts ?? []].map(lettersOf))) {
    for (const text of texts) if (wanted && saysIt(text, wanted)) { const far = apartIn(text, wanted) - wanted.length / 1000; if (far < least) { least = far; best = phrase; } }
  }
  return best;
}

const WON = ['you won', 'you win', 'victory', 'winner', 'level complete', 'mission accomplished', 'congratulations', 'success'], LOST = ['you lost', 'you lose', 'game over', 'defeat', 'you died', 'mission failed', 'you are dead', 'try again'];
// A first guess from what the words mean. The person can correct it. Most rounds of most games end with a loss.
function resultOf(text, sense) {
  const of = sense?.of(text), near = (list) => Math.max(...list.map((example) => likeness(of, sense.of(example))));
  return of && near(WON) >= 0.45 && near(WON) > near(LOST) + 0.1 ? 'won' : 'lost';
}

const apart = (a, b) => { let sum = 0; for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]); return sum / a.length; };
// The reader looks only now and then. The picture itself tells when exactly the end came: there it changed the most.
function turnBetween(from, to, gridAt) {
  let most = -1, place = to;
  for (let i = from + 1; i <= to; i++) { const change = apart(gridAt(i), gridAt(i - 1)); if (change > most) { most = change; place = i; } }
  return place;
}

// When the words were there: { from, to } in moments, to is the first one without them. Short gaps are misreadings.
// texts: the letters of each line of each reading.
function timesOf(readings, wanted, all, texts = readings.map(({ lines }) => lines.map(({ text }) => lettersOf(text)))) {
  const times = [], known = new Map();
  const says = (text) => { if (!known.has(text)) known.set(text, saysIt(text, wanted)); return known.get(text); };
  readings.forEach(({ at }, i) => {
    if (!texts[i].some(says)) return;
    const last = times.at(-1), before = readings[i - 1]?.at ?? -1;
    let broken = !last || at - last.last > GAP;
    for (let k = (last?.last ?? 0) + 1; !broken && k <= at; k++) broken = !!all[k]?.start;
    if (broken) times.push({ before, first: at, last: at, seen: 1, after: readings[i + 1]?.at ?? all.length });
    else Object.assign(last, { last: at, seen: last.seen + 1, after: readings[i + 1]?.at ?? all.length });
  });
  const gridAt = (i) => all[i].grid;
  return times.map(({ before, first, last, seen, after }) => {
    // Another stretch of the recording is another time, so its picture says nothing.
    let from = Math.max(0, before), to = Math.min(after, all.length - 1);
    for (let i = first; i > from; i--) if (all[i].start) from = i;
    for (let i = last + 1; i <= to; i++) if (all[i].start) to = i;
    return { from: from < first && !all[from].start ? turnBetween(from, first, gridAt) : from, to: after >= all.length ? all.length : to > last ? turnBetween(last, to, gridAt) : last + 1, seen };
  });
}

// Words that show only when a round is over. What speaks for it: the picture changes at once, the keys of the game rest,
// a number that grew starts again, and a key that is rarely used in play goes on. sure: enough to begin without asking.
function phrasesFrom(readings, all, { numbers = [], sense } = {}) {
  if (readings.length < 6) return [];
  const kinds = [], known = new Map(), spelled = readings.map(({ lines }) => lines.map(({ text }) => lettersOf(text)));
  readings.forEach(({ lines }, i) => lines.forEach(({ text, box }, k) => {
    const letters = spelled[i][k];
    if (letters.length < 2 || letters.length > 40) return;
    let kind = known.get(letters);
    if (!kind) {
      const set = setOf(letters);
      kind = kinds.find((entry) => differ(entry.set, set) <= 2 * allowed(letters) && same(entry.letters, letters));
      if (!kind) { if (kinds.length === 3000) return; kinds.push(kind = { letters, set, texts: new Map(), boxes: [] }); }
      known.set(letters, kind);
    }
    kind.boxes.push(box);
    kind.texts.set(text, (kind.texts.get(text) ?? 0) + 1);
  }));
  const tall = Math.max(...kinds.map(({ boxes }) => middle(boxes.map(({ height }) => height))), 0.001);
  const used = new Map();
  for (const { mask } of all) for (let bits = mask, key = 0; bits; bits >>>= 1, key++) if (bits & 1) used.set(key, (used.get(key) ?? 0) + 1);
  const rare = (mask) => { for (let bits = mask, key = 0; bits; bits >>>= 1, key++) if (bits & 1 && used.get(key) < all.length * 0.03) return true; return false; };
  const busy = (from, to) => { let count = 0; for (let i = Math.max(0, from); i < to; i++) if (all[i].mask) count++; return count / Math.max(1, to - Math.max(0, from)); };
  const changes = [];
  for (let i = 1, step = Math.ceil(all.length / 2000); i < all.length; i += step) changes.push(apart(all[i].grid, all[i - 1].grid));
  const usual = middle(changes), often = kinds.filter(({ boxes }) => boxes.length > 1).sort((a, b) => b.boxes.length - a.boxes.length).slice(0, 400);
  const found = [];
  for (const { letters, texts, boxes } of often) {
    const times = timesOf(readings, letters, all, spelled), length = times.reduce((sum, { from, to }) => sum + to - from, 0);
    // What was there from the beginning, such as a menu, did not end anything.
    const ends = times.filter(({ from, seen }) => from > RATE && !all[from].start && seen > 1);
    if (!ends.length || length > all.length / 2 || ends.length * 2 < times.length) continue;
    const signs = ends.map(({ from, to }) => {
      let count = apart(all[from].grid, all[from - 1].grid) > Math.max(2, usual * 3) ? 1 : 0;
      if (busy(from + 15, to) < busy(from - 60, from) * 0.5) count++;
      if (numbers.some(({ falls }) => falls?.some((at) => at >= from - 15 && at <= to + 75))) count++;
      for (let i = from + 1; i < Math.min(to + 2, all.length); i++) if (rare(all[i].mask & ~all[i - 1].mask) || all[i].click && !all[i - 1].click) { count++; break; }
      return count;
    });
    const sign = signs.reduce((sum, count) => sum + count, 0) / signs.length;
    if (sign < 1) continue;
    // One end is read in several ways. What consists of real words is probably right.
    const real = (text) => { const list = text.toLowerCase().match(/\p{L}+/gu) ?? []; return list.filter((word) => word.length > 1 && sense?.names.has(word)).length / (list.length || 1); };
    const ways = [...texts].sort((a, b) => b[1] * (0.2 + real(b[0])) - a[1] * (0.2 + real(a[0]))).map(([text]) => text.slice(0, 60));
    found.push({ text: ways[0], texts: ways.slice(1, 6), real: real(ways[0]), usual: { x: middle(boxes.map(({ x, width }) => x + width / 2)), y: middle(boxes.map(({ y, height }) => y + height / 2)), height: middle(boxes.map(({ height }) => height)) }, times: ends.length, box: around(boxes), at: ends.map(({ from, to }) => ({ from, to })), sure: sign >= 2.5 && ends.length > 1, rank: sign + Math.min(4, ends.length) / 4 + 1.5 * middle(boxes.map(({ height }) => height)) / tall });
  }
  // One end says several things. The largest words stand for it.
  const chosen = [];
  for (const entry of found.sort((a, b) => b.rank - a.rank)) {
    const covered = entry.at.filter(({ from, to }) => chosen.some(({ at }) => at.some((other) => Math.min(to, other.to) - Math.max(from, other.from) + RATE > Math.min(to - from, other.to - other.from) / 2))).length;
    if (covered < entry.at.length * 0.8) { if (chosen.length < 5) chosen.push(entry); continue; }
    // The same title, read in a way that is too different to be recognized as the same.
    const twin = covered === entry.at.length && chosen.find(({ usual }) => entry.usual.height > usual.height * 0.5 && Math.abs(entry.usual.x - usual.x) < 0.1 && Math.abs(entry.usual.y - usual.y) < 0.1);
    if (!twin) continue;
    if (entry.real > twin.real) [twin.text, entry.text, twin.real] = [entry.text, twin.text, entry.real];
    twin.box = around([twin.box, entry.box]);
    twin.texts = [...new Set([...twin.texts, entry.text, ...entry.texts])].slice(0, 12);
  }
  return chosen.map(({ rank, real, usual, ...entry }) => ({ ...entry, result: resultOf(entry.text, sense) }));
}

// When rounds ended in a recording, by the words that the person chose: { from, to, result } in moments.
function endsFrom(readings, all, phrases) {
  const ends = [];
  for (const { text, texts = [], result } of phrases) for (const wanted of new Set([text, ...texts].map(lettersOf))) {
    if (!wanted) continue;
    for (const { from, to } of timesOf(readings, wanted, all)) {
      if (from <= RATE || all[from].start) continue;
      const known = ends.find((other) => from <= other.to + RATE && to >= other.from - RATE);
      if (known) Object.assign(known, { from: Math.min(from, known.from), to: Math.max(to, known.to) });
      else ends.push({ from, to, result });
    }
  }
  return ends.sort((a, b) => a.from - b.from);
}

// ---- Numbers ----

// The readings that fit together. A misread number does not fit to those before and after it, so the longest row without
// it wins. A real fall, such as a new round, stays for several readings and is worth its price.
// readings: [{ at, values }]. most: the largest step that is likely in one reading.
function rowOf(readings, way, most = Infinity) {
  const nodes = [];
  readings.forEach(({ at, values }, turn) => { for (const value of new Set(values)) nodes.push({ at, value, turn }); });
  let best = null;
  nodes.forEach((node, i) => {
    Object.assign(node, { worth: 1, before: null });
    for (let k = i - 1; k >= 0 && node.turn - nodes[k].turn < 40; k--) {
      const old = nodes[k];
      if (old.turn === node.turn) continue;
      const step = (node.value - old.value) * way, worth = old.worth + 1 - (step < 0 ? 2.5 : 0) - (Math.abs(step) > most * (node.turn - old.turn) ? 2.5 : 0);
      if (worth > node.worth) Object.assign(node, { worth, before: old });
    }
    if (!best || node.worth >= best.worth) best = node;
  });
  const row = [];
  for (let node = best; node; node = node.before) row.push({ at: node.at, value: node.value });
  return { row: row.reverse(), worth: best?.worth ?? 0 };
}

// A number that begins again is a new round and not a loss of points.
const beginsAgain = (before, now, { way, start }) => (before - now) * way > 0 && (now - start) * way <= Math.max(0, (before - start) * way * 0.1);

// A stock begins again only where it began. Anywhere else something was paid, also with less than there was at first.
const backAt = (before, now, first) => before > first && Math.abs(now - first) <= (before - first) * 0.1;

// Numbers that stay in one place and grow, or only go down, while the person plays. Best first.
function numbersFrom(readings, count) {
  const tracks = [];
  for (const { at, lines } of readings) for (const line of lines) for (const { value, box, unsure } of line.numbers) {
    const known = tracks.find(({ box: whole }) => box.y + box.height * 0.7 > whole.y && box.y + box.height * 0.3 < bottom(whole) && box.x < right(whole) + box.height * 0.3 && right(box) > whole.x - box.height * 0.3);
    if (!known && unsure) continue;
    const track = known ?? tracks[tracks.push({ box, readings: [], labels: new Map() }) - 1];
    Object.assign(track, { box: track.readings.length ? around([track.box, box]) : box });
    if (track.readings.at(-1)?.at === at) track.readings.at(-1).values.push(value);
    else track.readings.push({ at, values: [value] });
    // What stands before it on the same line, or right above it.
    const above = lines.filter((other) => other !== line && !other.numbers.length && bottom(other.box) <= box.y + box.height * 0.3 && box.y - bottom(other.box) < box.height * 1.5 && other.box.x < right(box) && right(other.box) > box.x)[0];
    const label = (/^[^\d]*\p{L}[^\d]*/u.exec(line.text)?.[0] ?? above?.text ?? '').replace(/[\s:=.x-]+$/, '').trim().slice(0, 30);
    if (label) track.labels.set(label, (track.labels.get(label) ?? 0) + 1);
  }
  const found = [];
  for (const { box, readings: seen, labels } of tracks) {
    if (seen.length < 6) continue;
    const up = rowOf(seen, 1), down = rowOf(seen, -1), way = up.worth >= down.worth ? 1 : -1, first = (way > 0 ? up : down).row;
    // Once more, now that it is known how large the steps usually are. A misread digit in front makes a huge one.
    const sizes = first.slice(1).map(({ value }, i) => (value - first[i].value) * way).filter((step) => step > 0).sort((a, b) => a - b), { row } = rowOf(seen, way, (sizes[Math.floor(sizes.length * 0.8)] ?? Infinity) * 6);
    // A place where most readings make no sense is not a number that somebody can follow.
    if (row.length < 6 || row.length < seen.length * 0.5) continue;
    const [label = ''] = [...labels].sort((a, b) => b[1] - a[1])[0] ?? [], stock = isStock({ label });
    const steps = [], falls = [], begins = [row[0].value], paces = [];
    let gained = 0, time = 0;
    for (let i = 1; i < row.length; i++) {
      const step = (row[i].value - row[i - 1].value) * way, gap = row[i].at - row[i - 1].at;
      if (step > 0) steps.push(step);
      if (step < 0) { if (!stock || backAt(row[i - 1].value, row[i].value, row[0].value)) { falls.push(row[i].at); begins.push(row[i].value); } }
      else if (gap < GAP * 4) { gained += step; time += gap; }
      const later = row[i + 6];
      if (later && !row.slice(i + 1, i + 7).some(({ value }, k) => (value - row[i + k].value) * way < 0)) paces.push((later.value - row[i].value) * way / (later.at - row[i].at));
    }
    if (steps.length < 3 || falls.length > steps.length / 2) continue;
    const total = steps.reduce((sum, step) => sum + step, 0), pace = gained / Math.max(1, time / RATE), even = middle(paces);
    // A clock runs at the same pace whatever the person does.
    const steady = paces.length > 5 && paces.filter((one) => Math.abs(one - even) <= even * 0.25).length > paces.length * 0.7;
    // A usual gain is one that points mostly come from, or what one second brings where the number runs all the time.
    const usual = Math.max(steps.reduce((sum, step) => sum + step * step, 0) / total, pace);
    found.push({
      label, way, start: middle(begins), usual, most: Math.max(...steps) * 4, box, steady, falls,
      values: row.filter(({ value }, i) => !i || value !== row[i - 1].value).slice(0, 6).map(({ value }) => value), worth: Math.min(40, steps.length) + (way > 0 ? 40 : 0),
    });
  }
  const worth = ({ steady, worth }) => worth - (steady ? 60 : 0);
  // One place that jumps around a little can be there twice.
  const over = (a, b) => a.x < right(b) && right(a) > b.x && a.y < bottom(b) && bottom(a) > b.y;
  return found.sort((a, b) => worth(b) - worth(a)).filter((entry, i, list) => !list.slice(0, i).some(({ box }) => over(box, entry.box))).slice(0, 5).map(({ worth: _, ...number }) => number);
}

// These say how well it goes in many games and are no points in all of them.
const COUNTED = ['total', 'distance', 'apples'];

// A number without a name has to rise in several steps. A digit that is read wrong now and then looks like points too.
const clearNumber = ({ label, values }) => !!label || (values?.length ?? 6) >= 6;

// Which of the numbers on the screen are the points. A clock, a best score of before, and what goes down are not.
function pointsAmong(numbers) {
  const likely = (label) => {
    if (!label) return 0.5;
    const { kind, watch } = kindByWords(label) ?? {};
    // Coins are collected like points. Ammunition is not.
    return kind === 'points' || COUNTED.includes(label.toLowerCase()) ? 3 : kind === 'stock' && !watch ? 2 : 0;
  };
  const rising = numbers.filter((one) => one.way > 0 && !one.steady && clearNumber(one)).map((number) => ({ number, sure: likely(number.label) })).filter(({ sure }) => sure > 0).sort((a, b) => b.sure - a.sure);
  // Without a name in front of it, it has to be the only one.
  return rising.length && (rising[0].sure > 0.5 || rising.length === 1) ? rising[0].number : null;
}

// What the readings of a round brought. points: a reward for each move, scaled so that a usual gain is one and nothing
// is more. total: what was gained, as the game counts it. The gain belongs to all moves since the reading before. spends: what goes down was only spent.
function gainsOf(readings, moves, number) {
  const { way, most, usual, better = 'more', spends = isStock(number) } = number, sign = better === 'less' ? -1 : 1, points = new Float32Array(moves);
  const { row } = rowOf(readings, way, most);
  let total = 0;
  for (let i = 1; i < row.length; i++) {
    const from = Math.max(0, row[i - 1].at), to = Math.min(moves, row[i].at), change = row[i].value - row[i - 1].value;
    if (!change || to <= from || beginsAgain(row[i - 1].value, row[i].value, number) || spends && sign > 0 && change < 0) continue;
    total += change * sign;
    const each = Math.max(-1, Math.min(1, change * sign / usual)) / (to - from);
    for (let k = from; k < to; k++) points[k] += each;
  }
  return { points, total, read: row.length };
}

// The numbers that stand where the chosen one was.
const valuesAt = (lines, { box }) => lines.flatMap(({ numbers }) => numbers).filter((entry) => Math.abs(entry.box.y + entry.box.height / 2 - box.y - box.height / 2) < box.height * 0.8 && entry.box.x < right(box) + box.height && right(entry.box) > box.x - box.height).map(({ value }) => value);

// ---- While the person plays ----

// Reads the whole window now and then, beside the recording. at(): the moment of the recording, or null while the game is
// not in front. rests(): whether the hands rest. Then a round may be over, and titles need the thorough way of reading.
async function readAlong(native, window, { at, rests, done }) {
  const readings = [];
  for (let thorough = 0; !done();) {
    const began = performance.now(), now = at(), all = now !== null && rests() && began - thorough > 1000;
    if (all) thorough = began;
    if (now !== null) try {
      readings.push({ at: now, lines: linesOf(await native.request('view', { window, read: all ? 'all' : 'some', keep: null, send: null, places: true })) });
    } catch { /* One failed look is only a gap. */ }
    // At least half of the time belongs to the game.
    await delay(Math.max(100, performance.now() - began, 350 - (performance.now() - began)));
  }
  return readings;
}

// ---- While WormDive plays ----

// Reads only the small places that matter, a few times a second and beside the play, which never waits for it.
class GameReader {
  // ends: [{ text, result, box }], number: one of numbersFrom() with better: 'more' or 'less'.
  constructor(native, { ends = [], number = null, pause = PAUSE }) {
    Object.assign(this, { native, ends, number, pause });
    if (ends.length) { const box = around(ends.map(({ box }) => box)); this.endArea = wider(box, 0.05, 0.05); }
    // Room for more digits on both sides.
    if (number) this.numberArea = wider(number.box, number.box.height * 1.5, number.box.height * 0.4);
  }

  // Every way of reading is only quick for a small place.
  async lines(window, area, quick = area.width * area.height > LARGE) {
    const seen = await this.native.request('view', { window, read: quick ? 'some' : 'all', keep: null, send: null, area, places: true });
    return linesOf(seen);
  }

  // The words of the end that show right now, or null.
  async ended(window) { return this.ends.length ? phraseIn(await this.lines(window, this.endArea, false), this.ends) : null; }

  // Follows one round until done() says that it is over, and ends it when the words of an end show up.
  async follow(window, done) {
    const readings = [];
    let end = null, clean = 0, again = null, high = 0;
    while (!done()) {
      const began = performance.now();
      try {
        const { playing, tick } = await this.native.request('playNow', {});
        if (playing) {
          if (this.number) {
            const values = valuesAt(await this.lines(window, this.numberArea), this.number);
            if (values.length) {
              // The number began again, so the round ended unseen. Twice, because once may be a misreading.
              const { way, start, usual } = this.number, stock = isStock(this.number), back = way > 0 && values.every((value) => stock ? Math.abs(value - start) <= usual * 0.1 : value <= start) && high >= 3;
              if (back && again !== null) { end = { from: readings.at(-2).at, to: again, result: 'lost' }; readings.pop(); }
              else readings.push({ at: tick, values });
              again = back ? tick : null;
              if (values.every((value) => value > start + usual)) high++;
            }
          }
          if (!end && this.ends.length) {
            const { tick: now } = this.number ? await this.native.request('playNow', {}) : { tick }, phrase = phraseIn(await this.lines(window, this.endArea), this.ends);
            if (phrase) end = { from: clean, to: now, result: phrase.result };
            else clean = now;
          }
          if (end) { await this.native.request('playNow', { end: true }); break; }
        }
      } catch { /* One failed look is only a gap. The round itself reports what is wrong. */ }
      await delay(done() ? 0 : Math.max(this.pause / 2, this.pause - (performance.now() - began)));
    }
    return { readings, end };
  }

  // Cuts the round where it was over and adds what it brought. played: { grids, moves, over, dropped }, cells: of one grid.
  finish({ grids, moves, over, dropped = 0 }, { readings, end }, cells, late = null) {
    let result = over ? late?.result ?? 'lost' : null;
    const shift = readings.map(({ at, values }) => ({ at: at - dropped, values })).filter(({ at }) => at >= 0);
    if (end && !over && moves.length) {
      const last = Math.max(1, Math.min(moves.length, end.to - dropped)), first = Math.max(0, Math.min(last - 1, end.from - dropped));
      const at = turnBetween(first, last, (i) => grids.subarray(i * cells, (i + 1) * cells));
      moves = moves.subarray(0, at);
      grids = grids.subarray(0, (at + 1) * cells);
      result = end.result;
    }
    const played = { grids, moves, over: result !== null, won: result === 'won' };
    if (!this.number) return played;
    // What was read right after the end still belongs to the round.
    const { points, total, read } = gainsOf(shift.map(({ at, values }) => ({ at: Math.min(at, moves.length), values })), moves.length, this.number);
    return { ...played, points, score: total, read };
  }
}

module.exports = { GameReader, pointsAmong, clearNumber, isStock, readAlong, endsFrom, linesOf, numberIn, numbersFrom, phrasesFrom, gainsOf, rowOf, valuesAt, resultOf };
