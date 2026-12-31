const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { SECRET } = require('./memory.cjs');
const { words } = require('./match.cjs');

// What buttons without a name are: known from an earlier time, or by the look of their icon. All of it happens on this PC.

// From here on it is sure enough to click it without the AI, and to tell the AI what it could be.
const ACT = 0.88, TELL = 0.55;
// What people call it, where the kind of icon has another name.
const NAMES = {
  'add circle': 'add', 'close circle': 'close', 'check circle': 'check', 'double check': 'check all', 'photo camera': 'photo camera', show: 'eye', 'hang up': 'end call', 'call off': 'end call', 'skip next': 'next', 'skip previous': 'previous',
  'chevron left': 'back', 'chevron right': 'next', 'chevron down': 'expand', 'chevron up': 'collapse', down: 'down arrow', up: 'up arrow', cursor: 'pointer', select: 'selection', headline: 'heading', 'share arrow': 'share', 'open folder': 'open folder',
  'hash': 'number sign', pin: 'pin', 'line chart': 'chart', bolt: 'lightning',
};
// Whether these are on shows in the icon: crossed out is off. A bell can also just open the notifications, so there only crossed out says something.
const TELLS = new Set(['microphone', 'camera', 'sound', 'headphones']);
// Says how a box is set and not what it is for.
const EMPTY = new Set(['other', 'checked', 'square', 'circle', 'line', 'remove', 'bold off', 'text off']);
const APPS = 60, EACH = 80, SMALL = 16, ALIKE = 0.93, KEPT = 4000, PATIENCE = 700;

// For somebody who asked for just this, one button that probably shows it is enough, as long as no other one does.
const likely = (controls, least) => controls.map((control) => control.maybe && !control.name && !control.looks && control.sure >= least ? { ...control, looks: control.maybe } : control);

const fits = ({ width, height }) => width >= 5 && height >= 5 && width <= 128 && height <= 128;
const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
const inside = (one, other) => { const [x, y] = middle(one); return x >= other.x && y >= other.y && x <= other.x + other.width && y <= other.y + other.height; };

// What an icon looks like in a few numbers, to know it again.
function print(view) {
  const side = Math.sqrt(view.length), step = side / SMALL, out = new Uint8Array(SMALL * SMALL);
  for (let y = 0; y < SMALL; y++) for (let x = 0; x < SMALL; x++) {
    let sum = 0;
    for (let v = 0; v < step; v++) for (let u = 0; u < step; u++) sum += view[(y * step + v) * side + x * step + u];
    out[y * SMALL + x] = sum / step / step;
  }
  return out;
}
function likeness(a, b) {
  let ab = 0, aa = 0, bb = 0, ma = 0, mb = 0;
  for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; }
  ma /= a.length; mb /= b.length;
  for (let i = 0; i < a.length; i++) { const p = a[i] - ma, q = b[i] - mb; ab += p * q; aa += p * p; bb += q * q; }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

// “the Mute button” is Mute. Null for what is no name of a button, or could be private.
function cleaned(name) {
  const text = String(name ?? '').replace(/\s+/g, ' ').trim().replace(/^(?:the|a|an)\s+/i, '').replace(/\s*\([^)]*\)$/, '').replace(/\s+(?:button|icon|symbol|control)$/i, '').trim();
  return text.length > 1 && text.length <= 40 && words(text).length <= 5 && !/\d{3,}|[@\\/]|\.\w{2,4}\b/.test(text) && !SECRET.test(text) ? text : null;
}

class Icons {
  constructor({ native, sense, file, on = () => true }) {
    Object.assign(this, { native, sense, file, on, seen: new Map(), apps: new Map(), asked: new Set(), ready: null, timer: null });
  }

  load() {
    return this.ready ??= fs.readFile(this.file, 'utf8').then((text) => {
      for (const [app, list] of Object.entries(JSON.parse(text))) this.apps.set(app, list.map(({ name, look }) => ({ name, look, print: new Uint8Array(Buffer.from(look, 'base64')) })).filter((one) => one.print.length === SMALL * SMALL));
    }).catch(() => {});
  }

  // The same picture is only looked at once. The main process stays free for others in between.
  async judge({ data, width, height }) {
    const key = createHash('sha1').update(data).update(width + ' ' + height).digest('base64');
    let one = this.seen.get(key);
    if (one === undefined) {
      const found = this.sense.see(Buffer.from(data, 'base64'), width, height);
      one = found && { solid: found.solid, print: found.view && print(found.view), key, guess: found.guesses[0] ?? null };
      if (this.seen.size > KEPT) for (const old of [...this.seen.keys()].slice(0, KEPT / 4)) this.seen.delete(old);
      this.seen.set(key, one);
      await new Promise((resolve) => setImmediate(resolve));
    }
    return one;
  }

