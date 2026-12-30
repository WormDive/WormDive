const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { z } = require('zod');
const { ModelDownload } = require('./model-download.cjs');
const { sizeFor } = require('./ui/object-sense.js');

// DINOv2 small by Meta, Apache 2.0. One fixed version, and the file is checked.
const SOURCE = 'https://huggingface.co/onnx-community/dinov2-small/resolve/8b1f705a3a7f6f062f6bdd21986c1583d3ef105d/';
const FILES = [{ name: 'onnx/model.onnx', size: 88532934, hash: 'f22797eabf810a75e41de68d378541ebea372122b25c4ce3ef25ff618250c20a' }];

// FINE and COARSE: squares in a picture. A PC without a fast graphics card gets fewer. CLOSE: how much nearer a small area is looked at.
const FINE = 1296, COARSE = 576, SLOW = 150, CLOSE = 4, MOST = 24, EXAMPLES = 8, REST = 180_000, ANSWER = 60_000;
// What programs against cheating are called. A game that brings one is played against others, and may close the account of whoever uses this.
const GUARD = /easy.?anti.?cheat|^eac(?:$|[ _.-])|battl.?eye|^be(?:client|service|launcher)|_be\.exe$|anti.?cheat|ricochet|faceit|nprotect|gameguard|xigncode|^equ8|start_protected_game|byfron|hyperion/i;
const ONLINE = /^roblox(?!studio)/i;
// Folders that hold many programs. What is beside the game there belongs to others.
const SHARED = /^(?:common|steamapps|program files.*|programs|windowsapps|(?:my |epic )?games|system32|windows|desktop|downloads|documents|users)$|^$/i;

const name = z.string().trim().min(1).max(40).regex(/^[^\p{Cc}\p{Cf}]*$/u);
const packed = z.string().max(1_000_000).regex(/^[A-Za-z0-9+/]*=*$/);
const kept = z.object({
  app: z.string().max(200), title: z.string().max(300), name: z.string().max(60), alone: z.boolean(),
  objects: z.array(z.object({
    name, picture: z.string().max(60_000).regex(/^data:image\/png;base64,/).nullable(),
    examples: z.array(z.object({ own: packed, others: packed, wrong: packed, colors: z.array(z.number()).length(13).nullable() })).min(1).max(EXAMPLES),
  })).max(MOST),
});

const plain = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const numbers = (text) => { const data = Buffer.from(text, 'base64'); return new Int8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length)); };
const text = (data) => Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64');

// Whether a program against cheating lies next to the game, or in one of the two folders above.
async function guarded(file) {
  if (!file) return false;
  let folder = path.dirname(file);
  if (GUARD.test(path.basename(file))) return true;
  for (let i = 0; i < 3 && !SHARED.test(path.basename(folder)); i++, folder = path.dirname(folder))
    if ((await fs.readdir(folder).catch(() => [])).some((entry) => GUARD.test(entry))) return true;
  return false;
}

// Whether this is a game against other people, where help from a program is cheating.
async function online(native, window) { return ONLINE.test(window.app) || guarded(await native.request('program', { process: window.process }).catch(() => null)); }

// Objects that WormDive learned to recognize, for each game. The numbers that describe them stay on this PC. page: opens the hidden page that does the recognizing.
class Objects {
  constructor({ folder, model, native, page, onChange = () => {}, ...options }) {
    Object.assign(this, { folder, native, page, onChange, waiting: new Map(), next: 0, games: new Map(), squares: FINE });
    this.model = new ModelDownload(model, { source: SOURCE, files: FILES, onChange, ...options });
  }

  // Each game has a file of its own.
  file(key) { return path.join(this.folder, createHash('sha256').update(key).digest('hex').slice(0, 24) + '.json'); }

  async load() {
    for (const entry of await fs.readdir(this.folder).catch(() => [])) {
      try {
        const game = kept.parse(JSON.parse(await fs.readFile(path.join(this.folder, entry), 'utf8')));
        this.games.set(this.keyOf(game), game);
      } catch { /* A damaged file is left alone. */ }
    }
  }

  keyOf({ app, title }) { return plain(app) + '\n' + plain(title); }

