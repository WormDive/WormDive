// The shape tools and brushes that a drawing app brings along, found by their names on the screen.
const plain = (name) => name.toLowerCase().replace(/[\u200e\u200f]/g, '').replace(/\s+(?:tool|shape)$/, '').trim();
const visible = ({ controls }) => controls.filter(({ kind, hidden, elsewhere }) => !hidden && !elsewhere && kind !== 'document' && kind !== 'field');

// Buttons that scroll through a list of shapes or open the rest of it.
const MORE = [/^(?:row down|more|more shapes|show more|all shapes|shapes)$/i, /^(?:row up)$/i];
// Other tools of the same size, and those that need more than one drag.
const OTHER = /\b(?:pencil|pen|brush|marker|crayon|eraser?|text|select(?:ion)?|lasso|crop|picker|fill|bucket|gradient|zoom|magnifier|move|hand|pan|transform|polygon|polyline|curve|line|path|freehand)\b/;
const OUTLINE = /^(?:shape )?outline$/i, FILL = /^(?:shape )?fill$/i, NONE = /^(?:no|none|without)\b/i, SOLID = /^solid\b/i;
const SIZE = /^(?:brush |line |stroke )?(?:size|thickness|width)$/i, SECOND = /^(?:colou?r ?2|secondary colou?r|background colou?r)$/i;

const LEFT = /\bleft\b|counter|anti-?clockwise|\b270\b|\bccw\b/i;
// Whether a menu entry or button turns or mirrors in the wanted way.
const turns = (name, { turn, flip }) => flip ? /flip|mirror/i.test(name) && new RegExp(flip, 'i').test(name) :
  turn === 180 ? /rotat|turn/i.test(name) && /180/.test(name) : /rotat|turn/i.test(name) && !/180|flip/i.test(name) && (turn < 0 ? LEFT.test(name) : !LEFT.test(name) && /right|clockwise|\b90\b|\bcw\b/i.test(name));

const TEXT = /^(?:horizontal )?(?:text|type)(?: tool| box)?$|^(?:add|insert) text$/i;
const FIELDS = { size: /^(?:font |text )?size$/i, font: /^(?:font(?: family| name)?|typeface)$/i };
const STYLES = { bold: /^bold$/i, italic: /^italics?$/i, underline: /^underlined?$/i, strike: /^strike ?(?:through|out)$/i };

class OwnTools {
  // list: what is on the screen now. press and escape: one click or Escape in the window that was in front then.
  // front: only which window is in front, which is much quicker to find out than the list.
  constructor({ list, front, press, escape, wait, check, brush, bucket }) {
    Object.assign(this, { list, front, press, escape, wait, check, main: brush, bucket });
    // Tools stay where they are, so the list is read again only after something moved.
    this.known = null;
    this.set = {};
    this.button = null;
    this.second = false;
    // The brush the app had before another one was picked.
    this.brush = null;
    this.absent = new Set();
  }

  async look(fresh) { return this.known = (!fresh && this.known) || await this.list(); }

  // Opens a menu and picks from it. The menu is closed again when it does not have the entry.
  async choose(opener, seen, wanted, spots = [undefined]) {
    const before = new Set(visible(seen).map(({ name, x, y }) => name + x + ',' + y));
    let picked = null;
    for (const spot of spots) {
      await this.press(opener, seen, spot);
      let last = '', tries = 0;
      for (let until = Date.now() + 900; Date.now() < until;) {
        await this.wait(60);
        const now = await this.list(), added = visible(now).filter(({ name, x, y }) => name && !before.has(name + x + ',' + y));
        const entry = wanted(added);
        if (!entry) {
          if (tries && now.foreground === seen.foreground) return picked;
          continue;
        }
        // A menu slides open, so its entries are clicked once they stand still.
        const place = [entry.x, entry.y, now.foreground].join();
        if (place !== last) { last = place; continue; }
        if (++tries > 2) break;
        picked = { entry, added };
        await this.press(entry, now);
        // Entries of a list inside the window can stay in view.
        if (now.foreground === seen.foreground) return picked;
        for (const end = Date.now() + 500; Date.now() < end;) {
          if (await this.front() === seen.foreground) return picked;
          await this.wait(50);
        }
        last = '';
        until = Date.now() + 900;
      }
      picked = null;
      const now = await this.list();
      if (now.foreground !== seen.foreground) await this.escape(now);
    }
    this.check();
    return null;
  }

