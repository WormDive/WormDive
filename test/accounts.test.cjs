const assert = require('node:assert/strict');
const test = require('node:test');
const { providerProfiles, savedAccount, removeAccount, accountPlan } = require('../src/accounts.cjs');
const { ProviderRouter } = require('../src/provider-router.cjs');
const { accountLimit, configFor, retryTime } = require('../src/providers.cjs');

test('legacy profiles keep their model, encrypted key, and provider', () => {
  const group = providerProfiles('openai', { openai: { model: 'saved-model', secret: 'saved-encrypted-data' } });
  assert.equal(group.active, 'default');
  assert.equal(group.accounts[0].model, 'saved-model');
  assert.equal(group.accounts[0].secret, 'saved-encrypted-data');
  assert.equal(providerProfiles('anthropic', {}).accounts[0].name, 'Default');
});

test('accounts are independent, can be selected, and have a priority and eligibility for fallback', () => {
  const encrypt = (key) => 'encrypted:' + key;
  let group = providerProfiles('openai', {});
  const put = (input) => {
    group = savedAccount('openai', group, {
      model: 'model', base: '', key: '', removeKey: false, priority: 10,
      accountId: null, fallbackEnabled: true, includeInFallback: true,
      ...input,
    }, encrypt);
    return group.active;
  };
  const primary = put({ accountId: 'default', accountName: 'Primary', key: 'one' });
  const tertiary = put({ accountName: 'Tertiary', priority: 30, key: 'three' });
  const blocked = put({ accountName: 'Manual only', priority: 1, key: 'manual', includeInFallback: false });
  const secondary = put({ accountName: 'Secondary', priority: 20, key: 'two' });
  assert.deepEqual(group.accounts.map(({ secret }) => secret), ['encrypted:one', 'encrypted:three', 'encrypted:manual', 'encrypted:two']);
  put({ accountId: primary, accountName: 'Primary' });
  assert.deepEqual(accountPlan(group, () => true).accounts.map(({ id }) => id), [primary, secondary, tertiary]);
  assert.deepEqual(accountPlan({ ...group, fallbackEnabled: false }, () => true).accounts.map(({ id }) => id), [primary]);
  const removed = removeAccount('openai', { ...group, active: blocked }, blocked);
  assert.equal(removed.active, primary);
  assert.equal(removed.accounts.length, 3);
  assert.throws(() => put({ accountName: 'primary' }), /unique/);
});

test('rate and billing responses qualify for fallback, invalid credentials and unrelated 404s do not', () => {
  assert.equal(accountLimit(429, { error: { code: 'insufficient_quota' } }), 'quota');
  assert.equal(accountLimit(429, { error: { type: 'rate_limit_error' } }), 'rate');
  assert.equal(accountLimit(402, {}), 'quota');
  assert.equal(accountLimit(400, { error: { message: 'Your credit balance is too low to access the Anthropic API.' } }), 'quota');
  assert.equal(accountLimit(404, { code: 'insufficient_credits_for_paid_model' }), 'quota');
  for (const status of [401, 404, 500, 503]) assert.equal(accountLimit(status, { error: { code: 'invalid_api_key' } }), null);
  assert.equal(retryTime('25', 'rate', 1000), 26000);
  assert.equal(retryTime(null, 'rate', 1000), 61000);
});

function makePool(fallbackEnabled = true) {
  return {
    provider: 'openai', label: 'OpenAI', fallbackEnabled,
    accounts: [{ id: 'primary', name: 'Primary' }, { id: 'backup', name: 'Backup' }],
    resolve: (account) => configFor('openai', { model: 'test' }, 'key-' + account.id),
  };
}

function openAIAction(name, id, args) {
  return Response.json({ output: [{ type: 'function_call', name, call_id: id, arguments: JSON.stringify(args) }] });
}

const completed = () => Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done' }] }] });

