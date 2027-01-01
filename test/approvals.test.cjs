const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { parseChoice } = require('../src/wake-phrase.cjs');

const box = (name, x, y, more) => ({ name, kind: 'button', x, y, width: 100, height: 20, hidden: false, ...more });
const SAVING = ['Save', 'Don’t save', 'Cancel'];

// A desktop that is not there. reply answers each question: true, false, one of its choices, or null for no answer in time.
function desktop({ approvals = 'important', source = 'Test', controls = [], element = null, focused = null, reply = () => false } = {}) {
  const log = [], asked = [];
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    front: { foreground: '1', process: 10, own: false, title: 'Page', app: 'app', here: true, bounds: { x: 0, y: 0, width: 1001, height: 1001 } },
    async request(method, fields) {
      if (method === 'action') log.push(fields.action);
      switch (method) {
        case 'apps': case 'findWindows': return [];
        case 'state': return this.front;
        case 'controls': return { ...this.front, controls, text: '' };
        case 'focused': return focused;
        case 'elementAt': return element;
        case 'idle': return 60000;
        default: return true;
      }
    },
  });
  const controller = new Controller(native, { speed: 'fast', approvals });
  controller.display = 'D';
  controller.pump = async () => {};
  controller.activateWindow = async (_target, check, activate) => { await check(); await activate(); };
  controller.on('attention', () => {
    const { id, reason, choices, area } = controller.review;
    asked.push({ reason, choices, area });
    const answer = reply(controller.review);
    setImmediate(() => typeof answer === 'string' ? controller.answerReview(id, true, answer) : controller.answerReview(id, !!answer));
  });
  const session = controller.start(source, 'Test', 'control');
  const tool = (name, input) => controller.runTool(session, name, input).then(({ text }) => text);
  const click = () => {
    session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: native.front.bounds };
    return tool('click', { frameId: 'f', x: 500, y: 500 });
  };
  return { controller, session, native, log, asked, tool, click, plan: (steps) => tool('run_plan', { steps }) };
}

// An app that asks about unsaved changes when it is closed, in its own dialog.
function unsavedApp({ buttons = SAVING, ...options } = {}) {
  const run = desktop(options);
  const { native } = run, request = native.request.bind(native), clicked = [];
  let open = true, asking = false;
  const main = { handle: '1', process: 10, title: 'Untitled - Sketch', app: 'sketch', display: 'D' };
  const dialog = { ...main, handle: '3', title: 'Sketch', owner: '1', area: { x: 80, y: 60, width: 700, height: 200 } };
  native.request = async (method, fields) => {
    if (method === 'findWindows') return [...(asking ? [dialog] : []), ...(open ? [main] : [])];
    if (method === 'state') return { ...native.front, foreground: asking ? '3' : open ? '1' : '9', process: open ? 10 : 90, title: asking ? 'Sketch' : main.title };
    if (method === 'controls') return {
      ...native.front, foreground: asking ? '3' : open ? '1' : '9', text: asking ? 'Do you want to save changes to Untitled?' : '',
      controls: asking ? buttons.map((name, index) => box(name, 100 + index * 200, 100)) : [box('Delete', 100, 500)],
    };
    if (method === 'window' && fields.change === 'close') { asking = true; return true; }
    if (method === 'action' && fields.action.type === 'click' && asking) {
      const name = buttons[Math.floor((fields.action.x - 100) / 200)];
      clicked.push(name);
      asking = false;
      if (!/cancel/i.test(name)) open = false;
      return true;
    }
    return request(method, fields);
  };
  return { ...run, clicked, isOpen: () => open, close: (more) => run.plan([{ do: 'window', change: 'close', target: 'Sketch', ...more }]) };
}

test('Full access presses send, buy, and delete buttons without a question', async () => {
  for (const name of ['Send', 'Buy now', 'Delete']) {
    const planned = desktop({ approvals: 'never', controls: [box(name, 300, 300)] });
    assert.equal((await planned.plan([{ do: 'click', target: name }])).performed, true, name);
    const placed = desktop({ approvals: 'never', element: box(name, 450, 490) });
    assert.equal((await placed.click()).performed, true, name);
    for (const { asked, log } of [planned, placed]) assert.deepEqual([asked, log.length], [[], 1], name);
  }
  const plain = desktop({ approvals: 'never' });
  assert.deepEqual(await plain.tool('confirm', { reason: 'Send it?' }), { approved: true });
  assert.equal(plain.asked.length, 0);
});

