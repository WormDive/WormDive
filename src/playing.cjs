// What reacts to the screen goes on while the AI thinks, so a game never stands still. The AI looks on, changes the rules without a
// break, and does single inputs in between. All of that is in this file. native/Game.cs does the reacting.
const { setTimeout: delay } = require('node:timers/promises');

// So short a try is waited for. Everything longer goes on beside the AI.
const TRY = 15, FIRST_LOOK = 1500;
const beside = ({ seconds }) => !(seconds <= TRY);

const NOTE = 'It plays on by these rules while you think. Look again with observe, and set waitSeconds to about 5 to see how it does. react with better rules changes them without a break, and single inputs work in between. ' +
  'Once it does well, answer in one short sentence without a tool: it plays on by itself, and you are called again when it ends.';

class Playing {
  // run: the reacting itself, until it ends. native: the helper.
  constructor({ native, allowed, run }) {
    Object.assign(this, { native, allowed, began: Date.now(), looked: Date.now(), result: null, finish: null });
    this.done = run.then((result) => result, (error) => ({ reactions: [], ended: error.message })).then(async (result) => {
      const sight = await this.finish?.();
      this.result = { ...result, ...sight };
      return this.result;
    });
  }

  // The rules may use the same kinds of inputs as those that the user has agreed to.
  covers(rules) { return inputsOf(rules).every((input) => this.allowed.has(input)); }

  allow(rules) { for (const input of inputsOf(rules)) this.allowed.add(input); }

  async wait(time, signal) {
    const over = new AbortController();
    try { return await Promise.race([this.done, delay(time, null, { signal: AbortSignal.any([over.signal, ...(signal ? [signal] : [])]) })]); }
    finally { over.abort(); }
  }

  // For the next picture that the AI gets: how it goes, and small pictures of what happened since the last one.
  async seen() {
    const now = Date.now(), since = Math.min(6000, now - this.looked);
    this.looked = now;
    if (this.result) return { text: { over: true, ...this.result } };
    const [state, recent] = await Promise.all([
      this.native.request('playing').catch(() => null),
      since > 700 ? this.native.request('moments', { since }).catch(() => null) : null,
    ]);
    if (!state) return this.result ? { text: { over: true, ...this.result } } : {};
    return { text: { ...state, ...(typeof recent === 'string' && { recent: 'The second, wide picture shows what happened since your last look, from left to right, each with its age. Its positions are no click positions.' }) }, ...(typeof recent === 'string' && { recent }) };
  }

  stop(why = 'you stopped it') { return this.native.request('quit', { why }).catch(() => {}).then(() => this.done); }
}

const inputsOf = (rules) => rules.map((rule) => ['press', 'hold'].includes(rule.do) ? 'keys ' + rule.keys.join('+') : rule.do);

// What the AI hears when the play has ended after its last answer.
const ENDED = 'What you had started has ended. Look at the screen. If what the user wants is not done yet, or a new round can begin, go on. Otherwise use no tool and say in one or two short sentences how it went.';

module.exports = { Playing, beside, inputsOf, FIRST_LOOK, NOTE, ENDED };
