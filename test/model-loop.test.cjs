const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { configFor, runProvider } = require('../src/providers.cjs');

const config = configFor('openai', {}, 'test-key');
const call = (name, args) => Response.json({
  output: [{ type: 'function_call', name, call_id: 'c', arguments: JSON.stringify(args) }],
  usage: { input_tokens: 100, output_tokens: 10, input_tokens_details: { cached_tokens: 40 } },
});
const done = () => Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done' }] }] });

function run(replies, { runTool, ...options } = {}) {
  let frames = 0;
  const requests = [];
  const progress = { remaining: 48, effects: [] };
  return {
    requests, progress,
    result: runProvider({
      config, session: { mode: 'control' }, prompt: 'Task', signal: new AbortController().signal, progress,
      controller: {
        message() {},
        observe: async () => ({ text: { frameId: 'f' + ++frames }, image: 'image-' + frames }),
        runTool: runTool ?? (async () => ({ text: { performed: true } })),
      },
      fetcher: async (_url, { body }) => {
        requests.push(JSON.parse(body));
        const reply = replies[Math.min(requests.length, replies.length) - 1];
        return reply();
      },
      ...options,
    }),
  };
}

test('an input returns the next screen, so click then type takes one call each', async () => {
  const task = run([() => call('click', { x: 1, y: 1, frameId: 'f1' }), () => call('type_text', { frameId: 'f2', text: 'a' }), done]);
  assert.equal(await task.result, 'Done');
  assert.equal(task.requests.length, 3);
  const [text, image] = task.requests[1].input.at(-1).output;
  assert.deepEqual(JSON.parse(text.text), { performed: true, screen: { frameId: 'f2' } });
  assert.match(image.image_url, /image-2$/);
  assert.equal(JSON.stringify(task.requests[2]).match(/input_image/g).length, 1, 'Only the latest screen is sent');
  assert.deepEqual([task.progress.calls, task.progress.input, task.progress.cached], [3, 200, 80]);
});

test('dropped connections, busy servers, and short rate limits are retried without repeating an input', async () => {
  let inputs = 0;
  const failures = [
    () => { throw new TypeError('fetch failed'); },
    () => Response.json({ error: { message: 'busy' } }, { status: 503 }),
  ];
  const task = run([() => call('click', { x: 1, y: 1, frameId: 'f1' }), ...failures, done],
    { runTool: async () => { inputs++; return { text: { performed: true } }; } });
  assert.equal(await task.result, 'Done');
  assert.equal(inputs, 1);

  const limited = () => Response.json({ error: { message: 'slow down' } }, { status: 429, headers: { 'retry-after': '1' } });
  assert.equal(await run([limited, done], { waitForRate: true }).result, 'Done');
  await assert.rejects(run([limited, done]).result, /429/);
  await assert.rejects(run([() => Response.json({ error: { message: 'bad key' } }, { status: 401 })]).result, /401/);
});

test('a model stuck on one spot is warned, then stopped', { timeout: 20_000 }, async () => {
  const task = run([() => call('click', { x: 500, y: 500, frameId: 'f' })]);
  await assert.rejects(task.result, /12 times in a row/);
  assert.match(task.requests[3].input.at(-1).output[0].text, /3 times in a row/);
  assert.equal(task.requests.length, 13);
});

function desktop(action) {
  const native = new EventEmitter();
  const calls = [];
  let idle = 0;
  native.request = async (method, fields) => {
    calls.push({ method, fields });
    if (method === 'idle') return idle += 700;
    if (method === 'action') await action?.(fields.action, calls);
    return true;
  };
  const controller = new Controller(native, { speed: 'balanced' });
  const session = { mode: 'control', generation: 1, abort: new AbortController() };
  controller.display = 'd';
  controller.session = session;
  session.frame = { id: 'f', foreground: '5', time: Date.now() };
  return { controller, session, calls };
}
const steps = [{ action: 'click', x: 10, y: 20 }, { action: 'type', text: 'hi' }, { action: 'press', keys: ['Return'] }];

test('steps run in order, are checked before any run, and stop at the first failure', async () => {
  const good = desktop();
  assert.equal((await good.controller.runTool(good.session, 'perform_steps', { frameId: 'f', steps })).text.performed, true);
  assert.deepEqual(good.calls.filter(({ method }) => method === 'action').map(({ fields }) => fields.action.type), ['click', 'type', 'press']);

  const invalid = desktop();
  await assert.rejects(invalid.controller.runTool(invalid.session, 'perform_steps', { frameId: 'f', steps: [steps[0], { action: 'type' }] }), /needs text/);
  assert.equal(invalid.calls.length, 0);

  const failing = desktop(({ type }) => { if (type === 'type') throw new Error('The focused window changed.'); });
  await assert.rejects(failing.controller.runTool(failing.session, 'perform_steps', { frameId: 'f', steps }), /Step 2 of 3 stopped.*performed/);
  assert.equal(failing.calls.filter(({ method }) => method === 'action').length, 2);

  const guide = desktop();
  guide.session.mode = 'guide';
  await assert.rejects(guide.controller.runTool(guide.session, 'perform_steps', { frameId: 'f', steps }), /guidance only/);
});

test('when the person takes over, WormDive waits for them to finish before answering the model', async () => {
  const { controller, session, calls } = desktop(() => { throw new Error('Paused for user input. Wait.'); });
  await assert.rejects(controller.runTool(session, 'click', { frameId: 'f', x: 1, y: 1 }), /Paused for user input/);
  assert.equal(calls.filter(({ method }) => method === 'idle').length, 2);
});