  // The names of all shape tools. They sit in one list, so they look like the tool for a rectangle or an oval, whatever they are called.
  async names() {
    const found = new Set();
    let seen = await this.look();
    const like = visible(seen).find(({ name }) => /^(?:rectangle|square|oval|ellipse|circle|triangle)$/.test(plain(name)));
    if (!like) return [];
    const add = () => {
      const before = found.size;
      for (const { name, kind, width, height } of visible(seen))
        if (name && kind === like.kind && Math.abs(width - like.width) < 3 && Math.abs(height - like.height) < 3 && !OTHER.test(plain(name))) found.add(name);
      return found.size > before;
    };
    add();
    for (let turn = 0; turn < 6; turn++) {
      const next = visible(seen).find(({ name }) => MORE[0].test(name)), front = seen.foreground;
      if (!next) break;
      await this.press(next, seen);
      await this.wait(120);
      seen = await this.look(true);
      const more = add();
      if (seen.foreground !== front) { await this.escape(seen); await this.look(true); break; }
      if (!more) break;
    }
    return [...found];
  }

  // Turns or mirrors what is selected, or else the whole picture, with the app's own command.
  async turn(change) {
    const seen = await this.look(true), fits = (entries) => entries.find(({ name }) => name && turns(name, change));
    const direct = fits(visible(seen));
    if (direct) { await this.press(direct, seen); return true; }
    for (const opener of [/^(?:rotate|flip)\b/i, /^(?:image|transform|arrange|edit)$/i]) {
      const button = visible(seen).find(({ name }) => opener.test(name));
      if (button && await this.choose(button, seen, fits)) return true;
    }
    return false;
  }

  // Selects a rectangle of the picture. False when the app has no such tool.
  async selects() {
    const seen = await this.look(true), tool = [/^rectang\w+ (?:select|marquee)/i, /^select(?:ion)?(?: tool)?$/i].map((pattern) => visible(seen).find(({ name }) => pattern.test(name))).find(Boolean);
    if (tool) await this.press(tool, seen);
    return !!tool;
  }

  async textTool() {
    if (this.absent.has('text')) return false;
    const seen = await this.look(), tool = visible(seen).find(({ name, kind }) => kind !== 'tab' && TEXT.test(name));
    if (!tool) { this.absent.add('text'); return false; }
    await this.press(tool, seen);
    this.known = null;
    return true;
  }

  // The fields for font and size, once the app shows them.
  async textFields() {
    for (const until = Date.now() + 1500; ;) {
      const seen = await this.look(true), field = (pattern) => seen.controls.find(({ kind, name, hidden, elsewhere }) => kind === 'field' && !hidden && !elsewhere && pattern.test(name));
      const found = { seen, size: field(FIELDS.size), font: field(FIELDS.font) };
      if (found.size || Date.now() > until) return found;
      await this.wait(80);
    }
  }

  // Enters a font or a size in its field. False when the app does not take it.
  async enter(what, value, { keys, type }) {
    const wanted = String(value).toLowerCase();
    for (let tries = 0; tries < 3; tries++) {
      const { [what]: field, seen } = await this.textFields();
      if (!field) return false;
      if (field.value?.toLowerCase() === wanted) return true;
      await this.press(field, seen);
      await keys('ControlKey', 'A');
      await type(String(value));
      // What the field added on its own is still selected.
      await keys('Delete');
      await keys('Return');
      await this.wait(120);
    }
    const { [what]: field } = await this.textFields();
    return field?.value?.toLowerCase() === wanted;
  }

  // Turns bold, italic, and the like on or off. colors: what is on the screen at some places. False when a wanted one is missing.
  async styles(wanted, seen, colors) {
    const list = Object.entries(STYLES).map(([style, pattern]) => ({ style, button: visible(seen).find(({ name }) => pattern.test(name)) }));
    if (list.some(({ style, button }) => wanted[style] && !button)) return false;
    const there = list.filter(({ button }) => button);
    if (!there.length) return true;
    // Not every app says whether a button is on, but one that is on has another background than those that are off.
    // Most buttons that are off look like the bar around them.
    const shades = await colors(there.flatMap(({ button: { x, y, width } }) => [{ x: x + 3, y: y + 3 }, { x: x + width / 2, y: y - 2 }]).map(({ x, y }) => ({ x: Math.round(x), y: Math.round(y) })));
    const back = shades.filter((_, index) => index % 2 === 0), most = (list) => list.toSorted((a, b) => list.filter((shade) => shade === b).length - list.filter((shade) => shade === a).length)[0];
    const bar = most(shades.filter((_, index) => index % 2)), off = back.includes(bar) || new Set(back).size === 1 && there.length > 1 && Object.values(this.styled ?? {}).filter(Boolean).length === there.length ? bar : most(back);
    for (const [index, { style, button }] of there.entries()) if ((button.on ?? back[index] !== off) !== !!wanted[style]) await this.press(button, seen);
    this.styled = wanted;
    return true;
  }

