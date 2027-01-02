const { createHash } = require('node:crypto');
const { SECRET } = require('./memory.cjs');
const { wordsOf } = require('./lessons.cjs');
const { desktopTools } = require('./protocol.cjs');
const { ByHand } = require('./by-hand.cjs');
const { distance } = require('./match.cjs');
const { nearest } = require('./nearest.cjs');
const watchMe = require('./watch-me.cjs');

const STEP = desktopTools.run_plan.schema.shape.steps.element;
const FIELDS = Object.keys(STEP.shape);
// Politeness and starting words change nothing about what is asked.
const LEAD = new Set('ok okay hey hi please now so just and then also well alright'.split(' '));
const ASKING = [['can', 'you'], ['could', 'you'], ['would', 'you'], ['will', 'you'], ['i', 'want', 'you', 'to'], ['i', 'need', 'you', 'to'], ['id', 'like', 'you', 'to'], ['go', 'ahead', 'and']];
const TAIL = new Set(['please', 'thanks', 'thank', 'you', 'now']);
// The answer to these is on the screen and differs each time, so somebody has to read it.
const READS = /^(?:what|who|whose|when|where|why|how|which|is|are|am|was|were|do|does|did|has|have|should|check|read|list|summari[sz]e|compare|count|tell me|show me|find out|look up|explain|describe|translate|help|write|make up|think|suggest|recommend)\b/;
// Words whose meaning depends on the moment. The same steps would do something else the next time.
const MOMENT = new Set('this these those it them him her his their here there again same another other others newest latest last next previous first second third recent unread today tomorrow tonight yesterday current currently everything all every each some any random'.split(' '));
const NAMES = new Set(['item', 'link', 'option', 'checkbox', 'document', 'image', 'text']);
const MIXED = /\b(?:and|then|or|but|with|at|in|on|to|saying|that|about|via|using|from|for|also|after|before)\b/;
const MORE = /\b(?:then|also|after that|afterwards|and (?:open|close|send|tell|save|delete|play|write|make|go|turn|copy|show))\b|\b(?:on|via|using|through) \S+(?: \S+)?$/;
const SLIPS = /\b(?:um+|uh+|erm|no wait|wait no|i mean|scratch that|actually)\b/;
// "Tell Dan he should call me" becomes "you should call me", and "tell Dan that I am late" loses a word. That needs a mind.
const REWORDS = /^(?:that|to|if|whether|about|saying)\b|\b(?:he|she|him|her|his|hers|they|them|their)\b/;

