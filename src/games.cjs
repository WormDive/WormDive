const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { z } = require('zod');
const { authors } = require('./authors.cjs');
const { TrainingThread, readModel, playFields, screenGame, checkMoves, KEYS, BUTTONS, MAX_MOUSE, actionOf, actionName, mixedMoves, moveLabel, formOf, gapOf, closestMove, refitState, stateFromModel } = require('./trainer.cjs');
const { whatItSays } = require('./round-words.cjs');
const { GameReader, readAlong, endsFrom, numbersFrom, phrasesFrom, gainsOf, valuesAt, resultOf, pointsAmong } = require('./game-words.cjs');

const RATE = 30, BAD_SECONDS = 1.2, KEPT = 3, MINUTES = 20, SHARED = 'wormdive-game', MOST = 2 * 1024 * 1024;
// The keys most games use. They are only watched while the game is in front, and only while the person records.
// Escape stops WormDive, so it is not among them.
const WATCHED = ['Left', 'Right', 'Up', 'Down', 'W', 'A', 'S', 'D', 'Space', 'Return', 'ShiftKey', 'ControlKey', 'Tab', 'Q', 'E', 'R', 'F', 'Z', 'X', 'C', 'V', 'J', 'K', 'L', 'I', 'O', 'N', 'M', 'D1', 'D2', 'D3', 'D4'];
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const plain = (text) => String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const visible = (most) => z.string().trim().min(1).max(most).regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u, 'Hidden characters are not allowed.');
const restarts = z.union([
  z.strictObject({ keys: z.array(z.string().refine((key) => KEYS.has(key))).min(1).max(4) }),
  z.strictObject({ click: z.strictObject({ x: z.number().int().min(0).max(1000), y: z.number().int().min(0).max(1000) }) }),
]).nullable();
// The day a game was shared stands for its version.
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((text) => !Number.isNaN(Date.parse(text)));
// What people share. The net itself is checked by readModel: numbers, a list of allowed keys, and nothing else.
const shared = z.strictObject({
  format: z.literal(SHARED), version: z.literal(1), name: visible(60), app: visible(80), authors, made: day, score: z.number().min(0).max(1e6), minutes: z.number().min(0).max(1e6), restart: restarts, model: z.unknown(),
});

function readShared(text) {
  if (text.length > MOST) throw new Error('This file is too large for a trained game.');
  let file;
  try { file = shared.parse(JSON.parse(text)); } catch { throw new Error('This is not a trained game of WormDive, or it needs a newer version.'); }
  readModel(file.model);
  if (file.restart?.keys) checkMoves([[], file.restart.keys]);
  return file;
}

// A grid that keeps the shape of the window, so that the cells are about square.
function gridFor({ width, height }) {
  const wide = width >= height, short = Math.max(12, Math.min(32, Math.round(32 * (wide ? height / width : width / height))));
  return wide ? { columns: 32, rows: short } : { columns: short, rows: 32 };
}

// A recording file. Each moment has a head and then its picture. The first files had nothing before the moments and 9 bytes as
// the head. WDPLAY2 added the mouse, which takes 16 bytes. WDPLAY3 is what is written now: the length of a description, then
// { columns, rows, keys, readings }, then moments as in WDPLAY2. So the words that were read, the keys, and the shape of the
// picture are always of the same recording as the moments. The name cannot be mistaken for a moment of the first files,
// because its second half would be a click far outside the game.
const HEAD = 9, MIXED_HEAD = 16, MAGIC = Buffer.from('WDPLAY2\0'), NEWEST = Buffer.from('WDPLAY3\0'), LAST_CLICK = 1 + 1000 * 1001 + 1000;
// In the ninth byte of a moment: a recording begins here, nobody looked at the mouse, and nobody can tell how far it moved.
const STARTS = 1, UNSEEN = 2, VAGUE = 4;
const anotherShape = (a, b) => a.columns !== b.columns || a.rows !== b.rows;
const clampMouse = (value) => Math.max(-MAX_MOUSE, Math.min(MAX_MOUSE, Math.round(Number(value) || 0)));
const motionKnown = (mouse) => Number.isFinite(mouse?.dx) && Number.isFinite(mouse?.dy);
function moment({ held, click, start, grid, mouse }, keys, version = 1) {
  const head = version === 2 ? MIXED_HEAD : HEAD, data = Buffer.alloc(head + grid.length);
  data.writeUInt32LE(held.reduce((mask, key) => keys.includes(key) ? (mask | 1 << keys.indexOf(key)) >>> 0 : mask, 0), 0);
  data.writeUInt32LE(click ? 1 + click.x * 1001 + click.y : 0, 4);
  data[8] = (start ? STARTS : 0) | (version !== 2 ? 0 : !mouse ? UNSEEN : motionKnown(mouse) ? 0 : VAGUE);
  if (version === 2) {
    data.writeInt16LE(start ? 0 : clampMouse(mouse?.dx), 9);
    data.writeInt16LE(start ? 0 : clampMouse(mouse?.dy), 11);
    data[13] = BUTTONS.reduce((bits, button, i) => bits | (mouse?.buttons?.includes(button) ? 1 << i : 0), 0);
    if (Number.isInteger(mouse?.x) && Number.isInteger(mouse?.y) && mouse.x >= 0 && mouse.x < 32 && mouse.y >= 0 && mouse.y < 32) { data[14] = mouse.x + 1; data[15] = mouse.y + 1; }
  }
  grid.copy(data, head);
  return data;
}

// Whether these bytes can be a moment at all. Damaged parts and pictures of another size nearly never can.
function sound(data, at, mixed) {
  if (data.readUInt32LE(at + 4) > LAST_CLICK || data[at + 8] > (mixed ? STARTS | UNSEEN | VAGUE : STARTS)) return false;
  return !mixed || Math.abs(data.readInt16LE(at + 9)) <= MAX_MOUSE && Math.abs(data.readInt16LE(at + 11)) <= MAX_MOUSE && data[at + 13] < 1 << BUTTONS.length && data[at + 14] <= 32 && data[at + 15] <= 32;
}

// What is in a recording file, of any version. cells: the size of its pictures, for files that do not say it.
// places: where each usable moment begins. damaged: something in it could not be understood.
function openPlay(data, cells) {
  const starts = (magic) => data.subarray(0, magic.length).equals(magic), newest = starts(NEWEST), mixed = newest || starts(MAGIC);
  let about = null, at = mixed ? MAGIC.length : 0, damaged = false;
  if (newest) try {
    const length = data.readUInt32LE(at);
    about = JSON.parse(data.toString('utf8', at + 4, at + 4 + length));
    at += 4 + length;
    if (!(about.columns > 1 && about.columns <= 32 && about.rows > 1 && about.rows <= 32 && Array.isArray(about.keys) && Array.isArray(about.readings))) throw new Error('Not a description.');
    cells = about.columns * about.rows;
  } catch { return { head: MIXED_HEAD, cells, places: [], about: null, mixed, damaged: true }; }
  const head = mixed ? MIXED_HEAD : HEAD, size = head + cells, places = [], count = Math.floor((data.length - at) / size);
  // Single damaged moments are left out. When it is most of them, the file is something else.
  const where = new Map();
  for (let i = 0; i < count; i++) if (sound(data, at + i * size, mixed)) { where.set(i, places.length); places.push(at + i * size); } else damaged = true;
  if (places.length * 2 < count || !count && data.length > at) { places.length = 0; where.clear(); damaged = true; }
  return { head, cells, places, where, about, mixed, damaged };
}

// What was read belongs to a moment, so it moves with it, and goes with it.
const moveReadings = (readings, to) => readings.flatMap(({ at, lines }) => { const now = to(at); return now === undefined || now < 0 ? [] : [{ at: now, lines }]; });

function moments(data, size) {
  const { head, cells, places, mixed } = openPlay(data, size);
  return places.map((at, i) => {
    const click = data.readUInt32LE(at + 4) - 1;
    return { mask: data.readUInt32LE(at), click: click < 0 ? null : { x: Math.floor(click / 1001), y: click % 1001 }, start: !i || !!(data[at + 8] & STARTS) || at - places[i - 1] !== head + cells, grid: new Uint8Array(data.buffer, data.byteOffset + at + head, cells),
      ...(mixed && !(data[at + 8] & UNSEEN) && { mouse: { ...(data[at + 8] & VAGUE ? { dx: null, dy: null } : { dx: data.readInt16LE(at + 9), dy: data.readInt16LE(at + 11) }), buttons: BUTTONS.filter((_, k) => data[at + 13] & 1 << k), x: data[at + 14] - 1, y: data[at + 15] - 1 } }) };
  });
}

// The same keys, by the places they have in another list.
function movedMask(mask, from, to) {
  let moved = 0;
  from.forEach((key, i) => { const at = mask >>> i & 1 ? to.indexOf(key) : -1; if (at >= 0) moved = (moved | 1 << at) >>> 0; });
  return moved;
}

