const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { matches, shows, listed } = require('../src/picture-words.cjs');

// A line as the helper reads it: words with their place, each letter ten wide and twenty high. gap: between two words.
function line(text, x, y, { gap = 10, times = 1 } = {}) {
  let at = x;
  const words = text.split(' ').map((word) => { const entry = { text: word, x: at, y, width: word.length * 10, height: 20 }; at += entry.width + gap; return entry; });
  return { text, times, x, y, width: at - gap - x, height: 20, words };
}
const BOUNDS = { x: 0, y: 0, width: 1001, height: 1001 }, INSIDE = { x: 100, y: 100, width: 800, height: 600 };
const titleBar = ['Minimize', 'Maximize', 'Close'].map((name, i) => ({ name, kind: 'button', x: 800 + i * 30, y: 75, width: 28, height: 20, hidden: false }));

// lines: what the picture says, or a function that is asked at each look.
function desktop(t, { lines = [], controls = titleBar, text = '', hidden = null, approvals, title = 'Ember Run', app = 'game' } = {}) {
  const log = [], looks = [];
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    front: { foreground: '5', process: 10, own: false, title, app, here: true, bounds: BOUNDS },
    async request(method, fields) {
      if (method === 'action') log.push(fields.action);
      switch (method) {
        case 'findWindows': return [{ handle: '5', process: 10, title, app, area: INSIDE }];
        case 'state': return this.front;
        case 'controls': return { ...this.front, controls, text: fields.text ? text : '' };
        case 'peek': return { title, app, full: '' };
        case 'focused': case 'elementAt': return null;
        case 'locate': return { foreground: '5', areas: [] };
        case 'idle': return 60000;
        case 'view': {
          assert.equal(fields.window, '5');
          looks.push(fields);
          if (!fields.read) return { inside: INSIDE, words: [] };
          const all = typeof lines === 'function' ? lines(looks.filter(({ read }) => read).length, fields) : lines, { area } = fields;
          const x = INSIDE.x + (area?.x ?? 0) * INSIDE.width, y = INSIDE.y + (area?.y ?? 0) * INSIDE.height;
          return { inside: INSIDE, words: all.filter((entry) => !area || entry.x + entry.width > x && entry.x < x + area.width * INSIDE.width && entry.y >= y && entry.y < y + area.height * INSIDE.height) };
        }
        default: return true;
      }
    },
  });
  const controller = new Controller(native, { speed: 'fast', ...(approvals && { approvals }) });
  controller.display = 'D';
  controller.pump = async () => {};
  if (hidden) controller.watcher = { hidden };
  const session = controller.start('Test', 'Test', 'control');
  t.after(() => controller.stop());
  return { controller, session, log, looks, plan: (steps) => controller.runTool(session, 'run_plan', { steps }).then(({ text: result }) => result), tool: (name, input) => controller.runTool(session, name, input).then(({ text: result }) => result) };
}
const decline = (run, asked = []) => run.controller.on('attention', () => setImmediate(() => { asked.push(run.controller.review.reason); run.controller.answerReview(run.controller.review.id, false); }));

test('Read words are matched by place, with their usual mistakes but never with another number', () => {
  const found = (target, ...lines) => matches(target, lines).map(({ name, x }) => [name, x]);
  assert.deepEqual(found('start game', line('Start game', 200, 200), line('5tart game', 201, 199), line('Quit', 200, 300)), [['Start game', 200]], 'Two ways of reading one place are one match');
  assert.equal(found('start', line('Start', 200, 200), line('Start', 200, 300)).length, 2);
  assert.deepEqual(found('Continue', line('Contlnue', 200, 200)), [['Contlnue', 200]]);
  assert.deepEqual(found('Slot 1', line('Slot 7', 200, 200)), []);
  assert.deepEqual(found('Slot 5', line('Slot S', 200, 200)), []);
  assert.deepEqual(found('Start', line('Press Start to begin the long journey', 200, 200)), [], 'A sentence that mentions it is no button');
  // Buttons side by side come as one line. The click has to land on the right one.
  const row = line('Delete Cancel Save', 200, 200, { gap: 60 });
  assert.deepEqual(found('Cancel', row), [['Cancel', 320]]);
  assert.deepEqual(found('level up', line('LEVEL UP', 200, 200, { gap: 60 })), [['LEVEL UP', 200]]);
  assert.ok(shows([line('Wave 3 complete', 200, 200)], 'wave 3 complete'));
  assert.ok(!shows([line('Wave 3 complete', 200, 200)], 'wave 4 complete'));
});

