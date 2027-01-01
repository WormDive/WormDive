// What a step still tries when nothing in view has the name it was given. An AI that guesses a name before it has seen the app is often nearly
// right, and stopping costs a whole turn of it. Everything here only looks, scrolls, or opens what is known to lead there. Nothing is sent,
// bought, or deleted, and what did not help is put back.
const appMap = require('./app-map.cjs');
const { rank, compact } = require('./match.cjs');
const { controlRisk } = require('./risk.cjs');

const FIELDS = new Set(['field', 'document', 'dropdown']), LISTS = new Set(['item', 'link', 'option']), PRESSED = new Set(['button', 'link', 'tab', 'menu item', 'checkbox', 'option', 'item']);
// An exact name, or one that only says more.
const SURE = 84;
// When each way is tried, in milliseconds since the search began. What is still loading gets its time first.
const SOON = 1200, LATE = 2500;
const named = (names, controls) => {
  for (const name of names) {
    const found = rank(name, controls), best = found.filter(({ score }) => score === found[0].score);
    if (best[0]?.score >= SURE) return best;
  }
  return [];
};
const holds = (a, b) => b.x >= a.x - 2 && b.y >= a.y - 2 && b.x + b.width <= a.x + a.width + 2 && b.y + b.height <= a.y + a.height + 2;

// The same thing described twice, one inside the other, such as a row and the link in it, is one thing.
function once(found) {
  if (found.length !== 2) return found;
  const [a, b] = found;
  if (compact(a.item.name) !== compact(b.item.name)) return found;
  const inner = holds(a.item, b.item) ? b : holds(b.item, a.item) ? a : null;
  return inner ? [PRESSED.has(inner.item.kind) ? inner : found.find((entry) => entry !== inner)] : found;
}

// Whether a field is there to search with, by its name or by what its maker calls it.
const searches = (control) => [control.name, appMap.fromId(control.id)].some((name) => name && appMap.gistOf(name).topics.includes('search')) || /^(?:what|who|where)\b.*\?$/i.test(control.name ?? '');

// The longest list in view: what is listed below each other, by its left edge.
function longest(controls) {
  const columns = new Map();
  for (const control of controls) if (LISTS.has(control.kind) && control.name) {
    const key = control.kind + Math.round(control.x / 24);
    columns.set(key, [...(columns.get(key) ?? []), control]);
  }
  return [...columns.values()].sort((a, b) => b.length - a.length)[0] ?? [];
}

class OtherWays {
  // wish: names, what (the step), kind, fields, optional
  constructor(plan, session, wish, signal) {
    Object.assign(this, { plan, session, wish, signal, tried: [] });
    const { controller } = plan, quiet = !wish.optional && !wish.if && controller.settings?.approvals !== 'always';
    this.ways = [['otherKind', SOON], ...(wish.fields ? [['searchField', SOON]] : []), ...(quiet ? [...(wish.fields ? [['opener', SOON]] : []), ['knownWay', SOON], ...(wish.fields ? [] : [['further', LATE], ['search', LATE]])] : [])];
  }

  // The next way that is due: { control, seen } when it found the thing, true when something has changed and it is worth looking again, or null.
  async next(seen, waited) {
    while (this.ways.length && waited >= this.ways[0][1]) {
      const [way] = this.ways.shift(), found = await this[way](seen);
      this.plan.controller.require(this.session, this.signal);
      if (found) return found;
    }
    return null;
  }

  // For the report, so that the AI does not try the same again.
  get report() { return this.tried.length ? ' Already tried without success: ' + this.tried.join(', ') + '.' : ''; }

  controls() { return this.plan.controls(false, false); }
  shown(seen) { return seen.controls.filter(({ hidden, kind }) => !hidden && kind !== 'document'); }

  // A “button” is a link here, or a “tab” an item.
  otherKind(seen) {
    const { kind, names, near, which, fields } = this.wish;
    // Only a slider can be set, whatever has the name.
    if (!kind || kind === 'slider' || near || which) return null;
    const found = once(named(names, this.shown(seen).filter((control) => control.kind !== kind && (!fields || FIELDS.has(control.kind)))));
    return found.length === 1 ? { control: found[0].item, seen } : null;
  }

  // The one field for searching, whatever it is called here.
  searchField(seen) {
    if (!this.wish.names.some((name) => appMap.gistOf(name).topics.includes('search'))) return null;
    const found = this.shown(seen).filter((control) => FIELDS.has(control.kind) && searches(control));
    return found.length === 1 ? { control: found[0], seen } : null;
  }

  // A field that only comes up after a button with its name, such as Search or Add a comment.
  async opener(seen) {
    const before = this.shown(seen).filter(({ kind }) => FIELDS.has(kind)), search = this.wish.names.some((name) => appMap.gistOf(name).topics.includes('search'));
    // Beside other fields, the same name can just as well sort a column.
    if (before.length && !search) return null;
    const found = once(named(this.wish.names, this.shown(seen).filter(({ kind }) => ['button', 'link', 'tab', 'menu item'].includes(kind))));
    if (found.length !== 1 || controlRisk(found[0].item)) return null;
    await this.plan.clickOn(this.session, { do: 'click', said: '' }, { control: found[0].item, seen }, this.signal);
    this.tried.push('the button “' + found[0].item.name + '”');
    const now = await this.controls(), fields = this.shown(now).filter(({ kind }) => FIELDS.has(kind));
    const held = await this.plan.native.request('focused').catch(() => null), fresh = fields.filter((field) => !before.some((old) => old.name === field.name && old.kind === field.kind));
    const there = (FIELDS.has(held?.kind) && fields.filter((field) => holds(held, field) || holds(field, held))) || [];
    const [control, more] = there.length ? there : fresh;
    return control && !more ? { control, seen: now } : true;
  }

