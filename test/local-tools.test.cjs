const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { rank, score } = require('../src/match.cjs');
const { openingStep, parseCommand } = require('../src/local-commands.cjs');
const { controlRisk, keyRisk, covers } = require('../src/risk.cjs');
const { corrects, parseFollowUp, parseAnswer } = require('../src/wake-phrase.cjs');
const { Controller } = require('../src/controller.cjs');
const { History } = require('../src/history.cjs');

test('Names are matched the way people say them', () => {
  const apps = ['Google Chrome', 'Visual Studio Code', 'Notepad', 'Notepad++ Portable', 'Discord', 'Blackmagic Resolve', 'Paint', 'Paint 3D'].map((name) => ({ name }));
  const first = (query) => rank(query, apps)[0]?.item.name;
  assert.equal(first('chrome'), 'Google Chrome');
  assert.equal(first('VS Code'), 'Visual Studio Code');
  assert.equal(first('note pad'), 'Notepad');
  assert.equal(first('discord'), 'Discord');
  assert.equal(first('dis cord'), 'Discord');
  assert.equal(first('paint'), 'Paint');
  assert.equal(first('resolve'), 'Blackmagic Resolve');
  assert.equal(first('photoshop'), undefined);
  assert.equal(score('save', 'Do not save'), 84);
});

test('A row that runs its parts together is found by what comes first', () => {
  assert.ok(score('Dan', 'DanServer Tag: ABCD, In voice, Playing a long game name') >= 84);
  assert.ok(score('Inbox', 'Inbox12 unread') >= 84);
  assert.equal(score('YouTube', 'YouTube'), 100);
  assert.ok(score('Dan', 'Danish keyboard layout and more settings') < 60);
  assert.ok(score('Dan', 'JordanServer Tag: ABCD') < 60);
});

test('Plain commands for any app, site, or control become steps', () => {
  const cases = {
    'Open Notepad.': [{ do: 'open_app', target: 'Notepad' }],
    'Can you open up the Strange New Thing app please?': [{ do: 'open_app', target: 'Strange New Thing' }],
    'Switch to Notepad': [{ do: 'open_app', target: 'Notepad', new: false }],
    'Open another calculator': [{ do: 'open_app', target: 'calculator', new: true }],
    'Go to example.com': [{ do: 'open_site', target: 'https://example.com' }],
    'open wikipedia dot org and scroll down': [{ do: 'open_site', target: 'https://wikipedia.org' }, { do: 'scroll', amount: -6 }],
    'Search the web for cheap flights to Rome.': [{ do: 'search_web', target: 'cheap flights to Rome' }],
    'google cats & dogs': [{ do: 'open_site', target: 'https://www.google.com/search?q=cats%20%26%20dogs' }],
    'search for blue shoes on Google': [{ do: 'open_site', target: 'https://www.google.com/search?q=blue%20shoes' }],
    'search for blue shoes online': [{ do: 'search_web', target: 'blue shoes' }],
    'In Voice Verification, click Enable Typing and type voice test complete.':
      [{ do: 'open_app', target: 'Voice Verification', new: false }, { do: 'click', target: 'Enable Typing' }, { do: 'type', text: 'voice test complete' }],
    'Open Notepad, then type "Hello, world." and press enter': [{ do: 'open_app', target: 'Notepad' }, { do: 'type', text: 'Hello, world.' }, { do: 'press', keys: ['Return'] }],
    'press control shift t': [{ do: 'press', keys: ['ControlKey', 'ShiftKey', 'T'] }],
    'Um, open up Notepad and type in hi.': [{ do: 'open_app', target: 'Notepad' }, { do: 'type', text: 'hi' }],
    'Open Notepad and write hi': [{ do: 'open_app', target: 'Notepad' }, { do: 'type', text: 'hi' }],
    'open Chrome, open a new tab and go back': [{ do: 'open_app', target: 'Chrome' }, { do: 'press', keys: ['ControlKey', 'T'] }, { do: 'press', keys: ['Menu', 'Left'] }],
    'minimise Discord': [{ do: 'window', change: 'minimize', target: 'Discord' }],
    'close this window': [{ do: 'window', change: 'close' }],
    'scroll down to the bottom': [{ do: 'scroll', to: 'bottom' }],
    'set the volume slider to 40 percent': [{ do: 'set', target: 'volume', amount: 40 }],
    'click the Sign in button': [{ do: 'click', target: 'Sign in', kind: 'button' }],
    'type blue shoes in the search box and press enter': [{ do: 'type', text: 'blue shoes', target: 'search' }, { do: 'press', keys: ['Return'] }],
  };
  for (const [text, steps] of Object.entries(cases)) assert.deepEqual(parseCommand(text), steps, text);
});

