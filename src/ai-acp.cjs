// AI programs that speak the Agent Client Protocol. One connection covers all of them, so a new one needs only an entry in ai-clients.cjs.
// The program gets WormDive's tools as an MCP server. Whatever else it can do by itself is refused, because it would act without WormDive's approvals.
const net = require('node:net');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { randomUUID, timingSafeEqual } = require('node:crypto');
const { version } = require('../package.json');
const { Turns } = require('./ai-turns.cjs');

const SERVER = 'wormdive';
const ACTS = new Set(['edit', 'delete', 'move', 'execute']);

// Answers one MCP request about WormDive's tools.
async function answerTools({ method, params }, { tools, onTool, onLast }) {
  if (method === 'initialize') return { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: SERVER, version } };
  if (method === 'tools/list') return { tools: tools.map(({ name, description, schema }) => ({ name, description, inputSchema: schema })) };
  if (method !== 'tools/call') return {};
  const result = await onTool(params.name, params.arguments ?? {});
  // The task is over, so the AI is not asked to say it again.
  if (result.last) { onLast(); return new Promise(() => {}); }
  return { isError: !!result.error, content: [{ type: 'text', text: result.text }, ...(result.image ? [{ type: 'image', mimeType: result.mime ?? 'image/jpeg', data: result.image }] : []), ...(result.image && result.recent ? [{ type: 'image', mimeType: 'image/jpeg', data: result.recent }] : [])] };
}

// Every program has to support MCP servers that it starts itself, so the tools are offered that way. Only who knows the key gets in.
async function openTools(task) {
  const key = randomUUID() + randomUUID(), sockets = new Set();
  const pipe = process.platform === 'win32' ? '\\\\.\\pipe\\wormdive-' + randomUUID() : path.join(require('node:os').tmpdir(), 'wormdive-' + randomUUID() + '.sock');
  const server = net.createServer((socket) => {
    sockets.add(socket);
    let known = false;
    socket.on('error', () => {}).on('close', () => sockets.delete(socket));
    createInterface({ input: socket }).on('line', (line) => {
      if (!known) {
        const given = Buffer.from(line), wanted = Buffer.from(key);
        known = given.length === wanted.length && timingSafeEqual(given, wanted);
        if (!known) socket.destroy();
        return;
      }
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message.id === undefined || !message.method) return;
      const reply = (body) => { if (!socket.destroyed) socket.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...body }) + '\n'); };
      answerTools(message, task).then((result) => reply({ result }), (error) => reply({ error: { code: -32000, message: error.message } }));
    });
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(pipe, resolve));
  return {
    entry: { name: SERVER, command: process.execPath, args: [path.join(__dirname, 'tools-pipe.cjs')],
      env: Object.entries({ ELECTRON_RUN_AS_NODE: '1', WORMDIVE_TOOLS_PIPE: pipe, WORMDIVE_TOOLS_KEY: key }).map(([name, value]) => ({ name, value })) },
    close() { server.close(); for (const socket of sockets) socket.destroy(); },
  };
}

// Whether a call is for one of WormDive's own tools. Its name has to be that of the tool and nothing more: a command could mention WormDive as well.
function isOwn(call, tools) {
  if (ACTS.has(call.kind)) return false;
  const said = [call.name, call.title].filter(Boolean);
  return said.some((text) => { const [, name] = /^(?:mcp[_:./ -]+)?wormdive[_:./ -]+([\w-]+)$/i.exec(text.trim()) ?? []; return !!name && tools.some((tool) => tool.name === name); });
}

const flat = (options = []) => options.flatMap((option) => option.options ?? option);
const choice = (session, category) => (session.configOptions ?? []).find((option) => option.type === 'select' && (option.category ? option.category === category : option.id === category));