// A moment as it is written now. from, to: the key lists, when they are not the same.
function mixedPart(data, cells, from, to) {
  if (data.length !== MIXED_HEAD + cells && data.length !== HEAD + cells) throw new Error('A recorded moment has the wrong size.');
  const old = data.length === HEAD + cells, same = !from || from.every((key, i) => to[i] === key);
  if (!old && same) return data;
  // The first recordings did not look at the mouse. That is not the same as a mouse that lay still.
  const part = old ? Buffer.concat([data.subarray(0, HEAD), Buffer.alloc(MIXED_HEAD - HEAD), data.subarray(HEAD)]) : Buffer.from(data);
  if (old) part[8] |= UNSEEN;
  if (!same) part.writeUInt32LE(movedMask(part.readUInt32LE(0), from, to), 0);
  return part;
}

// Adds moments to a recording of any version and leaves out the oldest beyond most. keys: the list of the game, partKeys: the
// one the new moments were made with. readings: the words of the old file, if it does not hold them, and words: the new ones.
// unclear: the old file held something that is not in the new one, apart from a last moment that was cut off.
// was: { columns, rows } of an old file that does not say it. A recording with pictures of another shape cannot be added to.
function packMoments(before, parts, { columns, rows, keys, partKeys = keys, readings = [], words = [], most = Infinity, was = { columns, rows } }) {
  const cells = columns * rows, old = openPlay(before, was.columns * was.rows), fits = !anotherShape(old.about ?? was, { columns, rows }), places = fits ? old.places : [], had = places.length;
  const all = [...places.map((at) => mixedPart(before.subarray(at, at + old.head + cells), cells, old.about?.keys, keys)), ...parts.map((part) => mixedPart(part, cells, partKeys, keys))], gone = Math.max(0, all.length - most);
  // A moment that followed a damaged one does not go on from what is before it now.
  places.forEach((at, i) => { if (i && at - places[i - 1] !== old.head + cells && !(all[i][8] & STARTS)) { all[i] = Buffer.from(all[i]); all[i][8] |= STARTS; } });
  const kept = [...fits ? moveReadings(old.about?.readings ?? readings, (at) => old.where?.get(at)) : [], ...words.map(({ at, lines }) => ({ at: at + had, lines }))];
  const now = moveReadings(kept, (at) => at - gone).filter(({ at }) => at < all.length - gone), about = Buffer.from(JSON.stringify({ columns, rows, keys, readings: now })), length = Buffer.alloc(4);
  length.writeUInt32LE(about.length);
  return { data: Buffer.concat([NEWEST, length, about, ...all.slice(gone)]), readings: now, count: all.length - gone, unclear: before.length > 0 && (old.damaged || !fits) };
}

// The cursor is not part of the captured picture on Windows. Mark its cell when it is visible, using the same
// rule in native Play. Relative camera games normally hide it, so their observations are unchanged.
function pointerGrid(grid, mouse, columns, rows) {
  const out = Uint8Array.from(grid);
  if (mouse?.x >= 0 && mouse.x < columns && mouse.y >= 0 && mouse.y < rows) out[mouse.y * columns + mouse.x] ^= 128;
  return out;
}

// Something small that moves changes only a few cells, so an average would miss it.
const moved = (a, b) => { for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 10) return true; return false; };
const another = (a, b) => { let count = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 18) count++; return count > a.length * 0.03; };
const showsEnd = (grid, columns, { x, y, width, height, look, tolerance }) => {
  let far = 0;
  for (let r = 0, at = 0; r < height; r++) for (let c = 0; c < width; c++, at++) far += Math.abs(grid[(y + r) * columns + x + c] - look[at]);
  return far <= tolerance * look.length;
};
const apart = (a, b) => { let sum = 0; for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]); return sum / a.length; };
const keysOf = (mask, keys) => keys.filter((_, i) => mask >>> i & 1);

// What each moment is: 1 is play to copy, -1 the last moments before a loss, and 0 the end of a round itself or the key that
// starts the next one. Losses show what to avoid. Copying them would ruin everything else that was learned.
// again: the keys that start a round, as in moment(). isWon: whether the end at a place was a win, which is worth copying.
// clicked: a click starts a round, which is no click in the game.
function playParts(all, isEnd, again = 0, isWon = () => false, clicked = false) {
  const good = all.map(({ grid }, i) => isEnd?.(grid, i) ? 0 : 1);
  if (!isEnd) return good;
  const ends = good.map((playing) => !playing);
  for (let i = 1; i < all.length; i++) {
    if (ends[i] && !ends[i - 1] && !isWon(i)) for (let back = 1; back <= RATE * BAD_SECONDS && i - back >= 0 && !ends[i - back] && !all[i - back + 1].start; back++) if (good[i - back]) good[i - back] = -1;
    // The next round can begin on the screen before its key is seen, and the key is still down for a moment.
    if (!ends[i] && ends[i - 1]) {
      let last = i - 1;
      for (let next = i; next < all.length && !ends[next] && next - last < 9; next++) if (all[next].mask & again || clicked && (all[next].click || all[next].mouse?.buttons.includes('left'))) last = next;
      good.fill(0, i, last + 1);
    }
  }
  return good;
}

const NOTHING = 'No keys or mouse actions were recorded.';

// Which moves the person used. Rare ones, such as two keys that overlapped for a moment, become the closest common one.
function movesFrom(masks, keys, fixed) {
  let moves = fixed;
  if (!moves) {
    const counts = new Map();
    for (const mask of masks) counts.set(mask, (counts.get(mask) ?? 0) + 1);
    const fits = (mask) => { const names = keysOf(mask, keys); return names.length <= 4 && (names.length < 2 || !names.some((key) => ['Menu', 'ControlKey'].includes(key))); };
    const common = [...counts].filter(([mask, count]) => mask && count >= Math.max(4, masks.length * 0.004) && fits(mask)).sort((a, b) => b[1] - a[1]).slice(0, 11);
    if (!common.length) throw new Error(NOTHING);
    moves = [[], ...common.map(([mask]) => keysOf(mask, keys))];
  }
  const known = new Map();
  const closest = (mask) => {
    const held = keysOf(mask, keys);
    let best = 0, most = -Infinity;
    moves.forEach((move, i) => {
      const both = move.filter((key) => held.includes(key)).length, fit = 2 * both - move.length - held.length + (held.length ? 0 : 0.5);
      if (fit > most) { most = fit; best = i; }
    });
    return best;
  };
  return { moves, numbers: masks.map((mask) => { if (!known.has(mask)) known.set(mask, closest(mask)); return known.get(mask); }) };
}

// Mouse motion in a few sizes, so that small corrections and large turns are both moves of their own.
const SIZES = [2, 8, 24, 64, 160, 384, 512], MOVES = 32;
const quantize = (n) => { n = clampMouse(n); const size = Math.abs(n); return size < 2 ? 0 : Math.sign(n) * SIZES.reduce((a, b) => Math.abs(a - size) <= Math.abs(b - size) ? a : b); };
const hasMouse = ({ mouse }) => !!(mouse && (Math.abs(mouse.dx) + Math.abs(mouse.dy) > 2 || mouse.buttons?.length));

// What was done at each moment, as moves. A mouse that only trembles goes back and forth by a point. One that is moved very
// slowly goes the same way each time, and that counts.
function seenMoves(all, keys) {
  const slow = { dx: 0, dy: 0 };
  return all.map(({ mask, mouse, start }) => {
    if (start) slow.dx = slow.dy = 0;
    const by = (name) => {
      const value = mouse?.[name] || 0;
      if (Math.abs(value) !== 1) { slow[name] = 0; return quantize(value); }
      slow[name] = slow[name] * value < 0 ? value : slow[name] + value;
      if (Math.abs(slow[name]) < 3) return 0;
      slow[name] -= 2 * value;
      return 2 * value;
    };
    let held = keysOf(mask, keys).slice(0, 4);
    const dx = by('dx'), dy = by('dy'), buttons = BUTTONS.filter((button) => mouse?.buttons?.includes(button));
    if (held.length > 1 || dx || dy || buttons.length) held = held.filter((key) => key !== 'ControlKey' && key !== 'Menu');
    return dx || dy || buttons.length ? { keys: held, dx, dy, buttons } : held;
  });
}

// How often something was begun and how long it was held, in moments.
function useOf(moves, has) {
  let times = 0, held = 0, before = false;
  for (const move of moves) { const now = has(actionOf(move)); if (now) { held++; if (!before) times++; } before = now; }
  return { times, held };
}

// The shortest recording of the mouse that says anything, in moments.
const ENOUGH = 120;
// Whether the mouse belongs to the game. A click to bring the game to the front or a push of the mouse out of the way does not.
function usesMouse(moves) {
  if (moves.length < ENOUGH) return false;
  return BUTTONS.some((button) => useOf(moves, ({ buttons }) => buttons.includes(button)).times >= 3) || useOf(moves, ({ dx, dy }) => dx || dy).held >= Math.max(10, moves.length * 0.02);
}

