const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { AppMaps } = require('../src/app-map.cjs');
const { configFor, runProvider } = require('../src/providers.cjs');
const { once, appsIn } = require('../src/other-ways.cjs');

const bounds = { x: 0, y: 0, width: 1920, height: 1080 };
const box = (name, x, y, more) => ({ kind: 'button', name, x, y, width: 40, height: 30, hidden: false, on: null, ...more });
const field = (name, x, y, more) => box(name, x, y, { kind: 'field', width: 300, value: '', ...more });

// An app of which the test says what it shows (view) and what an input does to it (on).
function desktop({ view, on = () => {}, app = 'App', state = {}, windows = [], settings } = {}) {
  const sent = [], seen = () => ({ foreground: '1', process: 10, own: false, title: 'App', app, here: true, display: 'D', bounds });
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    async request(method, fields = {}) {
      if (method === 'action') {
        const { action } = fields, x = action.x * 1919 / 1000, y = action.y * 1079 / 1000, hit = view(state).findLast((one) => x >= one.x && x <= one.x + one.width && y >= one.y && y <= one.y + one.height);
        sent.push(action.type === 'scroll' ? 'scroll ' + action.vertical + ' over ' + hit?.kind : action.type === 'click' ? 'click ' + hit?.name : action.type + ' ' + (action.text ?? action.keys?.join('+')));
        if (action.type === 'click') state.focus = ['field', 'dropdown'].includes(hit?.kind) ? hit : null;
        on(state, action, hit);
      }
      if (method === 'focused') return state.focus ?? null;
      if (method === 'state') return seen();
      if (method === 'controls' && fields.window) return { ...seen(), foreground: fields.window, app: 'Chat', controls: [box('New message', 10, 10), box('Mute', 60, 10, { on: false }), { ...box('', 90, 10), id: 'x1' }], rest: [] };
      if (method === 'controls') return { ...seen(), controls: view(state), rest: [], text: '' };
      if (method === 'findWindows') return windows;
      if (method === 'peek') return { window: fields.window, title: 'Chat', app: 'Chat', full: '' };
      return method === 'idle' ? 60_000 : method === 'calm' ? { calm: true, changed: true } : method === 'elementAt' || method === 'reveal' ? null : ['apps', 'browsers'].includes(method) ? [] : true;
    },
  });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'never', ...settings }), { display: 'D', pump: async () => {} });
  const session = controller.start('Test', 'Test', 'control');
  const run = (own, steps) => controller.runTool(session, 'run_plan', { steps }, undefined, own).then(({ text }) => text);
  return { controller, state, sent, run: (...steps) => run(false, steps), plain: (...steps) => run(true, steps) };
}

test('a step takes the first of several likely names that is in view', async () => {
  const task = desktop({ view: () => [box('Preferences', 50, 50), box('Delete', 50, 100)] }), began = Date.now();
  assert.deepEqual((await task.run({ do: 'click', target: 'Settings', or: ['Options', 'Preferences'] }, { do: 'wait', target: 'Saved', or: ['Preferences'] })).completed, ['clicked “Preferences”', '“Saved” appeared']);
  assert.ok(Date.now() - began < 2000, 'Nothing had to be waited for');
  assert.deepEqual(task.sent, ['click Preferences']);
});

test('the wrong kind, and a row described twice, are no reason to stop', async () => {
  const view = () => [box('Inbox', 20, 50, { kind: 'item', width: 400 }), box('Inbox', 30, 55, { kind: 'link', width: 60, height: 20 }), box('Billing', 20, 200, { kind: 'link' })], task = desktop({ view });
  assert.deepEqual((await task.run({ do: 'click', target: 'Inbox' }, { do: 'click', target: 'Billing', kind: 'button' })).completed, ['clicked “Inbox”', 'clicked “Billing”']);
  // Two rows with the same name are two things.
  const two = [0, 1].map((i) => ({ item: box('Inbox', 20, 50 + i * 100), score: 100 }));
  assert.equal(once(two).length, 2);
  assert.match((await desktop({ view: () => two.map(({ item }) => item) }).run({ do: 'click', target: 'Inbox' })).stopped, /2 controls match/);
});

