// What reacts to the screen goes on while the AI thinks, so a game never stands still. The AI looks on, changes the rules without a
// break, and does single inputs in between. All of that is in this file. native/Game.cs does the reacting.
const { setTimeout: delay } = require('node:timers/promises');
const { whatItSays, linesOf } = require('./round-words.cjs');

// So short a try is waited for. Everything longer goes on beside the AI.
const TRY = 15, FIRST_LOOK = 1500;
const beside = ({ seconds }) => !(seconds <= TRY);

const NOTE = 'It plays on by these rules while you think. If the counts and the picture look right, answer now in one short sentence without a tool: it plays on by itself, and you are called again when it ends. ' +
  'Otherwise react with better rules changes them without a break, and single inputs work in between. Look again only if you have to.';

// How long a game played by a goal has to go well before the AI may leave it, and how long something may be wrong later before it is asked.
const PROOF = 3500, GLANCE = 500, PATIENCE = 8, CALM = 30;
// Over how many seconds it is judged whether playing helps, and how often and how soon again the AI is asked about that.
const SPAN = 15, AGAIN = 40, ASKS = 3;

// What is wrong, in words that say what to change, or null. now: how it goes. since: seconds since it began.
function trouble(now, { how, fire = 'tap', runs, actions, moving, round = 1 }) {
  // A replay or a menu is no mistake. The PC waits, and ends it by itself if that takes long.
  if (!now || now.resting) return null;
  if (runs) return now.seconds > 8 && !now.dodged ? 'Nothing was dodged yet. Check that the figure really runs forward, and give me at its feet.' : null;
  // The end of a round also says something, so that is waited for.
  if (actions && round < 2 && now.seconds > 120 && !now.rewards) return 'Nothing on the screen shows yet how well it goes, so it cannot learn which action helps. Give gauges, such as a bar that shows health, progress, or energy.';
  const { seconds, targetSeenPercent: seen, sinceTargetSeconds: gone, shots = 0, hits = 0 } = now;
  if (now.fixedTarget) return null;
  if (now.viewStuck) return 'The view does not turn when the mouse moves. The round may not have begun yet, a menu may be open, or this game turns the view with keys.';
  if (how === 'keys' && seconds > 2 && now.ownFigureSeenPercent < 20) return 'The own figure is hardly ever found. Give me by another color, by a learned object, or by atX,atY.';
  if (moving && seconds > 6 && gone > 8) return 'Nothing moves here any more that it could go for. If the way goes on somewhere, use walk to get there, and then play again. If opponents are there, give target by their color.';
  if (!moving && seconds > 2 && (seen < 5 || gone > (now.lookingAround ? 9 : 5))) return 'Nothing that fits target was seen ' + (seen < 5 ? 'yet' : 'for ' + Math.round(gone) + ' seconds') + '. Take its color again from a picture that shows it, or teach it with learn_object. If it is somewhere else in the level, use walk to get there. The round may also be over.';
  if (now.onlyBars && fire === 'hold' && now.onTargetPercent < 15) return 'Only the bars over the figures have this color. Take a color of the figures themselves.';
  if (fire === 'tap' && shots >= 12 && hits < shots * 0.25) return 'Most shots change nothing. What is aimed at may not be a target, or it takes several hits, and then fire hold is right.';
  if (how === 'camera' && seconds > 3 && now.onTargetPercent !== null && now.onTargetPercent < 15) return 'The aim hardly ever reaches the target. Something else on the screen may have the same color. Limit area, or take another color.';
  return null;
}

