// Teaches a tiny net to play a game by looking at a small gray picture of it. Nothing here knows any game.
//
// What the net sees. A grid is columns * rows bytes, row by row from the upper left, 0 black to 255 white.
//   cells = columns * rows, input = cells * frames numbers
//   input[i]             = (now[i] - base[i]) / 64      base: how the game usually looks at that place
//   input[cells * k + i] = (now[i] - before_k[i]) / 64  k = 1 .. frames - 1, before_k: the grid k ticks ago
// Before k ticks of a round have passed, before_k is the first grid of the round, so the change is zero.
// The move with the largest output is played, the first one if several are equal. native/Play.cs does the same.
//
// How it learns. First it copies a person who plays, if there are recordings. Then it plays and learns from the result
// with double DQN: replayed memories, rewards added up over several ticks, and a slow second net as the judge. Out of
// the methods that run beside a game on an ordinary processor, this one gets the most out of each second played,
// because every moment is learned from many times. Methods that use each moment once, such as PPO, need many times more
// play, and a game on the screen cannot be sped up.
// What the person showed stays among the memories, with their losses. There, their move has to look better than any other
// by a margin (DQfD). So the net knows what moves are worth before it plays its first round, and minutes of practice do
// what took hours. Moments before a loss are studied more often, because hardly anything is learned from the others.
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { ForegroundBudget } = require('./perception.cjs');
const { TinyNet, Adam, randomFrom, encode, decode, onlyKeys } = require('./tiny-net.cjs');

const MODEL = 'wormdive-play', TRAINING = 'wormdive-training', VERSION = 1;
const LIMITS = { side: 32, frames: 3, moves: 32, keys: 4, rate: 120 };

// The names of protocol.cjs without the Windows key and those that reach past the game: sound, media, screenshots, and menus.
const KEYS = new Set([
  'ControlKey', 'ShiftKey', 'Menu', 'Return', 'Escape', 'Tab', 'Space', 'Back',
  'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown', 'Left', 'Right', 'Up', 'Down',
  'OemMinus', 'Oemplus', 'OemComma', 'OemPeriod', 'OemQuestion', 'OemSemicolon',
  'OemQuotes', 'OemOpenBrackets', 'OemCloseBrackets', 'OemPipe', 'Oemtilde',
  ...Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)),
  ...Array.from({ length: 10 }, (_, i) => 'D' + i),
  ...Array.from({ length: 24 }, (_, i) => 'F' + (i + 1)),
]);

// Legacy moves are key arrays. Mixed moves add relative motion and independently held mouse buttons.
const BUTTONS = ['left', 'right', 'middle'];
const MAX_MOUSE = 512;
const actionOf = (move) => Array.isArray(move) ? { keys: move, dx: 0, dy: 0, buttons: [] } : move;
const actionName = (move) => { const { keys, dx, dy, buttons } = actionOf(move); return JSON.stringify([[...keys].sort(), dx, dy, [...buttons].sort()]); };
const mixedMoves = (moves) => moves.some((move) => !Array.isArray(move));
const moveLabel = (move) => { const { keys, dx, dy, buttons } = actionOf(move); return [...keys, ...buttons.map((button) => button + ' click'), ...(dx || dy ? ['mouse' + (dx ? ' ' + Math.abs(dx) + (dx > 0 ? ' right' : ' left') : '') + (dy ? ' ' + Math.abs(dy) + (dy > 0 ? ' down' : ' up') : '')] : [])].join('+') || 'nothing'; };
function checkMoves(moves) {
  if (!Array.isArray(moves) || moves.length < 2 || moves.length > LIMITS.moves) throw new Error('A game needs between 2 and ' + LIMITS.moves + ' moves.');
  const seen = new Set();
  return moves.map((move) => {
    if (!Array.isArray(move)) onlyKeys(move, ['keys', 'dx', 'dy', 'buttons'], 'a mixed game move');
    const { keys, dx, dy, buttons } = actionOf(move);
    if (!Array.isArray(keys) || keys.length > LIMITS.keys) throw new Error('A move holds at most ' + LIMITS.keys + ' keys.');
    for (const key of keys) if (typeof key !== 'string' || !KEYS.has(key)) throw new Error('The key ' + String(key).slice(0, 30) + ' cannot be used for a game.');
    if (new Set(keys).size !== keys.length) throw new Error('A move names the same key twice.');
    if (!whole(dx, -MAX_MOUSE, MAX_MOUSE) || !whole(dy, -MAX_MOUSE, MAX_MOUSE)) throw new Error('A mouse move is out of range.');
    if (!Array.isArray(buttons) || buttons.some((button) => !BUTTONS.includes(button)) || new Set(buttons).size !== buttons.length) throw new Error('A move has invalid mouse buttons.');
    if ((keys.length > 1 || buttons.length || dx || dy) && (keys.includes('Menu') || keys.includes('ControlKey'))) throw new Error('Alt and Ctrl can only be a move of their own, because together with other inputs they are shortcuts.');
    const name = actionName(move);
    if (seen.has(name)) throw new Error('Two moves hold the same keys and mouse inputs.');
    seen.add(name);
    return Array.isArray(move) ? [...keys] : { keys: [...keys], dx, dy, buttons: [...buttons] };
  });
}

// How much is lost when one move stands in for another. A missed click costs most, then a key, then motion. Motion counts
// by its size in steps of two, because a small correction matters as much as a large turn.
const reach = (count) => Math.sign(count) * Math.log2(1 + Math.abs(count) / 2);
const formOf = (move) => { const { keys, dx, dy, buttons } = actionOf(move); return { keys, buttons, x: reach(dx), y: reach(dy) }; };
const unlike = (a, b) => a.filter((one) => !b.includes(one)).length + b.filter((one) => !a.includes(one)).length;
const gapOf = (a, b) => 2 * unlike(a.keys, b.keys) + 12 * unlike(a.buttons, b.buttons) + Math.hypot(a.x - b.x, a.y - b.y) / 2;
// The place of the move that fits best, the first one if several do.
function closestMove(moves, move) {
  const wanted = formOf(move);
  let best = 0, least = Infinity;
  moves.forEach((one, i) => { const gap = gapOf(formOf(one), wanted); if (gap < least) { least = gap; best = i; } });
  return best;
}
const modelVersion = (moves) => mixedMoves(moves) ? 2 : VERSION;
function versionFits(file) { return (file.version === 1 || file.version === 2) && Array.isArray(file.moves) && file.version === modelVersion(file.moves); }