test('Anything that needs judgement goes to the model', () => {
  for (const text of [
    'What does this button do?', 'Write a poem about worms', 'type a reply to this email', 'open the second link', 'click it', 'click the cheapest one and buy it',
    'Open Notepad and write a story', 'type rock and roll and open the door', 'find me a good laptop', 'open my latest invoice', 'make the text bigger',
    'Search the web for laptops and tell me the best one', 'type my address',
  ]) assert.equal(parseCommand(text), null, text);
});

test('Risky presses are recognised by their names, ordinary ones are not', () => {
  const button = (name, kind = 'button') => controlRisk({ name, kind })?.kind;
  assert.equal(button('Send'), 'send');
  assert.equal(button('Post reply'), 'send');
  assert.equal(button('Buy now'), 'buy');
  assert.equal(button('Place your order', 'link'), 'buy');
  assert.equal(button('Delete permanently', 'menu item'), 'delete');
  assert.equal(button("Don't Save"), 'delete');
  assert.equal(button('Format'), undefined);
  assert.equal(button('Save'), undefined);
  assert.equal(button('Search'), undefined);
  assert.equal(button('Sent items', 'item'), undefined);
  assert.equal(keyRisk(['Return'], { kind: 'field', name: 'Message #general' }).kind, 'send');
  assert.equal(keyRisk(['Return'], { kind: 'field', name: 'Address and search bar' }), null);
  assert.equal(keyRisk(['ShiftKey', 'Delete']).kind, 'delete');
  assert.ok(covers('Send the email to Sam?', { kind: 'send' }));
  assert.ok(!covers('Open the page?', { kind: 'buy' }));
});

test('Changes can be spoken during a task without the name, and room talk is ignored', () => {
  assert.equal(parseFollowUp('Actually, make it blue instead.').kind, 'command');
  assert.equal(parseFollowUp('No, click the other one').kind, 'command');
  assert.equal(parseFollowUp('Stop.').kind, 'stop');
  for (const text of ['The weather is very nice today.', 'I told him we would be late.', 'Dinner is ready.', 'What time is it?'])
    assert.equal(parseFollowUp(text).kind, 'ignore', text);
  assert.equal(parseAnswer('Yes, allow it.'), true);
  for (const text of ['yeah go for it', 'yep, do it please', 'go ahead and run it', "that's fine", 'of course', 'sounds good, go for it']) assert.equal(parseAnswer(text), true, text);
  for (const text of ['nah', 'nah no need', 'no thanks', 'not now', "don't do it", 'never mind', 'nope, leave it', "I'd rather not"]) assert.equal(parseAnswer(text), false, text);
  for (const text of ['okay', 'sure', 'yes but only the first one', 'go for it with the blue one', 'you can delete the other one', 'do it later', 'no, use the other folder']) assert.equal(parseAnswer(text), null, text);
  assert.equal(parseAnswer('sure', true), true);
  assert.equal(parseAnswer('ok but not yet', true), null);
  assert.equal(parseAnswer('no'), false);
  assert.equal(parseAnswer('open the door'), null);
});

