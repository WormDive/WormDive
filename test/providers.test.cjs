const test = require('node:test');
const assert = require('node:assert/strict');
const { configFor, listModels, prepare, runProvider, testProvider } = require('../src/providers.cjs');

const cases = {
  openai: {
    path: '/responses', headers: { authorization: 'Bearer test-key' },
    result: { output: [{ type: 'function_call', name: 'check_image', call_id: 'r1', arguments: '{"color":"blue"}' }] },
    image: (body) => body.input[1].content[1].image_url,
  },
  anthropic: {
    path: '/messages', headers: { 'x-api-key': 'test-key', 'anthropic-version': '2023-06-01' },
    result: { content: [{ type: 'tool_use', name: 'check_image', id: 'r1', input: { color: 'blue' } }] },
    image: (body) => body.messages[0].content[1].source.data,
  },
  grok: {
    path: '/responses', headers: { authorization: 'Bearer test-key' },
    result: { output: [{ type: 'function_call', name: 'check_image', call_id: 'r1', arguments: '{"color":"blue"}' }] },
    image: (body) => body.input[0].content[1].image_url,
  },
  google: {
    path: '/chat/completions', headers: { authorization: 'Bearer test-key' },
    result: { choices: [{ message: { tool_calls: [{ id: 'r1', function: { name: 'check_image', arguments: '{"color":"blue"}' } }] } }] },
    image: (body) => body.messages[1].content[1].image_url.url,
  },
  meta: {
    path: '/responses', headers: { authorization: 'Bearer test-key' },
    result: { output: [{ type: 'function_call', name: 'check_image', call_id: 'r1', arguments: '{"color":"blue"}' }] },
    image: (body) => body.input[0].content[1].image_url,
  },
  deepseek: {
    path: '/chat/completions', headers: { authorization: 'Bearer test-key' },
    result: { choices: [{ message: { tool_calls: [{ id: 'r1', function: { name: 'check_image', arguments: '{"color":"blue"}' } }] } }] },
    image: (body) => body.messages[1].content[1].image_url.url,
  },
  nous: {
    path: '/chat/completions', headers: { authorization: 'Bearer test-key' },
    result: { choices: [{ message: { tool_calls: [{ id: 'r1', function: { name: 'check_image', arguments: '{"color":"blue"}' } }] } }] },
    image: (body) => body.messages[1].content[1].image_url.url,
  },
};
for (const [provider, example] of Object.entries(cases)) {
  test(provider + ' sends image input, provider authentication, and required tool choice', async () => {
    const config = configFor(provider, { model: 'test-model' }, 'test-key');
    await testProvider(config, 'image-payload', new AbortController().signal, async (url, options) => {
      assert.equal(url, config.base + example.path);
      assert.equal(options.redirect, 'error');
      for (const [header, value] of Object.entries(example.headers)) assert.equal(options.headers[header], value);
      const body = JSON.parse(options.body);
      assert.match(example.image(body), /image-payload$/);
      if (provider !== 'meta') assert.equal(body.tool_choice.name ?? body.tool_choice.function.name, 'check_image');
      return Response.json(example.result);
    });
  });
}

test('HTTP custom endpoints must be local and provider keys must be supplied', () => {
  assert.throws(() => configFor('compatible', { model: 'm', base: 'http://example.com/v1' }, ''), /HTTPS/);
  assert.throws(() => configFor('openai', {}, ''), /API key/);
  assert.equal(configFor('compatible', { model: 'm', base: 'http://127.0.0.1:123/v1/' }, '').base, 'http://127.0.0.1:123/v1');
});

test('OpenAI Responses only includes the latest image and sends a tool result without storing the response', () => {
  const config = configFor('openai', {}, 'test-key');
  const body = prepare(config, [
    { text: 'first', image: 'older' },
    { results: [{ id: 'call-one', text: 'new frame', image: 'latest' }] },
  ], 'system', []);
  assert.equal(body.store, false);
  const [, first, second] = body.input;
  assert.equal(first.content.length, 1);
  assert.equal(second.call_id, 'call-one');
  assert.match(second.output[1].image_url, /latest$/);
});

