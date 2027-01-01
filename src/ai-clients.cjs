// Uses an AI client the user already has, such as Codex or Claude Code, with the account signed in there.
// WormDive starts the unmodified program and gives it the desktop tools. It never reads or stores that sign-in.
const fs = require('node:fs');
const { version } = require('../package.json');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

const { acpDriver, answerTools } = require('./ai-acp.cjs');
const { Ready } = require('./ai-ready.cjs');
const { Turns } = require('./ai-turns.cjs');

const env = (name) => process.env[name] ?? '';
const home = (...parts) => path.join(env('USERPROFILE') || require('node:os').homedir(), ...parts);
const LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

const clients = {
  codex: {
    name: 'Codex', program: 'codex', signIn: 'Open Codex and sign in with your ChatGPT account.', signInArgs: ['login'], statusArgs: ['login', 'status'],
    places: () => [
      path.join(env('LOCALAPPDATA'), 'OpenAI', 'Codex', 'bin', '*', 'codex.exe'),
      path.join(env('LOCALAPPDATA'), 'Packages', 'OpenAI.Codex_*', 'LocalCache', 'Local', 'OpenAI', 'Codex', 'bin', '*', 'codex.exe'),
      path.join(env('LOCALAPPDATA'), 'Programs', '*', 'codex.exe'),
    ],
    // When one of these changes, a program that already runs may still use the old account or settings. Their content is never read.
    files: () => ['auth.json', 'config.toml'].map((name) => env('CODEX_HOME') ? path.join(env('CODEX_HOME'), name) : home('.codex', name)),
    hidden: /^(?:OPENAI_API_KEY|CODEX_API_KEY)$/,
  },
  claude: {
    name: 'Claude Code', program: 'claude', signIn: 'Being signed in to the Claude app is not enough. Choose “Set it up step by step” under AI.', signInArgs: ['auth', 'login'], statusArgs: ['auth', 'status'],
    places: () => [
      path.join(env('USERPROFILE'), '.local', 'bin', 'claude.exe'),
      path.join(env('LOCALAPPDATA'), 'Claude-Data', '*', 'claude-code', '**', 'claude.exe'),
      path.join(env('LOCALAPPDATA'), 'Packages', 'Claude_*', 'LocalCache', '*', '{Claude,Claude-Data}', '**', 'claude-code', '**', 'claude.exe'),
      path.join(env('APPDATA'), 'Claude', 'claude-code', '**', 'claude.exe'),
    ],
    files: () => ['.credentials.json', 'settings.json'].map((name) => env('CLAUDE_CONFIG_DIR') ? path.join(env('CLAUDE_CONFIG_DIR'), name) : home('.claude', name)),
    // An API key in the environment would be billed instead of the user's plan.
    hidden: /^(?:ANTHROPIC_(?:API_KEY|AUTH_TOKEN|BASE_URL|MODEL)|CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_AGENT_.*)$/,
  },
  // Programs with args speak the Agent Client Protocol, see ai-acp.cjs.
  opencode: {
    name: 'OpenCode', program: 'opencode', args: ['acp'], signIn: 'Run “opencode auth login” in a terminal once and sign in there.', signInArgs: ['auth', 'login'],
    // It has free models of other companies even without a sign-in. So it is never chosen for somebody: who gets to see the screen is the user's choice.
    note: 'OpenCode is ready. The name of each model begins with the company that gets your requests and screens. Models of accounts that you connected there may cost money.',
    places: () => [
      path.join(env('USERPROFILE'), '.opencode', 'bin', 'opencode.exe'),
      path.join(env('APPDATA'), 'npm', 'node_modules', '{@opencode/cli,opencode-ai}', 'bin', 'opencode.exe'),
    ],
    files: () => [path.join(env('XDG_DATA_HOME') || home('.local', 'share'), 'opencode', 'auth.json'),
      ...['opencode.json', 'opencode.jsonc', 'config.json'].map((name) => path.join(env('XDG_CONFIG_HOME') || home('.config'), 'opencode', name))],
    hidden: /^OPENCODE_(?:CONFIG_CONTENT|PERMISSION|SERVER_.*|PASSWORD)$/,
    takesSystem: true,
    // Only for this one start, on top of the user's own settings, which stay as they are. Everything it could do by itself is off.
    // Version 1 reads agent and permission, and version 2 agents and permissions.
    settings: ({ system, webSearch }) => {
      const allowed = ['wormdive_*', ...(webSearch ? ['websearch', 'webfetch'] : [])];
      const permission = Object.fromEntries([['*', 'deny'], ...allowed.map((name) => [name, 'allow'])]);
      const permissions = [{ action: '*', resource: '*', effect: 'deny' }, ...allowed.map((action) => ({ action, resource: '*', effect: 'allow' }))];
      // Its helper that names each chat would send every request to the model a second time.
      const agent = { mode: 'primary', description: 'Uses the desktop for WormDive', ...(system && { prompt: system }) };
      return { OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission, agent: { wormdive: { ...agent, permission }, title: { disable: true } }, default_agent: 'wormdive', share: 'disabled' }) };
    },
  },
};