  // called: a name it was given before. looks: what the icon surely shows. maybe: what it probably shows.
  about(app, one) {
    if (!one?.print) return {};
    const known = this.on() && (this.apps.get(app?.toLowerCase()) ?? []).map((entry) => ({ entry, like: likeness(entry.print, one.print) })).sort((a, b) => b.like - a.like)[0];
    const about = { print: one.print, key: one.key };
    if (known?.like >= ALIKE) return { ...about, called: known.entry.name };
    const { label, sure } = one.guess ?? {};
    if (!label || EMPTY.has(label) || sure < TELL) return about;
    const crossed = label.endsWith(' off') && !NAMES[label], kind = crossed ? label.slice(0, -4) : label, name = NAMES[label] ?? NAMES[kind] ?? kind;
    return { ...about, [sure >= ACT ? 'looks' : 'maybe']: name, sure, ...(crossed ? { on: false } : TELLS.has(kind) && { on: true }) };
  }

  async pieces(window, more) {
    const answer = await this.native.request('icons', { window, ...more });
    return Array.isArray(answer?.items) ? answer.items : [];
  }

  // Adds to controls without a name what they are.
  async name(seen, controls) {
    const open = controls.filter((control) => !control.name && !control.print && !control.hidden && fits(control)).slice(0, 80);
    if (!open.length || !seen.foreground) return;
    await this.load();
    const pieces = await this.pieces(seen.foreground, { boxes: open.map(({ x, y, width, height }) => [x, y, width, height]) });
    for (const piece of pieces) {
      const control = open.find((one) => Math.abs(one.x - piece.x) < 3 && Math.abs(one.y - piece.y) < 3 && Math.abs(one.width - piece.width) < 5 && Math.abs(one.height - piece.height) < 5);
      if (!control) continue;
      const { on, ...about } = this.about(seen.app, await this.judge(piece));
      Object.assign(control, about, typeof control.on !== 'boolean' && on !== undefined && { on });
    }
  }

  // Icons that the app does not describe at all, as controls. known: what it does describe.
  async drawn(seen, known = []) {
    if (!seen.foreground) return [];
    await this.load();
    const named = known.filter(({ kind }) => !['document', 'image'].includes(kind)), found = [];
    const pieces = await this.pieces(seen.foreground), until = Date.now() + PATIENCE;
    for (const piece of pieces) {
      // What was looked at stays known, so the next time it gets further.
      if (Date.now() > until) break;
      if (named.some((control) => inside(piece, control))) continue;
      const about = this.about(seen.app, await this.judge(piece));
      if (about.called || about.looks || about.maybe) found.push({ kind: 'button', name: '', x: piece.x, y: piece.y, width: piece.width, height: piece.height, hidden: false, drawn: true, ...about });
    }
    return found;
  }

  // The squares of a palette. Six or more of one size belong together, and a single one is just something colored.
  async colors(seen) {
    if (!seen.foreground) return [];
    const all = (await this.pieces(seen.foreground, { colors: true })).filter(({ color }) => Array.isArray(color));
    return all.filter((one) => all.filter((other) => Math.abs(one.width - other.width) < 4 && Math.abs(one.height - other.height) < 4 && (Math.abs(one.x - other.x) < one.width * 14 && Math.abs(one.y - other.y) < one.height * 8)).length >= 6);
  }

  // What is at a point that somebody is about to click: { print, called, looks, … }, or null.
  async at(seen, [x, y], control) {
    if (!seen.foreground) return null;
    await this.load();
    const own = control?.width > 0 && fits(control) ? [[control.x, control.y, control.width, control.height]] : null;
    const [piece] = (await this.pieces(seen.foreground, own && { boxes: own })).filter((one) => x >= one.x - 3 && y >= one.y - 3 && x <= one.x + one.width + 3 && y <= one.y + one.height + 3).sort((a, b) => a.width * a.height - b.width * b.height);
    return piece ? this.about(seen.app, await this.judge(piece)) : null;
  }

  // Keeps what a button without a name is called in this app.
  learn(app, one, given) {
    const name = cleaned(given), key = app?.toLowerCase();
    if (!this.on() || !name || !key || !one?.print) return false;
    const list = this.apps.get(key) ?? [], now = Date.now();
    // It was clicked somewhere else a moment ago, so that was the wrong one.
    const kept = list.filter((entry) => likeness(entry.print, one.print) < ALIKE && !(entry.name.toLowerCase() === name.toLowerCase() && now - (entry.at ?? 0) < 90_000));
    kept.push({ name, print: one.print, look: Buffer.from(one.print).toString('base64'), at: now });
    this.apps.delete(key);
    this.apps.set(key, kept.slice(-EACH));
    while (this.apps.size > APPS) this.apps.delete(this.apps.keys().next().value);
    this.save();
    return true;
  }

  // Whether the tip of a button is still to be read. Each is asked for once.
  fresh(app, { key, called, looks }) {
    const mark = app?.toLowerCase() + ' ' + key;
    return !!key && !called && !looks && !this.asked.has(mark);
  }
  tried(app, { key }) { this.asked.add(app?.toLowerCase() + ' ' + key); }

  clear() { this.apps.clear(); this.asked.clear(); return this.write(); }

  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.write().catch(() => {}); }, 5000);
    this.timer.unref?.();
  }

  async write() {
    await this.load();
    const text = JSON.stringify(Object.fromEntries([...this.apps].map(([app, list]) => [app, list.map(({ name, look }) => ({ name, look }))])));
    await fs.writeFile(this.file + '.tmp', text, { mode: 0o600 });
    await fs.rename(this.file + '.tmp', this.file);
  }
}

module.exports = { Icons, likely, cleaned, likeness, print, ACT };
