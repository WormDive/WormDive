const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { join } = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { placeDisplays, chooseDisplay, needsSpace } = require('../src/desktop-plan.cjs');

const area = (x, y, width, height) => ({ x, y, width, height });
const main = { id: 'A', primary: true, bounds: area(0, 0, 1920, 1080) };
const left = { id: 'B', primary: false, bounds: area(-2560, -200, 2560, 1440) };
const right = { id: 'C', primary: false, bounds: area(1920, 0, 3840, 2160) };
const positions = (...displays) => placeDisplays(displays).map(({ position }) => position);

test('Displays are named by where they are from the main one', () => {
  assert.deepEqual(positions(main), ['main']);
  assert.deepEqual(positions(right, main, left), ['right', 'main', 'left']);
  assert.deepEqual(positions(main, { id: 'D', bounds: area(200, -1080, 1920, 1080) }, { id: 'E', bounds: area(0, 1080, 800, 600) }), ['main', 'above', 'below']);
  assert.deepEqual(positions(main, { id: 'D', bounds: area(5760, 0, 1920, 1080) }, right), ['main', 'far right', 'right']);
  assert.deepEqual(positions(main, { id: 'D', bounds: area(1920, 540, 1920, 1080) }, { id: 'E', bounds: area(1920, -540, 1920, 1080) }), ['main', 'lower right', 'upper right']);
});

test('A display is chosen from plain words', () => {
  const pick = (wanted, current, ...displays) => chooseDisplay(displays, wanted, current).id;
  assert.equal(pick('the left monitor', 'A', main, left), 'B');
  assert.equal(pick('right', 'B', main, left), 'A', 'The main display is the right one here');
  assert.equal(pick('primary', 'B', main, left), 'A');
  assert.equal(pick('other', 'B', main, left), 'A');
  assert.equal(pick('next', 'C', left, main, right), 'B');
  assert.equal(pick('display 2', 'A', main, left), 'B');
  assert.equal(pick('C', 'A', main, right), 'C');
  assert.throws(() => pick('above', 'A', main, right), /Displays: main, right/, 'A taller display beside it is not above');
  assert.throws(() => pick('other', 'A', left, main, right), /No single display/);
  assert.throws(() => pick('left', 'A', main), /Only one display/);
});

test('A space goes between separate pieces of text only where a person would put one', () => {
  for (const [before, text] of [['i', 'again'], ['.', 'Next'], ['?', '7'], [')', '“quote”'], ['é', '(x)'], ['a', "'hello'"]]) assert.ok(needsSpace(before, text), before + text);
  for (const [before, text] of [['', 'hi'], [null, 'hi'], ['\n', 'hi'], ['\r\n', 'hi'], [' ', 'hi'], ['(', 'hi'], ['i', ' hi'], ['i', ', then'], ['i', '\nhi'],
    ['t', "'s"], ['/', 'home'], ['你', '好'], ['😀', 'hi']]) assert.ok(!needsSpace(before, text), before + text);
});

// Windows with one or more displays. Typed text really lands in the document, so what the user would see is checked.
function desktop({ displays = [main], windows = [], doc = '', controls = [], title, onAction } = {}) {
  const log = [];
  const native = Object.assign(new EventEmitter(), {
    displays, windows, doc, front: windows[0] ?? { handle: '1', process: 10, title: title ?? 'Notes', display: 'A' },
    arm(generation) { this.generation = generation; },
    async request(method, fields = {}) {
      if (['action', 'activate', 'window', 'caret', 'capture'].includes(method)) log.push([method, structuredClone(fields)]);
      const bounds = () => {
        const found = this.displays.find(({ id }) => id === fields.display);
        if (!found) throw new Error('The selected display is unavailable.');
        return found.bounds;
      };
      const front = () => ({ foreground: this.front.handle, process: this.front.process, title: this.front.title, app: 'app', own: false, display: this.front.display, bounds: bounds() });
      switch (method) {
        case 'displays': return this.displays;
        case 'apps': return [];
        case 'findWindows': return this.windows.filter(({ display }) => !fields.display || display === fields.display).map((window) => ({ app: 'app', minimized: false, ...window, focused: window === this.front }));
        case 'state': return front();
        case 'controls': return { ...front(), text: '', controls: controls.map((control) => {
          const shown = bounds(), here = control.x >= shown.x && control.x < shown.x + shown.width;
          return { kind: 'button', width: 100, height: 20, ...control, hidden: !here, elsewhere: here ? null : this.displays.find(({ bounds: b }) => control.x >= b.x && control.x < b.x + b.width)?.id };
        }) };
        case 'capture': return { data: 'image', width: 10, height: 10, foreground: this.front.handle, active: this.front.display, bounds: bounds() };
        case 'activate': this.front = this.windows.find(({ handle }) => handle === fields.window); return true;
        case 'window': if (fields.change === 'move') this.windows.find(({ handle }) => handle === fields.window).display = fields.display; return true;
        case 'caret': return this.caret === undefined ? this.doc.slice(-1) : this.caret;
        case 'focused': case 'elementAt': return null;
        case 'idle': return 60_000;
        case 'action':
          if (fields.action.x !== undefined) assert.deepEqual(fields.bounds, bounds(), 'Coordinates belong to the display that is used');
          const answer = await onAction?.(fields.action, this);
          if (answer) return answer;
          if (fields.action.type === 'type') this.doc += fields.action.text;
          return true;
        default: return true;
      }
    },
  });
  const controller = new Controller(native, { speed: 'fast' });
  controller.activateWindow = async (_target, check, activate) => { await check(); await activate(); };
  const pump = controller.pump;
  controller.pump = async () => {};
  return {
    controller, native, log, pump: () => pump.call(controller),
    actions: () => log.filter(([method]) => method === 'action').map(([, fields]) => fields),
    async start(display) {
      await controller.refreshDisplays();
      if (display) controller.selectDisplay(display);
      return this.session = controller.start('Test', 'Test', 'control');
    },
    plan(...steps) { return controller.runTool(this.session, 'run_plan', { steps }).then(({ text }) => text); },
    tool(name, input) { return controller.runTool(this.session, name, input).then(({ text }) => text); },
  };
}

