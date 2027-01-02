// What reacts to the screen goes on while the AI thinks, so a game never stands still. The AI looks on, changes the rules without a
// break, and does single inputs in between. All of that is in this file. native/Game.cs does the reacting.
const { setTimeout: delay } = require('node:timers/promises');
const { whatItSays, awayIn, linesOf } = require('./round-words.cjs');
const { folded } = require('./name-tags.cjs');
const { keyName } = require('./screen-keys.cjs');
const { StillPlaying } = require('./still-playing.cjs');

// So short a try is waited for. Everything longer goes on beside the AI.
const TRY = 15, FIRST_LOOK = 1500;
const beside = ({ seconds }) => !(seconds <= TRY);

const NOTE = 'It plays on by these rules while you think. If the counts and the picture look right, answer now in one short sentence without a tool: it plays on by itself, and you are called again when it ends. ' +
  'Otherwise react with better rules changes them without a break, and single inputs work in between. Look again only if you have to.';

// How long a game played by a goal has to go well before the AI may leave it, and how long something may be wrong later before it is asked.
const PROOF = 3500, GLANCE = 500, PATIENCE = 8, CALM = 30;
// How long keys may move nothing. A jump or a wall takes less.
const STILL = 4;
const KEYS_DO_NOTHING = 'The keys are pressed, but nothing moves by them. Look at the screen: a menu or a message may be in front, the round may not have begun, the game may not be the window in front, or it uses other keys. Its page with the controls says which.';
// Over how many seconds it is judged whether playing helps, and how often and how soon again the AI is asked about that.
const SPAN = 15, AGAIN = 40, ASKS = 3;
// A bag, shop, map, or pause lies over the game. native/Referee.cs knows these first letters. After this many seconds without the user the AI may close it. An unsure word is checked now and then.
const GONE = 'away: ', OPEN = 20, CHECK = 15, LONGEST = 180;
// Another page than the game is there. Keys that fight would press its buttons. How often it is looked for in seconds, and after how many it is the end.
// Where the page says that it goes on by itself, such as a replay, that takes longer.
const REGULAR = 2.5, SURELY = 5, WAITS = 30, LEFT = 'the screen says something else than while it played, so nothing is pressed';
const isAway = (state) => !!state?.resting?.startsWith?.(GONE);

// What is wrong, in words that say what to change, or null. now: how it goes. unmoved: for how many seconds the keys have moved nothing.
function trouble(now, { how, fire = 'tap', runs, actions, moving, target, round = 1 }, unmoved = 0) {
  // A replay or a menu is no mistake. The PC waits, and ends it by itself if that takes long.
  if (!now || now.resting) return null;
  if (how === 'keys' && now.movedByKeys === false && unmoved > STILL) return KEYS_DO_NOTHING;
  if (runs) return now.seconds > 8 && !now.dodged ? 'Nothing was dodged yet. Check that the figure really runs forward by itself, and give me at its feet. If the picture shows a figure that walks freely, leave runs out.' : null;
  // The end of a round also says something, so that is waited for.
  if (actions && round < 2 && now.seconds > 120 && !now.rewards) return 'Nothing on the screen shows yet how well it goes, so it cannot learn which action helps. Give gauges, such as a bar that shows health, progress, or energy.';
  const { seconds, targetSeenPercent: seen, sinceTargetSeconds: gone, shots = 0, hits = 0 } = now;
  if (now.fixedTarget) return null;
  if (now.viewStuck) return 'The view does not turn when the mouse moves. The round may not have begun yet, a menu may be open, or this game turns the view with keys.';
  if (how === 'keys' && seconds > 2 && now.ownFigureSeenPercent < 20) return 'The own figure is hardly ever found. Give me by another color, by a learned object, or by atX,atY.';
  if (moving && seconds > 6 && gone > 8) return 'Nothing moves here any more that it could go for. If the way goes on somewhere, use walk to get there, and then play again. If opponents are there, give target by their color.';
  // With a target that was named, nothing that fits means that its description is wrong, also where other things move.
  if ((!moving || target?.length) && seconds > 2 && (seen < 5 || gone > (now.lookingAround ? 9 : 5))) return 'Nothing that fits target was seen ' + (seen < 5 ? 'yet' : 'for ' + Math.round(gone) + ' seconds') + '. Take its color again from a picture that shows it, or teach it with learn_object. If it is somewhere else in the level, use walk to get there.' + (round > 1 ? ' Another level or challenge than before may have begun: read what stands there first.' : '') + ' The round may also be over.';
  if (now.onlyBars && fire === 'hold' && now.onTargetPercent < 15) return 'Only the bars over the figures have this color. Take a color of the figures themselves.';
  if (fire === 'tap' && shots >= 12 && hits < shots * 0.25) return 'Most shots change nothing. What is aimed at may not be a target, or it takes several hits, and then fire hold is right. To click one thing again and again that stays in its place, give target as atX,atY with fire tap.';
  if (how === 'camera' && seconds > 3 && now.onTargetPercent !== null && now.onTargetPercent < 15) return 'The aim hardly ever reaches the target. Something else on the screen may have the same color. Limit area, or take another color.';
  return null;
}

