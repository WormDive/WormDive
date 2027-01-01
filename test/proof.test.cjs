// WormDive looks at the real result of each step itself. What is right stays as quick as before and costs nothing, and what is wrong is never told as done.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { Pc } = require('../src/pc.cjs');
const { configFor, runProvider } = require('../src/providers.cjs');
const { describe } = require('../src/reply-text.cjs');
const { loadError, missingFile, unsavedMark } = require('../src/proof.cjs');

const bounds = { x: 0, y: 0, width: 1000, height: 800 };
const control = (kind, name, more) => ({ kind, name, x: 100, y: 100, width: 120, height: 20, ...more });
// A PC with one window. does(action, now): what an input changes in it. moved: what calm says about the picture.
async function pc({ title = '*notes.txt - Pad', controls = [], does = () => {}, answer = {} } = {}) {
  const calls = [], now = { title, controls, text: '', front: '1', moved: true, minimized: false, maximized: false };
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    async request(method, fields = {}) {
      calls.push({ method, fields });
      if (answer[method]) return answer[method](fields, now);
      const front = { foreground: now.front, process: 5, title: now.title, app: 'pad', own: false, display: 'A', bounds };
      switch (method) {
        case 'displays': return [{ id: 'A', primary: true, bounds }];
        case 'capture': return { width: 10, height: 8, foreground: now.front, active: 'A', bounds, stamp: 's' + calls.length, data: 'picture' + calls.length };
        case 'state': return front;
        case 'controls': return { ...front, text: now.text, controls: now.controls };
        case 'findWindows': return [{ handle: '1', process: 5, title: now.title, app: 'pad', display: 'A', minimized: now.minimized, maximized: now.maximized }];
        case 'calm': return { calm: now.moved, changed: now.moved };
        case 'idle': return 60_000;
        case 'focused': case 'elementAt': return null;
        case 'action': does(fields.action, now); return true;
        default: return true;
      }
    },
  });
  const controller = new Controller(native, { speed: 'fast', approvals: 'never' });
  controller.activateWindow = async () => {};
  await controller.refreshDisplays();
  const session = controller.start('Test', 'Test', 'control');
  const plan = async (...steps) => { const { text } = await controller.runTool(session, 'run_plan', { steps }); controller.stop(); return text; };
  return { calls, now, controller, session, plan, count: (wanted) => calls.filter(({ method }) => method === wanted).length };
}

test('a document that still counts as not saved is not told as saved', async () => {
  const stuck = await pc();
  assert.match((await stuck.plan({ do: 'save' })).stopped, /still marks “\*notes\.txt - Pad” as not saved/);
  const slow = await pc({ does: (_action, now) => setTimeout(() => { now.title = 'notes.txt - Pad'; }, 1900) });
  assert.deepEqual((await slow.plan({ do: 'save' })).completed, ['saved “*notes.txt - Pad”']);
  // An app that marks nothing says nothing either way.
  const silent = await pc({ title: 'Budget - Table' });
  assert.deepEqual(await silent.plan({ do: 'save' }), { performed: true, completed: ['saved “Budget - Table”'] });
  for (const title of ['*a.txt - Pad', '● app.js - Code', 'a.txt* - Editor', 'photo.psd @ 50% *']) assert.ok(unsavedMark(title), title);
  for (const title of ['a.txt - Pad', 'Rated 5* hotels in Rome', 'C* algebra', '(3) Chat | team']) assert.ok(!unsavedMark(title), title);
});

test('a slider is where it was wanted, or its real place is told', async () => {
  const slider = control('slider', 'Size'), set = { do: 'set', target: 'Size', amount: 40 }, level = (give) => ({ setValue: give });
  const right = await pc({ controls: [slider], answer: level(({ percent }) => ({ percent, before: 10, step: 1 })) });
  assert.deepEqual(await right.plan(set), { performed: true, completed: ['set “Size” to 40%'] });
  assert.equal(right.count('setValue'), 1);
  assert.equal(right.count('action'), 0);
  const coarse = await pc({ controls: [slider], answer: level(() => ({ percent: 33, before: 0, step: 33 })) });
  assert.deepEqual((await coarse.plan(set)).completed, ['set “Size” to 33%']);
  const stuck = await pc({ controls: [slider], answer: level(() => ({ percent: 10, before: 10, step: 1 })) });
  assert.match((await stuck.plan(set)).stopped, /“Size” did not move\. It is still at 10%/);
  assert.equal(stuck.calls.filter(({ method, fields }) => method === 'action' && fields.action.type === 'drag').length, 1, 'The mouse tries it too');
  let at = 10;
  const dragged = await pc({ controls: [slider], does: () => { at = 41; }, answer: level(() => ({ percent: at, before: at, step: 1 })) });
  assert.deepEqual((await dragged.plan(set)).completed, ['set “Size” to 40%']);
});

