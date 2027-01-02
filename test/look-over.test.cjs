const assert = require('node:assert/strict');
const test = require('node:test');
const { LookOver, numbersIn, parsed, blocks, phrasesOf, markOf, differences } = require('../src/look-over.cjs');

const bounds = { x: 0, y: 0, width: 1001, height: 1001 }, WIDE = 9, TALL = 16;
const line = (text, x, y, more) => {
  let from = x;
  const words = text.split(' ').map((word) => { const one = { text: word, x: from, y, width: word.length * WIDE, height: TALL }; from += (word.length + 1) * WIDE; return one; });
  return { text, x, y, width: text.length * WIDE, height: TALL, times: 3, words, ...more };
};
// A panel with its lines. “Label|12” has the value in a column of its own.
const panel = (lines, x, y, wide = 190) => lines.flatMap((text, i) => {
  const [label, value] = text.split('|'), top = y + 8 + i * 22;
  return value ? [line(label, x + 8, top), line(value, x + wide - 8 - value.length * WIDE, top)] : [line(text, x + 8, top)];
});

// A made-up window with a clock of its own. things: [{ x, y, width, height, text, tip, other, late }]. What shows depends on where the mouse is and since when.
function world({ things = [], still = [], controls = [], text = '', fixed = null, reader = true, restless = false, late = 80, tipWindow = false, stays = 0, on = {}, view = 900, step = 200, back = null, misread = (lines) => lines } = {}) {
  const state = { time: 0, mouse: { x: 990, y: 990 }, since: -1e6, before: null, offset: 0, user: -1e6, front: '7', moves: [], scrolls: 0, clicks: 0, reads: 0, bounds, change: 0 };
  const at = (point) => things.find((one) => point.x >= one.x && point.x < one.x + one.width && point.y >= one.y - state.offset && point.y < one.y + one.height - state.offset) ?? null;
  const shown = (time = state.time) => {
    const thing = at(state.mouse);
    if (thing?.tip && time - state.since >= (thing.late ?? late)) return thing;
    if (state.before?.tip && (fixed?.keeps && (!thing || time - state.since < late) || time - state.since < stays)) return state.before;
    // A panel that shows one of the things from the beginning
    return back;
  };
  let areas = [];
  const wide = 190, drawn = () => {
    areas = [];
    const one = shown(), lines = [...still.map((entry) => typeof entry === 'function' ? entry(state.time) : entry), ...things.filter(({ text: own, y }) => own && y - state.offset >= 100 && y - state.offset < 950).flatMap((thing) => [thing.text].flat().map((words, i) => line(words, thing.x + 4, thing.y + 4 - state.offset + i * 20)))];
    if (!one || tipWindow) return lines;
    const high = one.tip.length * 22 + 16, place = fixed ?? { x: state.mouse.x + 16 + wide > 1000 ? state.mouse.x - 16 - wide : state.mouse.x + 16, y: Math.min(state.mouse.y + 16, 1000 - high) };
    areas = [{ ...place, lines: one.tip, high }];
    if (one.other && state.time - state.since >= (one.otherLate ?? 0)) areas.push({ x: place.x + wide + 30 + wide > 1000 ? place.x - wide - 30 : place.x + wide + 30, y: place.y, lines: one.other, high: one.other.length * 22 + 16 });
    // A panel covers what is under it.
    const covered = (item) => areas.some((area) => item.x + item.width / 2 > area.x && item.x + item.width / 2 < area.x + wide && item.y + 8 > area.y && item.y + 8 < area.y + area.high);
    return [...lines.filter((item) => !covered(item)), ...areas.flatMap((area) => panel(area.lines, area.x, area.y, wide))];
  };
  const pass = (ms) => { state.time += ms; on.time?.(state); };
  const look = () => JSON.stringify(drawn());
  const go = (point) => { const from = shown(), old = at(state.mouse); state.mouse = point; pass(60); if (at(point) !== old) { state.before = from ?? state.before; state.since = state.time; } };
  return Object.assign(state, {
    state: async () => ({ foreground: state.front, bounds: state.bounds }),
    controls: async () => { pass(40); return { controls: typeof controls === 'function' ? controls(state.offset) : controls, rest: [], text: reader ? text : [text, ...drawn().map(({ text: words }) => words)].join('\n') }; },
    words: async () => { pass(150); state.reads++; return reader ? { words: misread(drawn(), state), inside: bounds } : null; },
    tip: async () => tipWindow ? shown()?.tip.join('\n') ?? null : null,
    move: async (point) => { if (state.time - state.user < 650) throw new Error('Paused for user input. Wait for the user, then observe again.'); state.moves.push(point); go(point); },
    scroll: async (point) => { go(point); state.scrolls++; state.offset = Math.min(Math.max(0, Math.max(...things.map(({ y, height }) => y + height)) - view), state.offset + step); pass(100); },
    still: async ({ limit, quiet }) => {
      const began = state.time, before = state.seen ?? look();
      let changed = false, last = before, moved = began;
      while (state.time - began < limit) {
        pass(20);
        const now = look();
        if (now !== last || restless) { changed = true; moved = state.time; last = now; }
        if (changed && state.time - moved >= quiet) break;
      }
      state.seen = last;
      return { calm: changed && state.time - moved >= quiet, changed };
    },
    pictures: async (boxes) => { pass(60); drawn(); return boxes.map((box) => { const data = Buffer.alloc(box.width * box.height * 3); for (let y = 0, i = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) for (const part of areas.some((area) => box.x + x >= area.x && box.x + x < area.x + wide && box.y + y >= area.y && box.y + y < area.y + area.high) ? [5, 5, 90] : paint(at({ x: box.x + x, y: box.y + y }), box.x + x, box.y + y + state.offset)) data[i++] = part; return { ...box, data: data.toString('base64') }; }); },
    idle: async () => state.time - state.user,
    wait: async (ms) => pass(ms),
  });
}
// What a cell looks like: a frame, a dark ground, and a picture of its own in the middle. y counts from the top of the whole list.
function paint(thing, x, y) {
  if (!thing) return [20, 20, 20];
  const { look: { color, frame = [90, 90, 90], dull, sign } = {} } = thing, across = x - thing.x, down = y - thing.y;
  if (Math.min(across, down, thing.width - 1 - across, thing.height - 1 - down) < 3) return frame;
  if (sign && across > thing.width - 16 && down < 16 && (across + down) % 4 < 2) return [240, 240, 240];
  if (!color || Math.hypot(across - thing.width / 2, down - thing.height / 2) > 14) return [40, 40, 44];
  const shown = (across * color[0] + down * color[1]) % 23 < 11 ? color : color.map((part) => part / 3);
  return dull ? [1, 1, 1].map(() => (shown[0] + shown[1] + shown[2]) / 3) : shown;
}
const colors = (i) => [[220, 60, 40], [60, 200, 70], [50, 90, 230], [230, 180, 30], [180, 50, 200], [40, 200, 210], [250, 120, 20]][i % 7].map((part) => part - Math.floor(i / 7) * 9);
const grid = (tips, { columns = 4, x = 100, y = 120, size = 60, ...more } = {}) => tips.map((tip, i) => ({ x: x + i % columns * size, y: y + Math.floor(i / columns) * size, width: size, height: size, ...(Array.isArray(tip) || !tip ? { tip } : tip), ...more }));
const bag = (columns, rows) => ({ area: { x: 100, y: 120, toX: 100 + columns * 60, toY: 120 + rows * 60 }, columns, rows });
const over = (input, from) => new LookOver(input, from, { now: () => from.time });
const rowsIn = ({ table }) => { const [head, ...rows] = table.split('\n').map((row) => row.split(' | ')); return rows.map((row) => Object.fromEntries(row.map((value, i) => [head[i], value]))); };
const GEAR = [['Iron Axe', 'Damage|12', 'Weight|5', 'Two hands'], ['Old Bow', 'Damage|9', 'Weight|2', 'Two hands'], ['Steel Pike', 'Damage|17', 'Weight|7', 'Two hands', 'Locked']];

