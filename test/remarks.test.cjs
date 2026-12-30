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
