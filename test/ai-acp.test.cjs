const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { runClient, inspectClient, closeClients, clients } = require('../src/ai-clients.cjs');
const { isOwn } = require('../src/ai-acp.cjs');
const { configFor, testProvider } = require('../src/providers.cjs');

// A program only waits for the next task when there is memory to spare. That must not depend on what else runs on this PC.
os.freemem = () => 8 * 1024 ** 3;
const program = path.join(__dirname, 'fixtures', 'acp-agent.cjs');
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-acp-'));
// Windows holds the files of a program that has just ended for a moment.
test.after(() => { closeClients(true); fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const tools = [{ name: 'look', description: 'Looks', schema: { type: 'object', properties: {} } }];
let logs = 0;

async function run(mode, more = {}, task = {}) {
  const log = path.join(folder, 'log' + ++logs), said = [], called = [];
  process.env.ACP_FIXTURE = mode;
  process.env.ACP_FIXTURE_LOG = log;
  const answer = await runClient('opencode', { program, folder, ...more }, {
    system: 'You are the system.', tools, text: 'Do it', onText: (text) => said.push(text), onUsage() {},
    onTool: async (name, args) => { called.push([name, args]); return { text: 'a tree' }; }, ...task,
  }).then((value) => value, (error) => error);
  const got = fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  return { answer, said, called, got, sent: (method) => got.find((message) => message.method === method)?.params };
}

test('An ACP program answers, sees the screen, and gets no access to files or a terminal', async () => {
  const { answer, said, sent } = await run('noise', {}, { image: 'AAAA', mime: 'image/png' });
  assert.equal(answer, 'Hello from the pretend agent.');
  assert.deepEqual(said, [answer]);
  assert.deepEqual(sent('initialize').clientCapabilities, { fs: { readTextFile: false, writeTextFile: false }, terminal: false });
  assert.deepEqual(sent('session/prompt').prompt.map(({ type }) => type), ['text', 'image']);
  assert.match((await run('files')).answer, /file: refused .*command: refused/s);
});

test('It uses the tools of WormDive, and nothing of its own', async () => {
  const used = await run('mcp');
  assert.match(used.answer, /Tools: look\. look said: a tree/);
  assert.deepEqual(used.called, [['look', {}]]);
  assert.match((await run('ask')).answer, /selected reject-once/);
  // Only the exact name of a tool of WormDive counts, whatever else is said about it.
  for (const name of ['wormdive_look', 'mcp__wormdive__look', 'wormdive/look', 'wormdive: look']) assert.equal(isOwn({ kind: 'other', title: name }, tools), true, name);
  for (const call of [{ title: 'look' }, { title: 'wormdive_look && calc' }, { title: 'echo wormdive_look' }, { title: 'wormdive_gone' }, { kind: 'execute', title: 'wormdive_look' }, {}]) assert.equal(isOwn(call, tools), false, JSON.stringify(call));
});

test('The settings for OpenCode turn off everything of its own', () => {
  const read = (more) => JSON.parse(clients.opencode.settings({ system: 'S', ...more }).OPENCODE_CONFIG_CONTENT);
  assert.deepEqual(read().agent.wormdive.permission, { '*': 'deny', 'wormdive_*': 'allow' });
  assert.equal(read().agent.wormdive.prompt, 'S');
  assert.equal(read().default_agent, 'wormdive');
  assert.equal(read({ webSearch: true }).permission.websearch, 'allow');
});

test('Models are listed and chosen, and one that is gone is named', async () => {
  process.env.ACP_FIXTURE = 'models';
  const { models, note } = await inspectClient('opencode', { program, folder });
  assert.deepEqual(models.map(({ id }) => id), ['model-1', 'model-2']);
  assert.doesNotMatch(note, /^Using/, 'It is never chosen without the user');
  assert.match((await run('models', { model: 'model-2' })).answer, /Model: model-2/);
  assert.match((await run('models', { model: 'gone' })).answer.message, /does not offer the model “gone”/);
});

test('One program takes several tasks, each in a conversation of its own', async () => {
  closeClients();
  const log = path.join(folder, 'several');
  Object.assign(process.env, { ACP_FIXTURE: 'mcp', ACP_FIXTURE_LOG: log });
  const called = [], one = (name) => runClient('opencode', { program, folder }, { system: 'S', tools, text: name, onText() {}, onUsage() {}, onTool: async () => { called.push(name); return { text: 'a tree' }; } });
  await one('First');
  await one('Second');
  const got = fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)), sent = (method) => got.filter((message) => message.method === method);
  assert.equal(sent('initialize').length, 1);
  assert.equal(sent('session/new').length, 2);
  assert.equal(new Set(sent('session/prompt').map(({ params }) => params.sessionId)).size, 2);
  assert.notDeepEqual(...sent('session/new').map(({ params }) => params.mcpServers), 'The key to the tools is a new one each time');
  assert.deepEqual(called, ['First', 'Second']);
  // The instructions are part of how it was started, so others need another one.
  await runClient('opencode', { program, folder }, { system: 'Other', tools, text: 'Third', onText() {}, onUsage() {}, onTool: async () => ({ text: '' }) });
  assert.equal(fs.readFileSync(log, 'utf8').match(/"initialize"/g).length, 2);
});

