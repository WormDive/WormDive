// Looks over many things in a list or grid with one decision of the AI: what each of them is, its numbers, and its marks, as one table.
// What stands there already is read first, without the mouse. Only where that says too little does the mouse rest on each thing, and what
// comes up then is read. Nothing is ever clicked, and what was not read clearly is marked instead of guessed.
//
// Nothing here knows an app or a game, and nothing here touches the PC itself. world is everything from outside, in pixels of the screen:
//   state()     { foreground, bounds }                 the window in front and the display that the places of the AI belong to
//   controls()  { controls, rest, text }               what the app says about itself, like "controls" of the helper with text
//   words()     { words, inside } or null              what is read in the picture of the window, like "view" with places. Null: nothing can be read
//   tip()       text or null                           the tip near the pointer that is a window of its own
//   move(point), scroll(point)                         the mouse. scroll goes down by less than a page. Both throw when the user has the PC
//   still({ limit, quiet, change }) { calm, changed }  like "calm" of the helper. Always with change, or what comes while the words are read is missed
//   idle()      milliseconds since the last input of the user
//   paused()    whether the user said to hold on (optional)
//   home()      puts the mouse back where it was (optional)
//   things(area) places without words, such as icons (optional)
//   pictures(boxes) small pieces of the picture of the window, like "icons" of the helper with boxes: [{ x, y, width, height, data }] (optional)
const { listed, together, plain } = require('./picture-words.cjs');
const { distance, compact } = require('./match.cjs');

const USUAL = 20, MOST = 40;
// How long details may take to come, a second panel after the first, and the old ones to go. In milliseconds.
const LATE = 1200, ANSWERS = 350, SECOND = 220, LEAVES = 700, LONGEST = 90_000;
// So many things in a row without any details, and the rest is not tried. The AI can still ask for it.
const IN_VAIN = 5;

const right = ({ x, width }) => x + width, bottom = ({ y, height }) => y + height;
const middle = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });
const inside = ({ x, y }, area) => x >= area.x && x < right(area) && y >= area.y && y < bottom(area);
const around = (parts) => {
  const x = Math.min(...parts.map((part) => part.x)), y = Math.min(...parts.map((part) => part.y));
  return { x, y, width: Math.max(...parts.map(right)) - x, height: Math.max(...parts.map(bottom)) - y };
};
// How far a point is from an area. Zero inside of it.
const far = ({ x, y }, area) => Math.hypot(Math.max(area.x - x, 0, x - right(area)), Math.max(area.y - y, 0, y - bottom(area)));
const sameLine = (a, b) => Math.abs(middle(a).y - middle(b).y) < Math.max(a.height, b.height) * 0.6;
const byPlace = (a, b) => sameLine(a, b) ? a.x - b.x : a.y - b.y;
const letters = (text) => (text.match(/\p{L}/gu) ?? []).length;
const digits = (text) => text.match(/\p{N}+/gu) ?? [];
const fewer = (text, most) => text.length > most ? text.slice(0, most - 1).trimEnd() + '…' : text;

// ---- Words in the picture ----

// A letter where only a digit makes sense
const MIXED = /(?<=\d)[OoIlSsBZz|](?=\d)|(?<![\p{L}\p{N}])[OoIl|](?=\d)/u;
// Letters and digits that are often taken for each other become the same.
const fold = (text) => plain(text).replace(/0/g, 'o').replace(/[1|!i]/g, 'l').replace(/5/g, 's').replace(/8/g, 'b').replace(/2/g, 'z').replace(/[^\p{L}\p{N}]+/gu, '');
const holds = (many, few) => few.every((one) => many.includes(one));

// The words with their places. unsure: the ways of reading do not agree on a number, or a number has a letter in it.
// exact: lines that the app or page itself gives. They settle what the picture leaves open.
function phrasesOf(words, exact = []) {
  const ways = words.flatMap((line) => listed([line]).map((phrase) => ({ ...phrase, times: line.times ?? 1 })));
  return listed(words).map((phrase) => {
    if (!digits(phrase.name).length && !MIXED.test(phrase.name)) return phrase;
    const own = Math.max(1, ...ways.filter(({ name }) => name === phrase.name).map(({ times }) => times));
    const other = ways.some((way) => {
      if (way.name === phrase.name || way.times * 2 < own || !together(way, phrase)) return false;
      const [small, large] = way.width < phrase.width ? [way, phrase] : [phrase, way];
      // One way can have read only a part of it.
      return small.width > large.width * 0.8 ? digits(small.name).join() !== digits(large.name).join() : !holds(digits(large.name), digits(small.name));
    });
    const said = [...new Set(exact.filter((line) => fold(line) === fold(phrase.name)))];
    if (said.length === 1) return { ...phrase, name: said[0] };
    return other || MIXED.test(phrase.name) ? { ...phrase, unsure: true } : phrase;
  });
}

// Whether it is the same text at nearly the same place. A letter can be read in another way each time, and a thing under the mouse can grow a little.
function same(a, b) {
  const near = Math.max(a.height, b.height) * 1.2, one = middle(a), two = middle(b);
  if (Math.abs(one.y - two.y) > near || Math.abs(one.x - two.x) > near || digits(a.name).join() !== digits(b.name).join()) return false;
  const [x, y] = [compact(a.name), compact(b.name)];
  return x === y || Math.min(x.length, y.length) > 3 && distance(x, y) <= Math.max(x.length, y.length) / 4;
}
// A clock or a counter goes on by itself.
const ticks = (phrase, base) => base.some((old) => together(old, phrase) && old.name.replace(/\p{N}+/gu, '#') === phrase.name.replace(/\p{N}+/gu, '#'));

// What belongs together: lines right below each other. A column beside them belongs to them when it holds their values.
function blocks(phrases) {
  let groups = [];
  for (const phrase of phrases) {
    const joined = groups.filter((group) => group.some((other) => phrase.x < right(other) && other.x < right(phrase) &&
      Math.max(phrase.y, other.y) - Math.min(bottom(phrase), bottom(other)) < Math.max(phrase.height, other.height) * 1.7));
    groups = [...groups.filter((group) => !joined.includes(group)), [phrase, ...joined.flat()]];
  }
  const values = (group) => group.every(({ name }) => digits(name).length && letters(name) < 4);
  const taken = new Set();
  for (const numbers of [true, false]) for (const group of groups.toSorted((a, b) => around(a).x - around(b).x)) {
    if (!groups.includes(group) || values(group) !== numbers || !numbers && taken.has(group)) continue;
    const place = around(group), tall = group[0].height, beside = groups.filter((other) => {
      const area = around(other);
      return other !== group && !(numbers && values(other)) && right(area) <= place.x + tall / 2 && place.x - right(area) < tall * 14 && group.every((phrase) => other.some((line) => sameLine(line, phrase))) &&
        // A second panel has a title of its own beside the first one. A column of values begins below the title.
        (numbers || area.y < place.y - tall * 0.6);
    }).sort((a, b) => right(around(b)) - right(around(a)))[0];
    if (!beside) continue;
    beside.push(...group);
    taken.add(beside);
    groups = groups.filter((other) => other !== group);
  }
  return groups;
}