// It plays as it should, but does it help? before: how it went SPAN seconds ago. What is counted is only what the screen shows: health that gets
// less, on either side, points, and hits. Gives words, or null. Unlike trouble this never ends a play, because fighting badly is better than standing still.
function useless(now, before, { fire = 'none', abilities, actions, moving, runs }) {
  if (!now || !before || now.resting || runs || actions) return null;
  const gained = (state) => (state.hits ?? 0) + (state.rewards ?? 0) + (state.abilities ?? []).reduce((sum, one) => sum + (one.gained ?? 0), 0), used = (state) => (state.abilities ?? []).reduce((sum, one) => sum + (one.used ?? 0), 0);
  const won = gained(now) - gained(before), struck = (now.struck ?? now.attacks ?? 0) - (before.struck ?? before.attacks ?? 0), hurt = now.ownHurtPercent ?? 0, weaker = now.targetBar != null && before.targetBar != null && now.targetBar < before.targetBar - 3;
  if (now.fixedTarget && (fire !== 'none' || abilities)) return 'target is only a fixed place on the screen, so nothing shows whether this helps. Give what to go for by color or as a learned object' + (moving === undefined ? ', or leave target out with keys or cursor, and it goes for what moves.' : '.');
  if (hurt >= 30 && won <= 0 && !weaker) return 'The own health fell by ' + Math.round(hurt) + '% in 10 seconds, and nothing got better for it. Change the plan: other abilities, a key that dodges or blocks with danger, prefer closest, or another target.';
  if (struck >= 12 && won <= 0 && !weaker && now.targetBar !== undefined) return 'It struck ' + struck + ' times in ' + SPAN + ' seconds, and nothing on the screen shows that it helped. What it strikes may be no opponent, or this attack needs another key or distance.';
  const idle = (now.abilities ?? []).filter((one) => !one.used).map(({ name }) => name);
  if (abilities && now.seconds > 30 && now.closeTargets > 0 && used(now) === used(before)) return 'No ability was used for ' + SPAN + ' seconds although targets were near' + (idle.length ? ' (' + idle.join(', ') + ')' : '') + '. Say again in actions when each of them helps.';
  return null;
}

class Playing {
  // run: the reacting itself, until it ends. native: the helper.
  // goal: how and fire of play, when it goes by a goal and not by rules.
  // words: reads what stands in the window of the game. pace: how often guard looks, in milliseconds.
  constructor({ native, allowed, run, goal = null, words = null, pace = 1000 }) {
    Object.assign(this, { native, allowed, goal, words, pace, began: Date.now(), looked: Date.now(), result: null, finish: null, learned: null, usual: null, scenes: 0, told: '', readAt: 0, reading: null, roundId: 0, stopped: false });
    this.done = run.then((result) => result, (error) => ({ reactions: [], ended: this.stopped || error.message })).then(async (result) => {
      const sight = await this.finish?.();
      this.result = { ...this.kept(result), ...sight };
      return this.result;
    });
  }

  // What was found out about the game is for the next time and not for the AI.
  kept({ learned, ...state }) { if (learned) this.learned = learned; return state; }

  async state() { const state = await this.native.request('playing').catch(() => null); return state && this.kept(state); }

