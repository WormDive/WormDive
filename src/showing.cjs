const { during, again, fill } = require('./watch-words.cjs');
const { score } = require('./match.cjs');

// One task that the user shows, from "watch me" to its name. What was seen stays in memory. Its steps are shown, and only a yes to them, or a name for them, keeps it.
const IDLE = 3 * 60_000, LONGEST = 20 * 60_000, KEPT = 30 * 60_000, RECENT = 10 * 60_000;
const COUNTS = new Set(['click', 'drag', 'scroll', 'keys', 'type', 'secret']);
// What somebody asks or orders right after a lesson is no name for it.
const NO_NAME = /\?\s*$|^(?:what|who|when|where|why|how|which|is|are|do|does|did|can|could|would|will)\b/i;
const YES = /^(?:yes|yeah|yep|yup|sure|ok|okay|right|correct|perfect|looks? (?:good|right)|that(?:'s|’s| is) (?:right|correct|good)|do (?:it|that)|please do|go ahead)(?:[\s,.!]+(?:please|keep (?:it|them)|that(?:'s|’s) right))*\W*$/i, NO = /^(?:no|nope|nah|wrong|not (?:that|this|right|quite))(?:[\s,.!]+(?:thanks?|don(?:'|’)t(?: keep (?:it|them))?))*\W*$/i;
const MOST_LINES = 60;
const short = (text, most = 120) => { const said = String(text ?? '').replace(/\s+/g, ' ').trim(); return said.length > most ? said.slice(0, most - 1).trimEnd() + '…' : said; };
const count = (steps) => steps + (steps === 1 ? ' step' : ' steps');

class Showing {
  // record: (on, minutes) turns the reports of the helper on or off. watchMe: makes steps of them, see watch-me.cjs.
  // shown: what was learned this way. remove: forgets one. tell: says something by itself. quick: whether the PC answers these words at once.
  // hides: whether a window is left out, such as a private one of a browser.
  constructor(options) {
    Object.assign(this, { now: Date.now, changed() {}, tell() {}, quick: () => false, hides: async () => false, shown: () => [], ...options });
    Object.assign(this, { on: null, held: null, last: null, pauses: new Set() });
  }

  // For the bar
  get view() {
    const { on, held, pauses } = this;
    // Not watching any more, and nothing is kept yet.
    if (!on) return held && { ended: true, steps: held.found.steps, paused: '' };
    return { since: on.since, steps: on.steps, paused: pauses.has('shut') ? 'shut' : [...pauses][0] ?? (on.secret ? 'secret' : on.hidden ? 'private' : '') };
  }

  async start(name = '') {
    if (this.on) return 'I’m already watching. Say “done” when you’re finished.';
    const on = this.on = { since: this.now(), heard: this.now(), name, steps: 0, secret: false, events: [], windows: new Map() };
    this.held = null;
    this.pauses.clear();
    // The sign is there before the first click can be seen.
    this.changed();
    try { await this.record(true, LONGEST / 60_000); }
    catch (error) { if (this.on === on) this.on = null; this.changed(); throw error; }
    // Taken back before it began
    if (this.on !== on) { await this.record(false).catch(() => {}); return 'Okay, I’m not watching.'; }
    clearInterval(this.timer);
    this.timer = setInterval(() => this.check(), 5000);
    this.timer.unref?.();
    this.changed();
    return 'I’m watching. ' + (name ? 'Show me how to ' + name.replace(/\bmy\b/gi, 'your') + ', and say “done” at the end.' : 'Do it once, and say “done” at the end.') + ' I don’t read passwords.';
  }

  // From the helper
  event(event) {
    const { on } = this;
    if (!on) return;
    if (event.what === 'end') return event.why === 'limit' ? void this.late() : undefined;
    if (this.pauses.size) return;
    // Private browser windows are left out, as they are by everything else that watches. A look at each window tells.
    const place = event.window && this.placeOf(event.window), hidden = !!place?.hidden;
    if (place) on.front = place;
    if (hidden !== !!on.hidden) { on.hidden = hidden; this.changed(); }
    if (hidden) { on.heard = this.now(); return; }
    on.events.push(event);
    const seeing = this.watchMe.see?.(event);
    if (seeing) (on.seeing ??= []).push(seeing);
    if (!COUNTS.has(event.what)) return;
    on.heard = this.now();
    const secret = event.what === 'secret', steps = on.steps + !secret;
    if (secret === on.secret && steps === on.steps) return;
    Object.assign(on, { secret, steps });
    this.changed();
  }

  placeOf(window) {
    const { on } = this, key = window.id + '\n' + window.title;
    if (on.windows.has(key)) return on.windows.get(key);
    const place = { hidden: false };
    on.windows.set(key, place);
    // What could not be told is left out too.
    place.known = Promise.resolve().then(() => this.hides(window)).catch(() => true).then((hidden) => {
      if (!hidden) return;
      place.hidden = true;
      on.events = on.events.filter((event) => !event.window || on.windows.get(event.window.id + '\n' + event.window.title) !== place);
      on.steps = on.events.filter(({ what }) => COUNTS.has(what) && what !== 'secret').length;
      if (on.front === place) on.hidden = true;
      if (this.on === on) this.changed();
    });
    return place;
  }

  // why: shut, task, or away
  pause(why, on = true) {
    if (!this.on || this.pauses.has(why) === on) return;
    if (on) this.pauses.add(why); else this.pauses.delete(why);
    // The time that was not watched is no time without input.
    this.on.heard = this.now();
    this.changed();
  }

  check() {
    const { on, held } = this, now = this.now();
    if (on && (now - on.since >= LONGEST || now - on.heard >= IDLE)) return this.late();
    if (held && now >= held.until) return this.forget();
    if (!on && !held) clearInterval(this.timer);
    return undefined;
  }

  // The helper sends what was still open, such as half a word, before it answers. The sign stays until it has really stopped.
  // gone: the helper itself has ended, so there is nothing to switch off.
  async end(gone = false) {
    const { on } = this;
    if (!on) return null;
    if (gone) on.gone = true;
    on.ending ??= (async () => {
      if (!on.gone) try { await this.record(false).catch((error) => { if (!on.gone) return this.record(false); throw error; }); }
      catch { if (!on.gone) { on.ending = null; throw new Error('I could not stop watching. Quit WormDive to be sure, and start it again.'); } }
      await Promise.all([...[...on.windows.values()].map(({ known }) => known), ...on.seeing ?? []]);
      if (this.on === on) this.on = null;
      this.pauses.clear();
      this.changed();
      return on;
    })();
    return on.ending;
  }

  async forget() {
    const { on } = this;
    this.held = null;
    if (on) { on.dropped = true; on.events.length = 0; await this.end(); on.events.length = 0; }
    this.changed();
  }

  // Nobody said "done". It can be half a task.
  // gone: the helper of Windows stopped, and with it the watching.
  async late(gone = false) {
    const { on } = this;
    if (!on) return;
    if (on.ending) { if (gone) on.gone = true; return; }
    const long = this.now() - on.since >= LONGEST;
    try { await this.end(gone); } catch (error) { return void this.tell(error.message); }
    if (on.dropped) return;
    const found = this.watchMe.read(on.events, { hidden: this.leftOut(on) });
    if (found) this.hold(on, found, 'late');
    this.tell('I stopped watching, because ' + (gone ? 'the part of WormDive that watches stopped' : long ? '20 minutes are over' : 'nothing happened for 3 minutes') + '. ' + (found ? 'Nothing is kept yet. Say “done” to see the ' + count(found.steps) + ' so far, or “never mind”.' : 'There was nothing to learn.'));
  }

  leftOut(on) { return [...on.windows.values()].some(({ hidden }) => hidden); }

  hold(on, found, why, name = on.name) {
    this.held = { since: on.since, events: on.events, name, found, why, until: this.now() + KEPT };
    this.changed();
  }

  // Shows what was seen. What follows the empty line is for the eyes only: it can hold words that were typed.
  async done(name = '') {
    let { held } = this;
    if (!held) {
      const on = await this.end();
      if (!on) return 'I’m not watching anything right now.';
      const found = on.dropped ? null : this.watchMe.read(on.events, { hidden: this.leftOut(on) });
      if (!found) return 'There was nothing I could learn from that. Say “watch me” to try again.';
      this.hold(on, found, 'check', name || on.name);
      ({ held } = this);
    } else Object.assign(held, { why: 'check', name: name || held.name, until: this.now() + KEPT });
    const { found } = held, { lines } = found;
    // Nothing may be kept that the user could not see first.
    if (!lines?.length) { this.held = null; this.changed(); return 'I could not list what I saw, so nothing was kept.'; }
    return 'I saw ' + count(found.steps) + '. Nothing is kept yet. ' + (held.name ? 'Shall I keep ' + (found.steps === 1 ? 'it' : 'them') + ' as “' + held.name + '”?' : 'What should I call it? A name keeps it, and “never mind” throws it away.') + (found.missed ? ' ' + found.missed : '') +
      '\n\n' + lines.slice(0, MOST_LINES).map((line, i) => i + 1 + '. ' + line.replace(/\s+/g, ' ')).join('\n') + (lines.length > MOST_LINES ? '\nand ' + (lines.length - MOST_LINES) + ' more' : '');
  }

  unnamed({ since }) { return 'what you showed me on ' + new Date(since).toLocaleString('en-US', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }

  async keep(name) {
    const { held } = this;
    if (!held) return 'There is nothing to keep.';
    // A name that cannot be used leaves the steps here, so that another one can be given.
    held.keeping = true;
    let item;
    try { item = await this.watchMe.keep(held.events, name); } finally { held.keeping = false; }
    const blanks = held.found.values?.length ?? 0;
    this.held = null;
    this.last = { id: item.id, name: item.name ?? name, at: this.now() };
    this.changed();
    return 'I know how to do that now: ' + count(item.steps ?? held.found.steps) + '. Say “' + this.last.name + '” and I’ll do it.' +
      (blanks ? ' ' + (blanks === 1 ? 'What you entered' : 'The ' + blanks + ' things you entered') + ' can change: say “do it again with …”.' : '');
  }

  // Words while it watches or waits for a name. Null when they are about something else.
  // named: said to WormDive for sure. What throws the task away needs that.
  async say(text, { named = true } = {}) {
    const does = this.means(text, named);
    if (!does) return null;
    const { act, name } = does;
    if (act === 'drop') { await this.forget(); return 'Okay, I forgot what I saw.'; }
    if (act === 'done') return this.done(name);
    if (act === 'name') return this.keep(name);
    if (act === 'keep') return this.agree();
    if (act === 'over') { const before = (this.on ?? this.held)?.name; await this.forget(); return this.start(name ?? before); }
    this.pause('shut', act === 'shut');
    return act === 'shut' ? 'Okay, I’m not looking. Say “continue” when I can look again.' : 'I’m watching again.';
  }

  // Yes to the steps that were shown. Without a name it is asked for once more, and then a plain one does.
  async agree() {
    const { held } = this;
    if (!held) return 'There is nothing to keep.';
    if (held.why === 'late') return this.done();
    if (!held.name && !held.asked) { held.asked = true; return 'What should I call it? Say “keep it” again if the name does not matter.'; }
    return this.keep(held.name || this.unnamed(held));
  }

  means(text, named = true) {
    const { on, held } = this;
    if (!on && !held || on?.ending) return null;
    const said = during(text);
    // A word to somebody else in the room must not throw it away or stop the watching.
    if (['drop', 'over', 'shut'].includes(said?.act) && !named) return null;
    if (on) return said?.act === 'open' && !this.pauses.has('shut') ? null : said;
    if (this.now() >= held.until || held.keeping) return null;
    if (said?.act === 'over') return said;
    // Keeping is for the user alone, like throwing it away.
    if (held.why === 'check' && !named) return null;
    if (said?.act === 'done') return held.why === 'late' ? said : said.name ? { act: 'name', name: said.name } : { act: 'keep' };
    if (held.why === 'check' && YES.test(text.trim())) return { act: 'keep' };
    if (held.why === 'check' && NO.test(text.trim())) return { act: 'drop' };
    const name = text.trim().replace(/^(?:how about|let's say|maybe|um+|uh+|just|well)[\s,]+/i, '').replace(/[.!\s]+$/, '');
    return held.why !== 'check' || held.name || !name || NO_NAME.test(text.trim()) || name.split(/\s+/).length > 12 || this.quick(text) ? null : { act: 'name', name };
  }

  // "Do it again with Bob". ended: when the last other task ended, because "it" is about the newest thing.
  // Gives steps like a recipe, or a note for the AI when it is not clear what goes where.
  again(text, ended = 0) {
    const recent = this.last && this.now() - this.last.at < RECENT && ended <= this.last.at + 5000, wanted = again(text, recent);
    if (!wanted) return null;
    const all = this.shown(), id = all.some((item) => item.id === this.last?.id) ? this.last.id : all.at(-1)?.id;
    if (id === undefined) return null;
    const values = this.watchMe.values(id), texts = this.watchMe.asked ? null : fill(wanted.with, values), match = this.watchMe.asked ? this.watchMe.asked(id, wanted.with) : texts && this.watchMe.again(id, texts);
    return match ? { ...match, again: true } : { note: this.watchMe.note?.(id) ?? '' };
  }

  // It was done again, so "it" still means this task.
  used(id) { if (this.last?.id === id) this.last.at = this.now(); }

  list() {
    const names = this.shown().map(({ name }) => '“' + name + '”');
    return names.length ? 'You showed me ' + (names.length === 1 ? 'one task: ' : names.length + ' tasks: ') + names.slice(-10).join(', ') + (names.length > 10 ? ', and ' + (names.length - 10) + ' more' : '') + '.' : 'You have not shown me a task yet. Say “watch me” and do it once.';
  }

  async unlearn(text, ask) {
    const all = this.shown(), found = text ? all.map((item) => ({ item, fits: score(text, item.name) })).filter(({ fits }) => fits >= 70).sort((a, b) => b.fits - a.fits) : all.map((item) => ({ item, fits: 1 }));
    if (!found.length) return text ? 'I don’t know a task called “' + text + '” that you showed me.' : 'You have not shown me a task yet.';
    const gone = text ? found.filter(({ fits }) => fits === found[0].fits) : found;
    // Two that fit equally well are for the user to choose from.
    if (text && gone.length > 1) return 'More than one fits: ' + gone.map(({ item }) => '“' + item.name + '”').join(', ') + '. Say which one.';
    if (!await ask('Forget ' + (gone.length === 1 ? 'the task “' + gone[0].item.name + '”' : 'all ' + gone.length + ' tasks you showed me') + '? This cannot be undone.')) throw Object.assign(new Error('The user declined this step. Do not retry it.'), { declined: true });
    for (const { item } of gone) { await this.remove(item.id); if (this.last?.id === item.id) this.last = null; }
    return 'Okay, I forgot ' + (gone.length === 1 ? '“' + gone[0].item.name + '”' : 'all ' + gone.length) + '.';
  }

  // One step of a plan, see pc.cjs
  do({ target, act, name, text }, ask) {
    if (target === 'unlearn') return this.unlearn(text, ask);
    if (act === 'list') return this.list();
    if (act !== 'start') throw new Error('Only the user can start this.');
    return this.start(name);
  }
}

module.exports = { Showing, IDLE, LONGEST, KEPT };
