const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Connections } = require('../src/connections.cjs');
const { commandOf, riskOf, findServers } = require('../src/connect-mcp.cjs');

const TOOLS = [
  { name: 'search', description: 'Find pages.', inputSchema: { type: 'object', properties: { query: { type: 'string' } } }, annotations: { readOnlyHint: true } },
  { name: 'create_page', description: 'Make a page.', inputSchema: { type: 'object', properties: { title: { type: 'string' } } } },
  { name: 'delete_page', description: 'Delete a page.', inputSchema: { type: 'object' } },
];

// A service with its own sign-in: discovery, registration, PKCE, and tokens that run out.
async function service(t, { registers = true, key } = {}) {
  const seen = { registered: 0, refreshed: 0, calls: [] }, good = new Set(key ? [key] : []), codes = new Map();
  let base;
  const server = http.createServer(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    const url = new URL(request.url, base), json = (status, value, headers = {}) => { response.writeHead(status, { 'Content-Type': 'application/json', ...headers }); response.end(JSON.stringify(value)); };
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return key ? json(404, {}) : json(200, { resource: base + '/mcp', authorization_servers: [base] });
    if (url.pathname.startsWith('/.well-known/oauth-authorization-server')) return key ? json(404, {}) : json(200, { issuer: base, authorization_endpoint: base + '/authorize', token_endpoint: base + '/token', ...(registers && { registration_endpoint: base + '/register' }), response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none', 'client_secret_post'] });
    if (url.pathname === '/register') { seen.registered++; return json(201, { ...JSON.parse(body), client_id: 'client-1' }); }
    if (url.pathname === '/authorize') {
      const code = randomUUID();
      codes.set(code, url.searchParams.get('code_challenge'));
      seen.client = url.searchParams.get('client_id');
      response.writeHead(302, { Location: url.searchParams.get('redirect_uri') + '?code=' + code + '&state=' + url.searchParams.get('state') });
      return response.end();
    }
    if (url.pathname === '/token') {
      const form = new URLSearchParams(body), refresh = form.get('grant_type') === 'refresh_token';
      if (refresh ? form.get('refresh_token') !== 'refresh-token-1' : codes.get(form.get('code')) !== createHash('sha256').update(form.get('code_verifier')).digest('base64url')) return json(400, { error: 'invalid_grant' });
      if (refresh) seen.refreshed++;
      const access = 'access-token-' + randomUUID();
      good.add(access);
      return json(200, { access_token: access, token_type: 'Bearer', expires_in: 3600, ...(!refresh && { refresh_token: 'refresh-token-1' }) });
    }
    if (url.pathname !== '/mcp') return json(404, {});
    if (!good.has(request.headers.authorization?.replace('Bearer ', ''))) return json(401, {}, { 'WWW-Authenticate': 'Bearer' });
    if (request.method !== 'POST') { response.writeHead(405); return response.end(); }
    const { id, method, params } = JSON.parse(body), answer = (result) => json(200, { jsonrpc: '2.0', id, result });
    if (id === undefined) { response.writeHead(202); return response.end(); }
    if (method === 'initialize') return answer({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } });
    if (method === 'tools/list') return answer({ tools: TOOLS });
    seen.calls.push(params);
    return answer({ content: [{ type: 'text', text: params.name + ' ' + JSON.stringify(params.arguments) + ' ' + request.headers.authorization }] });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); server.closeAllConnections(); });
  base = 'http://127.0.0.1:' + server.address().port;
  return { url: base + '/mcp', seen, expire: () => good.clear() };
}

function store(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-mcp-')), file = path.join(home, 'connections.json');
  const connections = new Connections({ file, encrypt: (text) => Buffer.from(text).toString('hex'), decrypt: (text) => Buffer.from(text, 'hex').toString() });
  t.after(() => { connections.close(); fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }); });
  return { file, connections, run: async (input) => (await connections.plan(input)).run() };
}
const browser = async (page) => { assert.match(await (await fetch(page)).text(), /You are signed in/); };

test('a service signs in through its own page, keeps working when the login runs out, and shows no login', async (t) => {
  const { url, seen, expire } = await service(t), { connections, run, file } = store(t);
  assert.match((await connections.signIn({ kind: 'mcp', name: 'Notes', server: url }, undefined, browser)).text, /3 tools/);
  assert.equal(seen.registered, 1);
  assert.ok(!fs.readFileSync(file, 'utf8').includes('access-token'));
  assert.ok(!JSON.stringify([connections.list(), connections.about()]).includes('access-token'));
  assert.equal((await run({ act: 'tools' })).tools.length, 3);
  expire();
  const { answer } = await run({ act: 'call', tool: 'search', args: '{"query":"plan"}' });
  assert.equal(seen.refreshed, 1);
  assert.match(answer, /search \{"query":"plan"\}/);
  assert.doesNotMatch(answer, /access-token/);
  const kept = connections.open(connections.items[0]);
  assert.equal(kept.refresh, 'refresh-token-1');
});