test('numbers are only taken from lines that plainly say what they are', () => {
  for (const [text, label, value] of [['Damage 12-18', 'Damage', '12-18'], ['Weight: 3.5 kg', 'Weight', '3.5 kg'], ['+15 Strength', 'Strength', '+15'], ['15% Fire Resistance', 'Fire Resistance', '15%'], ['Price: $1,299.00', 'Price', '$1,299.00'], ['Rüstung 1 240', 'Rüstung', '1 240']])
    assert.deepEqual(numbersIn(text), [{ label, value }], text);
  assert.deepEqual(numbersIn('Level 45 Value 120').map(({ label, value }) => label + value), ['Level45', 'Value120']);
  for (const text of ['Chance 12% to stun for 2 seconds', '12 kg', 'Two hands', 'Damage 1O4']) assert.equal(numbersIn(text), null, text);
  const found = parsed([{ text: 'Lamp' }, { text: '$20' }, { text: 'Bright and light' }, { text: '40' }, { text: 'Stock:' }, { text: '7' }]);
  assert.deepEqual([found.numbers.map(({ label, value }) => label + value), found.lines.map(({ text }) => text)], [['Stock7'], ['$20', 'Bright and light', '40']]);
});

test('marks are known in several languages, and what only resembles one is not taken for it', () => {
  assert.deepEqual(['Sold out', '(Equipped)', 'AUSVERKAUFT', 'Verrouillé', 'Currently equipped'].map(markOf), ['sold out', 'worn', 'sold out', 'locked', 'worn']);
  for (const text of ['Unlocked', 'Not equipped', 'Can be worn by anyone', 'Locker', 'New York']) assert.equal(markOf(text), null, text);
  assert.deepEqual([...parsed([{ text: 'Iron Axe (worn)' }]).marks], ['worn']);
});