const whole = (value, least, most) => Number.isInteger(value) && value >= least && value <= most;
const pause = () => new Promise((resolve) => setImmediate(resolve));

function checkShape({ columns, rows, frames, rate }) {
  if (!whole(columns, 2, LIMITS.side) || !whole(rows, 2, LIMITS.side)) throw new Error('The grid of a game has 2 to ' + LIMITS.side + ' columns and rows.');
  if (!whole(frames, 1, LIMITS.frames)) throw new Error('A game is judged by 1 to ' + LIMITS.frames + ' pictures at a time.');
  if (!whole(rate, 1, LIMITS.rate)) throw new Error('A game takes 1 to ' + LIMITS.rate + ' decisions a second.');
}

// The look of "game over": a part of the grid, the picture that belongs there, and how far it may differ on average.
function checkOver(over, columns, rows) {
  if (over === undefined || over === null) return null;
  onlyKeys(over, ['x', 'y', 'width', 'height', 'look', 'tolerance'], 'a picture of the end of a game');
  const { x, y, width, height, tolerance = 12 } = over;
  if (!whole(x, 0, columns - 1) || !whole(y, 0, rows - 1) || !whole(width, 1, columns - x) || !whole(height, 1, rows - y)) throw new Error('The picture of the end of the game lies outside the grid.');
  if (!whole(tolerance, 0, 128)) throw new Error('The tolerance for the end of the game must be between 0 and 128.');
  const look = typeof over.look === 'string' ? decode(over.look, width * height) : over.look;
  if (!(look instanceof Uint8Array) || look.length !== width * height) throw new Error('The picture of the end of the game has the wrong size.');
  return { x, y, width, height, look: Uint8Array.from(look), tolerance };
}

function looksOver(grid, columns, over) {
  if (!over) return false;
  let far = 0;
  for (let y = 0, at = 0; y < over.height; y++)
    for (let x = 0; x < over.width; x++, at++) far += Math.abs(grid[(over.y + y) * columns + over.x + x] - over.look[at]);
  return far <= over.tolerance * over.look.length;
}

// Turns what any game shows into a reward. Losing costs one and points earn one, both only when they happen. Staying
// alive needs no reward of its own: the longer the loss is put off, the less it weighs. Winning earns one, too. A round is
// judged by its points, or by the seconds it lasted when nobody counts points.
class Signals {
  constructor({ columns, rate, over = null, overReward = -1, counted = false }) { Object.assign(this, { columns, rate, over, overReward, counted }); }

  // points: gained since the last grid, from whoever can read them. ended: known from elsewhere, for example a dialog.
  read(grid, points = 0, ended = false, won = false) {
    const done = ended || looksOver(grid, this.columns, this.over);
    return { grid, done, reward: points + (done ? won ? 1 : this.overReward : 0), score: this.counted ? points : 1 / this.rate };
  }
}

function writeInput(target, cells, frames, base, all, now, before) {
  for (let i = 0; i < cells; i++) target[i] = (all[now + i] - base[i]) / 64;
  for (let k = 1; k < frames; k++) {
    const old = before[k - 1], to = cells * k;
    for (let i = 0; i < cells; i++) target[to + i] = (all[now + i] - all[old + i]) / 64;
  }
}

// The same moment, moved a little. What to do rarely depends on the exact place, so a short recording teaches much more this way,
// and the net cannot simply learn by heart. What comes in at the edge looks like the still scenery.
function moveInput(input, spare, columns, rows, frames, right, down) {
  if (!right && !down) return;
  const cells = columns * rows, width = columns - Math.abs(right), from = Math.max(0, -right), to = Math.max(0, right);
  spare.fill(0);
  for (let plane = 0; plane < frames; plane++) for (let y = Math.max(0, -down); y < rows - Math.max(0, down); y++) {
    const at = plane * cells + y * columns + from;
    spare.set(input.subarray(at, at + width), plane * cells + (y + down) * columns + to);
  }
  input.set(spare);
}

function strongest(values) {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
  return best;
}

// Everything played, one picture for each tick. The oldest makes room for the newest.
class Memory {
  constructor(cells, capacity) {
    // losses: where rounds ended, also those that were won. Little is learned from the other moments.
    Object.assign(this, { cells, capacity, count: 0, losses: [] });
    this.grids = new Uint8Array(cells * capacity);
    this.moves = new Uint8Array(capacity);
    this.rewards = new Float32Array(capacity);
    this.ages = new Uint32Array(capacity);
    // 0: goes on, 1: the round ended here, 2: only the watching stopped here.
    this.ends = new Uint8Array(capacity);
  }

  put(grid, age) {
    const at = this.count++ % this.capacity;
    this.grids.set(grid, at * this.cells);
    this.ages[at] = age;
    this.ends[at] = 2;
    this.rewards[at] = 0;
    return at;
  }

  begin(grid) { this.age = 0; this.last = this.put(grid, 0); }

  add(move, reward, grid, done) {
    this.moves[this.last] = move;
    this.rewards[this.last] = reward;
    this.ends[this.last] = done ? 1 : 0;
    if (done) this.losses.push(this.count - 1);
    while (this.losses[0] < this.count - this.capacity + 60) this.losses.shift();
    this.last = this.put(grid, ++this.age);
  }
}

const DEFAULTS = {
  // How much a reward counts that comes one tick later, for 30 decisions a second. Other rates see equally far in seconds.
  keep: 0.98, ahead: 5, batch: 32, learnRate: 0.0005, updatesPerStep: 0.5, capacity: 40_000, warmup: 600, follow: 0.01,
  exploreFrom: 0.4, exploreTo: 0.03, exploreSteps: 12_000, holdRandom: 8, guideFrom: 0.6,
  evaluateSteps: 1500, evaluateRounds: 5, roundSeconds: 60, shift: 3,
  // With a person to learn from: learning before the first round, learning for each tick, ticks a reward is added up over, and
  // how often the memories are those of the person or from the last seconds before a loss.
  taught: 3000, updatesTaught: 3, aheadTaught: 12, shownShare: 0.25, lossShare: 0.25, lossTicks: 45, margin: 0.1, exploreTaught: 0.02, versionSteps: 900,
};