  // The app can show other buttons while text is written. This brings a tool back into view.
  async back(tool) {
    const find = (seen) => tool && visible(seen).find(({ name, kind, x, y }) => name === tool.name && kind === tool.kind && x === tool.x && y === tool.y);
    let seen = await this.look(true);
    const tabs = visible(seen).filter(({ kind }) => kind === 'tab').sort((a, b) => /^home$/i.test(b.name) - /^home$/i.test(a.name));
    for (const tab of tabs.slice(0, 4)) {
      if (find(seen)) break;
      await this.press(tab, seen);
      await this.wait(150);
      seen = await this.look(true);
    }
    return !tool || !!find(seen);
  }

  // Picks a shape tool by one of its names.
  async shape(names) {
    const key = names.join();
    if (this.absent.has(key)) return null;
    const find = (seen) => visible(seen).find(({ name }) => names.some((wanted) => plain(wanted) === plain(name)));
    let seen = await this.look(), tool = find(seen);
    for (const more of MORE) {
      for (let turn = 0; turn < 4 && !tool; turn++) {
        const next = visible(seen).find(({ name }) => more.test(name));
        if (!next) break;
        const places = JSON.stringify(visible(seen).map(({ name, x, y }) => [name, x, y]));
        await this.press(next, seen);
        await this.wait(120);
        const front = seen.foreground;
        seen = await this.look(true);
        tool = find(seen);
        if (!tool && seen.foreground !== front) { await this.escape(seen); seen = await this.look(true); break; }
        // At the end of the list nothing moves any more.
        if (JSON.stringify(visible(seen).map(({ name, x, y }) => [name, x, y])) === places) break;
      }
    }
    if (!tool) { this.absent.add(key); return null; }
    await this.press(tool, seen);
    return tool;
  }

  // Whether the shapes come out filled or as an outline. False when the app has no setting for it. A shape tool must be picked.
  async fill(filled, line = false) {
    for (const [part, button, wanted] of filled ? [['fill', FILL, SOLID], ['outline', OUTLINE, NONE]] : [['outline', OUTLINE, SOLID], ['fill', FILL, NONE]]) {
      const state = String(wanted);
      // A straight line has nothing to fill, so that setting is off for now.
      if (this.set[part] === state || (line && part === 'fill')) continue;
      if (this.absent.has(part)) return false;
      // The paint bucket is often called “Fill” as well.
      const find = (list) => visible(list).find(({ name, x, y }) => button.test(name) && !(x === this.bucket?.x && y === this.bucket?.y));
      let seen = await this.look(), opener = find(seen);
      if (!opener) { seen = await this.look(true); opener = find(seen); }
      this.second = visible(seen).some(({ name }) => SECOND.test(name));
      if (!opener) return false;
      if (!await this.choose(opener, seen, (entries) => entries.find(({ name }) => wanted.test(name)))) { this.absent.add(part); return false; }
      this.set[part] = state;
    }
    return true;
  }

  // With a second color, a shape is usually filled with that one, and with the first color when it is drawn with the right button.
  buttons() { return this.button ? [this.button] : this.second ? ['right', 'left'] : ['left']; }

  worked(button) { this.button = button; }

  // The small arrow of a button is often not listed, and lies under it or beside it.
  spotsOf(control, seen) {
    const middle = { x: control.x + control.width / 2, y: control.y + control.height / 2 };
    const beside = [{ x: middle.x, y: control.y + control.height + 18 }, { x: control.x + control.width + 7, y: middle.y }]
      .filter(({ x, y }) => !visible(seen).some((other) => x >= other.x && x <= other.x + other.width && y >= other.y && y <= other.y + other.height && other.width < 400));
    return [undefined, ...beside];
  }

  async pickBrush(name, size) {
    const seen = await this.look(), find = (entries) => entries.find((entry) => plain(entry.name) === plain(name));
    const button = find(visible(seen));
    if (button && button.name !== this.main?.name) await this.press(button, seen);
    else {
      if (!this.main || this.absent.has(name)) return false;
      const picked = await this.choose(this.main, seen, find, this.spotsOf(this.main, seen));
      if (!picked) { this.absent.add(name); return false; }
      // The first entry is the ordinary brush.
      this.brush ??= picked.added.find(({ kind }) => /item/.test(kind)).name;
    }
    if (size) {
      const now = await this.look(), opener = visible(now).find(({ name }) => SIZE.test(name));
      if (opener) await this.choose(opener, now, (entries) => entries.length > 1 && entries[Math.round((size - 1) / 3 * (entries.length - 1))]);
    }
    return true;
  }

  async plainBrush() {
    const name = this.brush;
    this.brush = null;
    const seen = await this.look();
    if (!await this.choose(this.main, seen, (entries) => entries.find((entry) => entry.name === name), this.spotsOf(this.main, seen))) await this.press(this.main, seen);
  }

  // The user finds the app as it usually is.
  async restore() {
    if (this.set.fill === String(SOLID)) {
      await this.shape(['rectangle', 'square', 'oval', 'ellipse', 'circle']);
      await this.fill(false);
    }
    if (this.brush) await this.plainBrush();
  }
}

module.exports = { OwnTools, visible };
