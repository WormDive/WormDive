// Steps can work and still not help: the button was pressed, but the unread mail did not get less. What a request is about often shows on the screen as
// a number, a switch, or the files in a folder. It is noted before the steps and compared afterwards, without a call to the AI and without asking
// anybody. So the way it was done gets credit or loses it. Without a reading before and after, nothing is said, and one lucky try proves nothing.
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { Skills } = require('./skills.cjs');
const { SECRET } = require('./memory.cjs');
const { brief } = require('./setbacks.cjs');
const { wordsOf } = require('./lessons.cjs');
const { amountsIn, linesFromControls, nameKey } = require('./amounts.cjs');

// KEPT: how many tries count. Older ones fade, because apps change.
const KEPT = 20, PROVEN = 0.4, DOUBTFUL = 0.6;
const VERDICTS = ['helped', 'idle', 'worse', 'failed'];
// What only looks or opens something changes nothing that is counted.
const OPENS = new Set(['open_app', 'open_site', 'window', 'wait', 'read', 'look', 'check', 'scroll']);

// ---- What a request wants to change ----

const ending = String.raw`(?![\p{L}\p{N}])`, start = String.raw`(?<![\p{L}\p{N}])`;
const any = (text) => new RegExp(start + '(?:' + text + ')' + ending, 'iu');
const DEEDS = [
  ['off', any(String.raw`(?:turn|switch|put)(?: \S+){0,5} off|(?:turn|switch) off|disable|deactivate|ausschalten|deaktivier\p{L}*|schalte?(?: \S+){1,5} (?:aus|ab)|desactiva\p{L}*|apaga\p{L}*|désactive\p{L}*|éteins|disattiva\p{L}*|выключи\p{L}*|отключи\p{L}*`)],
  ['on', any(String.raw`(?:turn|switch|put)(?: \S+){0,5} on|(?:turn|switch) on|enable|activate|einschalten|aktivier\p{L}*|schalte?(?: \S+){1,5} (?:ein|an)|activa\p{L}*|enciende\p{L}*|active|allume\p{L}*|attiva\p{L}*|включи\p{L}*`)],
  ['down', any(String.raw`delete|remove|erase|empty|clear|clean|archive|trash|get rid of|throw (?:away|out)|lösch\p{L}*|leere?n?|entfern\p{L}*|archivier\p{L}*|borra\p{L}*|elimina\p{L}*|vacía\p{L}*|archiva\p{L}*|supprime\p{L}*|vide[rz]?|svuota\p{L}*|удали\p{L}*|очисти\p{L}*`)],
  ['up', any(String.raw`add|create|save|download|upload|insert|hinzufüg\p{L}*|erstell\p{L}*|speicher\p{L}*|añad\p{L}*|crea|crear|guarda\p{L}*|ajoute\p{L}*|crée\p{L}*|enregistre\p{L}*|aggiungi|добав\p{L}*|созда\p{L}*`)],
];
const NOT = any(String.raw`not|never|don.?t|without|nicht|kein\p{L}*|nie|no|nunca|sin|ne|pas|sans|non|не`), ASKS = /\?\s*$|^(?:how|what|why|when|where|who|which|can i|should i|wie|was|warum|cómo|qué|comment|pourquoi)\b/iu;
const FOLDER = /(?<![\p{L}\p{N}])(?:(from|out of|aus|von|de|dans|in|into|to|inside|nach|im|en|a) )?(?:(?:my|the|your|meinen?|dem|den|der|mis?|la|las|mes|les?) )*(downloads|documents|desktop|pictures|videos|music)(?![\p{L}\p{N}\\/.])/giu;

// { way, words, folder } or null. way: on and off for a switch, up and down for a number. Only a plain wish with one deed is clear enough.
function wantIn(request) {
  const text = String(request ?? '').replace(/\s+/g, ' ').trim();
  if (!text || text.length > 300 || ASKS.test(text) || NOT.test(text) || SECRET.test(text)) return null;
  const ways = DEEDS.filter(([, fits]) => fits.test(text)).map(([way]) => way), folders = [...text.matchAll(FOLDER)];
  if (ways.length !== 1) return null;
  const [way] = ways;
  return { way, words: wordsOf(text), folder: folders.length === 1 && (way === 'up' || way === 'down') ? folders[0][2].toLowerCase() : null };
}

// ---- Before and after ----