// npm installs a small .cmd file. Start the program it points to, because a .cmd needs a shell.
function throughShim(file) {
  if (/\.[cm]?js$/i.test(file)) return { command: process.execPath, args: [file], node: true };
  if (!/\.cmd$/i.test(file)) return { command: file, args: [] };
  const [, target] = /%(?:~dp0|dp0%)\\?([^"%]+\.(?:exe|c?js|mjs))"/i.exec(fs.readFileSync(file, 'utf8')) ?? [];
  if (!target) return null;
  const full = path.join(path.dirname(file), target);
  if (!fs.existsSync(full)) return null;
  return /\.exe$/i.test(full) ? { command: full, args: [] } : { command: process.execPath, args: [full], node: true };
}

const found = new Map();
function findClient(kind, chosen) {
  const { program, name, places } = clients[kind];
  if (chosen) {
    if (!fs.existsSync(chosen)) throw new Error('The chosen ' + name + ' program is no longer there. Choose it again under AI.');
    return throughShim(chosen) ?? { command: chosen, args: [] };
  }
  const known = found.get(kind);
  if (known && fs.existsSync(known.command)) return known;
  const onPath = env('PATH').split(path.delimiter).filter(Boolean)
    .flatMap((folder) => ['.exe', '.cmd'].map((ending) => path.join(folder.replace(/^"|"$/g, ''), program + ending)))
    .filter((file) => fs.existsSync(file));
  const installed = () => places().flatMap((pattern) => { try { return fs.globSync(pattern.replaceAll('\\', '/')); } catch { return []; } })
    .sort((left, right) => fs.statSync(right).mtimeMs - fs.statSync(left).mtimeMs);
  const start = onPath.map(throughShim).find(Boolean) ?? installed().map(throughShim).find(Boolean);
  if (!start) throw new Error(name + ' was not found on this PC. Install it, or choose its program file under AI.');
  found.set(kind, start);
  return start;
}

const ready = new Ready();
process.once('exit', () => ready.close(true));
const closeClients = (all) => ready.close(all);

// How a program is started, and what has to stay the same for one that already runs to do as well.
function startOf(kind, chosen, args, { folder, extra = {} }) {
  const start = findClient(kind, chosen), { hidden, files } = clients[kind];
  const all = [...start.args, ...args], given = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !hidden.test(key))), ...(start.node && { ELECTRON_RUN_AS_NODE: '1' }), ...extra };
  return { command: start.command, args: all, folder, env: given, key: JSON.stringify([start.command, all, folder, given]), files: [start.command, ...start.args.filter((arg) => path.isAbsolute(arg)), ...files?.() ?? []] };
}

// One running client that exchanges a JSON message per line. It works on one task at a time, see begin.
class Link {
  // keep: it may have waited already, and it can wait again for the next task.
  static open(kind, chosen, args, { keep = false, ...options }) {
    const start = startOf(kind, chosen, args, options), open = () => new Link(kind, chosen, args, { ...options, start });
    return (keep ? ready.take({ ...start, open }) : open()).begin(options);
  }

  static warm(kind, chosen, args, options) {
    const start = startOf(kind, chosen, args, options);
    return ready.warm({ ...start, open: () => new Link(kind, chosen, args, { ...options, start }) });
  }