// Keys and buttons that were touched by accident are left out, or practice would try them all the time.
function meantMoves(moves, kept = []) {
  const often = ({ times, held }, most) => times >= 3 || held >= most, old = kept.map(actionOf);
  const fine = { keys: (key) => often(useOf(moves, ({ keys }) => keys.includes(key)), Math.max(4, moves.length * 0.004)), buttons: (button) => often(useOf(moves, ({ buttons }) => buttons.includes(button)), moves.length * 0.05) };
  const known = { keys: new Map(), buttons: new Map() }, meant = (name) => (one) => { if (!known[name].has(one)) known[name].set(one, old.some((move) => move[name].includes(one)) || fine[name](one)); return known[name].get(one); };
  return moves.map((move) => {
    const { dx, dy, ...held } = actionOf(move), keys = held.keys.filter(meant('keys')), buttons = held.buttons.filter(meant('buttons'));
    return dx || dy || buttons.length ? { keys, dx, dy, buttons } : keys;
  });
}

// The moves that stand for everything that was done. Each next one is the one that makes the largest difference to how well
// the others are represented, so directions, sizes, keys, and buttons all get a place without listing every combination.
// kept: moves that stay where they are, in a game that was trained with them.
function coveringMoves(moves, kept) {
  const counts = new Map();
  for (const move of moves) { const name = actionName(move), one = counts.get(name) ?? { move, form: formOf(move), count: 0 }; one.count++; counts.set(name, one); }
  // What is done all the time may not crowd out what is done now and then.
  const seen = [...counts.values()].map((one) => ({ ...one, weight: Math.sqrt(one.count) })).sort((a, b) => b.count - a.count), likely = seen.slice(0, 300);
  const chosen = [...kept ?? [[]]], names = new Set(chosen.map(actionName)), far = seen.map(() => Infinity);
  const closer = (form) => seen.forEach((one, i) => { far[i] = Math.min(far[i], gapOf(one.form, form)); });
  const add = (one) => { chosen.push(one.move); names.add(actionName(one.move)); closer(one.form); };
  for (const move of chosen) closer(formOf(move));
  // Every key and button has to be there at least once. A click may be rare and still decide the game.
  for (const name of ['buttons', 'keys']) for (const part of new Set(seen.flatMap(({ move }) => actionOf(move)[name]))) {
    if (chosen.length < MOVES && !chosen.some((move) => actionOf(move)[name].includes(part))) add(seen.find(({ move }) => actionOf(move)[name].includes(part)));
  }
  // A trained game only gets more moves for something that makes a clear difference.
  const least = seen.reduce((sum, { weight }, i) => sum + weight * far[i], 0) * (kept ? 0.02 : 0.005);
  while (chosen.length < MOVES) {
    let best = null, most = least;
    for (const one of likely) {
      if (names.has(actionName(one.move))) continue;
      let gain = 0;
      for (let i = 0; i < seen.length; i++) { const gap = gapOf(seen[i].form, one.form); if (gap < far[i]) gain += (far[i] - gap) * seen[i].weight; }
      if (gain > most) { most = gain; best = one; }
    }
    if (!best) break;
    add(best);
  }
  if (chosen.length < 2) throw new Error(NOTHING);
  return checkMoves(chosen);
}

// The list of moves for a game. all: the moments that are worth copying. kept: the moves it was trained with, which stay in
// their places, and new ones come behind them.
function chooseMoves(all, keys, kept = null) {
  const watched = all.filter(({ mouse }) => motionKnown(mouse)), moves = seenMoves(watched, keys);
  if (kept && mixedMoves(kept) || usesMouse(moves)) return watched.length < ENOUGH ? kept : coveringMoves(meantMoves(moves, kept ?? []), kept);
  const masks = all.map(({ mask }) => mask);
  if (!kept) return movesFrom(masks, keys).moves;
  const names = new Set(kept.map(actionName)), held = new Set(kept.flat()), counts = new Map();
  for (const mask of masks) counts.set(mask, (counts.get(mask) ?? 0) + 1);
  const more = [...counts].map(([mask, count]) => ({ move: keysOf(mask, keys), count })).filter(({ move, count }) => {
    if (move.length > 4 || move.length > 1 && move.some((key) => ['Menu', 'ControlKey'].includes(key)) || names.has(actionName(move))) return false;
    // A key it does not know yet counts as soon as it would in a new game. The same keys held together have to matter more.
    return count >= (move.some((key) => !held.has(key)) ? Math.max(4, all.length * 0.004) : Math.max(RATE, all.length * 0.01));
  });
  return [...kept, ...more.sort((a, b) => b.count - a.count).slice(0, MOVES - kept.length).map(({ move }) => move)];
}

// The number of the move for each moment.
function numbersFor(all, keys, moves) {
  if (!mixedMoves(moves)) return movesFrom(all.map(({ mask }) => mask), keys, moves).numbers;
  const known = new Map();
  return seenMoves(all, keys).map((move) => { const name = actionName(move); if (!known.has(name)) known.set(name, closestMove(moves, move)); return known.get(name); });
}
function mixedActions(all, keys, fixed) { const moves = fixed ?? chooseMoves(all, keys); return { moves, numbers: numbersFor(all, keys, moves) }; }

// Training moves each picture a little to the side, because what to do rarely depends on the exact place. Where the mouse turns
// the view, the place is everything: what is in the middle is what gets hit. Only a pointer that wanders over the picture
// moves along with it and keeps its distance to the target.
function aimsByPlace(all) {
  const cells = new Map(), watched = all.filter(({ mouse }) => mouse);
  for (const { mouse: { x, y } } of watched) if (x >= 0) cells.set(y * 32 + x, (cells.get(y * 32 + x) ?? 0) + 1);
  const shown = [...cells.values()];
  return shown.reduce((sum, count) => sum + count, 0) < watched.length / 2 || Math.max(...shown) > watched.length * 0.6;
}

const maskOf = ({ restart, keys }) => (restart?.keys ?? []).filter((key) => keys.includes(key)).reduce((mask, key) => (mask | 1 << keys.indexOf(key)) >>> 0, 0);

const phrasesOf = (game) => (game.phrases ?? []).filter(({ result }) => result !== 'none');

// The recorded play as the trainer wants it, with the moves the person used. fixed: exactly these moves, or kept: these and what
// is missing in them. readings: the words that were seen in it.
function lessonFrom(all, game, { fixed, kept, readings = [] } = {}) {
  const over = game.over && { ...game.over, look: Buffer.from(game.over.look, 'base64') }, ends = endsFrom(readings, all, phrasesOf(game)), read = new Uint8Array(all.length);
  for (const { from, to, result } of ends) read.fill(result === 'won' ? 2 : 1, from, to);
  const shows = over || ends.length ? (grid, i) => read[i] > 0 || !!over && showsEnd(grid, game.columns, over) : null;
  // The picture can show the end a moment before the words are read.
  const isWon = (at) => { for (let i = at; i < Math.min(all.length, at + RATE * 2) && shows(all[i].grid, i); i++) if (read[i]) return read[i] === 2; return false; };
  const parts = playParts(all, shows, maskOf(game), isWon, !!game.restart?.click);
  // Before the first words were read nobody knows the score, and nothing would be wrong.
  const known = game.counts ? readings[0]?.at ?? all.length : 0, points = game.counts && gainsOf(readings.map(({ at, lines }) => ({ at, values: valuesAt(lines, game.counts) })).filter(({ values }) => values.length), all.length, game.counts).points;
  const moves = fixed ?? chooseMoves(all.filter((_, i) => parts[i] === 1), game.keys, kept), numbers = numbersFor(all, game.keys, moves), mixed = mixedMoves(moves);
  const samples = [];
  let last = -1;
  all.forEach(({ grid, start, mouse }, i) => {
    // Nobody knows what the mouse did in the first recordings, and “nothing” would be a wrong lesson.
    if (i < known || mixed && !mouse) return;
    // The first picture of the end belongs to the round: it shows what the loss or the win led to.
    const first = last !== i - 1 || i === known, won = !first && parts[i] === 0 && parts[i - 1] === 1 && !start && isWon(i), lost = !first && parts[i] === 0 && parts[i - 1] === -1 && !start;
    if (lost) samples.at(-1).lost = true;
    if (won) samples.at(-1).won = true;
    if (parts[i] || lost || won) last = i;
    if (last === i) samples.push({ grid: mixed ? pointerGrid(grid, mouse, game.columns, game.rows) : Uint8Array.from(grid), move: numbers[i], // The motion of a moment answers the picture before it. When nobody can tell it, that picture stays without an answer.
      start: first || start || mixed && !motionKnown(mouse) || !lost && !won && !parts[i - 1], good: parts[i] === 1, ...(points?.[i] && { points: points[i] }) });
  });
  return { moves, samples, settings: mixed && aimsByPlace(all) ? { shift: 0 } : {} };
}

// Pictures that stood still for a moment, which is how most games look when a round is over. The person picks the right one.
function stillPictures(all) {
  const found = [];
  for (let from = 0; from < all.length;) {
    let to = from + 1;
    while (to < all.length && !all[to].start && !moved(all[to].grid, all[from].grid)) to++;
    if (to - from >= RATE * 0.3) {
      // What was pressed to go on. The first press that was not already held when the picture came up.
      let restart = null, before = all[from].mask, clicked = !!all[from].click;
      for (let i = from + 1; i < Math.min(to + 2, all.length) && !restart; i++) {
        const fresh = (all[i].mask & ~before) >>> 0;
        if (fresh) restart = { mask: fresh };
        else if (all[i].click && !clicked) restart = { click: all[i].click };
        before &= all[i].mask;
        clicked &&= !!all[i].click;
      }
      const same = found.find(({ grid }) => !another(grid, all[from].grid));
      if (same) { same.times++; same.moments.push(from); same.restarts.push(restart); }
      else found.push({ grid: all[from].grid, times: 1, moments: [from], restarts: [restart] });
    }
    from = to;
  }
  return found.sort((a, b) => b.times - a.times).slice(0, 6);
}