test('Claude reads what it already saw from the cache, and the mark never sits on a picture', () => {
  const history = [{ text: 'task', image: 'a' }, { raw: [{ type: 'tool_use', id: 'c', name: 'observe', input: {} }] }, { results: [{ id: 'c', text: 'seen', image: 'b' }] }];
  const { messages } = prepare(configFor('anthropic', {}, 'k'), history, 'system', []);
  const marked = messages.flatMap(({ content }) => content).flatMap((part) => part.content ?? part).filter((part) => part.cache_control);
  assert.deepEqual(marked.map(({ type, text }) => [type, text]), [['text', 'seen']]);
});

test('a cancelled response cannot run input', async () => {
  const abort = new AbortController();
  const config = configFor('nous', { model: 'test-model' }, 'test-key');
  let observations = 0;
  let inputs = 0;
  const controller = {
    observe: () => { observations++; return { text: { frameId: 'one' }, image: 'frame' }; },
    runTool: () => { inputs++; },
  };
  await assert.rejects(runProvider({
    config, controller, session: { mode: 'control' }, prompt: 'Click this', signal: abort.signal,
    fetcher: async () => {
      abort.abort();
      return Response.json({ choices: [{ message: { tool_calls: [
        { id: 'click1', function: { name: 'click', arguments: '{"frameId":"one","x":30,"y":40}' } },
      ] } }] });
    },
  }), { name: 'AbortError' });
  assert.equal(observations, 1);
  assert.equal(inputs, 0);
});