test('A correction is never ignored, also when it is about a person', () => {
  for (const when of ['during', 'done']) {
    for (const text of ['No, I meant the other Sam.', 'That is not him.', 'No, not her, the other one.', 'That’s the wrong person.', 'Hold on, wrong chat.', 'You misheard me.', 'I meant tomorrow at five.', 'No, send it to him instead.']) {
      assert.deepEqual(parseFollowUp(text, undefined, when), { kind: 'command', text }, text);
    }
    // The words alone do not tell, so the AI decides.
    for (const text of ['I said John, not Josh.', 'She is called Anna, with two N’s.', 'It should be in my DMs, not the server.', 'Why did you open her profile?', 'No, Mike.', 'I told him we would be late.'])
      assert.deepEqual(parseFollowUp(text, undefined, when), { kind: 'command', text, unsure: true }, text);
  }
  for (const text of ['Open the door please.', 'I told him we would be late.', 'Hi mom, how are you?']) assert.equal(corrects(text), false, 'While paused this is talk to someone else: ' + text);
});

test('Without an activation term, anything said can be a request', () => {
  const free = (text) => parseFollowUp(text, undefined, '', true);
  assert.deepEqual(free('Open Notepad.'), { kind: 'command', text: 'Open Notepad.' });
  assert.equal(free('What is the weather tomorrow?').unsure, true);
  assert.equal(free('WormDive, what is this?').text, 'what is this?');
  assert.equal(free('Stop.').kind, 'stop');
  assert.equal(free('Can you hear me?').kind, 'command');
  for (const text of ['Thank you.', 'Hm.']) assert.equal(free(text).kind, 'ignore', text);
  assert.equal(parseFollowUp('What is the capital of France?').kind, 'ignore', 'With a name set, it is still needed');
});

test('After a task, a remark about it is a request, whatever the task was', () => {
  for (const text of [
    'You can do better.', 'Hey, you can do better than that.', 'Needs a touch-up', 'Polish it', 'Clean up the edges', 'It looks too plain.', 'The left side is uneven', 'Is that the best you can do?', 'I don’t like it.', 'More detail please',
    'Too formal', 'A bit shorter', 'There’s a typo', 'You left out the milk', 'Wrong tab', 'Not that one', 'Next page', 'Something cheaper', 'A bit louder', 'Next song', 'Full screen', 'On the other screen',
    'Wrong folder', 'Call it groceries', 'Are you sure?', 'Why did you do that?', 'What else?', 'In more detail', 'Get rid of it', 'Nothing happened', 'I liked the first one better', 'You clicked the wrong thing',
  ]) assert.equal(parseFollowUp(text, undefined, 'done').kind, 'command', text);
  for (const text of ['The weather is very nice today.', 'I told him we would be late.', 'Dinner is ready.', 'What time is it?', 'My brother is older than me.', 'I like pizza.', 'Thank you.', 'That’s perfect, thanks.', 'Good job', 'I love it',
    'Got it', 'Do you want pizza tonight?', 'Let’s go to the store', 'She is running late.', 'I have to go.', 'The baby is sleeping.'])
    assert.ok(parseFollowUp(text, undefined, 'done').kind === 'ignore' || parseFollowUp(text, undefined, 'done').unsure, text);
  for (const text of ['The weather is very nice today.', 'Dinner is ready.', 'Thank you.', 'That’s perfect, thanks.', 'Good job', 'I love it', 'Got it', 'Let’s go to the store', 'Mike'])
    assert.equal(parseFollowUp(text, undefined, 'done').kind, 'ignore', text);
  assert.equal(parseFollowUp('That looks too plain').kind, 'ignore', 'Without a task there is nothing to remark on');
});

function desktop({ controls = [], apps = [], windows = [], focused = null, element = null } = {}) {
  const log = [];
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    front: { foreground: '1', process: 10, own: false, title: 'Page', app: 'app', here: true, bounds: { x: 0, y: 0, width: 1001, height: 1001 } },
    async request(method, fields) {
      if (['launch', 'action', 'activate', 'reveal'].includes(method)) log.push([method, fields]);
      switch (method) {
        case 'apps': return apps;
        case 'findWindows': return windows;
        case 'state': return this.front;
        case 'controls': return { ...this.front, controls, text: '' };
        case 'focused': return focused;
        case 'elementAt': return element;
        case 'launch': this.front = { ...this.front, foreground: '2', process: 20, title: 'New' }; return true;
        case 'idle': return 60000;
        default: return true;
      }
    },
  });
  const controller = new Controller(native, { speed: 'fast' });
  controller.display = 'D';
  controller.pump = async () => {};
  controller.activateWindow = async (_target, check, activate) => { await check(); await activate(); };
  const session = controller.start('Test', 'Test', 'control');
  return { controller, session, log, native, plan: (steps) => controller.runTool(session, 'run_plan', { steps }).then(({ text }) => text) };
}
const box = (name, x, y, more) => ({ name, kind: 'button', x, y, width: 100, height: 20, hidden: false, ...more });