// Its lines from top to bottom: { text, unsure, parts }
function rowsOf(phrases) {
  const rows = [];
  for (const phrase of phrases.toSorted((a, b) => middle(a).y - middle(b).y)) {
    const row = rows.at(-1);
    if (row && sameLine(row[0], phrase)) row.push(phrase); else rows.push([phrase]);
  }
  return rows.map((row) => row.sort((a, b) => a.x - b.x)).map((parts) => ({ parts, text: parts.map(({ name }) => name).join(' '), unsure: parts.some(({ unsure }) => unsure) }));
}

// ---- What the words say ----

const VALUE = String.raw`(?:[+\-−–±~<>≤≥]\s?)?(?:\p{Sc}\s?)?\d(?:[\d.,:'’]*\d)?(?:[  ]\d{3}(?!\d))*(?:\s?[-–/]\s?\d(?:[\d.,:]*\d)?)?(?:\s?[%‰\p{Sc}°])?`;
const UNIT = String.raw`(?:\s?\p{L}{1,4}(?![\p{L}\p{N}]))?`;
const LABEL = String.raw`\p{L}[^\d+;|]*?`;
const PAIRS = new RegExp(`^(?:${LABEL}[\\s:=.…]*${VALUE}${UNIT}(?:[\\s,;|]+|$))+$`, 'u'), PAIR = new RegExp(`(${LABEL})[\\s:=.…]*(${VALUE}${UNIT})(?:[\\s,;|]+|$)`, 'gu');
const TURNED = new RegExp(`^(${VALUE})\\s*(\\p{L}[^\\d]*)$`, 'u'), ALONE = new RegExp(`^${VALUE}${UNIT}$`, 'u');

// The numbers of a line with their labels, or null when the line says more than that. Then it is told as it stands.
function numbersIn(text) {
  const line = text.trim();
  if (line.length > 120) return null;
  if (PAIRS.test(line)) {
    const found = [...line.matchAll(PAIR)];
    if (found.map(([whole]) => whole).join('') === line) return found.map(([, label, value]) => ({ label: label.replace(/[\s:=.…\-–]+$/, ''), value: value.trim() }));
  }
  const [, value, label] = TURNED.exec(line) ?? [];
  // “12 kg” is a number with its unit, and “+15 Str” is not.
  return label && label.trim().split(/\s+/).length <= 5 && (letters(label) > 4 || /^[+\-−–]/.test(value)) ? [{ label: label.trim(), value: value.trim() }] : null;
}

// Short words that say how it stands with a thing, in the languages that are common. Whatever is not among them stays in the table as it was read.
const MARKS = Object.entries({
  worn: 'equipped|worn|wearing|in use|ausgerüstet|angelegt|getragen|equipado|en uso|équipé|porté|equipaggiato|em uso',
  locked: 'locked|gesperrt|verschlossen|bloqueado|verrouillé|bloccato|trancado',
  'sold out': 'sold out|out of stock|unavailable|not available|currently unavailable|ausverkauft|nicht verfügbar|agotado|no disponible|épuisé|indisponible|esaurito|non disponibile|esgotado|indisponível',
  selected: 'selected|chosen|ausgewählt|seleccionado|sélectionné|selezionato|selecionado',
  new: 'new|neu|nuevo|nouveau|nuovo|novo',
}).map(([mark, words]) => [mark, new RegExp('^(?:currently |already |derzeit |aktuell )?(?:' + words + ')(?: item)?$', 'iu')]);
const markOf = (text) => { const bare = text.replace(/^[\s()[\]!*•.-]+|[\s()[\]!*•.-]+$/g, ''); return MARKS.find(([, words]) => words.test(bare))?.[0] ?? null; };

// The lines of one thing as { name, numbers, lines, marks }. known: its name, when something else than these lines says it.
function parsed(rows, known = '') {
  const found = { name: known, numbers: [], lines: [], marks: new Set() };
  let label = '';
  for (let { text, unsure } of rows) {
    const [, rest, tag] = /^(.*\S)\s*[([]([^()[\]]+)[)\]]$/u.exec(text) ?? [], mark = markOf(text) ?? (tag && markOf(tag));
    if (mark) { found.marks.add(mark); if (!markOf(text)) text = rest; else continue; }
    if (!found.name && letters(text) > 1) { found.name = text; found.unsure = unsure; continue; }
    if (known && plain(text) === plain(known)) continue;
    const numbers = label && ALONE.test(text) ? [{ label, value: text }] : numbersIn(text);
    if (label && !(ALONE.test(text))) found.lines.push({ text: label + ':' });
    // A number below a line is only its value when that line says so. Everything else would be a guess.
    label = !numbers && /\p{L}\s*:$/u.test(text) && !digits(text).length ? text.replace(/\s*:$/, '') : '';
    if (numbers) found.numbers.push(...numbers.map((number) => ({ ...number, unsure })));
    else if (!label) found.lines.push({ text, unsure });
  }
  if (label) found.lines.push({ text: label + ':' });
  return found;
}

// ---- The places ----

// The parts of an area in a list or grid, row by row
function cells({ x, y, width, height }, columns, rows) {
  return Array.from({ length: columns * rows }, (_, i) => ({ x: x + width * (i % columns) / columns, y: y + height * Math.floor(i / columns) / rows, width: width / columns, height: height / rows }));
}

// An area for each point, as large as the way to the next one allows
function boxed(points, controls) {
  return points.map((point) => {
    const others = points.filter((other) => other !== point), gap = (side, across) => Math.min(...others.filter((other) => Math.abs(other[across] - point[across]) < 12).map((other) => Math.abs(other[side] - point[side])).filter((way) => way > 4));
    const wide = gap('x', 'y'), high = gap('y', 'x'), one = Math.min(wide, high), size = Number.isFinite(one) ? one : 60;
    const width = Number.isFinite(wide) ? wide : size, height = Number.isFinite(high) ? high : size, area = { x: point.x - width / 2, y: point.y - height / 2, width, height };
    const own = controls.filter((control) => inside(point, control) && points.filter((other) => inside(other, control)).length === 1 && control.kind !== 'document').sort((a, b) => b.width * b.height - a.width * a.height)[0];
    return { ...(own ? { x: own.x, y: own.y, width: own.width, height: own.height } : area), point };
  });
}

// The things in an area: what the app calls its items, or else what stands together there
function findIn(area, controls, phrases, drawn) {
  const here = controls.filter((control) => inside(middle(control), area) && control.width < area.width * 1.02 && control.height < area.height * 0.9 && control.kind !== 'document');
  const outer = (list) => list.filter((one) => !list.some((other) => other !== one && inside(middle(one), other) && other.width * other.height > one.width * one.height));
  for (const kinds of [['item', 'option', 'menu item'], ['button', 'link', 'checkbox', 'image']]) {
    const list = outer(here.filter(({ kind }) => kinds.includes(kind)));
    // A few buttons beside a lot of other text are not what the list consists of.
    if (list.length > 1 && (kinds[0] === 'item' || phrases.filter((phrase) => list.some((one) => inside(middle(phrase), one))).length >= phrases.length * 0.7)) return list.sort(byPlace).map(({ x, y, width, height }) => ({ x, y, width, height }));
  }
  if (phrases.length < 2) return outer(drawn.filter((one) => inside(middle(one), area))).sort(byPlace);
  const rows = rowsOf(phrases).map(({ parts }) => around(parts)), gaps = rows.slice(1).map((row, i) => Math.max(1, row.y - bottom(rows[i])));
  // Lines at even distances are a list. Uneven ones have things of several lines between them.
  if (!gaps.length || Math.max(...gaps) < Math.min(...gaps) * 1.6 + 2) return rows.map((row) => ({ x: area.x, y: row.y - 1, width: area.width, height: row.height + 2 }));
  return blocks(phrases).map(around).sort(byPlace);
}

