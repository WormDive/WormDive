const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const os = require('node:os');
const path = require('node:path');
const { Controller } = require('../src/controller.cjs');
const { PlanFeed } = require('../src/answer-stream.cjs');
const { configFor, runProvider } = require('../src/providers.cjs');

const button = (name, x) => ({ name, kind: 'button', x, y: 100, width: 80, height: 20, hidden: false });

// A desktop with three buttons. log: what was clicked and typed, and when.
function desktop(more = {}) {
  const log = [];
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    front: { foreground: '1', process: 10, own: false, title: 'Page', app: 'app', here: true, bounds: { x: 0, y: 0, width: 1001, height: 1001 } },
    async request(method, { action, app } = {}) {
      if (method === 'action') log.push({ at: Date.now(), what: action.type === 'click' ? Math.floor(action.x / 100) : action.text ?? action.keys.join('+') });
      if (method === 'launch') { log.push({ at: Date.now(), what: 'launch ' + app }); this.front = { ...this.front, foreground: '2', process: 20, title: 'New' }; return true; }
      if (method === 'state') return this.front;
      if (method === 'controls') return { ...this.front, controls: [button('One', 100), button('Two', 200), button('Three', 300)], text: '' };
      if (method === 'apps') return [{ id: 'notes', name: 'Notes' }];
      if (method === 'findWindows') return [];
      if (method === 'capture') return { data: 'image', width: 100, height: 100 };
      return method === 'idle' ? 60_000 : method === 'focused' ? null : true;
    },
  });
  const controller = Object.assign(new Controller(native, { speed: 'fast' }), { display: 'D', pump: async () => {}, activateWindow: async (_target, check, go) => { await check(); await go(); }, observe: async () => ({ text: { frameId: 'f' }, image: 'i' }), ...more });
  return { controller, log, what: () => log.map(({ what }) => what) };
}

const PLAN = { steps: [{ do: 'click', target: 'One' }, { do: 'press', keys: ['ControlKey', 'A'] }, { do: 'click', target: 'Two' }], reply: 'Fertig – schön.' };
const pieces = (text, size = 9) => text.match(new RegExp('[^]{1,' + size + '}', 'g'));

// The same call as each provider sends it, one piece at a time.
const formats = {
  openai: (args, end = true) => [
    { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 'r', encrypted_content: 'secret' } },
    { type: 'response.output_item.added', output_index: 1, item: { type: 'function_call', call_id: 'c', name: 'run_plan', arguments: '' } },
    ...pieces(args).map((delta) => ({ type: 'response.function_call_arguments.delta', output_index: 1, delta })),
    ...(end ? [{ type: 'response.completed', response: { output: [{ type: 'reasoning', id: 'r', encrypted_content: 'secret' }, { type: 'function_call', call_id: 'c', name: 'run_plan', arguments: args }], usage: { input_tokens: 50, output_tokens: 5 } } }] : []),
  ],
  anthropic: (args, end = true) => [
    { type: 'message_start', message: { role: 'assistant', usage: { input_tokens: 50, output_tokens: 1 } } }, { type: 'ping' },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Hm' } }, { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'secret' } }, { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'c', name: 'run_plan', input: {} } },
    ...pieces(args).map((partial_json) => ({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json } })),
    ...(end ? [{ type: 'content_block_stop', index: 1 }, { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } }, { type: 'message_stop' }] : []),
  ],
  compatible: (args, end = true) => [
    { choices: [{ delta: { role: 'assistant', reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'sec' }] } }] }, { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'ret' }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c', type: 'function', function: { name: 'run_plan', arguments: '' } }] } }] },
    ...pieces(args).map((text) => ({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: text } }] } }] })),
    ...(end ? [{ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }, { choices: [], usage: { prompt_tokens: 50, completion_tokens: 5 } }] : []),
  ],
};
const say = {
  openai: (text) => [{ type: 'response.completed', response: { output: [{ type: 'message', content: [{ type: 'output_text', text }] }] } }],
  anthropic: (text) => [{ type: 'message_start', message: {} }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }, { type: 'message_stop' }],
  compatible: (text) => [{ choices: [{ delta: { content: text }, finish_reason: 'stop' }] }],
};