// The part of the picture that says "over": what looks the same each time and different from the game being played.
function endOf(still, all, columns, rows) {
  const cells = columns * rows, ends = still.moments.map((at) => all[at].grid);
  const play = all.filter(({ grid }, i) => i % Math.ceil(all.length / 600) === 0 && another(grid, still.grid)).map(({ grid }) => grid);
  const worth = new Float64Array(cells);
  for (let i = 0; i < cells; i++) {
    const values = ends.map((grid) => grid[i]), steady = Math.max(...values) - Math.min(...values) <= 8;
    const differs = play.reduce((sum, grid) => sum + (Math.abs(grid[i] - still.grid[i]) > 18), 0) / (play.length || 1);
    worth[i] = steady && differs > 0.8 ? 1 : -0.35;
  }
  let best = { sum: 0 };
  for (let left = 0; left < columns; left++) {
    const line = new Float64Array(rows);
    for (let right = left; right < columns; right++) {
      let sum = 0, top = 0;
      for (let y = 0; y < rows; y++) {
        line[y] += worth[y * columns + right];
        if (sum <= 0) { sum = 0; top = y; }
        sum += line[y];
        if (sum > best.sum) best = { sum, x: left, y: top, width: right - left + 1, height: y - top + 1 };
      }
    }
  }
  const { x, y, width, height } = best.sum >= 3 ? best : { x: 0, y: 0, width: columns, height: rows };
  const cut = (grid) => { const part = new Uint8Array(width * height); for (let r = 0; r < height; r++) part.set(grid.subarray((y + r) * columns + x, (y + r) * columns + x + width), r * width); return part; };
  const look = cut(still.grid), nearest = play.reduce((least, grid) => Math.min(least, apart(cut(grid), look)), 255);
  if (nearest < 3) throw new Error('This picture looks too much like the game while it is played. Pick another one, or record a little more.');
  return { x, y, width, height, look, tolerance: Math.floor(Math.max(2, Math.min(14, nearest / 2))) };
}