  // Reads the screen only when something looks different: the hands rest, another scene came, or there is nothing to go for.
  async signs(state) {
    if (!this.words || !state || this.result || this.stopped || this.reading) return;
    const round = this.roundId;
    // OCR may finish after a restart. Neither its words nor its baseline belong to the new round.
    const read = async () => {
      const mark = this.reading = {};
      try {
        const text = await this.words().catch(() => null);
        return round === this.roundId && !this.result && !this.stopped ? text : null;
      } finally { if (this.reading === mark) this.reading = null; }
    };
    const plays = !state.resting && (state.fixedTarget || state.targetSeenPercent > 30) && state.sinceTargetSeconds < 0.5;
    if (!this.usual) {
      if (!plays || state.seconds <= 1) return;
      const text = await read();
      if (text !== null && round === this.roundId && !this.stopped && !this.result) this.usual = new Set(linesOf(text));
      return;
    }
    const doubt = state.resting || state.scenes > this.scenes || state.sinceTargetSeconds > 2 || !!(this.goal?.runs || this.goal?.actions) && Date.now() - this.readAt > 2500;
    if (!doubt && !this.told || Date.now() - this.readAt < 1400) return;
    this.readAt = Date.now();
    this.scenes = state.scenes ?? 0;
    const text = await read();
    if (text === null || round !== this.roundId || this.result || this.stopped) return;
    // While there is still something to go for, only words that leave no doubt count. The names in a list of who hit whom do not.
    const found = whatItSays(text, this.usual), said = found?.exact || state.resting || state.sinceTargetSeconds > 1 ? found : null, wait = said?.kind === 'wait' ? 'the screen says “' + said.words + '”' : '';
    if (said?.kind === 'over') return void this.finished('the screen says “' + said.words + '”, so the round is over or a menu is open');
    if (wait === this.told) return;
    this.told = wait;
    await this.native.request('tellPlay', wait ? { what: wait } : {}).catch(() => {});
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
      this.state(),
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
      state = await this.state() ?? state;
      // Read beside, so that the first seconds take no longer.
      this.signs(state).catch(() => {});
      wrong = trouble(state, this.goal);
    }
    return { state, wrong };
  }

  // After the answer of the AI this looks on by itself. Resolves with what stays wrong, for the AI, and it plays on while the AI thinks about
  // it. When that changed nothing, it ends: asking again and again would only cost calls.
  async guard(signal) {
    const past = [];
    for (let bad = 0, well = 0; !this.result && this.goal;) {
      if (await this.wait(this.pace, signal)) return null;
      const state = await this.state(), wrong = trouble(state, this.goal);
      await this.signs(state);
      // A new round counts from the start again.
      if (state && past.length && state.seconds < past.at(-1).seconds) past.length = 0;
      if (state) past.push(state);
      if (past.length > SPAN + 1) past.shift();
      const doubt = !wrong && past.length > SPAN && (this.asks ?? 0) < ASKS && Date.now() - (this.askedAt ?? 0) > AGAIN * 1000 ? useless(state, past[0], this.goal) : null;
      if (doubt) {
        this.asks = (this.asks ?? 0) + 1;
        this.askedAt = Date.now();
        return { playing: true, ...state, warning: doubt };
      }
      bad = wrong ? bad + 1 : 0;
      well = wrong ? 0 : well + 1;
      if (well >= CALM) this.complained = false;
      if (bad < PATIENCE) continue;
      if (this.complained) return void this.stop(wrong);
      this.complained = true;
      return { playing: true, ...state, warning: wrong };
    }
    return null;
  }

  // The round is over. Another one may follow.
  finished(why) { return this.native.request('quit', { why }).catch(() => {}); }

  // The next round begins with new counts.
  again() { Object.assign(this, { scenes: 0, told: '', readAt: 0, reading: null, roundId: this.roundId + 1 }); if (this.goal) this.goal.round = (this.goal.round ?? 0) + 1; }

  // Ends everything, also the rounds that would follow.
  async stop(why = 'you stopped it') {
    this.stopped = why;
    this.halt?.abort();
    // A round that is just beginning does not hear the first one.
    while (!this.result) {
      await this.native.request('quit', { why }).catch(() => {});
      if (await this.wait(150)) break;
    }
    return this.done;
  }
}

// ---- Play was called again while it plays ----

// How far two places may be apart, and two shades of a color, and still be meant as the same.
const NEAR = 5, SHADE = 16;
const channels = (color) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
const sameColor = (a, b) => !!a && !!b && channels(a).every((value, i) => Math.abs(value - channels(b)[i]) <= SHADE);
const alike = (a, b) => typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= NEAR
  : Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((one, i) => alike(one, b[i]))
  : a && b && typeof a === 'object' && typeof b === 'object' ? [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => alike(a[key], b[key])) : a === b;
const placeIn = (one, names) => names.every((name) => one[name] !== undefined) ? names.map((name) => one[name]) : null;

// a and b: { one, color }. The color of a place in a picture is known once it was read there.
function sameThing(a, b) {
  const plain = (name) => String(name).toLowerCase().trim();
  if ((a.one.tolerance ?? 40) !== (b.one.tolerance ?? 40)) return false;
  if (a.one.object || b.one.object) return !!a.one.object && !!b.one.object && plain(a.one.object) === plain(b.one.object);
  for (const names of [['atX', 'atY'], ['imageX', 'imageY', 'imageToX', 'imageToY']]) {
    const here = placeIn(a.one, names), there = placeIn(b.one, names);
    if (here || there) return !!here && !!there && alike(here, there);
  }
  const here = placeIn(a.one, ['colorX', 'colorY']), there = placeIn(b.one, ['colorX', 'colorY']);
  return a.color && b.color ? sameColor(a.color, b.color) : !!here && !!there && alike(here, there);
}

