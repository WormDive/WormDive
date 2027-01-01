const { SPAN, CLOCK, DAY, span, moment, lasting } = require('./when.cjs');
const { words, rank } = require('./match.cjs');

// Power plans, when the screen goes off and the PC sleeps, and keeping it awake for a time.

const PC = '(?:(?:the |my |this )?(?:computer|pc|laptop|machine|system|notebook))', BOX = '(?:the |my |this )?(?:computer|pc|laptop)', SCREEN = '(?:the |my |this )?(?:screen|display|monitor)s?', IT = `(?:${PC}|${SCREEN}|it)`;
const ASLEEP = '(?:go(?:ing)? to sleep|sleep(?:ing)?|fall(?:ing)? asleep|go(?:ing)? (?:in|into|on) (?:standby|sleep mode|stand-by)|hibernat(?:e|ing)|suspend(?:ing)?|doz(?:e|ing) off)', DARK = '(?:turn(?:ing)? off|go(?:ing)? (?:off|dark|black|blank|to sleep)|switch(?:ing)? off|shut(?:ting)? off|tim(?:e|ing) out|blank(?:ing)?|sleep(?:ing)?|dim(?:ming)?)';
// How long: for a time, until a time of day, or open.
const LONG = `(?:,? (?:for (?:the next |another |at least |about )?(${SPAN})|(?:until|till|til) ((?:${DAY} (?:at )?)?${CLOCK}(?: ${DAY})?)|(all night|overnight|through the night|for the night)|(?:for now|until (?:i say (?:so|otherwise)|further notice|i tell you)|from now on|indefinitely)))?`;
const AWAKE = [
  // "Keep it up" and "keep it on" are about something else.
  new RegExp(`^keep (${IT}) (?:awake|from ${ASLEEP})${LONG}$`), new RegExp(`^keep (${BOX}|${SCREEN}) (?:on|up|alive|running|active|from ${DARK})${LONG}$`),
  new RegExp(`^(?:don.?t|do not) (?:let|allow|have) (?:(it) (?:to )?${ASLEEP}|(${BOX}|${PC}|${SCREEN}) (?:to )?(?:${ASLEEP}|${DARK}))${LONG}$`), new RegExp(`^(?:prevent|stop|block) (?:(it) (?:from )?${ASLEEP}|(${BOX}|${PC}|${SCREEN}) (?:from )?(?:${ASLEEP}|${DARK}))${LONG}$`),
  new RegExp(`^(?:don.?t|do not) (?:put (${IT}) (?:to sleep|in standby)|(?:turn|switch) off (${SCREEN})|(?:turn|switch) (${SCREEN}) off)${LONG}$`), new RegExp(`^make sure (?:that )?(${IT}) (?:stays (?:awake|on|up)|(?:doesn.?t|does not) (?:${ASLEEP}|${DARK}))${LONG}$`),
  new RegExp(`^(${IT}) (?:should|has to|must|needs to) stay (?:awake|on|up)${LONG}$`), new RegExp(`^(?:stay|remain) (awake)${LONG}$`), new RegExp(`^(?:turn|switch) on (?:the )?(?:(caffeine|keep[ -]awake|stay[ -]awake)(?: mode)?)${LONG}$`),
];
const ASLEEP_AGAIN = [
  new RegExp(`^you (?:can|may) (?:let|allow) (?:${IT}) (?:to )?(?:${ASLEEP}|${DARK})$`), new RegExp(`^(?:(?:you can |now |okay )?(?:let|allow) (?:${IT}) (?:to )?(?:${ASLEEP}|${DARK})(?: (?:again|now|normally|as usual|like normal))+|(?:${IT}) (?:can|may) (?:${ASLEEP}|${DARK})(?: (?:again|now|normally|as usual))+)$`),
  new RegExp(`^(?:stop|quit|end) (?:keeping|holding) (?:${IT}) (?:awake|on|up|from ${ASLEEP})$`), new RegExp(`^(?:you )?(?:don.?t|do not) (?:need to |have to )?keep (?:${IT}) (?:awake|on|up) any ?more$`), /^(?:turn|switch) off (?:the )?(?:caffeine|keep[ -]awake|stay[ -]awake)(?: mode)?$/,
];
const ASKS_AWAKE = new RegExp(`^(?:how long (?:will|does) (?:${IT}) stay (?:awake|on|up)|are you (?:still )?keeping (?:${IT}) (?:awake|on|up)|(?:is|are) (?:${IT}) (?:being )?kept (?:awake|on))(?: for)?$`);

