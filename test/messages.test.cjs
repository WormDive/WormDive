const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { parseChoice } = require('../src/wake-phrase.cjs');
const { pauseFor, dictates, lacksWords } = require('../src/turn-end.cjs');

// A chat app that is not there. deliver: what happens to a message that is sent. reply answers the question, or changes the field first.
function chat({ approvals = 'important', name = 'Message @Dan', title = '@Dan - Chat', draft = '', button = false, reply = () => 'Send', deliver = 'arrives', drop = 0, interrupt = false, history = [] } = {}) {
  const asked = [], log = [], lines = [...history], front = { foreground: '1', process: 10, own: false, title, app: 'chat', here: true, bounds: { x: 0, y: 0, width: 1001, height: 1001 } };
  const field = { name, kind: 'field', x: 200, y: 900, width: 600, height: 40, hidden: false }, run = { asked, log, lines, draft, notice: '' };
  let all = false;
  const send = () => {
    if (deliver === 'stays') return;
    const text = run.draft;
    run.draft = '';
    if (deliver === 'arrives') lines.push(text);
    if (deliver === 'fails') { lines.push(text); run.notice = 'Your message could not be delivered.'; }
  };
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    async request(method, fields) {
      if (method === 'action') {
        const { action } = fields;
        log.push(action.type === 'press' ? action.keys.join('+') : action.type === 'type' ? action.text : 'click');
        if (action.type === 'type' && interrupt) { interrupt = false; run.draft += action.text.slice(0, 5); throw new Error('Paused for user input. Characters typed: 5.'); }
        if (action.type === 'type') { const text = drop-- > 0 ? action.text.slice(3) : action.text; run.draft = all ? text : run.draft + text; all = false; }
        else if (action.keys?.join() === 'ControlKey,A') all = true;
        else if (action.keys?.join() === 'ShiftKey,Return') run.draft += '\n';
        else if (action.keys?.join() === 'Return') send();
        else if (action.type === 'click' && action.x > 850) send();
        return true;
      }
      switch (method) {
        case 'apps': case 'findWindows': return [];
        case 'state': return front;
        case 'written': return run.draft;
        case 'focused': return field;
        case 'controls': return { ...front, controls: [{ ...field, value: run.draft }, ...(button ? [{ name: 'Send Message', kind: 'button', x: 880, y: 900, width: 40, height: 40, hidden: false }] : [])], text: [...lines, run.notice, run.draft].join('\n') };
        case 'idle': return 60000;
        default: return true;
      }
    },
  });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals }), { display: 'D', pump: async () => {}, activateWindow: async (_target, check, go) => { await check(); await go(); } });
  controller.on('attention', () => {
    const { id, reason, choices } = controller.review;
    asked.push({ reason, choices });
    const answer = reply(run, asked.length);
    setImmediate(() => controller.answerReview(id, !!answer, answer || undefined));
  });
  const session = controller.start('Test', 'Test', 'control');
  return Object.assign(run, { send: (text, more) => controller.runTool(session, 'run_plan', { steps: [{ do: 'send', text, person: 'Dan', ...more }] }).then(({ text }) => text) });
}

test('A message is written, shown in full, sent, and found in the chat', async () => {
  for (const button of [false, true]) {
    const run = chat({ button }), words = 'Skydive is cooked, and I will tell you why later today when I am home.';
    const result = await run.send(words);
    assert.deepEqual(result, { performed: true, completed: ['sent the message to Dan, and it is there now'] });
    assert.deepEqual(run.lines, [words]);
    assert.deepEqual(run.asked, [{ reason: 'Send this to Dan? “' + words + '”', choices: ['Send', 'Don’t send'] }], 'It is asked once, with every word');
    assert.equal(run.log.at(-1), button ? 'click' : 'Return');
  }
});

test('Words that did not go out make way for the next message', async () => {
  const run = chat({ deliver: 'stays' });
  await run.send('First try');
  assert.equal(run.draft, 'First try');
  await run.send('Second');
  assert.equal(run.draft, 'Second');
});

test('A message that was interrupted halfway is written again as a whole', async () => {
  const run = chat({ interrupt: true });
  assert.equal((await run.send('Hello Dan, how are you?')).performed, true);
  assert.deepEqual([run.lines, run.asked.length], [['Hello Dan, how are you?'], 1]);
});

test('Several lines stay one message', async () => {
  const run = chat();
  await run.send('Hi Dan\nsee you at 5');
  assert.deepEqual(run.lines, ['Hi Dan\nsee you at 5']);
});