// How a fight goes, from native/Bout.cs: who was hit flies away. A knockout counts more than a hit. lost: how often the own figure was hit or fell.
const inBout = (state) => Number.isFinite(state?.landed);
const wonIn = ({ landed = 0, downs = 0 }) => landed + 3 * (downs ?? 0), lostIn = ({ taken = 0, falls = 0 }) => (taken ?? 0) + (falls ?? 0);
// A few hits more or less are luck.
const loses = (won, lost) => lost >= 3 && lost > won * 1.5;
const RETHINK = ' Do not go on like this. Look at the pictures of the last seconds: which figure is the own one, and who is the opponent? Then change what does not fit: me or target, by its name, its color, or as a learned object, and seen, stay, or actions. What each action is for, close or far, also sets the distance.';
const LEARN_MORE = ' Different ways to play did not help here. Look up with web_search how skilled players play this game: its strongest moves, their combinations, and how they move and recover. Give those as sequences in actions, such as “down+C” or “C C X”. They are tried, and how often each of them hits is kept.';
// A fight for which only single keys are known. What skilled players put together is worth knowing from the first round on, and not only after losing.
// Once for each game, because it costs the user a search.
const COMBINE = 'Only single keys are known for this fight, and no combinations. The play goes on by itself, so look up once with web_search, now, which strong moves and combinations skilled players use in this game with this character, and how they recover. Then call play again with those as abilities, such as “down+C” or “C C X”. They are tried, and those that hit are kept.';
function combinesNothing({ how, abilities }, saved) {
  const attacks = (abilities ?? []).filter(({ when }) => when === 'close' || when === 'far');
  return how === 'keys' && attacks.length > 0 && !saved?.askedMoves && !abilities.some(({ keys }) => /\S[\s+]+\S/.test(String(keys)));
}
const ROUNDS = 3, LOSING = 'In each of the last ' + ROUNDS + ' rounds the own figure was hit or fell clearly more often than it hit anybody.' + RETHINK;

// A way to play in a few words, so that the AI does not try the same one twice. A name tag is only told as such, because it can be the name of a person.
const kindOf = (one) => one.object ? '“' + one.object + '”' : one.name ? 'by its name' : one.color ?? (one.colorX !== undefined ? 'by the color at ' + one.colorX + ',' + one.colorY : one.imageX !== undefined ? 'by its picture' : 'at a fixed place');
function wayOf({ how, runs, seen, stay, target, me, actions, abilities, fire, fireWith }) {
  const keys = [...(fire && fire !== 'none' ? [keyName(fireWith ?? 'LeftMouse') ?? fireWith] : []), ...(actions ?? []).map((one) => String(one).split(/:(?!\d)| - /)[0].trim()), ...(abilities ?? []).map((one) => one.keys)];
  return [how + (runs ? ' as a runner' : ''), seen && 'seen ' + seen, stay && 'with stay', !runs && 'target ' + (target?.length ? target.slice(0, 3).map(kindOf).join(' and ') : 'what moves'), me && 'me ' + kindOf(me), keys.length && 'keys ' + keys.join(', ')].filter(Boolean).join('; ').slice(0, 200);
}
const counted = ({ landed, taken, downs, falls }) => [Number.isFinite(landed) && landed + ' landed', Number.isFinite(taken) && taken + ' taken', downs > 0 && downs + ' knocked out', falls > 0 && 'fell ' + falls + (falls === 1 ? ' time' : ' times')].filter(Boolean).join(', ');
// Whether a way to play did not help. Without a fight nobody can tell.
const inVain = (plan) => inBout(plan) && wonIn(plan) <= lostIn(plan);
const triedWords = (plans) => plans.length ? 'Tried already: ' + plans.map((one) => one.way + ' (' + [Math.round(one.seconds) + ' s', counted(one)].filter(Boolean).join(', ') + ')').join(' | ') + '. Do not repeat what did not help.' : '';