test('a drag that went nowhere leaves a doubt, also when the item is selected now', async () => {
  const items = () => [control('item', 'Budget', { on: false }), control('item', 'Documents', { y: 300 })], drag = { do: 'drag', target: 'Budget', onto: 'Documents' };
  const stays = await pc({ controls: items(), does: (_action, now) => { now.controls = [{ ...now.controls[0], on: true }, now.controls[1]]; } });
  assert.match((await stays.plan(drag)).note, /dragged “Budget” onto “Documents”, but nothing in the window changed/);
  const goes = await pc({ controls: items(), does: (_action, now) => { now.controls = now.controls.slice(1); } });
  assert.deepEqual(await goes.plan(drag), { performed: true, completed: ['dragged “Budget” onto “Documents”'] });
});

test('a window does what it was told, or the step fails', async () => {
  const change = (wanted) => ({ do: 'window', change: wanted });
  const works = await pc({ answer: { window: ({ change }, now) => { now[change === 'minimize' ? 'minimized' : 'maximized'] = true; return true; } } });
  assert.match((await works.plan(change('minimize'))).completed[0], /^minimized/);
  for (const [wanted, says] of [['minimize', /is still open/], ['maximize', /did not fill the screen/]]) assert.match((await (await pc()).plan(change(wanted))).stopped, says);
});

test('undo, Enter, and Delete that change nothing leave a doubt, and copying does not', async () => {
  for (const [step, doubtful] of [[{ do: 'undo' }, true], [{ do: 'press', keys: ['Enter'] }, true], [{ do: 'press', keys: ['Delete'] }, true], [{ do: 'press', keys: ['Ctrl', 'C'] }, false], [{ do: 'press', keys: ['F5'] }, false]]) {
    const still = await pc();
    still.now.moved = false;
    assert.equal(/nothing in the window changed/.test((await still.plan(step)).note ?? ''), doubtful, JSON.stringify(step));
    const moves = await pc();
    assert.equal((await moves.plan(step)).note, undefined);
    assert.ok(moves.calls.every(({ method, fields }) => method !== 'calm' || !fields.change), 'What worked never waits longer');
  }
  // What comes after Enter shows by itself whether it worked.
  const both = await pc();
  both.now.moved = false;
  both.now.text = 'Results';
  assert.equal((await both.plan({ do: 'press', keys: ['Enter'] }, { do: 'wait', target: 'Results' })).note, undefined);
});

test('a page that did not load is not told as opened, and a good page is not read for it', async () => {
  const site = { do: 'open_site', target: 'https://nowhere.example/start' };
  const open = async (title, text) => { const run = await pc({ title: 'Start' }); run.controller.plan.openAddress = async () => { Object.assign(run.now, { title, text }); }; return { run, result: await run.plan(site) }; };
  assert.match((await open('nowhere.example - Browser', 'Diese Website ist nicht erreichbar ERR_NAME_NOT_RESOLVED')).result.stopped, /nowhere\.example did not open\. The browser says ERR_NAME_NOT_RESOLVED/);
  const good = await open('A fine page - Browser', 'All about ERR_NAME_NOT_RESOLVED');
  assert.deepEqual(good.result.completed, ['opened nowhere.example']);
  assert.equal(good.run.count('controls'), 0);
  assert.equal(loadError('An ERROR in the ERR function'), '');
});