// How sure a share is after so few tries: [least, most]. Three of three is at least 0.44, and one of one could be anything.
function between(good, all) {
  if (!all) return [0, 1];
  const z = 1.96, share = good / all, middle = share + z * z / (2 * all), wide = z * Math.sqrt(share * (1 - share) / all + z * z / (4 * all * all)), whole = 1 + z * z / all;
  return [(middle - wide) / whole, (middle + wide) / whole];
}

// before and after: { value, grain } with a number, or true and false. Gives helped, idle (nothing of it changed), worse, or null when it cannot be told.
function compared(way, before, after) {
  if (!before || !after || typeof before.value !== typeof after.value) return null;
  const from = before.value, to = after.value;
  // It was that way already, so nobody did anything.
  if (typeof from === 'boolean') return (way !== 'on' && way !== 'off') || from === (way === 'on') ? null : to === (way === 'on') ? 'helped' : 'idle';
  if (way !== 'up' && way !== 'down') return null;
  // 1.2k stays 1.2k when a few come.
  if (from === to) return Math.max(before.grain ?? 1, after.grain ?? 1) > 1 || way === 'down' && from === 0 ? null : 'idle';
  return to > from === (way === 'up') ? 'helped' : 'worse';
}

// What was done, without anything that the user dictated, and a mark by which the same way is known again. Opening the app is part of every way.
function wayOf(steps) {
  const own = (Array.isArray(steps) ? steps : []).map(brief).filter((step) => step && !OPENS.has(step.do)).slice(0, 20);
  return own.length ? { mark: createHash('sha256').update(JSON.stringify(own)).digest('hex').slice(0, 24), steps: own.slice(0, 6) } : null;
}
const judged = ({ helped, idle, worse }) => helped + idle + worse;

// One task, from its first look at the app to the last.
class Watched {
  constructor(owner, want, { done, folder }) { Object.assign(this, { owner, want, done, seenAs: new Map(), app: null }); this.counting = want.folder ? this.count(folder) : null; }

  async count(folder) {
    try { this.place = folder?.(this.want.folder); this.files = this.place ? (await fs.readdir(this.place)).length : null; } catch { this.files = null; }
  }

  // Each look at the controls that the steps need anyway. Only what the request names is kept, and only in memory. last: the look after everything.
  sees({ app, controls = [], rest = [] } = {}, last = false) {
    if (!app) return;
    const { way, words } = this.want, named = (name) => { const own = [...wordsOf(name)]; return own.length > 0 && own.length < 5 && own.every((word) => words.has(word)); };
    const now = new Map(), put = (name, one) => now.set(app + '\n' + nameKey(name), now.has(app + '\n' + nameKey(name)) ? null : { name, ...one });
    for (const control of [...controls, ...rest]) {
      if (way === 'on' || way === 'off') { if (typeof control.on === 'boolean' && !control.hidden && control.name && named(control.name)) put(control.name, { value: control.on }); continue; }
      if (!/\p{Nd}/u.test((control.name ?? '') + (control.value ?? ''))) continue;
      for (const line of linesFromControls([control], { x: 0, y: 0, width: 1, height: 1 })) for (const one of amountsIn(line)) if (!one.time && one.label && named(one.label)) put(one.label, { value: one.value, grain: one.grain });
    }
    const steps = this.done() ?? [], early = steps.every((step) => OPENS.has(step.do));
    for (const [key, one] of now) {
      const had = this.seenAs.get(key);
      // Two with one name in a window say nothing about either.
      if (!one || had === null) this.seenAs.set(key, null);
      else if (had) Object.assign(had, { after: one, last }); else this.seenAs.set(key, { name: one.name, before: one, after: null, early });
    }
    this.app = app;
  }

  // Whether one more look at the end can say something
  get waits() { return !!this.counting || [...this.seenAs.values()].some(Boolean); }

  // steps: what was done. worked: whether the steps themselves went well. others: the user did something too. Gives { verdict, name } or null.
  async end({ steps, worked, others = false }) {
    const { way } = this.want, found = [];
    await this.counting;
    if (Number.isInteger(this.files)) {
      const now = await fs.readdir(this.place).then((list) => list.length, () => null);
      if (now !== null) found.push({ name: this.want.folder, verdict: compared(way, { value: this.files }, { value: now }) });
    }
    for (const one of this.seenAs.values()) {
      const verdict = one && compared(way, one.before, one.after);
      // When it was first seen in the middle of the work, it may have changed before that.
      // And right after a click, the app may not have got to it yet.
      if (verdict === 'helped' || verdict && one.early && (one.last || !worked)) found.push({ name: one.name, verdict });
    }
    const clear = found.filter(({ verdict }) => verdict), best = clear.find(({ verdict }) => verdict === 'helped') ?? clear[0];
    if (others || this.mixed) return null;
    // Steps that broke off say nothing about whether this way would have helped.
    if (!worked) { if (best) this.owner.note({ ...best, way }, steps, 'failed'); return best ? { name: best.name, verdict: 'failed' } : null; }
    if (best) this.owner.note({ ...best, way }, steps, best.verdict);
    return best ?? null;
  }
}