test('a number that is read in two ways, or with a letter in it, is unsure', () => {
  const one = (words, exact) => phrasesOf(words, exact).map(({ name, unsure }) => name + (unsure ? '?' : ''));
  assert.deepEqual(one([line('Damage 18', 10, 10)]), ['Damage 18']);
  assert.deepEqual(one([line('Damage 18', 10, 10, { times: 2 }), line('Damage 13', 10, 10, { times: 2 })]), ['Damage 18?']);
  assert.deepEqual(one([line('Damage 18', 10, 10, { times: 5 }), line('Damage 13', 10, 10, { times: 1 })]), ['Damage 18'], 'One way of reading against five is an error of that way');
  assert.deepEqual(one([line('Damage 1O4', 10, 10)]), ['Damage 1O4?']);
  assert.deepEqual(one([line('Damage 1O4', 10, 10)], ['Damage 104']), ['Damage 104'], 'What the app itself says settles it');
  assert.deepEqual(one([line('Dauer 10s', 10, 10), line('Model B12', 10, 50)]), ['Dauer 10s', 'Model B12']);
});

test('values in a column belong to their labels, and a second panel is one of its own', () => {
  const phrases = (lines) => phrasesOf(lines);
  assert.equal(blocks(phrases(panel(GEAR[0], 100, 100))).length, 1);
  assert.equal(blocks(phrases([...panel(GEAR[0], 100, 100), ...panel(GEAR[1], 320, 100)])).length, 2);
});

test('the details of a whole grid come back as one table, without a click', async () => {
  const from = world({ things: grid(GEAR) }), told = await over(bag(3, 1), from).run(), rows = rowsIn(told);
  assert.deepEqual(rows.map((row) => [row.name, row.Damage, row.Weight, row.marks]), [['Iron Axe', '12', '5', ''], ['Old Bow', '9', '2', ''], ['Steel Pike', '17', '7', 'locked']]);
  assert.equal(told.sameEverywhere, 'Two hands');
  assert.equal(rows[1].place, '2 at 190,150');
  assert.deepEqual([told.read, told.of, told.stopped, told.note], [3, 3, undefined, undefined]);
});