test('the sound is as it was wanted, or the step fails', async () => {
  const sound = (state) => new Pc({ native: { request: async () => state } }), yes = async () => true;
  assert.match(await sound({ level: 30, muted: false }).do({ target: 'volume', amount: 30 }, yes), /now at 30%/);
  await assert.rejects(sound({ level: 80, muted: false }).do({ target: 'volume', amount: 30 }, yes), /stayed at 80%/);
  assert.match(await sound({ level: 80, muted: true }).do({ target: 'microphone', change: 'off' }, yes), /microphone is muted/);
  await assert.rejects(sound({ level: 80, muted: false }).do({ target: 'microphone', change: 'off' }, yes), /still on/);
  await assert.rejects(sound({ level: 80, muted: true }).do({ target: 'microphone', change: 'on' }, yes), /still muted/);
});

test('a file that an answer speaks of is there', async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-proof-')), at = (name) => path.join(folder, name), place = (name) => name === 'downloads' ? folder : null;
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  for (const name of ['report.pdf', 'Tax list 2026.xlsx', 'v1.2 final.txt']) writeFileSync(at(name), 'x');
  const fine = [`I saved it as “${at('report.pdf')}”.`, `I saved it as ${at('report')}, and it has two pages.`, `It is saved at ${at('v1.2 final.txt')}.`, `I created ${at('report.pdf')} and closed the app.`, 'I saved report.pdf in your Downloads folder.',
    'I put Tax list 2026.xlsx in Downloads.', 'Done. I saved “Tax list 2026.xlsx” to your Downloads.', 'I saved new.pdf in your Documents folder.', 'I saved new.pdf in your Downloads/Taxes folder.',
    `I deleted ${at('old.txt')}.`, `I could not save ${at('new.txt')}.`, `I moved it from “${at('old.txt')}” to the desktop.`, `Should I save it as ${at('new.txt')}?`, 'I made the text bigger.', 'I put example.com in your notes.', ''];
  for (const answer of fine) assert.equal(await missingFile(answer, place), '', answer);
  for (const answer of [`I saved it as “${at('new.pdf')}”.`, `I exported it to ${at('new.pdf')}.`, 'I saved new.pdf in your Downloads folder.', 'Done. I downloaded “song one.mp3” to Downloads.']) assert.notEqual(await missingFile(answer, place), '', answer);
});

const call = (name, args) => Response.json({ output: [{ type: 'function_call', name, call_id: 'c', arguments: JSON.stringify(args) }], usage: {} });
const says = (text) => Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text }] }] });
async function task(run, ...replies) {
  const requests = [];
  const answer = await runProvider({ config: configFor('openai', {}, 'k'), controller: run.controller, session: run.session, prompt: 'Save this as a new file', context: '', signal: new AbortController().signal,
    fetcher: async (_url, { body }) => { requests.push(JSON.parse(body)); return replies[requests.length - 1](); } });
  run.controller.stop();
  return { answer, requests };
}

test('a right result costs no call to the AI, and a wrong one brings it back once', async () => {
  const save = (reply) => () => call('run_plan', { steps: [{ do: 'save' }], reply });
  const good = await task(await pc({ does: (_action, now) => { now.title = 'notes.txt - Pad'; } }), save('I saved your notes.'));
  assert.deepEqual([good.answer, good.requests.length], ['I saved your notes.', 1]);
  const bad = await task(await pc(), save('I saved your notes.'), () => says('It could not be saved.'));
  assert.deepEqual([bad.answer, bad.requests.length], ['It could not be saved.', 2]);
  assert.match(JSON.stringify(bad.requests[1].input.at(-1)), /as not saved/);
  const gone = path.join(os.tmpdir(), 'wormdive-never-there.txt');
  const file = await task(await pc({ does: (_action, now) => { now.title = 'notes.txt - Pad'; } }), save(`I saved it as ${gone}.`), () => says('I saved your notes under their old name.'));
  assert.deepEqual([file.answer, file.requests.length], ['I saved your notes under their old name.', 2]);
  assert.match(JSON.stringify(file.requests[1].input.at(-1)), /was not said, because it says that a file is there/);
});

test('without the AI, a doubt is told as one', () => {
  assert.equal(describe([], '', 'Done.', ['clicked “Play”, but nothing in the window changed']), 'I clicked “Play”, but nothing in the window changed.');
  assert.equal(describe(['opened Paint'], '', 'Done.', ['typed the text, but could not see it in the field. Look for it before you go on']), 'Done. I opened Paint. I typed the text, but could not see it in the field.');
});
