// A made-up game in plain code that needs a key, the mouse, and a click at the same time. A target stands somewhere to the
// side. It is hit by a click in the middle of the view while the right one of two keys is held: W for a bright one, S for a dark one.
// A click beside it, or one that comes too late, ends the round. Then a bright box stays until Space.
const { randomFrom } = require('../../src/tiny-net.cjs');
const { Signals, actionOf } = require('../../src/trainer.cjs');
const { moment } = require('../../src/games.cjs');

const SIDE = 12, KEYS = ['W', 'S', 'Space'], COUNTS = 24, PATIENCE = 60, MOST = 20;
const over = { x: 3, y: 4, width: 6, height: 4, look: new Uint8Array(24).fill(200), tolerance: 5 };

class AimWorld {
  constructor(seed) { Object.assign(this, { random: randomFrom(seed), signals: new Signals({ columns: SIDE, rate: 30, over, counted: true }) }); this.begin(); }

  begin() { Object.assign(this, { dead: false, hits: 0, looked: 0 }); this.place(); }
  place() { Object.assign(this, { aside: (this.random() < 0.5 ? -1 : 1) * (1.5 + this.random() * 3.5), bright: this.random() < 0.5, left: PATIENCE }); }

  draw() {
    const grid = new Uint8Array(SIDE * SIDE).fill(90);
    if (this.dead) { for (let y = 4; y < 8; y++) grid.fill(200, y * SIDE + 3, y * SIDE + 9); return grid; }
    const column = Math.round(5 + this.aside);
    for (let y = 4; y < 7; y++) if (column >= 0 && column < SIDE) grid[y * SIDE + column] = this.bright ? 250 : 10;
    return grid;
  }

  // What the move does until the next picture. True when it brought a point.
  act({ keys, dx, buttons }) {
    if (this.dead) { if (keys.includes('Space')) this.begin(); return false; }
    this.aside = Math.max(-6, Math.min(6, this.aside - dx / COUNTS));
    if (buttons.includes('left')) {
      const hit = Math.abs(this.aside) < 0.5 && keys.includes(this.bright ? 'W' : 'S');
      if (hit) { this.hits++; this.place(); } else this.dead = true;
      return hit;
    }
    if (--this.left <= 0) this.dead = true;
    return false;
  }

  // A person: turns towards the target, holds the key for it, and clicks. Now and then something goes wrong.
  person() {
    if (this.dead) return { keys: ++this.looked > 15 ? ['Space'] : [], dx: 0, dy: 0, buttons: [] };
    const near = Math.abs(this.aside) < 0.45, wrong = this.random() < 0.004, tremble = Math.round(this.random() * 2 - 1);
    return { keys: [this.bright ? 'W' : 'S'], dx: near ? tremble : Math.round(Math.max(-2.5, Math.min(2.5, this.aside * 0.6)) * COUNTS) + tremble, dy: tremble, buttons: near || wrong ? ['left'] : [] };
  }

  // For a Trainer that plays move by move.
  environment(moves) {
    return {
      reset: async () => { this.begin(); return this.draw(); },
      step: async (move) => { const hit = this.act(actionOf(moves[move])); return { ...this.signals.read(this.draw(), hit ? 1 : 0, this.dead), ...(this.hits >= MOST && { done: true }) }; },
    };
  }

  // What a recording of the person holds: with each picture, the keys held then and what the mouse did since the picture before.
  record(count) {
    const parts = [];
    let done = { keys: [], dx: 0, dy: 0, buttons: [] };
    for (let i = 0; i < count; i++) {
      parts.push(moment({ held: done.keys, click: done.buttons.length ? { x: 500, y: 500 } : null, mouse: { ...done, x: -1, y: -1 }, start: !i, grid: Buffer.from(this.draw()) }, KEYS, 2));
      done = this.person();
      this.act(done);
    }
    return parts;
  }
}

module.exports = { AimWorld, SIDE, KEYS, over };