// Sent in parts that are cut anywhere, also in the middle of a letter.
function stream(list, { gap = 15, onEnd, cut } = {}) {
  const bytes = new TextEncoder().encode(list.map((event) => 'event: x\ndata: ' + JSON.stringify(event) + '\n\n').join(''));
  let at = 0;
  return new Response(new ReadableStream({
    async pull(controller) {
      await delay(gap);
      if (at >= bytes.length) { onEnd?.(Date.now()); return cut ? controller.error(new TypeError('terminated')) : controller.close(); }
      controller.enqueue(bytes.slice(at, at += 61));
    },
  }), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
}

function run(provider, replies, { mode = 'control', prompt = 'Do this task', signal = new AbortController().signal, config, ...more } = {}) {
  const tools = desktop(more), requests = [], progress = { remaining: 48, effects: [] };
  const session = tools.controller.start('Test', prompt, mode);
  config ??= configFor(provider, { model: 'm', base: 'http://localhost:1/v1' }, 'k');
  const result = runProvider({
    config, controller: tools.controller, session, prompt, signal, progress,
    fetcher: async (_url, { body }) => { requests.push(JSON.parse(body)); return replies[Math.min(requests.length, replies.length) - 1](); },
  });
  return { ...tools, session, requests, progress, result };
}

for (const provider of Object.keys(formats)) {
  test(provider + ': the first step is done while the rest is still being written', async () => {
    let ended;
    const task = run(provider, [() => stream(formats[provider](JSON.stringify(PLAN)), { onEnd: (at) => { ended = at; } })]);
    assert.equal(await task.result, 'Fertig – schön.');
    assert.deepEqual(task.what(), [1, 'ControlKey+A', 2]);
    assert.ok(task.log[0].at < ended - 100, 'Started ' + (ended - task.log[0].at) + ' ms before the end');
    assert.equal(task.requests.length, 1);
    assert.equal(task.requests[0].stream, true);
    assert.equal(JSON.stringify(task.requests[0]).includes('eager_input_streaming'), provider === 'anthropic', 'Only Claude knows this setting');
    assert.deepEqual([task.progress.calls, task.progress.input, task.progress.output], [1, 50, 5]);
    assert.equal(task.progress.effects.length, 1);
  });

  test(provider + ': the next request has the whole call and its result', async () => {
    const { reply, ...plan } = PLAN;
    const task = run(provider, [() => stream(formats[provider](JSON.stringify(plan)), { gap: 2 }), () => stream(say[provider]('Ready'), { gap: 1 })]);
    assert.equal(await task.result, 'Ready');
    const sent = JSON.stringify(task.requests[1]);
    assert.match(sent, /secret/, 'What the model thought goes back unchanged');
    assert.match(sent, /pressed Ctrl/i);
    assert.equal(sent.split('"Three"').length, 1);
    assert.deepEqual(task.what(), [1, 'ControlKey+A', 2]);
  });

  test(provider + ': an answer that breaks off is not carried out twice', async () => {
    const cut = formats[provider](JSON.stringify(PLAN), false).slice(0, -4);
    for (const how of [{ cut: true }, {}]) {
      const task = run(provider, [() => stream(cut, { gap: 3, ...how }), () => stream(say[provider]('Ready'), { gap: 1 })]);
      assert.equal(await task.result, 'Ready');
      assert.deepEqual(task.what(), [1, 'ControlKey+A']);
      assert.match(JSON.stringify(task.requests[1]), /broke off[^]*clicked “One”[^]*Do not repeat/);
    }
  });

  test(provider + ': an answer that breaks off before its first step is asked for again', async () => {
    const task = run(provider, [() => stream(formats[provider](JSON.stringify(PLAN), false).slice(0, 6), { gap: 1, cut: true }), () => stream(formats[provider](JSON.stringify(PLAN)), { gap: 1 })]);
    assert.equal(await task.result, 'Fertig – schön.');
    assert.deepEqual(task.what(), [1, 'ControlKey+A', 2]);
    assert.equal(task.requests.length, 2);
  });
}

test('A provider that sends each call in one piece works too, and what it adds to the call is kept', async () => {
  const whole = (args) => [{ choices: [{ delta: { tool_calls: [{ id: 'g', type: 'function', extra_content: { google: { thought_signature: 'mark' } }, function: { name: 'run_plan', arguments: JSON.stringify(args) } }] }, finish_reason: 'tool_calls' }] }];
  const { reply, ...plan } = PLAN;
  const task = run('compatible', [() => stream(whole(plan), { gap: 1 }), () => stream(say.compatible('Ready'), { gap: 1 })]);
  assert.equal(await task.result, 'Ready');
  assert.deepEqual(task.what(), [1, 'ControlKey+A', 2]);
  assert.match(JSON.stringify(task.requests[1]), /"thought_signature":"mark"/);
  const grok = run('grok', [() => stream([{ type: 'response.output_item.done', output_index: 0, item: { type: 'function_call', call_id: 'c', name: 'run_plan', arguments: JSON.stringify(PLAN) } }, { type: 'response.completed', response: { output: [] } }], { gap: 1 })]);
  assert.equal(await grok.result, 'Fertig – schön.');
  assert.deepEqual(grok.what(), [1, 'ControlKey+A', 2]);
});

test('Two calls with the same number stay two calls', async () => {
  const part = (id, target) => ({ choices: [{ delta: { tool_calls: [{ index: 0, id, function: { name: 'run_plan', arguments: JSON.stringify({ steps: [{ do: 'click', target }] }) } }] } }] });
  const task = run('compatible', [() => stream([part('a', 'One'), part('b', 'Three'), { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }], { gap: 1 }), () => stream(say.compatible('Ready'), { gap: 1 })]);
  assert.equal(await task.result, 'Ready');
  assert.deepEqual(task.what(), [1, 3]);
  assert.deepEqual(task.requests[1].messages.filter(({ role }) => role === 'tool').map(({ tool_call_id: id }) => id), ['a', 'b']);
});

test('A server that does not know streaming or its settings is asked in a way it knows', async () => {
  const refuse = (message) => () => Response.json({ error: { message } }, { status: 400 });
  const task = run('compatible', [refuse('Unknown field stream_options'), refuse('Streaming with tools is not supported'), () => Response.json({ choices: [{ message: { content: 'Ready' } }] })]);
  assert.equal(await task.result, 'Ready');
  assert.deepEqual(task.requests.map(({ stream: on, stream_options: more }) => [on, !!more]), [[true, true], [true, false], [undefined, false]]);
});

test('An overloaded provider is asked again, and a refusal in the middle keeps its reason', async () => {
  const start = { type: 'message_start', message: {} };
  const task = run('anthropic', [() => stream([start, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }], { gap: 1 }), () => stream(say.anthropic('Ready'), { gap: 1 })]);
  assert.equal(await task.result, 'Ready');
  const limited = run('anthropic', [() => stream([start, { type: 'error', error: { type: 'rate_limit_error', message: 'Slow down' } }], { gap: 1 })]);
  await assert.rejects(limited.result, { limit: 'rate', status: 429 });
});

