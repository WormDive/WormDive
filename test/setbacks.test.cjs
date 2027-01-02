// WormDive learns from what went wrong by itself: after the task, without a call to the AI, and never in the way of one that goes well.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { configFor, runProvider } = require('../src/providers.cjs');
const { Setbacks, asked } = require('../src/setbacks.cjs');

const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-setbacks-'));
test.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
let files = 0;
const book = (options) => new Setbacks(path.join(folder, ++files + '.json'), options);
const click = (target) => ({ do: 'click', target }), done = (...steps) => steps.map((step) => ({ step, kind: null }));
const slip = (step, more) => ({ app: 'krita', step, why: 'There is no “' + step.target + '” in this window. In view: a, b, c.', at: 0, ...more });

test('what worked instead is known the next time, also after a restart', async () => {
  const notes = book();
  assert.equal(notes.settle({ request: 'export the drawing as png', slips: [slip(click('Export'))], done: done(click('File'), click('Save a copy')) }), 1);
  assert.match(notes.advice('Krita', click('export')), /this worked instead: \{"do":"click","target":"File"\}, then \{"do":"click","target":"Save a copy"\}/);
  assert.equal(notes.advice('Word', click('Export')), '', 'Another app is another matter');
  assert.match(notes.hint('please export my drawing as png'), /In krita: .*Export.* failed \(There is no “Export” in this window\)\. This worked: .*Save a copy/);
  for (const other of ['why is the sky blue', 'play some music', 'send Dan a message']) assert.equal(notes.hint(other), '', other);
  await notes.store.save();
  assert.equal(new Setbacks(notes.store.file).list().length, 1);
  // It needed two steps, so nothing takes its place without the AI.
  notes.settle({ request: 'export it', slips: [slip(click('Export'))], done: done(click('File'), click('Save a copy')) });
  assert.equal(notes.instead('krita', click('Export')), null);
});

test('only a replacement that worked twice, with the rest of the plan as it was, goes without the AI', () => {
  const notes = book(), task = { request: 'open the settings', slips: [slip(click('Preferences'), { rest: [click('Canvas')] })], done: done(click('Settings'), click('Canvas')) };
  notes.settle(task);
  assert.equal(notes.instead('krita', click('Preferences')), null);
  notes.settle(task);
  assert.deepEqual(notes.instead('krita', click('Preferences')), click('Settings'));
  assert.equal(notes.instead('krita', { ...click('Preferences'), ask: 'send' }), null, 'What asks first is never replaced');
  notes.failed('krita', click('Preferences'));
  assert.equal(notes.list().length, 0);
  notes.settle({ ...task, done: done(click('Settings'), click('Brushes')) });
  notes.settle({ ...task, done: done(click('Settings'), click('Brushes')) });
  assert.equal(notes.instead('krita', click('Preferences')), null, 'Something else was done after it');
});

test('what was only too early, private, or is solved by now is not kept', () => {
  const notes = book();
  assert.equal(notes.settle({ request: 'export it now', slips: [slip(click('Export'))], done: done(click('Export')) }), 0);
  assert.equal(notes.settle({ request: 'enter my password hunter2', slips: [slip(click('Login'))], done: done(click('Sign in')) }), 0);
  assert.equal(notes.settle({ request: 'a good task', done: done(click('File')) }), 0);
  notes.settle({ request: 'tell Dan that the cake is ready', slips: [slip(click('Chat'))], done: done({ do: 'type', target: 'Message', text: 'the cake is ready' }) });
  assert.doesNotMatch(JSON.stringify(notes.store.items), /cake/);
  notes.passed('krita', click('Chat'));
  assert.equal(notes.list().length, 0);
  const off = book({ on: () => false });
  assert.equal(off.settle({ request: 'export it now', slips: [slip(click('Export'))], done: done(click('File')) }), 0);
  const old = book();
  old.settle({ request: 'export it now', slips: [slip(click('Export'))] });
  assert.match(old.hint('export it now'), /Nothing else was found/);
  old.store.items[0].seen = '2026-01-01T00:00:00Z';
  assert.equal(old.hint('export it now'), '');
});

test('commands and other tools count as well, and a user who says that it was wrong', () => {
  const notes = book(), one = asked('run_command', { command: 'pip install x' }), two = asked('run_command', { command: 'py -m pip install x' });
  notes.settle({ request: 'install the python package x', tried: [{ ...one, why: 'It ended with error 1.' }, two] });
  assert.match(notes.advice('', one), /run_command py -m pip install x/);
  assert.deepEqual(asked('use_connection', { name: 'Mail', text: 'secret words' }), { tool: 'use_connection', text: 'Mail' });
  assert.equal(asked('click', { frameId: 'f', x: 1, y: 2 }), null);
  notes.wrong({ request: 'open the report for march', done: done({ do: 'open_app', target: 'Report 2025' }) }, 'no, the one from this year');
  assert.match(notes.hint('open the report for march'), /these steps were wrong: .*Report 2025.*The user said: “no, the one from this year”/);
});

