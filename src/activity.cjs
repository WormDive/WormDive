const { keyLabel } = require('./match.cjs');

const MOST = 1500, POINTS = 400;

// Where WormDive moved the mouse, clicked, and pressed keys, for the map on the Developer page. It is only kept in memory until
// WormDive closes. What the user does is not in it, and typed text only counts its characters.
class Activity {
  // cursor(): where the mouse is now, in the pixels of the screen.
  constructor({ cursor, onChange = () => {} }) { Object.assign(this, { cursor, onChange, entries: [], next: 1 }); }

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
      this.onChange();
    };
  }

  clear() { this.entries = []; this.onChange(); }
}

module.exports = { Activity };