const PLAN = '(?:power|energy|battery) ?(?:plan|mode|scheme|profile|setting|option)s?';
const ASKS_PLAN = [
  new RegExp(`^(?:what|which)(?: is|.s)? (?:the |my )?(?:current |active )?${PLAN}(?: (?:is (?:on|active|in use|used|selected|set|running)|(?:am i|is (?:${PC})) (?:on|in|using)|are there|do i have|can i (?:choose|use)))?(?: (?:right )?now)?$`), new RegExp(`^(?:list|show(?: me)?|tell me) (?:all )?(?:the |my )?(?:available )?${PLAN}$`),
  new RegExp(`^(?:is|am) (?:${PC}|i) (?:in|on|using) (?:the )?(?:high performance|power sav(?:er|ing)|balanced|best performance)(?: (?:mode|plan))?$`),
];
const ASKS_TIMES = new RegExp(`^(?:when (?:does|do|will) (?:${IT}) (?:${ASLEEP}|${DARK})|(?:after )?how long (?:until|before|till|does it take (?:until|before)) (?:${IT}) (?:${ASLEEP}|${DARK}|turns off|goes (?:off|to sleep|dark)|sleeps)|what(?:.?s| is) (?:the |my )?(?:screen|display|sleep|monitor) ?(?:time ?out|timer|time|delay)|what (?:are|is) (?:the |my )?sleep settings?)$`);
const KINDS = [['saver', /^(?:best )?(?:power|energy|battery|eco)(?:[ -]?(?:sav(?:er|ing)|efficien(?:t|cy)))$|^eco(?:nomy)?$|^low(?:er)? power$/], ['ultimate', /^ultimate(?: performance)?$/], ['high', /^(?:high|best|full|max(?:imum)?|top|highest)(?:[ -](?:performance|power))$|^performance$/], ['better', /^better performance$/], ['balanced', /^balanced?$|^normal$|^standard$|^default$|^recommended$/]];
const kindOf = (text) => KINDS.find(([, pattern]) => pattern.test(text))?.[0];
const SURE = '(high[ -]performance|best performance|ultimate performance|maximum performance|power[ -]sav(?:er|ing)|energy[ -]sav(?:er|ing)|balanced power|balanced)';
const CHOOSE = [
  new RegExp(`^(?:switch|change|set|put|turn) (?:the |my |${PC} )?(?:current )?${PLAN} (?:over |back )?(?:to|on|in|into) (?:the )?(.{2,40}?)(?: (?:mode|plan|one))?$`), new RegExp(`^(?:use|switch (?:over |back )?to|change to|turn on|activate|enable|choose|select|go to|set) (?:the )?(.{2,40}?) ${PLAN}$`),
  new RegExp(`^(?:use|switch (?:over |back )?to|change to|turn on|activate|enable|go (?:in|into|to)|put (?:${PC}|it) (?:in|into|on)|set (?:${PC}) to|run (?:${PC}) (?:in|on)) (?:the )?${SURE}(?: (?:mode|plan|power))?$`), new RegExp(`^turn ${SURE} (?:mode )?on$`),
];
const SUPPLY = '(?:,? (?:(?:when|while|if) (?:it.?s |it is |i.?m |i am |on )?)?(?:(on battery(?: power)?|unplugged|(?:running )?on (?:the )?battery)|(plugged in|on (?:ac|mains|the charger|the cable|power)|charging)))?';
const IDLE = '(?: (?:of|with|without) (?:inactivity|idle(?: time)?|no activity|doing nothing|(?:any )?activity|no use|being idle|use))', WHILE_IDLE = '(?: when(?:ever)? (?:it.?s |i.?m |it is |i am )?(?:idle|inactive|away|not (?:in use|used|here)|nobody (?:is here|uses it)))';
const IN = `(?:after|to|at)`;
// What the times mean: [pattern, the part with the time, the part that may say the battery]
const TIMES = [
  ['screen', new RegExp(`^(?:always |automatically )?(?:turn|switch|shut) (?:off ${SCREEN}|${SCREEN} off) (?:automatically )?(?:after|when i.?m (?:away|gone|idle) for) (${SPAN})${IDLE}?${WHILE_IDLE}?${SUPPLY}$`)],
  ['screen', new RegExp(`^(?:let|make|have|set|i want) ${SCREEN} (?:to )?${DARK} (?:automatically )?after (${SPAN})${IDLE}?${SUPPLY}$`)],
  ['screen', new RegExp(`^(?:set|change|make|put) (?:the |my )?(?:screen|display|monitor)(?:.?s)? ?(?:time ?out|off time|sleep(?: time)?|timer) (?:to|at|be) (${SPAN}|never)${SUPPLY}$`)],
  ['sleep', new RegExp(`^(?:let|make|have|set|i want) ${PC} (?:to )?(?:always |automatically )?${ASLEEP} (?:automatically )?after (${SPAN})${IDLE}?${WHILE_IDLE}?${SUPPLY}$`)],
  ['sleep', new RegExp(`^(?:always |automatically )put ${PC} to sleep after (${SPAN})${IDLE}?${SUPPLY}$|^put ${PC} to sleep after (${SPAN})${IDLE}${SUPPLY}$`)],
  ['sleep', new RegExp(`^(?:set|change|make|put) (?:the |my )?(?:(?:computer|pc|laptop)(?:.?s)? )?sleep ?(?:time ?out|time|timer|delay) (?:to|at|be) (${SPAN}|never)${SUPPLY}$`)],
  ['screen', new RegExp(`^(?:never (?:turn off ${SCREEN}|turn ${SCREEN} off|let ${SCREEN} ${DARK})|${SCREEN} (?:should|must) never ${DARK}|(?:set|make|have) ${SCREEN} (?:to )?never ${DARK})()${SUPPLY}$`)],
  ['sleep', new RegExp(`^(?:never (?:put ${PC} to sleep|let ${PC} ${ASLEEP})|${PC} (?:should|must) never ${ASLEEP}|(?:set|make|have) ${PC} (?:to )?never ${ASLEEP})()${SUPPLY}$`)],
];