test('A plan opens an installed app, finds controls by name, and reports what it did', async () => {
  const run = desktop({ apps: [{ id: 'x!App', name: 'Any App' }], controls: [box('Name', 100, 100, { kind: 'field' }), box('Next', 300, 300)] });
  const result = await run.plan([{ do: 'open_app', target: 'any app' }, { do: 'type', target: 'name', text: 'Sam' }, { do: 'click', target: 'next' }]);
  assert.deepEqual(result, { performed: true, completed: ['opened Any App', 'typed “Sam” in “name”', 'clicked “Next”'] });
  assert.equal(run.log[0][1].app, 'x!App');
  assert.deepEqual(run.log.slice(1).map(([, { action }]) => action.type), ['click', 'type', 'click']);
  assert.equal(run.log.at(-1)[1].action.x, 350);
});

test('Opening an app leaves its open windows alone, and switching to it uses them', async () => {
  const start = (single) => {
    const windows = [{ handle: '7', process: 70, title: 'my notes - Notes', app: 'notes', focused: false }];
    const run = desktop({ apps: [{ id: 'n', name: 'Notes' }], windows });
    const { request } = run.native;
    run.native.request = async function (method, fields) {
      const result = await request.call(this, method, fields);
      if (method === 'launch') {
        const next = 7 + windows.length;
        this.front = { ...this.front, foreground: single ? '7' : String(next), process: single ? 70 : next * 10, title: 'Notes' };
        if (!single) windows.push({ handle: String(next), process: next * 10, title: 'Untitled - Notes', app: 'notes', focused: true });
      }
      if (method === 'activate') this.front = { ...this.front, foreground: fields.window, process: Number(fields.window) * 10 };
      return result;
    };
    return run;
  };
  const kinds = ({ log }) => log.map(([method]) => method);
  const fresh = start();
  assert.deepEqual((await fresh.plan([{ do: 'open_app', target: 'notes' }])).completed, ['opened Notes']);
  assert.equal(fresh.native.front.foreground, '8');
  // A later plan of the same task goes on in the window it opened.
  await fresh.plan([{ do: 'open_app', target: 'notes' }]);
  assert.equal(kinds(fresh).filter((kind) => kind === 'launch').length, 1);
  assert.equal(fresh.native.front.foreground, '8');
  // A later task uses that window too, unless it holds text that new text would run into, or another one is asked for.
  const later = () => { fresh.controller.end(fresh.controller.session, 'Finished'); fresh.session = fresh.controller.start('Test', 'Test', 'control'); };
  const again = (steps) => fresh.controller.runTool(fresh.session, 'run_plan', { steps }).then(({ text }) => text);
  const launches = () => kinds(fresh).filter((kind) => kind === 'launch').length;
  later();
  await again([{ do: 'open_app', target: 'notes' }]);
  assert.deepEqual([launches(), fresh.native.front.foreground], [1, '8']);
  assert.ok(!fresh.controller.plan.mine({ handle: '8', process: 99 }), 'Another process can get the same window number');
  const { request } = fresh.native;
  fresh.native.request = async function (method, fields) {
    return method === 'focused' ? { name: 'Text', kind: 'document' } : method === 'caret' ? 'old text' : request.call(this, method, fields);
  };
  later();
  await again([{ do: 'open_app', target: 'notes' }, { do: 'type', text: 'hi' }]);
  assert.equal(launches(), 2);
  later();
  await again([{ do: 'open_app', target: 'notes', new: true }]);
  assert.equal(launches(), 3);
  const existing = start();
  await existing.plan([{ do: 'open_app', target: 'notes', new: false }]);
  assert.deepEqual([kinds(existing), existing.native.front.foreground], [['activate'], '7']);
  // An app that allows one window is still opened, but nothing is typed into what was there.
  assert.match((await start(true).plan([{ do: 'open_app', target: 'notes' }])).completed[0], /switched to/);
  const typed = start(true);
  assert.match((await typed.plan([{ do: 'open_app', target: 'notes' }, { do: 'type', text: 'hi' }])).stopped, /nothing was typed/);
  assert.ok(!kinds(typed).includes('action'));
});