// What is different in a goal that is given while another one plays. Whatever is left out stays as it is. Null when it is played in another way,
// with other inputs, or in another part of the screen: that needs a new play. colors: those of the things that are looked for now, in their
// order. colorAt: the color of a place in the picture that the AI had, or null.
function changeOf(goal, given, colors = [], colorAt = () => null) {
  for (const name of ['how', 'fire', 'fireWith', 'runs', 'targetsFrom']) if (given[name] !== undefined && (given[name] || undefined) !== (goal[name] || undefined)) return null;
  for (const name of ['area', 'gauges', 'actions']) if (given[name] !== undefined && !alike(given[name], goal[name])) return null;
  if (given.keys && !alike(given.keys, goal.keys ?? {})) return null;
  const list = ({ target = [], avoid = [], me }, color) => [target, avoid, me ? [me] : []].map((things) => things.map((one) => ({ one, color: one.color ?? color(one) })));
  // There is an entry in colors for every thing, also for those that have none.
  const had = [...goal.target ?? [], ...goal.avoid ?? [], ...(goal.me ? [goal.me] : [])], now = list(goal, (one) => colors[had.indexOf(one)] ?? null);
  const wanted = { ...goal, ...(!goal.runs && given.target && { target: given.target }), ...(!goal.runs && given.avoid && { avoid: given.avoid }), ...(given.me && { me: given.me }) };
  const next = list(wanted, (one) => one.colorX === undefined ? null : had.includes(one) ? colors[had.indexOf(one)] ?? null : colorAt(one.colorX, one.colorY));
  const same = (a, b) => a.length === b.length && a.every((one) => b.some((other) => sameThing(one, other)));
  const targets = !next.every((things, i) => same(things, now[i]) && same(now[i], things)), health = given.health !== undefined && !alike(given.health, goal.health);
  // What was only said in another way stays as it was, with the colors that are known to work.
  return { goal: { ...(targets ? wanted : goal), ...(health && { health: given.health }) }, targets, health };
}

const inputsOf = (rules) => rules.map((rule) => ['press', 'hold'].includes(rule.do) ? 'keys ' + rule.keys.join('+') : rule.do);

// Only technical counts and the bounded reason already reported by the player go into history.
function playSummary({ seconds, shots, hits, looksPerSecond: rate, targetSeenPercent: seen, onTargetPercent: on, rounds, ended }) {
  const known = (value) => Number.isFinite(value);
  const info = [known(seconds) ? 'played for ' + seconds + ' s' : 'play did not complete', known(shots) && known(hits) ? hits + ' hits with ' + shots + ' shots' : '', known(rate) ? rate + ' looks/s' : '', known(seen) ? seen + '% target seen' : '', known(on) ? on + '% on target' : '', known(rounds) ? rounds + ' rounds' : '', ended ? 'ended: ' + String(ended).replace(/\s+/g, ' ').slice(0, 180) : ''];
  return info.filter(Boolean).join(', ');
}

// What the AI hears when the play has ended after its last answer.
const ENDED = 'What you had started has ended. Look at the screen. If what the user wants is not done yet, or a new round can begin, go on. Otherwise use no tool and say in one or two short sentences how it went.';

// The same while it still plays.
const WRONG = 'What you had started still plays, but something is wrong with it. Call play with only what has to change, and it goes on without a break, or end it with stop. If it is right as it is, answer in one short sentence without a tool.';
const GOES_ON = 'What you began with play goes on while you think. If something about it has to change, call play with only that, and it goes on without a break. Only stop ends it.';

// A name in avoid that nobody has taught yet.
const unknownNames = (names, why = '') => names.map((name) => '“' + name + '”').join(', ') + (why ? ' cannot be recognized: ' + why.replace(/\.$/, '') : names.length > 1 ? ' are not known in this game' : ' is not known in this game') +
  ', so it plays without that. To add it while this plays, teach it with learn_object, and then call play with only the field it belongs in: target, me, or avoid for what is not to be aimed at or touched. The own health is a box in health.';

module.exports = { alike, trouble, useless, changeOf, sameColor, unknownNames, WRONG, GOES_ON, Playing, beside, inputsOf, playSummary, FIRST_LOOK, NOTE, ENDED };