// Most sentences have none of these words, and then the long rules are not even prepared.
const HINTS = /sleep|awake|caffeine|standby|stand-by|hibernat|suspend|doz|power|energy|performance|balanced|eco|\b(?:computer|pc|laptop|machine|system|notebook|screens?|displays?|monitors?)\b/;
const tidy = (text) => text.toLowerCase().replace(/[’]/g, "'").replace(/[.!?]+$/, '').replace(/\s+/g, ' ').trim();
const pc = (target, more) => ({ do: 'pc', target, ...more });

// How long something was asked for: {} is open, null is not clear.
function lengthOf(length, until, night, now) {
  if (length) { const time = span(length); return time ? { length: time } : null; }
  if (until) {
    const day = new RegExp(`^(${DAY}) (?:at )?`).exec(until), rest = day ? until.slice(day[0].length) : until, late = new RegExp(`^(${CLOCK}) (${DAY})$`).exec(rest);
    const when = moment(late?.[1] ?? rest, day?.[1] ?? late?.[2], now);
    return when ? { when } : null;
  }
  if (night) { const morning = new Date(now); morning.setHours(8, 0, 0, 0); return { when: morning.getTime() <= now ? morning.setDate(morning.getDate() + 1) : morning.getTime() }; }
  return {};
}

// "For two hours" in a sentence whose other words were understood by their meaning
function awakeTime(raw, now = Date.now()) {
  const text = tidy(raw), length = new RegExp(`\\bfor (?:the next |another |at least |about )?(${SPAN})\\b`).exec(text)?.[1];
  return lengthOf(length, null, /\b(?:all night|overnight)\b/.test(text), now) ?? {};
}

function powerWords(raw, now = Date.now()) {
  const text = tidy(raw);
  if (text.length > 120 || !HINTS.test(text)) return undefined;
  if (ASLEEP_AGAIN.some((pattern) => pattern.test(text))) return pc('awake', { change: 'off' });
  for (const pattern of AWAKE) {
    const found = pattern.exec(text);
    if (!found) continue;
    // The last three parts are the time, and one of those before is what it is about.
    const time = lengthOf(...found.slice(-3), now), about = found.slice(1, -3).find(Boolean);
    return time ? pc('awake', { change: 'on', ...(new RegExp(`^${SCREEN}$`).test(about) && { text: 'screen' }), ...time }) : undefined;
  }
  for (const [what, pattern] of TIMES) {
    const found = pattern.exec(text);
    if (!found) continue;
    const at = found.findIndex((part, i) => i > 0 && part !== undefined && (part === '' || part === 'never' || span(part)));
    if (at < 0) return undefined;
    const time = found[at] && found[at] !== 'never' ? span(found[at]) : 0, supply = found[at + 1] ? 'battery' : found[at + 2] ? 'plugged' : '';
    return time && (time < 60_000 || time > 5 * 3_600_000 * 24) ? undefined : pc('power', { change: what, amount: Math.round(time / 1000), ...(supply && { text: supply }) });
  }
  for (const pattern of CHOOSE) {
    const name = pattern.exec(text)?.[1];
    if (name && !/\b(?:in|when|if|after|until|and|then|for|game|app)\b|\d/.test(name)) return pc('power', { change: 'plan', text: name.replace(/ (?:mode|plan|power)$/, (end) => /^(?:low|high|balanced)$/.test(name.slice(0, -end.length)) && end === ' power' ? end : '') });
  }
  return undefined;
}