test('Suggestions over the next field are closed, and nothing is typed while the cursor is elsewhere', async () => {
  const city = box('City', 0, 0, { kind: 'field' }), note = box('Note', 0, 40, { kind: 'field' }), entry = { ...box('Paris', 20, 35, { kind: 'item' }), height: 30 };
  const start = (follows) => {
    const run = desktop({ controls: [city, note] }), ask = run.native.request;
    let held = city, open = true;
    run.native.request = async function (method, fields) {
      if (method === 'focused') return held;
      if (method === 'elementAt') return open ? entry : note;
      const result = await ask.call(this, method, fields);
      if (method === 'action' && fields.action.keys?.[0] === 'Escape') open = false;
      if (method === 'action' && fields.action.type === 'click' && follows && !open) held = note;
      return result;
    };
    return run;
  };
  const good = start(true);
  // The name may come with the word for what it is.
  assert.equal((await good.plan([{ do: 'type', target: 'Note field', text: 'hi' }])).performed, true);
  assert.deepEqual(good.log.map(([, { action }]) => action.type), ['press', 'click', 'type']);
  const stuck = start(false);
  assert.match((await stuck.plan([{ do: 'type', target: 'Note', text: 'hi' }])).stopped, /stayed in “City”.*nothing was typed/);
  assert.ok(!stuck.log.some(([, fields]) => fields.action?.type === 'type'));
});

test('A plan stops instead of guessing', async () => {
  const twins = await desktop({ controls: [box('Open', 0, 0), box('Open', 0, 200)] }).plan([{ do: 'click', target: 'Open' }]);
  assert.equal(twins.performed, false);
  assert.match(twins.stopped, /2 controls match/);
  // Saying what it belongs to, or its number, settles it in the same call.
  const list = () => desktop({ controls: [box('Plan.docx', 0, 200), box('Open', 300, 200), box('Trip.docx', 0, 0), box('Open', 300, 0)] });
  const clicked = async (step) => { const task = list(), result = await task.plan([{ do: 'click', target: 'Open', ...step }]); return result.stopped ?? task.log.find(([kind]) => kind === 'action')[1].action.y; };
  const [top, low] = [await clicked({ which: 1 }), await clicked({ which: 2 })];
  assert.ok(top < low);
  assert.deepEqual([await clicked({ near: 'Trip' }), await clicked({ near: 'Plan.docx' })], [top, low]);
  // A cell of a table is only text.
  const table = desktop({ controls: [box('Edit', 300, 0), box('Edit', 300, 200)] }), ask = table.native.request;
  table.native.request = async function (method, fields) { return method === 'locate' ? { foreground: this.front.foreground, areas: fields.text === 'Leo' ? [{ x: 0, y: 200, width: 40, height: 20 }] : [] } : ask.call(this, method, fields); };
  assert.equal((await table.plan([{ do: 'click', target: 'Edit', near: 'Leo' }])).performed, true);
  assert.equal(table.log.find(([kind]) => kind === 'action')[1].action.y, low);
  for (const wrong of [{ which: 3 }, { near: 'Budget' }]) assert.match(await clicked(wrong), /2 controls match/);
  const apps = await desktop({ apps: [{ id: 'a', name: 'Studio One' }, { id: 'b', name: 'Studio Two' }] }).plan([{ do: 'open_app', target: 'studio' }]);
  assert.match(apps.stopped, /Several apps match/);
  const moved = desktop();
  moved.session.focusedWindow = '9';
  moved.session.focusedProcess = 90;
  assert.match((await moved.plan([{ do: 'type', text: 'secret' }])).stopped, /no keys were sent/);
  assert.equal(moved.log.length, 0);
});