test('Full access still asks before unsaved work is thrown away', async () => {
  for (const name of ['Don’t save', "Don't Save", 'Discard', 'Discard changes']) {
    const run = desktop({ approvals: 'never', controls: [box(name, 300, 300)] });
    assert.equal((await run.plan([{ do: 'click', target: name }])).declined, true, name);
    assert.deepEqual([run.asked.length, run.log.length], [1, 0], name);
  }
});

test('Work is not thrown away when only the AI chose it, whatever the button is called', async () => {
  for (const buttons of [SAVING, ['Yes', 'No', 'Cancel'], ['Save', 'Do not save', 'Cancel'], ['Save', 'Close without saving', 'Cancel'], ['Save', 'Discard all changes', 'Cancel']]) {
    for (const approvals of ['never', 'important']) {
      const run = unsavedApp({ buttons, approvals });
      run.session.request = 'close Sketch';
      const result = await run.close({ unsaved: 'discard' });
      assert.deepEqual([run.asked.length, run.clicked, result.declined], [1, [], true], buttons[1] + ' with ' + approvals);
    }
  }
});

test('Full access still asks questions with choices', async () => {
  const run = desktop({ approvals: 'never', reply: () => 'Blue' });
  assert.deepEqual(await run.tool('confirm', { reason: 'Which color?', choices: ['Red', 'Blue'] }), { approved: true, answer: 'Blue' });
  assert.deepEqual(run.asked[0].choices, ['Red', 'Blue']);
});

test('Another program never has full access', async () => {
  const run = desktop({ approvals: 'never', source: 'MCP client', controls: [box('Send', 300, 300), box('Next', 300, 400)] });
  assert.equal((await run.plan([{ do: 'click', target: 'Send' }])).declined, true);
  assert.deepEqual(await run.tool('confirm', { reason: 'Send it?' }), { approved: false });
  assert.deepEqual([run.asked.length, run.log.length], [2, 0]);
  assert.equal((await run.plan([{ do: 'click', target: 'Next' }])).performed, true, 'A harmless click is not asked about');
  assert.equal(run.asked.length, 2);
});

test('Ask when important asks at the control, and only for a risky click', async () => {
  const send = box('Send', 300, 300), run = desktop({ controls: [send, box('Next', 300, 400)], reply: () => true });
  assert.equal((await run.plan([{ do: 'click', target: 'Next' }])).performed, true);
  assert.equal(run.asked.length, 0);
  assert.equal((await run.plan([{ do: 'click', target: 'Send' }])).performed, true);
  assert.equal(run.asked.length, 1);
  assert.match(run.asked[0].reason, /“Send”.*send or publish/);
  const { x, y, width, height } = run.asked[0].area;
  assert.deepEqual({ x, y, width, height }, { x: 300, y: 300, width: 100, height: 20 });

  const placed = desktop({ element: box('Buy now', 450, 490) });
  assert.equal((await placed.click()).declined, true);
  assert.deepEqual([placed.asked[0].area.x, placed.asked[0].area.width, placed.log.length], [450, 100, 0]);
  // A control without a place is asked about where the click goes.
  const bare = desktop({ element: { name: 'Buy now', kind: 'button' } });
  await bare.click();
  assert.deepEqual(bare.asked[0].area, { x: 478.5, y: 478.5, width: 44, height: 44 });
});

test('A question is shown until it is answered, and an old answer changes nothing', async () => {
  const { controller, session } = desktop();
  controller.removeAllListeners('attention');
  const answer = controller.askReview(session, 'Send it?', undefined, { area: box('Send', 300, 300) });
  const { review } = controller.snapshot();
  assert.deepEqual([review.reason, review.placed], ['Send it?', true]);
  assert.throws(() => controller.askReview(session, 'Another?'), /still pending/);
  controller.answerReview('an older question', true);
  assert.equal(controller.snapshot().review.id, review.id);
  controller.answerReview(review.id, true);
  assert.equal(await answer, true);
  assert.equal(controller.snapshot().review, null);
  const ended = controller.askReview(session, 'Send it?');
  controller.stop();
  assert.equal(await ended, false, 'Stopping is a no');
});