// What was pressed to go on after the words of an end. The key that did it at most ends, and the one less used in play if several did.
function restartAfter(all, ends) {
  const counts = new Map(), used = (mask) => all.reduce((sum, moment) => sum + (moment.mask & mask ? 1 : 0), 0);
  for (const { from, to } of ends) {
    const names = new Set();
    for (let i = from + 9; i < Math.min(to + 2, all.length); i++) {
      const fresh = (all[i].mask & ~all[i - 1].mask) >>> 0;
      for (let bit = 0; bit < 32; bit++) if (fresh >>> bit & 1) names.add(JSON.stringify({ mask: 1 << bit >>> 0 }));
      if (all[i].click && !all[i - 1].click) names.add(JSON.stringify({ click: all[i].click }));
    }
    for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const best = [...counts].map(([name, count]) => ({ restart: JSON.parse(name), count })).sort((a, b) => b.count - a.count || used(a.restart.mask ?? 0) - used(b.restart.mask ?? 0))[0];
  return best?.restart ?? null;
}

// The picture of an end that was found by its words, if it looks the same each time. The helper sees it at once, and others who get the game need no words.
function lookOf(all, ends, columns, rows) {
  const shown = ends.filter(({ result, from, to }) => result === 'lost' && to - from > 6), at = shown.map(({ from, to }) => Math.floor((from + to) / 2));
  if (!at.length) return null;
  const inEnd = new Uint8Array(all.length);
  for (const { from, to } of ends) inEnd.fill(1, Math.max(0, from - 6), to + 6);
  try {
    const over = endOf({ grid: all[at[0]].grid, moments: at }, all, columns, rows);
    if (over.width === columns && over.height === rows) return null;
    return at.every((i) => showsEnd(all[i].grid, columns, over)) && !all.some(({ grid }, i) => !inEnd[i] && showsEnd(grid, columns, over)) ? over : null;
  } catch { return null; }
}

const UNTRAINED = 'This game was shared by someone else. Record your own play to train it further.';

// Everything that belongs to one version of a trained game. A net only fits the moves it was trained with, and a training only
// fits its own net, so they are kept and brought back together. full: nothing is missing in it, as in those of older versions.
const VERSIONED = ['model', 'state', 'moves', 'score', 'unit', 'lasts', 'random', 'history', 'mastered', 'practiced', 'copied', 'over', 'restart', 'end', 'pictured', 'columns', 'rows'];
function versionOf(game) {
  const kept = { full: true };
  for (const name of VERSIONED) if (game[name] !== undefined) kept[name] = game[name];
  // The nets make a file large. These two can be done without: one follows the live net closely, the other was already surpassed.
  if (kept.state) kept.state = { ...kept.state, judge: null, guide: kept.state.best && kept.state.guideScored ? null : kept.state.guide };
  return kept;
}
const withVersion = (game, version) => [...(game.versions ?? []), version].slice(-KEPT);

// The best version has to show anew how good it is, because it is measured in something else from now on.
const unscored = (state) => state?.best ? { ...state, guide: state.best.net, guideScored: false, best: null } : state;

// Games WormDive learned to play, by watching the person and by practice, or that somebody else shared.
const sameNumber = (a, b) => Math.abs(a.box.y - b.box.y) < 0.05 && a.box.x < b.box.x + b.box.width && a.box.x + a.box.width > b.box.x;

class Games {
  constructor({ folder, controller, store, onChange = () => {} }) {
    Object.assign(this, { folder, controller, store, onChange, running: null });
    this.items = new Map();
    let names = [];
    try { names = fs.readdirSync(folder).filter((name) => /^[a-z0-9-]{1,60}\.json$/.test(name)); } catch { /* No games yet. */ }
    for (const name of names) try {
      const game = JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'));
      if (game.id + '.json' !== name || typeof game.name !== 'string' || typeof game.app !== 'string') continue;
      if (game.model) readModel(game.model);
      this.items.set(game.id, game);
    } catch { /* A damaged file is left alone. */ }
  }

  get native() { return this.controller.native; }
  file(id, kind = '.json') { return path.join(this.folder, id + kind); }

  get(id) {
    const game = this.items.get(id);
    if (!game) throw new Error('WormDive no longer has that game.');
    return game;
  }

  // The file is there as a whole or as it was before, also when the PC loses power in between.
  async write(file, data) {
    await fs.promises.mkdir(this.folder, { recursive: true });
    const handle = await fs.promises.open(file + '.tmp', 'w', 0o600);
    try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
    await fs.promises.rename(file + '.tmp', file);
  }

  // One after the other, because practice also saves while it goes on, and two at once would mix in the same file.
  save(game) {
    const now = (this.saving ?? Promise.resolve()).then(async () => {
      await this.write(this.file(game.id), JSON.stringify(game));
      this.items.set(game.id, game);
      this.onChange();
    });
    this.saving = now.catch(() => {});
    return now;
  }

  // A name that is free, also on the disk: a file that this version cannot read may be a game of a newer one.
  freeId(name) {
    const base = plain(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'game';
    let id = base;
    for (let n = 2; this.items.has(id) || fs.existsSync(this.file(id)); n++) id = base + '-' + n;
    return id;
  }

  view() {
    const mine = [...this.items.values()];
    return {
      running: this.running && { id: this.running.id, what: this.running.what, note: this.running.note, progress: this.running.progress },
      games: mine.map(({ id, name, app, authors = [], made = '', from, score, random, mastered = false, recorded = 0, practiced = 0, history = [], stills = [], end, vague = false, model, moves, versions = [], restart, phrases = [], numbers = [], counts, unit, lasts }) => ({
        id, name, app, authors, made, from, score, unit: unit ?? 'seconds', lasts, random,
        phrases: phrases.map(({ text, times, result }) => ({ text, times, result })), numbers: numbers.map(({ label, values, box, steady, way }) => ({ label, values, box, steady, way })), counts: counts ? { which: numbers.findIndex((number) => sameNumber(number, counts)), better: counts.better, label: counts.label } : null, mastered, recorded, practiced, history, versions: versions.map(({ score }) => ({ score })), ready: !!model, moves: moves?.map(moveLabel),
        end, vague, canPractice: !!model && !!end && !!restart, stills: stills.map(({ picture, times, columns, rows }) => ({ picture, times, columns, rows })),
      })),
      shared: this.store?.view(mine) ?? { games: [], error: '' },
    };
  }

  // The windows a person may choose from.
  async windows() {
    const { matches = [] } = await this.found(), own = this.controller.protectedWindows?.() ?? [];
    return matches.filter(({ handle, title, owner, minimized }) => title && !owner && !minimized && !own.includes(handle)).map(({ handle, title, app }) => ({ handle, title, app }));
  }

  async found() {
    const list = await this.native.request('findWindows', { query: '' });
    return Array.isArray(list) ? { matches: list } : list;
  }

  async add({ handle, name }) {
    const window = (await this.found()).matches.find((entry) => entry.handle === handle);
    if (!window) throw new Error('That window was closed. Choose the game again.');
    const game = { id: this.freeId(name), name: visible(60).parse(name), app: window.app, title: window.title, from: 'you', keys: WATCHED, added: new Date().toISOString() };
    await this.save(game);
    return game;
  }

  // The window of a game that is open now. In a browser many pages share one app, so the title has to fit as well.
  async window(game) {
    const { matches } = await this.found(), own = this.controller.protectedWindows?.() ?? [], name = plain(game.name);
    const open = matches.filter(({ handle, title, owner }) => title && !owner && !own.includes(handle));
    const same = open.filter(({ app }) => plain(app) === plain(game.app));
    const browser = (await this.native.request('browsers').catch(() => []))?.some?.((entry) => plain(entry.name ?? entry) === plain(game.app));
    return same.find(({ title }) => title === game.title) ?? same.find(({ title }) => plain(title).includes(name)) ??
      (browser ? null : same[0]) ?? open.find(({ title }) => plain(title).includes(name)) ?? null;
  }

  // Runs one job with a session of its own, so that Stop, Escape, and the glow work as for every other task.
  async job(id, what, title, mode, work) {
    if (this.running) throw new Error('WormDive is still busy with a game. Stop that first.');
    if (this.controller.session || this.controller.waiting) throw new Error('WormDive is busy with a task. Stop it first.');
    const game = this.get(id), running = this.running = { id, what, note: '', progress: null };
    let session, release;
    try {
      if (mode) { session = this.controller.start('Games', title, mode, async () => {}); release = this.controller.reserveRealtime?.(session); }
      const signal = session?.abort.signal ?? (running.abort = new AbortController()).signal;
      this.onChange();
      return await work(game, { session, signal, running, tell: (note, progress) => { Object.assign(running, { note, ...(progress && { progress }) }); this.onChange(); } });
    } catch (error) {
      if (!(session ?? running)?.abort?.signal.aborted) throw error;
    } finally {
      release?.();
      this.running = null;
      if (session) this.controller.end(session, 'Finished', true);
      this.onChange();
    }
  }

  stop() {
    this.running?.abort?.abort();
    if (this.running && this.controller.session?.source === 'Games') this.controller.stop();
  }

  // Where the game is right now, in the form the helper wants.
  async place(game, session) {
    const window = await this.window(game);
    if (!window || window.minimized) throw new Error('The game “' + game.name + '” is not open.');
    return this.placeOf(window, session);
  }

  placeOf(window, session) {
    const { area } = window, middle = { x: area.x + area.width / 2, y: area.y + area.height / 2 };
    const inside = ({ bounds }) => middle.x >= bounds.x && middle.x < bounds.x + bounds.width && middle.y >= bounds.y && middle.y < bounds.y + bounds.height;
    const display = this.controller.displays.find(inside) ?? this.controller.displays.find(({ id }) => id === this.controller.display), { bounds } = display;
    const across = (value) => Math.max(0, Math.min(1000, Math.round((value - bounds.x) * 1000 / (bounds.width - 1)))), down = (value) => Math.max(0, Math.min(1000, Math.round((value - bounds.y) * 1000 / (bounds.height - 1))));
    return {
      window, size: { width: area.width, height: area.height }, fields: {
        generation: session.generation, foreground: window.handle, display: display.id, bounds, protectedWindows: this.controller.protectedWindows?.() ?? [],
        area: { x: across(area.x), y: down(area.y), toX: across(area.x + area.width - 1), toY: down(area.y + area.height - 1) },
      },
    };
  }

  // Watches the person play until they leave the game or press Stop.
  record(id) {
    return this.job(id, 'record', 'Watching you play ' + this.get(id).name, 'guide', async (game, { session, signal, tell }) => {
      const { window, size, fields } = await this.place(game, session);
      const shape = game.columns ? { columns: game.columns, rows: game.rows } : gridFor(size), cells = shape.columns * shape.rows;
      await this.controller.focusWindow(session, window, signal).catch(() => {});
      this.controller.require(session, signal);
      tell('Click the game and play.');
      const parts = [];
      let untold = 0, resting = 0, playing = false, stopped = false;
      const words = readAlong(this.native, window.handle, { at: () => playing ? parts.length : null, rests: () => resting > RATE * 0.6, done: () => stopped });
      let away = Date.now() + 15_000, began = null, last = 0, resumed = true, next = performance.now();
      const most = MINUTES * 60 * RATE;
      try { while (!signal.aborted && parts.length < most) {
        const seen = await this.native.request('glance', { ...fields, ...shape, keys: game.keys, clicks: true, mouseCapture: true });
        playing = !!seen.held;
        resting = seen.held?.length === 0 && !hasMouse(seen) ? resting + 1 : 0;
        if (seen.held) {
          began ??= Date.now();
          if (!motionKnown(seen.mouse)) untold++;
          away = Date.now() + 5000;
          parts.push(moment({ ...seen, start: resumed, grid: Buffer.from(seen.grid, 'base64') }, game.keys, 2));
          resumed = false;
          if (Date.now() - last > 1000) { last = Date.now(); tell('Watching. Switch to another window when you are done.', { seconds: Math.round(parts.length / RATE) }); }
        } else {
          resumed = true;
          if (Date.now() > away) break;
        }
        next = Math.max(next + 1000 / RATE, performance.now());
        await delay(Math.max(1, next - performance.now()), undefined, { signal }).catch(() => {});
      } } finally { stopped = true; }
      if (parts.length < RATE * 5) throw new Error('That was too short. Play for a minute or longer, with a few rounds that end.');
      // Each look without an answer counts, so a recording that only lacks a few is fine.
      game.vague = untold > parts.length / 2 || undefined;
      await this.keep(game, { parts, words: await words, window, shape });
    }).then(() => { const game = this.items.get(id); if (game?.recorded && (game.stills.length < 2 || game.end || phrasesOf(game).length)) return this.learn(id, (game.pictured ?? true) && game.over ? 'same' : game.stills.length && !phrasesOf(game).length ? 0 : null); });
  }

  // Adds what was recorded, and finds what may be the end of a round and the score in it.
  // keys: the list the moments were made with.
  async keep(game, { parts, words, window, shape, keys = game.keys }) {
    const { id } = game, file = this.file(id, '.play'), before = await this.recorded(id) ?? Buffer.alloc(0);
    // Keys are only added to the list of a game, so older moments keep their meaning.
    if (keys.some((key) => !game.keys.includes(key))) game.keys = [...new Set([...game.keys, ...keys])].slice(0, 32);
    const { data, readings, unclear } = packMoments(before, parts, { ...shape, keys: game.keys, partKeys: keys, readings: await this.readings(id), words, most: MINUTES * 60 * RATE, was: game.columns ? game : shape });
    // What could not be understood is not thrown away. It may be a recording of a newer version.
    if (unclear) await fs.promises.copyFile(file, await this.aside(id));
    await this.write(file, data);
    // Older versions kept the words in a file of their own.
    await fs.promises.rm(this.file(id, '.words'), { force: true });
    const seen = moments(data), stills = stillPictures(seen), numbers = numbersFrom(readings), chosen = game.phrases ?? [];
    // What the person said about words stays, however often they are found again.
    const phrases = phrasesFrom(readings, seen, { numbers, sense: this.controller.plan?.meaning?.sense }).map(({ at: _, sure, ...phrase }) => ({ ...phrase, result: chosen.find(({ text }) => text === phrase.text)?.result ?? (sure && !game.end ? phrase.result : 'none') }));
    for (const phrase of chosen) if (phrase.result !== 'none' && !phrases.some(({ text }) => text === phrase.text)) phrases.push(phrase);
    const same = game.counts && numbers.find((number) => sameNumber(number, game.counts));
    if (same) game.counts = { ...same, falls: undefined, better: game.counts.better };
    Object.assign(game, shape, {
      phrases, numbers: numbers.map(({ falls: _, ...number }) => number),
      title: window.title, recorded: Math.round(seen.length / RATE),
      stills: stills.map(({ grid, times }) => ({ picture: Buffer.from(grid).toString('base64'), times, ...shape })),
    });
    await this.save(game);
  }

  // The recording as it is on the disk, or null without one. One that only cannot be opened right now is not gone.
  async recorded(id) {
    try { return await fs.promises.readFile(this.file(id, '.play')); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }

  // A free name for a recording that is put aside.
  async aside(id) {
    for (let n = 1; ; n++) { const file = this.file(id, '.play.old' + n); if (!fs.existsSync(file)) return file; }
  }

  // Everything that was ever recorded of a game.
  async forget(id) {
    const names = await fs.promises.readdir(this.folder).catch(() => []);
    await Promise.all(names.filter((name) => name.startsWith(id + '.play') || name === id + '.words').map((name) => fs.promises.rm(path.join(this.folder, name), { force: true })));
  }

  // The moments of a recording of any version, and the words that were read in it. Null without a recording.
  async recording(game) {
    const data = await this.recorded(game.id);
    if (!data?.length) return null;
    const { about, where } = openPlay(data, game.columns * game.rows), all = moments(data, game.columns * game.rows);
    if (about && anotherShape(about, game)) return null;
    if (about && about.keys.some((key, i) => game.keys[i] !== key)) for (const one of all) one.mask = movedMask(one.mask, about.keys, game.keys);
    return { all, readings: moveReadings(about?.readings ?? await this.readings(game.id), (at) => where?.get(at)) };
  }

  // The words that were seen in a recording of an older version, which are in a file of their own.
  async readings(id) {
    try { const list = JSON.parse(await fs.promises.readFile(this.file(id, '.words'), 'utf8')); return Array.isArray(list) ? list : []; } catch { return []; }
  }

  // Which number is the score: the place of it in the list, or null for none. better: 'more' or 'less'.
  async count(id, which, better = 'more') {
    if (this.running?.id === id) throw new Error('Stop the game first.');
    const game = this.get(id), number = which === null ? null : game.numbers?.[which];
    if (number === undefined) throw new Error('That number is gone. Record a little more.');
    const before = game.counts ?? null, counts = number && { ...number, better };
    if (before && counts && before.better === better && sameNumber(before, counts)) return;
    if (!before && !counts) return;
    // Points and seconds cannot be compared, so the best version has to show anew how good it is.
    if (game.score !== undefined) game.versions = withVersion(game, versionOf(game));
    game.state = unscored(game.state);
    await this.save(Object.assign(game, { counts, unit: counts ? 'points' : undefined, score: undefined, random: undefined, lasts: undefined, history: [], mastered: false }));
  }

  // Copies the way the person played. still: the number of the picture that shows the end of a round, 'same' for the one
  // chosen before, or null. results: 'lost', 'won', or 'none' for each of the words that were found, if the person chose.
  learn(id, still, results) {
    return this.job(id, 'learn', '', null, (game, { signal, tell }) => this.teach(game, { still, results, signal, tell }));
  }

  async teach(known, { still, results, signal, tell = () => {} }) {
    // Nothing changes in the game before all of it was learned.
    const game = { ...known };
    if (!game.columns) throw new Error('Let WormDive watch you play first.');
    tell('Learning from what it saw.');
    const { columns, rows } = game, { all, readings } = await this.recording(game) ?? { all: [] };
    if (!all.length) throw new Error('The recording cannot be read. Let WormDive watch you play again.');
    const stills = stillPictures(all);
    if (results) game.phrases = (game.phrases ?? []).map((phrase, i) => ({ ...phrase, result: results[i] ?? 'none' }));
    const phrases = phrasesOf(game), ends = endsFrom(readings, all, phrases);
    let over = null;
    // Games from before there were words had only pictures.
    game.pictured = still !== null;
    if (still === 'same') {
      const old = { ...game.over, look: Buffer.from(game.over.look, 'base64') };
      still = stills.findIndex(({ grid }) => showsEnd(grid, columns, old));
    }
    // The end is not in the recording any more, and another picture would be the wrong end. What was known of it stays.
    if (still === -1) game.end = true;
    else if (still !== null) {
      const chosen = stills[still];
      if (!chosen) throw new Error('That picture is gone. Record a little more.');
      over = endOf(chosen, all, columns, rows);
      game.over = { ...over, look: Buffer.from(over.look).toString('base64') };
      const counts = new Map();
      for (const restart of chosen.restarts.filter(Boolean)) { const name = JSON.stringify(restart.mask ? { keys: keysOf(restart.mask, game.keys).slice(0, 1) } : { click: restart.click }); counts.set(name, (counts.get(name) ?? 0) + 1); }
      game.restart = counts.size ? JSON.parse([...counts].sort((a, b) => b[1] - a[1])[0][0]) : null;
      game.end = true;
    } else if (phrases.length) {
      const look = lookOf(all, ends, columns, rows), restart = restartAfter(all, ends);
      game.over = look && { ...look, look: Buffer.from(look.look).toString('base64') };
      game.restart = restart?.mask ? { keys: keysOf(restart.mask, game.keys) } : restart ?? game.restart ?? null;
      game.end = true;
    } else Object.assign(game, { over: null, restart: null, end: false });
    // A training goes on with the moves it has, and gets those it does not have yet. They need not be the moves of the model:
    // that one may be an earlier version, or from somebody else.
    const trained = game.practiced && game.state && !anotherShape(game.state, game) ? game.state : null;
    let lesson;
    try { lesson = lessonFrom(all, game, { kept: trained?.moves, readings }); }
    catch (error) { throw error.message === NOTHING && game.vague ? new Error('WormDive could not tell how the mouse moved, and no keys were pressed. So there is nothing to learn from yet.') : error; }
    const { moves, samples, settings } = lesson, state = trained && refitState(trained, moves);
    if (state !== trained) game.versions = withVersion(game, versionOf(known));
    const thread = new TrainingThread();
    try {
      if (trained) await thread.resume({ ...state, over: game.over, settings: { ...state.settings, ...settings } });
      else await thread.create({ columns, rows, frames: 2, rate: RATE, moves, over: game.over, settings, seed: 1 + Math.floor(Math.random() * 1e6) });
      const result = await thread.imitate(samples, {
        signal, onProgress: ({ epoch, epochs }) => tell('Learning from what it saw.', { share: epoch / epochs }),
      });
      const had = !game.practiced ? null : anotherShape(game.model, game) ? game.model : { ...game.model, over: game.over };
      Object.assign(game, { moves, state: await thread.state(), copied: { right: result.accuracy, guess: result.commonest }, from: game.from === 'self' ? 'self' : 'you' });
      // A version that practiced is better than a new copy, until practice shows otherwise.
      game.model = had ?? await thread.model();
      await this.save(Object.assign(known, game));
    } finally { thread.close(); }
  }

  // ---- Learning from its own rounds, without anybody asking for it ----

  shapeFor(window, session) {
    const { size, fields } = this.placeOf(window, session), shape = gridFor(size);
    return { shape, fields: { ...fields, ...shape }, moment: (seen, start, keys) => moment({ ...seen, start, grid: Buffer.from(seen.grid, 'base64') }, keys, 2) };
  }

  // ends: the moments at which a round was over. The rest is found as in a recording of the person, only that nobody has to choose.
  // Null when it cannot be learned: nothing shows the end, or nobody saw how the next round begins.
  async fromPlay({ window, shape, keys, parts, ends, words, restart, had }) {
    let game = had;
    if (!game) {
      const name = String(window.title || window.app).replace(/\s+/g, ' ').trim().slice(0, 60) || 'Game';
      game = { id: this.freeId(name), name, app: window.app, title: window.title, from: 'self', keys, added: new Date().toISOString() };
    }
    try { return await this.learnFrom(game, { parts, words, window, shape, ends, restart, keys }); }
    catch (error) { if (!had) await this.remove(game.id).catch(() => {}); throw error; }
  }

  async learnFrom(game, { parts, words, window, shape, ends, restart, keys }) {
    await this.keep(game, { parts, words, window, shape, keys });
    const { all } = await this.recording(game), after = ends.map((at) => at + all.length - parts.length), sense = this.controller.plan?.meaning?.sense;
    // What was on the screen when the play noticed the end. That can be a while after the round was really over.
    const shown = after.flatMap((at) => [at - 1, at + RATE / 2]).filter((at) => all[at]).map((at) => all[at].grid);
    const results = game.phrases.map(({ text, result }) => result !== 'none' ? result : whatItSays(text)?.kind === 'over' || /\bdied\b/i.test(text) ? resultOf(text, sense) : 'none');
    const still = stillPictures(all).findIndex(({ grid }) => shown.filter((seen) => !another(seen, grid)).length > Math.max(2, shown.length * 0.4));
    if (still < 0 && results.every((result) => result === 'none')) throw new Error('Nothing shows when a round is over.');
    const number = game.numbers.length ? pointsAmong(game.numbers) : null;
    if (number) Object.assign(game, { counts: { ...number, better: 'more' }, unit: 'points' });
    await this.teach(game, { still: still < 0 ? null : still, results });
    if (restart) game.restart = restart;
    await this.save(game);
    return game;
  }

  // One round with what it learned, as well as it can. The round has begun.
  async once(game, session, signal) {
    const model = readModel(game.model), reader = this.readerFor(game, false), { fields } = await this.place(game, session), began = Date.now();
    let done = false;
    const stop = () => this.native.request('playNow', { end: true }).catch(() => {});
    signal?.addEventListener('abort', stop, { once: true });
    const release = this.controller.reserveRealtime?.(session);
    try {
      const [result] = await Promise.all([
        this.native.request('play', { ...playFields(model), ...fields, duration: 600_000, explore: 0, hold: 1, record: false }).finally(() => { done = true; }),
        reader?.follow(fields.foreground, () => done),
      ]);
      return { seconds: Math.round((Date.now() - began) / 1000), over: ['over', 'read'].includes(result.ended) && !signal?.aborted, ended: ['over', 'read'].includes(result.ended) ? 'the round was over' : result.reason ?? result.ended };
    } finally { release?.(); signal?.removeEventListener('abort', stop); }
  }

  // Goes on learning by playing, for as long as it is asked to. turn(seconds) plays rounds for about that long.
  async practicing(game, session, signal) {
    const thread = new TrainingThread(), stop = () => this.native.request('playNow', { end: true }).catch(() => {});
    let environment, current;
    // Between two turns the person can go back to an earlier version or show more, and then it goes on from there.
    const begin = async () => {
      if (!game.state) throw new Error(UNTRAINED);
      await thread.resume({ ...game.state, over: game.over });
      const samples = await this.samples(game);
      if (samples) await thread.remember(samples);
      environment = this.environment(game, session, signal, () => {});
      current = game.state;
    };
    try { await begin(); } catch (error) { thread.close(); throw error; }
    signal?.addEventListener('abort', stop, { once: true });
    return {
      turn: async (seconds) => {
        if (game.state !== current) await begin();
        const began = Date.now(), before = game.state.seconds, old = versionOf(game);
        let now = null;
        const result = await thread.train(environment, { seconds, signal, onProgress: (progress) => { now = progress; } }).catch((error) => { if (!signal?.aborted) throw error; return null; });
        const state = await thread.state(), better = state.best && (old.score === undefined || state.best.average >= old.score);
        // The best version plays again now and then, so its score is what it really does and can also fall.
        if (state.best) Object.assign(game, { score: Math.round(state.best.average * 10) / 10, ...(better && { model: await thread.model() }), ...(state.best.lasts && { lasts: Math.round(state.best.lasts * 10) / 10 }) });
        if (better && old.score !== undefined && game.score > old.score * 1.1) game.versions = withVersion(game, old);
        const practiced = Math.round((game.practiced ?? 0) + Math.max(0, state.seconds - before));
        if (now) game.history = [...(game.history ?? []), { at: practiced, average: Math.round(now.average * 10) / 10, best: now.best === null ? null : Math.round(now.best * 10) / 10 }].slice(-240);
        current = state;
        await this.save(Object.assign(game, { state, practiced, mastered: result?.ended === 'mastered' }));
        return { seconds: Math.round((Date.now() - began) / 1000), over: !signal?.aborted, ended: signal?.aborted ? 'you stopped it' : 'the round was over' };
      },
      close: async () => { signal?.removeEventListener('abort', stop); await thread.close(); },
    };
  }

  // What the person showed, for practice to learn from it again. Null when the recording was deleted.
  async samples(game) {
    const { state } = game;
    if (!game.end || !state || anotherShape(state, game)) return null;
    const recorded = await this.recording(game).catch(() => null);
    if (!recorded?.all.length) return null;
    const { samples } = lessonFrom(recorded.all, game, { fixed: state.moves, readings: recorded.readings });
    return samples.length < 100 ? null : samples;
  }

  // Waits while the person uses the PC or another window, and goes on when they are back in the game.
  async free(game, session, signal, tell) {
    for (let told = false; ; ) {
      this.controller.require(session, signal);
      const [idle, now] = await Promise.all([this.native.request('idle', { any: true }), this.native.request('state', { display: this.controller.display })]);
      const window = await this.window(game);
      if (!window) throw new Error('The game was closed.');
      if (idle > 1500 && now?.foreground === window.handle) return;
      // Nobody is at the PC any more, so it goes back to the game by itself.
      if (idle > 60_000) { await this.controller.focusWindow(session, window, signal).catch(() => {}); await delay(1000, undefined, { signal }); continue; }
      if (!told) { told = true; tell('Waiting. It goes on when you go back to the game, or when nobody has used the PC for a minute.'); }
      await delay(400, undefined, { signal });
    }
  }

  // What has to be read while the game is played. scored: also the score. Null when the picture alone tells everything.
  readerFor(game, scored = true) {
    const ends = phrasesOf(game), number = scored && game.counts || null;
    return ends.length || number ? new GameReader(this.native, { ends, number }) : null;
  }

  // Whether the game shows the end of a round right now, by its picture or by its words.
  async ended(fields, { columns, rows, over }, reader) {
    if (over && showsEnd(Buffer.from((await this.native.request('glance', { ...fields, columns, rows })).grid, 'base64'), columns, over)) return true;
    return !!await reader?.ended(fields.foreground);
  }

  // Brings the game to a new round. look: { columns, rows, over }.
  async restart(game, session, signal, look, reader) {
    for (let tries = 0; ; tries++) {
      const { fields } = await this.place(game, session);
      if (!await this.ended(fields, look, reader)) return;
      if (tries === 8 || !game.restart) throw new Error(game.restart ? 'The game did not start again. Start a round yourself, then try once more.' : 'WormDive does not know how a new round starts.');
      const { area } = fields, spot = game.restart.click;
      const action = spot ? { type: 'click', button: 'left', count: 1, x: Math.round(area.x + spot.x * (area.toX - area.x) / 1000), y: Math.round(area.y + spot.y * (area.toY - area.y) / 1000) } : { type: 'press', keys: game.restart.keys };
      await this.native.request('action', { ...fields, speed: 'fast', action });
      // Some games show a menu or fade in first.
      for (let i = 0; i < 6; i++) {
        await delay(150, undefined, { signal });
        if (!await this.ended(fields, look, reader)) return;
      }
    }
  }

  environment(game, session, signal, tell) {
    // The nets that practice belong to the training. The model may be an earlier one with fewer moves.
    const { columns, rows, frames, rate, moves } = game.state, over = game.over ? { ...game.over, look: Buffer.from(game.over.look, 'base64') } : readModel(game.model).over, reader = this.readerFor(game);
    const shape = { columns, rows, frames, rate, moves, over };
    let unread = 0, pieces = [];
    const screen = screenGame(this.native, shape, {
      fields: async () => (await this.place(game, session)).fields,
      restart: () => this.restart(game, session, signal, shape, reader), reader,
    });
    return {
      round: async (wish) => {
        for (;;) {
          this.controller.require(session, signal);
          try {
            const release = this.controller.reserveRealtime?.(session);
            let played;
            try { played = await screen.round({ ...wish, signal }); }
            finally { release?.(); }
            // Without the score every round would seem to be worth nothing, and what was learned would be spoiled.
            unread = played.points && played.read < 2 && played.moves.length > RATE * 5 ? unread + 1 : 0;
            const before = pieces;
            pieces = [];
            if (unread === 3) throw new Error('WormDive cannot read the score any more. Is the window as large as before? Watch once more, or choose no score.');
            return before.length ? { ...played, before } : played;
          }
          catch (error) {
            this.controller.require(session, signal);
            // The person took over or looked at something else. That round does not count, but what was seen in it is worth learning from.
            if (error.piece) pieces = [...pieces, error.piece].slice(-10);
            if (!/Paused for user|window (?:came|changed)|focused window|Focus the app/i.test(error.message)) throw error;
            await this.free(game, session, signal, tell);
            tell('Practicing.');
          }
        }
      },
    };
  }

  // Plays round after round and keeps the version that did best.
  practice(id, minutes) {
    return this.job(id, 'practice', 'Practicing ' + this.get(id).name, 'control', async (game, { session, signal, tell }) => {
      if (!game.model || !game.end) throw new Error('Let WormDive watch you play first, and choose what shows the end of a round.');
      const samples = await this.samples(game);
      if (!game.state) throw new Error(UNTRAINED);
      const { window } = await this.place(game, session);
      await this.controller.focusWindow(session, window, signal);
      const thread = new TrainingThread(), already = game.practiced ?? 0;
      let saving = Date.now(), progress;
      const old = versionOf(game);
      const keep = async () => {
        const state = await thread.state();
        // The better of the two stays: what was there before, or the best of this practice.
        if (state.best && (old.score === undefined || state.best.average >= old.score)) Object.assign(game, { model: await thread.model(), score: Math.round(state.best.average * 10) / 10, ...(state.best.lasts && { lasts: Math.round(state.best.lasts * 10) / 10 }) });
        Object.assign(game, { state, practiced: Math.round(already + (progress?.seconds ?? 0) - (began ?? 0)) });
        await this.save(game);
      };
      let began = null;
      try {
        await thread.resume({ ...game.state, over: game.over });
        if (samples) await thread.remember(samples);
        const environment = this.environment(game, session, signal, tell);
        if (game.random === undefined) {
          tell('Trying random keys first, to compare.');
          game.random = Math.round((await thread.evaluate(environment, { rounds: 3, net: 'random', signal })).average * 10) / 10;
        }
        tell('Practicing.');
        const result = await thread.train(environment, {
          seconds: minutes * 60, signal, onProgress: (now) => {
            began ??= game.state.seconds;
            progress = now;
            const point = { at: Math.round(already + now.seconds - began), average: Math.round(now.average * 10) / 10, best: now.best === null ? null : Math.round(now.best * 10) / 10 };
            game.history = [...(game.history ?? []), point];
            // Every second point goes when there are many, so the whole way stays visible.
            if (game.history.length > 240) game.history = game.history.filter((_, i) => i % 2 || i > 200);
            tell('Practicing.', { ...point, round: now.round, left: Math.max(0, Math.round(minutes * 60 - (now.seconds - began))) });
            if (Date.now() - saving > 60_000) { saving = Date.now(); keep().catch(() => {}); }
          },
        }).catch((error) => { if (!signal.aborted) throw error; });
        game.mastered = result?.ended === 'mastered';
      } finally {
        if (progress) {
          await keep().catch(() => {});
          if (old.score !== undefined && game.score > old.score) { game.versions = withVersion(game, old); await this.save(game).catch(() => {}); }
        }
        thread.close();
      }
    });
  }

  // Plays with what it learned until the person takes over.
  play(id) {
    return this.job(id, 'play', 'Playing ' + this.get(id).name, 'control', async (game, { session, signal, tell }) => {
      if (!game.model) throw new Error('WormDive has not learned this game yet.');
      const model = readModel(game.model), place = await this.place(game, session);
      await this.controller.focusWindow(session, place.window, signal);
      const reader = this.readerFor(game, false);
      let rounds = 0;
      while (!signal.aborted) {
        tell('Playing. Touch the mouse or the keyboard to take over.', { round: ++rounds });
        if (model.over || reader) await this.restart(game, session, signal, model, reader);
        const { fields } = await this.place(game, session);
        let done = false;
        const [result] = await Promise.all([
          this.native.request('play', { ...playFields(model), ...fields, duration: 600_000, explore: 0, hold: 1, record: false }).finally(() => { done = true; }),
          reader?.follow(fields.foreground, () => done),
        ]);
        if (result.ended === 'stopped' || result.ended === 'window') return;
        if (['over', 'read'].includes(result.ended) && !game.restart) return;
      }
    }).catch((error) => { if (!/Paused for user/.test(error.message)) throw error; });
  }

  async back(id) {
    if (this.running?.id === id) throw new Error('Stop the game first.');
    const game = this.get(id), last = game.versions?.at(-1);
    if (!last) throw new Error('There is no earlier version.');
    const back = { versions: game.versions.slice(0, -1) };
    if (last.full) for (const name of VERSIONED) back[name] = last[name];
    else {
      // Older versions of WormDive kept only the model and its score. The training is made to fit it.
      const { model, score, unit, lasts } = last;
      Object.assign(back, { model, score, unit, lasts, moves: model.moves, ...(game.state && { state: stateFromModel(model, game.state, score === undefined ? null : { average: score, lasts }) }) });
      if (game.from === 'shared') back.end = !!model.over;
    }
    // Points and seconds cannot be compared. It gets a new score in practice.
    const unit = game.counts ? 'points' : undefined;
    if (back.unit !== unit) Object.assign(back, { unit, score: undefined, random: undefined, history: [], mastered: false, state: unscored(back.state) });
    await this.save(Object.assign(game, back));
  }

  async remove(id) {
    if (this.running?.id === id) throw new Error('Stop the game first.');
    this.get(id);
    this.items.delete(id);
    await this.saving;
    await Promise.all([fs.promises.rm(this.file(id), { force: true }), this.forget(id)]);
    this.onChange();
  }

  async forgetRecording(id) {
    const game = this.get(id);
    await this.forget(id);
    await this.save(Object.assign(game, { recorded: 0, vague: undefined, stills: [], numbers: [], phrases: phrasesOf(game) }));
  }

  // Exactly what a shared file contains, and nothing else. by: who made it. Without it, the names used last.
  share(id, by) {
    const game = this.get(id), made = new Date(), two = (number) => String(number).padStart(2, '0');
    // Other versions of WormDive know only seconds, so a shared file always tells how long rounds last.
    const score = game.unit === 'points' ? game.lasts : game.score;
    if (!game.model || !score) throw new Error('Let WormDive practice this game first, so that others know how well it plays.');
    const file = { format: SHARED, version: 1, name: game.name, app: game.app, authors: by ?? game.authors ?? [...this.items.values()].findLast(({ from, authors }) => from !== 'shared' && authors)?.authors ?? [],
      made: made.getFullYear() + '-' + two(made.getMonth() + 1) + '-' + two(made.getDate()), score, minutes: Math.round((game.practiced ?? 0) / 60), restart: game.restart ?? null, model: game.model };
    const text = JSON.stringify(file, null, 1) + '\n';
    readShared(text);
    const { columns, rows, base, moves, over } = readModel(game.model);
    return { name: game.id + '.json', text, about: { name: file.name, app: file.app, authors: file.authors, made: file.made, score: file.score, minutes: file.minutes, moves: moves.map(moveLabel), size: text.length,
      restart: file.restart && (file.restart.keys?.join('+') ?? 'a click'), words: !over && phrasesOf(game).length > 0, end: over && { picture: Buffer.from(over.look).toString('base64'), columns: over.width, rows: over.height }, picture: Buffer.from(base).toString('base64'), columns, rows } };
  }

  async install(id, text) {
    const file = readShared(text), old = this.items.get(id);
    if (old && old.from !== 'shared') throw new Error('You already have a game of your own with this name.');
    await this.save({
      id, name: file.name, app: file.app, authors: file.authors, made: file.made, title: file.name, from: 'shared', keys: WATCHED, model: file.model, score: file.score, practiced: file.minutes * 60, restart: file.restart, end: !!file.model.over, mark: sha256(text),
      added: new Date().toISOString(), versions: old ? withVersion(old, versionOf(old)) : [],
    });
  }

  // "Play Snake", "practice Snake for 10 minutes", or "play this game for me". Null when it is about something else.
  async spoken(text) {
    const said = plain(text).replace(/^(?:please|can you|could you|wormdive) /, '').replace(/ please$/, '');
    const [, verb, rest] = /^(play|practice|practise)(?: (.+))?$/.exec(said) ?? [];
    if (!verb) return null;
    const [, wanted, count] = /^(.*?)(?: for (\d{1,3}) minutes?)?$/.exec(rest ?? ''), all = [...this.items.values()].filter(({ model }) => model);
    const name = wanted.replace(/ for me$/, '').replace(/^(?:the|my) /, '').replace(/ game$/, '');
    let game = all.find((entry) => plain(entry.name) === name);
    if (!game && /^(?:this|it|this one)?$/.test(name) && /this|for me/.test(rest ?? '')) {
      const now = await this.native.request('state', { display: this.controller.display }).catch(() => null);
      for (const entry of all) if (!game && now && (await this.window(entry))?.handle === now.foreground) game = entry;
    }
    return game ? { id: game.id, what: verb === 'play' ? 'play' : 'practice', minutes: Math.max(1, Math.min(240, Number(count) || 5)) } : null;
  }
}

const listed = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/), name: visible(60), app: visible(80), authors, made: day, score: z.number().min(0).max(1e6), minutes: z.number().min(0).max(1e6),
  size: z.number().int().min(1).max(MOST), sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

// The trained games in the project's public source code. Each file is checked against the list before it is used.
class GameStore {
  constructor({ source, fetcher = fetch, onChange = () => {} }) { Object.assign(this, { source, fetcher, onChange, entries: [], error: '', tried: 0 }); }

  check(games, force) {
    if (!this.source || !force && Date.now() - this.tried < 10 * 60_000) return Promise.resolve();
    this.tried = Date.now();
    return this.checking ??= this.look(games).finally(() => { this.checking = null; this.onChange(); });
  }

  async read(address, most) {
    const response = await this.fetcher(address, { cache: 'no-cache', headers: { 'user-agent': 'WormDive' }, signal: AbortSignal.timeout(30_000) });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('The list of games answered with error ' + response.status + '.');
    const parts = [];
    let length = 0;
    for await (const part of response.body) { length += part.length; if (length > most) throw new Error('The download is too large.'); parts.push(part); }
    return Buffer.concat(parts);
  }

  async look(games) {
    try {
      const data = await this.read(this.source, MOST), list = data ? JSON.parse(data.toString('utf8')).games : [];
      this.entries = (Array.isArray(list) ? list.slice(0, 1000) : []).map((entry) => listed.safeParse(entry)).filter(({ success }) => success).map(({ data }) => data);
      this.error = '';
      // Games that came from the list stay as good as the list. What the person trained is never touched.
      for (const entry of this.entries) {
        const have = games.items.get(entry.id);
        if (have?.from === 'shared' && have.mark !== entry.sha256 && entry.score > have.score && games.running?.id !== entry.id) await this.get(games, entry.id);
      }
    } catch (error) { this.error = error.name === 'TimeoutError' || error.message === 'fetch failed' ? 'Could not reach the list of games. Check the internet connection.' : 'The list of games could not be read.'; }
  }

  view(mine) {
    return { error: this.error, games: this.entries.filter(({ id }) => !mine.some((game) => game.id === id)).map(({ id, name, app, authors, made, score, minutes, size }) => ({ id, name, app, authors, made, score, minutes, size })) };
  }

  async get(games, id) {
    const entry = this.entries.find((item) => item.id === id);
    if (!entry) throw new Error('The list of games has changed. Look again.');
    const data = await this.read(new URL(encodeURIComponent(id) + '.json', this.source), entry.size);
    if (!data || data.length !== entry.size || sha256(data) !== entry.sha256) throw new Error('The download does not match the list of games. Try again in a few minutes.');
    await games.install(id, data.toString('utf8'));
  }
}

module.exports = { mixedActions, chooseMoves, lessonFrom, openPlay, packMoments, pointerGrid, Games, GameStore, readShared, movesFrom, playParts, stillPictures, endOf, moment, moments, gridFor, sha256 };