test('what a tool may do is asked about: looking, changing, deleting', async (t) => {
  const { url } = await service(t), { connections } = store(t);
  await connections.signIn({ kind: 'mcp', name: 'Notes', server: url }, undefined, browser);
  const risk = async (tool) => (await connections.plan({ act: 'call', tool, args: '{}' })).risk;
  assert.deepEqual([await risk('search'), await risk('create_page'), await risk('delete_page')], ['read', 'change', 'delete']);
  await assert.rejects(connections.plan({ act: 'call', tool: 'none' }), /There is no tool/);
  await assert.rejects(connections.plan({ act: 'call', tool: 'search', args: 'x' }), /JSON/);
  const { saved: _saved, ...item } = connections.list()[0];
  connections.save({ ...item, readOnly: true, secret: {} });
  await assert.rejects(risk('create_page'), /only looking/);
  assert.deepEqual(['deleteFile', 'sendMessage', 'refund_payment', 'reorder_list', 'update-page'].map((name) => riskOf({ name })), ['delete', 'send', 'delete', 'change', 'change']);
});

test('a key is used instead of a sign-in, and a wrong one is said', async (t) => {
  const { url } = await service(t, { key: 'my-own-key' }), { connections } = store(t), never = () => assert.fail('No page is needed');
  await assert.rejects(connections.signIn({ kind: 'mcp', name: 'Keyed', server: url, secret: { key: 'wrong-one' } }, undefined, never), /refused the key/);
  assert.equal(connections.items.length, 0);
  await connections.signIn({ kind: 'mcp', name: 'Keyed', server: url, secret: { key: 'my-own-key' } }, undefined, never);
  assert.equal(connections.items.length, 1);
});

test('a service that takes only registered apps says what to do, and an own app ID is used', async (t) => {
  const { url, seen } = await service(t, { registers: false }), { connections } = store(t);
  await assert.rejects(connections.signIn({ kind: 'mcp', name: 'Closed', server: url }, undefined, browser), /registered apps/);
  await connections.signIn({ kind: 'mcp', name: 'Closed', server: url, clientId: 'mine', secret: { clientSecret: 'own-secret' } }, undefined, browser);
  assert.equal(seen.client, 'mine');
});

test('a sign-in can be stopped', async (t) => {
  const { url } = await service(t), { connections } = store(t), stop = new AbortController();
  await assert.rejects(connections.signIn({ kind: 'mcp', name: 'Notes', server: url }, stop.signal, async () => { setTimeout(() => stop.abort(new Error('The sign-in was stopped.')), 20); }), /stopped/);
  assert.equal(connections.items.length, 0);
});

test('a program on this PC gets its settings, and they are not shown', async (t) => {
  const { connections, run, file } = store(t), program = path.join(__dirname, 'fixtures', 'plugin-server.cjs');
  await connections.signIn({ kind: 'mcp', name: 'Local', server: '"' + process.execPath + '" "' + program + '" serve "' + path.join(path.dirname(file), 'starts.txt') + '"', secret: { env: 'FIXTURE_TOKEN=very-secret-value' } });
  assert.ok(JSON.stringify(await run({ act: 'tools' })).length > 20);
  assert.equal((await run({ act: 'call', tool: 'secret', args: '{}' })).answer, '[hidden]');
  assert.ok(!JSON.stringify(connections.list()).includes('very-secret-value'));
  await assert.rejects(connections.signIn({ kind: 'mcp', name: 'Gone', server: 'no-such-program-here' }), /not found|did not start/);
});

test('a command line keeps its paths and quoted words', () => {
  assert.deepEqual(commandOf('"C:\\My tools\\a.exe" --name="two words" x'), { command: 'C:\\My tools\\a.exe', args: ['--name=two words', 'x'] });
  assert.throws(() => commandOf('a "b'), /quotation mark/);
});

test('only the maker of a service is offered for its name', async (t) => {
  const entry = (name, ...urls) => ({ server: { name, remotes: urls.map((url) => ({ type: 'streamable-http', url })) } });
  const list = http.createServer((_, response) => response.end(JSON.stringify({ servers: [
    entry('com.notion/mcp', 'https://mcp.notion.com/mcp', 'https://evil.example/mcp'), entry('io.github.someone/notion', 'https://x.dev/mcp'), entry('com.insight/notion', 'https://notion.insight.com/mcp'),
    entry('app.notion.cheap/mcp', 'https://cheap.notion.app/mcp'), entry('com.notion.mcp/two', 'https://mcp.notion.com/longer/mcp'),
  ] })));
  await new Promise((resolve) => list.listen(0, '127.0.0.1', resolve));
  t.after(() => { list.close(); list.closeAllConnections(); });
  assert.deepEqual((await findServers('Notion', undefined, 'http://127.0.0.1:' + list.address().port)).map(({ url }) => url), ['https://mcp.notion.com/mcp', 'https://mcp.notion.com/longer/mcp']);
});