  constructor(kind, chosen, args, { onMessage, start, ...options }) {
    start ??= startOf(kind, chosen, args, options);
    const { name } = clients[kind];
    fs.mkdirSync(start.folder, { recursive: true });
    this.name = name;
    this.next = 0;
    this.waiting = new Map();
    this.early = [];
    this.child = spawn(start.command, start.args, { cwd: start.folder, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: start.env });
    let problem = '';
    this.child.stderr.setEncoding('utf8').on('data', (text) => { problem = (problem + text).slice(-600); });
    this.child.stdin.on('error', () => {});
    this.closed = new Promise((_, reject) => { this.fail = reject; });
    this.closed.catch(() => {});
    const broke = (text) => { this.gone = true; this.end(new Error(name + text)); };
    this.child.once('error', (error) => broke(' could not start. ' + error.message));
    this.child.once('exit', () => broke(' stopped unexpectedly.' + (problem ? ' ' + problem.trim().split('\n').at(-1).slice(0, 300) : '')));
    this.abort = () => this.close();
    this.receive = (message) => onMessage(message, this);
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      this.receive(message);
    });
  }

  // work: what the messages of this one task go to.
  begin({ signal, work = {} }) {
    this.work = work;
    this.signal = signal;
    for (const part of [this.child, this.child.stdin, this.child.stdout, this.child.stderr]) part.ref?.();
    if (signal?.aborted) this.close();
    signal?.addEventListener('abort', this.abort, { once: true });
    for (const message of this.early.splice(0)) this.receive(message);
    return this;
  }

  // It waits for a task and does not keep WormDive from ending.
  rest() {
    this.signal?.removeEventListener('abort', this.abort);
    this.work = this.signal = this.last = null;
    for (const part of [this.child, this.child.stdin, this.child.stdout, this.child.stderr]) part.unref?.();
  }

  // well: its conversation came to its end, so it can take the next task.
  done(well) { return well && !this.gone && !this.signal?.aborted ? ready.give(this) : this.close(); }

  send(message) { if (!this.child.stdin.destroyed) this.child.stdin.write(JSON.stringify(message) + '\n'); }

  // Send a request and wait for the reply that carries its number.
  ask(build, timeout = 20_000) {
    const id = String(++this.next);
    const reply = new Promise((resolve, reject) => this.waiting.set(id, { resolve, reject }));
    this.send(build(id));
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(this.name + ' did not answer in time.')), timeout); });
    return Promise.race([reply, this.closed, late]).finally(() => { clearTimeout(timer); this.waiting.delete(id); });
  }

  answer(id, error, value) {
    const waiting = this.waiting.get(String(id));
    if (error) waiting?.reject(error instanceof Error ? error : new Error(error));
    else waiting?.resolve(value);
  }

  end(error) { this.fail(this.signal?.aborted ? new DOMException('Aborted', 'AbortError') : error); }

  close() {
    this.gone = true;
    this.signal?.removeEventListener('abort', this.abort);
    this.end(new Error(this.name + ' was closed.'));
    this.child.kill();
  }
}

// How a program was started for the last task, to start the next one ahead in the same way
const recent = new Map(), sameChoice = ({ program, model, effort, webSearch, folder }) => JSON.stringify([program, model, effort, webSearch, folder]);

const problem = (message, limit) => Object.assign(new Error(message), { limit });

const fastTier = ({ serviceTiers = [], defaultServiceTier: usual }) => {
  const tier = serviceTiers.find(({ id, name }) => id !== usual && /\bfast\b/i.test(name));
  return tier && { fast: { id: tier.id, about: tier.description ?? '' } };
};

// Codex reports that it will try again, which can take a minute. Whether that is because the AI has too much to do, and not a short break in the connection.
const tooMany = ({ codexErrorInfo: info } = {}) => typeof info === 'string' ? /^(?:rateLimit|serverOverloaded)/i.test(info) : [429, 503, 529].includes(Object.values(info ?? {})[0]?.httpStatusCode);