// The margin where the score is known. One tick changes little about what a moment is worth in points, and the usual margin would drown that.
const SCORED_MARGIN = 0.03;

class Trainer {
  constructor({ columns, rows, frames = 2, rate = 30, moves, hidden = [64, 32], seed = 1, over, settings = {} }) {
    checkShape({ columns, rows, frames, rate });
    Object.assign(this, { columns, rows, frames, rate, cells: columns * rows, moves: checkMoves(moves), over: checkOver(over, columns, rows) });
    this.settings = { ...DEFAULTS };
    for (const [name, value] of Object.entries(settings)) {
      if (!(name in DEFAULTS) || !Number.isFinite(value) || value < 0) throw new Error('Unknown or wrong training setting: ' + String(name).slice(0, 40));
      this.settings[name] = value;
    }
    this.random = randomFrom(seed);
    this.foregroundBudget = new ForegroundBudget();
    this.sizes = [this.cells * frames, ...hidden, this.moves.length];
    this.live = new TinyNet(this.sizes, this.random);
    Object.assign(this, { shown: null, taught: false, base: null, guide: null, guideScored: false, best: null, round: 0, steps: 0, seconds: 0 });
    this.input = new Float32Array(this.sizes[0]);
    this.spare = new Float32Array(this.sizes[0]);
  }

  jolt() {
    const most = Math.min(this.settings.shift, Math.floor(Math.min(this.columns, this.rows) / 4)), one = () => Math.floor(this.random() * (2 * most + 1)) - most;
    if (most > 0) moveInput(this.input, this.spare, this.columns, this.rows, this.frames, one(), one());
  }

  // How the game usually looks, place by place. Scenery that never changes then weighs nothing.
  learnBase(grids, count) {
    const base = new Uint8Array(this.cells), stride = Math.max(1, Math.floor(count / 400));
    const seen = new Uint32Array(256);
    for (let cell = 0; cell < this.cells; cell++) {
      seen.fill(0);
      let total = 0;
      for (let at = 0; at < count; at += stride, total++) seen[grids[at * this.cells + cell]]++;
      let value = 0;
      for (let sum = seen[0]; sum * 2 < total; sum += seen[value]) value++;
      base[cell] = value;
    }
    this.base = base;
  }

  // samples: [{ grid, move, start }]. move is the number of the move that was seen together with the grid: the keys held then, and
  // how the mouse had moved since the grid before. start marks the first of a recording.
  async imitate(samples, { epochs, signal, onProgress } = {}) {
    this.remember(samples);
    const kept = await this.copy({ epochs, signal, onProgress });
    this.taught = false;
    this.guide = kept.net;
    this.guideScored = false;
    // Its own play starts with the eyes of the copy and a blank idea of what moves are worth.
    if (!this.steps) {
      const blank = this.live.layers.at(-1).weights.slice();
      this.live.copyFrom(kept.net);
      this.live.layers.at(-1).weights.set(blank);
      this.live.layers.at(-1).biases.fill(0);
      this.learner = null;
    }
    // commonest: how often one would be right by always naming the same move. An accuracy near it means nothing was learned.
    return { samples: samples.length, heldOut: kept.heldOut, accuracy: kept.accuracy, balanced: kept.balanced, commonest: kept.commonest };
  }

  // samples: as for imitate(), also those that show how a round was lost: { good: false } is not to be copied, { lost: true } is the loss.
  // { won: true } is a round that was won, and points is the reward for the move, if the score is known.
  remember(samples) {
    const { cells } = this, outputs = this.moves.length, count = samples.length;
    if (count < 100) throw new Error('Record a little more play first. At least 100 moments are needed.');
    const grids = new Uint8Array(cells * count), moves = new Uint8Array(count), ages = new Uint32Array(count);
    samples.forEach(({ grid, move, start }, i) => {
      if (grid?.length !== cells || !whole(move, 0, outputs - 1)) throw new Error('A recorded moment does not fit this game.');
      grids.set(grid, i * cells);
      moves[i] = move;
      ages[i] = i === 0 || start ? 0 : ages[i - 1] + 1;
    });
    // What is seen with a picture was done since the picture before. So the move that answers a picture stands at the next
    // one. A round of its own is kept in that order, too, and both are learned from in the same way.
    for (let i = 0; i + 1 < count; i++) if (ages[i + 1]) moves[i] = moves[i + 1];
    const shown = new Memory(cells, count + 1), copied = [];
    samples.forEach(({ good = true, lost = false, won = false, points = 0 }, i) => {
      shown.grids.set(grids.subarray(i * cells, (i + 1) * cells), i * cells);
      shown.moves[i] = moves[i];
      shown.ages[i] = ages[i];
      const last = i === count - 1 || ages[i + 1] === 0;
      shown.ends[i] = lost || won ? 1 : last ? 2 : 0;
      shown.rewards[i] = points + (lost ? -1 : won ? 1 : 0);
      if (lost || won) shown.losses.push(i);
      if (good && !last) copied.push(i);
    });
    shown.count = count;
    const good = Uint8Array.from(samples, ({ good = true }) => Number(good));
    // Where the score is known, only what soon brought points is held up as the best move. A person who plays safe
    // would otherwise keep the net from ever going for more.
    const scored = samples.some(({ points }) => points > 0);
    if (scored) for (let i = count - 1, next = Infinity; i >= 0; i--) {
      next = samples[i].points > 0 ? 0 : ages[i + 1] ? next + 1 : Infinity;
      if (next > this.settings.lossTicks) good[i] = 0;
    }
    this.shown = Object.assign(shown, { good, copied, scored });
  }

