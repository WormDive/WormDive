// Stands in for an agent that speaks the Agent Client Protocol, version 1, over stdio: https://agentclientprotocol.com
// ACP_FIXTURE picks what it does, as words with commas between: signin, noimage, mcp, ask, files, slow, crash, models, noise.
const { appendFileSync } = require('node:fs');
const { isAbsolute } = require('node:path');
const modes = new Set((process.env.ACP_FIXTURE ?? '').split(',').map((word) => word.trim()).filter(Boolean));
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const fault = (code, message, data) => Object.assign(new Error(message), { code, data });
const invalid = (why) => fault(-32602, 'Invalid params: ' + why);
const waiting = new Map(), sessions = new Map(), programs = new Set();
let next = 0, ready = false, signedIn = !modes.has('signin'), quiet = !modes.has('noise');

const MODELS = [{ value: 'model-1', name: 'Model 1', description: 'The fast one' }, { value: 'model-2', name: 'Model 2', description: 'The clever one' }];
const optionsOf = (model) => modes.has('models') ? { configOptions: [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: model, options: MODELS }] } : {};
const isModel = ({ configId, value }) => configId === 'model' && MODELS.some((model) => model.value === value);
const isPairs = (list) => Array.isArray(list) && list.every((pair) => typeof pair?.name === 'string' && typeof pair.value === 'string');
const pairs = (list) => Object.fromEntries(list.map(({ name, value }) => [name, value]));

function checkServer(server) {
  if (typeof server?.name !== 'string') throw invalid('an MCP server needs a name');
  if (server.type === 'http') { if (!URL.canParse(server.url) || !isPairs(server.headers)) throw invalid('an http MCP server needs url and headers'); }
  // Only the stdio form has no type.
  else if (server.type !== undefined) throw invalid('MCP server type ' + server.type + ' is not supported');
  else if (typeof server.command !== 'string' || !Array.isArray(server.args) || !isPairs(server.env)) throw invalid('a stdio MCP server needs command, args, and env');
}

async function useMcp({ session, signal, update }) {
  const server = session.mcpServers[0];
  if (!server) return 'No MCP server was given.';
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const client = new Client({ name: 'pretend-agent', version: '1.0.0' });
  let toolCallId;
  programs.add(client);
  try {
    if (server.type === 'http') {
      const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
      await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: pairs(server.headers) } }), { signal });
    } else {
      const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
      await client.connect(new StdioClientTransport({ command: server.command, args: server.args, env: pairs(server.env), cwd: session.cwd, stderr: 'ignore' }), { signal });
    }
    const { tools } = await client.listTools({}, { signal });
    if (!tools.length) return 'The MCP server has no tools.';
    const [{ name, title }] = tools;
    toolCallId = 'call_' + ++next;
    update({ sessionUpdate: 'tool_call', toolCallId, title: title ?? name, name, kind: 'other', status: 'pending', rawInput: {} });
    update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'in_progress' });
    const result = await client.callTool({ name, arguments: {} }, undefined, { signal });
    update({ sessionUpdate: 'tool_call_update', toolCallId, status: result.isError ? 'failed' : 'completed', content: result.content.map((content) => ({ type: 'content', content })), rawOutput: result });
    return 'Tools: ' + tools.map((tool) => tool.name).join(', ') + '. ' + name + (result.isError ? ' failed: ' : ' said: ') + result.content.map((item) => item.text ?? '[' + item.type + ']').join(' ');
  } catch (error) {
    if (toolCallId) update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'failed', content: [{ type: 'content', content: { type: 'text', text: error.message } }] });
    return 'MCP failed: ' + error.message;
  } finally { await client.close().catch(() => {}); programs.delete(client); }
}

