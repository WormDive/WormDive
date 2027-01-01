const test = require('node:test');
const { Remarks } = require('../src/remarks.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { throughShim, runClient, warmClient, closeClients, clients } = require('../src/ai-clients.cjs');
const { Ready } = require('../src/ai-ready.cjs');
const { configFor, listModels, runProvider } = require('../src/providers.cjs');
const { ProviderRouter } = require('../src/provider-router.cjs');

// A program only waits for the next task when there is memory to spare. That must not depend on what else runs on this PC.
os.freemem = () => 8 * 1024 ** 3;
const program = path.join(__dirname, 'fixtures', 'fake-client.cjs');
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-clients-'));
// Windows holds the folder of a program that has just ended for a moment.
test.after(() => { closeClients(true); fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const config = (kind) => ({ ...configFor(kind, { model: 'm1', effort: 'low', base: program }, ''), folder, webSearch: false });
function task(mode = '') {
  process.env.FAKE_MODE = mode;
  const ran = [];
  let looks = 0;
  const controller = {
    message() {}, observe: async () => ({ text: { frameId: 'next' }, image: 'NEW' + ++looks }),
    runTool: async (_session, name, args) => { ran.push([name, args]); return { text: { performed: true } }; },
  };
  return { ran, options: { controller, session: { mode: 'control' }, prompt: 'Click it', context: '', progress: { remaining: 48, effects: [] }, signal: new AbortController().signal } };
}

test('an AI with too many requests is not waited for in silence, and another account takes over at once', async () => {
  const wait = async (mode) => {
    const { options } = task(mode), told = [];
    options.controller.message = (role, text) => told.push(text);
    const answer = await runProvider({ ...options, config: config('codex'), waitForRate: true });
    return [answer, told.filter((text) => /too many requests/.test(text)).length];
  };
  assert.deepEqual(await wait('busy'), ['Here now.', 1]);
  assert.deepEqual(await wait('busy-short'), ['Here now.', 0], 'What goes on right away is not worth a word');
  assert.deepEqual(await wait('busy-line'), ['Here now.', 0]);
  const { options } = task('busy'), used = [], began = Date.now();
  const answer = await new ProviderRouter().run({
    ...options, onAccount: (account, previous) => used.push([account.provider, previous?.limit]),
    pool: { provider: 'codex', fallbackEnabled: true, accounts: [{ id: 'default', provider: 'codex' }, { id: 'default', provider: 'openai' }],
      resolve: ({ provider }) => provider === 'codex' ? config('codex') : configFor('openai', { model: 'm' }, 'k') },
    fetcher: async () => Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done with the key' }] }] }),
  });
  assert.equal(answer, 'Done with the key');
  assert.deepEqual(used, [['codex', undefined], ['openai', 'rate']]);
  assert.ok(Date.now() - began < 2400);
});

for (const kind of ['codex', 'claude']) {
  test(kind + ' runs a task with WormDive tools, returns the new screen, and reports use', async () => {
    const { ran, options } = task();
    const answer = JSON.parse(await runProvider({ ...options, config: config(kind) }));
    assert.deepEqual(ran, [['click', { x: 5, y: 6 }]]);
    assert.match(JSON.stringify(answer.tool), /NEW/);
    assert.match(JSON.stringify(answer.input), /Click it.*NEW/);
    assert.deepEqual([options.progress.input, options.progress.output, options.progress.cached, options.progress.calls], [90, 9, 30, 2]);
    if (kind === 'codex') {
      const { thread, turn } = answer.input;
      assert.equal(answer.refused, true);
      assert.equal(thread.sandbox, 'read-only');
      // Codex sorts tools and groups by name. What differs between requests comes last, so the AI can reuse what it has read of the rest.
      const groups = thread.dynamicTools.map(({ name, tools }) => [name, tools.map((tool) => tool.name)]);
      assert.deepEqual(groups.map(([name]) => name), ['wormdive', 'wormdive_more']);
      assert.ok(groups[0][1].includes('click') && groups[1][1].includes('more_tools') && !groups[0][1].includes('more_tools'));
      assert.deepEqual(thread.config['features.code_mode.direct_only_tool_namespaces'], groups.map(([name]) => name));
      // Otherwise the model believes that WormDive cannot save files either.
      assert.equal(thread.config.include_permissions_instructions, false);
      assert.equal(thread.config['features.shell_tool'], false);
      assert.equal(thread.config['mcp_servers.personal.enabled'], false);
      assert.equal(turn.effort, 'low');
      assert.ok(!('serviceTier' in turn), 'Fast mode is only used when it was turned on');
      const { options: more } = task();
      assert.equal(JSON.parse(await runProvider({ ...more, config: { ...config(kind), tier: 'priority' } })).input.turn.serviceTier, 'priority');
    } else {
      assert.equal(answer.args[answer.args.indexOf('--tools') + 1], '');
      assert.equal(answer.args[answer.args.indexOf('--effort') + 1], 'low');
      assert.ok(answer.tools.includes('click'));
    }
  });

  test(kind + ' still reports its use when the last step ends the task', async () => {
    const { options } = task('last'), began = Date.now();
    assert.equal(await runProvider({ ...options, config: config(kind) }), 'All done.');
    assert.ok(Date.now() - began < 5000);
    assert.deepEqual([options.progress.input, options.progress.output, options.progress.cached, options.progress.calls], [70, 7, 20, 1]);
  });

  test(kind + ' hands over to an API key when its plan runs out, and stops at once when cancelled', async () => {
    const { options } = task('limit');
    const router = new ProviderRouter();
    const used = [];
    const answer = await router.run({
      ...options, onAccount: (account, previous) => used.push([account.provider, previous?.limit]),
      pool: { provider: kind, fallbackEnabled: true, accounts: [{ id: 'default', provider: kind }, { id: 'default', provider: 'openai' }],
        resolve: ({ provider }) => provider === kind ? config(kind) : configFor('openai', { model: 'm' }, 'k') },
      fetcher: async () => Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done with the key' }] }] }),
    });
    assert.equal(answer, 'Done with the key');
    assert.deepEqual(used, [[kind, undefined], ['openai', 'quota']]);
    const stopped = task('hang');
    const abort = new AbortController();
    const running = runProvider({ ...stopped.options, config: config(kind), signal: abort.signal });
    setTimeout(() => abort.abort(), 700);
    await assert.rejects(running, { name: 'AbortError' });
  });

  test(kind + ' lists its models and levels', async () => {
    task();
    const { models, note } = await listModels(config(kind), new AbortController().signal);
    assert.equal(models.length, 1);
    assert.deepEqual(models[0].efforts, kind === 'codex' ? ['low'] : ['low', 'high']);
    assert.deepEqual(models[0].fast, kind === 'codex' ? { id: 'priority', about: '2x speed' } : undefined);
    assert.match(note, /^Using/);
  });
}

test('a client that is missing or signed out says so, and an npm install is found through its .cmd', async () => {
  await assert.rejects(listModels({ ...config('codex'), program: path.join(folder, 'gone.exe') }), /no longer there/);
  task('out');
  await assert.rejects(listModels(config('codex')), /not signed in/);
  fs.mkdirSync(path.join(folder, 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'node_modules', 'cli.js'), '');
  fs.writeFileSync(path.join(folder, 'claude.cmd'), '@"%_prog%"  "%dp0%\\node_modules\\cli.js" %*');
  assert.deepEqual(throughShim(path.join(folder, 'claude.cmd')).args, [path.join(folder, 'node_modules', 'cli.js')]);
});

const tools = [{ name: 'click', description: 'Clicks', schema: { type: 'object', properties: {} } }];
const plain = (kind, text, more = {}, log = []) => runClient(kind, { ...config(kind), ...more }, {
  system: 'Be brief.', tools, text, webSearch: false, onText() {}, onUsage() {}, onEvent() {}, onTool: async (name) => { log.push(name); return { text: 'ok' }; },
}).then(JSON.parse);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const ended = async (pid) => { for (let i = 0; i < 40 && alive(pid); i++) await new Promise((done) => setTimeout(done, 50)); return !alive(pid); };

test('Codex takes one task after the other, each in a conversation of its own, and hears nothing of the one before', async () => {
  process.env.FAKE_MODE = 'chatty';
  const called = [], one = await plain('codex', 'First', {}, called), two = await plain('codex', 'Second', { model: 'm2' }, called);
  assert.equal(two.pid, one.pid, 'The program is still there');
  assert.notEqual(two.input.turn.threadId, one.input.turn.threadId);
  assert.deepEqual([two.input.turn.input[0].text, two.input.thread.model], ['Second', 'm2']);
  assert.deepEqual(called, ['click', 'click'], 'What the old conversation still wants to do is refused');
  // Two at once need two programs.
  const both = await Promise.all([plain('codex', 'A'), plain('codex', 'B')]);
  assert.notEqual(both[0].pid, both[1].pid);
  // A task that was stopped takes its program with it.
  process.env.FAKE_MODE = 'hang';
  const abort = new AbortController(), running = plain('codex', 'Hang', { signal: abort.signal });
  setTimeout(() => abort.abort(), 400);
  await assert.rejects(running, { name: 'AbortError' });
  closeClients();
  assert.ok(await ended(one.pid) && await ended(both[0].pid) && await ended(both[1].pid), 'None of them is left behind');
});

test('another account or other settings end a program that waits', async (t) => {
  process.env.FAKE_MODE = '';
  const signIn = path.join(folder, 'auth.json'), { files } = clients.codex;
  t.after(() => { clients.codex.files = files; });
  clients.codex.files = () => [signIn];
  fs.writeFileSync(signIn, 'one');
  const before = await plain('codex', 'First');
  assert.equal((await plain('codex', 'Second')).pid, before.pid);
  fs.writeFileSync(signIn, 'another');
  const after = await plain('codex', 'Third');
  assert.notEqual(after.pid, before.pid);
  assert.ok(await ended(before.pid));
});

test('a program is started while the user still talks, and then the task does not wait for it', async (t) => {
  t.after(() => { delete process.env.FAKE_BOOT; });
  process.env.FAKE_MODE = '';
  process.env.FAKE_BOOT = '600';
  const took = async (work) => { const began = Date.now(); const result = await work(); return [Date.now() - began, result]; };
  for (const kind of ['codex', 'claude']) {
    closeClients();
    const [cold, { pid }] = await took(() => plain(kind, 'First'));
    if (kind === 'codex') closeClients();
    warmClient(kind, config(kind));
    warmClient(kind, config(kind));
    await new Promise((done) => setTimeout(done, 1100));
    const [ready, next] = await took(() => plain(kind, 'Second'));
    assert.ok(cold > 600 && ready < 400, kind + ': ' + cold + ' and ' + ready + ' ms');
    assert.notEqual(next.pid, pid);
  }
});

test('programs that wait are few, leave after a while, and go when memory is short', async () => {
  const opened = [], link = (name) => { const { promise, reject } = Promise.withResolvers(); return { name, closed: promise, rest() {}, close() { if (this.gone) return; this.gone = true; opened.push('-' + name); reject(new Error('closed')); } }; };
  const how = (name) => ({ key: name, files: [], open: () => { opened.push('+' + name); return link(name); } });
  let room = true;
  const ready = new Ready({ stay: 80, room: () => room });
  for (const name of ['a', 'b', 'c']) ready.warm(how(name));
  assert.deepEqual(opened, ['+a', '+b', '+c', '-a'], 'At most two');
  const b = ready.take(how('b'));
  assert.equal(b.name, 'b');
  await new Promise((done) => setTimeout(done, 150));
  assert.deepEqual(opened.slice(4), ['-c'], 'One at work stays');
  room = false;
  ready.give(b);
  assert.equal(ready.warm(how('d')), null);
  assert.deepEqual(opened.slice(5), ['-b']);
});

test('codex passes on the words of its final answer while it writes them, and that a tool comes first', async () => {
  const { options } = task('words'), words = [];
  assert.equal(await runProvider({ ...options, config: config('codex'), onWords: (text, sure) => words.push([text, sure]) }), 'It is b. Yes.');
  assert.deepEqual(words, [[null, undefined], ['It is ', true], ['It is b. ', true], ['It is b. Yes.', true]]);
});

for (const kind of ['codex', 'claude']) test('what the user says while ' + kind + ' works joins its conversation, and nothing is sent again', async () => {
  closeClients();
  const { options } = task('talk'), remarks = new Remarks(), began = Promise.withResolvers();
  let stopped = false;
  Object.assign(options.session, { remarks, log: [] });
  options.controller.runTool = async (session, _name, _args, signal) => {
    session.log.push('clicked Red');
    began.resolve();
    return new Promise((_, reject) => signal.addEventListener('abort', () => { stopped = true; reject(signal.reason); }, { once: true }));
  };
  const running = runProvider({ ...options, config: config(kind) });
  await began.promise;
  assert.equal(remarks.add({ text: 'No, the blue one' }), true);
  assert.equal(remarks.add({ text: 'And hurry' }), true);
  const { turns, input } = JSON.parse(await running), heard = JSON.stringify(input.turn?.input ?? input);
  assert.ok(stopped, 'The step under way stops at once');
  assert.equal(turns, 2, 'The same program goes on');
  assert.match(heard, /clicked Red.*No, the blue one.*And hurry/);
  assert.doesNotMatch(heard, /Click it/, 'The request is not sent a second time');
  assert.equal(remarks.open, false);
  // Ending the task still ends it at once.
  const { options: more } = task('talk'), abort = new AbortController(), started = Promise.withResolvers();
  closeClients();
  Object.assign(more.session, { remarks: new Remarks(), log: [] });
  more.controller.runTool = async (_session, _name, _args, signal) => { started.resolve(); return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })); };
  const ending = runProvider({ ...more, signal: abort.signal, config: config(kind) });
  await started.promise;
  abort.abort();
  await assert.rejects(ending, { name: 'AbortError' });
});