test('text for the search goes into the field for it, also one that opens first, and never into another one', async () => {
  const named = desktop({ view: () => [field('What do you want to play?', 50, 50), field('Message to Ann', 50, 900)] });
  assert.equal((await named.run({ do: 'type', target: 'Search', text: 'jazz' })).stopped, undefined);
  assert.deepEqual(named.sent, ['click What do you want to play?', 'type jazz']);
  const opens = desktop({ view: ({ open }) => [box('Search', 50, 50), field('Message to Ann', 50, 900), ...(open ? [field('Type to find', 50, 100)] : [])], on: (state, action, hit) => { if (hit?.name === 'Search') state.open = true; } });
  assert.equal((await opens.run({ do: 'type', target: 'Search', text: 'jazz' })).stopped, undefined);
  assert.deepEqual(opens.sent, ['click Search', 'click Type to find', 'type jazz']);
  const other = desktop({ view: () => [field('Message to Ann', 50, 900)] });
  assert.match((await other.run({ do: 'type', target: 'Search', text: 'jazz' })).stopped, /No field named/);
  assert.deepEqual(other.sent, []);
});

// A list that only describes the ten entries in view.
const list = (names, { search = false } = {}) => ({
  state: { top: 0, filter: '' },
  view: ({ top, filter }) => [...names.filter((name) => name.includes(filter)).slice(top, top + 10).map((name, i) => box(name, 100, 100 + i * 50, { kind: 'item', width: 300 })), ...(search ? [field('Search', 600, 20)] : []), box('Volume', 900, 300, { kind: 'slider' })],
  on: (state, action) => {
    if (action.type === 'scroll') state.top = Math.max(0, Math.min(names.length - 10, state.top - action.vertical));
    if (action.type === 'type') { state.filter += action.text; state.top = 0; }
    if (action.keys?.join() === 'Back') state.filter = '';
  },
});
const people = Array.from({ length: 30 }, (_, i) => 'Person ' + String.fromCharCode(65 + i % 26) + i);

test('a list is scrolled for what is further down, and back when it is not there', async () => {
  const down = desktop(list(people));
  assert.deepEqual((await down.run({ do: 'click', target: people[17] })).completed, ['clicked “' + people[17] + '”']);
  assert.deepEqual(down.sent, ['scroll -6 over item', 'scroll -6 over item', 'click ' + people[17]]);
  const none = desktop(list(people)), { stopped, left } = await none.run({ do: 'click', target: 'Zebra' }, { do: 'type', text: 'hi' }, { do: 'press', keys: ['Tab'] });
  assert.match(stopped, /No control named “Zebra”.*Already tried without success: further down in the list/);
  assert.match(left, /steps 2 to 3 \(type, press\)/);
  assert.equal(none.state.top, 0);
  assert.ok(none.sent.every((one) => /^scroll -?\d+ over item$/.test(one)), none.sent.join());
  // What may be missing, what a person said in plain words, and a user who wants to be asked about everything leave the list alone.
  for (const [settings, go] of [[{}, (task) => task.run({ do: 'click', target: 'Zebra', optional: true })], [{}, (task) => task.plain({ do: 'click', target: 'Zebra' })], [{ approvals: 'always' }, (task) => task.run({ do: 'click', target: 'Zebra' })]]) {
    const task = desktop({ ...list(people), settings });
    await go(task);
    assert.deepEqual(task.sent, []);
  }
});

test('the search of an app finds an entry, and is emptied when it does not', async () => {
  const many = [...people, ...Array.from({ length: 90 }, (_, i) => 'Group ' + i), 'Zebra'], found = desktop(list(many, { search: true }));
  assert.deepEqual((await found.run({ do: 'click', target: 'Zebra' })).completed, ['clicked “Zebra”']);
  assert.deepEqual(found.sent.slice(-3), ['click Search', 'type Zebra', 'click Zebra']);
  const none = desktop(list(many, { search: true }));
  assert.match((await none.run({ do: 'click', target: 'Yak' })).stopped, /the search of the app/);
  assert.equal(none.state.filter, '');
});

