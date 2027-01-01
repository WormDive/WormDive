const assert = require('node:assert/strict');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { configFor, runProvider } = require('../src/providers.cjs');
const { Remarks } = require('../src/remarks.cjs');

const config = configFor('openai', {}, 'test-key');
const call = (name, args, id = 'c') => Response.json({ output: [{ type: 'function_call', name, call_id: id, arguments: JSON.stringify(args) }], usage: { input_tokens: 1, output_tokens: 1 } });
const says = (text) => Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text }] }] });

function run(replies, { runTool, ...more } = {}) {
  let frames = 0;
  const requests = [], abort = new AbortController(), session = { mode: 'control', log: [], remarks: new Remarks() };
  return {
    requests, session, abort,
    result: runProvider({
      config, session, prompt: 'Click the button', signal: abort.signal, progress: { remaining: 48, effects: [] },
      controller: {
        message() {}, observe: async () => ({ text: { frameId: 'f' + ++frames }, image: 'image-' + frames }),
        runTool: runTool ?? (async () => ({ text: { performed: true } })),
      },
      fetcher: async (_url, { body, signal }) => { requests.push(JSON.parse(body)); return replies[requests.length - 1](signal, session); },
      ...more,
    }),
  };
}
const texts = (request) => JSON.stringify(request.input);
const hangs = (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));

test('a remark while a step runs stops it and joins the same conversation', async () => {
  let began, stopped = false;
  const started = new Promise((resolve) => { began = resolve; });
  const task = run([() => call('click', { x: 1, y: 1, frameId: 'f1' }, 'one'), () => call('click', { x: 2, y: 2, frameId: 'f2' }, 'two'), () => says('The blue one it is.')], {
    async runTool(session, _name, { x }, signal) {
      if (x === 1) return { text: { performed: true } };
      Object.assign(session, { granted: true, approval: { reason: 'the red one' } });
      session.log.push('clicked Red');
      began();
      return hangs(signal).catch((error) => { stopped = true; throw error; });
    },
  });
  await started;
  assert.equal(task.session.remarks.add({ text: 'No, the blue one' }), true);
  assert.equal(await task.result, 'The blue one it is.');
  assert.ok(stopped);
  const last = task.requests[2], outputs = last.input.filter(({ type }) => type === 'function_call_output');
  assert.equal(task.requests.length, 3);
  assert.deepEqual(outputs.map(({ call_id: id }) => id), ['one', 'two'], 'Every call has its result, and nothing seen before is lost');
  assert.match(JSON.stringify(outputs[1]), /may have been done in part.*clicked Red/);
  assert.match(texts(last), /Click the button.*No, the blue one/);
  assert.equal(texts(last).match(/input_image/g).length, 1, 'Only the newest picture');
  assert.deepEqual([task.session.granted, task.session.approval], [false, null], 'A yes from before does not cover something new');
  assert.equal(task.session.remarks.add({ text: 'Too late' }), false);
});

test('a remark while the AI thinks ends that request, and several are heard in order', async () => {
  const task = run([hangs, () => says('Both.')]);
  while (!task.requests.length) await delay(5);
  task.session.remarks.add({ text: 'First remark' });
  task.session.remarks.add({ text: 'Second remark' });
  assert.equal(await task.result, 'Both.');
  assert.equal(task.requests.length, 2);
  assert.match(texts(task.requests[1]), /First remark.*Second remark/);
});

test('a remark just as the answer arrives is still followed', async () => {
  const task = run([(_signal, session) => { queueMicrotask(() => session.remarks.add({ text: 'And one more thing' })); return says('Finished.'); }, () => says('That too.')]);
  assert.equal(await task.result, 'That too.');
  assert.match(texts(task.requests[1]), /And one more thing/);
});

test('ending the task still ends it at once, and a failure is still told', async () => {
  const task = run([hangs]);
  while (!task.requests.length) await delay(5);
  task.abort.abort();
  await assert.rejects(task.result, { name: 'AbortError' });
  assert.equal(task.session.remarks.open, false);
  await assert.rejects(run([() => Response.json({ error: { message: 'bad key' } }, { status: 401 })]).result, /401/);
});

test('another account hears the remarks too', async () => {
  const remarks = new Remarks();
  remarks.said.push('Use the blue one');
  const task = run([() => says('Yes')], { session: { mode: 'control', remarks } });
  await task.result;
  assert.match(texts(task.requests[0]), /added this later.*Use the blue one/);
});