test('details that come late are waited for, and empty places are said to be so', async () => {
  const from = world({ things: grid([{ tip: GEAR[0], late: 900 }, null, GEAR[1], null]) }), told = await over(bag(4, 1), from).run();
  assert.deepEqual(rowsIn(told).map(({ name }) => name), ['Iron Axe', 'Old Bow']);
  assert.match(told.nothingAt, /^2, 4\. /);
});

test('details at the edge and over other things are read, and nothing of the others gets into them', async () => {
  const things = grid(Array.from({ length: 9 }, (_, i) => ({ tip: ['Part ' + 'ABCDEFGHI'[i], 'Power|' + (i + 11)], text: 'x' + (i + 2) })), { columns: 3, x: 800, y: 800 });
  const told = await over({ area: { x: 800, y: 800, toX: 980, toY: 980 }, columns: 3, rows: 3 }, world({ things })).run(), rows = rowsIn(told);
  assert.deepEqual(rows.map(({ name, Power, x }) => [name, Power, x].join()), things.map((_, i) => ['Part ' + 'ABCDEFGHI'[i], i + 11, i + 2].join()));
});

test('a second panel is what it is compared with, also when it comes later, and is told once', async () => {
  const worn = ['Worn Knife', 'Equipped', 'Damage|8'], from = world({ things: grid(GEAR.map((tip) => ({ tip, other: worn, otherLate: 260 }))) });
  const told = await over(bag(3, 1), from).run(), rows = rowsIn(told);
  assert.deepEqual(rows.map((row) => [row.name, row['compared with']]), [['Iron Axe', 'A'], ['Old Bow', 'A'], ['Steel Pike', 'A']]);
  assert.deepEqual(told.comparedWith, ['A: Worn Knife; worn; Damage 8']);
});

test('two alike things beside each other are both read, and old details are not taken for new ones', async () => {
  const alike = await over(bag(3, 1), world({ things: grid([GEAR[0], GEAR[0], GEAR[1]]) })).run();
  assert.deepEqual(rowsIn(alike).map(({ name }) => name), ['Iron Axe', 'Iron Axe', 'Old Bow']);
  // The tip of the thing before stays for a while, and the next one comes late.
  const slow = await over(bag(3, 1), world({ things: grid(GEAR), late: 500, stays: 450 })).run();
  assert.deepEqual(rowsIn(slow).map(({ name }) => name), GEAR.map(([name]) => name));
  // A fixed panel that keeps the last thing says nothing about an empty place.
  const kept = await over(bag(3, 1), world({ things: grid([GEAR[0], null, GEAR[1]]), fixed: { x: 600, y: 300, keeps: true } })).run();
  assert.deepEqual(rowsIn(kept).map(({ name }) => name), ['Iron Axe', 'Old Bow']);
  assert.match(kept.nothingAt, /^2\. /);
});

test('a misread number is marked and not put right', async () => {
  const misread = (lines) => lines.flatMap((one) => one.text === '9' ? [{ ...one, times: 2 }, { ...one, text: '5', words: [{ ...one.words[0], text: '5' }], times: 2 }] : [one]);
  const told = await over(bag(3, 1), world({ things: grid(GEAR), misread })).run();
  assert.deepEqual(rowsIn(told).map(({ Damage }) => Damage), ['12', '9 (?)', '17']);
  assert.match(told.note, /not read clearly/);
});

test('a clock, a screen that never rests, and tips in windows of their own are no trouble', async () => {
  const clock = (time) => line('Time 12:' + String(10 + Math.floor(time / 1000) % 50), 700, 20);
  const told = await over(bag(3, 1), world({ things: grid(GEAR), still: [clock], restless: true })).run();
  assert.deepEqual(rowsIn(told).map(({ name, Damage }) => name + parseInt(Damage)), ['Iron Axe12', 'Old Bow9', 'Steel Pike17']);
  assert.doesNotMatch(JSON.stringify(told), /12:/);
  const tips = await over(bag(3, 1), world({ things: grid(GEAR.map((tip) => tip.map((text) => text.replace('|', ' ')))), tipWindow: true })).run();
  assert.deepEqual(rowsIn(tips).map(({ name, Weight }) => name + Weight), ['Iron Axe5', 'Old Bow2', 'Steel Pike7']);
  const blind = await over(bag(3, 1), world({ things: grid(GEAR.map((tip) => tip.map((text) => text.replace('|', ' ')))), reader: false })).run();
  assert.deepEqual(rowsIn(blind).map(({ name, Weight }) => name + Weight), ['Iron Axe5', 'Old Bow2', 'Steel Pike7']);
});

