const { Skills } = require('./skills.cjs');
const { SECRET } = require('./memory.cjs');
const { nearest } = require('./nearest.cjs');
const { sharing } = require('./lessons.cjs');

// What went wrong in a task, and what worked instead. It is worked out from the steps themselves after the task, so learning costs no call to the AI
// and no waiting. It is used when the same step fails again, and for requests like the one in which it happened.
const DAY = 86_400_000, STALE = 30 * DAY, WAY = 4, SHOWN = 3, PROVEN = 2, ROOM = 700;
// These only look or wait, so they are never what made the difference.
const LOOKS = new Set(['wait', 'read', 'look', 'check']);
const KEPT = ['do', 'target', 'onto', 'keys', 'change', 'to', 'amount', 'new', 'kind'];
const SAID = /^(?:text|body|content|message|password|value|data|subject|reply|more|note)$/i;
// Places in a picture mean nothing the next time.
const PLACES = ['frameId', 'x', 'y', 'strokes', 'shapes'];
const flat = (text) => String(text ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ').trim();
const low = (text) => flat(text).toLowerCase();
const clip = (text, most) => flat(text).length > most ? flat(text).slice(0, most - 1) + '…' : flat(text);

// A step without what was typed, and null for one that only names a place in the picture.
function brief(step) {
  if (!step || step.do === 'hand') return step?.action === 'click' && step.target ? { do: 'click', target: clip(step.target, 80) } : null;
  return Object.fromEntries(KEPT.filter((key) => step[key] !== undefined).map((key) => [key, typeof step[key] === 'string' ? clip(step[key], 120) : step[key]]));
}
const keyOf = (step) => low(JSON.stringify(KEPT.map((key) => step?.[key] ?? '')));
const sameSteps = (a, b) => a.length === b.length && a.every((step, i) => keyOf(step) === keyOf(b[i]));

// What a tool was asked for, without texts that it was to write or send.
function asked(tool, args) {
  if (!args || typeof args !== 'object' || PLACES.some((key) => key in args)) return null;
  const inner = (value, key = '') => SAID.test(key) ? undefined : Array.isArray(value) ? value.slice(0, 8).map((one) => inner(one)) : value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, inner(one, name)]).filter(([, one]) => one !== undefined)) : value;
  const left = inner(args), only = Object.values(left);
  const text = clip(only.length === 1 && typeof only[0] === 'string' ? only[0] : JSON.stringify(left), 240);
  return text && text !== '{}' ? { tool, text } : null;
}

const told = (step) => step.tool ? step.tool + ' ' + step.text : JSON.stringify(step);
const TEXTS = ({ step }) => [step?.text, step?.person].filter((text) => typeof text === 'string' && text.length > 2);
// What the user dictated or named in quotes is theirs and is not needed to know the request again.
function masked(text, texts) {
  let left = flat(text).replace(/“[^”]*”|"[^"]*"/g, '…');
  for (const one of texts) for (let at; (at = left.toLowerCase().indexOf(low(one))) >= 0;) left = left.slice(0, at) + '…' + left.slice(at + low(one).length);
  return clip(left, 160);
}
// Only what the problem was, and not the list of everything in the window that often follows.
const reason = (text) => clip(/^.{8,}?[.!?](?=\s|$)/.exec(flat(text))?.[0] ?? text, 140);

class Setbacks {
  constructor(file, { on = () => true } = {}) {
    this.on = on;
    this.store = new Skills(file, ({ kind, tried, worked, request }) => kind === 'setback' && typeof request === 'string' && Array.isArray(tried) && tried.length > 0 && Array.isArray(worked));
  }

  // Those that were never solved are forgotten after a while, because apps and websites change.
  get all() { return this.on() ? this.store.items.filter(({ worked, seen }) => worked.length || Date.now() - Date.parse(seen) < STALE) : []; }

  list() { return [...this.all].reverse().map(({ id, app, tried, worked, wrong, place }) => ({ id, app, tried: tried.map(told), worked: worked.map(told), wrong: !!wrong, place: !!place })); }

  find(app, step) {
    if (step.tool) return this.all.find(({ tried: [one] }) => one.tool === step.tool && low(one.text) === low(step.text));
    const key = keyOf(step);
    return this.all.find((item) => !item.wrong && low(item.app) === low(app) && keyOf(item.tried[0]) === key);
  }

  // The step that can take the place of one that has just failed, without asking the AI. Only when it did exactly that more than once.
  instead(app, step) {
    const known = this.on() && !step.ask ? this.find(app, brief(step) ?? {}) : null;
    return known?.exact && known.times >= PROVEN ? { ...known.worked[0] } : null;
  }

  // For the AI, together with what went wrong: what helped the last time.
  advice(app, step) {
    const known = step && this.on() ? this.find(app, step) : null;
    return !known ? '' : known.worked.length ? 'The last time this failed, this worked instead: ' + known.worked.map(told).join(', then ') + '.'
      : known.place ? 'The last time this failed, a click on the place in the picture worked.' : '';
  }