test('Text typed by separate commands reads as separate words, and is reported as it was said', async () => {
  const run = desktop();
  await run.start();
  assert.deepEqual((await run.plan({ do: 'type', text: 'hi' })).completed, ['typed “hi”']);
  assert.deepEqual((await run.plan({ do: 'type', text: 'again' })).completed, ['typed “again”']);
  assert.equal(run.native.doc, 'hi again');
});

test('Text that did not arrive is never reported as typed', async () => {
  let answer = 'unsure';
  const run = desktop({ onAction: ({ type }) => {
    if (type !== 'type') return;
    if (answer) return answer;
    throw new Error('The text did not arrive in the field. Characters typed: 0.');
  } });
  await run.start();
  assert.match((await run.plan({ do: 'type', text: 'milk' })).note, /could not see it in the field/);
  answer = '';
  const lost = await run.plan({ do: 'type', text: 'milk' });
  assert.equal(lost.performed, false);
  assert.deepEqual(lost.completed, []);
  assert.match(lost.stopped, /did not arrive/);
  answer = true;
  assert.equal((await run.plan({ do: 'type', text: 'milk' })).note, undefined);
});

test('Text is left unchanged when the caret is unknown, a field is named, text is replaced, or a code file is open', async () => {
  for (const [options, step, caret] of [
    [{}, {}, null], [{ title: 'main.py - Notepad' }, {}], [{}, { replace: true }], [{ controls: [{ name: 'Name', kind: 'field', x: 5, y: 5 }] }, { target: 'Name' }],
  ]) {
    const run = desktop({ doc: 'hi', ...options });
    run.native.caret = caret;
    await run.start();
    await run.plan({ do: 'type', text: 'again', ...step });
    assert.equal(run.native.doc, 'hiagain', JSON.stringify([options, step]));
  }
});

test('An interruption never adds the space twice or loses it', async () => {
  for (const typed of [0, 1, 3, 6]) {
    let first = true;
    const run = desktop({ doc: 'hi', onAction(action, native) {
      if (action.type !== 'type' || !first) return;
      first = false;
      native.doc += action.text.slice(0, typed);
      throw new Error('Paused for user input. Characters typed: ' + typed + '.');
    } });
    await run.start();
    assert.deepEqual(await run.plan({ do: 'type', text: 'again' }), { performed: true, completed: ['typed “again”'] });
    assert.equal(run.native.doc, 'hi again', typed + ' characters before the interruption');
  }
});

const paint = { handle: '5', process: 50, title: 'Paint', display: 'A' };
const notes = { handle: '6', process: 60, title: 'Notes', display: 'B' };

test('A window on another display is found, focused, and clicked in its own coordinates', async () => {
  const run = desktop({ displays: [main, left], windows: [{ ...paint }, { ...notes }], controls: [{ name: 'Save', x: -1330, y: 510 }] });
  await run.start();
  let updates = 0;
  run.controller.on('state', () => updates++);
  const result = await run.plan({ do: 'open_app', target: 'Notes' }, { do: 'click', target: 'Save' });
  assert.deepEqual(result.completed, ['switched to “Notes”', 'clicked “Save”']);
  assert.equal(run.controller.display, 'B');
  assert.ok(updates);
  const [{ display, action }] = run.actions();
  assert.equal(display, 'B');
  assert.deepEqual([action.x, action.y], [Math.round(1280 * 1000 / 2559), Math.round(720 * 1000 / 1439)]);
});