  async copy({ epochs, signal, onProgress } = {}) {
    const { cells, random } = this, outputs = this.moves.length, { grids, ages, copied, moves } = this.shown, count = copied.length;
    if (count < 60) throw new Error('Record a little more play first. Most of it was right before a loss.');
    epochs ??= Math.max(8, Math.min(60, Math.round(126_000 / count)));
    if (!this.base) this.learnBase(grids, this.shown.count);
    // Neighbors look almost the same, so whole stretches are held out. Single moments would only be recognized again.
    const stretch = Math.max(10, Math.min(60, Math.floor(count / 20)));
    const learn = [], check = [];
    for (const i of copied) (Math.floor(i / stretch) % 6 === 5 ? check : learn).push(i);
    if (!check.length) check.push(...learn.slice(-10));
    const often = new Float64Array(outputs);
    for (const i of learn) often[moves[i]]++;
    // Rare moves count more, but not fully: a net that sees every move equally often jumps all the time.
    const weights = Array.from(often, (n) => n ? 1 / Math.sqrt(n) : 0);
    const even = learn.length / learn.reduce((sum, i) => sum + weights[moves[i]], 0);
    const before = new Array(this.frames - 1);
    const look = (i) => {
      for (let k = 1; k < this.frames; k++) before[k - 1] = (i - Math.min(k, ages[i])) * cells;
      writeInput(this.input, cells, this.frames, this.base, grids, i * cells, before);
      return this.input;
    };
    // The average of the last versions plays much more steadily than any one of them.
    const net = new TinyNet(this.sizes, random), calm = net.clone(), adam = new Adam(net, { rate: 0.001 }), wish = new Float32Array(outputs);
    const chances = (values) => {
      const top = Math.max(...values);
      let sum = 0;
      for (let j = 0; j < outputs; j++) sum += wish[j] = Math.exp(values[j] - top);
      for (let j = 0; j < outputs; j++) wish[j] /= sum;
    };
    let kept = null;
    for (let epoch = 1; epoch <= epochs && !signal?.aborted; epoch++) {
      for (let i = learn.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [learn[i], learn[j]] = [learn[j], learn[i]]; }
      for (let n = 0; n < learn.length; n++) {
        const i = learn[n], weight = weights[moves[i]] * even;
        look(i);
        this.jolt();
        chances(net.forward(this.input));
        wish[moves[i]] -= 1;
        for (let j = 0; j < outputs; j++) wish[j] *= weight;
        adam.add(this.input, wish);
        if (n % 32 === 31 || n === learn.length - 1) { adam.step(); calm.follow(net, Math.max(0.005, 0.25 / epoch)); }
        if (n % 512 === 511) { await pause(); if (signal?.aborted) break; }
      }
      let loss = 0, right = 0;
      const hits = new Float64Array(outputs), seen = new Float64Array(outputs);
      for (const i of check) {
        const values = calm.forward(look(i)), move = moves[i];
        seen[move]++;
        if (strongest(values) === move) { right++; hits[move]++; }
        chances(values);
        loss -= Math.log(Math.max(1e-9, wish[move])) * weights[move];
      }
      const present = [...seen.keys()].filter((j) => seen[j]);
      const result = { epoch, accuracy: right / check.length, balanced: present.reduce((sum, j) => sum + hits[j] / seen[j], 0) / present.length, commonest: Math.max(...seen) / check.length, loss };
      if (!kept || loss < kept.loss) kept = { ...result, net: calm.clone() };
      onProgress?.({ epoch, epochs, accuracy: result.accuracy, balanced: result.balanced });
    }
    if (!kept) throw new Error('Learning was stopped before anything was learned.');
    return { ...kept, heldOut: check.length };
  }

  prepare() {
    if (this.learner) return;
    this.judge ??= this.live.clone();
    if (!this.steps) this.judge.copyFrom(this.live);
    this.learner = new Adam(this.live, { rate: this.settings.learnRate });
    this.memory ??= new Memory(this.cells, this.settings.capacity);
    this.wish = new Float32Array(this.moves.length);
    this.before = new Array(this.frames - 1);
    this.owed = 0;
  }

  look(at, memory = this.memory) {
    const { cells } = this, slot = at % memory.capacity, age = memory.ages[slot];
    for (let k = 1; k < this.frames; k++) this.before[k - 1] = ((at - Math.min(k, age)) % memory.capacity) * cells;
    writeInput(this.input, cells, this.frames, this.base, memory.grids, slot * cells, this.before);
    return this.input;
  }

  learnOnce() {
    const { live, judge, settings, random, wish, shown } = this, own = this.memory, keep = settings.keep ** (30 / this.rate);
    const pick = (list) => list[Math.floor(random() * list.length)], ahead = shown ? settings.aheadTaught : settings.ahead;
    for (let n = 0; n < settings.batch; n++) {
      const chance = shown ? random() : 1, share = settings.shownShare;
      // Both kinds of memories count, as soon as there are enough of its own.
      const memory = shown && (chance < share || own.count < 60 || random() < shown.count / (shown.count + own.count)) ? shown : own;
      const oldest = Math.max(0, memory.count - memory.capacity) + this.frames, room = memory.count - 1 - oldest;
      let at = oldest + Math.floor(random() * room);
      if (chance < share) at = pick(shown.copied);
      else if (chance < share + settings.lossShare && memory.losses.length) at = Math.max(oldest, pick(memory.losses) - Math.floor(random() * settings.lossTicks));
      // The last picture of a round has no move. The one before it is the end itself, which is worth seeing.
      if (memory.ends[at % memory.capacity] === 2) at = Math.max(oldest, at - 1);
      if (memory.ends[at % memory.capacity] === 2) continue;
      let worth = 0, factor = 1, next = at, ended = false;
      for (let k = 0; k < ahead && !ended; k++) {
        const slot = next % memory.capacity;
        if (memory.ends[slot] === 2) break;
        worth += factor * memory.rewards[slot];
        factor *= keep;
        ended = memory.ends[slot] === 1;
        next++;
      }
      if (!ended) {
        const input = this.look(next, memory);
        this.jolt();
        const choice = strongest(live.forward(input));
        worth += factor * judge.forward(input)[choice];
      }
      this.look(at, memory);
      this.jolt();
      const move = memory.moves[at % memory.capacity], values = live.forward(this.input);
      wish.fill(0);
      // A single surprise may not pull harder than one.
      wish[move] = Math.max(-1, Math.min(1, values[move] - worth));
      if (memory === shown && shown.good[at]) {
        // What the person did has to look better than everything else, or the net would trust moves that nobody tried.
        const margin = shown.scored ? Math.min(SCORED_MARGIN, settings.margin) : settings.margin;
        let rival = move, most = values[move];
        for (let j = 0; j < values.length; j++) if (j !== move && values[j] + margin > most) { most = values[j] + margin; rival = j; }
        if (rival !== move) { wish[rival] += margin; wish[move] -= margin; }
      }
      this.learner.add(this.input, wish);
    }
    this.learner.step();
    judge.follow(live, settings.follow);
  }

