// Whether a task changed what it should change, and which way to do it deserves trust. It goes by what the app shows, without the AI.
const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { DidItHelp, wantIn, compared } = require('../src/did-it-help.cjs');
const { Recipes, valid } = require('../src/recipes.cjs');
const { Skills } = require('../src/skills.cjs');
const { DesktopPlan } = require('../src/desktop-plan.cjs');

const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-helped-'));
test.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
let files = 0;
const book = (options) => new DidItHelp(path.join(folder, ++files + '.json'), options);
const open = (target) => ({ do: 'open_app', target }), click = (target) => ({ do: 'click', target });
const look = (...controls) => ({ app: 'mail', controls: controls.map(([name, more]) => ({ kind: 'item', name, x: 10, y: 10, width: 100, height: 20, ...more })) });
// One task: the app shows one thing before the steps and another one after them.
async function run(helped, request, steps, before, after, { worked = true, others } = {}) {
  const done = [], task = helped.task(request, { done: () => done });
  if (!task) return null;
  task.sees(look(...before));
  done.push(...steps);
  task.sees(look(...after), true);
  return helped.end(task, { steps, worked, others });
}

test('what should change is taken from the request, and nothing when it is not plain', () => {
  for (const [text, way, place = null] of [['archive my unread emails', 'down'], ['turn off notifications', 'off'], ['switch dark mode on', 'on'], ['clean up my downloads', 'down', 'downloads'], ['delete the old files from the desktop', 'down', 'desktop'], ['save this picture to my pictures', 'up', 'pictures'],
    ['lösche die ungelesenen Nachrichten', 'down'], ['schalte den Nachtmodus ein', 'on'], ['añade una nota', 'up'], ['удали непрочитанные письма', 'down']]) { const want = wantIn(text); assert.deepEqual([want?.way, want?.folder], [way, place], text); }
  for (const text of ['', 'play my mix', 'do not delete anything', 'how do I archive mail?', 'delete the draft and create a new one', 'open the inbox', 'remove my password', 'lösche nicht alles']) assert.equal(wantIn(text), null, text);
});

test('before and after are compared, and a doubt stays one', () => {
  const of = (value, grain = 1) => value === null ? null : { value, grain };
  for (const [wanted, way, before, after] of [['helped', 'down', of(12), of(0)], ['idle', 'down', of(12), of(12)], ['worse', 'down', of(12), of(14)], ['helped', 'up', of(3), of(4)], ['helped', 'on', of(false), of(true)], ['idle', 'on', of(false), of(false)],
    // It was so already, was not read, or is too coarse to show a small change.
    [null, 'on', of(true), of(true)], [null, 'down', of(0), of(0)], [null, 'down', null, of(5)], [null, 'up', of(10), null], [null, 'up', of(1200, 100), of(1200, 100)], [null, 'up', of(true), of(3)]]) assert.equal(compared(way, before, after), wanted, JSON.stringify([way, before, after]));
});

test('a count, a switch, and nothing else in the app answer whether it helped', async () => {
  const helped = book(), steps = [open('mail'), click('Archive')];
  assert.deepEqual(await run(helped, 'archive my unread emails', steps, [['Unread (12)'], ['Sent (4)']], [['Unread (3)'], ['Sent (5)']]), { name: 'Unread', verdict: 'helped' });
  assert.deepEqual(await run(helped, 'archive my unread emails', steps, [['Unread', { value: '12' }]], [['Unread', { value: '12' }]]), { name: 'Unread', verdict: 'idle' });
  assert.deepEqual(await run(helped, 'turn on dark mode', [click('Dark mode')], [['Dark mode', { on: false }]], [['Dark mode', { on: true }]]), { name: 'Dark mode', verdict: 'helped' });
  // Another number, the same name twice, or no reading afterwards
  assert.equal(await run(helped, 'archive my unread emails', steps, [['Sent (4)']], [['Sent (5)']]), null);
  assert.equal(await run(helped, 'archive my unread emails', steps, [['Unread (2)'], ['Unread (9)']], [['Unread (1)'], ['Unread (9)']]), null);
  assert.equal(await run(helped, 'archive my unread emails', steps, [['Unread (2)']], []), null);
  // Seen for the first time after the work had begun: it may have changed before.
  const done = [click('Archive')], late = helped.task('archive my unread emails', { done: () => done });
  late.sees(look(['Unread (3)'])); late.sees(look(['Unread (3)']), true);
  assert.equal(await helped.end(late, { steps: done, worked: true }), null);
  // Looked at right after the click, and not any more at the end: the app may only have been slow.
  const soon = helped.task('archive my unread emails');
  soon.sees(look(['Unread (3)'])); soon.sees(look(['Unread (3)']));
  assert.equal(await helped.end(soon, { steps: done, worked: true }), null);
});

