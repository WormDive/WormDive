// The preview is only one consumer of the screen. A task's fresh look and the native reaction loop never wait for it.
class Perception {
  constructor() { this.reset(); }

  reset() { this.still = 0; this.cost = 0; }

  sampled(changed, milliseconds) {
    this.still = changed ? 0 : Math.min(8, this.still + 1);
    if (Number.isFinite(milliseconds) && milliseconds >= 0) this.cost = this.cost ? this.cost * 0.8 + milliseconds * 0.2 : milliseconds;
  }

  // Give an active screen a responsive preview and a still screen fewer reads. Never compete with native play for fast frames.
  delay(playing) {
    if (playing) return Math.min(3000, Math.max(1500, Math.ceil(this.cost * 3)));
    return Math.min(1000, Math.max(100, Math.min(500, 100 + this.still * 50), Math.ceil(this.cost * 2)));
  }
}

// A background job can use spare time, but must give it back when a foreground job misses its deadlines.
class ForegroundBudget {
  constructor() { this.level = 0; this.good = 0; this.last = null; }

  observe({ ticks, late, milliseconds } = {}, rate) {
    if (![ticks, late, milliseconds, rate].every(Number.isFinite) || ticks < 10 || late < 0 || late > ticks || milliseconds < 0 || rate <= 0) return;
    const behind = late / ticks, occupied = milliseconds * rate / 1000;
    this.last = { ticks, late, milliseconds, rate };
    if (behind >= 0.05 || occupied >= 0.75) { this.level = 2; this.good = 0; }
    else if (behind <= 0.02 && occupied <= 0.5) {
      if (++this.good >= 2) { this.level = Math.max(0, this.level - 1); this.good = 0; }
    } else this.good = 0;
  }

  get batch() { return [4, 2, 1][this.level]; }
  get wait() { return [0, 4, 12][this.level]; }
}

module.exports = { Perception, ForegroundBudget };