// It plays as it should, but does it help? before: how it went SPAN seconds ago. What is counted is only what the screen shows: health that gets
// less, on either side, points, and hits. Gives words, or null. Unlike trouble this never ends a play, because fighting badly is better than standing still.
function useless(now, before, { fire = 'none', abilities, actions, moving, runs }) {
  if (!now || !before || now.resting || runs || actions) return null;
  const gained = (state) => (state.hits ?? 0) + (state.rewards ?? 0) + (state.abilities ?? []).reduce((sum, one) => sum + (one.gained ?? 0), 0), used = (state) => (state.abilities ?? []).reduce((sum, one) => sum + (one.used ?? 0), 0);
  const won = gained(now) - gained(before), struck = (now.struck ?? now.attacks ?? 0) - (before.struck ?? before.attacks ?? 0), hurt = now.ownHurtPercent ?? 0, weaker = now.targetBar != null && before.targetBar != null && now.targetBarOf === before.targetBarOf && now.targetBar < before.targetBar - 3;
  const fell = (now.falls ?? 0) - (before.falls ?? 0);
  if (fell >= 2) return 'The figure fell down ' + fell + ' times in ' + SPAN + ' seconds. ' + (now.groundKnown ? 'The targets may be over the edge: give stay, the part of the ground where it is safe.' : 'The ground is not found here: give seen side and stay, a box around the safe part of the ground.');
  if (inBout(now) && inBout(before)) {
    const grew = wonIn(now) - wonIn(before), lost = lostIn(now) - lostIn(before), together = (now.foughtSeconds ?? SPAN) - (before.foughtSeconds ?? 0), strikes = fire !== 'none' || abilities?.some(({ when }) => !['danger', 'hurt'].includes(when));
    if (loses(grew, lost)) return 'In ' + SPAN + ' seconds the own figure was hit or fell ' + lost + ' times, and landed ' + (now.landed - before.landed) + ' hits.' + RETHINK;
    // Where one of them was hardly seen, no hits say nothing.
    if (grew <= 0 && won <= 0 && !weaker && together >= SPAN / 3) {
      if (struck >= 12) return 'It struck ' + struck + ' times in ' + SPAN + ' seconds and hit nobody.' + RETHINK;
      if (strikes && Number.isFinite(now.struck ?? now.attacks) && struck <= 2 && now.seconds > 30) return 'It hardly attacked, ' + struck + ' times in ' + SPAN + ' seconds, although both sides were seen.' + RETHINK;
    }
  }
  // Clicking one place again and again is a way to play. What it brings shows only in the game.
  if (now.fixedTarget && (abilities || !['none', 'tap'].includes(fire))) return 'target is only a fixed place on the screen, so nothing shows whether this helps. Give what to go for by color or as a learned object' + (moving === undefined ? ', or leave target out with keys or cursor, and it goes for what moves.' : '.');
  if (hurt >= 30 && won <= 0 && !weaker) return 'The own health fell by ' + Math.round(hurt) + '% in 10 seconds, and nothing got better for it. Change the plan: other abilities, a key that dodges or blocks with danger, prefer closest, or another target.';
  if (struck >= 12 && won <= 0 && !weaker && now.targetBar !== undefined) return 'It struck ' + struck + ' times in ' + SPAN + ' seconds, and nothing on the screen shows that it helped. What it strikes may be no opponent, or this attack needs another key or distance.';
  const idle = (now.abilities ?? []).filter((one) => !one.used).map(({ name }) => name);
  if (abilities && now.seconds > 30 && now.closeTargets > 0 && used(now) === used(before)) return 'No ability was used for ' + SPAN + ' seconds although targets were near' + (idle.length ? ' (' + idle.join(', ') + ')' : '') + '. Say again in actions when each of them helps.';
  return null;
}