test('the files in a folder count too', async () => {
  const place = path.join(folder, 'downloads'), helped = book();
  mkdirSync(place);
  for (const name of ['a', 'b', 'c']) writeFileSync(path.join(place, name), '');
  const clean = async (remove) => {
    const task = helped.task('clean up my downloads', { folder: () => place });
    await task.counting;
    for (const name of remove) rmSync(path.join(place, name));
    return helped.end(task, { steps: [click('Delete')], worked: true });
  };
  assert.deepEqual(await clean([]), { name: 'downloads', verdict: 'idle' });
  assert.deepEqual(await clean(['a', 'b']), { name: 'downloads', verdict: 'helped' });
  const gone = helped.task('clean up my downloads', { folder: () => path.join(folder, 'nowhere') });
  assert.equal(await helped.end(gone, { steps: [click('Delete')], worked: true }), null);
});

test('one try proves nothing, and what never helps is told apart from what failed', async () => {
  const helped = book(), good = [open('mail'), click('Archive')], bad = [click('Sweep')], broken = [click('Gate')], twelve = [['Unread (12)']], three = [['Unread (3)']], ask = 'archive my unread emails';
  await run(helped, ask, good, twelve, three);
  assert.equal(helped.list()[0].standing, 'open');
  for (let i = 0; i < 2; i++) await run(helped, ask, good, twelve, three);
  assert.equal(helped.list()[0].standing, 'proven');
  for (let i = 0; i < 2; i++) await run(helped, ask, bad, twelve, twelve);
  assert.equal(helped.doubt(bad), null);
  await run(helped, ask, bad, twelve, twelve);
  assert.equal(helped.doubt(bad), 'Unread');
  assert.equal(helped.doubt(good), null);
  for (let i = 0; i < 4; i++) assert.equal((await run(helped, ask, broken, twelve, twelve, { worked: false })).verdict, 'failed');
  assert.equal(helped.doubt(broken), null);
  // It stops being doubtful when it helps again.
  for (let i = 0; i < 20; i++) await run(helped, ask, bad, twelve, three);
  assert.equal(helped.doubt(bad), null);
});

test('nobody gets credit when the user or another task may have done it', async () => {
  const helped = book(), ask = 'archive my unread emails', steps = [click('Archive')];
  assert.equal(await run(helped, ask, steps, [['Unread (9)']], [['Unread (2)']], { others: true }), null);
  const one = helped.task(ask), two = helped.task('delete my unread emails');
  for (const task of [one, two]) { task.sees(look(['Unread (9)'])); task.sees(look(['Unread (2)'])); assert.equal(await helped.end(task, { steps, worked: true }), null); }
  assert.deepEqual(helped.list(), []);
  assert.equal(book({ on: () => false }).task(ask), null);
});

test('it is kept without values and without what was dictated, and can be removed', async () => {
  const helped = book(), steps = [click('Reply'), { do: 'type', text: 'my private words' }, click('Archive')];
  for (let i = 0; i < 3; i++) await run(helped, 'archive my unread emails', steps, [['Unread (98765)']], [['Unread (43210)']]);
  await helped.store.save();
  assert.doesNotMatch(readFileSync(helped.store.file, 'utf8'), /98765|43210|private words/);
  const again = new DidItHelp(helped.store.file);
  assert.equal(again.list()[0].standing, 'proven');
  again.drop(again.list()[0].id);
  assert.deepEqual(again.list(), []);
});

test('steps in doubt are not repeated, and the AI hears why', async () => {
  const helped = book(), recipes = new Recipes(new Skills(path.join(folder, 'skills.json'), valid), { doubt: (steps) => helped.doubt(steps) }), request = 'archive my letters', steps = [open('mail'), click('Sweep')];
  const task = { request, done: steps.map((step) => ({ step, kind: 'button' })), front: 'mail' };
  await recipes.learn(task); await recipes.learn(task);
  assert.ok(recipes.match(request));
  assert.equal(helped.hint(request), '');
  assert.match(recipes.hint(request), /worked before/);
  for (let i = 0; i < 3; i++) await run(helped, request, steps, [['Letters (12)']], [['Letters (12)']]);
  assert.equal(recipes.match(request), null);
  assert.match(helped.hint(request), /did not change “Letters”.*Sweep.*another way/s);
  assert.equal(recipes.hint(request), '');
  assert.equal(helped.hint('add letters'), '');
});

test('the looks that the steps need anyway are enough, and private windows are left out', async () => {
  const helped = book(), controller = { session: {}, display: 'D', followDisplay: async () => false, native: { request: async () => look(['Unread (4)']) }, watcher: { hidden: () => false } }, plan = new DesktopPlan(controller), task = controller.session.helps = helped.task('archive my unread emails');
  controller.watcher.hidden = () => true;
  await plan.controls();
  assert.equal(task.waits, false);
  controller.watcher.hidden = () => false;
  await plan.controls();
  assert.equal(task.waits, true);
});
