const { listed, nameOf } = require('./app-map.cjs');
const { controlRisk } = require('./risk.cjs');
const { SECRET } = require('./memory.cjs');
const { compact } = require('./match.cjs');
const { readFileSync } = require('node:fs');
const fs = require('node:fs/promises');

// What is different between two looks at a window. So a step can be checked, and the AI hears only what is new instead of everything again.
const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
const close = (a, b, far = 24) => { const [ax, ay] = middle(a), [bx, by] = middle(b); return Math.abs(ax - bx) <= far && Math.abs(ay - by) <= far; };
// Rows can be closer together than that, so among several the nearest one counts.
const nearest = (control, others) => { const [x, y] = middle(control), far = (other) => { const [a, b] = middle(other); return Math.hypot(a - x, b - y); }; return others.reduce((best, other) => far(other) < far(best) ? other : best); };
// Whether the place where it was no longer hits it.
const slid = (a, b) => { const [ax, ay] = middle(a), [bx, by] = middle(b); return Math.abs(ax - bx) > b.width / 2 || Math.abs(ay - by) > b.height / 2; };
const shownIn = (seen) => [...seen.controls, ...(seen.rest ?? [])].filter((control) => !control.hidden && control.kind !== 'image' && (nameOf(control) || control.value));
const keyOf = (control) => control.kind + ' ' + nameOf(control);

// The same control in a later look: by its name, and by its place when several have that name.
function again(control, seen) {
  const same = [...seen.controls, ...(seen.rest ?? [])].filter((other) => !other.hidden && other.kind === control.kind && nameOf(other) === nameOf(control));
  return same.length > 1 ? [nearest(control, same)].find((other) => close(other, control)) ?? null : same[0] ?? null;
}

function changes(before, after) {
  const old = new Map(), came = [], now = [], shifted = [];
  for (const control of shownIn(before)) old.set(keyOf(control), [...(old.get(keyOf(control)) ?? []), control]);
  for (const control of shownIn(after)) {
    const same = old.get(keyOf(control));
    if (!same?.length) { came.push(control); continue; }
    const [other] = same.splice(same.indexOf(nearest(control, same)), 1);
    if (slid(other, control)) shifted.push(control);
    if (other.on !== control.on && typeof control.on === 'boolean' || !!other.off !== !!control.off || (other.value ?? '') !== (control.value ?? '')) now.push(control);
  }
  return { came, now, gone: [...old.values()].flat(), moved: before.title !== after.title, shifted };
}
const nothing = ({ came, now, gone, moved, shifted }) => !came.length && !now.length && !gone.length && !moved && !shifted.length;

// The same in words for the AI, or null when the whole list says it better.
function told(before, after, { at, most = 40 }) {
  const { came, now: other, gone, shifted } = changes(before, after), now = [...other, ...shifted.filter((control) => !other.includes(control))], count = came.length + now.length, all = shownIn(after).length;
  // After scrolling the old places are wrong.
  if (count > most || count + gone.length > all * 0.6 || shifted.length > Math.max(2, all * 0.1)) return null;
  const lines = (controls) => listed(controls, { at, bounds: after.bounds, whole: true, most }).lines, names = [...new Set(gone.map(nameOf).filter(Boolean))];
  return {
    ...(came.length && { new: lines(came) }), ...(now.length && { changed: lines(now) }),
    ...(names.length && { gone: names.slice(0, 15).map((name) => name.slice(0, 60)).concat(names.length > 15 ? ['and ' + (names.length - 15) + ' more'] : []) }),
    unchanged: all - count,
  };
}

// What the user calls a control in an app, learned when they correct WormDive: “the wheel” was not this one, it was that one.
// Only names of buttons and the like are kept, never what is in lists, nothing from web pages, and nothing that sends, buys, or deletes.
const KEPT = new Set(['button', 'tab', 'menu item', 'checkbox', 'option', 'dropdown', 'slider']);
const APPS = 80, EACH = 60, SOON = 90_000, FIXING = 180_000, MEANT = /\b(?:mean|meant|not (?:that|this|the right) ?one|wrong (?:one|button|tab|thing|place)|the other|instead)\b/i;
class AppWords {
  constructor(file, { on = () => true, now = Date.now } = {}) {
    Object.assign(this, { file, on, now, apps: {}, last: null, fixing: null, queue: Promise.resolve() });
    try { const kept = JSON.parse(readFileSync(file, 'utf8')); if (kept && typeof kept === 'object' && !Array.isArray(kept)) this.apps = kept; } catch { /* Nothing was learned yet. */ }
  }