// Codex speaks JSON-RPC and can call tools that this app provides.
const codex = {
  // What belongs to no conversation of the task at hand goes nowhere: one from before can still say something.
  onMessage(message, link) {
    if (message.id !== undefined && !message.method) return link.answer(message.id, message.error?.message, message.result);
    const { onNotice, onTool, thread } = link.work ?? {}, { threadId } = message.params ?? {}, ours = !!link.work && (threadId === undefined || threadId === thread);
    if (message.id === undefined) return ours ? onNotice?.(message.method, message.params) : undefined;
    const reply = (body) => link.send({ id: message.id, ...body });
    if (message.method === 'item/tool/call' && ours && onTool) return onTool(message.params.tool, message.params.arguments).then((result) => result.last ? link.last?.(message.params) : reply({ result: {
      success: !result.error,
      contentItems: [{ type: 'inputText', text: result.text }, ...(result.image ? [{ type: 'inputImage', imageUrl: 'data:' + (result.mime ?? 'image/jpeg') + ';base64,' + result.image }] : []), ...(result.image && result.recent ? [{ type: 'inputImage', imageUrl: 'data:image/jpeg;base64,' + result.recent }] : [])],
    } }), (error) => reply({ error: { code: -32000, message: error.message } }));
    // Only WormDive's own tools may act, so its approvals always apply.
    reply({ error: { code: -32601, message: 'WormDive does not allow this.' } });
  },
  open(options, onNotice, onTool, keep = false) {
    return Link.open('codex', options.program, ['app-server'], { ...options, keep, work: { onNotice, onTool }, onMessage: this.onMessage });
  },
  warm(options) {
    const link = Link.warm('codex', options.program, ['app-server'], { ...options, onMessage: this.onMessage });
    // One that did not come up is not kept. The task starts its own and tells what is wrong.
    if (link) this.start(link).then(({ signedIn }) => signedIn, () => false).then((fine) => { if (!fine && !link.work) link.close(); });
  },
  // Only once for each program, however many tasks it takes.
  start(link) { return link.started ??= this.greet(link); },
  async greet(link) {
    const call = (method, params = {}) => link.ask((id) => ({ id, method, params }));
    await call('initialize', { clientInfo: { name: 'wormdive', title: 'WormDive', version }, capabilities: { experimentalApi: true } });
    link.send({ method: 'initialized' });
    const { account, requiresOpenaiAuth } = await call('account/read');
    return { call, account, signedIn: !!account || !requiresOpenaiAuth };
  },
  async inspect(options) {
    const link = this.open(options);
    try {
      const { call, account, signedIn } = await this.start(link);
      if (!signedIn) throw problem('Codex is not signed in. ' + clients.codex.signIn);
      const { data } = await call('model/list');
      return {
        note: 'Using Codex' + (account?.planType ? ' with your ChatGPT ' + account.planType[0].toUpperCase() + account.planType.slice(1) + ' plan.' : ', signed in.'),
        models: data.filter(({ hidden }) => !hidden).sort((left, right) => right.isDefault - left.isDefault).map((model) => ({
          id: model.model, name: model.displayName, images: model.inputModalities?.includes('image') ?? null,
          efforts: LEVELS.filter((level) => model.supportedReasoningEfforts.some(({ reasoningEffort }) => reasoningEffort === level)),
          // A quicker way to the same model, which uses the plan faster.
          ...fastTier(model),
        })),
      };
    } finally { link.close(); }
  },
  // Turns off what Codex could do by itself. The user's own setup may connect other tools. They would act without WormDive's approvals.
  async setup(call, webSearch, on = []) {
    const own = (await call('config/read', { includeLayers: false })).config?.mcp_servers ?? {};
    const config = { web_search: webSearch ? 'live' : 'disabled' };
    for (const feature of ['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'computer_use', 'image_generation', 'multi_agent', 'view_image', 'tool_suggest', 'hooks', 'goals', 'memories', 'sleep_tool', 'multi_agent_v2'])
      config['features.' + feature] = on.includes(feature);
    // Helpers of its own would use up the plan, and none of this is about the user's desktop.
    Object.assign(config, { 'agents.enabled': false, include_environment_context: false, 'skills.include_instructions': false, 'features.default_mode_request_user_input': false });
    // Codex would tell the model that files can only be read. That is true for its own tools, which are off, but the model
    // took it for WormDive's tools too and refused to save anything. WormDive asks the user itself where that is needed.
    config.include_permissions_instructions = false;
    for (const name of Object.keys(own)) if (/^[\w-]+$/.test(name)) config['mcp_servers.' + name + '.enabled'] = false;
    return config;
  },
  // One picture from the image feature of Codex. It counts toward the user's ChatGPT plan. Without a picture, the answer is what Codex said.
  async draw(options, { prompt, pictures = [], signal }) {
    const { promise: done, resolve: finish, reject: failTurn } = Promise.withResolvers();
    done.catch(() => {});
    let said = '', data = '', limit = false;
    const link = this.open({ ...options, signal: AbortSignal.any([AbortSignal.timeout(300_000), ...(signal ? [signal] : [])]) }, (method, params) => {
      const item = params?.item;
      if (method === 'item/completed' && item.type === 'agentMessage') said = item.text;
      if (method === 'item/completed' && item.type === 'imageGeneration') {
        data = item.result || data;
        // The same picture as a file, for a version that leaves it out of the message.
        if (!data && item.savedPath) try { data = fs.readFileSync(item.savedPath).toString('base64'); } catch { /* The answer in words is all there is. */ }
        limit ||= item.failure?.type === 'usageLimitExceeded';
        // Nothing after the picture is needed, so it uses no more of the plan.
        if (data) return finish();
      }
      if (method !== 'turn/completed') return;
      const { status, error } = params.turn, kind = typeof error?.codexErrorInfo === 'string' ? error.codexErrorInfo : '';
      if (limit || /limit|budget/i.test(kind)) return failTurn(problem('Your ChatGPT plan has reached its limit for pictures.', 'quota'));
      if (status === 'completed') return finish();
      failTurn(problem(error?.message ?? 'Codex stopped before the picture was finished.', kind === 'unauthorized' || kind === 'serverOverloaded' ? 'unavailable' : undefined));
    });
    try {
      const { call, signedIn } = await this.start(link);
      if (!signedIn) throw problem('Codex is not signed in. ' + clients.codex.signIn, 'unavailable');
      const { thread } = await call('thread/start', {
        cwd: options.folder, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never', config: await this.setup(call, false, ['image_generation']), ...(options.model && { model: options.model }),
        baseInstructions: 'Make exactly one picture for the user with your image generation tool, at once and without questions. ' + (pictures.length ? 'Change the attached picture as the user says and keep everything else as it is. ' : '') +
          'Never write code or a file instead. If you may not make it, say why in one short sentence.',
      });
      link.work.thread = thread.id;
      await call('turn/start', { threadId: thread.id, input: [{ type: 'text', text: prompt }, ...pictures.map(({ image, mime }) => ({ type: 'image', url: 'data:' + mime + ';base64,' + image }))] });
      await Promise.race([done, link.closed]);
      return { data, text: said };
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error.name === 'AbortError') throw problem('The picture took too long.', 'unavailable');
      throw error;
    } finally { link.close(); }
  },
  // talk(turn): what the conversation is made of. turn(input, signal) gives the answer to one input. Without it, there is one turn.
  // onBusy: the AI has too much to do, and the answer will be late. handsOver: another account can take over at once, so nobody waits for this one.
  async run(options, { system, tools, onTool, onText, onWords, onUsage, onBusy, handsOver, webSearch, talk, ...first }) {
    let last = '', writing = {}, well = false, call, late;
    const turns = new Turns((turn) => { if (turn.id) call('turn/interrupt', { threadId: link.work.thread, turnId: turn.id }).catch(() => {}); });
    const link = this.open(options, (method, params) => {
      if (method === 'error' && params.willRetry && tooMany(params.error) && turns.now && !turns.now.over && (!turns.now.id || params.turnId === turns.now.id)) {
        if (handsOver) return turns.ended()?.reject(problem('The AI has too many requests right now.', 'rate'));
        // Often it goes on right away.
        late ??= setTimeout(() => onBusy?.(), 2000);
      }
      if (['item/started', 'item/agentMessage/delta', 'turn/completed'].includes(method)) { clearTimeout(late); late = undefined; }
      if (method === 'turn/started' && turns.now && !turns.now.over) turns.now.id ??= params.turn?.id;
      if (method === 'item/started' && params.item?.type === 'agentMessage') writing = { id: params.item.id, phase: params.item.phase, text: '' };
      if (method === 'item/agentMessage/delta') {
        if (writing.id !== params.itemId) writing = { id: params.itemId, text: '' };
        writing.text += params.delta;
        if (writing.phase !== 'commentary') onWords?.(writing.text, writing.phase === 'final_answer');
      }
      if (method === 'item/completed' && params.item.type === 'agentMessage') { last = params.item.text; onText(last); }
      if (method === 'thread/tokenUsage/updated') {
        const total = params.tokenUsage?.total;
        if (total) onUsage({ input: total.inputTokens, output: total.outputTokens, cached: total.cachedInputTokens });
      }
      if (method === 'turn/completed') {
        const { id, status, error } = params.turn;
        // The late end of a turn from before
        if (id && turns.now?.id && id !== turns.now.id) return;
        const turn = turns.ended();
        if (!turn) return;
        well = turn.ending || status === 'completed';
        if (well) return turn.resolve(last);
        const kind = typeof error?.codexErrorInfo === 'string' ? error.codexErrorInfo : '';
        turn.reject(problem(error?.message ?? 'Codex stopped before it finished.',
          /(?:usage|spend)Limit|SpendLimit|sessionBudget/i.test(kind) ? 'quota' : /rateLimit|serverOverloaded/i.test(kind) ? 'rate' : kind === 'unauthorized' ? 'unavailable' : undefined));
      }
    }, onTool, true);
    try {
      const started = await this.start(link);
      ({ call } = started);
      if (!started.signedIn) throw problem('Codex is not signed in. ' + clients.codex.signIn, 'unavailable');
      // The task is over. Codex tells what it used only when the turn ends, and an answer to the call would make it think once more.
      link.last = ({ threadId, turnId }) => {
        const turn = turns.now;
        Object.assign(turn, { ending: true, id: turn.id ?? turnId });
        call('turn/interrupt', { threadId, turnId }).catch(() => {});
        setTimeout(() => { well ||= turn === turns.now; turn.resolve(last); }, 800).unref();
      };
      const config = await this.setup(call, webSearch);
      const offer = (list) => list.map(({ name, description, schema }) => ({ type: 'function', name, description, inputSchema: schema })), offered = offer(tools);
      // Codex sorts the tools of a group by name, and the groups too. The AI reads everything up to the first difference from its cache.
      // So what differs from request to request has a group of its own, behind the tools that are always the same.
      const differs = ({ name, now }) => now || name === 'more_tools';
      const groups = [['wormdive', 'The user\'s desktop, apps, and files.', tools.filter((tool) => !differs(tool))], ['wormdive_more', 'More tools for the user\'s desktop, apps, and files.', tools.filter(differs)]]
        .filter(([, , list]) => list.length).map(([name, description, list]) => ({ type: 'namespace', name, description, tools: offer(list) }));
      const begin = (dynamicTools, more) => call('thread/start', {
        cwd: options.folder, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never', baseInstructions: system, config: { ...config, ...more },
        ...(options.model && { model: options.model }), dynamicTools,
      });
      // Newer models call tools from a script. A picture in a result reaches such a script as a very long text, which costs
      // more than ten times as much and shows the model nothing. Tools in this group are called directly instead.
      const { thread } = await begin(groups,
        { 'features.code_mode.direct_only_tool_namespaces': ['wormdive', 'wormdive_more'] }).catch((error) => {
        // An older Codex does not know such groups.
        if (link.signal?.aborted || !/namespace|code_mode|config|invalid|unknown|variant|deserialize|missing field/i.test(error.message)) throw error;
        return begin(offered);
      });
      link.work.thread = thread.id;
      const turn = ({ text, pictures = [], image, mime = 'image/jpeg' }, signal) => turns.run(async (turn) => {
        last = '';
        well = false;
        const begun = await call('turn/start', {
          threadId: thread.id, ...(options.effort && { effort: options.effort }), ...(options.tier && { serviceTier: options.tier }),
          input: [{ type: 'text', text }, ...pictures.map((picture) => ({ type: 'image', url: 'data:' + picture.mime + ';base64,' + picture.image })), ...(image ? [{ type: 'image', url: 'data:' + mime + ';base64,' + image }] : [])],
        });
        turn.id ??= begun?.turn?.id;
        // It was broken off before it had a name.
        if (turn.left && !turn.over) turns.stop(turn);
      }, signal);
      return await Promise.race([talk ? talk(turn) : turn(first), link.closed]);
    } finally { clearTimeout(late); link.done(well); }
  },
};

// Claude Code's stream format. Its tools are an MCP server answered over the same pipe.
const claude = {
  start: (args) => [[
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence',
    '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--permission-mode', 'dontAsk', ...args,
  ], { ENABLE_TOOL_SEARCH: 'false', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING: '1' }],
  open(options, given, onMessage = () => {}, tools = [], onTool, keep = false) {
    const [args, extra] = this.start(given);
    const link = Link.open('claude', options.program, args, {
      ...options, extra, keep, work: { onMessage, mcp: (message) => answerTools(message, { tools, onTool, onLast: () => link.last?.() }) }, onMessage: this.onMessage,
    });
    return link;
  },
  onMessage(message, link) {
    // It may ask for the tools before there is a task. They are not known yet.
    if (!link.work) return void link.early.push(message);
    const { onMessage, mcp } = link.work;
    if (message.type === 'control_response') {
      const { request_id: id, subtype, error, response } = message.response;
      return link.answer(id, subtype === 'error' ? error || 'Claude Code refused the request.' : null, response);
    }
    if (message.type !== 'control_request') return onMessage(message, link);
    const reply = (body) => link.send({ type: 'control_response', response: { request_id: message.request_id, ...body } });
    const { subtype, message: inner } = message.request;
    if (subtype !== 'mcp_message') return reply({ subtype: 'error', error: 'WormDive does not allow this.' });
    mcp(inner).then((result) => reply({ subtype: 'success', response: { mcp_response: { jsonrpc: '2.0', id: inner.id ?? 0, result } } }),
      (error) => reply({ subtype: 'success', response: { mcp_response: { jsonrpc: '2.0', id: inner.id ?? 0, error: { code: -32000, message: error.message } } } }));
  },
  hello: (link, more = {}) => link.ask((id) => ({ type: 'control_request', request_id: id, request: { subtype: 'initialize', ...more } }), 40_000),
  // Asks the program itself, so the saved sign-in is never opened here.
  signedIn(options) {
    return new Promise((resolve, reject) => {
      let start;
      try { start = findClient('claude', options.program); } catch (error) { return reject(error); }
      let output = '';
      const child = spawn(start.command, [...start.args, 'auth', 'status'], {
        windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 15_000,
        env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !clients.claude.hidden.test(key))), ...(start.node && { ELECTRON_RUN_AS_NODE: '1' }) },
      });
      child.stdout.on('data', (data) => { output += data; });
      child.once('error', reject);
      child.once('close', () => { try { resolve(!!JSON.parse(output).loggedIn); } catch { resolve(false); } });
    });
  },
  async inspect(options) {
    const link = this.open(options, ['--tools', '']);
    try {
      const [{ models = [] }, signedIn] = await Promise.all([this.hello(link), this.signedIn(options)]);
      return {
        note: signedIn ? 'Using Claude Code with the account signed in there.' : 'Claude Code is installed but not signed in. ' + clients.claude.signIn,
        models: models.map((model) => ({
          id: model.value, name: [model.displayName, model.value !== 'default' && model.description?.split(' · ')[0]].filter(Boolean).join(': '), images: true,
          efforts: LEVELS.filter((level) => model.supportsEffort && model.supportedEffortLevels?.includes(level)),
        })),
      };
    } finally { link.close(); }
  },
  async run(options, { system, tools, onTool, onText, onUsage, onEvent, webSearch, talk, ...first }) {
    const none = { input: 0, output: 0, cached: 0 };
    let spent = none, latest = none, now = none, before = none;
    const turns = new Turns(() => { link.ask((id) => ({ type: 'control_request', request_id: id, request: { subtype: 'interrupt' } })).catch(() => {}); });
    const args = [
      ...(onEvent ? ['--include-partial-messages'] : []), '--mcp-config', JSON.stringify({ mcpServers: { wormdive: { type: 'sdk', name: 'wormdive' } } }),
      '--tools', webSearch ? 'WebSearch' : '', '--allowedTools', 'mcp__wormdive' + (webSearch ? ',WebSearch' : ''), '--system-prompt', system,
      ...(options.model && options.model !== 'default' ? ['--model', options.model] : []), ...(options.effort ? ['--effort', options.effort] : []),
    ];
    const link = this.open(options, args, (message) => {
      if (message.type === 'stream_event') {
        if (message.parent_tool_use_id) return;
        // The total comes only when Claude ends by itself, so what each answer reports is added up until then.
        const { type, message: begun, usage = begun?.usage } = message.event ?? {};
        if (type === 'message_start') { spent = { ...now }; }
        if ((type === 'message_start' || type === 'message_delta') && usage) {
          const more = { input: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0), output: usage.output_tokens ?? 0, cached: usage.cache_read_input_tokens ?? 0 };
          latest = type === 'message_start' ? more : { ...latest, input: Math.max(latest.input, more.input), cached: Math.max(latest.cached, more.cached), output: more.output };
          now = { input: spent.input + latest.input, output: spent.output + latest.output, cached: spent.cached + latest.cached };
          onUsage(now);
        }
        onEvent?.(message.event);
        return;
      }
      if (message.type === 'assistant') {
        const said = message.message.content.filter(({ type }) => type === 'text').map((part) => part.text).join('\n').trim();
        if (said && !message.error) onText(said);
      }
      if (message.type === 'result') {
        const { usage = {} } = message;
        const turn = turns.ended();
        // One that was broken off reports less than it used.
        if (turn) {
          now = {
            input: before.input + (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
            output: before.output + (usage.output_tokens ?? 0), cached: before.cached + (usage.cache_read_input_tokens ?? 0),
          };
          onUsage(now);
        }
        before = now;
        if (!turn) return;
        if (!message.is_error && message.subtype === 'success') return turn.resolve(message.result);
        const detail = String(message.result || message.errors?.join(' ') || 'Claude Code stopped before it finished.').slice(0, 400);
        turn.reject(problem(detail, /(?:usage|session|weekly|spend\w*) limit|hit your limit|out of (?:extra )?(?:usage|credit)/i.test(detail) ? 'quota'
          : /rate limit|overloaded|\b(?:429|529)\b/i.test(detail) ? 'rate' : /log ?in|sign ?in|authenticat|\b401\b/i.test(detail) ? 'unavailable' : undefined));
      }
    }, tools, onTool, true);
    if (tools.length) recent.set('claude', { fits: sameChoice(options), args });
    // What the last answer used is reported right after its call.
    link.last = () => { const turn = turns.now; setTimeout(() => turn.resolve(''), 60); };
    try {
      await this.hello(link, { sdkMcpServers: ['wormdive'] });
      const turn = ({ text, pictures = [], image, mime = 'image/jpeg' }, signal) => turns.run(async () => link.send({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [
        { type: 'text', text }, ...pictures.map((picture) => ({ type: 'image', source: { type: 'base64', media_type: picture.mime, data: picture.image } })), ...(image ? [{ type: 'image', source: { type: 'base64', media_type: mime, data: image } }] : []),
      ] } }), signal);
      return await Promise.race([talk ? talk(turn) : turn(first), link.closed]);
    } finally {
      link.close();
      // It can hold only one conversation. While one short request follows the other, as in a meeting that is translated, the next one is started right away.
      if (link.often && !options.signal?.aborted) this.warm(options, args);
    }
  },
  // The instructions are part of how it is started. They are the same as the last time, or else this one is not used.
  warm(options, args = recent.get('claude')?.fits === sameChoice(options) ? recent.get('claude').args : null) {
    if (!args) return;
    const [all, extra] = this.start(args);
    Link.warm('claude', options.program, all, { ...options, extra, onMessage: this.onMessage });
  },
};