// ---- What the picture itself shows ----

// The helper gives pieces up to this size, and so many at once.
const PIECE = 128, PIECES = 280;
const median = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
const apart = (a, b) => Math.max(...a.map((part, i) => Math.abs(part - b[i])));
const colorAt = ({ width, data }, x, y) => { const at = (y * width + x) * 3; return [data[at], data[at + 1], data[at + 2]]; };
const typical = (colors) => [0, 1, 2].map((i) => median(colors.map((color) => color[i])));

// How far the picture of a list went up between two looks: in points, 0 when it stands still, and null when nobody can tell,
// as when its rows all look alike or it went further than what was in view. least: how much of both has to be the same.
function movedUp(before, after, least) {
  if (!before || !after || before.width !== after.width || before.height !== after.height) return null;
  const bins = 24, { width, height } = before, lines = ({ data }) => Array.from({ length: height }, (_, y) => {
    const sums = new Array(bins).fill(0), counts = new Array(bins).fill(0);
    for (let x = 0; x < width; x++) { const bin = Math.floor(x * bins / width), at = (y * width + x) * 3; sums[bin] += data[at] + data[at + 1] + data[at + 2]; counts[bin] += 3; }
    return sums.map((sum, i) => sum / Math.max(1, counts[i]));
  });
  const old = lines(before), now = lines(after), errors = [];
  for (let by = 0; by <= height - least; by++) {
    let sum = 0;
    for (let y = by; y < height; y++) for (let bin = 0; bin < bins; bin++) sum += Math.abs(old[y][bin] - now[y - by][bin]);
    errors.push(sum / (height - by) / bins);
  }
  if (errors[0] < 1) return 0;
  const best = errors.indexOf(Math.min(...errors)), rival = Math.min(...errors.filter((_, by) => Math.abs(by - best) > 4));
  return errors[best] < 10 && rival > errors[best] * 1.6 + 1 ? best : null;
}

function colorName([red, green, blue]) {
  const most = Math.max(red, green, blue), least = Math.min(red, green, blue), wide = most - least;
  if (wide < 32 || wide < most * 0.18) return most > 200 ? 'white' : most > 75 ? 'gray' : 'black';
  const hue = ((most === red ? (green - blue) / wide : most === green ? 2 + (blue - red) / wide : 4 + (red - green) / wide) * 60 + 360) % 360;
  return [[18, 'red'], [38, 'orange'], [52, 'gold'], [70, 'yellow'], [165, 'green'], [195, 'cyan'], [255, 'blue'], [290, 'purple'], [340, 'pink'], [361, 'red']].find(([to]) => hue < to)[1];
}

const DEPTHS = [0, 0.03, 0.06, 0.1, 0.14], CORNERS = ['upper left', 'upper right', 'lower left', 'lower right'];
// What can be compared between things with different pictures: the color around the edge, the colors on the whole, and the corners.
function traits(picture) {
  const { width, height } = picture, short = Math.min(width, height);
  const rings = DEPTHS.map((depth) => {
    const inset = Math.round(short * depth), colors = [];
    for (let x = inset; x < width - inset; x++) colors.push(colorAt(picture, x, inset), colorAt(picture, x, height - 1 - inset));
    for (let y = inset; y < height - inset; y++) colors.push(colorAt(picture, inset, y), colorAt(picture, width - 1 - inset, y));
    const color = typical(colors);
    return { color, even: colors.filter((one) => apart(one, color) < 40).length > colors.length * 0.75 };
  });
  const from = Math.round(short * 0.18), inner = [];
  for (let y = from; y < height - from; y += 2) for (let x = from; x < width - from; x += 2) inner.push(colorAt(picture, x, y));
  const usual = typical(inner), drawn = inner.filter((one) => apart(one, usual) > 24), size = Math.round(short * 0.24), edge = Math.round(short * 0.08);
  const corners = [[edge, edge], [width - edge - size, edge], [edge, height - edge - size], [width - edge - size, height - edge - size]].map(([left, top]) => {
    const colors = [];
    for (let y = top; y < top + size; y++) for (let x = left; x < left + size; x++) colors.push(colorAt(picture, x, y));
    const color = typical(colors);
    return colors.filter((one) => apart(one, color) > 40).length / colors.length;
  });
  const parts = drawn.length ? drawn : inner;
  return { rings, corners, flat: drawn.length < inner.length * 0.04, colorful: parts.reduce((sum, one) => sum + Math.max(...one) - Math.min(...one), 0) / parts.length };
}

// What of each thing looks clearly different from most of the others. Only what can be seen is told, never what it may mean.
// cells: [{ picture, words }], words being the places of text in it, because a number in a corner is no sign.
function differences(cells) {
  const list = cells.map(({ picture, words = [] }) => picture && { ...traits(picture), picture, words }), known = list.filter(Boolean), found = cells.map(() => []);
  if (known.length < 4) return found;
  // The color that most have in common. Without one, nothing is different.
  const common = (colors) => { const near = colors.map((color) => colors.filter((other) => apart(color, other) < 45).length), most = Math.max(...near); return most >= Math.max(2, colors.length * 0.3) ? colors[near.indexOf(most)] : null; };
  const usual = DEPTHS.map((_, i) => common(known.map(({ rings }) => rings[i].color))), full = known.filter(({ flat }) => !flat), colorful = full.length > 3 ? median(full.map((one) => one.colorful)) : 0;
  const quiet = CORNERS.map((_, i) => known.filter(({ corners }) => corners[i] < 0.06).length >= known.length * 0.6);
  list.forEach((one, i) => {
    if (!one) return;
    const odd = one.rings.map(({ color, even }, k) => even && usual[k] && apart(color, usual[k]) > 60 ? color : null), colors = odd.filter(Boolean);
    if (colors.length) found[i].push(colorName(colors.toSorted((a, b) => Math.max(...b) - Math.min(...b) - Math.max(...a) + Math.min(...a))[0]) + (colors.length > 3 ? ' background' : ' frame'));
    if (!one.flat && colorful > 45 && one.colorful < colorful * 0.25) found[i].push('without color');
    const { width, height } = one.picture;
    CORNERS.forEach((name, k) => {
      const corner = { x: one.picture.x + (k % 2 ? width * 0.66 : 0), y: one.picture.y + (k > 1 ? height * 0.66 : 0), width: width * 0.34, height: height * 0.34 };
      if (quiet[k] && one.corners[k] > 0.2 && !one.words.some((word) => word.x < right(corner) && right(word) > corner.x && word.y < bottom(corner) && bottom(word) > corner.y)) found[i].push('sign in the ' + name + ' corner');
    });
  });
  return found;
}

// ---- The table ----

const cell = (text) => text.replace(/\s*\|\s*/g, '/').replace(/\s+/g, ' ').trim();
const doubt = ({ text, value = text, unsure }) => cell(value) + (unsure ? ' (?)' : '');
const lineOf = ({ label, ...one }) => label ? cell(label) + ' ' + doubt(one) : doubt(one);