test('Always ask asks once for each step of a plan, and not for waiting', async () => {
  const run = desktop({ approvals: 'always', controls: [box('Name', 100, 100, { kind: 'field' }), box('Next', 300, 300), box('Send', 300, 400)], reply: () => true });
  const result = await run.plan([{ do: 'wait', seconds: 1 }, { do: 'type', target: 'Name', text: 'Sam' }, { do: 'press', keys: ['Tab'], count: 3 }, { do: 'click', target: 'Next' }, { do: 'click', target: 'Send' }]);
  assert.equal(result.performed, true);
  assert.equal(result.completed.length, 5);
  assert.deepEqual(run.asked.map(({ reason }) => reason).slice(0, 4), ['Type “Sam” in “Name”?', 'Press Tab?', 'Click “Next”?', 'This will press “Send”, which may send or publish. This cannot be undone. Allow it?']);
  assert.equal(run.asked.length, 4);
  assert.equal(run.asked[2].area.x, 300);
});

test('Always ask asks once for a step that also sends', async () => {
  const run = desktop({ approvals: 'always', focused: box('Message #general', 100, 800, { kind: 'field' }), reply: () => true });
  assert.equal((await run.plan([{ do: 'press', keys: ['Return'] }])).performed, true);
  assert.deepEqual([run.asked.length, run.log.length], [1, 1], run.asked.map(({ reason }) => reason).join(' | '));
});

test('Always ask asks once for each click by position', async () => {
  const run = desktop({ approvals: 'always', element: box('Next', 450, 490), reply: () => true });
  assert.equal((await run.click()).performed, true);
  assert.equal((await run.click()).performed, true);
  assert.deepEqual(run.asked.map(({ reason }) => reason), ['Click “Next”?', 'Click “Next”?']);
  assert.equal(run.log.length, 2);
});

test('With always ask, a no stops the plan', async () => {
  const controls = [box('Next', 300, 300)];
  const later = desktop({ approvals: 'always', controls, reply: ({ reason }) => !/Press/.test(reason) });
  const result = await later.plan([{ do: 'click', target: 'Next' }, { do: 'press', keys: ['Tab'] }, { do: 'click', target: 'Next' }]);
  assert.deepEqual([result.declined, result.completed], [true, ['clicked “Next”']]);
  assert.match(result.stopped, /Step 2 of 3 \(press\).*declined/);
  assert.deepEqual([later.asked.length, later.log.length], [2, 1], 'Nothing after it is asked or done');
  const first = desktop({ approvals: 'always', controls });
  const none = await first.plan([{ do: 'click', target: 'Next' }]);
  assert.deepEqual([none.performed, none.declined, first.log.length], [false, true, 0]);
});

test('Closing with unsaved work offers the answers, and does the one that is chosen', async () => {
  const choose = (answer, more) => unsavedApp({ reply: ({ choices }) => choices ? answer : true, ...more });
  for (const approvals of ['never', 'important', 'always']) {
    const saved = choose('Save', { approvals });
    assert.deepEqual((await saved.close()).completed, ['saved and closed “Untitled - Sketch”'], approvals);
    assert.deepEqual(saved.clicked, ['Save']);
    const card = saved.asked.at(-1);
    assert.deepEqual([card.choices, card.area], [SAVING, { x: 80, y: 60, width: 700, height: 200 }]);
    assert.match(card.reason, /“Untitled - Sketch” has changes that aren’t saved/);

    const thrown = choose('Don’t save', { approvals });
    assert.deepEqual((await thrown.close()).completed, ['closed “Untitled - Sketch”'], approvals);
    assert.deepEqual(thrown.clicked, ['Don’t save']);

    const kept = choose('Cancel', { approvals });
    const result = await kept.close();
    assert.deepEqual([result.performed, result.question, kept.clicked, kept.isOpen()], [false, 'Okay, I left it open.', ['Cancel'], true], approvals);
    // Choosing is the approval. Only "always ask" has one more question, for the step itself.
    for (const { asked } of [saved, thrown, kept]) assert.equal(asked.length, approvals === 'always' ? 2 : 1, approvals);
  }
  const short = choose('Cancel', { buttons: ['Discard', 'Cancel'] });
  await short.close();
  assert.deepEqual(short.asked[0].choices, ['Don’t save', 'Cancel'], 'Save is only offered when the app can');
});

test('Without an answer about unsaved work, nothing is pressed and the question stays', async () => {
  const run = unsavedApp({ reply: () => null });
  const result = await run.close();
  assert.match(result.question, /aren’t saved. Should I save them, or close it without saving\?/);
  assert.deepEqual([result.performed, result.completed, run.clicked, run.isOpen()], [false, [], [], true]);
});