  learnSome(most) {
    if (!this.base || !this.shown && this.memory.count < Math.max(60, this.settings.warmup)) { this.owed = 0; return; }
    for (; this.owed >= 1 && most > 0; most--) { this.owed--; this.learnOnce(); }
  }

  // Plays one round. A random move is held for a few ticks, because one tick rarely changes anything in a game.
  async playRound(environment, net, explore, signal, learning = true, random = this.random, collect = learning) {
    const { settings } = this, memory = collect ? this.memory : new Memory(this.cells, this.frames + 1), most = Math.max(1, Math.round(settings.roundSeconds * this.rate));
    const holds = Math.max(1, settings.holdRandom), mean = (holds + 1) / 2;
    const paid = learning ? this.shown ? settings.updatesTaught : settings.updatesPerStep : 0;
    let score = 0, steps = 0, lost = false, victory = false, counted = false;
    if (environment.round) {
      let waiting = true;
      const played = environment.round({ net, base: this.base, explore, hold: holds, steps: most, signal }).finally(() => { waiting = false; });
      played.catch(() => {});
      // While the round runs, what was played before it is learned.
      while (learning && waiting) {
        this.learnSome(this.foregroundBudget.batch);
        if (waiting && this.owed < 1) break;
        if (this.foregroundBudget.wait) await Promise.race([played, delay(this.foregroundBudget.wait)]);
        else await pause();
      }
      const { grids, moves, over = false, won = false, points, score: total, timing, before = [] } = await played, signals = this.signals(points);
      this.checkPlayed(grids, moves);
      // Rounds that the person interrupted say what moves lead to, but neither that one was lost nor how good the net is.
      if (learning) for (const piece of before) this.owed += this.rememberPiece(piece) * paid;
      if (learning && timing) this.foregroundBudget.observe(timing, this.rate);
      const at = (i) => grids.subarray(i * this.cells, (i + 1) * this.cells);
      if (moves.length) memory.begin(at(0));
      for (; steps < moves.length; steps++) {
        const seen = signals.read(at(steps + 1), points?.[steps] ?? 0, over && steps === moves.length - 1, won);
        memory.add(moves[steps], seen.reward, seen.grid, seen.done);
        score += seen.score;
        if (seen.done) { steps++; lost = true; victory = won; break; }
      }
      counted = Boolean(points);
      // The rewards are scaled for learning. People want to know the score as the game shows it.
      if (Number.isFinite(total)) score = total;
      // To win soon is no worse than to last until the time is up.
      else if (victory && !counted) score = most / this.rate;
      if (learning) this.owed += steps * paid;
    } else {
      let grid = await environment.reset(signal), held = 0, move = 0;
      this.checkGrid(grid);
      memory.begin(grid);
      while (steps < most && !signal?.aborted) {
        // The chance to begin is lower than the share of random ticks, because each one lasts.
        if (held > 0) held--;
        else if (random() < (explore >= 1 ? 1 : explore / (explore + (1 - explore) * mean))) { move = Math.floor(random() * this.moves.length); held = Math.floor(random() * holds); }
        else move = strongest(net.forward(this.look(memory.count - 1, memory)));
        const seen = await environment.step(move);
        this.checkGrid(seen.grid);
        if (!Number.isFinite(seen.reward)) throw new Error('The game returned a reward that is not a number.');
        memory.add(move, seen.reward, seen.grid, Boolean(seen.done));
        score += seen.score ?? seen.reward;
        steps++;
        if (learning) { this.owed += paid; this.learnSome(4); }
        if (steps % 64 === 0) await pause();
        if (seen.done) { lost = true; break; }
      }
    }
    if (learning) { this.round++; this.steps += steps; }
    return { score, steps, full: !counted && (victory || !lost && steps >= most) };
  }

  checkPlayed(grids, moves) {
    if (!(grids instanceof Uint8Array) || grids.length !== this.cells * (moves.length + 1)) throw new Error('The game returned pictures that do not fit.');
    for (const move of moves) if (!whole(move, 0, this.moves.length - 1)) throw new Error('The game returned a move that does not exist.');
  }

  rememberPiece({ grids, moves, points }) {
    this.checkPlayed(grids, moves);
    const at = (i) => grids.subarray(i * this.cells, (i + 1) * this.cells);
    this.memory.begin(at(0));
    moves.forEach((move, i) => this.memory.add(move, points?.[i] ?? 0, at(i + 1), false));
    this.steps += moves.length;
    return moves.length;
  }

  checkGrid(grid) { if (grid?.length !== this.cells) throw new Error('The game returned a picture that does not fit.'); }

  signals(points) { return new Signals({ columns: this.columns, rate: this.rate, over: this.over, counted: Boolean(points) }); }

  // A random baseline also collects warm-up experience unless asked not to. Validating a learned policy is read-only.
  async evaluate(environment, { rounds = 10, net = 'best', signal, collect = net === 'random' } = {}) {
    if (net === 'best') net = this.player();
    const chance = net === 'random' ? 1 : 0, scores = [], random = collect ? this.random : randomFrom(this.random.state());
    this.prepare();
    if (!chance && !this.base) throw new Error('Nothing has been learned yet.');
    while (scores.length < rounds && !signal?.aborted) {
      const { score } = await this.playRound(environment, chance ? this.live : net, chance, signal, false, random, collect);
      if (!signal?.aborted) scores.push(score);
    }
    return { average: scores.reduce((sum, score) => sum + score, 0) / (scores.length || 1), scores };
  }