// Only letters that are easily mixed up make two labels one. “Rage” and “Range” stay apart.
function labelAmong(known, label) {
  const key = fold(label) || label;
  if (!known.includes(key)) known.push(key);
  return key;
}

// entries: [{ number, place, name, numbers, lines, marks, beside }] of what was read. at: a place as the AI knows it.
function tableOf(entries, at) {
  const keys = [], labels = new Map(), panels = [];
  const list = entries.map((entry) => {
    const values = new Map(), lines = [...entry.lines];
    for (const number of entry.numbers) {
      const key = labelAmong(keys, number.label);
      if (!labels.has(key)) labels.set(key, number.label);
      // The same label can stand there twice, as for two effects.
      if (values.has(key)) lines.push(number); else values.set(key, number);
    }
    const beside = (entry.beside ?? []).map((panel) => {
      const text = [cell(panel.name), ...panel.marks, ...panel.numbers.map(lineOf), ...panel.lines.map(lineOf)].filter(Boolean).join('; ');
      const known = panels.indexOf(text);
      return String.fromCharCode(65 + (known < 0 ? panels.push(text) - 1 : known) % 26) + (known >= 26 || known < 0 && panels.length > 26 ? '2' : '');
    });
    return { ...entry, values, lines, beside };
  });
  const count = (key) => list.filter(({ values }) => values.has(key)).length, everywhere = [];
  // What is the same everywhere helps nobody to compare. With two things it can still be what the user wants to know.
  if (list.length > 2) {
    for (const key of [...keys]) {
      const all = list.map(({ values }) => values.get(key)), [first] = all;
      if (!all.every((one) => one && !one.unsure && one.value === first.value)) continue;
      everywhere.push(lineOf(first));
      for (const { values } of list) values.delete(key);
    }
    for (const line of list[0].lines.filter(({ unsure }) => !unsure)) {
      const text = lineOf(line), here = (one) => lineOf(one) === text;
      if (everywhere.includes(text) || !list.every(({ lines }) => lines.some(here))) continue;
      everywhere.push(text);
      for (const entry of list) entry.lines = entry.lines.filter((one) => !here(one));
    }
  }
  const columns = keys.filter((key) => count(key) > 1 || count(key) && list.length < 3).sort((a, b) => count(b) - count(a)).slice(0, 8);
  const head = ['place', 'name', ...columns.map((key) => cell(labels.get(key))), 'marks', 'looks different', 'compared with', 'more'];
  const lines = list.map(({ number, place, page, name, unsure, values, marks, looks = [], beside, lines: more }) => {
    const spot = at(place), other = [...values].filter(([key]) => !columns.includes(key)).map(([, one]) => lineOf(one));
    return [number + ' at ' + spot.x + ',' + spot.y + (page ? ' after scrolling ' + page : ''), fewer(cell(name), 90) + (unsure && name ? ' (?)' : ''), ...columns.map((key) => values.has(key) ? doubt(values.get(key)) : ''), [...marks].join(', '), looks.join(', '), beside.join(', '), fewer([...other, ...more.map(lineOf)].join('; '), 240)];
  });
  const used = head.map((_, i) => i < 2 || lines.some((line) => line[i]));
  const row = (line) => line.filter((_, i) => used[i]).join(' | ');
  return { table: [head, ...lines].map(row).join('\n'), ...(everywhere.length && { sameEverywhere: fewer(everywhere.join('; '), 600) }), ...(panels.length && { comparedWith: panels.map((text, i) => String.fromCharCode(65 + i % 26) + (i >= 26 ? '2' : '') + ': ' + fewer(text, 300)) }) };
}

// ---- The look ----

class Stopped extends Error { constructor(why, more) { super(more ?? why); this.why = why; } }
const STOPS = {
  user: 'The user took the mouse or the keyboard, so this stopped. Wait until they are done.',
  window: 'Another window came forward, so this stopped. Bring the right one back first.',
  moved: 'The window or what it shows has moved or changed, so the places that are left are not right any more. Look again and start anew.',
  time: 'This took long, so it stopped here.',
  paused: 'The user said to hold on, so this stopped.',
  asked: 'This was stopped.',
};

class LookOver {
  // input, in thousandths of the display like all places of the AI: places [{ x, y }], or area { x, y, toX, toY } alone or with columns and rows.
  // hover: true rests the mouse on everything, false on nothing. most: how many things. scroll: goes on below, for an area alone.
  constructor(input, world, { now = Date.now } = {}) {
    Object.assign(this, { input, world, now, entries: [], delays: [], tried: 0, page: 0, last: null, base: null, most: Math.min(MOST, input.most ?? (input.scroll ? MOST : USUAL)), standing: null, shift: 0, stopped: null, notes: new Set() });
    if (!input.places?.length === !input.area) throw new Error('Give either places or an area.');
    if (!input.columns !== !input.rows) throw new Error('A grid needs columns and rows.');
    if (input.columns && !input.area) throw new Error('A grid needs the area that it fills.');
    if (input.scroll && input.places) throw new Error('With scroll, give an area, alone or with columns and rows.');
    if ((input.places?.length ?? 0) > MOST || input.columns * input.rows > MOST) throw new Error('At most ' + MOST + ' places fit into one call. Do the rest in another one.');
  }

  get left() { return this.entries.filter(({ done }) => !done).length; }

  // Looks at everything that is left. Called again after a stop, it goes on there. Only what nobody can go on from is thrown.
  async run(signal) {
    Object.assign(this, { signal, began: this.now(), stopped: null });
    try {
      await this.free();
      if (!this.seen) await this.begin(); else await this.back();
      for (;;) {
        await this.rest();
        if (!this.input.scroll || this.entries.length >= this.most || !await this.further()) break;
      }
      await this.home();
    } catch (error) {
      if (!this.seen && !(error instanceof Stopped)) { await this.world.home?.().catch(() => {}); throw error; }
      this.stopped = error;
      // Not while the user has the mouse, or in a window that is not the right one.
      if (!['user', 'asked', 'paused', 'window'].includes(error.why)) await this.world.home?.().catch(() => {});
    }
    return this.told();
  }

  async home() {
    if (!this.pointed) return;
    if (this.world.home) await this.act('home'); else await this.leave();
    this.pointed = false;
  }

  // Whether this may still go on. Asked before each move and after each wait.
  async free() {
    const now = this.now();
    if (this.signal?.aborted) throw new Stopped('asked');
    if (this.world.paused?.()) throw new Stopped('paused');
    if (now - this.began > LONGEST) throw new Stopped('time');
    const [idle, state] = await Promise.all([this.world.idle(), this.world.state()]);
    if (this.signal?.aborted) throw new Stopped('asked');
    if (typeof idle === 'number' && idle < now - this.began - 20) throw new Stopped('user');
    this.window ??= state;
    if (state.foreground !== this.window.foreground) throw new Stopped('window');
    if (['x', 'y', 'width', 'height'].some((side) => state.bounds[side] !== this.window.bounds[side])) throw new Stopped('moved');
  }

  // Everything that touches the mouse. The helper refuses it when the user is faster than the question above.
  async act(name, ...given) {
    await this.free();
    try { await this.world[name](...given); } catch (error) {
      if (this.signal?.aborted) throw new Stopped('asked');
      if (this.world.paused?.()) throw new Stopped('paused');
      if (/Paused for user input/.test(error.message)) throw new Stopped('user');
      throw error;
    }
  }

