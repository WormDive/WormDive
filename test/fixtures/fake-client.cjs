// Stands in for Codex ("app-server") and Claude Code ("-p"). Calls one tool, checks its picture, then answers.
const { createInterface } = require('node:readline');
const args = process.argv.slice(2);
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n');
const mode = process.env.FAKE_MODE ?? '';
if (args[0] === 'auth') { process.stdout.write('{"loggedIn":true}'); process.exit(0); }
const waiting = new Map();
let next = 100;
const ask = (build) => new Promise((resolve) => { const id = String(++next); waiting.set(id, resolve); send(build(id)); });

async function codexTurn(input) {
  const result = await ask((id) => ({ id, method: 'item/tool/call', params: { tool: 'click', arguments: { x: 5, y: 6 }, callId: 'c', threadId: 't', turnId: 'u' } }));
  const refused = await ask((id) => ({ id, method: 'item/commandExecution/requestApproval', params: {} }));
  send({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { total: { inputTokens: 90, outputTokens: 9, cachedInputTokens: 30 } } } });
  send({ method: 'item/completed', params: { item: { type: 'agentMessage', text: JSON.stringify({ tool: result.result, refused: !!refused.error, input }) } } });
  if (mode === 'hang') return;
  send({ method: 'turn/completed', params: { turn: mode === 'limit' ? { status: 'failed', error: { message: 'You have hit your usage limit.', codexErrorInfo: 'usageLimitExceeded' } } : { status: 'completed' } } });
}
async function claudeTurn(content) {
  const mcp = (method, params) => ask((id) => ({ type: 'control_request', request_id: id, request: { subtype: 'mcp_message', server_name: 'wormdive', message: { jsonrpc: '2.0', id: 1, method, params } } }));
  const listed = await mcp('tools/list', {});
  const result = await mcp('tools/call', { name: 'click', arguments: { x: 5, y: 6 } });
  const text = JSON.stringify({ tools: listed.mcp_response.result.tools.map(({ name }) => name), tool: result.mcp_response.result, input: content, args });
  if (mode === 'hang') return;
  send({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  send(mode === 'limit' ? { type: 'result', subtype: 'success', is_error: true, result: "You've hit your limit · resets 5pm" } : { type: 'result', subtype: 'success', is_error: false, result: text, usage: { input_tokens: 60, cache_read_input_tokens: 30, output_tokens: 9 } });
}
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (args[0] === 'app-server') {
    if (!message.method) return waiting.get(String(message.id))?.(message);
    const results = {
      initialize: {}, 'account/read': { account: mode === 'out' ? null : { type: 'chatgpt', planType: 'plus' }, requiresOpenaiAuth: true },
      'model/list': { data: [{ model: 'm1', displayName: 'M One', hidden: false, inputModalities: ['text', 'image'], supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'ultra' }] }, { model: 'h', hidden: true }] },
      'config/read': { config: { mcp_servers: { personal: {} } } }, 'thread/start': { thread: { id: 't' } }, 'turn/start': {},
    };
    if (message.id !== undefined) send({ id: message.id, result: results[message.method] });
    if (message.method === 'thread/start') process.stderr.write(JSON.stringify(message.params));
    if (message.method === 'thread/start') globalThis.thread = message.params;
    if (message.method === 'turn/start') codexTurn({ turn: message.params, thread: globalThis.thread });
    return;
  }
  if (message.type === 'control_request') return send({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: { models: [{ value: 'opus', displayName: 'Opus', description: 'Opus X · good', supportsEffort: true, supportedEffortLevels: ['low', 'high'] }] } } });
  if (message.type === 'control_response') return waiting.get(message.response.request_id)?.(message.response.response);
  if (message.type === 'user') claudeTurn(message.message.content);
});