test('Stop ends a plan that is still being written', async () => {
  const abort = new AbortController();
  const task = run('openai', [() => stream(formats.openai(JSON.stringify(PLAN)), { gap: 60 })], { signal: abort.signal });
  while (!task.log.length) await delay(10);
  abort.abort();
  await assert.rejects(task.result, { name: 'AbortError' });
  await delay(300);
  assert.deepEqual(task.what(), [1]);
});

test('In Guide mode nothing starts early', async () => {
  const task = run('openai', [() => stream(formats.openai(JSON.stringify(PLAN)), { gap: 1 }), () => stream(say.openai('Ready'), { gap: 1 })], { mode: 'guide' });
  assert.equal(await task.result, 'Ready');
  assert.deepEqual(task.what(), []);
});

test('Steps are read from any piece of a plan, whatever its texts contain', async () => {
  const steps = [{ do: 'type', text: 'a "quoted" ]}, {"do":"click"} \\ and\nmore' }, { do: 'press', keys: ['ControlKey', 'S'] }, { do: 'click', target: 'steps":[{' }];
  for (const text of [JSON.stringify({ reply: 'x "steps": [{', look: true, steps }), JSON.stringify({ steps, reply: 'y' }, null, 2)]) {
    const feed = new PlanFeed();
    for (let end = 1; end <= text.length; end++) feed.push(text.slice(0, end));
    assert.deepEqual(feed.steps, steps);
    assert.ok(feed.complete);
  }
  const feed = new PlanFeed();
  feed.push('{"steps":[{"do":"open_app","target":"Notes"},{"do":"ty');
  assert.equal(feed.peek(), null, 'What follows is not certain yet');
  feed.push('{"steps":[{"do":"open_app","target":"Notes"},{"do":"type","text":"Dear');
  assert.deepEqual(feed.peek(), { do: 'type' });
});