class Playing {
  // run: the reacting itself, until it ends. native: the helper.
  // goal: how and fire of play, when it goes by a goal and not by rules.
  // window: of the game, for what the user says about it and for its words. Rules have no goal.
  // words: reads what stands in the window of the game. pace: how often guard looks, in milliseconds.
  constructor({ native, allowed, run, goal = null, window, words = null, pace = 1000 }) {
    Object.assign(this, { native, allowed, goal, window, words, pace, outcome: null, still: null, acted: 0, actedAt: Date.now(), began: Date.now(), looked: Date.now(), news: [], result: null, finish: null, learned: null, usual: null, scenes: 0, told: '', openSince: null, readAt: 0, checking: null, roundId: 0, stopped: false, page: new StillPlaying(), others: 0, left: null, lookedAt: 0 });
    this.done = run.then((result) => result, (error) => ({ reactions: [], ended: this.stopped || error.message })).then(async (result) => {
      const sight = await this.finish?.();
      this.result = { ...this.kept(result), ...sight, ...(this.outcome && { outcome: this.outcome }) };
      return this.result;
    });
  }

  // What was found out about the game is for the next time and not for the AI.
  // What the keys do is in the notes of the game, and not in every answer.
  kept({ learned, keysDo: _, ...state }) { if (learned) this.learned = learned; return state; }

  async state() {
    const state = await this.native.request('playing').catch(() => null);
    if (!state) return null;
    this.still = state.movedByKeys === false && !state.resting ? this.still ?? Date.now() : null;
    const acted = (state.reactions ?? []).reduce((sum, count) => sum + count, 0);
    if (acted !== this.acted) Object.assign(this, { acted, actedAt: Date.now() });
    this.judges(state);
    return this.kept(state);
  }

  // Counts the whole rounds in a row that went badly. Each round counts from zero again, so the last look at one says how it ended.
  judges(state) {
    if (!inBout(state)) return;
    const { bout, roundId } = this;
    if (bout && bout.round !== roundId) this.lostInRow = loses(bout.won, bout.lost) ? (this.lostInRow ?? 0) + 1 : 0;
    this.bout = { round: roundId, won: wonIn(state), lost: lostIn(state) };
  }

  // What belongs to a warning that playing does not help: what skilled players do, once two different ways did not help, and what was tried before.
  adds() {
    if (this.setup) (this.vain ??= new Set()).add(wayOf(this.setup));
    const tried = this.learner?.triedBefore?.() ?? '';
    return (this.vain?.size >= 2 ? LEARN_MORE : '') + (tried && ' ' + tried);
  }

  wrong(state) { return this.goal && trouble(state, this.goal, this.still === null ? 0 : (Date.now() - this.still) / 1000); }