const SHOP = ['Desk Lamp', 'Floor Lamp', 'Wall Lamp', 'Clip Lamp', 'Cube Lamp', 'Moon Lamp', 'Star Lamp', 'Lava Lamp'].map((name, i) => ({ x: 100, y: 120 + i * 24, width: 500, height: 24, text: name + ' Price $' + (20 + i) }));

test('what is there already is read without moving the mouse', async () => {
  const from = world({ things: SHOP }), told = await over({ area: { x: 90, y: 110, toX: 620, toY: 330 } }, from).run();
  assert.deepEqual(rowsIn(told).map(({ name }) => name), SHOP.map(({ text }) => text));
  assert.equal(from.moves.length, 0);
  // The app says it all, so not even its picture is read.
  const controls = SHOP.map(({ x, y, width, height, text }) => ({ kind: 'item', name: text, x, y, width, height })), named = world({ things: SHOP, controls });
  await over({ ...{ area: { x: 90, y: 110, toX: 620, toY: 320 } }, columns: 1, rows: 8 }, named).run();
  assert.deepEqual([named.moves.length, named.reads], [0, 0]);
  const never = world({ things: grid(GEAR) });
  await over({ ...bag(3, 1), hover: false }, never).run();
  assert.equal(never.moves.length, 0);
});

test('tiles of several lines are found in an area, and headings name the columns of a list', async () => {
  const tiles = ['Red Chair', 'Blue Chair', 'Oak Table', 'Pine Shelf'].map((name, i) => ({ x: 100 + i % 2 * 300, y: 120 + Math.floor(i / 2) * 150, width: 200, height: 60, text: [name, 'Price: $' + (40 + i), ...(i === 2 ? ['Sold out'] : [])] }));
  const shop = await over({ area: { x: 80, y: 100, toX: 700, toY: 400 } }, world({ things: tiles })).run();
  assert.deepEqual(rowsIn(shop).map(({ name, Price, marks }) => [name, Price, marks]), [['Red Chair', '$40', ''], ['Blue Chair', '$41', ''], ['Oak Table', '$42', 'sold out'], ['Pine Shelf', '$43', '']]);
  const files = [['Plan', '12 KB', '3'], ['Notes', '40 KB', '8'], ['Budget', '7 KB', '5']].flatMap((row, i) => row.map((text, k) => line(text, 100 + k * 200, 150 + i * 30)));
  const list = await over({ area: { x: 90, y: 145, toX: 700, toY: 235 }, columns: 1, rows: 3 }, world({ still: [line('Name', 100, 122), line('Size', 300, 122), line('Pages', 500, 122), ...files] })).run();
  assert.deepEqual(rowsIn(list).map(({ name, Size, Pages }) => [name, Size, Pages]), [['Plan', '12 KB', '3'], ['Notes', '40 KB', '8'], ['Budget', '7 KB', '5']]);
});

test('a list is followed down to its end, and nothing is in the table twice', async () => {
  const things = Array.from({ length: 30 }, (_, i) => ({ x: 100, y: 120 + i * 40, width: 400, height: 40, text: 'Flight ' + String.fromCharCode(65 + i % 26) + (i > 25 ? 'x' : 'q') + ' Price $' + (100 + i) }));
  const from = world({ things }), controls = (offset) => things.map(({ x, y, width, height, text }) => ({ kind: 'item', name: text, x, y: y - offset, width, height, hidden: y - offset < 100 || y - offset + height > 900 }));
  const told = await over({ area: { x: 90, y: 100, toX: 600, toY: 900 }, scroll: true, most: 40 }, Object.assign(from, { controls: async () => ({ controls: controls(from.offset), rest: [], text: '' }) })).run();
  assert.equal(told.read, 30);
  assert.deepEqual(rowsIn(told).map(({ name }) => name), things.map(({ text }) => text));
  assert.ok(from.scrolls > 1 && from.scrolls < 6);
  const some = world({ things }), few = await over({ area: { x: 90, y: 100, toX: 600, toY: 900 }, scroll: true, most: 10 }, some).run();
  assert.deepEqual([few.read, some.scrolls], [10, 0]);
  assert.match(few.note, /more in view/);
});