function powerFact(raw) {
  const text = tidy(raw);
  if (!HINTS.test(text) || !/^(?:what|which|when|how|after|list|show|tell|is|am|are)\b/.test(text)) return undefined;
  return ASKS_AWAKE.test(text) ? pc('awake', { change: 'ask' }) : ASKS_TIMES.test(text) ? pc('power plan', { text: 'times' }) : ASKS_PLAN.some((pattern) => pattern.test(text)) ? pc('power plan') : undefined;
}

const MODES = { saver: 'best power efficiency', balanced: 'balanced', better: 'better performance', high: 'best performance' };

class Power {
  // pc: has native, now, and blocker, which keeps Windows awake: start(kind) => number, stop(number), isStarted(number)
  constructor(pc) { Object.assign(this, { pc, held: null }); }

  // An AI gives a sentence, the plain rules give what it means.
  async run(step) {
    const said = step.target === 'power' && step.change === undefined && step.text ? powerWords(step.text, this.pc.now()) ?? powerFact(step.text) : step;
    if (said?.target === 'awake') return this.awake(said);
    if (said?.target === 'power plan' || said === step && !step.change) return this.tell(said);
    if (!said || !['plan', 'screen', 'sleep'].includes(said.change)) throw new Error('Say it like one of these: switch to the balanced power plan, turn the screen off after 10 minutes, never let the PC sleep on battery, keep the PC awake for 2 hours, or let the PC sleep again.');
    return this.do(said);
  }

  read(change) { return this.pc.native.request('machine', { act: 'power', ...change }); }

  async tell({ text }) {
    const now = await this.read(), plan = now.plans.find(({ current }) => current), rest = now.plans.filter(({ current }) => !current);
    if (text === 'times') return this.times(now) + this.still();
    return 'The power plan is ' + (plan?.name || 'not known') + (now.mode && plan?.kind === 'balanced' ? ', set to ' + MODES[now.mode] : '') + '.' + (rest.length ? ' There ' + (rest.length > 1 ? 'are' : 'is') + ' also ' + rest.map(({ name }) => name).join(', ') + '.' : '') + ' ' + this.times(now) + this.still();
  }

  times(now) {
    const say = ({ screen, sleep }) => 'the screen ' + after(screen, 'goes off', 'stays on') + ', and the PC ' + after(sleep, 'goes to sleep', 'does not go to sleep by itself');
    return !now.hasBattery ? capital(say(now.plugged)) + '.' : 'Plugged in, ' + say(now.plugged) + '. On battery, ' + say(now.battery) + '.';
  }

  still() { return this.held ? ' ' + this.awake({ change: 'ask' }) : ''; }

  async do({ change, text = '', amount }) {
    const now = await this.read();
    if (change === 'plan') return this.choose(text, now);
    // What was not said is about the kind of power that is used now. Never going to sleep could else empty a battery without a word.
    const battery = now.hasBattery && (text === 'battery' || text !== 'plugged' && now.onBattery), kind = battery ? 'battery' : 'plugged', before = now[kind][change];
    if (text === 'battery' && !now.hasBattery) return 'This PC has no battery, so nothing was changed.';
    const then = (await this.read({ [change]: amount, battery }))[kind][change];
    if (then !== amount) throw new Error('Windows kept the old time.');
    return capital(change === 'screen' ? 'the screen ' + after(then, 'goes off', 'stays on') : 'the PC ' + after(then, 'goes to sleep', 'does not go to sleep by itself')) + (now.hasBattery ? battery ? ' on battery' : ' while it is plugged in' : '') +
      '. Before, it was ' + (before === null ? 'not set' : before ? lasting(before * 1000) : 'never') + '.';
  }