test('Nothing goes out without a yes, to the wrong person, or over somebody’s own draft', async () => {
  const declined = chat({ reply: () => 'Don’t send' }), result = await declined.send('Hello');
  assert.deepEqual([result.declined, declined.lines, declined.draft], [true, [], 'Hello']);
  const wrong = chat({ name: 'Message @Bob', title: '@Bob - Chat' });
  assert.match((await wrong.send('Hello')).stopped, /chat with “Bob”, not with “Dan”/);
  assert.deepEqual([wrong.log, wrong.asked], [[], []]);
  const busy = chat({ draft: 'my own words' });
  assert.match((await busy.send('Hello')).stopped, /already something else.*my own words/);
  assert.equal(busy.draft, 'my own words');
  assert.equal((await busy.send('Hello', { replace: true })).performed, true);
  assert.deepEqual(busy.lines, ['Hello']);
});

test('What is shown is what is sent, also after the user changed it', async () => {
  const run = chat({ reply: (run, count) => { if (count === 1) run.draft = 'Hello there'; return 'Send'; } });
  await run.send('Hello');
  assert.deepEqual([run.asked.length, run.asked[1].reason, run.lines], [2, 'Send this to Dan? “Hello there”', ['Hello there']]);
});

test('A long message is shown to its last word', async () => {
  const run = chat(), words = 'A longer sentence about the boat. '.repeat(60) + 'The end.';
  await run.send(words);
  assert.ok(run.asked[0].reason.endsWith('The end.”'));
  assert.deepEqual(run.lines, [words]);
});

test('Lost letters are written again before anything is shown', async () => {
  const run = chat({ drop: 1 });
  assert.equal((await run.send('Hello Dan')).performed, true);
  assert.deepEqual([run.asked.length, run.lines], [1, ['Hello Dan']]);
  const broken = chat({ drop: 9 });
  assert.match((await broken.send('Hello Dan')).stopped, /shows “lo Dan” instead/);
  assert.deepEqual([broken.asked, broken.lines], [[], []]);
});

test('It never says that a message arrived when it did not', { timeout: 60_000 }, async () => {
  const [stays, vanishes, fails, old] = await Promise.all([chat({ deliver: 'stays' }).send('Hello'), chat({ deliver: 'vanishes' }).send('Hello'), chat({ deliver: 'fails' }).send('Hello'), chat({ deliver: 'vanishes', history: ['Hello'] }).send('Hello')]);
  assert.match(stays.stopped, /still in the field, so it was not sent/);
  assert.match(fails.stopped, /could not be sent/);
  for (const result of [vanishes, old]) assert.match(result.note, /could not be found/, 'An older message with the same words does not count');
});

test('Full access sends without a question, but not when it cannot tell whose chat it is', async () => {
  const run = chat({ approvals: 'never' });
  await run.send('Hello');
  assert.deepEqual([run.asked, run.lines], [[], ['Hello']]);
  const unknown = chat({ approvals: 'never', name: 'Type here', title: 'Chat' });
  await unknown.send('Hello');
  assert.match(unknown.asked[0].reason, /^I can’t tell whether this is Dan’s chat\./);
});

test('A message without its words waits for them, and a dictated one gets more time', () => {
  for (const text of ['I wanna say...', 'I want you to send...', 'Send Dan a message.', 'Okay, so now what I want you to send him is that', 'Open Discord and send a message to Dan', 'Tell Dan', 'And then I want you to send Dan a message.']) {
    assert.equal(lacksWords(text), true, text);
    assert.equal(pauseFor(text), 3.5, text);
  }
  for (const text of ['Send it.', 'Tell me what', 'I don’t know what to say', 'Tell Dan I am late', 'Write a story', 'Can you send Dan a message?', 'I want to go', 'Send the file to Dan', 'Open Notepad', 'Tell me a joke', 'I have nothing to say', '']) assert.equal(lacksWords(text), false, text);
  for (const text of ['Tell Dan I am late', 'Tell him to call me', 'Send Dan a message saying I am on my way.', 'message Sam that lunch is at 1', 'Tell Dan I miss him.', 'I want you to tell Dan that Skydive is cooked']) assert.ok(dictates(text) && pauseFor(text) === 2.6, text);
  for (const text of ['Tell me a joke', 'Open Notepad and type hello', 'Ask me later', 'Text me the link']) assert.equal(dictates(text), false, text);
});

test('The question about a message is answered in plain words', () => {
  const says = (text) => parseChoice(text, ['Send', 'Don’t send']);
  for (const text of ['Send', 'send it', 'Yes, send it.', 'Send that message', 'go ahead and send it']) assert.equal(says(text), 'Send', text);
  for (const text of ['Don’t send it', 'no', 'No, don’t send that', 'cancel', 'never mind', 'wait']) assert.equal(says(text), 'Don’t send', text);
  for (const text of ['also tell him to call me', 'send him my address too', 'by ten minutes']) assert.equal(says(text), null, text);
});