test('it stops at once when the user moves the mouse, and goes on with the rest', async () => {
  let moved = false;
  const from = world({ things: grid(GEAR), on: { time: (state) => { if (!moved && state.moves.length === 3) { moved = true; state.user = state.time; } } } });
  const look = over(bag(3, 1), from), told = await look.run();
  assert.deepEqual([told.read, told.left, rowsIn(told).map(({ name }) => name)], [1, 2, ['Iron Axe']]);
  assert.match(told.stopped, /user took the mouse/);
  assert.equal(from.moves.length, 3, 'Not one move after it');
  from.time += 5000;
  const rest = await look.run();
  assert.deepEqual([rest.read, rest.left, rest.stopped, rowsIn(rest).map(({ name }) => name)], [3, undefined, undefined, GEAR.map(([name]) => name)]);
});

test('a stop and another window end it, and what has moved is not gone on with', async () => {
  const stop = new AbortController(), from = world({ things: grid(GEAR), on: { time: (state) => { if (state.moves.length === 3) stop.abort(); } } });
  const told = await over(bag(3, 1), from).run(stop.signal);
  assert.deepEqual([told.read, told.left, from.moves.length], [1, 2, 3]);
  const other = world({ things: grid(GEAR), on: { time: (state) => { if (state.moves.length === 2) state.front = '8'; } } }), look = over(bag(3, 1), other), gone = await look.run();
  assert.match(gone.stopped, /Another window/);
  assert.equal(other.moves.length, 2);
  assert.match((await look.run()).stopped, /Another window/);
  assert.equal(other.moves.length, 2);
  other.moves.length = 0;
  Object.assign(other, { front: '7', bounds: { ...bounds, x: 50 } });
  assert.match((await look.run()).stopped, /moved or changed/);
});

test('where nothing ever comes up, it does not try all of them', async () => {
  const from = world({ things: grid(Array(12).fill(null)) }), told = await over(bag(4, 3), from).run();
  assert.ok(from.moves.length < 9);
  assert.match(told.note, /brought up nothing/);
  const all = world({ things: grid(Array(12).fill(null)) });
  await over({ ...bag(4, 3), hover: true }, all).run();
  assert.ok(all.moves.length >= 12);
});

test('an input that makes no sense is refused before anything moves', () => {
  for (const input of [{}, { places: [{ x: 1, y: 1 }], area: bag(1, 1).area }, { area: bag(1, 1).area, columns: 3 }, { ...bag(7, 7) }, { places: [{ x: 1, y: 1 }], scroll: true }]) assert.throws(() => over(input, world()), Error);
});

test('twenty things take few seconds and a short answer', async () => {
  const tips = Array.from({ length: 20 }, (_, i) => ['Item ' + String.fromCharCode(65 + i) + 'x', 'Damage|' + (i + 10), 'Weight|' + (i % 7 + 1), 'Value|' + i * 15, 'Two hands']), from = world({ things: grid(tips, { columns: 5 }) });
  const told = await over(bag(5, 4), from).run();
  assert.equal(told.read, 20);
  assert.ok(from.time < 25_000, from.time + ' ms');
  assert.ok(JSON.stringify(told).length / 4 < 450, JSON.stringify(told).length + ' letters');
});