test('A risky press waits for the user even when the model did not ask', async () => {
  const run = desktop({ controls: [box('Send', 0, 0)] });
  run.controller.on('attention', () => setImmediate(() => run.controller.answerReview(run.controller.review.id, false)));
  const denied = await run.plan([{ do: 'click', target: 'Send' }]);
  assert.equal(denied.declined, true);
  assert.equal(run.log.length, 0);
  // One approval from the confirm tool covers one matching press.
  run.session.approval = { reason: 'Send the message to Sam?', until: Date.now() + 1000 };
  assert.equal((await run.plan([{ do: 'click', target: 'Send' }])).performed, true);
  assert.equal((await run.plan([{ do: 'click', target: 'Send' }])).declined, true);
});

test('A click by position lands on what the model named, and says what it hit', async () => {
  const rows = [box('Tickety, Online', 60, 500), box('SamServer Tag: ABC, In voice, Playing a game', 60, 200), box('Samantha', 60, 300), box('Send Message', 700, 900)];
  const click = async (fields, element, name = 'click') => {
    const run = desktop({ controls: rows, element });
    run.session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: run.native.front.bounds };
    const { text } = await run.controller.runTool(run.session, name, { frameId: 'f', ...fields });
    return { text, actions: run.log.map(([, { action }]) => action), log: run.session.log };
  };
  const moved = await click({ x: 100, y: 510, name: 'Sam' }, rows[0]);
  assert.deepEqual([moved.actions[0].x, moved.actions[0].y], [110, 210], 'It was well above the guess');
  assert.match(moved.text.clicked, /^“SamServer Tag/);
  assert.match(moved.log.at(-1), /^clicked “SamServer/);
  assert.ok(!('name' in moved.actions[0]) && !('control' in moved.actions[0]));
  const right = await click({ x: 100, y: 205, name: 'Sam' }, rows[1]);
  assert.deepEqual([right.actions[0].x, right.actions[0].y], [100, 205], 'A click that hits stays where it is');
  const silent = await click({ x: 100, y: 510 }, rows[0]);
  assert.deepEqual([silent.actions[0].y, silent.text.clicked], [510, '“Tickety, Online”'], 'Without a name, the model still learns what it hit');
  const unknown = await click({ x: 400, y: 400, name: 'the red ball' }, null);
  assert.deepEqual([unknown.actions[0].x, unknown.text.clicked], [400, 'something without a name']);
  const steps = await click({ steps: [{ action: 'click', x: 100, y: 510, name: 'Sam' }, { action: 'type', text: 'hi' }] }, rows[0], 'perform_steps');
  assert.equal(steps.actions[0].y, 210);
  assert.equal(steps.actions[1].text, 'hi');
});

test('A click by position on a risky control also waits for the user', async () => {
  const run = desktop({ element: { name: 'Buy now', kind: 'button' } });
  run.controller.on('attention', () => setImmediate(() => run.controller.answerReview(run.controller.review.id, false)));
  run.session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: run.native.front.bounds };
  assert.equal((await run.controller.runTool(run.session, 'click', { frameId: 'f', x: 5, y: 5 })).text.declined, true);
  assert.equal(run.log.length, 0);
});

test('History is saved newest first and can be cleared', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'wormdive-history-'));
  try {
    const history = new History(folder);
    await Promise.all([history.add({ request: 'one' }), history.add({ request: 'two' })]);
    assert.deepEqual((await history.list()).map(({ request }) => request), ['two', 'one']);
    await history.clear();
    assert.deepEqual(await history.list(), []);
  } finally { await rm(folder, { recursive: true }); }
});

test('Hosted web search is offered, counted, and dropped when an account does not allow it', async () => {
  const { runProvider, configFor } = require('../src/providers.cjs');
  const bodies = [];
  const progress = { remaining: 5, effects: [] };
  const replies = [
    () => Response.json({ error: { message: 'Tool web_search is not supported for this model.' } }, { status: 400 }),
    () => Response.json({ output: [{ type: 'web_search_call', id: 'w' }, { type: 'message', content: [{ type: 'output_text', text: 'Answer' }] }] }),
  ];
  const answer = await runProvider({
    config: { ...configFor('openai', {}, 'test-key'), webSearch: true }, session: { mode: 'guide' }, prompt: 'Q', signal: new AbortController().signal, progress,
    controller: { message() {}, observe: async () => ({ text: { frameId: 'f' }, image: 'i' }) },
    fetcher: async (_url, { body }) => { bodies.push(JSON.parse(body)); return replies[bodies.length - 1](); },
  });
  assert.equal(answer, 'Answer');
  assert.ok(bodies[0].tools.some(({ type }) => type === 'web_search'));
  assert.ok(!bodies[1].tools.some(({ type }) => type === 'web_search'));
  assert.equal(progress.searches, 1);
});