  async still(wait) {
    const answer = await this.world.still(wait);
    await this.free();
    return answer;
  }

  pixels({ x, y }) { const { bounds } = this.window; return { x: bounds.x + (bounds.width - 1) * x / 1000, y: bounds.y + (bounds.height - 1) * y / 1000 }; }
  at(place) { const { bounds } = this.window, { x, y } = this.pointOf(place); return { x: Math.round((x - bounds.x) * 1000 / (bounds.width - 1)), y: Math.round((y - bounds.y) * 1000 / (bounds.height - 1)) }; }
  pointOf(place) { const { x, y } = place.point ?? middle(place); return { x: Math.round(x), y: Math.round(y) }; }

  // What the window shows right now, as words with their places. Without a reader, only as the lines that the app gives.
  async look() {
    const got = await this.world.words(), tip = await this.world.tip?.();
    const look = { tip: typeof tip === 'string' ? tip.trim() : '', phrases: got ? phrasesOf(got.words, this.exact) : [] };
    if (got?.inside) this.area = got.inside;
    if (!got) look.lines = ((await this.world.controls()).text ?? '').split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);
    await this.sift(look.phrases);
    await this.free();
    return look;
  }

  // A reader takes some pictures for letters, and for other ones each time. What lies on a picture that looks as it did is nothing new.
  async sift(phrases) {
    const known = this.ground?.page === this.page ? [this.ground.picture] : this.entries.filter(({ page, picture }) => page === this.page && picture).map(({ picture }) => picture);
    const parts = known.length && this.base ? phrases.filter((phrase) => !this.base.phrases.some((old) => same(phrase, old))).flatMap((phrase) => known.map((was) => {
      const x = Math.max(was.x, Math.round(phrase.x)), y = Math.max(was.y, Math.round(phrase.y));
      return { phrase, was, area: { x, y, width: Math.min(was.x + was.width, Math.round(right(phrase))) - x, height: Math.min(was.y + was.height, Math.round(bottom(phrase))) - y } };
    })).filter(({ area: { width, height } }) => width > 0 && height > 0) : [];
    if (!parts.length) return;
    const now = await this.picturesOf(parts.map(({ area }) => area)).catch(() => []), sums = new Map();
    parts.forEach(({ phrase, was, area }, i) => {
      if (!now[i]) return;
      const { data } = now[i], sum = sums.get(phrase) ?? { all: 0, kept: 0 };
      for (let at = 0; at < area.width * area.height; at++) {
        const from = ((area.y - was.y + Math.floor(at / area.width)) * was.width + area.x - was.x + at % area.width) * 3;
        if (Math.abs(data[at * 3] - was.data[from]) + Math.abs(data[at * 3 + 1] - was.data[from + 1]) + Math.abs(data[at * 3 + 2] - was.data[from + 2]) < 24) sum.kept++;
      }
      sum.all += area.width * area.height;
      sums.set(phrase, sum);
    });
    for (const [phrase, { all, kept }] of sums) phrase.stayed = all * 2 > phrase.width * phrase.height && kept * 2 > all;
  }

  async begin() {
    const { input } = this, seen = await this.world.controls();
    await this.free();
    const controls = [...seen.controls ?? [], ...seen.rest ?? []].filter((control) => !control.hidden && control.width > 0 && control.height > 0);
    this.exact = (seen.text ?? '').split(/\r\n|\r|\n/).map((line) => line.trim()).filter((line) => line && line.length < 200);
    let places = input.places ? boxed(input.places.map((place) => this.pixels(place)), controls) : null;
    if (!places) {
      const from = this.pixels(input.area), to = this.pixels({ x: input.area.toX, y: input.area.toY });
      this.field = { x: from.x, y: from.y, width: to.x - from.x, height: to.y - from.y };
      if (!(this.field.width > 0 && this.field.height > 0)) throw new Error('The area needs a width and a height.');
      if (input.columns) places = cells(this.field, input.columns, input.rows);
    }
    // Reading the picture takes longer than asking the app, so only what the app leaves open asks for it.
    if (!places || input.hover || !places.every((place) => this.says(this.textAt(place, controls, [])))) this.base = await this.look();
    places ??= await this.find(controls);
    if (!places.length || !input.places && !input.columns && places.length < 2) throw new Error('No separate things were found in this area. Give its columns and rows, or the places.');
    if (places.length > this.most) this.notes.add('There are ' + (places.length - this.most) + ' more in view. Give the area of the rest to get them too.');
    this.take(places.slice(0, this.most), controls);
    this.seen = true;
  }

  async find(controls) {
    const phrases = this.base.phrases.filter((phrase) => inside(middle(phrase), this.field));
    return findIn(this.field, controls, phrases, phrases.length < 2 ? await this.world.things?.(this.field) ?? [] : []);
  }

  take(places, controls) {
    for (const place of places) this.entries.push({ number: this.entries.length + 1, place, page: this.page, ...this.textAt(place, controls, this.base?.phrases ?? []), beside: [], done: false });
    const need = this.input.hover ?? null;
    for (const entry of this.entries) if (!entry.done && (need === false || need === null && this.says(entry))) entry.done = true;
  }

  // What stands at a place without the mouse, first what the app says and then what is only in the picture
  textAt(place, controls, phrases) {
    const own = controls.filter((control) => inside(middle(control), place) && control.width * control.height < place.width * place.height * 2.5 && control.kind !== 'document');
    const names = [...new Set(own.sort(byPlace).map(({ name }) => (name ?? '').trim()).filter(Boolean))], said = fold(names.join(' '));
    const read = phrases.filter((phrase) => (inside(middle(phrase), place) || place.point && inside(place.point, phrase)) && !(said && fold(phrase.name) && said.includes(fold(phrase.name))));
    const marks = [own.some(({ on }) => on === true) && 'selected', own.length && own.every(({ off }) => off) && 'grayed out'].filter(Boolean);
    const lines = rowsOf(read), rows = [...names.map((text) => ({ text })), ...lines.flatMap((row) => this.headed(row, place, lines.length === 1 && !names.length))], found = parsed(rows);
    for (const mark of marks) found.marks.add(mark);
    return { ...found, sign: rows.map(({ text }) => compact(text)).join(' ') };
  }

  // A number in a list belongs to the heading above its column, when there is a row of headings.
  // single: the thing is only this line, so its first words are the name and not a label.
  headed(row, place, single) {
    const parts = () => single ? row.parts.map(({ name, unsure }) => ({ text: name, unsure })) : [row];
    if (row.parts.length < 2 || !this.field) return parts();
    const above = rowsOf((this.base?.phrases ?? []).filter((phrase) => bottom(phrase) <= place.y + 2 && bottom(phrase) > this.field.y - phrase.height * 3 && right(phrase) > this.field.x && phrase.x < right(this.field)));
    const over = (line, part) => line.parts.filter((head) => head.x < right(part) && part.x < right(head)), fits = above.find((line) => line.parts.length > 1 && !digits(line.text).length && row.parts.filter((part) => over(line, part).length === 1).length > 1);
    if (!fits) return parts();
    return row.parts.map((part) => { const [head, second] = over(fits, part); return { text: head && !second && ALONE.test(part.name) ? head.name + ' ' + part.name : part.name, unsure: part.unsure }; });
  }

  // A name and a number are enough to compare. With less, the details may come up under the mouse.
  // A number in the name itself can belong to it, unless it is plainly a price or a share.
  says({ name, numbers, lines }) { return letters(name) > 2 && (numbers.length > 0 || lines.some(({ text }) => digits(text).length > 0) || /\p{Sc}\s?\d|\d\s?[\p{Sc}%]/u.test(name)); }

  // After a stop: the same things have to stand where they stood.
  async back() {
    if (!this.left) return;
    const { area } = this;
    await this.leave();
    const before = this.entries.filter(({ page, sign }) => page === this.page && sign);
    const inMotion = area && this.area && ['x', 'y', 'width', 'height'].some((side) => area[side] !== this.area[side]);
    const kept = before.filter((entry) => { const now = fold(this.base.phrases.filter((phrase) => inside(middle(phrase), entry.place)).map(({ name }) => name).join('')); return !now || [...entry.sign.split(' ')].some((word) => word && now.includes(fold(word))); });
    if (inMotion || this.base.phrases.length && kept.length < before.length / 2) throw new Stopped('moved');
  }

  // Everything that only shows its details under the mouse
  async rest() {
    if (this.left && !this.pointed) await this.leave();
    await this.portray();
    for (const entry of this.entries) {
      if (entry.done) continue;
      if (this.input.hover !== true && this.tried >= IN_VAIN && !this.delays.length) {
        this.notes.add('Resting the mouse on the first ' + this.tried + ' brought up nothing, so it was not done for the rest. Set hover to do it anyway.');
        for (const other of this.entries) other.done = true;
        return;
      }
      await this.point(entry);
      entry.done = true;
    }
    await this.settle();
  }

  // Keeps what each thing looks like, while the mouse is beside them. Rows of a list are no pictures.
  async portray() {
    const open = this.entries.filter(({ page, picture, place: { width, height } }) => page === this.page && picture === undefined && Math.max(width, height) < Math.min(width, height) * 3);
    const pictures = open.length && this.world.pictures ? await this.picturesOf(open.map(({ place }) => place)) : [];
    // All of the field too, with what stands between them or is left of the rows above
    if (pictures.length && this.field) this.ground = { page: this.page, picture: (await this.picturesOf([this.field]))[0] };
    if (!this.ground?.picture) this.ground = null;
    open.forEach((entry, i) => Object.assign(entry, { picture: pictures[i] ?? null, words: (this.base?.phrases ?? []).filter((phrase) => far(middle(phrase), entry.place) < 1) }));
    await this.free();
  }

  // The picture of each area, or null where it cannot be had. Large ones are put together from several pieces.
  async picturesOf(areas) {
    const wanted = areas.map((area) => {
      const x = Math.round(area.x), y = Math.round(area.y), width = Math.round(right(area)) - x, height = Math.round(bottom(area)) - y, pieces = [];
      const cut = (size) => { const count = Math.ceil(size / PIECE); return Array.from({ length: count }, (_, i) => [Math.floor(size * i / count), Math.floor(size * (i + 1) / count)]); };
      for (const [top, low] of cut(height)) for (const [left, end] of cut(width)) pieces.push({ x: x + left, y: y + top, width: end - left, height: low - top });
      return { x, y, width, height, pieces };
    });
    const boxes = wanted.flatMap(({ pieces }) => pieces);
    if (boxes.length > PIECES) return areas.map(() => null);
    const got = new Map((await this.world.pictures(boxes) ?? []).map((piece) => [[piece.x, piece.y, piece.width, piece.height].join(), piece]));
    return wanted.map(({ pieces, ...area }) => {
      const data = Buffer.alloc(area.width * area.height * 3);
      for (const piece of pieces) {
        const { data: points } = got.get([piece.x, piece.y, piece.width, piece.height].join()) ?? {};
        if (!points) return null;
        const colors = Buffer.from(points, 'base64');
        for (let y = 0; y < piece.height; y++) colors.copy(data, ((piece.y - area.y + y) * area.width + piece.x - area.x) * 3, y * piece.width * 3, (y + 1) * piece.width * 3);
      }
      return { ...area, data };
    });
  }

  // What is left open when a panel keeps the last details: whether a thing has the same ones, has none, or has those that were there from
  // the beginning. Coming to it from a thing with other details tells.
  async settle() {
    const here = this.entries.filter(({ page, done }) => page === this.page && done), known = here.filter(({ key, doubt: one }) => key && !one);
    const shows = this.standing && this.start?.phrases.filter((phrase) => inside(middle(phrase), this.standing)) || [];
    const open = here.filter(({ doubt: one, silent, settled }) => !settled && (one === 'still' || silent && shows.length));
    if (!open.length || !known.length || !this.spot()) return;
    // The thing whose details are on the screen now
    let shown = null;
    const visit = async (other) => {
      const spot = this.pointOf(other.place);
      this.last = null;
      await this.act('move', spot);
      this.last = await this.comes(spot);
      shown = other;
    };
    await visit(known.at(-1));
    if (await this.leave()) {
      // Without the mouse it goes back to what it said at the beginning, so at an empty place it says that too.
      const text = rowsOf(shows).map((row) => row.text).join('; ');
      if (text) this.notes.add('Without the mouse a panel says: ' + fewer(cell(text), 300) + '. That can also be what belongs to ' + open.map(({ number }) => number).join(', ') + ', where nothing else came up.');
      for (const entry of open) entry.settled = true;
      return;
    }
    for (const entry of open) {
      if (shown.key === entry.key) { const other = known.find(({ key }) => key !== entry.key); if (!other) continue; await visit(other); }
      const { base } = this, spot = this.pointOf(entry.place);
      let found;
      // What counts now is only what becomes different from the details of that other thing.
      try {
        this.base = await this.look();
        this.last = null;
        await this.act('move', spot);
        found = await this.comes(spot);
      } finally { this.base = base; }
      const panels = found?.panels.filter(({ place }) => !this.standing || far(middle(place), this.standing) < 20) ?? [];
      Object.assign(entry, { settled: true, doubt: undefined, silent: !panels.length });
      if (!panels.length) { entry.key = undefined; continue; }
      this.fill(entry, { ...found, panels }, spot);
      entry.key ??= found.key;
      shown = entry;
    }
    this.last = null;
  }

  async point(entry) {
    const spot = this.pointOf(entry.place);
    this.pointed = true;
    await this.act('move', spot);
    let found = await this.comes(spot);
    // The same as at the thing before: either both are alike, or these are still the details of that one. Only going away and back tells.
    if (found && this.last && found.key === this.last.key) {
      if (!await this.leave()) { Object.assign(entry, { doubt: 'still', key: found.key }); return; }
      await this.act('move', spot);
      found = await this.comes(spot);
    }
    this.tried++;
    this.last = found ?? this.last;
    if (!found) { entry.silent = true; return; }
    entry.key = found.key;
    this.fill(entry, found, spot);
  }

  // Waits for the details and until all of them are there. Null when none come.
  async comes(spot) {
    const began = this.now(), slowest = Math.max(0, ...this.delays), limit = this.delays.length > 2 ? Math.min(LATE, Math.max(500, slowest * 2 + 150)) : LATE;
    let found = null, answer = await this.still({ limit: ANSWERS, quiet: 90, change: true });
    for (let first = true; ; first = false) {
      const over = this.now() - began >= limit;
      if (answer?.changed !== false || over) found = this.fresh(await this.look(), spot);
      if (found && found.key !== this.last?.key) break;
      if (over) return found;
      answer = await this.still({ limit: Math.max(60, limit - (this.now() - began)), quiet: 60, change: true });
      // A screen that never rests answers at once each time.
      if (!first && answer?.changed !== false && this.now() - began < limit) await this.world.wait?.(60);
    }
    this.delays.push(this.now() - began);
    // A second panel often comes a moment after the first one, and a long text line by line.
    for (let tries = 0; tries < 4; tries++) {
      if ((await this.still({ limit: SECOND, quiet: 60, change: true }))?.changed === false) return found;
      const more = this.fresh(await this.look(), spot);
      if (more?.key === found.key) return found;
      if (more) found = more;
    }
    return { ...found, restless: true };
  }

  // What is there now and was not before the mouse came, as panels: { panels: [{ rows, place }], key }. Null when that is nothing.
  fresh(look, spot) {
    const base = this.base ?? { phrases: [], tip: '' }, panels = [];
    if (look.tip && look.tip !== base.tip) panels.push({ rows: look.tip.split(/\r\n|\r|\n/).map((text) => ({ text: text.trim() })).filter(({ text }) => text), place: { ...spot, width: 0, height: 0 } });
    if (look.lines) {
      const old = [...base.lines ?? []], rows = look.lines.filter((line) => { const known = old.indexOf(line); if (known >= 0) old.splice(known, 1); return known < 0; }).map((text) => ({ text }));
      if (rows.length && !panels.length) panels.push({ rows, place: { ...spot, width: 0, height: 0 } });
    }
    const told = panels.length ? fold(look.tip) : '', isNew = look.phrases.filter((phrase) => !phrase.stayed && !base.phrases.some((old) => same(phrase, old)));
    let groups = this.replaced(blocks(isNew), base.phrases, look.phrases, isNew).filter(({ group, fixed }) => !(!(fixed && this.standing) && group.every((phrase) => !isNew.includes(phrase) || ticks(phrase, base.phrases))) && !(told && group.every(({ name }) => told.includes(fold(name)))));
    // A single word far away is mostly something else. It counts only when nothing better came, as in a status line.
    const clear = groups.filter(({ group, place }) => group.length > 1 || far(spot, place) < group[0].height * 8);
    if (clear.length || panels.length) groups = clear;
    panels.push(...groups.map(({ group, place }) => ({ rows: rowsOf(group), place })));
    return panels.length ? { panels, key: panels.map(({ rows }) => rows.map(({ text }) => plain(text)).join('\n')).sort().join('\n\n') } : null;
  }

  // A panel that is always there and only changes what it says: the new words stand in the lines of the old ones. Its lines that are the same
  // for both things belong to it too. Gives each panel as { group, place, fixed }.
  replaced(groups, before, now, isNew) {
    const old = blocks(before).map((group) => ({ group, place: around(group), news: [] })), rest = [];
    const lined = (phrase, other) => Math.abs(phrase.y - other.y) < 4 && (Math.abs(phrase.x - other.x) < 5 || Math.abs(right(phrase) - right(other)) < 5);
    for (const group of groups) {
      const home = old.find((one) => one.group.length > 1 && group.filter((phrase) => one.group.some((other) => lined(phrase, other))).length >= group.length * 0.6);
      if (home) home.news.push(...group); else rest.push(group);
    }
    const pictured = this.entries.filter(({ page, picture }) => page === this.page && picture), lies = (phrase) => pictured.some(({ place }) => inside(middle(phrase), place));
    const whole = (group, place) => ({ place, group: [...group, ...now.filter((phrase) => !phrase.stayed && !isNew.includes(phrase) && !lies(phrase) && inside(middle(phrase), place))] });
    return [...rest.map((group) => whole(group, around(group))), ...old.filter(({ news }) => news.length).map(({ news, place }) => {
      const all = around([...news, place]);
      if (news.some((phrase) => !ticks(phrase, before))) this.standing = all;
      return { ...whole(news, all), fixed: true };
    })];
  }

  // Which panel is about the thing, and which one only stands beside it to compare
  fill(entry, { panels, restless }, spot) {
    const all = panels.map(({ rows, place }) => ({ ...parsed(rows.map((row) => restless && digits(row.text).length ? { ...row, unsure: true } : row)), way: far(spot, place), size: rows.length })).sort((a, b) => a.way - b.way);
    const own = all[0].marks.has('worn') && all.find(({ marks, size }) => !marks.has('worn') && size > 1) || all[0].size < 2 && !all[0].numbers.length && all.find(({ size }) => size > 1) || all[0], beside = all.filter((one) => one !== own && one.size > 1).slice(0, 2);
    if (beside.length && Math.abs(beside[0].way - own.way) < 8 && !beside[0].marks.has('worn')) entry.doubt = 'which';
    const before = { name: entry.name, numbers: entry.numbers, lines: entry.lines, marks: entry.marks };
    // A panel without a title begins with a number. Then the words at the place say what it is.
    if (letters(before.name) > 2 && (numbersIn(own.name) || compact(before.name) === compact(own.name))) {
      if (compact(before.name) !== compact(own.name)) own.numbers.unshift(...numbersIn(own.name).map((number) => ({ ...number, unsure: own.unsure })));
      Object.assign(own, { name: before.name, unsure: false });
    } else if (before.name && compact(before.name) !== compact(own.name)) before.lines = [{ text: before.name }, ...before.lines];
    const said = new Set([...own.numbers, ...own.lines].map(lineOf).map(compact));
    Object.assign(entry, {
      name: own.name, unsure: own.unsure, beside, numbers: [...own.numbers, ...before.numbers.filter((number) => !said.has(compact(lineOf(number))))],
      lines: [...own.lines, ...before.lines.filter((line) => !said.has(compact(lineOf(line))))], marks: new Set([...own.marks, ...before.marks]),
    });
  }

  // Takes the mouse off everything and looks at what is there without it. False when the last details stay all the same.
  async leave() {
    const spot = this.spot();
    if (!spot) { if (!this.base || !this.pointed) this.base = await this.look(); return false; }
    await this.act('move', spot);
    const old = this.last;
    for (const began = this.now(); ;) {
      await this.still({ limit: ANSWERS, quiet: 90, change: true });
      const look = await this.look(), found = old && this.fresh(look, spot);
      if (!found || found.key !== old.key) { this.base = look; this.start ??= look; this.last = null; return true; }
      if (this.now() - began > LEAVES) return false;
    }
  }

  // A place beside all things where nothing is known to be
  spot() {
    const places = this.entries.filter(({ page }) => page === this.page).map(({ place }) => place), all = around(places), { width, height } = places[0], within = this.area ?? this.window.bounds, step = Math.min(60, Math.max(12, Math.min(width, height) * 0.6));
    const center = middle(all), ways = [1, 2, 4].flatMap((times) => [
      { x: all.x - step * times, y: center.y }, { x: right(all) + step * times, y: center.y }, { x: center.x, y: all.y - step * times }, { x: center.x, y: bottom(all) + step * times }, { x: all.x - step * times, y: all.y - step * times }, { x: right(all) + step * times, y: bottom(all) + step * times }]);
    const room = ways.filter((way) => inside(way, { x: within.x + 4, y: within.y + 4, width: within.width - 8, height: within.height - 8 }));
    const empty = ({ x, y }) => !this.base?.phrases.some((phrase) => far({ x, y }, phrase) < 6);
    const spot = room.find(empty) ?? room[0];
    return spot && { x: Math.round(spot.x), y: Math.round(spot.y) };
  }

  // Goes down in the list. False at its end.
  async further() {
    const before = this.entries.filter(({ page }) => page === this.page);
    if (this.input.columns || !before.every(({ sign }) => sign)) return this.furtherByPicture(before);
    // After a stop in the middle of this it may have scrolled already.
    const again = !!this.went;
    this.went = {};
    if (again) await this.leave(); else await this.down();
    const seen = await this.world.controls();
    await this.free();
    this.exact = (seen.text ?? '').split(/\r\n|\r|\n/).map((line) => line.trim()).filter((line) => line && line.length < 200);
    const controls = [...seen.controls ?? [], ...seen.rest ?? []].filter((control) => !control.hidden && control.width > 0 && control.height > 0);
    const places = await this.find(controls), signs = places.map((place) => this.textAt(place, controls, this.base.phrases).sign), old = this.entries.map(({ sign }) => sign);
    // The end of what was there before is the beginning of what is there now. The outermost ones can be cut off, so they may differ.
    let best = { length: 0, cut: 0, skip: 0 };
    for (const cut of [0, 1]) for (const skip of [0, 1]) for (let length = Math.min(old.length - cut, signs.length - skip); length > best.length; length--)
      if (signs.slice(skip, skip + length).every((sign, i) => sign === old[old.length - cut - length + i])) { best = { length, cut, skip }; break; }
    const fresh = places.slice(best.length + best.skip);
    this.went = null;
    if (!fresh.length || best.length === signs.length) return again ? this.further() : false;
    if (!best.length) this.notes.add('Scrolling went further than what was in view, so some things in between can be missing.');
    // What was cut off below is whole now.
    if (best.length && best.cut) this.entries.pop();
    this.page++;
    this.take(fresh.slice(0, this.most - this.entries.length), controls);
    return true;
  }

  async down() {
    await this.act('scroll', this.pointOf(this.field));
    this.pointed = true;
    this.last = this.start = this.standing = null;
    await this.still({ limit: 900, quiet: 150, change: true });
    await this.leave();
  }

  // The same for things without words: the picture tells how far it went, and so which places are new. That also fits when it stops between two rows.
  async furtherByPicture(before) {
    const picture = async () => this.world.pictures ? (await this.picturesOf([this.field]))[0] : null, unknown = (why) => { this.notes.add(why + ' Scroll yourself and call this again for what is new.'); return false; };
    const { columns, rows } = this.input, places = before.map(({ place }) => place), high = columns ? this.field.height / rows : Math.max(...places.map(({ height }) => height));
    await this.leave();
    // After a stop in the middle of this it may have scrolled already, so the picture from before that counts.
    let again = !!this.went, { old, by } = this.went ?? { old: await picture(), by: 0 };
    if (!old) return unknown('This could not be followed while scrolling.');
    // The rows that were there count from the top of the first view.
    this.whole ??= columns ? rows : 0;
    const end = Math.max(...places.map(bottom));
    for (let tries = 0; tries < 6; tries++) {
      this.went = { old, by };
      if (!again) await this.down();
      const now = await picture(), moved = movedUp(old, now, Math.ceil(Math.max(high, this.field.height / 4)));
      if (moved === 0 && again) { again = false; continue; }
      again = false;
      if (!moved) this.went = null;
      if (moved === 0) return false;
      if (moved === null) return unknown('After scrolling nobody can tell which of these things were there before, because too many look alike or it went too far.');
      old = now;
      by += moved;
      this.went = { old, by };
      this.shift += moved;
      let fresh = [];
      if (columns) for (;;) {
        const row = { x: this.field.x, y: this.field.y + this.whole * high - this.shift, width: this.field.width, height: high };
        if (bottom(row) > bottom(this.field) + high * 0.06) break;
        fresh.push(...cells(row, columns, 1));
        this.whole++;
      } else fresh = (await this.find([])).filter((place) => middle(place).y > end - by && bottom(place) <= bottom(this.field) + 1 && place.height > high * 0.85);
      if (!fresh.length) continue;
      this.went = null;
      // Places that look just like those that had nothing are the end of what is in there.
      const looks = await this.picturesOf(fresh).catch(() => fresh.map(() => null)), blank = this.entries.filter(({ silent, picture: one }) => silent && one).map(({ picture: one }) => one);
      const alike = (a, b) => a && b && a.width * a.height > 0 && [0.15, 0.3, 0.5, 0.7, 0.85].every((down) => [0.15, 0.3, 0.5, 0.7, 0.85].every((across) => apart(colorAt(a, Math.floor(a.width * across), Math.floor(a.height * down)), colorAt(b, Math.floor(b.width * across), Math.floor(b.height * down))) < 16));
      if (blank.length && looks.every((one) => blank.some((other) => alike(one, other)))) { this.notes.add('Further down only places came that look like the empty ones, so it ended there.'); return false; }
      this.page++;
      this.take(fresh.slice(0, this.most - this.entries.length), []);
      return true;
    }
    return false;
  }

  told() {
    const looks = differences(this.entries);
    this.entries.forEach((entry, i) => { entry.looks = looks[i]; });
    const read = this.entries.filter(({ done }) => done), some = ({ name, numbers, lines, marks, looks: odd }) => name || numbers.length || lines.length || marks.size || odd.length, filled = read.filter(some);
    const numbers = (list) => list.map(({ number }) => number).join(', '), doubtful = (why) => read.filter(({ doubt: one }) => one === why);
    const shown = filled.length ? tableOf(filled, (place) => this.at(place)) : {}, notes = [...this.notes], empty = read.filter((entry) => !some(entry));
    if (JSON.stringify(shown).includes('(?)')) notes.push('(?) was not read clearly. Look at it before you rely on it.');
    if (filled.some(({ looks: odd }) => odd.length)) notes.push('What looks different is only what can be seen. What it means is not known: look at that one or ask.');
    if (doubtful('still').length) notes.push('At ' + numbers(doubtful('still')) + ' the details of the thing before stayed, so nobody knows whether they are also those of this one.');
    if (doubtful('which').length) notes.push('At ' + numbers(doubtful('which')) + ' two panels came up, and it is not clear which one is about the thing itself.');
    const { stopped } = this;
    return {
      read: read.length, of: this.entries.length, ...shown,
      ...(empty.length && { nothingAt: numbers(empty) + '. Nothing came up there. They are empty, say nothing, or what they say was on the screen already.' }),
      ...(stopped && { stopped: STOPS[stopped.why] ?? 'This stopped: ' + stopped.message, left: this.left, ...((this.left || this.went) && stopped.why !== 'moved' && { next: 'Call this again with only goOn to do the rest.' }) }),
      ...(notes.length && { note: notes.join(' ') }),
    };
  }
}

module.exports = { LookOver, numbersIn, parsed, blocks, phrasesOf, findIn, tableOf, markOf, movedUp, differences };