test('Saying to throw work away does not approve deleting something else', async () => {
  const run = unsavedApp({ buttons: ['Yes', 'No', 'Cancel'], reply: ({ choices }) => choices ? 'Don’t save' : false });
  assert.deepEqual((await run.close()).completed, ['closed “Untitled - Sketch”']);
  assert.deepEqual(run.clicked, ['No']);
  const next = await run.plan([{ do: 'click', target: 'Delete' }]);
  assert.deepEqual([next.declined, run.log.length], [true, 0]);
});

test('Only an offered answer is accepted, and the question stays open', async () => {
  const { controller, session } = desktop();
  controller.removeAllListeners('attention');
  const answer = controller.askReview(session, 'Which color?', undefined, { choices: ['Red', 'Blue'] });
  const { id, choices } = controller.snapshot().review;
  assert.deepEqual(choices, ['Red', 'Blue']);
  for (const wrong of ['Green', 'red', undefined, true]) assert.throws(() => controller.answerReview(id, true, wrong), /Choose one of the answers/);
  assert.equal(controller.snapshot().review.id, id);
  controller.answerReview(id, true, 'Red');
  assert.equal(await answer, 'Red');
});

test('Confirm with choices gives the answer, or says that none was chosen', async () => {
  const input = { reason: 'Which one?', target: 'Next', choices: ['First', 'Second'] };
  const chosen = desktop({ controls: [box('Next', 300, 300)], reply: () => 'Second' });
  assert.deepEqual(await chosen.tool('confirm', input), { approved: true, answer: 'Second' });
  assert.equal(chosen.asked[0].area.x, 300, 'It is shown at the thing it is about');
  const none = await desktop().tool('confirm', input);
  assert.equal(none.approved, false);
  assert.match(none.reason, /did not choose/);
  assert.equal('answer' in none, false);
});

test('An answer to a question with buttons can be said in many ways', () => {
  const says = (expected, texts, choices = SAVING) => { for (const text of texts) assert.equal(parseChoice(text, choices), expected, text); };
  says('Save', ['Save', 'save it', 'Yes, save them.', 'yes save them', 'Please save my changes', 'okay, save the file']);
  says('Don’t save', ['Don’t save', "don't save it", 'Do not save the changes.', 'just don’t save', 'without saving', 'close it without saving', 'discard', 'Discard my changes', 'throw it away']);
  says('Cancel', ['Cancel', 'cancel that', 'never mind', 'Nevermind.', 'stop', 'keep it open', 'leave it open', 'don’t close it', 'go back']);
  says(null, ['', 'yes', 'What time is it?', 'The weather is nice today.', 'I saved some money', 'save the whales', 'open Notepad', 'cancel my subscription', 'we should stop for lunch']);
  says('Blue', ['blue', 'Blue, please.', 'the blue'], ['Red', 'Blue']);
  says(null, ['green', 'discard', 'never mind'], ['Red', 'Blue']);
});

test('A no before the answer does not hide it', () => {
  for (const text of ['No, don’t save it.', 'no don’t save']) assert.equal(parseChoice(text, SAVING), 'Don’t save', text);
});

test('Answers made of small words can be said too', () => {
  assert.equal(parseChoice('No', ['Yes', 'No']), 'No');
  for (const text of ['Yes', 'yes please']) assert.equal(parseChoice(text, ['Yes', 'No']), 'Yes', text);
});

test('a choice between ways is understood in anyone’s words, but never one that sends or deletes', () => {
  const ways = ['In Paint', 'With ChatGPT', 'Never mind'];
  const is = (expected, texts, choices = ways) => { for (const text of texts) assert.equal(parseChoice(text, choices), expected, text); };
  is('In Paint', ['let’s go with Paint', 'paint is fine', 'the first one', 'option one', 'you pick', 'either is fine', 'I don’t mind']);
  is('With ChatGPT', ['uh, ChatGPT I guess', 'the second one please', 'use chatgpt for it', 'the last one']);
  is('Never mind', ['nah forget it', 'neither of those', 'never mind']);
  is(null, ['not paint', 'paint or chatgpt', 'what is the difference', 'make it green']);
  is(null, ['the first one', 'whatever', 'you pick'], ['Send', 'Don’t send']);
});