  async choose(text, now) {
    const kind = kindOf(text), plan = now.plans.find(({ current }) => current), named = rank(text, now.plans).filter(({ score }) => score >= 75);
    // A plan from the maker of the PC can be of the same kind as one of Windows, so the name comes first.
    const fits = named.length ? named.filter(({ score }) => score === named[0].score).map(({ item }) => item) : kind ? now.plans.filter((item) => item.kind === kind || kind === 'high' && item.kind === 'ultimate') : [];
    const best = fits.length === 1 ? fits[0] : fits.find((item) => item.kind === kind) ?? null;
    if (best && !(fits.length > 1 && fits.filter((item) => item.kind === kind).length > 1)) {
      // With one plan for everything, the slider can still stand somewhere else.
      if (best.current && !(best.kind === 'balanced' && now.mode && now.mode !== 'balanced')) return 'The power plan is ' + best.name + ' already.';
      const then = await this.read({ ...(!best.current && { plan: best.id }), ...(best.kind === 'balanced' && now.mode && now.mode !== 'balanced' && { mode: 'balanced' }) });
      if (!then.plans.some(({ id, current }) => current && id === best.id)) throw new Error('Windows kept the old power plan.');
      return 'The power plan is now ' + best.name + '. Before, it was ' + (best.current ? MODES[now.mode] : plan?.name ?? 'another one') + '.';
    }
    const mode = kind === 'ultimate' ? 'high' : kind;
    if (!fits.length && MODES[mode] && now.mode && plan?.kind === 'balanced') {
      if (now.mode === mode) return 'The power mode is ' + MODES[mode] + ' already.';
      if ((await this.read({ mode })).mode !== mode) throw new Error('Windows kept the old power mode.');
      return 'The power mode is now ' + MODES[mode] + '. Before, it was ' + MODES[now.mode] + '.';
    }
    throw new Error((fits.length ? 'More than one power plan fits.' : 'This PC has no such power plan.') + ' There ' + (now.plans.length > 1 ? 'are' : 'is') + ': ' + now.plans.map(({ name }) => name).join('; ') + '.');
  }

  // Lasts until the time is over, the user ends it, or WormDive closes. Nothing in the settings of Windows is changed.
  awake({ change, text, length, when }) {
    const { blocker } = this.pc, now = this.pc.now();
    if (change === 'ask') return !this.held ? 'The PC goes to sleep as usual.' : 'I’m keeping the ' + (this.held.screen ? 'screen on' : 'PC awake') + (this.held.until ? ' for another ' + lasting(Math.max(1000, this.held.until - now)) : ' until you say otherwise') + '.';
    const had = !!this.held;
    if (change === 'off') { this.release(); return had ? 'The PC can go to sleep again.' : 'I was not keeping the PC awake, so it goes to sleep as usual.'; }
    if (!blocker) throw new Error('This PC cannot be kept awake from here.');
    const until = when ?? (length ? now + length : 0);
    if (until && until <= now) throw new Error('That time has passed.');
    // The new one first, so that there is no moment without any.
    const id = blocker.start(text === 'screen' ? 'prevent-display-sleep' : 'prevent-app-suspension');
    this.release();
    this.held = { id, until, screen: text === 'screen' };
    this.wait();
    return (text === 'screen' ? 'The screen stays on' : 'The PC stays awake') + (until ? when ? ' until ' + new Date(until).toLocaleTimeString('en-US', { ...(until - now > 86_400_000 && { weekday: 'long' }), hour: 'numeric', minute: '2-digit' }) : ' for ' + lasting(length) : ' until you say otherwise or close WormDive') + '.' + (text === 'screen' ? '' : ' The screen can still go off.');
  }

  // A timer cannot be longer than 24 days, and it can be late after the lid was closed.
  wait() {
    const { held } = this;
    if (!held?.until) return;
    this.timer = setTimeout(() => { if (this.held !== held) return; if (this.pc.now() >= held.until) this.release(); else this.wait(); }, Math.min(60_000, Math.max(50, held.until - this.pc.now())));
    this.timer.unref?.();
  }

  release() {
    clearTimeout(this.timer);
    if (this.held) this.pc.blocker.stop(this.held.id);
    this.held = null;
  }
}

const after = (seconds, does, never) => seconds ? does + ' after ' + lasting(seconds * 1000) : never;
const capital = (text) => text[0].toUpperCase() + text.slice(1);

module.exports = { Power, powerWords, powerFact, awakeTime };