test('Only opening an app or site may start before the sentence ends', () => {
  assert.deepEqual(openingStep('open Notepad'), { do: 'open_app', target: 'Notepad' });
  assert.deepEqual(openingStep('Um, open Chrome and find me a good laptop'), { do: 'open_app', target: 'Chrome' });
  for (const text of ['type hello', 'close Notepad', 'click Send', 'open it', 'delete the file', 'open', 'what is open?']) assert.equal(openingStep(text), null, text);
});

// An app that asks about unsaved changes when it is closed, in its own dialog.
function unsavedApp(buttons = ['Save', 'Don’t save', 'Cancel']) {
  const run = desktop({ windows: [{ handle: '1', process: 10, title: 'Untitled - Sketch', app: 'sketch', display: 'D' }] });
  const { native } = run, request = native.request.bind(native), seen = { closes: 0, clicked: [] };
  let open = true, asking = false;
  native.request = async (method, fields) => {
    const windows = [...(asking ? [{ handle: '3', process: 10, title: 'Sketch', app: 'sketch', display: 'D', owner: '1' }] : []), ...(open ? [{ handle: '1', process: 10, title: 'Untitled - Sketch', app: 'sketch', display: 'D' }] : [])];
    if (method === 'findWindows') return windows;
    if (method === 'state') return { ...native.front, foreground: asking ? '3' : open ? '1' : '9', process: open ? 10 : 90, title: asking ? 'Sketch' : 'Untitled - Sketch' };
    if (method === 'controls') return { ...native.front, foreground: asking ? '3' : '1', controls: asking ? buttons.map((name, index) => box(name, 100 + index * 200, 100)) : [], text: asking ? 'Do you want to save changes to Untitled?' : '' };
    if (method === 'window' && fields.change === 'close') { seen.closes++; asking = true; return true; }
    if (method === 'action' && fields.action.type === 'click') {
      const name = buttons[Math.floor((fields.action.x - 100) / 200)];
      seen.clicked.push(name);
      asking = false;
      if (!/cancel/i.test(name)) open = false;
      return true;
    }
    return request(method, fields);
  };
  // Nobody answers the card in time.
  run.controller.askReview = async (_session, _reason, _signal, { choices } = {}) => { assert.ok(choices); return null; };
  return { ...run, seen };
}

test('Closing an app with unsaved work asks the user, and then does what they say', async () => {
  const asked = unsavedApp(), close = [{ do: 'window', change: 'close', target: 'Sketch' }];
  const first = await asked.plan(close);
  assert.match(first.question, /aren’t saved/);
  assert.equal(first.completed.length, 0, 'It is not reported as closed');
  assert.match((await asked.plan(close)).question, /aren’t saved/, 'Asking again does not close the question itself');
  assert.deepEqual([asked.seen.closes, asked.seen.clicked], [1, []]);
  asked.session.request = 'close Sketch\ndon’t save';
  assert.deepEqual((await asked.plan([{ do: 'unsaved', text: 'discard' }])).completed, ['closed “Untitled - Sketch”']);
  assert.deepEqual(asked.seen.clicked, ['Don’t save']);

  const direct = unsavedApp(['Yes', 'No', 'Cancel']);
  direct.session.request = 'close Sketch without saving';
  assert.deepEqual((await direct.plan([{ ...close[0], unsaved: 'discard' }])).completed, ['closed “Untitled - Sketch”']);
  assert.deepEqual(direct.seen.clicked, ['No']);

  const saved = unsavedApp();
  assert.deepEqual((await saved.plan([{ ...close[0], unsaved: 'save' }])).completed, ['saved and closed “Untitled - Sketch”']);

  const planned = unsavedApp();
  planned.controller.askReview = async () => true;
  assert.deepEqual((await planned.plan([close[0], { do: 'click', target: 'Don’t save' }])).completed, ['asked “Untitled - Sketch” to close', 'clicked “Don’t save”']);

  // The AI chose to throw work away. The user did not say so, and has to allow it.
  const risky = unsavedApp();
  risky.session.request = 'close Sketch';
  risky.controller.askReview = async (_session, reason) => { assert.match(reason, /Don’t save/); return false; };
  assert.ok((await risky.plan([{ ...close[0], unsaved: 'discard' }])).declined);
  assert.deepEqual(risky.seen.clicked, []);
});