// The program shows its own sign-in in its own window. WormDive has no part in it.
// Opens it in a window of its own. The programs have a command that goes straight to the sign-in in the browser.
function openClient(kind, chosen) {
  const { command, args, env: given } = startOf(kind, chosen, clients[kind].signInArgs ?? [], {});
  spawn('cmd.exe', ['/d', '/c', 'start', '"Sign in to ' + clients[kind].name + '"', '"' + command + '"', ...args.map((arg) => '"' + arg + '"')], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true, cwd: env('USERPROFILE') || undefined, env: given }).unref();
}

// 'missing', 'signed-out', or 'ready'. The program itself says so, and the saved sign-in is never opened here.
function clientState(kind, chosen) {
  let start;
  try { start = startOf(kind, chosen, clients[kind].statusArgs ?? [], {}); } catch { return Promise.resolve('missing'); }
  if (!clients[kind].statusArgs) return Promise.resolve('ready');
  return new Promise((resolve) => {
    const child = spawn(start.command, start.args, { windowsHide: true, stdio: 'ignore', timeout: 15_000, env: start.env });
    child.once('error', () => resolve('missing'));
    child.once('close', (code) => resolve(code === 0 ? 'ready' : 'signed-out'));
  });
}

const drivers = { codex, claude };
for (const [kind, { args }] of Object.entries(clients)) if (args) drivers[kind] = acpDriver(kind, { Link, clients, problem, LEVELS, recent, sameChoice });
const inspectClient = (kind, options) => drivers[kind].inspect(options);
const runClient = (kind, options, task) => drivers[kind].run(options, task);

// Starts one while the user still talks or types. Nothing is sent to the AI, and a failure only means that it starts later.
function warmClient(kind, options) { try { drivers[kind].warm?.(options); } catch { /* The task says what is wrong. */ } }

const drawWithClient = (options, task) => codex.draw(options, task);
function hasClient(kind, chosen) { try { return !!findClient(kind, chosen); } catch { return false; } }

module.exports = { clients, findClient, openClient, clientState, throughShim, inspectClient, runClient, warmClient, closeClients, drawWithClient, hasClient, acpDriver, Link };
