// Stands in for Codex ("app-server") and Claude Code ("-p"). Calls one tool, checks its picture, then answers.
const { createInterface } = require('node:readline');
const args = process.argv.slice(2);
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n');
const mode = process.env.FAKE_MODE ?? '';
if (args[0] === 'auth') { process.stdout.write('{"loggedIn":true}'); process.exit(0); }
const waiting = new Map();
let next = 100;
const ask = (build) => new Promise((resolve) => { const id = String(++next); waiting.set(id, resolve); send(build(id)); });

// "talk": the first turn goes on until it is broken off. Every later one tells what it was given.
let turns = 0;
async function codexTurn(input) {
  if (mode === 'talk') {
    const first = !turns++;
    if (first) return void ask((id) => ({ id, method: 'item/tool/call', params: { tool: 'click', arguments: { x: 5, y: 6 }, callId: 'c', threadId: 't', turnId: 'u' } }));
    send({ method: 'item/completed', params: { item: { type: 'agentMessage', text: JSON.stringify({ turns, input, pid: process.pid }) } } });
    return send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
  }
  if (mode.startsWith('picture')) {
    if (mode === 'picture-told') send({ method: 'item/completed', params: { item: { type: 'agentMessage', text: JSON.stringify(input) } } });
    else send({ method: 'item/completed', params: { item: { type: 'imageGeneration', id: 'i', status: mode === 'picture' ? 'completed' : 'failed', result: mode === 'picture' ? 'UElDVFVSRQ==' : '', failure: mode === 'picture' ? null : { type: 'usageLimitExceeded', limitId: 'x' } } } });
    if (mode !== 'picture') send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
    return;
  }
  if (mode.startsWith('busy')) {
    // As Codex reports it: 429 for too many requests, and no number for a short break in the connection.
    send({ method: 'error', params: { willRetry: true, error: { message: 'Reconnecting... 1/5', codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: mode === 'busy-line' ? null : 429 } } } } });
    await new Promise((resolve) => setTimeout(resolve, mode === 'busy-short' ? 300 : 2600));
    send({ method: 'item/completed', params: { item: { type: 'agentMessage', text: 'Here now.' } } });
    return send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
  }
  if (mode === 'last') { ask((id) => ({ id, method: 'item/tool/call', params: { tool: 'click', arguments: { reply: 'All done.' }, callId: 'c', threadId: 't', turnId: 'u' } })).then(() => send({ method: 'error-answered' })); return; }
  const result = await ask((id) => ({ id, method: 'item/tool/call', params: { tool: 'click', arguments: { x: 5, y: 6 }, callId: 'c', threadId: input.turn.threadId, turnId: 'u' } }));
  const refused = await ask((id) => ({ id, method: 'item/commandExecution/requestApproval', params: {} }));
  send({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { total: { inputTokens: 90, outputTokens: 9, cachedInputTokens: 30 } } } });
  send({ method: 'item/completed', params: { item: { type: 'agentMessage', text: JSON.stringify({ tool: result.result, refused: !!refused.error, input, pid: process.pid }) } } });
  if (mode === 'words') for (const [id, phase] of [['a', 'commentary'], ['b', 'final_answer']]) {
    send({ method: 'item/started', params: { item: { type: 'agentMessage', id, phase, text: '' } } });
    for (const delta of ['It is ', id + '. ', 'Yes.']) send({ method: 'item/agentMessage/delta', params: { itemId: id, delta } });
    send({ method: 'item/completed', params: { item: { type: 'agentMessage', id, phase, text: 'It is ' + id + '. Yes.' } } });
  }
  if (mode === 'hang') return;
  send({ method: 'turn/completed', params: { turn: mode === 'limit' ? { status: 'failed', error: { message: 'You have hit your usage limit.', codexErrorInfo: 'usageLimitExceeded' } } : { status: 'completed' } } });
}
async function claudeTurn(content) {
  if (mode === 'talk' && turns++) return send({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify({ turns, input: content, pid: process.pid }), usage: { input_tokens: 10, output_tokens: 1 } });
  const mcp = (method, params) => ask((id) => ({ type: 'control_request', request_id: id, request: { subtype: 'mcp_message', server_name: 'wormdive', message: { jsonrpc: '2.0', id: 1, method, params } } }));
  const listed = await mcp('tools/list', {});
  if (mode === 'last') {
    send({ type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 5, cache_read_input_tokens: 20, cache_creation_input_tokens: 45, output_tokens: 1 } } } });
    mcp('tools/call', { name: 'click', arguments: { reply: 'All done.' } });
    send({ type: 'stream_event', event: { type: 'message_delta', usage: { output_tokens: 7 } } });
    return;
  }
  if (mode.startsWith('steps')) {
    // Claude Code passes on each piece that Claude writes, and starts over by itself when an answer breaks off.
    const plan = { steps: [{ do: 'click', target: 'One' }, { do: 'click', target: 'Two' }], reply: 'Both done.' }, json = JSON.stringify(plan);
    const write = async (upTo) => {
      send({ type: 'stream_event', event: { type: 'message_start', message: { usage: {} } } });
      send({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'x', name: 'mcp__wormdive__run_plan', input: {} } } });
      for (let at = 0; at < upTo; at += 12) {
        send({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: json.slice(at, Math.min(upTo, at + 12)) } } });
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
    };
    if (mode === 'steps-lost') { await write(json.indexOf('Two')); await write(json.length); } else await write(json.length);
    const { mcp_response: { result } } = await mcp('tools/call', { name: 'run_plan', arguments: plan });
    send({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify(result), usage: {} });
    return;
  }
  const result = await mcp('tools/call', { name: 'click', arguments: { x: 5, y: 6 } });
  const text = JSON.stringify({ tools: listed.mcp_response.result.tools.map(({ name }) => name), tool: result.mcp_response.result, input: content, args, pid: process.pid });
  if (mode === 'hang') return;
  send({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  send(mode === 'limit' ? { type: 'result', subtype: 'success', is_error: true, result: "You've hit your limit · resets 5pm" } : { type: 'result', subtype: 'success', is_error: false, result: text, usage: { input_tokens: 60, cache_read_input_tokens: 30, output_tokens: 9 } });
}
// The real programs take a moment before they listen.
const until = Date.now() + Number(process.env.FAKE_BOOT ?? 0);
while (Date.now() < until);
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (args[0] === 'app-server') {
    if (!message.method) return waiting.get(String(message.id))?.(message);
    const results = {
      initialize: {}, 'account/read': { account: mode === 'out' ? null : { type: 'chatgpt', planType: 'plus' }, requiresOpenaiAuth: true },
      'model/list': { data: [{ model: 'm1', displayName: 'M One', hidden: false, defaultServiceTier: null, serviceTiers: [{ id: 'priority', name: 'Fast', description: '2x speed' }], inputModalities: ['text', 'image'], supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'ultra' }] }, { model: 'h', hidden: true }] },
      'config/read': { config: { mcp_servers: { personal: {} } } }, 'thread/start': { thread: { id: mode === 'chatty' ? 't' + ++next : 't' } }, 'turn/start': mode === 'talk' ? { turn: { id: 'u' } } : {},
    };
    if (message.id !== undefined) send({ id: message.id, result: results[message.method] });
    // The real program tells what it used once the turn is broken off.
    if (message.method === 'turn/interrupt' && message.params.threadId === 't' && message.params.turnId === 'u') {
      send({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { total: { inputTokens: 70, outputTokens: 7, cachedInputTokens: 20 } } } });
      send({ method: 'turn/completed', params: { turn: { status: 'interrupted' } } });
    }
    if (message.method === 'thread/start') process.stderr.write(JSON.stringify(message.params));
    if (message.method === 'thread/start') globalThis.thread = message.params;
    // One that still says something about the conversation before this one, and wants to act in it.
    if (message.method === 'turn/start' && globalThis.before) {
      send({ method: 'item/completed', params: { threadId: globalThis.before, item: { type: 'agentMessage', text: 'Late words.' } } });
      send({ method: 'turn/completed', params: { threadId: globalThis.before, turn: { status: 'completed' } } });
      ask((id) => ({ id, method: 'item/tool/call', params: { tool: 'late', arguments: {}, callId: 'z', threadId: globalThis.before, turnId: 'u' } }));
    }
    if (message.method === 'turn/start' && mode === 'chatty') globalThis.before = message.params.threadId;
    if (message.method === 'turn/start') codexTurn({ turn: message.params, thread: globalThis.thread });
    return;
  }
  if (message.type === 'control_request' && message.request.subtype === 'interrupt') setTimeout(() => send({ type: 'result', subtype: 'error_during_execution', is_error: true, usage: {} }), 30);
  if (message.type === 'control_request') return send({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: { models: [{ value: 'opus', displayName: 'Opus', description: 'Opus X · good', supportsEffort: true, supportedEffortLevels: ['low', 'high'] }] } } });
  if (message.type === 'control_response') return waiting.get(message.response.request_id)?.(message.response.response);
  if (message.type === 'user') claudeTurn(message.message.content);
});