test('Problems are told in plain words, and a task ends at once when it is stopped', async () => {
  const out = (await run('signin')).answer;
  assert.match(out.message, /not signed in.*opencode auth login/);
  assert.equal(out.limit, 'unavailable');
  assert.match((await run('noimage', {}, { image: 'AAAA' })).answer.message, /cannot take pictures/);
  assert.match((await run('crash')).answer.message, /stopped unexpectedly.*crashed/);
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 700);
  assert.equal((await run('slow', { signal: abort.signal })).answer.name, 'AbortError');
  const last = await run('mcp', {}, { onTool: async () => ({ text: 'x', last: true }) });
  assert.equal(typeof last.answer, 'string');
  assert.ok(last.sent('session/cancel'));
});

test('Only who knows the key reaches the tools', async () => {
  let entry;
  process.env.ACP_FIXTURE = 'slow';
  const abort = new AbortController(), log = process.env.ACP_FIXTURE_LOG = path.join(folder, 'key');
  const running = runClient('opencode', { program, folder, signal: abort.signal }, { system: '', tools, text: 'x', onText() {}, onUsage() {}, onTool: async () => assert.fail('It was let in.') }).catch(() => {});
  for (let tries = 0; !entry && tries < 100; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    entry = fs.existsSync(log) && fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).find(({ method }) => method === 'session/new')?.params.mcpServers[0];
  }
  const answer = await new Promise((resolve) => {
    let text = '';
    const socket = net.connect(entry.env.find(({ name }) => name === 'WORMDIVE_TOOLS_PIPE').value, () => socket.write('wrong\n{"id":1,"method":"tools/call","params":{"name":"look"}}\n'));
    socket.on('data', (data) => { text += data; }).on('error', () => {}).on('close', () => resolve(text));
  });
  assert.equal(answer, '');
  abort.abort();
  await running;
});

test('A model that cannot see is kept as such, and is checked without a picture', async () => {
  const config = configFor('opencode', { model: 'm', base: program, blind: true }, '');
  assert.equal(config.blind, true);
  process.env.ACP_FIXTURE = 'noimage';
  process.env.ACP_FIXTURE_LOG = path.join(folder, 'blind');
  await assert.rejects(testProvider({ ...config, model: '', folder }, 'AAAA'), /did not use the image check/);
  assert.doesNotMatch(fs.readFileSync(path.join(folder, 'blind'), 'utf8'), /AAAA/);
});

test('An ACP program passes on its words while it writes them', async () => {
  const words = [], { answer } = await run('mcp', {}, { onWords: (text) => words.push(text) });
  assert.ok(words.length > 2);
  assert.equal(words[0], 'Hello ');
  assert.equal(words.at(-1).trim(), answer);
});

test('A turn can be broken off for what the user says, and the next one goes on in the same conversation', async () => {
  closeClients();
  const { answer, got } = await run('slow', {}, { onWords: () => {}, talk: async (turn) => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 600);
    await assert.rejects(turn({ text: 'First' }, stop.signal), { name: 'AbortError' });
    const again = new AbortController();
    setTimeout(() => again.abort(), 300);
    await assert.rejects(turn({ text: 'Second' }, again.signal), { name: 'AbortError' });
    return 'over';
  } });
  assert.equal(answer, 'over');
  const prompts = got.filter(({ method }) => method === 'session/prompt').map(({ params }) => params);
  assert.equal(prompts.length, 2);
  assert.equal(prompts[0].sessionId, prompts[1].sessionId);
  assert.equal(prompts[1].prompt[0].text, 'Second', 'The instructions are not sent again');
});