test('Closing, undoing, and other everyday commands are understood however they are said', () => {
  const close = (more) => [{ do: 'window', change: 'close', target: 'paint', ...more }];
  for (const text of ['close paint', 'close out of paint', 'exit out of paint', 'close down paint', 'shut paint', 'can you close paint please']) assert.deepEqual(parseCommand(text), close(), text);
  for (const text of ['close paint without saving', 'close paint and don’t save', 'close paint and discard the changes']) assert.deepEqual(parseCommand(text), close({ unsaved: 'discard' }), text);
  assert.deepEqual(parseCommand('close paint and save it'), close({ unsaved: 'save' }));
  assert.deepEqual(parseCommand('don’t save'), [{ do: 'unsaved', text: 'discard' }]);
  for (const text of ['undo', 'undo that', 'undo the last thing', 'take that back', 'revert that']) assert.deepEqual(parseCommand(text), [{ do: 'undo' }], text);
  for (const text of ['step back', 'go back a step', 'control Z', 'undo the last step']) assert.deepEqual(parseCommand(text), [{ do: 'undo', amount: 1 }], text);
  for (const text of ['undo three times', 'go back 3 steps', 'undo the last 3 changes']) assert.deepEqual(parseCommand(text), [{ do: 'undo', amount: 3 }], text);
  assert.deepEqual(parseCommand('set the volume to 40%'), [{ do: 'pc', target: 'volume', amount: 40 }]);
  assert.deepEqual(parseCommand('close the YouTube tab'), [{ do: 'click', target: 'YouTube', kind: 'tab' }, { do: 'press', keys: ['ControlKey', 'W'] }]);
  assert.deepEqual(parseCommand('go to the YouTube tab'), [{ do: 'click', target: 'YouTube', kind: 'tab' }]);
  assert.equal(parseCommand('open example.com in a new tab')[0].do, 'open_site');
  assert.deepEqual(parseCommand('right click Budget'), [{ do: 'click', target: 'Budget', button: 'right' }]);
  for (const text of ['shut down', 'end the meeting', 'undo everything', 'close the other tab', 'close all other tabs', 'open YouTube in a new tab']) assert.equal(parseCommand(text), null, text);
  for (const text of ['exit out of paint', 'control Z', 'full screen', 'volume up']) assert.equal(parseFollowUp(text).kind, 'command', text);
});

test('Undo is pressed as often as asked', async () => {
  const run = desktop();
  assert.deepEqual((await run.plan([{ do: 'undo', amount: 3 }])).completed, ['undid the last 3 changes']);
  assert.equal(run.log.filter(([method, { action }]) => method === 'action' && action.keys?.join() === 'ControlKey,Z').length, 3);
});

test('Small talk fits the request, varies, and can be turned off', () => {
  const { startWords, endWords, wanted } = require('../src/small-talk.cjs');
  assert.match(startWords('what time is it in Tokyo', false, () => 0), /Let me check/);
  assert.match(startWords('draw a fox', false, () => 0), /give me a moment/);
  assert.match(startWords('the ears are too big', true, () => 0), /fix that/);
  const said = Array.from({ length: 30 }, () => endWords());
  assert.ok(said.every((text, index) => text !== said[index - 1]), 'Never the same twice in a row');
  assert.ok(wanted('- Call me Sam') && !wanted('- No small talk') && !wanted('- Be brief'));
});