test('a place behind a menu is reached when the way was seen before', async () => {
  const task = desktop({ view: ({ open }) => [box('Tools', 50, 50), ...(open ? [box('Export', 50, 100, { kind: 'menu item' })] : [])], on: (state, action, hit) => { if (hit?.name === 'Tools') state.open = true; } });
  task.controller.plan.maps = Object.assign(new AppMaps(path.join(os.tmpdir(), 'never-written-' + process.pid + '.json')), { save() {} });
  await task.run({ do: 'click', target: 'Tools' }, { do: 'wait', target: 'Export' });
  task.state.open = false;
  assert.deepEqual((await task.run({ do: 'click', target: 'Export' })).completed, ['clicked “Export”']);
  assert.deepEqual(task.sent, ['click Tools', 'click Tools', 'click Export']);
});

test('a wait for words that were guessed wrong ends when the next thing has come', async () => {
  const late = (Date.now() + 700), view = () => [box('Old', 5, 5), ...(Date.now() > late ? [box('Reply', 50, 50)] : [])], task = desktop({ view });
  assert.deepEqual((await task.run({ do: 'wait', target: 'Loaded' }, { do: 'click', target: 'Reply' })).completed, ['went on without “Loaded”, because “Reply” appeared', 'clicked “Reply”']);
  // What was there all along says nothing.
  assert.match((await desktop({ view }).run({ do: 'wait', target: 'Loaded', seconds: 4 }, { do: 'click', target: 'Old' })).stopped, /did not appear/);
});

test('apps that a request names are found in it', () => {
  const known = (name) => ['chat', 'visual studio code', 'mail'].includes(name.toLowerCase());
  for (const [text, apps] of [
    ['open Chat and write to Sam', ['Chat']], ['tell Sam on chat that I am late', ['chat']], ['copy it from the Mail app into Visual Studio Code please', ['Mail', 'Visual Studio Code']],
    ['switch over to my mail, then reply', ['mail']], ['let us chat a bit', []], ['mail is slow', []], ['', []],
  ]) assert.deepEqual(appsIn(text, known), apps, text);
});

test('the names in an app that is named but not in front are known before the first plan', async () => {
  const windows = [{ handle: '7', process: 11, title: 'Chat', app: 'Chat', display: 'D', minimized: true }], task = desktop({ view: () => [], windows }), { plan } = task.controller;
  plan.installed = [{ name: 'Chat' }, { name: 'Notes' }];
  plan.listed = Date.now();
  assert.deepEqual(await plan.knownIn('write Sam a message in Chat'), { app: 'Chat', now: true, names: ['button “New message”', 'button “Mute” off'] });
  assert.equal(await plan.knownIn('what a nice day'), null);
  assert.equal(await plan.knownIn('open Notes'), null);
  plan.maps = Object.assign(new AppMaps('never'), { save() {} });
  plan.maps.see({ app: 'Notes', controls: [box('New note', 5, 5), box('Sam', 5, 50, { kind: 'item' })] });
  assert.deepEqual(await plan.knownIn('open Notes'), { app: 'Notes', now: false, names: ['button “New note”'] });
  // A private window, or one that the user left out, is not read.
  task.controller.watcher = { hidden: () => true };
  assert.equal(await plan.knownIn('write Sam a message in Chat'), null);
  assert.deepEqual(task.sent, []);
});

test('the first message to the AI has those names, and a slow app does not hold it up', async () => {
  const first = async (knownIn, prompt = 'open Chat and write to Sam') => {
    let sent = '';
    const plan = { state: async () => ({ title: 'Notes', app: 'notepad' }), read: async () => null, knownIn }, began = Date.now();
    await runProvider({ config: configFor('openai', {}, 'test-key'), session: { mode: 'control' }, prompt, signal: new AbortController().signal, progress: { remaining: 48, effects: [] },
      controller: { message() {}, plan, observe: async () => ({ text: {}, image: 'i' }), runTool: async () => ({ text: { performed: true } }) },
      fetcher: async (_url, { body }) => { sent ||= body; return Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done' }] }] }); } });
    return { sent, time: Date.now() - began };
  };
  assert.match((await first(async () => ({ app: 'Chat', now: true, names: ['button “New message”'] }))).sent, /What “Chat” shows now[^]*button “New message”/);
  assert.match((await first(async () => ({ app: 'Chat', now: false, names: ['button “Mute”'] }))).sent, /when it was used before/);
  const slow = await first(() => new Promise(() => {}));
  assert.ok(slow.time < 2500 && !slow.sent.includes('What “Chat”'), String(slow.time));
  await first(() => assert.fail('A chat needs no names'), 'What is the capital of France?');
});
