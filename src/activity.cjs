const { readFileSync, writeFileSync, renameSync, rmSync } = require('node:fs');
const { keyLabel } = require('./match.cjs');

const MOST = 1500, POINTS = 400, KEPT = 600, KEPT_POINTS = 60;

// Where WormDive moved the mouse, clicked, and pressed keys, for the map on the History page. It is kept on this PC
// as long as the history is. What the user does is not in it, and typed text only counts its characters.
class Activity {
  // cursor(): where the mouse is now, in the pixels of the screen.
  // keep(): whether the user wants a history on this PC.
  constructor({ cursor, onChange = () => {}, file, keep = () => true }) {
    Object.assign(this, { cursor, onChange, file, keep, entries: this.read(file) });
    this.next = Math.max(0, ...this.entries.map(({ id }) => id)) + 1;
  }

  read(file) {
    try {
      const entries = JSON.parse(readFileSync(file, 'utf8')), number = Number.isFinite;
      return entries.filter((entry) => number(entry?.id) && number(entry.time) && number(entry.x) && number(entry.y) && typeof entry.what === 'string' &&
        Array.isArray(entry.path) && entry.path.length && entry.path.every((point) => number(point?.x) && number(point?.y)));
    } catch { return []; }
  }

  save() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.file || !this.unsaved || !this.keep()) return;
    this.unsaved = false;
    // The form of a way is still clear with far fewer points.
    const thin = (path) => path.length <= KEPT_POINTS ? path : Array.from({ length: KEPT_POINTS }, (_, i) => path[Math.round(i * (path.length - 1) / (KEPT_POINTS - 1))]);
    try {
      writeFileSync(this.file + '.tmp', JSON.stringify(this.entries.slice(-KEPT).map((entry) => ({ ...entry, path: thin(entry.path) }))), { mode: 0o600 });
      renameSync(this.file + '.tmp', this.file);
    } catch { /* The map is still there until WormDive closes. */ }
  }

  // Follows one input. Call what it returns when the input has ended, with whether it worked.
  begin({ action, bounds, control, app = '', task = '' }) {
    const spot = (x, y) => ({ x: Math.round(bounds.x + bounds.width * x / 1000), y: Math.round(bounds.y + bounds.height * y / 1000) });
    const from = this.cursor(), path = [from], time = Date.now();
    let gap = 1, seen = 0;
    // While WormDive types, the mouse is the user's.
    const timer = ['type', 'press'].includes(action.type) ? null : setInterval(() => {
      const now = this.cursor(), last = path.at(-1);
      if (Math.abs(now.x - last.x) + Math.abs(now.y - last.y) < 4 || ++seen % gap) return;
      path.push(now);
      // A long stroke keeps its form with fewer points.
      if (path.length >= POINTS) { for (let index = path.length - 2; index > 0; index -= 2) path.splice(index, 1); gap *= 2; }
    }, 25);
    timer?.unref?.();
    return (worked) => {
      clearInterval(timer);
      const { type } = action, at = action.x === undefined ? this.cursor() : spot(action.x, action.y);
      const name = control?.name && !control.discards ? control.name.slice(0, 60) : '';
      const what = {
        move: 'Moved here', drag: 'Dragged' + (name ? ' “' + name + '”' : ''), draw: 'Drew ' + (action.strokes?.length ?? 1) + (action.strokes?.length === 1 ? ' line' : ' lines'), scroll: 'Scrolled',
        click: (action.button === 'right' ? 'Right-clicked' : action.count > 1 ? 'Double-clicked' : 'Clicked') + (name ? ' “' + name + '”' : ''),
        type: 'Typed ' + (action.text?.length ?? 0) + (action.text?.length === 1 ? ' character' : ' characters'), press: 'Pressed ' + keyLabel(action.keys ?? []),
      }[type] ?? type;
      const end = action.toX === undefined ? null : spot(action.toX, action.toY);
      this.entries.push({ id: this.next++, time, kind: ['type', 'press'].includes(type) ? 'keys' : ['move', 'scroll'].includes(type) ? 'move' : type === 'click' ? 'click' : 'draw', what, app, task: task.split('\n').at(-1).slice(0, 80), worked, ...at, ...(end && { end }), path });
      if (this.entries.length > MOST) this.entries.splice(0, this.entries.length - MOST);
      this.unsaved = true;
      this.timer ??= setTimeout(() => this.save(), 2000);
      this.timer.unref?.();
      this.onChange();
    };
  }

  clear() {
    this.entries = [];
    this.unsaved = false;
    if (this.file) rmSync(this.file, { force: true });
    this.onChange();
  }
}

module.exports = { Activity };