  // Reads the screen only when something looks different: the hands rest, another scene came, or there is nothing to go for.
  async signs(state) {
    this.lookedAt = Date.now();
    if (!this.words || !state || this.result || this.stopped || this.checking) return;
    const round = this.roundId;
    // OCR may finish after a restart. Neither its words nor its baseline belong to the new round.
    const read = async () => {
      const mark = this.checking = {};
      try {
        const text = await this.words().catch(() => null);
        return round === this.roundId && !this.result && !this.stopped ? text : null;
      } finally { if (this.checking === mark) this.checking = null; }
    };
    if (!this.goal) return this.signsBesideRules(state, read, round);
    const plays = !state.resting && (state.fixedTarget || state.targetSeenPercent > 30) && state.sinceTargetSeconds < 0.5;
    if (!this.usual) {
      if (!plays || state.seconds <= 1) return;
      const text = await read();
      // Before the view has turned, this may be a menu. Its words must not become what is usual.
      if (text !== null && state.viewMeasured === false) {
        const menu = whatItSays(text, new Set());
        if (menu?.exact && menu.kind === 'over' && round === this.roundId && !this.stopped && !this.result) return void this.ends(menu);
        if (state.seconds < 8) return;
      }
      if (text !== null && round === this.roundId && !this.stopped && !this.result) { this.usual = new Set(linesOf(text)); this.page.isOther(text); }
      return;
    }
    const doubt = state.resting || state.scenes > this.scenes || state.sinceTargetSeconds > 2 || this.others > 0 || !!(this.goal.runs || this.goal.actions || this.goal.how === 'keys') && Date.now() - this.readAt > REGULAR * 1000;
    if (!doubt && !this.told || Date.now() - this.readAt < (this.others === 1 ? 700 : 1400)) return;
    this.readAt = Date.now();
    this.scenes = state.scenes ?? 0;
    const text = await read();
    if (text === null || round !== this.roundId || this.result || this.stopped) return;
    // While there is still something to go for, only words that leave no doubt count. The names in a list of who hit whom do not.
    // One word, such as “Shop” over a door, needs another sign that the game is not in front.
    const open = awayIn(text, this.usual), left = this.leaves(text, plays), away = open && (open.sure || state.resting && !left) ? open : null;
    const found = away ? null : whatItSays(text, this.usual), said = found?.exact || state.resting || state.sinceTargetSeconds > 1 ? found : null, goesOn = said?.kind === 'wait' && (said.exact || !left);
    const wait = away ? GONE + 'the screen says “' + away.words + '”' : goesOn ? 'the screen says “' + said.words + '”' : left ? LEFT : '';
    if (said?.kind === 'over') return void this.ends(said);
    if (left && !away && left.looks > 2 && Date.now() - left.at > (goesOn ? WAITS : SURELY) * 1000) return void this.finished('the screen says something else than while it played: what always stood there is gone, and a page with other words stays. So the round is over or a menu is open', found?.outcome ?? null);
    const tell = (what) => this.native.request('tellPlay', what ? { what } : {}).catch(() => {});
    if (away && this.told.startsWith(GONE)) {
      if (Date.now() - this.openSince > LONGEST * 1000) return void this.finished('it waited too long for the game, ' + this.told);
      // Another page of the same bag changes nothing. One word alone says little, so it is checked whether anything else still holds the hands.
      if (away.sure || Date.now() - this.checkedAt < CHECK * 1000) return;
      this.checkedAt = Date.now();
      await tell();
      await delay(400);
      if (this.result || this.stopped || round !== this.roundId) return;
      const now = await this.native.request('playing').catch(() => null);
      if (now?.resting) return void await tell(this.told);
      Object.assign(this, { told: '', openSince: null });
      return;
    }
    if (wait === this.told) return;
    Object.assign(this, { openSince: away ? Date.now() : null, checkedAt: Date.now() });
    this.told = wait;
    await tell(wait);
  }

  // Whether another page than the game is there, seen at two looks in a row: { at, looks } since then, or null.
  leaves(text, plays) {
    const names = this.tags?.list.map(({ name }) => name);
    if (this.left) {
      if (this.page.staysOther(text, { names })) this.left.looks++;
      else Object.assign(this, { left: null, others: 0 });
      return this.left;
    }
    this.others = this.page.isOther(text, { plays, lostOwn: !!this.tags?.lostOwn, names }) ? this.others + 1 : 0;
    return this.left = this.others > 1 ? { at: Date.now(), looks: 0 } : null;
  }

  // While the AI thinks about a warning nobody else looks, and a match can end then too.
  async keepsLooking(signal) {
    while (!this.result && !this.stopped && this.words && this.goal) {
      if (Date.now() - this.lookedAt > this.pace * 1.8) await this.signs(await this.state());
      if (await this.wait(this.pace, signal)) return;
    }
  }

  // Rules know nothing about rounds, and may be waiting for just such words: “Play again” can be what they click. So only an end that was not there
  // from the start counts, and only when no rule does anything about it.
  async signsBesideRules(state, read, round) {
    const idle = Date.now() - this.actedAt;
    if (this.usual ? idle < 3000 || Date.now() - this.readAt < 2500 : state.seconds <= 1) return;
    this.readAt = Date.now();
    const text = await read();
    if (text === null || round !== this.roundId || this.result || this.stopped) return;
    if (!this.usual) { this.usual = new Set(linesOf(text)); return; }
    const said = awayIn(text, this.usual) ? null : whatItSays(text, this.usual);
    if (said?.exact && said.kind === 'over') await this.ends(said);
  }