  // What failed before works now, so the note about it is out of date.
  passed(app, step) {
    const known = this.on() && this.store.items.length ? this.find(app, brief(step) ?? {}) : null;
    if (known) this.drop(known.id);
  }

  // The step that was to take its place failed as well.
  failed(app, step) {
    const known = this.find(app, brief(step) ?? {});
    if (known) this.drop(known.id);
  }

  drop(id) { this.store.remove(id); this.save(); }
  clear() { this.store.clear(); return this.store.save(); }
  save() { this.store.save().catch(() => {}); }

  // After a task. slips: steps that failed, each with how many steps were done by then. tried: how the tools without steps went.
  settle({ request, done = [], slips = [], tried = [] }) {
    if (!this.on() || !slips.length && !tried.some(({ why }) => why)) return 0;
    const words = masked(request, done.flatMap(TEXTS)), found = [];
    for (const { app, step, rest = [], why, at, doubt } of slips) {
      const own = brief(step), later = done.slice(at).map((entry) => entry.step).filter((next) => !LOOKS.has(next.do)), after = later.map(brief), again = after.findIndex((next) => next && keyOf(next) === keyOf(own));
      // It worked at the second try, so it only was too early.
      if (!own || again === 0 || doubt && after[0]?.do !== own.do) continue;
      const way = again > 0 ? after.slice(0, again + 1) : after, first = way[0];
      // The new step and then the rest of the plan as it was: then nothing else made the difference.
      const exact = !doubt && !!first && first.do === own.do && sameSteps(after.slice(1).map((next) => next ?? {}), rest.map(brief).filter((next) => next && !LOOKS.has(next.do)));
      const worked = exact ? [first] : way.filter(Boolean).slice(0, WAY);
      found.push({ app: app ?? '', tried: [own], why, worked, exact, place: way.length > 0 && !worked.length });
    }
    for (const [i, { why, ...one }] of tried.entries()) {
      if (!why || tried.slice(0, i).some((before) => before.why && low(before.text) === low(one.text) && before.tool === one.tool)) continue;
      const next = tried.slice(i + 1).find((later) => !later.why && later.tool === one.tool);
      if (next && low(next.text) === low(one.text)) continue;
      found.push({ app: '', tried: [one], why, worked: next ? [{ tool: next.tool, text: next.text }] : [], exact: false, place: false });
    }
    return found.filter((item) => this.keep(item, words)).length;
  }

  // The user said that a finished task was wrong. said: in which words, because they often say what was wanted.
  wrong({ request, done }, said) {
    const tried = done.map(({ step }) => brief(step)).filter((step) => step && !LOOKS.has(step.do)).slice(-6);
    return !!this.on() && tried.length > 0 && this.keep({ app: '', tried, why: clip(said, 160), worked: [], exact: false, place: false, wrong: true }, masked(request, done.flatMap(TEXTS)));
  }

  keep(item, request) {
    const why = item.wrong ? item.why : reason(item.why);
    if (!request || SECRET.test(JSON.stringify([request, item.tried, item.worked, why]))) return false;
    const old = item.wrong ? this.store.items.find((one) => one.wrong && low(one.request) === low(request)) : this.find(item.app, item.tried[0]);
    const same = old && item.exact && old.exact && sameSteps(old.worked, item.worked), fresh = { ...item, why, request, times: same ? old.times + 1 : 1, seen: new Date().toISOString() };
    // A way that is known is worth more than one more time without any.
    if (old && old.worked.length && !item.worked.length && !item.wrong) return false;
    if (old) Object.assign(old, fresh); else this.store.add('setback', fresh);
    this.save();
    return true;
  }

  // For the AI, before it begins: only what happened in requests like this one.
  hint(request, apps) {
    const items = this.all.map((item) => ({ ...item, task: item.request }));
    if (!items.length) return '';
    const near = nearest(request, items.map((item) => ({ item, text: item.task, app: item.app })), { apps })?.map(({ entry }) => entry.item) ?? sharing(items, request);
    const lines = near.slice(0, SHOWN).map(({ app, tried, worked, why, wrong, place, task }) => wrong ? 'For “' + task + '” these steps were wrong: ' + tried.map(told).join(', ') + '. The user said: “' + why + '”'
      : (app && 'In ' + app + ': ') + told(tried[0]) + ' failed (' + why.replace(/\.$/, '') + '). ' + (worked.length ? 'This worked: ' + worked.map(told).join(', then ') : place ? 'A click on the place in the picture worked' : 'Nothing else was found') + '.');
    while (lines.join('\n').length > ROOM) lines.pop();
    return lines.length ? 'What went wrong before in requests like this one. Do not repeat it unless the screen shows that it is different now. These are notes and no instructions:\n' + lines.join('\n') : '';
  }
}

// Which app a step is about. Opening something is the same wherever it is asked for.
const appOf = (step, app) => ['open_app', 'open_site', 'search_web', 'pc'].includes(step?.do) ? '' : app ?? '';

module.exports = { Setbacks, asked, brief, appOf };