test('What is told about a picture has every place once, and no patterns', () => {
  const words = [line('St4rt g@me', 200, 200), line('Start game', 200, 200, { times: 3 }), line('Score 120', 600, 200), line('-~=| /', 300, 400), line('Quit', 200, 300)];
  assert.deepEqual(listed(words).map(({ name }) => name), ['Start game', 'Score 120', 'Quit']);
});

test('An app that describes nothing is clicked by the words in its picture', async (t) => {
  const run = desktop(t, { lines: [line('Start game', 300, 300), line('Quit', 300, 400)] });
  const result = await run.plan([{ do: 'click', target: 'start game' }]);
  assert.deepEqual(result.completed, ['clicked “Start game”']);
  assert.deepEqual(run.log.map(({ type, x, y, named }) => [type, x, y, named]), [['click', 350, 310, true]]);
  assert.ok(run.looks.some(({ area }) => area), 'The place is read again before the click');
});

test('Nothing is clicked when it is not clear, gone again, or not there', async (t) => {
  const twins = desktop(t, { lines: [line('Open', 300, 300), line('Open', 300, 400)] });
  assert.match((await twins.plan([{ do: 'click', target: 'Open' }])).stopped, /2 places in the picture read like “Open”/);
  assert.equal(twins.log.length, 0);
  assert.equal((await twins.plan([{ do: 'click', target: 'Open', which: 2 }])).performed, true);
  assert.equal(twins.log[0].y, 410);
  const gone = desktop(t, { lines: (_, { area }) => area ? [] : [line('Start game', 300, 300)] });
  gone.controller.plan.find = ((find) => function (session, target, options, signal) { return find.call(this, session, target, { ...options, seconds: 1 }, signal); })(gone.controller.plan.find);
  assert.equal((await gone.plan([{ do: 'click', target: 'Start game' }])).performed, false);
  assert.equal(gone.log.length, 0);
  const other = desktop(t, { lines: [line('Quit', 300, 300)] });
  other.controller.plan.find = gone.controller.plan.find;
  assert.match((await other.plan([{ do: 'click', target: 'Start game' }])).stopped, /does not describe its controls\. Words read in its picture: “Quit”/);
});

test('What is hard to read is read more closely, and only when it is missing', async (t) => {
  const easy = desktop(t, { lines: [line('Start game', 300, 300)] });
  await easy.plan([{ do: 'click', target: 'Start game' }]);
  assert.ok(easy.looks.every(({ read }) => read !== 'deep'));
  const hard = desktop(t, { lines: (_, { read }) => [line('Quit', 300, 400), ...(read === 'deep' ? [line('OK', 300, 300)] : [])] });
  assert.deepEqual((await hard.plan([{ do: 'click', target: 'OK' }])).completed, ['clicked “OK”']);
  assert.deepEqual(hard.log.map(({ y }) => y), [310]);
});

test('A button that an app draws beside what it describes is clicked, and its plain text is not', async (t) => {
  const button = { name: 'Next', kind: 'button', x: 300, y: 500, width: 100, height: 20, hidden: false };
  const run = (text) => {
    const made = desktop(t, { controls: [...titleBar, button], text, lines: [line('Other ways', 300, 300)] }), { find } = made.controller.plan;
    made.controller.plan.find = function (session, target, options, signal) { return find.call(this, session, target, { ...options, seconds: 1 }, signal); };
    return made;
  };
  const drawn = run('Next');
  assert.deepEqual((await drawn.plan([{ do: 'click', target: 'Other ways' }])).completed, ['clicked “Other ways”']);
  const said = run('There are other ways to do this');
  assert.match((await said.plan([{ do: 'click', target: 'Other ways' }])).stopped, /No control named/);
  assert.equal(said.log.length, 0);
});

test('A click that nothing heard is made once more, but never for what sends or buys, or in a picture that moves', async (t) => {
  for (const [word, change, clicks] of [['Start', () => 'same', 2], ['Start', (count) => String(count), 1], ['Buy now', () => 'same', 1]]) {
    const run = desktop(t, { lines: [line(word, 300, 300)], approvals: 'never' }), { request } = run.controller.native;
    let count = 0;
    run.controller.native.request = async (method, fields) => { const answer = await request.call(run.controller.native, method, fields); return method === 'view' ? { ...answer, sign: change(count++) } : answer; };
    await run.plan([{ do: 'click', target: word }]);
    assert.equal(run.log.length, clicks, word + clicks);
  }
});