test('an answer without work after a correction is asked for once more, and talk is not', async () => {
  const first = [(_signal, session) => { queueMicrotask(() => session.remarks.add({ text: 'Always take the closest first', tone: 'change' })); return says('I’m on it.'); }, () => says('Okay, I’ll keep that in mind.')];
  const task = run([...first, () => call('click', { x: 1, y: 1, frameId: 'f1' }), () => says('It takes the closest now.')]);
  assert.equal(await task.result, 'It takes the closest now.');
  assert.match(texts(task.requests[1]), /carry it out now with a tool/);
  assert.match(texts(task.requests[2]), /You only answered/);
  assert.equal(task.requests.length, 4);
  // Only once, and a question to the user stays.
  const again = run([...first, () => says('There is nothing to do.')]);
  assert.equal(await again.result, 'There is nothing to do.');
  const asks = run([first[0], () => says('Which one do you mean?')]);
  assert.equal(await asks.result, 'Which one do you mean?');
  const talk = run([(_signal, session) => { queueMicrotask(() => session.remarks.add({ text: 'Nice work', tone: '' })); return says('I’m on it.'); }, () => says('Thanks!')]);
  assert.equal(await talk.result, 'Thanks!');
  assert.deepEqual([again.requests.length, asks.requests.length, talk.requests.length], [3, 2, 2]);
});

test('an answer may only claim what was done', async () => {
  const nothing = run([() => says('Okay, I opened it.'), () => call('click', { x: 1, y: 1, frameId: 'f1' }), () => says('I opened it.')]);
  assert.equal(await nothing.result, 'I opened it.');
  assert.match(texts(nothing.requests[1]), /have not done anything/);
  const failed = run([() => call('click', { x: 1, y: 1, frameId: 'f1' }), () => says('I saved the page.'), () => says('I couldn’t save it.')], { runTool: async () => { throw new Error('The button is gone.'); } });
  assert.equal(await failed.result, 'I couldn’t save it.');
  assert.match(texts(failed.requests[2]), /your last step did not: The button is gone/);
  const honest = run([() => says('I looked at it, and the bar is blue.')]);
  await honest.result;
  assert.equal(honest.requests.length, 1);
});

test('a window that asks back means that it is not done yet', async () => {
  const plan = { state: async () => ({ foreground: '1' }), read: async () => ({ window: 'App', controls: ['button “Yes” 400,500', 'button “No” 600,500'] }) };
  let frames = 0;
  const requests = [], session = { mode: 'control', log: [], remarks: new Remarks() };
  const result = await runProvider({ config, session, prompt: 'Click Restart', signal: new AbortController().signal, progress: { remaining: 48, effects: [] },
    controller: { plan, message() {}, observe: async () => ({ text: { frameId: 'f' + ++frames }, image: 'image-' + frames }), runTool: async () => ({ text: { performed: true } }) },
    fetcher: async (_url, { body }) => { requests.push(body); return requests.length === 1 ? call('click', { x: 1, y: 1, frameId: 'f1', reply: 'I restarted it.' }) : says('It asks first. Shall I press Yes?'); } });
  assert.equal(result, 'It asks first. Shall I press Yes?');
  assert.match(requests[1], /“Yes” or “No”/);
});

test('corrections are told from talk in many words', { skip: !require('node:fs').existsSync(require('node:path').join(__dirname, '../build/meaning/deeds.bin')) }, () => {
  const path = require('node:path'), { Meaning } = require('../src/meaning.cjs'), { useSense } = require('../src/nearest.cjs'), { toneOf } = require('../src/remarks.cjs');
  useSense(new Meaning(path.join(__dirname, '../build/meaning'), path.join(require('node:os').tmpdir(), 'wormdive-none.json')).sense);
  const kinds = {
    wrong: ['No, you didn’t', 'You’re not typing anything', 'It still isn’t there', 'That’s the wrong folder', 'nope, it did not send', 'You never saved the file'],
    change: ['You gotta press Next again', 'Always use the left column', 'keep going', 'Don’t touch the other tabs', 'Yeah, hit Enter and then type it again', 'You should go a bit slower'],
    '': ['That looks great', 'Thanks a lot', 'What color is it?', 'I like that song', 'How long does it take?', 'You don’t have to say sorry'],
  };
  for (const [kind, said] of Object.entries(kinds)) for (const text of said) assert.equal(toneOf(text, ['open the page']), kind, text);
  assert.equal(toneOf('Open my invoices folder', ['open my invoices folder']), 'again');
  useSense(null);
});
