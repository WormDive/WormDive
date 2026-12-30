// What reacts to the screen goes on while the AI thinks, so a game never stands still. The AI looks on, changes the rules without a
// break, and does single inputs in between. All of that is in this file. native/Game.cs does the reacting.
const { setTimeout: delay } = require('node:timers/promises');

// So short a try is waited for. Everything longer goes on beside the AI.
const TRY = 15, FIRST_LOOK = 1500;
const beside = ({ seconds }) => !(seconds <= TRY);

const NOTE = 'It plays on by these rules while you think. If the counts and the picture look right, answer now in one short sentence without a tool: it plays on by itself, and you are called again when it ends. ' +
  'Otherwise react with better rules changes them without a break, and single inputs work in between. Look again only if you have to.';

// How long a game played by a goal has to go well before the AI may leave it, and how long something may be wrong later before it is asked.
const PROOF = 3500, GLANCE = 500, PATIENCE = 8;

// What is wrong, in words that say what to change, or null. now: how it goes. since: seconds since it began.
function trouble(now, { how, fire = 'tap' }) {
  if (!now) return null;
  const { seconds, targetSeenPercent: seen, sinceTargetSeconds: gone, shots = 0, hits = 0 } = now;
  if (now.viewStuck) return 'The view does not turn when the mouse moves. The round may not have begun yet, a menu may be open, or this game turns the view with keys.';
  if (how === 'keys' && seconds > 2 && now.ownFigureSeenPercent < 20) return 'The own figure is hardly ever found. Give me by another color, by a learned object, or by atX,atY.';
  if (seconds > 2 && (seen < 5 || gone > 5)) return 'Nothing that fits target was seen ' + (seen < 5 ? 'yet' : 'for ' + Math.round(gone) + ' seconds') + '. Take its color again from a picture that shows it, or teach it with learn_object. The round may also be over.';
  if (fire === 'tap' && shots >= 12 && hits < shots * 0.25) return 'Most shots change nothing. What is aimed at may not be a target, or it takes several hits, and then fire hold is right.';
  if (how === 'camera' && seconds > 3 && now.onTargetPercent !== null && now.onTargetPercent < 15) return 'The aim hardly ever reaches the target. Something else on the screen may have the same color. Limit area, or take another color.';
  return null;
}

class Playing {
  // run: the reacting itself, until it ends. native: the helper.
  // goal: how and fire of play, when it goes by a goal and not by rules.
  constructor({ native, allowed, run, goal = null }) {
    Object.assign(this, { native, allowed, goal, began: Date.now(), looked: Date.now(), result: null, finish: null });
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

  // The first seconds of a game played by a goal. Resolves early when it is over.
  async proof(signal) {
    let state = null, wrong = null;
    for (const until = Date.now() + PROOF; Date.now() < until && !this.result;) {
      if (await this.wait(GLANCE, signal)) break;
      state = await this.native.request('playing').catch(() => state);
      wrong = trouble(state, this.goal);
    }
    return { state, wrong };
  }

  // After the answer of the AI this looks on by itself. What stays wrong ends it, and with that the AI is asked again.
  async guard(signal) {
    for (let bad = 0; !this.result && this.goal;) {
      if (await this.wait(1000, signal)) return;
      const wrong = trouble(await this.native.request('playing').catch(() => null), this.goal);
      bad = wrong ? bad + 1 : 0;
      if (bad >= PATIENCE) return void this.stop(wrong);
    }
  }

  stop(why = 'you stopped it') { return this.native.request('quit', { why }).catch(() => {}).then(() => this.done); }
}

const inputsOf = (rules) => rules.map((rule) => ['press', 'hold'].includes(rule.do) ? 'keys ' + rule.keys.join('+') : rule.do);

// What the AI hears when the play has ended after its last answer.
const ENDED = 'What you had started has ended. Look at the screen. If what the user wants is not done yet, or a new round can begin, go on. Otherwise use no tool and say in one or two short sentences how it went.';

module.exports = { trouble, Playing, beside, inputsOf, FIRST_LOOK, NOTE, ENDED };