  // environment: { reset(signal), step(move) }, see the top of trainer-worker.cjs, or { round(...) } for whole rounds played by the helper.
  // A game that returns no score of its own is judged by the sum of its rewards.
  async train(environment, { rounds = Infinity, steps = Infinity, seconds = Infinity, goal = Infinity, signal, onProgress } = {}) {
    const { settings } = this, began = performance.now(), before = this.seconds, firstRound = this.round, firstStep = this.steps;
    this.prepare();
    const recent = [];
    let lately = 0;
    const passed = () => (performance.now() - began) / 1000;
    const ended = () => signal?.aborted ? 'stopped' : this.best?.average >= goal ? 'goal' : this.best?.short === 0 && this.best.rounds >= 3 ? 'mastered' : this.round - firstRound >= rounds ? 'rounds' : this.steps - firstStep >= steps ? 'steps' : passed() >= seconds ? 'time' : null;
    const tell = () => {
      this.seconds = before + passed();
      return { round: this.round, steps: this.steps, average: recent.reduce((sum, score) => sum + score, 0) / (recent.length || 1), best: this.best?.average ?? null, seconds: this.seconds, ...(this.foregroundBudget.last && { timing: { ...this.foregroundBudget.last, backgroundBatch: this.foregroundBudget.batch } }) };
    };
    const play = async (net, explore) => {
      const played = await this.playRound(environment, net, explore, signal).catch((error) => { if (signal?.aborted) return {}; throw error; }), { score, steps: length } = played;
      // Half a round says nothing about how good the net is.
      if (signal?.aborted) return null;
      lately += (length - lately) / 5;
      recent.push(score);
      if (recent.length > 10) recent.shift();
      onProgress?.(tell());
      return played;
    };
    // Long rounds say more than short ones, and many of them would leave no time to learn.
    const few = () => Math.max(1, Math.min(settings.evaluateRounds, Math.max(2, Math.round(settings.evaluateSteps / 2 / Math.max(1, lately)))));
    const add = async (entry, count, explore = 0) => {
      for (; count > 0; count--) {
        if (ended()) return false;
        const played = await play(entry.net, explore);
        if (played === null) return false;
        entry.average = (entry.average * entry.rounds + played.score) / (entry.rounds + 1);
        entry.lasts = ((entry.lasts ?? 0) * entry.rounds + played.steps / this.rate) / (entry.rounds + 1);
        if (!played.full) entry.short++;
        entry.rounds++;
      }
      return true;
    };
    // A newcomer that does well in a few rounds has to hold up in as many more. The best plays again as well, since
    // luck alone makes records too, and a lucky number would keep better ones out for a long time.
    // False when training ended in between: a net that was not judged to the end does not replace the best.
    const compare = async (net) => {
      const entry = { net, average: 0, rounds: 0, short: 0 }, count = few(), best = this.best;
      if (!await add(entry, count)) return false;
      if (best && best.rounds < settings.evaluateRounds * 8 && entry.average > best.average / 2 && !await add(best, count)) return false;
      if (best && entry.average <= best.average) return true;
      if (!await add(entry, count)) return false;
      if (!best || entry.average > best.average) this.best = entry;
      return true;
    };
    // What was learned last is judged before the time is up, not lost with it.
    let judgedLast = false;
    const closing = () => {
      if (judgedLast || !recent.length) return false;
      const need = few() * 3, each = (this.steps - firstStep) / (this.round - firstRound), pace = (this.steps - firstStep) / Math.max(0.001, passed());
      const left = Math.min(steps - (this.steps - firstStep), (seconds - passed()) * pace);
      return judgedLast = rounds - (this.round - firstRound) <= need || left <= need * Math.max(each, lately) * 2;
    };
    if (!this.base) {
      while (!ended() && this.memory.count < settings.warmup) await play(this.live, 1);
      if (this.memory.count >= settings.warmup) this.learnBase(this.memory.grids, Math.min(this.memory.count, this.memory.capacity));
    }
    if (this.shown) {
      if (!this.taught) {
        // In a game that plays by itself this happens beside the first rounds, which the copy plays.
        this.owed = settings.taught;
        this.taught = true;
        while (!environment.round && this.owed >= 1 && !ended()) { this.learnSome(16); await pause(); }
      }
      const newest = (net) => ({ net, average: 0, rounds: 0, short: 0 }), again = (entry, count) => add(entry, count, settings.exploreTaught);
      let entry = this.guide && !this.guideScored ? newest(this.guide) : this.best ?? newest(this.judge.clone());
      while (!ended()) {
        // The rounds of a version show how good it is and are something new to learn from, both at once.
        const { best } = this, weak = () => best && entry !== best && entry.rounds >= 2 && entry.average < best.average * 0.4;
        for (const until = this.steps + settings.versionSteps; (this.steps < until || entry.rounds < 3) && !weak() && await again(entry, 1););
        if (entry.net === this.guide && entry.rounds) this.guideScored = true;
        if (!best) { if (entry.rounds) this.best = entry; }
        else if (entry !== best && entry.rounds >= 3) {
          // A record of a few rounds may be luck, so the best has to show it again.
          if (entry.average > best.average * 0.7 && best.rounds < settings.evaluateRounds * 2) await again(best, 2);
          if (entry.average > best.average) this.best = entry;
        }
        if (this.owed > settings.taught / 2 && !ended()) { while (this.owed >= 1 && !signal?.aborted) { this.learnSome(16); await pause(); } }
        entry = newest(this.judge.clone());
      }
      return { ...tell(), ended: ended() };
    }
    if (this.guide && !this.guideScored && !ended()) this.guideScored = await compare(this.guide);
    while (!ended()) {
      const until = this.steps + settings.evaluateSteps;
      while (this.steps < until && !ended() && !closing()) {
        const left = Math.max(0, 1 - this.steps / Math.max(1, settings.exploreSteps));
        const guided = this.guide && this.random() < settings.guideFrom * left;
        await play(guided ? this.guide : this.live, settings.exploreTo + (settings.exploreFrom - settings.exploreTo) * left * (guided ? 0.5 : 1));
      }
      // Everything played so far belongs to what is judged now.
      while (this.owed >= 1 && this.base && !signal?.aborted) { this.learnSome(16); await pause(); }
      if (!signal?.aborted && this.base) await compare(this.live.clone());
    }
    return { ...tell(), ended: ended() };
  }

  player() { return this.best?.net ?? this.guide ?? this.live; }

  // What is needed to play, and nothing about who trained it. The base and the end of the game are tiny gray pictures of the game area.
  model({ encoding = 'int8' } = {}) {
    if (!this.base) throw new Error('Nothing has been learned yet.');
    return {
      format: MODEL, version: modelVersion(this.moves), columns: this.columns, rows: this.rows, frames: this.frames, rate: this.rate, moves: this.moves,
      base: encode(this.base), over: this.over && { ...this.over, look: encode(this.over.look) }, net: this.player().toFile({ encoding }),
    };
  }

