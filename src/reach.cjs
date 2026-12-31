const { rowOf } = require('./game-words.cjs');

// Whether the score that the user wants can still be reached in this round. It says no only when the score and the time left are both read
// clearly and even a much better pace would not do. A clock is only trusted after a whole round has ended when it ran out, because games
// also count down other things. All times are in seconds.
const BETTER = 1.5, SHARE = 0.35, LEAST = 10, SURE = 3;
const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
const together = (a, b) => { const [ax, ay] = middle(a), [bx, by] = middle(b); return Math.abs(ay - by) < Math.max(a.height, b.height) * 0.8 && Math.abs(ax - bx) < Math.max(a.width, b.width); };

class Reach {
  // place: where the clock of this game is, if that is known already.
  constructor(beat, place = null) { Object.assign(this, { beat, place }); this.begins(0); }

  begins(at) { Object.assign(this, { began: at, clocks: [], doubts: 0 }); }

  // Numbers that fall by one each second. Whatever does not keep that pace starts again.
  look(at, lines) {
    for (const { value, box, unsure } of lines.flatMap(({ numbers }) => numbers)) {
      if (unsure || this.place && !together(box, this.place)) continue;
      const known = this.clocks.find((clock) => together(clock.box, box)), read = { at, left: value };
      if (!known) { this.clocks.push({ box, seen: [read], wrong: 0 }); continue; }
      const [first] = known.seen, right = Math.abs(first.left - value - (at - first.at)) <= 1.5;
      if (right) { known.seen.push(read); known.wrong = 0; }
      // One misread number is no other clock.
      else if (known.seen.length < 3 || ++known.wrong > 2) Object.assign(known, { box, seen: [read], wrong: 0 });
    }
  }

  // The clock with the most time left, of those that ran for a while.
  clock(least = 4) {
    const sure = this.clocks.filter(({ seen }) => seen.length >= 4 && seen.at(-1).at - seen[0].at >= least), end = ({ seen: [{ at, left }] }) => at + left;
    return sure.sort((a, b) => end(b) - end(a)).map((clock) => ({ box: clock.box, end: end(clock), last: clock.seen.at(-1).at }))[0] ?? null;
  }

  // The game itself has ended a round. Gives the place of the clock that ran out with it, or null.
  ended(at) {
    const clock = this.clock(LEAST);
    this.place = clock && clock.end - at <= 2 && at - clock.end <= 15 ? clock.box : null;
    return this.place;
  }

  // readings: [{ at, values }] of the score in this round.
  hopeless(at, readings) {
    const clock = this.place && this.clock(), passed = at - this.began;
    if (!clock || at - clock.last > 3) return false;
    const left = clock.end - at, { row } = rowOf(readings, 1), last = row.at(-1);
    if (left < LEAST || passed < LEAST || passed < (passed + left) * SHARE || row.length < 4 || row.length < readings.length * 0.6 || at - last.at > 3) return false;
    const pace = (from) => (last.value - from.value) / Math.max(1, last.at - from.at), lately = row.find((one) => last.at - one.at <= 10);
    const behind = last.value + Math.max(pace(row[0]), last.at - lately.at >= 4 ? pace(lately) : 0) * BETTER * left < this.beat;
    this.doubts = behind ? this.doubts + 1 : 0;
    return this.doubts >= SURE;
  }
}

module.exports = { Reach };