// A window in which a button has another name than one would think.
async function desk(notes, names) {
  const bounds = { x: 0, y: 0, width: 1000, height: 800 }, clicks = [];
  const controls = names.map((name, i) => ({ kind: 'button', name, x: 100, y: 100 + i * 60, width: 120, height: 20 }));
  const front = { foreground: '1', process: 5, title: 'Drawing', app: 'krita', own: false, display: 'A', bounds };
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    async request(method, { action } = {}) {
      if (method === 'action' && action.type === 'click') clicks.push(controls.find(({ y }) => Math.abs(y + 10 - action.y * 799 / 1000) < 20)?.name);
      return { displays: [{ id: 'A', primary: true, bounds }], capture: { width: 10, height: 8, foreground: '1', active: 'A', bounds, stamp: 's', data: 'p' + clicks.length }, state: front, controls: { ...front, text: '', controls },
        findWindows: [{ handle: '1', process: 5, title: 'Drawing', app: 'krita', display: 'A' }], calm: { calm: true, changed: true }, idle: 60_000, focused: null, elementAt: null }[method] ?? (['focused', 'elementAt'].includes(method) ? null : true);
    },
  });
  const controller = new Controller(native, { speed: 'fast', approvals: 'never' });
  controller.activateWindow = async () => {};
  controller.setbacks = controller.plan.setbacks = notes;
  await controller.refreshDisplays();
  return { controller, clicks, session: controller.start('Test', 'Test', 'control') };
}

test('a failed step is told with what worked before, and later mended at once', async () => {
  const notes = book(), plan = async (...steps) => {
    const { controller, clicks, session } = await desk(notes, ['Configure', 'Canvas']), results = [];
    for (const list of steps) results.push((await controller.runTool(session, 'run_plan', { steps: list })).text);
    notes.settle({ request: 'set up the canvas', done: session.done, slips: session.slips });
    controller.stop();
    return { clicks, results };
  };
  const wanted = [click('Zebra'), click('Canvas')], right = [click('Configure'), click('Canvas')];
  const first = await plan(wanted, right);
  assert.match(first.results[0].stopped, /Zebra/);
  assert.doesNotMatch(first.results[0].stopped, /worked instead/);
  const second = await plan(wanted, right);
  assert.match(second.results[0].stopped, /this worked instead: .*Configure/);
  const began = Date.now(), third = await plan(wanted);
  assert.ok(Date.now() - began < 4000, 'It does not wait long for what was never there');
  assert.equal(third.results[0].stopped, undefined);
  assert.deepEqual(third.clicks, ['Configure', 'Canvas']);
  // What takes its place can be gone too. Then the AI decides again, and the note is gone.
  const { controller, session } = await desk(notes, ['Canvas']), { text } = await controller.runTool(session, 'run_plan', { steps: wanted });
  controller.stop();
  assert.match(text.stopped, /took the place of the step.*“Zebra”/);
  assert.equal(notes.list().length, 0);
});

test('a task learns no recipe when its last step failed, and none that is used at once after a failed one', async () => {
  const { Recipes } = require('../src/recipes.cjs'), { Skills } = require('../src/skills.cjs');
  const task = async (...lists) => {
    const { controller, session } = await desk(book(), ['Configure', 'Canvas']);
    for (const steps of lists) await controller.runTool(session, 'run_plan', { steps });
    controller.stop();
    const skills = new Skills('');
    skills.save = async () => {};
    return new Recipes(skills).learn({ request: 'set up the canvas', done: session.done, front: 'krita', detourAt: session.detourAt });
  };
  assert.equal(await task([click('Canvas'), click('Zebra')]), null);
  assert.equal(await task([click('Zebra')], [click('Configure')], [click('Canvas'), click('Zebra')]), null, 'What counts is the last one');
  assert.equal((await task([click('Zebra')], [click('Configure'), click('Canvas')])).ready, false);
  assert.equal((await task([click('Configure'), click('Canvas')])).ready, true);
});

test('a tool that fails brings along what helped before, in the same answer and without another call', async () => {
  const notes = book(), asks = [];
  notes.settle({ request: 'x y z', tried: [{ ...asked('run_command', { command: 'foo' }), why: 'It ended with error 1.' }, asked('run_command', { command: 'bar' })] });
  const controller = { setbacks: notes, commands: { about: async () => '' }, runsCommands: true, message() {}, observe: async () => ({ text: {} }), runTool: async () => ({ text: { performed: true, exitCode: 1, output: 'no' } }) }, session = { mode: 'control', log: [] };
  const answers = [[{ type: 'function_call', call_id: 'c', name: 'run_command', arguments: JSON.stringify({ command: 'foo' }) }], [{ type: 'message', content: [{ type: 'output_text', text: 'Done.' }] }]];
  await runProvider({ config: configFor('openai', { model: 'm' }, 'k'), session, prompt: 'run the command foo', context: '', controller, signal: AbortSignal.timeout(20_000), progress: { remaining: 8, effects: [] },
    fetcher: async (_url, { body }) => { asks.push(body); return Response.json({ output: answers[asks.length - 1] }); } });
  assert.equal(asks.length, 2);
  assert.match(asks[1], /The last time this failed, this worked instead: run_command bar/);
  assert.deepEqual(session.tried.map(({ text, why }) => [text, !!why]), [['foo', true]]);
});

test('looking it up takes no time that anybody could notice', () => {
  const notes = book();
  for (let i = 0; i < 300; i++) notes.store.add('setback', { app: 'app' + i, tried: [click('Button ' + i)], worked: [click('Other ' + i)], why: 'x', request: 'do the thing number ' + i, times: 1, seen: new Date().toISOString() });
  const began = performance.now();
  for (let i = 0; i < 20; i++) { notes.passed('none', click('No')); notes.advice('none', click('No')); }
  assert.ok((performance.now() - began) / 20 < 20);
});
