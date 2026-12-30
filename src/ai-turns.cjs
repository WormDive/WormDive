// The turns of one conversation with a program of the user's AI. What the user says meanwhile breaks off the turn at work and becomes
// the next one, so the AI still knows everything it has seen and done, and nothing is sent again.
const PATIENCE = 10_000;

class Turns {
  // stop(turn): asks the program to break off. It then still has to report the end of that turn, see ended.
  constructor(stop, patience = PATIENCE) { Object.assign(this, { stop, patience, now: null }); }

  // begin(turn): sends what the turn is about. signal: breaks off this turn and not the conversation.
  async run(begin, signal) {
    // The one before can have its answer while the program is still at it.
    if (this.now && !this.now.over) await this.leave(this.now);
    const turn = this.now = { ...Promise.withResolvers(), end: Promise.withResolvers(), over: false };
    turn.promise.catch(() => {});
    const leave = () => { this.leave(turn).then(() => turn.reject(new DOMException('Aborted', 'AbortError')), turn.reject); };
    signal?.throwIfAborted();
    try {
      const begun = begin(turn);
      signal?.addEventListener('abort', leave, { once: true });
      await Promise.race([begun, turn.promise]);
      return await turn.promise;
    } finally { signal?.removeEventListener('abort', leave); }
  }

  leave(turn) {
    if (turn.over) return Promise.resolve();
    turn.left = true;
    this.stop(turn);
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The AI program did not stop in time.')), this.patience); });
    return Promise.race([turn.end.promise, late]).finally(() => clearTimeout(timer));
  }

  // The program reported the end of the turn. Returns the turn when its outcome still counts.
  ended() {
    const turn = this.now;
    if (!turn || turn.over) return null;
    turn.over = true;
    turn.end.resolve();
    return turn.left ? null : turn;
  }
}

module.exports = { Turns };
