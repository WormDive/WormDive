const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { throughShim } = require('../src/ai-clients.cjs');
const { configFor, listModels, runProvider } = require('../src/providers.cjs');
const { ProviderRouter } = require('../src/provider-router.cjs');

const program = path.join(__dirname, 'fixtures', 'fake-client.cjs');
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-clients-'));
test.after(() => fs.rmSync(folder, { recursive: true, force: true }));
const config = (kind) => ({ ...configFor(kind, { model: 'm1', effort: 'low', base: program }, ''), folder, webSearch: false });
function task(mode = '') {
  process.env.FAKE_MODE = mode;
  const ran = [];
  const controller = {
    message() {}, observe: async () => ({ text: { frameId: 'next' }, image: 'NEW' }),
    runTool: async (_session, name, args) => { ran.push([name, args]); return { text: { performed: true } }; },
  };
  return { ran, options: { controller, session: { mode: 'control' }, prompt: 'Click it', context: '', progress: { remaining: 48, effects: [] }, signal: new AbortController().signal } };
}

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
      assert.equal(thread.config['features.shell_tool'], false);
      assert.equal(thread.config['mcp_servers.personal.enabled'], false);
      assert.equal(turn.effort, 'low');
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