test('An app opens while a long text for it is still being written', async () => {
  const text = 'A long letter. '.repeat(20);
  let ended;
  const task = run('openai', [() => stream(formats.openai(JSON.stringify({ steps: [{ do: 'open_app', target: 'Notes' }, { do: 'press', keys: ['Return'] }, { do: 'wait', seconds: 1 }], reply: text })), { gap: 12, onEnd: (at) => { ended = at; } })]);
  assert.equal(await task.result, text);
  assert.equal(task.log[0].what, 'launch notes');
  assert.ok(task.log[0].at < ended - 300);
});

test('A step that is not valid stops the plan there, and the model is told', async () => {
  const task = run('openai', [() => stream(formats.openai(JSON.stringify({ steps: [{ do: 'click', target: 'One' }, { do: 'fly' }, { do: 'click', target: 'Two' }], reply: 'Done' })), { gap: 1 }), () => stream(say.openai('Ready'), { gap: 1 })]);
  assert.equal(await task.result, 'Ready');
  assert.deepEqual(task.what(), [1]);
  assert.match(JSON.stringify(task.requests[1]), /Step 2: It is not valid/);
});

for (const [mode, expected] of [['steps', 'Both done.'], ['steps-lost', /not carried out[^]*clicked “One”[^]*Do not repeat/]]) {
  test('Claude Code: ' + (mode === 'steps' ? 'steps start while Claude writes them' : 'an answer that it starts over is not carried out twice'), async () => {
    process.env.FAKE_MODE = mode;
    const config = { ...configFor('claude', { model: 'm1', base: path.join(__dirname, 'fixtures', 'fake-client.cjs') }, ''), folder: os.tmpdir(), webSearch: false };
    const task = run('claude', [], { config });
    const answer = await task.result;
    if (mode === 'steps') { assert.equal(answer, expected); assert.deepEqual(task.what(), [1, 2]); }
    else { assert.match(answer, expected); assert.deepEqual(task.what(), [1]); }
  });
}

test('Nous Portal is told which app is asking, and nobody else is', async () => {
  for (const provider of ['nous', 'grok', 'google', 'openai', 'anthropic', 'compatible']) {
    const format = configFor(provider, { model: 'm', base: 'http://localhost:1/v1' }, 'k').format;
    const say2 = { chat: say.compatible, responses: say.openai, messages: say.anthropic }[format];
    const task = run(provider, [() => stream(say2('Ready'), { gap: 1 })]);
    assert.equal(await task.result, 'Ready');
    if (provider === 'nous') assert.match(JSON.stringify(task.requests[0].tags), /^\["product=wormdive","client=wormdive-v[\d.]+","user=wormdive"\]$/);
    else assert.equal('tags' in task.requests[0], false, provider);
  }
});

test('A plan decides on this PC what to do about things that may come up', async () => {
  const run = async (steps) => {
    const { controller, what } = desktop(), session = { id: 's', mode: 'control', generation: 1, abort: new AbortController(), log: [], windowTargets: new Map() };
    controller.session = session;
    controller.require = () => {};
    const result = await controller.plan.run(session, steps, session.abort.signal);
    return { result, did: what() };
  };
  const both = await run([{ do: 'click', target: 'One', if: 'Two' }, { do: 'click', target: 'Two', unless: 'Two' }, { do: 'click', target: 'Three', if: 'Cookies' }, { do: 'click', target: 'Two', unless: 'Cookies' }]);
  assert.deepEqual(both.did, [1, 2], JSON.stringify(both.result));
  assert.equal(both.result.completed.filter((done) => /^left out/.test(done)).length, 2);
  const skipped = await run([{ do: 'wait', target: 'Never', seconds: 1, optional: true }, { do: 'click', target: 'Nowhere', optional: true }, { do: 'click', target: 'One' }]);
  assert.deepEqual([skipped.did, skipped.result.stopped], [[1], undefined]);
  const stopped = await run([{ do: 'wait', target: 'Never', seconds: 1 }, { do: 'click', target: 'One' }]);
  assert.deepEqual([stopped.did, /did not appear/.test(stopped.result.stopped)], [[], true]);
});