  // Everything needed to go on another day, except the memories, which would take many megabytes and are played anew.
  state() {
    const net = (value) => value ? value.toFile() : null;
    return {
      format: TRAINING, version: modelVersion(this.moves), columns: this.columns, rows: this.rows, frames: this.frames, rate: this.rate, moves: this.moves,
      hidden: this.sizes.slice(1, -1), settings: this.settings, over: this.over && { ...this.over, look: encode(this.over.look) }, base: this.base && encode(this.base),
      live: net(this.live), judge: net(this.judge), guide: net(this.guide), guideScored: this.guideScored, taught: this.taught,
      best: this.best && { net: net(this.best.net), average: this.best.average, rounds: this.best.rounds, lasts: this.best.lasts },
      round: this.round, steps: this.steps, seconds: this.seconds, chance: this.random.state(),
    };
  }

  static fromState(state) {
    onlyKeys(state, ['format', 'version', 'columns', 'rows', 'frames', 'rate', 'moves', 'hidden', 'settings', 'over', 'base', 'live', 'judge', 'guide', 'guideScored', 'taught', 'best', 'round', 'steps', 'seconds', 'chance'], 'a saved training');
    if (state.format !== TRAINING || !versionFits(state)) throw new Error('This training was saved by a different version of WormDive.');
    if (!Array.isArray(state.hidden)) throw new Error('The saved training is damaged.');
    for (const name of ['round', 'steps', 'chance']) if (!whole(state[name], 0, 2 ** 40)) throw new Error('The saved training is damaged.');
    if (!(state.seconds >= 0 && state.seconds < 1e10)) throw new Error('The saved training is damaged.');
    const trainer = new Trainer({ ...state, seed: 1, settings: state.settings ?? {} });
    const net = (file) => {
      const value = TinyNet.fromFile(file);
      if (value.sizes.join() !== trainer.sizes.join()) throw new Error('A net of the saved training does not fit this game.');
      return value;
    };
    trainer.live = net(state.live);
    if (state.judge) trainer.judge = net(state.judge);
    if (state.guide) trainer.guide = net(state.guide);
    if (state.base) trainer.base = Uint8Array.from(decode(state.base, trainer.cells));
    if (state.best) {
      if (!Number.isFinite(state.best.average) || !whole(state.best.rounds, 1, 1e6)) throw new Error('The saved training is damaged.');
      trainer.best = { net: net(state.best.net), average: state.best.average, rounds: state.best.rounds, lasts: state.best.lasts };
    }
    Object.assign(trainer, { guideScored: state.guideScored === true, taught: state.taught === true, round: state.round, steps: state.steps, seconds: state.seconds, random: randomFrom(state.chance) });
    return trainer;
  }
}

// The same training with another list of moves. A move that was there before keeps what was learned about it, at whatever
// place it stands now. A new one begins as good as the old one closest to it: the first of two equals is played, so it
// plays as before until practice shows what the new move is worth.
function refitState(state, moves) {
  moves = checkMoves(moves);
  const names = state.moves.map(actionName), from = moves.map((move) => { const same = names.indexOf(actionName(move)); return same < 0 ? closestMove(state.moves, move) : same; });
  if (moves.length === names.length && from.every((old, i) => old === i && names[i] === actionName(moves[i]))) return state;
  const refit = (file) => {
    if (!file) return file;
    const old = TinyNet.fromFile(file), last = old.layers.at(-1), net = new TinyNet([...old.sizes.slice(0, -1), moves.length], null);
    if (last.outputs !== names.length) throw new Error('A net of the saved training does not fit this game.');
    net.layers.forEach((layer, n) => {
      if (n < net.layers.length - 1) { layer.weights.set(old.layers[n].weights); layer.biases.set(old.layers[n].biases); return; }
      from.forEach((was, j) => {
        layer.biases[j] = last.biases[was];
        for (let i = 0; i < layer.inputs; i++) layer.weights[i * layer.outputs + j] = last.weights[i * last.outputs + was];
      });
    });
    return net.toFile();
  };
  return { ...state, version: modelVersion(moves), moves, live: refit(state.live), judge: refit(state.judge), guide: refit(state.guide), best: state.best && { ...state.best, net: refit(state.best.net) } };
}

// A training that goes on from a finished model. state: a later training of the same game, if there is one. What it learned stays
// under the moves of the model. score: { average, lasts } of the model, or null when it has to show anew how good it is.
function stateFromModel(file, state, score = null) {
  const model = readModel(file), hidden = model.net.sizes.slice(1, -1), net = model.net.toFile();
  const fits = state && ['columns', 'rows', 'frames', 'rate'].every((name) => state[name] === model[name]) && state.hidden.join() === hidden.join();
  let base = fits && refitState(state, model.moves);
  if (!base) {
    const trainer = new Trainer({ ...model, hidden });
    Object.assign(trainer, { base: model.base, live: model.net });
    base = trainer.state();
  }
  return { ...base, guide: net, guideScored: !!score, best: score && { net, average: score.average, rounds: 1, lasts: score.lasts } };
}

// A model file, possibly from somebody else. Returns { columns, rows, frames, rate, moves, base, over, net } or throws.
function readModel(file) {
  onlyKeys(file, ['format', 'version', 'columns', 'rows', 'frames', 'rate', 'moves', 'base', 'over', 'net'], 'a game model of WormDive');
  if (file.format !== MODEL) throw new Error('This is not a game model of WormDive.');
  if (!versionFits(file)) throw new Error('This game model was made by a different version of WormDive.');
  checkShape(file);
  const { columns, rows, frames, rate } = file, moves = checkMoves(file.moves), net = TinyNet.fromFile(file.net);
  if (net.sizes[0] !== columns * rows * frames || net.sizes.at(-1) !== moves.length) throw new Error('The net does not fit the game it is for.');
  return { columns, rows, frames, rate, moves, net, base: Uint8Array.from(decode(file.base, columns * rows)), over: checkOver(file.over, columns, rows) };
}

// Decides from grids alone, in the same way as the helper does. For checks and for games that are not on the screen.
class Player {
  constructor(model) {
    Object.assign(this, model, { cells: model.columns * model.rows });
    this.input = new Float32Array(this.cells * this.frames);
    this.grids = new Uint8Array(this.cells * this.frames);
    this.restart();
  }

  restart() { this.age = -1; }

  choose(grid) {
    this.grids.copyWithin(this.cells, 0);
    this.grids.set(grid, 0);
    this.age++;
    const before = Array.from({ length: this.frames - 1 }, (_, k) => Math.min(k + 1, this.age) * this.cells);
    writeInput(this.input, this.cells, this.frames, this.base, this.grids, 0, before);
    return strongest(this.net.forward(this.input));
  }
}