  of(app, said) {
    const words = this.on() && this.apps[String(app).toLowerCase()];
    return words && said && Object.hasOwn(words, compact(said)) ? words[compact(said)] : null;
  }

  // The control that these words stand for here, when it is in view and the only one of its name.
  find(app, said, controls) {
    const known = this.of(app, said);
    // What really has this name beats what was learned on another page.
    if (known && controls.some((control) => !control.hidden && compact(nameOf(control) ?? '') === compact(said))) return null;
    const fits = known ? controls.filter((control) => !control.hidden && control.kind === known.kind && nameOf(control) === known.name) : [];
    return fits.length === 1 ? fits[0] : null;
  }

  // said: what the user called it. task: the session, because only a task with a single click says which control was meant.
  clicked({ app, said, control, task, web }) {
    const { fixing } = this;
    this.fixing = null;
    // Only what is clicked because of the correction itself can be what was meant.
    const fixes = !!fixing && this.now() < fixing.until && (task.request ?? '').includes(fixing.text);
    // “It did not save, click Export” asks for the next thing. “I meant Export” says what the words were for.
    const another = fixes && !!compact(nameOf(control) ?? '') && compact(fixing.text).includes(compact(nameOf(control))) && !MEANT.test(fixing.text);
    if (fixes) { task.clicked = 0; task.taught = null; }
    const key = String(app).toLowerCase(), name = nameOf(control), count = task.clicked = (task.clicked ?? 0) + 1;
    if (count > 1) {
      if (task.taught) this.forget(task.taught.app, task.taught.said);
      task.taught = null;
      this.last = null;
      return;
    }
    const safe = this.on() && !web && KEPT.has(control.kind) && name && name.length <= 60 && !SECRET.test(name) && !controlRisk({ ...control, kind: 'button', name });
    if (fixes && !another && fixing.app === key && fixing.name !== name && safe) {
      this.keep(key, fixing.said, { name, kind: control.kind });
      task.taught = { app: key, said: fixing.said };
      said = fixing.said;
    }
    if (another) said = null;
    // Who says the exact name and then wants something else has changed their mind. That says nothing about the words.
    this.last = said && safe && compact(said) !== compact(name) ? { app: key, said, name, at: this.now() } : null;
  }

  // The user says with this text that the last click was wrong.
  wrong(text) {
    const { last } = this;
    this.last = null;
    if (!last || this.now() - last.at > SOON) return;
    if (this.of(last.app, last.said)) this.forget(last.app, last.said);
    this.fixing = { ...last, text, until: this.now() + FIXING };
  }

  keep(app, said, { name, kind }) {
    if (!compact(said) || SECRET.test(said) || said.length > 80) return;
    const words = this.apps[app] ?? {};
    delete words[compact(said)];
    delete this.apps[app];
    this.apps[app] = { ...words, [compact(said)]: { name, kind } };
    for (const old of Object.keys(this.apps[app]).slice(0, -EACH)) delete this.apps[app][old];
    for (const old of Object.keys(this.apps).slice(0, -APPS)) delete this.apps[old];
    this.save();
  }

  forget(app, said) { if (this.apps[app]) { delete this.apps[app][compact(said)]; this.save(); } }

  clear() { this.apps = {}; this.last = this.fixing = null; return this.save(); }

  save() {
    const text = JSON.stringify(this.apps);
    return this.queue = this.queue.then(async () => { await fs.writeFile(this.file + '.tmp', text, { mode: 0o600 }); await fs.rename(this.file + '.tmp', this.file); }).catch(() => {});
  }
}

module.exports = { changes, nothing, again, told, AppWords };