function acpDriver(kind, { Link, clients, problem, LEVELS, recent, sameChoice }) {
  const info = clients[kind];
  const signIn = () => problem(info.name + ' is not signed in. ' + info.signIn, 'unavailable');
  const failed = (error) => error.code === -32000 || /auth_required|authentication required|not (?:logged|signed) in|\b401\b/i.test(error.message) ? signIn()
    : /(?:usage|spend\w*|monthly|weekly) limit|quota|out of credit|insufficient (?:credit|balance|funds)/i.test(error.message) ? problem(error.message, 'quota')
      : /rate.?limit|overloaded|\b(?:429|529)\b/i.test(error.message) ? problem(error.message, 'rate') : error;
  function onMessage(message, link) {
    if (message.id !== undefined && !message.method) return link.answer(message.id, message.error && Object.assign(new Error(message.error.data?.message ?? message.error.message ?? 'It failed.'), { code: message.error.code }), message.result);
    // A conversation from before can still say something. It has nothing to do with the task at hand, and may do nothing.
    const ours = !!link.work && !link.past?.has(message.params?.sessionId);
    if (message.method === 'session/update') return ours ? link.work.onUpdate?.(message.params?.update ?? {}) : undefined;
    if (message.id === undefined) return;
    const reply = (body) => link.send({ jsonrpc: '2.0', id: message.id, ...body });
    if (message.method === 'session/request_permission') return reply({ result: { outcome: (ours && link.work.onAsk?.(message.params)) || { outcome: 'cancelled' } } });
    reply({ error: { code: -32601, message: 'WormDive does not allow this.' } });
  }
  const settings = ({ system, webSearch }) => info.settings?.({ system, webSearch }) ?? {};
  const open = (options, { onUpdate, onAsk, keep = false, ...task } = {}) => Link.open(kind, options.program, info.args, { ...options, keep, extra: settings(task), work: { onUpdate, onAsk }, onMessage });
  const ask = (link) => (method, params, timeout) => link.ask((id) => ({ jsonrpc: '2.0', id, method, params }), timeout).catch((error) => { throw error.name === 'AbortError' ? error : failed(error); });
  // Only once for each program, however many tasks it takes
  const greet = (link) => link.started ??= ask(link)('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'wormdive', title: 'WormDive', version } }, 40_000);
  const start = async (link, folder, mcpServers, system) => {
    const call = ask(link), hello = await greet(link);
    if (hello.protocolVersion !== 1) throw problem('This version of ' + info.name + ' speaks a newer protocol than WormDive knows. Update WormDive.', 'unavailable');
    const can = hello.agentCapabilities ?? {}, append = !!system && !info.takesSystem && !!can.sessionCapabilities?.systemPrompt;
    const session = await call('session/new', { cwd: folder, mcpServers, ...(append && { systemPrompt: { mode: 'append', content: [{ type: 'text', text: system }] } }) }, 60_000);
    return { call, session, apart: append || !!info.takesSystem, images: !!can.promptCapabilities?.image };
  };
  return {
    async inspect(options) {
      const link = open(options);
      try {
        const { session, images } = await start(link, options.folder, []);
        const model = choice(session, 'model'), efforts = flat(choice(session, 'thought_level')?.options).map(({ value }) => value);
        return {
          note: info.note ?? 'Using ' + info.name + ' with the account signed in there.',
          models: flat(model?.options).sort((left, right) => (right.value === model.currentValue) - (left.value === model.currentValue))
            .map(({ value, name }) => ({ id: value, name: name || value, images: images ? null : false, efforts: LEVELS.filter((level) => efforts.includes(level)) })),
        };
      } finally { link.close(); }
    },
    async run(options, { system, tools, onTool, onText, onWords, onUsage, webSearch, talk, ...first }) {
      let said = '', part, sessionId, link, over = false, well = false, used = { input: 0, output: 0, cached: 0 };
      const calls = new Map();
      const tell = () => { if (said.trim()) onText(said.trim()); };
      const cancel = () => { if (sessionId) link.send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } }); };
      const known = (call = {}) => { const all = { ...calls.get(call.toolCallId), ...Object.fromEntries(Object.entries(call).filter(([, value]) => value != null)) }; calls.set(call.toolCallId, all); return all; };
      const turns = new Turns(() => { over = true; cancel(); });
      const server = await openTools({ tools, onTool, onLast() { const turn = turns.now; over = true; cancel(); setTimeout(() => turn.resolve(said.trim()), 800).unref(); } });
      if (tools.length) recent?.set(kind, { fits: sameChoice(options), system, webSearch });
      link = open(options, {
        system, webSearch, keep: true,
        onUpdate(update) {
          if (over) return;
          if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
            if (update.messageId && part && update.messageId !== part) { tell(); said = ''; }
            part = update.messageId ?? part;
            said += update.content.text;
            onWords?.(said);
          }
          if (update.sessionUpdate === 'tool_call') { onWords?.(null); tell(); said = ''; }
          if (!/^tool_call/.test(update.sessionUpdate ?? '')) return;
          const call = known(update);
          // It should not have such tools at all. If a version has one anyway, it must not go on without the user's approval.
          if (ACTS.has(call.kind) && ['in_progress', 'completed'].includes(call.status)) {
            over = true;
            cancel();
            turns.now?.reject(problem(info.name + ' used a tool of its own instead of those of WormDive, so it was stopped.'));
          }
        },
        onAsk({ toolCall, options: answers = [] }) {
          const call = known(toolCall), allowed = !over && (isOwn(call, tools) || webSearch && ['fetch', 'search'].includes(call.kind));
          const pick = (...kinds) => kinds.map((wanted) => answers.find(({ kind: is }) => is === wanted)).find(Boolean);
          const answer = allowed ? pick('allow_once', 'allow_always') : pick('reject_once', 'reject_always');
          return answer ? { outcome: 'selected', optionId: answer.optionId } : { outcome: 'cancelled' };
        },
      });
      try {
        const { call, session, apart, images } = await start(link, options.folder, [server.entry], system);
        sessionId = session.sessionId;
        for (const [category, value] of [['model', options.model], ['thought_level', options.effort]]) {
          const option = value && choice(session, category);
          if (option && option.currentValue !== value && flat(option.options).some((one) => one.value === value))
            session.configOptions = (await call('session/set_config_option', { sessionId, configId: option.id, value })).configOptions ?? session.configOptions;
          else if (category === 'model' && value && option?.currentValue !== value) throw problem(info.name + ' does not offer the model “' + value + '”. Choose another one under AI.', 'unavailable');
        }
        let told = apart;
        const turn = ({ text, pictures = [], image, mime = 'image/jpeg' }, signal) => turns.run(async () => {
          const pictured = [...pictures.map((picture) => ({ mimeType: picture.mime, data: picture.image })), ...(image ? [{ mimeType: mime, data: image }] : [])];
          if (pictured.length && !images) throw problem(info.name + ' cannot take pictures, so it cannot see the screen.', 'unavailable');
          const words = told ? text : system + '\n\n---\n\n' + text;
          told = true;
          said = '';
          over = well = false;
          call('session/prompt', { sessionId, prompt: [{ type: 'text', text: words }, ...pictured.map((picture) => ({ type: 'image', ...picture }))] }, 2 ** 31 - 1).then(ended, (error) => turns.ended()?.reject(error));
        }, signal);
        const ended = ({ stopReason, usage }) => {
          if (usage?.inputTokens != null) onUsage(used = { input: used.input + usage.inputTokens + (usage.cachedReadTokens ?? 0) + (usage.cachedWriteTokens ?? 0), output: used.output + (usage.outputTokens ?? 0), cached: used.cached + (usage.cachedReadTokens ?? 0) });
          const turn = turns.ended();
          if (!turn) return;
          well = over || stopReason === 'end_turn';
          if (over) return turn.resolve(said.trim());
          tell();
          if (stopReason === 'end_turn') return turn.resolve(said.trim());
          turn.reject(problem({ refusal: info.name + ' declined this request.', max_tokens: 'The answer became too long.', max_turn_requests: info.name + ' stopped because it took too many steps.' }[stopReason] ?? info.name + ' stopped before it finished.'));
        };
        return await Promise.race([talk ? talk(turn) : turn(first), link.closed]);
      } finally {
        if (sessionId) (link.past ??= new Set()).add(sessionId);
        link.done(well);
        server.close();
      }
    },
    // Its instructions can be part of how it is started. They are the same as the last time, or else this one is not used.
    warm(options) {
      const last = recent?.get(kind);
      if (!last || last.fits !== sameChoice(options)) return;
      const link = Link.warm(kind, options.program, info.args, { ...options, extra: settings(last), onMessage });
      if (link) greet(link).catch(() => { if (!link.work) link.close(); });
    },
  };
}

module.exports = { acpDriver, answerTools, isOwn };