test('The model sees where windows are, can look at another display, and old positions are refused after a switch', async () => {
  const run = desktop({ displays: [main, left], windows: [{ ...paint }, { ...notes }] });
  await run.start();
  const { windows } = await run.tool('find_windows', { query: 'no' });
  assert.deepEqual(windows.map(({ display }) => display), ['main', 'left']);
  run.controller.pump = run.pump;
  run.pump();
  const first = await run.tool('observe', {});
  assert.deepEqual(first.displays, [
    { id: 'A', position: 'main', size: '1920x1080', shown: true, activeWindow: true }, { id: 'B', position: 'left', size: '2560x1440' }]);
  const second = await run.tool('observe', { display: 'left' });
  assert.equal(second.displays[1].shown, true);
  assert.deepEqual(run.session.frame.bounds, left.bounds);
  await assert.rejects(run.tool('click', { frameId: first.frameId, x: 1, y: 1 }), /stale/);
  await assert.rejects(run.tool('observe', { display: 'above' }), /Displays: main, left/);
  run.controller.stop();
});

test('A window moves to another display by name', async () => {
  const run = desktop({ displays: [main, left], windows: [{ ...paint }, { ...notes }] });
  await run.start();
  assert.deepEqual((await run.plan({ do: 'window', change: 'move', display: 'left' })).completed, ['moved “Paint” to the left display']);
  assert.equal(run.controller.display, 'B', 'The active window is followed');
  assert.deepEqual((await run.plan({ do: 'window', change: 'move', target: 'Paint', display: 'left' })).completed, ['“Paint” is already on the left display']);
  assert.match((await run.plan({ do: 'window', change: 'move', display: 'above' })).stopped, /No single display/);
  assert.equal(run.log.filter(([method]) => method === 'window').length, 1);
});

test('A control on the far part of a window that spans two displays is found', async () => {
  const run = desktop({ displays: [main, left], windows: [{ ...paint }], controls: [{ name: 'Undo', x: 50, y: 50 }, { name: 'Brush', x: -200, y: 50 }] });
  await run.start();
  assert.deepEqual((await run.plan({ do: 'click', target: 'Brush' }, { do: 'click', target: 'Undo' })).completed, ['clicked “Brush”', 'clicked “Undo”']);
  assert.deepEqual(run.actions().map(({ display }) => display), ['B', 'A']);
  assert.match((await run.plan({ do: 'drag', target: 'Undo', onto: 'Brush' })).stopped, /different displays/);
});

test('A task continues on the remaining display when one is unplugged', async () => {
  let unplugged = false;
  const run = desktop({ displays: [main, left], windows: [{ ...notes }], controls: [{ name: 'Save', x: 50, y: 50 }], onAction(action, native) {
    if (action.type !== 'type' || unplugged) return;
    unplugged = true;
    native.doc += action.text.slice(0, 2);
    native.displays = [main];
    native.windows[0].display = 'A';
    return run.controller.refreshDisplays().then(() => { throw new Error('Desktop control was stopped. Characters typed: 2.'); });
  } });
  await run.start('B');
  const before = run.session.generation;
  assert.deepEqual(await run.plan({ do: 'type', text: 'hello' }, { do: 'click', target: 'Save' }), { performed: true, completed: ['typed “hello”', 'clicked “Save”'] });
  assert.equal(run.native.doc, 'hello');
  assert.equal(run.controller.display, 'A');
  assert.ok(run.session.generation > before, 'The input that was running is stopped');
  assert.equal(run.actions().at(-1).display, 'A');
  run.native.displays = [];
  await run.controller.refreshDisplays();
  assert.equal(run.controller.session, null);
});

test('A changed resolution makes old positions stale, and an unrelated change does not', async () => {
  const run = desktop({ displays: [main, left] });
  await run.start();
  run.session.frame = { id: 'f', time: Date.now() };
  run.native.displays = [main, right];
  await run.controller.refreshDisplays();
  assert.ok(run.session.frame);
  run.native.displays = [{ ...main, bounds: area(0, 0, 1280, 720) }, right];
  await run.controller.refreshDisplays();
  assert.equal(run.session.frame, null);
  assert.equal(run.controller.session, run.session);
});