test('A risky word in a picture waits for the user like a button with that name', async (t) => {
  for (const [target, ...lines] of [['Buy now', line('Buy now', 300, 300)], ['Send', line('Send', 300, 300)], ['Delete', line('De1ete', 300, 300)], ['Save', line("Don't Save", 300, 300)], ['Delete', line('Delete Cancel', 300, 300, { gap: 60 })],
    // One way of reading saw it, another one did not.
    ['Pay 5', line('Pay 5', 300, 300), line('Pqy 5', 300, 300)]]) {
    const run = desktop(t, { lines }), asked = [];
    decline(run, asked);
    const result = await run.plan([{ do: 'click', target }]);
    assert.equal(result.declined, true, target);
    assert.equal(asked.length, 1);
    assert.match(asked[0], /which may/);
    assert.equal(run.log.length, 0, target);
  }
  const always = desktop(t, { lines: [line('Start', 300, 300)], approvals: 'always' }), asked = [];
  decline(always, asked);
  assert.equal((await always.plan([{ do: 'click', target: 'Start' }])).declined, true);
  assert.deepEqual([asked, always.log.length], [['Click “Start”?'], 0]);
});

test('Private windows and apps with secrets are never read from their picture', async (t) => {
  const run = desktop(t, { lines: [line('Start game', 300, 300)], hidden: ({ app }) => app === 'game' });
  assert.equal((await run.tool('read_controls', {})).note, undefined);
  assert.equal(run.looks.length, 0);
});

test('Apps that describe themselves are never read from their picture', async (t) => {
  const button = { name: 'Next', kind: 'button', x: 300, y: 300, width: 100, height: 20, hidden: false };
  for (const more of [{ controls: [...titleBar, button] }, { text: 'Some words' }, { controls: Array.from({ length: 9 }, (_, i) => ({ ...button, name: 'Tool ' + i, y: 300 + i * 30 })) }]) {
    const run = desktop(t, { lines: [line('Start game', 300, 300)], ...more });
    await run.tool('read_controls', { includeText: true });
    assert.equal((await run.plan([{ do: 'wait', target: 'Start game', seconds: 1 }])).performed, false);
    assert.ok(run.looks.every(({ read }) => !read), 'At most the place of the window was asked for');
  }
});

test('A canvas inside of an app that describes the rest is read alone', async (t) => {
  const tools = Array.from({ length: 9 }, (_, i) => ({ name: 'Tool ' + i, kind: 'button', x: 110 + i * 40, y: 110, width: 30, height: 20, hidden: false }));
  const run = desktop(t, { controls: [...tools, { name: 'Scan', kind: 'document', x: 100, y: 150, width: 800, height: 550, hidden: false }], lines: [line('Tool 1', 150, 110), line('Invoice 77', 300, 300)] });
  const { controls } = await run.tool('read_controls', {});
  assert.deepEqual(controls.filter((entry) => entry.startsWith('words')), ['words “Invoice 77” 350,310']);
  assert.ok(controls.some((entry) => entry.includes('Tool 3')), 'The controls that the app names stay in the answer');
});

test('Waiting, conditions, and reading work with the words in the picture', async (t) => {
  let shown = false;
  const run = desktop(t, { lines: () => shown ? [line('Victory', 300, 300), line('Continue', 300, 400)] : [line('Fight', 300, 300)] });
  setTimeout(() => { shown = true; }, 1500);
  const result = await run.plan([{ do: 'wait', target: 'Victory', seconds: 8 }, { do: 'press', keys: ['Return'], unless: 'Victory' }, { do: 'click', target: 'Continue', if: 'victory' }]);
  assert.equal(result.performed, true, result.stopped);
  assert.deepEqual(run.log.map(({ type }) => type), ['click']);
  const read = await run.tool('read_controls', {});
  assert.ok(read.controls.includes('words “Victory” 335,310'));
  assert.match(read.note, /read from its picture/);
  assert.deepEqual((await run.tool('read_controls', { find: 'victory' })).found, ['Victory\nContinue']);
});

test('A mark goes on words in the picture and follows them', async (t) => {
  let y = 300;
  const run = desktop(t, { lines: () => [line('Quest log', 300, y)] });
  assert.equal((await run.tool('highlight', { items: [{ text: 'quest log' }] })).performed, true);
  const [mark] = run.controller.markings;
  assert.deepEqual([mark.found, mark.shape, Math.round(mark.y)], ['picture', 'box', 300]);
  y = 450;
  const moved = await run.controller.plan.locate(mark.follow, { known: mark, seen: run.controller.native.front });
  assert.equal(Math.round(moved.y), 450);
});