  // What stands there while it plays. counts: it also has to see a target right now, because this may be a menu.
  async sawUsual(counts) {
    const round = this.roundId, state = counts && !this.usual ? await this.state() : null;
    if (counts && !(state && !state.resting && state.viewMeasured !== false && (state.fixedTarget || state.targetSeenPercent > 5) && state.sinceTargetSeconds < 0.5)) return;
    const text = this.usual || this.result || this.stopped || round !== this.roundId ? null : await this.words?.().catch(() => null);
    if (text && !this.usual && round === this.roundId && !this.result && !this.stopped) this.usual = new Set(linesOf(text));
  }

  ends({ words, outcome }) { return this.finished('the screen says “' + words + '”, so the round is over or a menu is open', outcome); }

  // The rules may use the same kinds of inputs as those that the user has agreed to.
  covers(rules) { return inputsOf(rules).every((input) => this.allowed.has(input)); }

  allow(rules) { for (const input of inputsOf(rules)) this.allowed.add(input); }

  async wait(time, signal) {
    const over = new AbortController();
    try { return await Promise.race([this.done, delay(time, null, { signal: AbortSignal.any([over.signal, ...(signal ? [signal] : [])]) })]); }
    finally { over.abort(); }
  }

  // What is learned in this game, for the AI, so that it can answer when the user asks. Only when that is new.
  learns() {
    const learning = this.learner?.fact?.();
    if (!learning || learning === this.learnt) return {};
    this.learnt = learning;
    return { learning };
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
    const amounts = this.learner?.amounts?.told(this.learner.now()), learning = this.learns();
    return { text: { ...state, ...(amounts && { amounts }), ...learning, ...(typeof recent === 'string' && { recent: 'The second, wide picture shows what happened since your last look, from left to right, each with its age. Its positions are no click positions.' }) }, ...(typeof recent === 'string' && { recent }) };
  }

  // The first seconds of a game played by a goal. Resolves early when it is over.
  async proof(signal) {
    let state = null, wrong = null;
    for (const until = Date.now() + PROOF; Date.now() < until && !this.result;) {
      if (await this.wait(GLANCE, signal)) break;
      state = await this.state() ?? state;
      // Read beside, so that the first seconds take no longer.
      this.signs(state).catch(() => {});
      wrong = this.wrong(state);
    }
    return { state, wrong };
  }

  // After the answer of the AI this looks on by itself. Resolves with what stays wrong, for the AI, and it plays on while the AI thinks about
  // it. When that changed nothing, it ends: asking again and again would only cost calls.
  async guard(signal) {
    const past = [];
    for (let bad = 0, well = 0; !this.result && (this.goal || this.words);) {
      if (await this.wait(this.pace, signal)) return null;
      const state = await this.state(), wrong = this.wrong(state);
      await this.signs(state);
      if (!this.goal) continue;
      // What was found out beside the play and the AI should know. Each of them is told once.
      if (state && this.news.length) return { playing: true, ...state, warning: this.news.splice(0).join(' ') };
      const open = isAway(state) && await this.leftOpen();
      if (open) return { playing: true, ...state, warning: open };
      // A new round counts from the start again.
      if (state && past.length && state.seconds < past.at(-1).seconds) past.length = 0;
      if (state) past.push(state);
      if (past.length > SPAN + 1) past.shift();
      const may = !wrong && !!state && (this.asks ?? 0) < ASKS && Date.now() - (this.askedAt ?? 0) > AGAIN * 1000;
      const doubt = !may ? null : this.lostInRow >= ROUNDS ? LOSING : past.length > SPAN ? useless(state, past[0], this.goal) : null;
      if (doubt) {
        this.lostInRow = 0;
        this.asks = (this.asks ?? 0) + 1;
        this.askedAt = Date.now();
        return { playing: true, ...state, warning: doubt + this.adds() };
      }
      // That was watched for long enough already.
      bad = wrong === KEYS_DO_NOTHING && !this.complained ? PATIENCE : wrong ? bad + 1 : 0;
      well = wrong ? 0 : well + 1;
      if (well >= CALM) this.complained = false;
      if (bad < PATIENCE) continue;
      if (this.complained) return void this.stop(wrong);
      this.complained = true;
      return { playing: true, ...state, warning: wrong };
    }
    return null;
  }