function tokens(text) {
  return [...text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)].map((match) => ({
    word: match[0].normalize('NFKC').toLowerCase().replace(/['’]/g, ''), from: match.index, to: match.index + match[0].length,
  }));
}

function ask(text, name = '') {
  let list = tokens(text);
  const own = tokens(name).map(({ word }) => word).join('');
  for (let before = -1; before !== list.length;) {
    before = list.length;
    if (list.length > 1 && (LEAD.has(list[0].word) || list[0].word === own)) list = list.slice(1);
    const phrase = ASKING.find((words) => list.length > words.length && words.every((word, i) => list[i].word === word));
    if (phrase) list = list.slice(phrase.length);
  }
  while (list.length > 1 && TAIL.has(list.at(-1).word)) list = list.slice(0, -1);
  // “Pull up Spotify” is “open Spotify”.
  if (list.length > 2 && list[1].word === 'up' && UPS.has(list[0].word)) list = [{ ...list[0], word: 'open' }, ...list.slice(2)];
  if (list.length > 1 && Object.hasOwn(VERBS, list[0].word)) list = [{ ...list[0], word: VERBS[list[0].word] }, ...list.slice(1)];
  return list;
}

const places = (list, value) => {
  const wanted = tokens(value).map(({ word }) => word);
  return !wanted.length ? [] : list.flatMap((_, i) => wanted.every((word, j) => list[i + j]?.word === word) ? [{ from: i, to: i + wanted.length }] : []);
};
const quoteWords = (text) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// These change nothing about what is asked, as long as they stand between words of the request itself.
const LOOSE = new Set('a an the my me please just up quickly'.split(' '));
const VERBS = { launch: 'open', start: 'open', run: 'open', quit: 'close', exit: 'close', shut: 'close', text: 'tell', message: 'tell', dm: 'tell', ping: 'tell' };
const UPS = new Set('open pull bring fire boot start'.split(' '));
// “On Spotify, play my mix” and “play my mix on Spotify” ask for the same. Only a part with its own small word may move, because it keeps what it belongs to.
const WHERE = new Set('on in with using via through'.split(' '));
function turned(list) {
  const ways = [], last = list.findLastIndex(({ word }) => WHERE.has(word));
  if (WHERE.has(list[0]?.word)) for (let size = 2; size <= 5 && size < list.length - 1; size++) ways.push([...list.slice(size), ...list.slice(0, size)]);
  if (last > 1 && last < list.length - 1) ways.push([...list.slice(last), ...list.slice(0, last)]);
  return ways.map((way) => { const next = LEAD.has(way[0].word) ? way.slice(1) : way; return Object.hasOwn(VERBS, next[0].word) ? [{ ...next[0], word: VERBS[next[0].word] }, ...next.slice(1)] : next; });
}
// A mark of the steps, by which those that the user called wrong are known again
const markOf = ({ steps, fills }) => createHash('sha256').update(JSON.stringify([steps, fills])).digest('hex').slice(0, 24);
const isWrong = (recipe, made = recipe) => Array.isArray(recipe.wrong) && recipe.wrong.includes(markOf(made));
const check = (step) => step.do === 'hand' ? ByHand.check(step) : STEP.parse(step);
const tidy = (step) => step.do === 'hand' ? ByHand.check(step) : STEP.parse(Object.fromEntries(FIELDS.filter((field) => step[field] !== undefined).map((field) => [field, step[field]])));

// Turns a task that worked into steps with blanks. Null when the same steps could do something else the next time.
// done: [{ step, kind }], where kind is the sort of control that the target turned out to be. front: the app that was in front, if no step opened one.
// detourAt: how many steps were done when one failed last. With none after it, the task was not done, and with some, one of them can be a wrong turn.
function recipeFrom({ request, name, done, front, detourAt }) {
  const list = ask(request ?? '', name);
  if (!done?.length || detourAt >= done.length || done.length > 20 || !list.length || list.length > 80 || /\n/.test(request.trim()) || SECRET.test(request)) return null;
  if (READS.test(list.map(({ word }) => word).join(' '))) return null;
  const slots = [], fills = [], taken = new Array(list.length).fill(null);
  let steps;
  try { steps = done.map(({ step }) => tidy(step)); } catch { return null; }
  // Which words of the request a step used.
  const wanted = steps.flatMap((step, index) => {
    const { kind } = done[index];
    const free = ['type', 'send', 'search_web', 'pc'].includes(step.do) && step.text ? ['text'] : [];
    return [...free.map((field) => ({ index, field, free: true })), ...(step.person ? [{ index, field: 'person', must: true }] : []),
      ...['target', 'onto'].filter((field) => step[field] && !['open_app', 'open_site', 'window', 'pc', 'search_web'].includes(step.do) && (NAMES.has(kind) || step.do === 'drag' || step.action === 'open')).map((field) => ({ index, field }))];
  }).sort((a, b) => steps[b.index][b.field].length - steps[a.index][a.field].length);
  let twice = false;
  for (const { index, field, free, must } of wanted) {
    const value = steps[index][field], found = places(list, value);
    const known = slots.findIndex(({ at }) => found.some(({ from, to }) => at.from === from && at.to === to));
    let slot = known;
    if (known < 0) {
      const open = found.filter(({ from, to }) => taken.slice(from, to).every((entry) => entry === null));
      // Words that the AI made up itself would be repeated word for word.
      if (!open.length) { if (free || must || found.length) return null; twice = true; continue; }
      if (open.length > 1) return null;
      slot = slots.push({ at: open[0] }) - 1;
      taken.fill(slot, open[0].from, open[0].to);
    }
    const raw = request.slice(list[slots[slot].at.from].from, list[slots[slot].at.to - 1].to);
    const [, before, after] = /^([^\p{L}\p{N}]*)[\s\S]*?([^\p{L}\p{N}]*)$/u.exec(value);
    fills.push({ step: index, field, slot, ...(before && { before }), ...(after && { after }), ...((steps[index].do === 'send' && field === 'text' || /^\p{Ll}/u.test(raw)) && /^[^\p{L}\p{N}]*\p{Lu}/u.test(value) && { capital: true }) });
    delete steps[index][field];
  }
  // What is written is free in length. Words that also name a person or a thing on the screen are a name.
  for (const [i, slot] of slots.entries()) slot.text = fills.filter((fill) => fill.slot === i).every(({ field }) => field === 'text');
  const say = [];
  for (const [i, { word }] of list.entries()) {
    if (taken[i] === null) { if (!LOOSE.has(word) || typeof taken[i - 1] === 'number' || typeof taken[i + 1] === 'number') say.push(word); }
    else if (say.at(-1) !== taken[i]) say.push(taken[i]);
  }
  const fixed = say.filter((part) => typeof part === 'string');
  if (!fixed.length || say.some((part, i) => MOMENT.has(part) || part === 'that' && typeof say[i + 1] !== 'number')) return null;
  // Steps with a time or a number that the request gave in words belong to that one request.
  if (steps.some(({ when }) => when)) return null;
  if (!['open_app', 'open_site', 'search_web', 'pc'].includes(steps[0].do) && !(steps[0].do === 'window' && steps[0].target)) {
    if (!front) return null;
    steps.unshift({ do: 'open_app', target: front, new: false });
    for (const fill of fills) fill.step++;
  }
  if (steps.length > 20) return null;
  return {
    say, steps, fills, ready: !twice && detourAt === undefined,
    slots: slots.map(({ at, text }) => text ? { text: true } : { seen: [list.slice(at.from, at.to).map(({ word }) => word).join(' ')] }),
  };
}

// "send {name} a message saying {text}"
const wording = ({ say, slots }) => say.map((part) => typeof part === 'string' ? part : slots[part].text ? '{text}' : '{name}').join(' ');

const MAYBE = '(?:(?:' + [...LOOSE].join('|') + ') )*';

function valid(item) {
  if (item.kind !== 'recipe') return true;
  // What the user showed has blanks of its own.
  if (item.watched) return watchMe.checkWatched(item);
  try {
    const { say, steps, fills, slots } = item;
    if (![say, steps, fills, slots].every(Array.isArray) || !steps.length || steps.length > 20 || !say.every((part) => typeof part === 'string' || slots[part])) return false;
    if (!slots.every((slot) => slot.text === true || Array.isArray(slot.seen) && slot.seen.every((text) => typeof text === 'string'))) return false;
    const whole = steps.map((step) => ({ ...step }));
    for (const { step, field, slot } of fills) { if (!slots[slot] || !['text', 'person', 'target', 'onto'].includes(field)) return false; whole[step][field] = 'x'; }
    whole.forEach(check);
    return true;
  } catch { return false; }
}

// The steps for a request, or null when it is not certain that this recipe is meant.
function fit(recipe, request, list) {
  const { say, slots, steps, fills } = recipe, own = say.filter((part) => typeof part === 'string' && part.length > 5);
  // Speech recognition and fingers miss a letter now and then.
  const heard = list.map(({ word }) => word.length > 4 && !own.includes(word) && own.find((part) => part[0] === word[0] && Math.abs(part.length - word.length) < 2 && distance(part, word) === 1) || word);
  const line = heard.join(' '), starts = [];
  for (const i of heard.keys()) starts.push(i ? starts[i - 1] + heard[i - 1].length + 1 : 0);
  const touching = (i) => typeof say[i - 1] === 'number' || typeof say[i + 1] === 'number';
  const pattern = (more) => '^' + say.map((part, i) => {
    if (typeof part === 'string') return LOOSE.has(part) ? '(?:a|an|the|my)' : (i && typeof say[i - 1] === 'string' ? MAYBE : '') + quoteWords(part);
    const slot = slots[part];
    // Without a word in between, only a name that worked before shows where it ends.
    if (!slot.text && touching(i)) return '(' + slot.seen.map(quoteWords).join('|') + ')';
    return '(\\S+(?: \\S+){0,' + (slot.text ? 150 : 4) + '}' + more + ')';
  }).join(' ') + (typeof say.at(-1) === 'string' ? '(?: (?:up|quickly))*' : '') + '$';
  if (say.some((part, i) => typeof part === 'number' && typeof say[i + 1] === 'number' && slots[part].text === slots[say[i + 1]].text)) return null;
  const spans = ['', '?'].map((more) => new RegExp(pattern(more), 'du').exec(line));
  // Two ways to read it means that it is not clear.
  if (!spans[0] || !same([...spans[0]], [...spans[1]])) return null;
  const words = spans[0].slice(1), where = spans[0].indices.slice(1), order = say.filter((part) => typeof part === 'number'), values = [];
  let next = 0;
  for (const [i, part] of say.entries()) {
    if (typeof part === 'string') continue;
    // “Send Dan a message saying hi” is not the message “a message saying hi”.
    const before = say[i - 1];
    const at = starts.indexOf(where[next][0]), text = words[next++], size = text.split(' ').length, slot = slots[part];
    if (values[part] && values[part].text !== text) return null;
    if (slot.text ? MORE.test(text) || SLIPS.test(text) || REWORDS.test(text) || typeof before === 'number' && /^(?:a|an|the|some|my|your)\b/.test(text) : !slot.seen.includes(text) && (MIXED.test(text) || text.split(' ').some((word) => MOMENT.has(word)))) return null;
    values[part] = { text, raw: request.slice(list[at].from, list[at + size - 1].to), end: /^[^\p{L}\p{N}\s]*/u.exec(request.slice(list[at + size - 1].to))[0] };
  }
  if (order.some((slot) => !values[slot])) return null;
  const whole = steps.map((step) => ({ ...step }));
  for (const { step, field, slot, before = '', after = '', capital } of fills) {
    const { raw, end } = values[slot], first = [...raw][0];
    // A question mark or a smiley of the new text stays. A full stop is as it was the first time.
    whole[step][field] = before + (capital ? first.toUpperCase() + raw.slice(first.length) : raw) + (slots[slot].text && end && !/^[.,;]+$/.test(end) ? end : after);
  }
  try { whole.forEach(check); } catch { return null; }
  return { steps: whole, names: slots.map((slot, i) => slot.text ? null : values[i].text) };
}

// Free text could swallow the part that moved, so this is only for requests without any.
function fitTurned(recipe, request, list) {
  if (recipe.slots.some(({ text }) => text)) return null;
  const found = turned(list).map((way) => fit(recipe, request, way)).filter(Boolean);
  // A name that was torn apart has never been seen.
  return found.length && found.every(({ steps }) => same(steps, found[0].steps)) && found[0].names.every((name, i) => name === null || recipe.slots[i].seen.includes(name)) ? found[0] : null;
}

// Steps that worked, for the next time somebody asks for the same thing. The AI is only needed when nothing fits or a step fails.
class Recipes {
  // doubt: tells what steps that were done several times did not change, or null. See did-it-help.cjs.
  constructor(skills, { doubt = () => null } = {}) { this.skills = skills; this.doubt = doubt; }

  list() {
    return this.skills.list('recipe').map((item) => ({ id: item.id, name: item.watched?.name ?? wording(item), steps: item.steps.length, ...(item.shown && { shown: true }), ready: item.ready && item.score.fails < 2, ...item.score, earlier: item.versions?.length ?? 0 }));
  }

  match(request, name) {
    if (request.length > 1500 || /\n/.test(request.trim())) return null;
    const list = ask(request, name);
    if (!list.length) return null;
    const shown = watchMe.match(this.skills.list('recipe'), request.slice(list[0].from));
    if (shown) return shown;
    const found = this.skills.list('recipe').filter(({ ready, score, watched }) => ready && score.fails < 2 && !watched)
      .map((recipe) => ({ recipe, ...(fit(recipe, request, list) ?? fitTurned(recipe, request, list)) })).filter(({ steps }) => steps)
      .map((entry) => ({ ...entry, fixed: entry.recipe.say.filter((part) => typeof part === 'string').length })).sort((a, b) => b.fixed - a.fixed || b.recipe.score.wins - a.recipe.score.wins);
    if (!found.length || found[1]?.fixed === found[0].fixed && !same(found[0].steps, found[1].steps)) return null;
    const [{ recipe, steps, names }] = found;
    // They ran to the end each time and changed nothing. So the AI does it, and DidItHelp tells it about that.
    return this.doubt(steps) ? null : { id: recipe.id, steps, names };
  }

  async learn(task) {
    const made = recipeFrom(task);
    if (!made) return null;
    const { skills } = this, shape = (slots) => slots.map(({ text }) => !!text);
    const old = skills.list('recipe').find((item) => !item.watched && same(item.say, made.say) && same(shape(item.slots), shape(made.slots)));
    // What the user called wrong does not become right because the AI does it again.
    if (old && isWrong(old, made)) return null;
    if (!old) {
      const item = skills.add('recipe', made);
      await skills.save();
      return item;
    }
    for (const [i, slot] of old.slots.entries()) if (slot.seen) slot.seen = [...new Set([...made.slots[i].seen, ...slot.seen])].slice(0, 40);
    if (same(old.steps, made.steps) && same(old.fills, made.fills)) {
      // The AI came to the same steps twice, so they do not depend on what happened to be on the screen.
      if (task.detourAt === undefined) {
        old.ready = true;
        old.score.fails = 0;
      }
    } else skills.improve(old, { steps: made.steps, fills: made.fills, ready: made.ready });
    await skills.save();
    return old;
  }

  // The user said that a task was done wrong, right after its steps were noted or done again. They stay off until it is done in another way, or shown.
  async wrong(id) {
    const recipe = this.skills.items.find((item) => item.id === id);
    if (!recipe) return;
    recipe.ready = false;
    recipe.wrong = [...new Set([...Array.isArray(recipe.wrong) ? recipe.wrong : [], markOf(recipe)])].slice(-10);
    await this.skills.save();
  }

  async result(match, worked, ms) {
    this.skills.result(match.id, worked, ms);
    const recipe = this.skills.items.find(({ id }) => id === match.id);
    if (worked && recipe) for (const [i, slot] of recipe.slots.entries()) if (slot.seen && match.names[i]) slot.seen = [...new Set([match.names[i], ...slot.seen])].slice(0, 40);
    await this.skills.save();
  }

  sharing(request, all, textOf) {
    const wanted = wordsOf(request);
    return all.map((recipe) => {
      const own = wordsOf(textOf(recipe)), shared = [...own].filter((word) => wanted.has(word)).length;
      return { recipe, share: own.size ? shared / own.size : 0 };
    }).filter(({ share }) => share >= 0.6).sort((a, b) => b.share - a.share || b.recipe.score.wins - a.recipe.score.wins).slice(0, 2);
  }

  // For the AI, when a request is only similar: the steps that worked, so that it needs one call instead of many.
  // Meaning only offers steps here. What runs without the AI is decided by match alone.
  hint(request, apps) {
    const all = this.skills.list('recipe').filter((recipe) => recipe.score.fails < 2 && (recipe.ready || !isWrong(recipe)) && !this.doubt(recipe.steps));
    const fixed = ({ say }) => say.filter((part) => typeof part === 'string').join(' '), appsOf = ({ steps }) => steps.filter((step) => step.do === 'open_app').map(({ target }) => target).join(' ');
    const near = nearest(request, all.map((recipe) => ({ recipe, text: fixed(recipe), app: appsOf(recipe) })), { apps });
    const found = near ? near.slice(0, 2).map(({ entry }) => entry) : this.sharing(request, all, (recipe) => fixed(recipe) + ' ' + appsOf(recipe));
    if (!found.length) return '';
    return 'Steps for run_plan that worked before for similar requests on this PC. Use what fits, fill in the blanks, and trust what the app shows now:\n' + found.map(({ recipe }) => {
      if (recipe.watched) return watchMe.outline(recipe);
      const steps = recipe.steps.map((step) => ({ ...step }));
      for (const { step, field, slot } of recipe.fills) steps[step][field] = recipe.slots[slot].text ? '{text}' : '{name}';
      // What was done by position means nothing to the AI, apart from the names in it.
      steps.splice(0, steps.length, ...steps.flatMap((step) => step.do !== 'hand' ? [step] : step.action === 'click' && step.target ? [{ do: 'click', target: step.target }] : []));
      return '“' + wording(recipe) + '”: ' + JSON.stringify(steps);
    }).join('\n').slice(0, 2500);
  }
}

module.exports = { Recipes, fit, ask, valid, wording };