async function askFirst({ update, ask }) {
  const toolCallId = 'call_' + ++next, command = 'echo hello';
  const toolCall = { toolCallId, title: command, name: 'shell', kind: 'execute', status: 'pending', rawInput: { command } };
  update({ sessionUpdate: 'tool_call', ...toolCall });
  const answer = await ask('session/request_permission', { toolCall, options: [
    { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
    { optionId: 'allow-always', name: 'Always allow echo', kind: 'allow_always' },
    { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
  ] });
  const outcome = answer.result?.outcome, allowed = outcome?.outcome === 'selected' && ['allow-once', 'allow-always'].includes(outcome.optionId);
  // Nothing really runs: tests only need to see what was decided.
  update({ sessionUpdate: 'tool_call_update', toolCallId, status: allowed ? 'completed' : 'failed' });
  return 'Permission: ' + (answer.error ? 'error ' + answer.error.code : [outcome?.outcome, outcome?.optionId].filter(Boolean).join(' ')) + '.';
}

// A proper agent leaves these alone when the client does not offer them. This one asks anyway, so a test can see them refused.
async function useClient({ ask }) {
  const told = ({ error }) => error ? 'refused (' + error.code + ')' : 'allowed';
  const file = await ask('fs/read_text_file', { path: __filename });
  const terminal = await ask('terminal/create', { command: process.execPath, args: ['--version'] });
  if (terminal.result?.terminalId) await ask('terminal/release', { terminalId: terminal.result.terminalId });
  return 'Reading a file: ' + told(file) + '. Running a command: ' + told(terminal) + '.';
}

async function turn(session, signal) {
  const params = { sessionId: session.id }, messageId = 'msg_' + ++next, thoughtId = 'msg_' + ++next;
  const stopped = new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  stopped.catch(() => {});
  const tools = {
    session, signal,
    // Nothing may follow the answer to the prompt, and a stopped turn answers at once.
    update: (update) => { if (!signal.aborted) send({ method: 'session/update', params: { ...params, update } }); },
    ask: (method, more) => Promise.race([stopped, new Promise((resolve) => { const id = 'agent-' + ++next; waiting.set(id, resolve); send({ id, method, params: { ...params, ...more } }); })]),
  };
  const say = (text) => tools.update({ sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text } });
  tools.update({ sessionUpdate: 'agent_thought_chunk', messageId: thoughtId, content: { type: 'text', text: 'Thinking about it.' } });
  if (modes.has('crash')) {
    await new Promise((resolve) => process.stderr.write('The pretend agent crashed.\n', resolve));
    process.exit(3);
  }
  say('Hello ');
  if (modes.has('slow')) await stopped;
  say('from the ');
  say('pretend agent.');
  if (modes.has('models')) say(' Model: ' + session.model + '.');
  for (const [mode, act] of [['mcp', useMcp], ['ask', askFirst], ['files', useClient]]) if (modes.has(mode)) say(' ' + await Promise.race([stopped, act(tools)]));
}

const methods = {
  initialize() {
    ready = true;
    return {
      protocolVersion: 1,
      agentCapabilities: {
        loadSession: false,
        promptCapabilities: { image: !modes.has('noimage'), audio: false, embeddedContext: false },
        mcpCapabilities: { http: true, sse: false },
        ...(modes.has('models') && { sessionCapabilities: { options: {} } }),
      },
      agentInfo: { name: 'pretend-agent', title: 'Pretend Agent', version: '1.0.0' },
      authMethods: modes.has('signin') ? [{ id: 'agent-login', name: 'Agent login', description: 'Sign in to the pretend agent' }] : [],
    };
  },
  authenticate({ methodId }) {
    if (!modes.has('signin') || methodId !== 'agent-login') throw invalid('unknown methodId');
    signedIn = true;
    return {};
  },
  'session/new'({ cwd, mcpServers, configOptions = [] }) {
    if (!signedIn) throw fault(-32000, 'Authentication required');
    if (typeof cwd !== 'string' || !isAbsolute(cwd)) throw invalid('cwd must be an absolute path');
    if (!Array.isArray(mcpServers)) throw invalid('mcpServers must be a list');
    mcpServers.forEach(checkServer);
    if (!Array.isArray(configOptions) || configOptions.some((entry) => typeof entry?.configId !== 'string') || new Set(configOptions.map((entry) => entry.configId)).size < configOptions.length) throw invalid('configOptions');
    const session = { id: 'sess_' + ++next, cwd, mcpServers, model: configOptions.find(isModel)?.value ?? MODELS[0].value };
    sessions.set(session.id, session);
    return { sessionId: session.id, ...optionsOf(session.model) };
  },
  async 'session/prompt'({ sessionId, prompt }) {
    const session = sessionOf(sessionId);
    if (!Array.isArray(prompt)) throw invalid('prompt must be a list');
    const odd = prompt.find((block) => !['text', 'resource_link', ...(modes.has('noimage') ? [] : ['image'])].includes(block?.type));
    if (odd) throw invalid('content type ' + odd.type + ' is not supported');
    if (session.stop) throw fault(-32600, 'Invalid request: a prompt is already running');
    const { signal } = session.stop = new AbortController();
    try { await turn(session, signal); return { stopReason: 'end_turn' }; }
    catch (error) { if (signal.aborted) return { stopReason: 'cancelled' }; throw error; }
    finally { session.stop = null; }
  },
  'session/cancel'({ sessionId }) { sessions.get(sessionId)?.stop?.abort(); },
};
if (modes.has('models')) {
  methods['session/options'] = () => optionsOf(MODELS[0].value);
  methods['session/set_config_option'] = ({ sessionId, ...entry }) => {
    const session = sessionOf(sessionId);
    if (!isModel(entry)) throw invalid('unknown configId or value');
    session.model = entry.value;
    return optionsOf(session.model);
  };
}
function sessionOf(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) throw fault(-32002, 'Resource not found', { sessionId });
  return session;
}

function answer(message) {
  if (!quiet) { quiet = true; process.stdout.write('Pretend agent is starting...\n'); }
  send(message);
}
async function receive(line) {
  let message;
  try { message = JSON.parse(line); } catch { return answer({ id: null, error: { code: -32700, message: 'Parse error' } }); }
  if (process.env.ACP_FIXTURE_LOG) appendFileSync(process.env.ACP_FIXTURE_LOG, JSON.stringify(message) + '\n');
  const { id, method, params } = message ?? {};
  if (!method) { waiting.get(id)?.(message); waiting.delete(id); return; }
  try {
    if (!ready && method !== 'initialize') throw fault(-32600, 'Invalid request: not initialized');
    if (!Object.hasOwn(methods, method)) throw fault(-32601, 'Method not found', { method });
    const result = await methods[method](params ?? {});
    if (id !== undefined) answer({ id, result });
  } catch (error) { if (id !== undefined) answer({ id, error: { code: Number.isInteger(error.code) ? error.code : -32603, message: error.message, data: error.data } }); }
}

// Not readline: it also ends a line at U+2028, which JSON may hold as it is.
let rest = '';
process.stdin.setEncoding('utf8').on('data', (data) => {
  const lines = (rest + data).split('\n');
  rest = lines.pop();
  for (const line of lines) if (line.trim()) receive(line);
}).on('end', () => Promise.allSettled([...programs].map((client) => client.close())).then(() => process.exit(0)));