test('single places work like a grid, and a stop can come before anything was read', async () => {
  const from = world({ things: grid(GEAR) }), told = await over({ places: [{ x: 130, y: 150 }, { x: 250, y: 150 }] }, from).run();
  assert.deepEqual(rowsIn(told).map(({ name }) => name), ['Iron Axe', 'Steel Pike']);
  const look = over(bag(3, 1), from), early = await look.run(AbortSignal.abort());
  assert.deepEqual([early.read, early.of, !!early.stopped], [0, 0, true]);
  assert.equal((await look.run()).read, 3);
});

test('labels that only resemble each other stay apart, and unsure numbers are never told as the same everywhere', async () => {
  const told = await over(bag(3, 1), world({ things: grid([['Gun Aa', 'Range|5', 'Crew|1O4'], ['Gun Bb', 'Rage|5', 'Crew|1O4'], ['Gun Cc', 'Range|6', 'Crew|1O4']]) })).run();
  assert.deepEqual(rowsIn(told).map(({ Range }) => Range), ['5', '', '6']);
  assert.match(told.table, /Rage 5/);
  assert.equal(told.sameEverywhere, undefined);
  assert.equal(told.table.match(/\(\?\)/g).length, 3);
});

test('an app that fails says why, and keeps what was read', async () => {
  const from = world({ things: grid(GEAR) }), { words } = from;
  from.words = async () => { if (from.moves.length > 2) throw new Error('The window is still being read.'); return words(); };
  const told = await over(bag(3, 1), from).run();
  assert.deepEqual([told.read, told.left], [1, 2]);
  assert.match(told.stopped, /still being read/);
  await assert.rejects(over(bag(3, 1), { ...world(), controls: async () => { throw new Error('No window.'); } }).run(), /No window/);
});

const SIDE = { x: 600, y: 300 };
test('a panel that shows one of the things from the beginning is told apart, with the lines that do not change', async () => {
  const things = grid(GEAR);
  // It keeps what was last under the mouse.
  const keeps = await over(bag(3, 1), world({ things, fixed: { ...SIDE, keeps: true }, back: things[0] })).run();
  assert.deepEqual(rowsIn(keeps).map(({ name, Damage, Weight }) => [name, Damage, Weight]), [['Iron Axe', '12', '5'], ['Old Bow', '9', '2'], ['Steel Pike', '17', '7']]);
  assert.equal(keeps.sameEverywhere, 'Two hands');
  const empty = grid([GEAR[0], null, GEAR[1], GEAR[1]]), some = await over(bag(4, 1), world({ things: empty, fixed: { ...SIDE, keeps: true }, back: empty[0] })).run();
  assert.deepEqual(rowsIn(some).map(({ name }) => name), ['Iron Axe', 'Old Bow', 'Old Bow']);
  assert.match(some.nothingAt, /^2\. /);
  // It goes back to the first one without the mouse, so an empty place cannot be told from that one.
  const turns = await over(bag(4, 1), world({ things: empty, fixed: SIDE, back: empty[0] })).run();
  assert.deepEqual(rowsIn(turns).map(({ name, more }) => name), ['Old Bow', 'Old Bow']);
  assert.match(turns.note, /Without the mouse a panel says: Iron Axe; .*belong.* to 1, 2,/);
});

test('counters that go on beside each other are no panel', async () => {
  const count = (time) => line('Health ' + (900 - Math.floor(time / 700)), 700, 20), more = (time) => line('Energy ' + (100 + Math.floor(time / 500)), 700, 42);
  const told = await over(bag(3, 1), world({ things: grid([GEAR[0], null, GEAR[1]]), still: [count, more] })).run();
  assert.deepEqual(rowsIn(told).map(({ name }) => name), ['Iron Axe', 'Old Bow']);
  assert.doesNotMatch(told.table, /Health|Energy/);
});