  async save(game) {
    const file = this.file(this.keyOf(game));
    await fs.mkdir(this.folder, { recursive: true });
    await fs.writeFile(file + '.new', JSON.stringify(game));
    await fs.rename(file + '.new', file);
    this.games.set(this.keyOf(game), game);
    this.used = null;
    this.onChange();
  }

  view() {
    return { ...this.model.view, games: [...this.games].filter(([, { objects }]) => objects.length).map(([id, { name: game, objects }]) => ({ id, name: game, objects: objects.map(({ name, picture, examples }) => ({ name, picture, examples: examples.length })) })) };
  }

  // The game in a window. Many pages share one browser, so there the title belongs to it.
  async gameOf(handle) {
    const window = (await this.native.request('findWindows', { query: '' })).find((entry) => entry.handle === handle);
    if (!window) throw new Error('The game is not in front, or its window was closed. Bring it to the front, then observe again.');
    const browser = (await this.native.request('browsers').catch(() => []))?.some?.((entry) => plain(entry.name ?? entry) === plain(window.app));
    const about = { app: window.app.slice(0, 200), title: browser ? window.title.slice(0, 300) : '' };
    const name = (window.title || window.app).slice(0, 60);
    return { window, name, game: this.games.get(this.keyOf(about)) ?? { ...about, name, alone: false, objects: [] } };
  }

  // Only for games without other people. ask: gets the name of the game and gives whether the user plays it alone.
  async allow(handle, ask) {
    const { window, name, game } = await this.gameOf(handle);
    if (await online(this.native, window)) throw new Error('“' + name + '” is an online game or has a program against cheating. WormDive recognizes objects only in games that are played alone. Tell the user, and do not try it another way.');
    if (!this.model.installed) throw new Error('Object recognition is not on this PC yet. The user can download it in the WormDive window under Games, Objects. It is ' + Math.round(this.model.total / 1e6) + ' MB.');
    if (!game.alone) {
      if (!await ask(name)) throw new Error('The user did not confirm that this game is played alone. Do not recognize objects in it, and do not try it another way.');
      game.alone = true;
      await this.save(game);
    }
    return { window, game };
  }