  // Words for the AI when a bag or a menu stays open and the user does not seem to need it. A key that was tried may have opened it.
  async leftOpen() {
    if (!this.openSince || this.openSince === this.askedOpen || Date.now() - this.openSince < OPEN * 1000 || (this.opens ?? 0) >= ASKS) return null;
    const idle = await this.native.request('idle').catch(() => 0);
    if (typeof idle !== 'number' || idle < OPEN * 1000) return null;
    Object.assign(this, { askedOpen: this.openSince, opens: (this.opens ?? 0) + 1 });
    return 'A bag, shop, map, or menu has been open for ' + OPEN + ' seconds (' + this.told.slice(GONE.length) + '), so nothing is pressed. Look at it. If it is not needed, close it with its own key or button, and the play goes on by itself.';
  }

  // The round is over. Another one may follow. outcome: 'won', 'lost', or null when nothing says it.
  finished(why, outcome = null) {
    this.outcome = outcome;
    return this.native.request('quit', { why, outcome }).catch(() => {});
  }

  // The next round begins with new counts.
  again() { Object.assign(this, { outcome: null, still: null, scenes: 0, told: '', openSince: null, readAt: 0, checking: null, others: 0, left: null, roundId: this.roundId + 1 }); this.page.again(); if (this.goal) this.goal.round = (this.goal.round ?? 0) + 1; }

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
  // A name over a figure, however it is written
  if (a.one.name || b.one.name) return !!a.one.name && !!b.one.name && folded(a.one.name).signs.join('') === folded(b.one.name).signs.join('');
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
function playSummary({ runs, landed, taken, downs, falls, seconds, shots, hits, looksPerSecond: rate, targetSeenPercent: seen, onTargetPercent: on, rounds, outcome, learning, ended }) {
  const known = (value) => Number.isFinite(value);
  const info = [known(seconds) ? 'played for ' + seconds + ' s' : 'play did not complete', known(shots) && known(hits) ? hits + ' hits with ' + shots + ' shots' : '', known(rate) ? rate + ' looks/s' : '', runs ? 'played as a runner' : '', known(landed) ? landed + ' hits landed' : '', known(taken) ? taken + ' hits taken' : '', downs ? downs + ' knocked out' : '', falls ? 'fell down ' + falls + (falls === 1 ? ' time' : ' times') : '', known(seen) && !runs ? seen + '% target seen' : '', known(on) ? on + '% on target' : '', known(rounds) ? rounds + ' rounds' : '', ['won', 'lost'].includes(outcome) ? outcome : '', ended ? 'ended: ' + String(ended).replace(/\s+/g, ' ').slice(0, 180) : '', learning ?? ''];
  return info.filter(Boolean).join(', ');
}

// What the AI hears when the play has ended after its last answer.
const ENDED = 'What you had started has ended. Look at the screen. If what the user wants is not done yet, or a new round can begin, go on. Otherwise use no tool and say in one or two short sentences how it went.';

// The same while it still plays.
const WRONG = 'What you had started still plays, but something is wrong with it. Call play with only what has to change, and it goes on without a break, or end it with stop. If it is right as it is, answer in one short sentence without a tool.';
const GOES_ON = 'What you began with play goes on while you think. If something about it has to change, call play with only that, and it goes on without a break. Only stop ends it.';

// A name in avoid that nobody has taught yet.
const unknownNames = (names, why = '') => names.map((name) => '“' + name + '”').join(', ') + (why ? ' cannot be recognized: ' + why.replace(/\.$/, '') : names.length > 1 ? ' are not known in this game' : ' is not known in this game') +
  ', so it plays without that. To add it while this plays, teach it with learn_object, and then call play with only the field it belongs in: target, me, or avoid for what is not to be aimed at or touched. Words over a figure can be given as name. The own health is a box in health.';

module.exports = { COMBINE, combinesNothing, wayOf, inVain, triedWords, alike, isAway, trouble, useless, changeOf, sameColor, unknownNames, WRONG, GOES_ON, Playing, beside, inputsOf, playSummary, FIRST_LOOK, NOTE, ENDED };