  // Behind a menu, a tab, or another button, when that way was seen on this PC before.
  async knownWay(seen) {
    const { plan } = this, wanted = this.wish.names.map((name) => appMap.understand('click ' + name)).filter(Boolean);
    const controls = [...this.shown(seen), ...(seen.rest ?? [])];
    const found = wanted.map((one) => plan.maps?.find(one, { ...seen, controls }, plan.meaning?.sense)).find(Boolean);
    if (!found || found.path.some((name) => controlRisk({ kind: 'button', name }))) return null;
    let now = seen;
    for (const name of found.path) {
      const [step, more] = this.shown(now).filter((control) => appMap.nameOf(control) === name);
      if (!step || more) return now === seen ? null : true;
      await plan.clickOn(this.session, { do: 'click', said: '' }, { control: step, seen: now }, this.signal);
      this.tried.push('“' + name + '”');
      now = await this.controls();
    }
    return true;
  }

  // Long lists often describe only the entries in view, so the rest shows up by scrolling. The wheel turns over an entry and never over a
  // slider or a field, which it would change. A list without the thing is scrolled back.
  async further(seen) {
    const { plan, session, signal } = this;
    if (this.wish.names.every((name) => appMap.common(appMap.understand('click ' + name)))) return null;
    const list = longest(this.shown(seen));
    if (list.length < 8) return null;
    const over = plan.at(list[list.length >> 1], seen.bounds), sum = (now) => now.controls.filter(({ hidden, kind }) => !hidden && LISTS.has(kind)).map(({ name, y }) => name + y).join('\n');
    // Scrolling can be done over, so it does not count as an input that must not be repeated.
    const { presses } = plan, turn = async (amount) => {
      await plan.press(session, seen, { type: 'scroll', ...over, vertical: amount, horizontal: 0 }, signal);
      plan.presses = presses;
      await plan.calm(session, signal, 350);
      return this.controls();
    };
    let last = sum(seen), moved = 0;
    for (const way of [-1, 1]) {
      for (let times = 0; times < 6; times++) {
        const now = await turn(way * 6);
        if (now.foreground !== seen.foreground) return true;
        const all = sum(now);
        if (all === last) break;
        last = all;
        moved += way * 6;
        if (named(this.wish.names, this.shown(now)).length) return true;
      }
      // A list that goes down began at its top, or the thing would be far away. One at its end, such as a chat, goes up.
      if (moved) break;
    }
    if (moved) { this.tried.push('further ' + (moved < 0 ? 'down' : 'up') + ' in the list'); for (let left = -moved; left; left -= Math.sign(left) * Math.min(18, Math.abs(left))) await turn(Math.sign(left) * Math.min(18, Math.abs(left))); }
    return null;
  }

  // The app's own search, for a person, a file, or a song. Only what filters while typing: nothing is sent with Enter.
  async search(seen) {
    const { plan, session, signal } = this, { what, kind, names, near } = this.wish;
    if (what !== 'click' || kind && kind !== 'item' || near || plan.isWeb(seen) || names.every((name) => appMap.common(appMap.understand('click ' + name)))) return null;
    const fields = this.shown(seen).filter((control) => control.kind === 'field' && searches(control));
    if (fields.length !== 1 || fields[0].value) return null;
    await plan.enter(session, { control: fields[0], seen }, signal);
    await plan.press(session, seen, { type: 'type', text: names[0] }, signal);
    for (const until = Date.now() + 2000; Date.now() < until;) {
      const now = await this.controls();
      if (now.foreground !== seen.foreground) return true;
      if (named(names, this.shown(now).filter((control) => !FIELDS.has(control.kind) && !searches(control))).length) return true;
      await plan.news(session, signal, 300);
    }
    await plan.press(session, seen, { type: 'press', keys: ['ControlKey', 'A'] }, signal);
    await plan.press(session, seen, { type: 'press', keys: ['Back'] }, signal);
    this.tried.push('the search of the app');
    return null;
  }
}

// What a stop left undone, in one line for the AI.
function left(plan, done) {
  const rest = plan.slice(1).map(({ whole }) => whole.do);
  return rest.length ? { left: 'Not done yet: ' + (rest.length > 1 ? 'steps ' + (done + 2) + ' to ' + (done + 1 + rest.length) : 'step ' + (done + 2)) + ' (' + rest.join(', ') + '). Give the step that stopped in another way and all of these in one plan. Do not repeat what is completed.' } : {};
}

// The apps that a request names, in the order in which they stand in it. known: whether a name is an app here.
const PLACED = /\b(?:open(?: up)?|launch|start|in|inside|into|on|onto|to|from|with|using|use|check|via|through)\s+(?:the\s+|my\s+)?((?:[\p{L}\p{N}.+#-]+[ ]?){1,4})/giu;
function appsIn(request, known) {
  const found = [];
  for (let at = 0, match; (PLACED.lastIndex = at, match = PLACED.exec(request)); at = match.index + 1) {
    const words = match[1].trim().split(' ');
    for (let count = words.length; count; count--) {
      const name = words.slice(0, count).join(' ').replace(/[.,-]+$/, '');
      if (name.length > 1 && known(name)) { if (!found.includes(name)) found.push(name); break; }
    }
  }
  return found;
}

module.exports = { OtherWays, once, searches, longest, left, appsIn };