test('an unchanged current picture does not hide a new visual sequence', async () => {
  const requests = [];
  let observations = 0;
  const look = () => ({ text: { frameId: 'f' + ++observations, playing: { seconds: observations } }, image: 'same', ...(observations > 1 && { recent: 'new-motion' }) });
  await runProvider({
    config: configFor('openai', {}, 'test-key'), session: { mode: 'control' }, prompt: 'Look at the screen', signal: new AbortController().signal,
    controller: { message() {}, observe: async () => look(), runTool: async () => look() },
    fetcher: async (_url, { body }) => {
      requests.push(JSON.parse(body));
      return Response.json(requests.length <= 2 ? { output: [{ type: 'function_call', name: 'observe', call_id: 'c' + requests.length, arguments: '{}' }] } : { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done' }] }] });
    },
  });
  assert.ok(requests.length >= 3);
  const output = requests.at(-1).input.filter(({ type }) => type === 'function_call_output').at(-1).output;
  assert.ok(output.some(({ image_url }) => image_url?.endsWith('new-motion')));
});


test('models are listed with the levels the provider reports, without speech, picture, or repeated models', async () => {
  const yes = { supported: true };
  const { models: claude } = await listModels(configFor('anthropic', { model: 'x' }, 'k'), new AbortController().signal, async (url, options) => {
    assert.match(url, /\/models\?limit=1000$/);
    assert.equal(options.method, 'GET');
    return Response.json({ data: [{ id: 'claude-a', display_name: 'Claude A', capabilities: { image_input: yes, effort: { ...yes, low: yes, high: yes, xhigh: null, max: { supported: false } } } }] });
  });
  assert.deepEqual(claude, [{ id: 'claude-a', name: 'Claude A', efforts: ['low', 'high'], images: true }]);
  const { models: openai } = await listModels(configFor('openai', { model: 'x' }, 'k'), new AbortController().signal, async () => Response.json({ data: [
    { id: 'old', created: 1 }, { id: 'new', created: 3 }, { id: 'new-2026-03-05', created: 2 }, { id: 'text-embedding-3', created: 9 }, { id: 'only-2026-01-01', created: 2 }] }));
  assert.deepEqual(openai.map(({ id }) => id), ['new', 'only-2026-01-01', 'old']);
});

test('free models are marked, models without tools are left out, and the open list needs no key', async () => {
  assert.throws(() => configFor('nous', { model: 'x' }, ''), /Add an API key/);
  const { models } = await listModels(configFor('nous', { model: 'x', listing: true }, ''), new AbortController().signal, async (url, { headers }) => {
    assert.equal(headers.authorization, undefined);
    return Response.json({ data: [
      { id: 'a/small:free', name: 'Small (free)', created: 3, architecture: { input_modalities: ['text'] }, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools', 'reasoning'], reasoning: { supported_efforts: ['high', 'low'] } },
      { id: 'a/big', created: 2, architecture: { input_modalities: ['text', 'image'] }, pricing: { prompt: '0.0000001', completion: '0' }, supported_parameters: ['tools', 'reasoning'] },
      { id: 'a/chat', created: 1, supported_parameters: ['temperature'] }] });
  });
  assert.deepEqual(models, [
    { id: 'a/small:free', name: 'Small (free)', efforts: ['low', 'high'], images: false, price: { input: 0, output: 0 }, free: true },
    { id: 'a/big', name: 'a/big', efforts: null, images: true, price: { input: 0.1, output: 0 }, free: false }]);
});

test('Grok lists its models with vision, reasoning levels, and prices', async () => {
  const { models } = await listModels(configFor('grok', { model: 'x' }, 'k'), new AbortController().signal, async (url) => {
    assert.equal(url, 'https://api.x.ai/v1/language-models');
    return Response.json({ models: [{ id: 'grok-a', created: 1, input_modalities: ['text', 'image'], prompt_text_token_price: 12500, completion_text_token_price: 25000, capabilities: { reasoning_effort: ['low', 'high'] } }] });
  });
  assert.deepEqual(models, [{ id: 'grok-a', name: 'grok-a', efforts: ['low', 'high'], images: true, price: { input: 1.25, output: 2.5 }, free: false }]);
  const body = prepare({ ...configFor('grok', { model: 'm' }, 'k'), webSearch: true }, [{ text: 'x' }], 's', []);
  assert.deepEqual(body.tools, [{ type: 'web_search' }]);
});

test('a model without vision gets no pictures and no tools that need one', async () => {
  const signal = new AbortController().signal;
  const seen = [];
  const run = (config, refuse) => runProvider({
    config, session: { mode: 'control' }, prompt: 'What is on my screen?', signal,
    controller: { observe: async () => ({ text: { frameId: 'f' }, image: 'PICTURE' }), message() {} },
    fetcher: async (_url, { body }) => {
      seen.push(body);
      if (refuse && seen.length === 1) return Response.json({ error: { message: 'No endpoints found that support image input' } }, { status: 404 });
      return Response.json({ choices: [{ message: { content: 'Saved.' } }] });
    },
  });
  assert.equal(await run(configFor('nous', { model: 'm', blind: true }, 'k')), 'Saved.');
  // The same happens when the server only says so after the first request.
  seen.length = 0;
  assert.equal(await run(configFor('nous', { model: 'm' }, 'k'), true), 'Saved.');
  assert.match(seen[0], /PICTURE/);
  const names = JSON.parse(seen[1]).tools.map((tool) => tool.function.name);
  assert.doesNotMatch(seen[1], /PICTURE/);
  assert.match(seen[1], /cannot see images/);
  assert.ok(names.includes('run_plan') && names.includes('read_controls') && !names.includes('click') && !names.includes('draw'));
});

test('the reasoning level is sent, and a refused level becomes the nearest supported one', async () => {
  const at = (provider) => prepare(configFor(provider, { model: 'm', effort: 'low' }, 'k'), [{ text: 'x' }], 's', []);
  assert.deepEqual(at('openai').reasoning, { effort: 'low' });
  assert.deepEqual(at('anthropic').output_config, { effort: 'low' });
  assert.equal(at('nous').reasoning_effort, 'low');
  assert.equal(prepare(configFor('openai', { model: 'm' }, 'k'), [{ text: 'x' }], 's', []).reasoning, undefined);
  const sent = [];
  const used = await testProvider(configFor('openai', { model: 'm', effort: 'xhigh' }, 'k'), 'i', new AbortController().signal, async (url, { body }) => {
    sent.push(JSON.parse(body).reasoning?.effort);
    return sent.length > 1 ? Response.json(cases.openai.result) : Response.json({ error: { message: "Unsupported value: 'xhigh' is not supported with this model. Supported values are: 'minimal', 'low', 'medium', and 'high'." } }, { status: 400 });
  });
  assert.deepEqual(sent, ['xhigh', 'high']);
  assert.equal(used.effort, 'high');
});

test('Google gets a schema it accepts, its call signatures back, and its short waits are understood', async () => {
  const { desktopTools, jsonSchema } = require('../src/protocol.cjs');
  const config = configFor('google', { model: 'g' }, 'k');
  const tool_calls = [{ id: '1', function: { name: 'x', arguments: '{}' }, extra_content: { google: { thought_signature: 'sig' } } }];
  const body = prepare(config, [{ text: 'a' }, { raw: { tool_calls } }, { results: [{ id: '1', text: 'ok' }] }], 's',
    Object.entries(desktopTools).map(([name, { description, schema }]) => ({ name, description, schema: jsonSchema(schema) })));
  assert.deepEqual(body.messages[2].tool_calls, tool_calls);
  assert.doesNotMatch(JSON.stringify(body.tools), /additionalProperties|\$schema|"format"|"const"|"pattern"/);
  const plan = body.tools.find((tool) => tool.function.name === 'run_plan').function.parameters;
  assert.deepEqual(plan.required, ['steps']);
  assert.ok(plan.properties.steps.items.properties.do.enum.includes('open_app'));
  const { models } = await listModels(config, new AbortController().signal, async () => Response.json({ data: [
    { id: 'models/gemini-a' }, { id: 'models/gemini-embedding-1' }, { id: 'models/veo-3' }, { id: 'models/gemini-a-live' }] }));
  assert.deepEqual(models.map(({ id }) => id), ['gemini-a']);
  await assert.rejects(testProvider(config, 'i', new AbortController().signal, async () =>
    Response.json([{ error: { code: 429, message: 'You exceeded your current quota. Please retry in 12.5s.' } }], { status: 429 })),
  (error) => error.limit === 'rate' && error.retryAt - Date.now() < 13_000);
});

test('AI servers on this PC are found and say what their models can do', async () => {
  const { findServers } = require('../src/local-servers.cjs');
  const answer = async (url, options = {}) => {
    const { port, pathname } = new URL(url);
    if (port === '12000' && pathname === '/v1/models') return Response.json({ data: [{ id: 'eyes' }, { id: 'words' }, { id: 'chat' }] });
    if (port === '12000' && pathname === '/api/version') return Response.json({ version: '1' });
    if (port === '12000' && pathname === '/api/show')
      return Response.json({ capabilities: { eyes: ['tools', 'vision'], words: ['tools'], chat: ['completion'] }[JSON.parse(options.body).model] });
    if (port === '8080') return Response.json({ hello: 'another program' });
    if (port === '12000') return new Response('', { status: 404 });
    throw new TypeError('fetch failed');
  };
  const [server, ...rest] = await findServers(answer, { OLLAMA_HOST: '0.0.0.0:12000' });
  assert.deepEqual([server, rest], [{ name: 'Ollama', base: 'http://127.0.0.1:12000/v1' }, []]);
  const { models } = await listModels(configFor('compatible', { model: 'x', base: server.base }, ''), new AbortController().signal, answer);
  assert.deepEqual(models.map(({ id, images, free }) => [id, images, free]), [['eyes', true, true], ['words', false, true]]);
});

test('DeepSeek tells what its models can do, and gets its thoughts back with the next call', async () => {
  const config = configFor('deepseek', { model: 'deepseek-flash' }, 'k');
  const { models } = await listModels(config, new AbortController().signal, async (url) => {
    assert.equal(url, 'https://api.deepseek.com/models');
    return Response.json({ data: [{ id: 'deepseek-flash', name: 'Flash', input_modalities: ['text', 'image'], effort: { supported_levels: ['low', 'high', 'max'] } }, { id: 'deepseek-v4-pro', name: 'Pro', input_modalities: ['text'] }] });
  });
  assert.deepEqual(models.map(({ id, images, efforts }) => [id, images, efforts]), [['deepseek-flash', true, ['low', 'high', 'max']], ['deepseek-v4-pro', false, null]]);
  const raw = { content: '', reasoning_content: 'I think', tool_calls: [{ id: 'c', type: 'function', function: { name: 'observe', arguments: '{}' } }] };
  const { messages, max_tokens } = prepare(config, [{ text: 'x' }, { raw }, { results: [{ id: 'c', text: 'seen' }] }], 's', []);
  assert.equal(messages[2].reasoning_content, 'I think');
  assert.equal(max_tokens, 16_000);
});

test('Meta gets its encrypted thoughts back, and only its models for tasks are listed', async () => {
  const config = configFor('meta', { model: 'muse-spark-1.3' }, 'k'), thought = { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'abc' };
  const body = prepare(config, [{ text: 'x' }, { raw: [thought] }], 's', []);
  assert.deepEqual([body.include, body.store, body.input[1]], [['reasoning.encrypted_content'], false, thought]);
  assert.equal(prepare(config, [{ text: 'x' }], 's', [{ name: 'check_image', description: '', schema: {} }], true).tool_choice, undefined);
  assert.equal(prepare(configFor('openai', { model: 'm' }, 'k'), [{ text: 'x' }], 's', []).include, undefined);
  const { models } = await listModels(config, new AbortController().signal, async () => Response.json({ data: ['muse-spark-1.3', 'muse-image-2.0', 'muse-video-2.0', 'muse-voice-transcribe', 'muse-realtime-voice', 'sam-3', 'muse-ember-1.1'].map((id) => ({ id })) }));
  assert.deepEqual(models.map(({ id }) => id).sort(), ['muse-ember-1.1', 'muse-spark-1.3']);
});

test('What every request has stands first, and each provider can keep it', async () => {
  const history = [{ text: 'task' }, { raw: [] }, { results: [{ id: 'c', text: 'seen' }] }], schema = { type: 'object', properties: {} };
  const tools = [{ name: 'observe', description: '', schema }, { name: 'draw', description: '', schema, now: true }], system = ['rules', 'memory'];
  const claude = prepare({ ...configFor('anthropic', {}, 'k'), webSearch: true }, history, system, tools);
  assert.deepEqual(claude.tools.map(({ name, cache_control: mark }) => [name, !!mark]), [['observe', false], ['web_search', true], ['draw', false]], 'The mark is on the last tool that every request has');
  assert.deepEqual(claude.system.map(({ text, cache_control: mark }) => [text, !!mark]), [['rules', true], ['memory', true]]);
  assert.equal(JSON.stringify(claude).match(/cache_control/g).length, 4, 'Claude takes at most four marks');
  const open = prepare(configFor('openai', {}, 'k'), history, system, tools);
  assert.deepEqual(open.input.slice(0, 2), [{ role: 'developer', content: 'rules' }, { role: 'developer', content: 'memory' }]);
  assert.ok(!('instructions' in open) && open.prompt_cache_key);
  assert.ok(!open.include, 'OpenAI sends the encrypted thoughts by itself, and models without them refuse the wish');
  const grok = prepare(configFor('grok', { model: 'g' }, 'k'), history, system, tools);
  assert.deepEqual([grok.instructions, grok.include, !!grok.prompt_cache_key], ['rulesmemory', ['reasoning.encrypted_content'], true]);
  assert.equal(prepare(configFor('google', { model: 'g' }, 'k'), history, system, tools).messages[0].content, 'rulesmemory');
});

test('A setting that only saves tokens is given up when a model refuses it', async () => {
  const bodies = [], refuse = (message) => Response.json({ error: { message } }, { status: 400 });
  await testProvider(configFor('grok', { model: 'g' }, 'test-key'), 'image', new AbortController().signal, async (_url, { body }) => {
    bodies.push(JSON.parse(body));
    return bodies.length === 1 ? refuse('Encrypted content is not supported with this model.') : bodies.length === 2 ? refuse('Unknown parameter: prompt_cache_key') : Response.json(cases.grok.result);
  });
  assert.deepEqual(bodies.map((body) => [!!body.include, !!body.prompt_cache_key]), [[true, true], [false, true], [false, false]]);
});