const letter = (i) => String.fromCharCode(65 + Math.floor(i / 26)) + String.fromCharCode(65 + i % 26);
const filled = (count, blank = 0) => grid(Array.from({ length: count + blank }, (_, i) => i < count ? { tip: ['Gem ' + letter(i) + 'k', 'Power|' + (i + 10)], look: { color: colors(i) } } : { tip: null, look: {} }));
test('a grid of pictures is followed down, also when it stops between two rows', async () => {
  for (const step of [60, 90, 25]) {
    const from = world({ things: filled(28), view: 300, step }), told = await over({ ...bag(4, 3), scroll: true }, from).run();
    assert.deepEqual(rowsIn(told).map(({ name }) => name), Array.from({ length: 28 }, (_, i) => 'Gem ' + letter(i) + 'k'), 'step ' + step);
    assert.equal(told.note, undefined);
  }
});

test('scrolling ends where only empty places come, and where nobody can tell what is new', async () => {
  const from = world({ things: filled(13, 19), view: 300, step: 60 }), told = await over({ ...bag(4, 3), scroll: true }, from).run();
  assert.equal(rowsIn(told).length, 13);
  assert.match(told.note, /look like the empty ones/);
  assert.ok(told.of < 21, String(told.of));
  // It jumps past everything that was in view.
  const far = await over({ ...bag(4, 3), scroll: true }, world({ things: filled(36), view: 300, step: 240 })).run();
  assert.equal(far.of, 12);
  assert.match(far.note, /nobody can tell which/);
  const blind = await over({ ...bag(4, 3), scroll: true }, Object.assign(world({ things: filled(28), view: 300 }), { pictures: undefined })).run();
  assert.deepEqual([blind.of, /could not be followed/.test(blind.note)], [12, true]);
});

test('what looks different from the others is told by what can be seen, and nothing else', async () => {
  const things = filled(12);
  things[1].look.frame = [230, 180, 40];
  things[6].look.dull = true;
  things[8].look.sign = true;
  const told = await over(bag(4, 3), world({ things })).run(), looks = rowsIn(told).map((row) => row['looks different']);
  assert.deepEqual(looks, ['', 'gold frame', '', '', '', '', 'without color', '', 'sign in the upper right corner', '', '', '']);
  assert.match(told.note, /What it means is not known/);
  const plain = await over(bag(4, 3), world({ things: filled(9, 3) })).run();
  assert.doesNotMatch(plain.table, /looks different/, 'Empty places and other pictures are nothing special');
  assert.deepEqual(differences([{ picture: null }, {}]), [[], []]);
});

test('pictures that are found in an area are followed down too, without a grid', async () => {
  const from = world({ things: filled(20), view: 300, step: 90 });
  from.things = async (area) => filled(20).map((one) => ({ x: one.x, y: one.y - from.offset, width: one.width, height: one.height })).filter((one) => one.y >= area.y - 1 && one.y + one.height <= area.y + area.height + 1);
  const told = await over({ area: bag(4, 3).area, scroll: true }, from).run();
  assert.deepEqual(rowsIn(told).map(({ name }) => name), Array.from({ length: 20 }, (_, i) => 'Gem ' + letter(i) + 'k'));
});

test('a stop at any moment of scrolling loses nothing and doubles nothing', async () => {
  const names = Array.from({ length: 20 }, (_, i) => 'Gem ' + letter(i) + 'k'), lines = Array.from({ length: 20 }, (_, i) => ({ x: 100, y: 120 + i * 24, width: 500, height: 24, text: 'Flight ' + letter(i) + ' Price $' + (100 + i) }));
  for (const [input, things, all] of [[{ ...bag(4, 3), scroll: true }, filled(20), names], [{ area: { x: 90, y: 110, toX: 620, toY: 300 }, scroll: true }, lines, lines.map(({ text }) => text)]]) for (let after = 0; after < 700; after += 90) {
    let since = null, moved = false;
    const from = world({ things, view: 300, step: 60, on: { time: (state) => { if (state.scrolls && since === null) since = state.time; if (!moved && since !== null && state.time - since >= after) { moved = true; state.user = state.time; } } } });
    const look = over(input, from), told = await look.run();
    assert.match(told.stopped, /user took the mouse/, String(after));
    from.time += 5000;
    const rest = await look.run();
    assert.equal(rest.stopped, undefined);
    assert.deepEqual(rowsIn(rest).map(({ name }) => name), all, 'after ' + after);
  }
});