  // Everything the page is asked for goes through here.
  async request(what, value) {
    clearTimeout(this.resting);
    const page = await (this.opened ??= this.open().catch((error) => { this.close(); throw error; }));
    const id = ++this.next;
    try {
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Recognizing took too long.')), ANSWER);
        this.waiting.set(id, { resolve, reject, timer });
        page.send(id, what, value);
      });
    } finally {
      clearTimeout(this.waiting.get(id)?.timer);
      this.waiting.delete(id);
      // It holds memory of the graphics card, so it does not stay for nothing.
      clearTimeout(this.resting);
      this.resting = setTimeout(() => { if (!this.waiting.size) this.close(); }, REST);
      this.resting.unref?.();
    }
  }

  async open() {
    const model = await fs.readFile(path.join(this.model.folder, FILES[0].name));
    const page = this.shown = await this.page(() => this.close(new Error('Recognizing stopped. Try again.')));
    const id = ++this.next;
    await new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject, timer: setTimeout(() => reject(new Error('Recognizing did not start.')), ANSWER) });
      page.send(id, 'start', { model });
    }).finally(() => { clearTimeout(this.waiting.get(id)?.timer); this.waiting.delete(id); });
    this.squares = FINE;
    this.slow = 0;
    return page;
  }

  // An answer of the page.
  answer({ id, value, error }) {
    const waiting = this.waiting.get(id);
    if (error) waiting?.reject(new Error(error)); else waiting?.resolve(value);
  }

  close(error = new Error('Recognizing was stopped.')) {
    clearTimeout(this.resting);
    this.shown?.close();
    this.shown = this.opened = this.used = null;
    for (const { reject } of this.waiting.values()) reject(error);
  }

  // image: what the user or the AI saw. area: where the window is in it, from 0 to 1. boxes and wrong go from 0 to 1 across the window.
  async learn(game, { name: given, image, area, boxes, wrong = [] }) {
    const called = name.parse(given), known = game.objects.find((object) => plain(object.name) === plain(called));
    if (!known && !boxes.length) throw new Error('Show “' + called + '” first, with a box around it.');
    if (!known && game.objects.length >= MOST) throw new Error('WormDive keeps up to ' + MOST + ' objects for a game. Remove one first.');
    const { example, picture } = await this.request('example', { image, area, boxes, wrong, squares: FINE });
    const entry = { own: text(example.own), others: text(example.others), wrong: text(example.wrong), colors: example.colors };
    const before = known?.examples ?? [];
    // The first example stays, because it was chosen with the most care.
    const examples = [...(before.length >= EXAMPLES ? [before[0], ...before.slice(2)] : before), entry];
    const object = { name: known?.name ?? called, picture: known?.picture ?? picture, examples };
    await this.save({ ...game, objects: known ? game.objects.map((other) => other === known ? object : other) : [...game.objects, object] });
    return object.name;
  }

  async forget(id, object) {
    const game = this.games.get(id);
    if (!game) return;
    const objects = game.objects.filter(({ name }) => name !== object);
    if (objects.length) return this.save({ ...game, objects });
    await fs.rm(this.file(id), { force: true });
    this.games.delete(id);
    this.used = null;
    this.onChange();
  }

  // Whether a request names something that was learned, also more than one of it.
  mentioned(said) {
    const heard = ' ' + plain(said) + ' ';
    return [...this.games.values()].some(({ objects }) => objects.some(({ name }) => heard.includes(' ' + plain(name) + ' ') || heard.includes(' ' + plain(name) + 's ')));
  }

  // The names as they are kept.
  named(game, wanted) {
    if (!game.objects.length) throw new Error('No object of this game is known yet. Use learn_object first.');
    return (wanted ?? game.objects.map(({ name }) => name)).map((one) => {
      const found = game.objects.find((object) => plain(object.name) === plain(one));
      if (!found) throw new Error('“' + one + '” is not known in this game. Known: ' + game.objects.map(({ name }) => name).join(', ') + '.');
      return found.name;
    });
  }

  // Hands the page what is known of a game, unless it has that already.
  async use(game) {
    const id = this.keyOf(game);
    if (this.used === id && this.opened) return;
    await this.request('use', { objects: game.objects.map(({ name, examples }) => ({ name, examples: examples.map((entry) => ({ own: numbers(entry.own), others: numbers(entry.others), wrong: numbers(entry.wrong), colors: entry.colors })) })) });
    this.used = id;
  }

  // The first picture of a size takes longer on every PC.
  took(time) {
    this.slow = time > SLOW ? (this.slow ?? 0) + 1 : 0;
    if (this.slow > 3) this.squares = COARSE;
  }

  // For the watcher: one object of the game in a window. look(image): what of the game is in a picture of that window, as { name, sure }.
  async watch(handle, wanted, ask) {
    const { game } = await this.allow(handle, ask), [name] = this.named(game, [wanted]);
    return { name, look: async (image) => {
      // It may have been taught again or forgotten meanwhile.
      const now = this.games.get(this.keyOf(game));
      if (!now?.objects.some((object) => object.name === name)) throw new Error('“' + name + '” is not known any more.');
      await this.use(now);
      const { things, took } = await this.request('spot', { image: Buffer.from(image, 'base64'), squares: this.squares });
      this.took(took);
      return things.map((thing) => ({ name: thing.name, sure: thing.sure }));
    } };
  }

  // Where they are now. look: { display, foreground, generation }. area: the part of the screen to search, in points.
  async find(game, names, look, area) {
    await this.use(game);
    // A small part of the window is looked at from nearer, which finds smaller things.
    const whole = Math.max(1, look.window.width * look.window.height), share = area.width * area.height / whole;
    const { width, height } = sizeFor(area.width, area.height, Math.max(64, Math.min(1, share * CLOSE) * this.squares));
    const seen = await this.native.request('see', { display: look.display, foreground: look.foreground, generation: look.generation, area, width, height });
    const { things, took } = await this.request('find', { data: Buffer.from(seen.data, 'base64'), width, height, names });
    this.took(took);
    const x = (value) => Math.round(seen.area.x + value * seen.area.width), y = (value) => Math.round(seen.area.y + value * seen.area.height);
    return { at: seen.at, things: things.map((thing) => ({ name: thing.name, sure: thing.sure, x: x(thing.x), y: y(thing.y), left: x(thing.left), top: y(thing.top), right: x(thing.right), bottom: y(thing.bottom) })) };
  }

  dispose() { this.model.cancel(); this.close(); }
}

module.exports = { Objects, guarded, online };