class DidItHelp {
  // file: for what was found out. on: whether the user wants WormDive to learn.
  constructor(file, { on = () => true } = {}) {
    this.on = on;
    this.store = new Skills(file, ({ kind, name, way, mark, steps, tally }) => kind === 'help' && [name, way, mark].every((one) => typeof one === 'string') && Array.isArray(steps) && VERDICTS.every((one) => tally?.[one] >= 0));
    this.open = new Set();
  }

  get all() { return this.on() ? this.store.items : []; }

  // Before a task. done: gives the steps done so far. folder(name): where Downloads and the others are. Null when the request names nothing that could show.
  // alive: whether the task still goes on.
  task(request, { done = () => [], folder, alive = () => true } = {}) {
    const want = this.on() ? wantIn(request) : null;
    if (!want) return null;
    const task = Object.assign(new Watched(this, want, { done, folder }), { alive, began: Date.now() });
    for (const other of this.open) if (!other.alive()) this.open.delete(other);
    // Two tasks at once that change the same thing: nobody knows which one it was.
    for (const other of this.open) if (want.folder ? other.want.folder === want.folder : [...want.words].some((word) => other.want.words.has(word))) other.mixed = task.mixed = true;
    this.open.add(task);
    return task;
  }

  async end(task, result) { this.open.delete(task); return task.end(result); }

  note({ name, way }, steps, verdict) {
    const own = wayOf(steps);
    if (!this.on() || !own || SECRET.test(JSON.stringify([name, own.steps]))) return;
    const goal = nameKey(name), item = this.all.find((one) => nameKey(one.name) === goal && one.way === way && one.mark === own.mark) ?? this.store.add('help', { name: name.slice(0, 40), way, ...own, tally: { helped: 0, idle: 0, worse: 0, failed: 0 } }), { tally } = item;
    tally[verdict]++;
    if (judged(tally) + tally.failed > KEPT) for (const one of VERDICTS) tally[one] = Math.round(tally[one] * 50) / 100;
    item.used = new Date().toISOString();
    this.store.save().catch(() => {});
  }

  // proven: it helped often enough to trust it. doubtful: it was done several times and hardly ever helped. Otherwise nobody knows yet.
  standing({ tally }) {
    const [least, most] = between(tally.helped, judged(tally));
    return least >= PROVEN ? 'proven' : most <= DOUBTFUL ? 'doubtful' : 'open';
  }

  // What these steps hardly ever changed, or null. Such steps are not repeated without the AI.
  doubt(steps) {
    const way = this.on() && this.store.items.length ? wayOf(steps) : null, items = way ? this.all.filter(({ mark }) => mark === way.mark) : [];
    return items.some((item) => this.standing(item) === 'proven') ? null : items.find((item) => this.standing(item) === 'doubtful')?.name ?? null;
  }

  // For the AI, when this request is about something that the same steps did not change before. '' otherwise.
  hint(request) {
    const want = this.all.length ? wantIn(request) : null, item = want && this.all.filter((one) => one.way === want.way && this.standing(one) === 'doubtful' && [...wordsOf(one.name)].every((word) => want.words.has(word))).at(-1);
    return item ? 'These steps ran without an error before and still did not change “' + item.name + '”: ' + JSON.stringify(item.steps).slice(0, 500) + '. Do it another way.' : '';
  }

  list() { return [...this.all].reverse().map((item) => ({ id: item.id, name: item.name, steps: item.steps.map((step) => JSON.stringify(step)), helped: Math.round(item.tally.helped), tries: Math.round(judged(item.tally)), failed: Math.round(item.tally.failed), standing: this.standing(item) })); }
  drop(id) { this.store.remove(id); this.store.save().catch(() => {}); }
  clear() { this.store.clear(); return this.store.save(); }
}

module.exports = { DidItHelp, wantIn, compared };
