const assert = require('node:assert/strict');
const test = require('node:test');
const { Behind } = require('../src/behind.cjs');

// An app with these controls. answer(fields): what it says to each request.
function app({ controls = [], windows, answer = () => ({ offered: true, sent: true, there: true }), idle = () => 60_000, ...more } = {}) {
  const sent = [], list = windows ?? [{ handle: '7', title: 'Budget - Sheets', app: 'sheets' }, { handle: '8', title: 'Chat', app: 'talk', focused: true }];
  const native = { request: async (method, fields = {}) => {
    if (method === 'findWindows') return list;
    if (method === 'controls') return { foreground: fields.window, bounds: { x: 0, y: 0, width: 100, height: 100 }, controls: controls.map((one, i) => ({ kind: 'button', x: i, y: 0, width: 5, height: 5, ...one })), text: fields.text ? 'x'.repeat(13_000) : '' };
    if (method === 'displays') return [{ id: 'd' }];
    if (method === 'idle') return idle();
    sent.push([method, fields]);
    return answer(fields, sent.length, method);
  } };
  const asked = [], behind = new Behind({ native, wait: async () => {}, apps: async () => [{ id: 'sheets!app', name: 'Sheets' }, { id: 'n', name: 'Notepad' }], ...more });
  return { sent, asked, use: (input, ways = {}) => behind.use({}, input, { ask: async (_session, reason) => { asked.push(reason); return ways.yes ?? false; }, ...ways }) };
}

test('without a window it tells which are open, and never the private ones', async () => {
  const { text } = await app({ hidden: ({ app }) => app === 'talk' }).use({});
  assert.deepEqual(text.windows, [{ title: 'Budget - Sheets', app: 'sheets' }]);
  await assert.rejects(app({ hidden: ({ app }) => app === 'talk' }).use({ window: 'Chat' }), /No open window fits/);
});

test('steps go to the app itself and never to the mouse or the window in front', async () => {
  const task = app({ controls: [{ name: 'Recalculate' }, { name: 'Title', kind: 'field' }] });
  const { text } = await task.use({ window: 'budget', steps: [{ do: 'write', name: 'Title', text: 'May' }, { do: 'press', name: 'recalculate' }] });
  assert.deepEqual(text.done, ['wrote into “Title”', 'pressed “Recalculate”']);
  assert.ok(task.sent.every(([method, { window, beside }]) => method === 'operate' && window === '7' && beside === true));
});

test('what sends, buys, or deletes is asked first, and no means no', async () => {
  for (const name of ['Send', 'Delete all', 'Buy now']) {
    const task = app({ controls: [{ name }, { name: 'Next' }] }), { text } = await task.use({ window: 'budget', steps: [{ do: 'press', name }, { do: 'press', name: 'Next' }] });
    assert.equal(task.asked.length, 1, name);
    assert.deepEqual([text.declined, task.sent.length], [true, 0]);
  }
  const fine = app({ controls: [{ name: 'Send' }] });
  assert.equal((await fine.use({ window: 'budget', steps: [{ do: 'press', name: 'Send' }] }, { yes: true })).text.done.length, 1);
  const always = app({ controls: [{ name: 'Next' }] });
  await always.use({ window: 'budget', steps: [{ do: 'press', name: 'Next' }] }, { always: true });
  assert.equal(always.asked.length, 1);
});

test('it stops at the first thing that does not work, and says what was done', async () => {
  const task = app({ controls: [{ name: 'One' }, { name: 'Two' }], answer: ({ name }) => ({ offered: name === 'One', sent: name === 'One' }) });
  const { text } = await task.use({ window: 'budget', steps: [{ do: 'press', name: 'One' }, { do: 'press', name: 'Two' }, { do: 'press', name: 'One' }] });
  assert.deepEqual(text.done, ['pressed “One”']);
  assert.match(text.stopped, /^Step 2 of 3: .*needs_screen/);
  assert.match((await app({ controls: [{ name: 'Copy link' }, { name: 'Copy text' }] }).use({ window: 'budget', steps: [{ do: 'press', name: 'Copy' }] })).text.stopped, /Several things fit|no “Copy”/);
  const lost = app({ controls: [{ name: 'Title', kind: 'field' }], answer: () => ({ offered: true, sent: true, there: false }) });
  assert.match((await lost.use({ window: 'budget', steps: [{ do: 'write', name: 'Title', text: 'a' }] })).text.stopped, /did not stay/);
});

test('it waits while the user is in that very window', async () => {
  const task = app({ controls: [{ name: 'Next' }], answer: (_fields, times) => { if (times < 3) throw new Error('The user is working in this window right now.'); return { offered: true, sent: true }; } });
  assert.equal((await task.use({ window: 'budget', steps: [{ do: 'press', name: 'Next' }] })).text.done.length, 1);
  assert.equal(task.sent.length, 3);
});

test('an app starts behind, and not while somebody types', async () => {
  let asked = 0;
  const task = app({ idle: () => ++asked < 4 ? 100 : 5000, answer: () => ({ window: '7', title: 'Budget - Sheets' }) });
  const { text } = await task.use({ open: 'sheets' });
  assert.equal(asked, 4);
  assert.deepEqual(task.sent[0], ['launchBehind', { app: 'sheets!app' }]);
  assert.equal(text.window, 'Budget - Sheets');
  await assert.rejects(app().use({ open: 'Photoshop' }), /No installed app/);
});

test('a game that is open is not started a second time behind the others', async () => {
  const start = (...found) => { const asked = [], task = app({ idle: () => 5000, answer: () => ({ window: '7', title: 'Budget - Sheets' }), there: async () => found.length > 1 ? found.shift() : found[0] }); return { task, asked, open: (answer) => task.use({ open: 'sheets' }, { ask: async (_session, question) => { asked.push(question); return answer; } }) }; };
  const launched = ({ task }) => task.sent.filter(([method]) => method === 'launchBehind').length, use = { handle: '7', process: 1, title: 'Budget - Sheets' };
  for (const found of [[{ use }], [{ loads: true }, { loads: true }, { use }]]) { const one = start(...found); assert.match((await one.open()).text.done[0], /open already/); assert.equal(launched(one), 0); }
  for (const found of [{ use: { ...use, hidden: true } }, { loads: true }]) { const one = start(found); await assert.rejects(one.open(), /not started again/); assert.equal(launched(one), 0); }
  const no = start({ windowless: true }), yes = start({ windowless: true });
  await assert.rejects(no.open(false), /does not want it started again/);
  await yes.open(true);
  assert.deepEqual([launched(no), launched(yes), no.asked.length], [0, 1, 1]);
});

test('long texts come in parts', async () => {
  const first = (await app().use({ window: 'budget', text: true })).text;
  assert.deepEqual([first.text.length, first.next], [12_000, 12_000]);
  assert.deepEqual([(await app().use({ window: 'budget', from: 12_000 })).text].map(({ text, next }) => [text.length, next]), [[1000, undefined]]);
});