const netFields = (net) => ({ sizes: net.sizes, layers: net.layers.map(({ weights, biases }) => ({ weights: encode(weights), biases: encode(biases) })) });

// The part of a "play" message to the helper that comes from the model. The caller adds where and how long.
function playFields({ columns, rows, frames, rate, moves, base, over, net }) {
  return { columns, rows, frames, rate, moves: checkMoves(moves), base: encode(base), net: netFields(net), ...(over && { over: { ...over, look: encode(over.look) } }) };
}

// What is left of a round that was interrupted, or null when it says nothing. The last picture may already show another window.
function pieceOf({ grids, moves }, { reader, read, dropped, cells, rate }) {
  const count = moves.length - 1;
  if (count < rate || read?.end) return null;
  const piece = { grids: grids.slice(0, (count + 1) * cells), moves: moves.slice(0, count) };
  if (!reader?.number) return piece;
  // Without the score the moves would seem to be worth nothing.
  const { points, read: seen } = reader.finish({ ...piece, over: false, dropped }, { readings: read.readings, end: null }, cells);
  return seen < 2 ? null : { ...piece, points };
}

// Lets the helper play whole rounds on the real screen for train().
// reader: a GameReader of game-words.cjs, for a game whose end or score has to be read.
// fields(): { generation, foreground, display, bounds, protectedWindows, area } as they are now. restart(signal): brings the game to a new round.
function screenGame(native, trainer, { fields, restart, reader }) {
  return {
    async round({ net, base, explore, hold, steps, signal }) {
      await restart(signal);
      signal?.throwIfAborted();
      const shape = { columns: trainer.columns, rows: trainer.rows, frames: trainer.frames, rate: trainer.rate, moves: trainer.moves, over: trainer.over };
      const place = await fields();
      let done = false;
      const playing = native.request('play', {
        ...playFields({ ...shape, net, base: base ?? new Uint8Array(trainer.columns * trainer.rows) }), ...place,
        duration: Math.round(steps * 1000 / trainer.rate), explore, hold, record: true,
      }).finally(() => { done = true; });
      const [result, read] = await Promise.all([playing, reader?.follow(place.foreground, () => done)]);
      const stopped = result.ended === 'stopped' || result.ended === 'window';
      if (stopped && !result.grids) throw new Error(result.reason);
      const played = { grids: new Uint8Array(Buffer.from(result.grids, 'base64')), moves: new Uint8Array(Buffer.from(result.moves, 'base64')), over: result.ended === 'over' };
      if (stopped) throw Object.assign(new Error(result.reason), { piece: pieceOf(played, { reader, read, dropped: result.dropped, cells: trainer.columns * trainer.rows, rate: trainer.rate }) });
      const timing = [result.ticks, result.late, result.milliseconds].every(Number.isFinite) ? { ticks: result.ticks, late: result.late, milliseconds: result.milliseconds } : null;
      if (!reader) return { ...played, ...(timing && { timing }) };
      // The picture showed the end first. The words still tell whether it was won.
      const late = played.over && !read.end ? await reader.ended(place.foreground).catch(() => null) : read.end;
      return { ...reader.finish({ ...played, dropped: result.dropped }, read, trainer.columns * trainer.rows, late), ...(timing && { timing }) };
    },
  };
}

// The same trainer in a thread of its own, so that the app stays quick while it learns.
class TrainingThread {
  constructor() {
    const { Worker } = require('node:worker_threads');
    Object.assign(this, { nextId: 0, waiting: new Map() });
    this.worker = new Worker(join(__dirname, 'trainer-worker.cjs'));
    this.worker.on('message', (message) => this.hear(message));
    this.worker.on('error', (error) => this.failed(error));
    this.worker.on('exit', () => this.failed(new Error('Training stopped.')));
  }

  failed(error) {
    this.failure ??= error;
    for (const { reject } of this.waiting.values()) reject(this.failure);
    this.waiting.clear();
  }

  async hear({ id, result, error, progress, ask, about }) {
    const entry = this.waiting.get(id);
    if (!entry) return;
    if (progress) return entry.onProgress?.(progress);
    if (ask) {
      const reply = (answer) => { if (!this.failure) this.worker.postMessage(answer); };
      try {
        const { environment, signal } = entry;
        const value = ask === 'round' ? await environment.round({ ...about, net: TinyNet.fromFile(about.net), signal }) : ask === 'reset' ? await environment.reset(signal) : await environment.step(about);
        reply({ answer: id, result: value });
      } catch (problem) { reply({ answer: id, error: problem?.message || 'The game could not be played.' }); }
      return;
    }
    this.waiting.delete(id);
    if (error !== undefined) entry.reject(new Error(error));
    else entry.resolve(result);
  }

  ask(work, fields, { signal, onProgress, environment } = {}, transfer = []) {
    if (this.failure) return Promise.reject(this.failure);
    const id = ++this.nextId;
    const stop = () => { if (!this.failure) this.worker.postMessage({ stop: id }); };
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject, onProgress, environment, signal });
      this.worker.postMessage({ id, work, ...fields }, transfer);
      if (signal?.aborted) stop();
      else signal?.addEventListener('abort', stop, { once: true });
    }).finally(() => signal?.removeEventListener('abort', stop));
  }

  create(options) { return this.ask('create', { options }); }
  resume(state) { return this.ask('resume', { state }); }
  remember(samples) { return this.ask('remember', { samples }); }
  imitate(samples, { signal, onProgress, ...settings } = {}) { return this.ask('imitate', { samples, settings }, { signal, onProgress }); }
  train(environment, { signal, onProgress, ...settings } = {}) { return this.ask('train', { settings, whole: Boolean(environment.round) }, { signal, onProgress, environment }); }
  evaluate(environment, { signal, ...settings } = {}) { return this.ask('evaluate', { settings, whole: Boolean(environment.round) }, { signal, environment }); }
  model(settings) { return this.ask('model', { settings }); }
  state() { return this.ask('state', {}); }

  close() {
    this.failed(new Error('Training was closed.'));
    return this.worker.terminate();
  }
}

module.exports = { Trainer, TrainingThread, Signals, Player, readModel, playFields, screenGame, checkMoves, KEYS, BUTTONS, MAX_MOUSE, actionOf, actionName, mixedMoves, moveLabel, formOf, gapOf, closestMove, refitState, stateFromModel };