test('a mid-task limit switches accounts from a fresh frame without replaying a completed click', async () => {
  const router = new ProviderRouter();
  const path = [];
  const events = [];
  const actions = [];
  let frames = 0;
  const session = { mode: 'control' };
  const controller = {
    observe: async (current) => {
      assert.equal(current, session);
      frames++;
      return { text: { frameId: 'frame-' + frames }, image: 'image-' + frames };
    },
    runTool: async (_current, name, args) => {
      actions.push([name, args.frameId]);
      return { text: { performed: true } };
    },
  };
  const options = {
    pool: makePool(), controller, session, prompt: 'Click here, then type in the test window.',
    context: '', signal: new AbortController().signal,
    progress: { remaining: 48, effects: [] },
    onAccount: (account, previous) => events.push([account.id, previous?.limit]),
    fetcher: async (_url, { headers, body }) => {
      path.push(headers.authorization);
      const request = JSON.parse(body);
      if (path.length === 1) return openAIAction('click', 'click1', { frameId: 'frame-1', x: 20, y: 40 });
      if (path.length === 2) {
        assert.equal(request.input.at(-1).call_id, 'click1');
        return Response.json({ error: { code: 'insufficient_quota' } }, { status: 429 });
      }
      if (path.length === 3) {
        assert.equal(request.input.length, 1);
        assert.match(request.input[0].content[0].text, /click was performed/);
        assert.match(request.input[0].content[1].image_url, /image-3$/);
        return openAIAction('type_text', 'type1', { frameId: 'frame-3', text: 'test' });
      }
      return completed();
    },
  };
  assert.equal(await router.run(options), 'Done');
  assert.deepEqual(path, ['Bearer key-primary', 'Bearer key-primary', 'Bearer key-backup', 'Bearer key-backup']);
  assert.deepEqual(events, [['primary', undefined], ['backup', 'quota']]);
  assert.deepEqual(actions, [['click', 'frame-1'], ['type_text', 'frame-3']]);

  const nextTask = { ...options, progress: { remaining: 48, effects: [] } };
  let selected;
  const checkRoute = async (expected) => {
    await router.run({ ...nextTask, onAccount: (account) => { selected = account.id; }, fetcher: async () => completed() });
    assert.equal(selected, expected);
  };
  await checkRoute('backup');
  router.reset('openai', 'primary');
  await checkRoute('primary');
});

test('a server that is down or refuses the key gives way to the backup', async () => {
  // Side by side, since each failure is tried three times first.
  await Promise.all([401, 503, 'dropped'].map(async (failure) => {
    const seen = [];
    await assert.rejects(new ProviderRouter().run({
      pool: makePool(true), controller: { observe: async () => ({ text: {}, image: 'frame' }) },
      session: { mode: 'guide' }, prompt: 'Guide', signal: new AbortController().signal,
      progress: { remaining: 48, effects: [] },
      onAccount: (account, previous) => seen.push([account.id, previous?.limit]),
      fetcher: async () => { if (failure === 'dropped') throw new TypeError('fetch failed'); return Response.json({ error: { message: 'test response' } }, { status: failure }); },
    }), /Nothing else that you set up/);
    assert.deepEqual(seen, [['primary', undefined], ['backup', 'unavailable']], String(failure));
  }));
});

test('disabling fallback and ordinary provider errors keep execution on the selected account', async () => {
  for (const [status, fallbackEnabled] of [[429, false], [401, false], [400, true], [422, true]]) {
    const seen = [];
    const router = new ProviderRouter();
    await assert.rejects(router.run({
      pool: makePool(fallbackEnabled), controller: { observe: async () => ({ text: {}, image: 'frame' }) },
      session: { mode: 'guide' }, prompt: 'Guide', signal: new AbortController().signal,
      progress: { remaining: 48, effects: [] },
      onAccount: (account) => seen.push(account.id),
      fetcher: async () => Response.json({ error: { message: 'test response' } }, { status }),
    }), new RegExp('API ' + status));
    assert.deepEqual(seen, ['primary']);
  }
});

test('without a backup, another AI goes on only when the user agrees', async () => {
  const run = async (answer, status = 429) => {
    const pool = makePool(false), backup = pool.accounts.pop(), seen = [], asked = [];
    const router = new ProviderRouter();
    const options = {
      pool, controller: { observe: async () => ({ text: {}, image: 'frame' }) },
      session: { mode: 'guide' }, prompt: 'Guide', signal: new AbortController().signal, progress: { remaining: 48, effects: [] },
      offer: async (account, error) => { asked.push([account.id, error.limit]); return answer ? [backup] : null; },
      onAccount: (account, previous) => seen.push([account.id, previous?.limit]),
      fetcher: async (_url, { headers }) => headers.authorization.endsWith('backup') ? completed()
        : Response.json({ error: { code: status === 429 ? 'insufficient_quota' : 'other', message: 'test response' } }, { status }),
    };
    const result = await router.run(options).catch((error) => error.message);
    return { result, seen, asked, router, options };
  };
  const yes = await run(true);
  assert.equal(yes.result, 'Done');
  assert.deepEqual(yes.asked, [['primary', 'quota']]);
  assert.deepEqual(yes.seen, [['primary', undefined], ['backup', 'quota']]);
  // The next request goes straight to the one that works, without a question.
  assert.equal(await yes.router.run(yes.options), 'Done');
  assert.equal(yes.asked.length, 1);
  assert.equal(yes.seen.length, 3);

  const no = await run(false);
  assert.match(no.result, /API 429/);
  assert.doesNotMatch(no.result, /Nothing else/);
  assert.deepEqual(no.seen, [['primary', undefined]]);

  assert.deepEqual((await run(true, 401)).asked, [['primary', 'unavailable']]);
  assert.deepEqual((await run(true, 422)).asked, [], 'A mistake in the request is no reason to switch');
});
