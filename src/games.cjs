const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { z } = require('zod');
const { authors } = require('./authors.cjs');
const { online } = require('./objects.cjs');
const { TrainingThread, readModel, playFields, screenGame, checkMoves, KEYS } = require('./trainer.cjs');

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

// One recorded moment: the keys held (one bit each), where was clicked, whether a new stretch begins, and the grid.
const HEAD = 9;
function moment({ held, click, start, grid }, keys) {
  const data = Buffer.alloc(HEAD + grid.length);
  data.writeUInt32LE(held.reduce((mask, key) => (mask | 1 << keys.indexOf(key)) >>> 0, 0), 0);
  data.writeUInt32LE(click ? 1 + click.x * 1001 + click.y : 0, 4);
  data[8] = start ? 1 : 0;
  grid.copy(data, HEAD);
  return data;
}

function moments(data, cells) {
  const size = HEAD + cells, all = [];
  for (let at = 0; at + size <= data.length; at += size) {
    const click = data.readUInt32LE(at + 4) - 1;
    all.push({ mask: data.readUInt32LE(at), click: click < 0 ? null : { x: Math.floor(click / 1001), y: click % 1001 }, start: at === 0 || data[at + 8] === 1, grid: new Uint8Array(data.buffer, data.byteOffset + at + HEAD, cells) });
  }
  return all;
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
// again: the keys that start a round, as in moment().
function playParts(all, isEnd, again = 0) {
  const good = all.map(({ grid }) => isEnd?.(grid) ? 0 : 1);
  if (!isEnd) return good;
  const ends = good.map((playing) => !playing);
  for (let i = 1; i < all.length; i++) {
    if (ends[i] && !ends[i - 1]) for (let back = 1; back <= RATE * BAD_SECONDS && i - back >= 0 && !ends[i - back] && !all[i - back + 1].start; back++) if (good[i - back]) good[i - back] = -1;
    // The next round can begin on the screen before its key is seen, and the key is still down for a moment.
    if (!ends[i] && ends[i - 1]) {
      let last = i - 1;
      for (let next = i; next < all.length && !ends[next] && next - last < 9; next++) if (all[next].mask & again) last = next;
      good.fill(0, i, last + 1);
    }
  }
  return good;
}

// Which moves the person used. Rare ones, such as two keys that overlapped for a moment, become the closest common one.
function movesFrom(masks, keys, fixed) {
  let moves = fixed;
  if (!moves) {
    const counts = new Map();
    for (const mask of masks) counts.set(mask, (counts.get(mask) ?? 0) + 1);
    const fits = (mask) => { const names = keysOf(mask, keys); return names.length <= 4 && (names.length < 2 || !names.some((key) => ['Menu', 'ControlKey'].includes(key))); };
    const common = [...counts].filter(([mask, count]) => mask && count >= Math.max(4, masks.length * 0.004) && fits(mask)).sort((a, b) => b[1] - a[1]).slice(0, 11);
    if (!common.length) throw new Error('No keys were pressed in the recording. Games played with the mouse alone cannot be learned yet.');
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

const maskOf = ({ restart, keys }) => (restart?.keys ?? []).reduce((mask, key) => (mask | 1 << keys.indexOf(key)) >>> 0, 0);

// The recorded play as the trainer wants it, with the moves the person used.
function lessonFrom(all, game, fixed) {
  const over = game.over && { ...game.over, look: Buffer.from(game.over.look, 'base64') };
  const parts = playParts(all, over && ((grid) => showsEnd(grid, game.columns, over)), maskOf(game));
  const { moves } = movesFrom(all.filter((_, i) => parts[i] === 1).map(({ mask }) => mask), game.keys, fixed), { numbers } = movesFrom(all.map(({ mask }) => mask), game.keys, moves);
  const samples = [];
  all.forEach(({ grid, start }, i) => {
    // The first picture of the end belongs to the round: it shows what the loss led to.
    const lost = parts[i] === 0 && parts[i - 1] === -1 && !start;
    if (lost) samples.at(-1).lost = true;
    if (parts[i] || lost) samples.push({ grid: Uint8Array.from(grid), move: numbers[i], start: start || !lost && !parts[i - 1], good: parts[i] === 1 });
  });
  return { moves, samples };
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

// Games WormDive learned to play, by watching the person and by practice, or that somebody else shared.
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

  async save(game) {
    await fs.promises.mkdir(this.folder, { recursive: true });
    await fs.promises.writeFile(this.file(game.id) + '.tmp', JSON.stringify(game), { mode: 0o600 });
    await fs.promises.rename(this.file(game.id) + '.tmp', this.file(game.id));
    this.items.set(game.id, game);
    this.onChange();
  }

  view() {
    const mine = [...this.items.values()];
    return {
      running: this.running && { id: this.running.id, what: this.running.what, note: this.running.note, progress: this.running.progress },
      games: mine.map(({ id, name, app, authors = [], made = '', from, score, random, mastered = false, recorded = 0, practiced = 0, history = [], stills = [], end, model, moves, versions = [], restart }) => ({
        id, name, app, authors, made, from, score, random, mastered, recorded, practiced, history, versions: versions.map(({ score }) => ({ score })), ready: !!model, moves: moves?.map((keys) => keys.join('+') || 'nothing'),
        end, canPractice: !!model && !!end && !!restart, stills: stills.map(({ picture, times, columns, rows }) => ({ picture, times, columns, rows })),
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
    const base = plain(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'game';
    let id = base;
    for (let n = 2; this.items.has(id); n++) id = base + '-' + n;
    const game = { id, name: visible(60).parse(name), app: window.app, title: window.title, from: 'you', keys: WATCHED, added: new Date().toISOString() };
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
    let session;
    try {
      if (mode) session = this.controller.start('Games', title, mode, async () => {});
      const signal = session?.abort.signal ?? (running.abort = new AbortController()).signal;
      this.onChange();
      return await work(game, { session, signal, running, tell: (note, progress) => { Object.assign(running, { note, ...(progress && { progress }) }); this.onChange(); } });
    } catch (error) {
      if (!(session ?? running)?.abort?.signal.aborted) throw error;
    } finally {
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
    // Once for each time the game is opened
    if (this.alone !== window.handle) {
      if (await online(this.native, window)) throw new Error('“' + game.name + '” is an online game or has a program against cheating. WormDive learns and plays only games that are played alone.');
      this.alone = window.handle;
    }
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
      let away = Date.now() + 15_000, began = null, last = 0, resumed = true, next = performance.now();
      const most = MINUTES * 60 * RATE;
      while (!signal.aborted && parts.length < most) {
        const seen = await this.native.request('glance', { ...fields, ...shape, keys: game.keys, clicks: true });
        if (seen.held) {
          began ??= Date.now();
          away = Date.now() + 5000;
          parts.push(moment({ ...seen, start: resumed, grid: Buffer.from(seen.grid, 'base64') }, game.keys));
          resumed = false;
          if (Date.now() - last > 1000) { last = Date.now(); tell('Watching. Switch to another window when you are done.', { seconds: Math.round(parts.length / RATE) }); }
        } else {
          resumed = true;
          if (Date.now() > away) break;
        }
        next = Math.max(next + 1000 / RATE, performance.now());
        await delay(Math.max(1, next - performance.now()), undefined, { signal }).catch(() => {});
      }
      if (parts.length < RATE * 5) throw new Error('That was too short. Play for a minute or longer, with a few rounds that end.');
      const before = await fs.promises.readFile(this.file(id, '.play')).catch(() => Buffer.alloc(0)), size1 = HEAD + cells;
      const all = Buffer.concat([before.length % size1 ? Buffer.alloc(0) : before, ...parts]).subarray(-most * size1);
      await fs.promises.writeFile(this.file(id, '.play'), all, { mode: 0o600 });
      const seen = moments(all, cells), stills = stillPictures(seen);
      Object.assign(game, shape, {
        title: window.title, recorded: Math.round(seen.length / RATE),
        stills: stills.map(({ grid, times }) => ({ picture: Buffer.from(grid).toString('base64'), times, ...shape })),
      });
      await this.save(game);
    }).then(() => { const game = this.items.get(id); if (game?.recorded && (game.stills.length < 2 || game.end)) return this.learn(id, game.stills.length ? 0 : null); });
  }

  // Copies the way the person played. still: the number of the picture that shows the end of a round, or null.
  learn(id, still) {
    return this.job(id, 'learn', '', null, async (game, { signal, tell }) => {
      if (!game.columns) throw new Error('Let WormDive watch you play first.');
      tell('Learning from what it saw.');
      const { columns, rows } = game, all = moments(await fs.promises.readFile(this.file(id, '.play')), columns * rows), stills = stillPictures(all);
      let over = null;
      if (still !== null) {
        const chosen = stills[still];
        if (!chosen) throw new Error('That picture is gone. Record a little more.');
        over = endOf(chosen, all, columns, rows);
        game.over = { ...over, look: Buffer.from(over.look).toString('base64') };
        const counts = new Map();
        for (const restart of chosen.restarts.filter(Boolean)) { const name = JSON.stringify(restart.mask ? { keys: keysOf(restart.mask, game.keys).slice(0, 1) } : { click: restart.click }); counts.set(name, (counts.get(name) ?? 0) + 1); }
        game.restart = counts.size ? JSON.parse([...counts].sort((a, b) => b[1] - a[1])[0][0]) : null;
        game.end = true;
      } else Object.assign(game, { over: null, restart: null, end: false });
      const { moves, samples } = lessonFrom(all, game, game.practiced ? game.moves : null);
      const thread = new TrainingThread();
      try {
        if (game.practiced && game.state) await thread.resume(game.state);
        else await thread.create({ columns, rows, frames: 2, rate: RATE, moves, over: game.over, seed: 1 + Math.floor(Math.random() * 1e6) });
        const result = await thread.imitate(samples, {
          signal, onProgress: ({ epoch, epochs }) => tell('Learning from what it saw.', { share: epoch / epochs }),
        });
        const had = game.practiced ? { model: game.model, score: game.score } : null;
        Object.assign(game, { moves, state: await thread.state(), copied: { right: result.accuracy, guess: result.commonest }, from: 'you' });
        // A version that practiced is better than a new copy, until practice shows otherwise.
        game.model = had?.model ?? await thread.model();
        await this.save(game);
      } finally { thread.close(); }
    });
  }

  // What the person showed, for practice to learn from it again. Null when the recording was deleted.
  async samples(game) {
    const data = await fs.promises.readFile(this.file(game.id, '.play')).catch(() => null);
    if (!data?.length || !game.moves || !game.over) return null;
    const { samples } = lessonFrom(moments(data, game.columns * game.rows), game, game.moves);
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

  // Brings the game to a new round.
  async restart(game, session, signal, over) {
    for (let tries = 0; ; tries++) {
      const { fields } = await this.place(game, session);
      const { grid } = await this.native.request('glance', { ...fields, columns: game.columns, rows: game.rows });
      if (!over(Buffer.from(grid, 'base64'))) return;
      if (tries === 8 || !game.restart) throw new Error(game.restart ? 'The game did not start again. Start a round yourself, then try once more.' : 'WormDive does not know how a new round starts.');
      const { area } = fields, spot = game.restart.click;
      const action = spot ? { type: 'click', button: 'left', count: 1, x: Math.round(area.x + spot.x * (area.toX - area.x) / 1000), y: Math.round(area.y + spot.y * (area.toY - area.y) / 1000) } : { type: 'press', keys: game.restart.keys };
      await this.native.request('action', { ...fields, speed: 'fast', action });
      // Some games show a menu or fade in first.
      for (let i = 0; i < 6; i++) {
        await delay(150, undefined, { signal });
        const next = await this.native.request('glance', { ...fields, columns: game.columns, rows: game.rows });
        if (!over(Buffer.from(next.grid, 'base64'))) return;
      }
    }
  }

  environment(game, session, signal, tell) {
    const model = readModel(game.model), over = game.over ? { ...game.over, look: Buffer.from(game.over.look, 'base64') } : model.over;
    const isOver = (grid) => !!over && showsEnd(grid, model.columns, over);
    const screen = screenGame(this.native, { ...model, over }, {
      fields: async () => (await this.place(game, session)).fields,
      restart: () => this.restart({ ...game, columns: model.columns, rows: model.rows }, session, signal, isOver),
    });
    return {
      round: async (wish) => {
        for (;;) {
          this.controller.require(session, signal);
          try { return await screen.round({ ...wish, signal }); }
          catch (error) {
            this.controller.require(session, signal);
            // The person took over or looked at something else. That round does not count.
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
      if (!game.model || !game.over) throw new Error('Let WormDive watch you play first, and pick the picture that shows the end of a round.');
      const samples = await this.samples(game);
      if (!game.state) throw new Error('This game was shared by someone else. Record your own play to train it further.');
      const { window } = await this.place(game, session);
      await this.controller.focusWindow(session, window, signal);
      const thread = new TrainingThread(), already = game.practiced ?? 0;
      let saving = Date.now(), progress;
      const old = { model: game.model, score: game.score };
      const keep = async () => {
        const state = await thread.state();
        // The better of the two stays: what was there before, or the best of this practice.
        if (state.best && (old.score === undefined || state.best.average >= old.score)) Object.assign(game, { model: await thread.model(), score: Math.round(state.best.average * 10) / 10 });
        Object.assign(game, { state, practiced: Math.round(already + (progress?.seconds ?? 0) - (began ?? 0)) });
        await this.save(game);
      };
      let began = null;
      try {
        await thread.resume(game.state);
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
          if (old.score !== undefined && game.score > old.score) { game.versions = [...(game.versions ?? []), old].slice(-KEPT); await this.save(game).catch(() => {}); }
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
      const over = model.over && ((grid) => showsEnd(grid, model.columns, model.over));
      let rounds = 0;
      while (!signal.aborted) {
        tell('Playing. Touch the mouse or the keyboard to take over.', { round: ++rounds });
        if (over) await this.restart({ ...game, columns: model.columns, rows: model.rows }, session, signal, over);
        const result = await this.native.request('play', { ...playFields(model), ...(await this.place(game, session)).fields, duration: 600_000, explore: 0, hold: 1, record: false });
        if (result.ended === 'stopped' || result.ended === 'window') return;
        if (result.ended === 'over' && !game.restart) return;
      }
    }).catch((error) => { if (!/Paused for user/.test(error.message)) throw error; });
  }

  async back(id) {
    const game = this.get(id), last = game.versions?.pop();
    if (!last) throw new Error('There is no earlier version.');
    await this.save(Object.assign(game, last));
  }

  async remove(id) {
    if (this.running?.id === id) throw new Error('Stop the game first.');
    this.get(id);
    this.items.delete(id);
    await Promise.all([this.file(id), this.file(id, '.play')].map((file) => fs.promises.rm(file, { force: true })));
    this.onChange();
  }

  async forgetRecording(id) {
    const game = this.get(id);
    await fs.promises.rm(this.file(id, '.play'), { force: true });
    await this.save(Object.assign(game, { recorded: 0, stills: [] }));
  }

  // Exactly what a shared file contains, and nothing else. by: who made it. Without it, the names used last.
  share(id, by) {
    const game = this.get(id), made = new Date(), two = (number) => String(number).padStart(2, '0');
    if (!game.model || !game.score) throw new Error('Let WormDive practice this game first, so that others know how well it plays.');
    const file = { format: SHARED, version: 1, name: game.name, app: game.app, authors: by ?? game.authors ?? [...this.items.values()].findLast(({ from, authors }) => from !== 'shared' && authors)?.authors ?? [],
      made: made.getFullYear() + '-' + two(made.getMonth() + 1) + '-' + two(made.getDate()), score: game.score, minutes: Math.round((game.practiced ?? 0) / 60), restart: game.restart ?? null, model: game.model };
    const text = JSON.stringify(file, null, 1) + '\n';
    readShared(text);
    const { columns, rows, base, moves, over } = readModel(game.model);
    return { name: game.id + '.json', text, about: { name: file.name, app: file.app, authors: file.authors, made: file.made, score: file.score, minutes: file.minutes, moves: moves.map((keys) => keys.join('+') || 'nothing'), size: text.length,
      restart: file.restart && (file.restart.keys?.join('+') ?? 'a click'), end: over && { picture: Buffer.from(over.look).toString('base64'), columns: over.width, rows: over.height }, picture: Buffer.from(base).toString('base64'), columns, rows } };
  }

  async install(id, text) {
    const file = readShared(text), old = this.items.get(id);
    if (old && old.from !== 'shared') throw new Error('You already have a game of your own with this name.');
    await this.save({
      id, name: file.name, app: file.app, authors: file.authors, made: file.made, title: file.name, from: 'shared', keys: WATCHED, model: file.model, score: file.score, practiced: file.minutes * 60, restart: file.restart, end: !!file.model.over, mark: sha256(text),
      added: new Date().toISOString(), versions: old ? [...(old.versions ?? []), { model: old.model, score: old.score }].slice(-KEPT) : [],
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

module.exports = { Games, GameStore, readShared, movesFrom, playParts, stillPictures, endOf, moment, moments, gridFor, sha256 };