test('With one display nothing about displays is sent to the model', async () => {
  const run = desktop();
  await run.start();
  run.controller.pump = run.pump;
  run.pump();
  assert.equal('displays' in await run.tool('observe', {}), false);
  assert.equal('display' in (await run.tool('find_windows', { query: 'no' })).windows, false);
  run.controller.stop();
});

test('The Windows helper places windows and the mouse correctly on any layout', () => {
  // Loads the built helper without running it, so no input hook starts and nothing is sent.
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Drawing
    $type = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes($env:WORMDIVE_HELPER)).GetType('Desktop')
    $flags = [Reflection.BindingFlags]'NonPublic,Static'
    $place = $type.GetMethod('PlaceIn', $flags); $absolute = $type.GetMethod('Absolute', $flags)
    function Area($v) { [Drawing.Rectangle]::FromLTRB($v[0], $v[1], $v[0] + $v[2], $v[1] + $v[3]) }
    $in = $env:WORMDIVE_CASES | ConvertFrom-Json
    $placed = @(foreach ($c in $in.place) { $r = $place.Invoke($null, @((Area $c[0]), (Area $c[1]), (Area $c[2]))); ,@($r.X, $r.Y, $r.Width, $r.Height) })
    $points = @(foreach ($c in $in.points) { $p = $absolute.Invoke($null, @([double]$c[0], [double]$c[1], (Area $c[2]))); ,@($p.X, $p.Y) })
    ConvertTo-Json @{ placed = $placed; points = $points } -Depth 4 -Compress`;
  const home = [0, 0, 1920, 1040], small = [-1280, 100, 1280, 680], tall = [1920, -400, 1440, 2560];
  const all = [-2560, -200, 8320, 2360];
  const points = [[-2560, -200], [-1, 0], [0, 0], [1919, 1079], [5759, 2159]];
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, env: {
    ...process.env, WORMDIVE_HELPER: join(__dirname, '..', 'build', 'WormDiveNative.exe'),
    WORMDIVE_CASES: JSON.stringify({ place: [
      [[0, 0, 800, 600], home, small], [[1120, 440, 800, 600], home, small], [[100, 100, 1800, 900], home, small],
      [[560, 220, 800, 600], home, tall], [[-300, -50, 800, 600], home, tall],
    ], points: points.map((point) => [...point, all]) }),
  } });
  assert.equal(result.status, 0, result.stderr);
  const { placed, points: sent } = JSON.parse(result.stdout);
  assert.deepEqual(placed, [[-1280, 100, 800, 600], [-800, 180, 800, 600], [-1280, 100, 1280, 680], [2240, 580, 800, 600], [1920, -400, 800, 600]]);
  // Windows turns these numbers back into pixels this way.
  assert.deepEqual(sent.map(([x, y]) => [Math.floor(x * all[2] / 65536) + all[0], Math.floor(y * all[3] / 65536) + all[1]]), points);
});

test('Talking and moving the mouse never pause a task that only looks', async (t) => {
  const run = desktop();
  // Looking goes on until it is stopped, also when a check fails.
  t.after(() => run.controller.stop('Done'));
  await run.start();
  run.controller.pump = Controller.prototype.pump;
  run.controller.pump();
  // Keys held to talk, and a mouse that moved a moment ago.
  run.controller.userBusy = (looking) => !looking;
  const { request } = run.native;
  run.native.request = async function (method, fields) { return method === 'idle' ? 0 : request.call(this, method, fields); };
  const statuses = [];
  run.controller.on('state', ({ status }) => statuses.push(status));
  assert.ok((await run.tool('observe', {})).frameId);
  await run.tool('find_windows', { query: 'xx' });
  assert.ok(!statuses.some((status) => /pause|waiting for you/i.test(status)), statuses.join());
  assert.ok(!run.session.resting);
  // Clicking still waits until the keys are let go.
  const click = run.tool('observe', {}).then(({ frameId }) => run.tool('click', { frameId, x: 5, y: 5 }));
  await new Promise((done) => setTimeout(done, 400));
  assert.equal(run.actions().length, 0);
  run.controller.userBusy = () => false;
  await click;
  assert.equal(run.actions().length, 1);
});

test('The screen glow starts with the first look and not with talking', async () => {
  const run = desktop();
  await run.start();
  assert.ok(!run.session.seen);
  run.controller.say = () => {};
  await run.tool('say', { text: 'Hello' });
  assert.ok(!run.session.seen, 'Talking does not look at the screen');
  let marks = 0;
  run.controller.on('marks', () => { marks++; });
  await run.tool('find_windows', { query: 'xx' });
  assert.ok(run.session.seen);
  assert.equal(marks, 1);
  run.controller.end(run.session, 'Finished', true);
  assert.equal(marks, 2, 'The end of a task takes the glow away');
});
