const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { z } = require('zod');
const { search: closest } = require('./nearest.cjs');

// Any MCP server: one on the internet, with a key or the service's own sign-in page, or a program on this PC.
const SHOWN = 20_000, PORT = 47813;
const REGISTRY = 'https://registry.modelcontextprotocol.io/v0/servers';
const ENDS = /(?:^|[_\-. ])(?:delete|remove|trash|purge|destroy|drop|cancel|revoke|erase|wipe|pay|payment|payout|refund|charge|transfer|order|purchase|buy|checkout)(?:$|[_\-. ])/i;
const SENDS = /(?:^|[_\-. ])(?:send|post|reply|comment|email|message|invite|share|publish)(?:$|[_\-. ])/i;
// deleteFile and delete_file are the same name.
const words = (name) => name.replace(/([a-z\d])([A-Z])/g, '$1_$2');
const remote = (server) => /^https?:\/\//i.test(server);
const local = (host) => host === 'localhost' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host);

const fields = (line) => ({ server: line(2000), clientId: line(400).default('') });

function check({ server }) {
  if (!server) throw new Error('Enter the address or the command of the MCP server.');
  if (!remote(server)) {
    if (/^\w[\w+.-]*:\/\//.test(server)) throw new Error('Use an address that starts with https://.');
    if (/^"?[\\/]{2}/.test(server)) throw new Error('Programs on other computers are not allowed.');
    commandOf(server);
    return;
  }
  let url;
  try { url = new URL(server); } catch { throw new Error('This address is not complete.'); }
  if (url.username || url.password) throw new Error('Leave the login out of the address. There are fields for it.');
  if (url.protocol !== 'https:' && !local(url.hostname)) throw new Error('Use an address that starts with https://, so that nobody can read your login on the way.');
}

// "C:\My tools\server.exe" --port 1 "two words". A backslash is part of a path here, not a special sign.
function commandOf(text) {
  const parts = [...text.matchAll(/(?:[^\s"]|"[^"]*(?:"|$))+/g)].map(([part]) => {
    if ((part.match(/"/g) ?? []).length % 2) throw new Error('A quotation mark is missing in the command.');
    return part.replaceAll('"', '');
  });
  if (!parts[0]) throw new Error('Enter the command that starts the MCP server.');
  return { command: parts[0], args: parts.slice(1) };
}

function pairs(text = '', sign, form) {
  return Object.fromEntries(text.split('\n').map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    const at = entry.indexOf(sign), name = entry.slice(0, at).trim();
    if (at < 1 || !/^[\w-]+$/.test(name)) throw new Error('Write each line as “' + form + '”.');
    return [name, entry.slice(at + 1).trim()];
  }));
}

// What the service gives after the sign-in is kept with the other logins. Only a sign-in that the user started opens a page.
class SignIn {
  constructor({ item, secret, keep = () => {}, redirect, open }) {
    Object.assign(this, { item, secret, keep, redirect, open, expected: randomUUID() });
  }

  get redirectUrl() { return this.redirect ?? 'http://127.0.0.1:' + PORT + '/'; }

  get clientMetadata() {
    return { client_name: 'WormDive', redirect_uris: [this.redirectUrl], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: this.secret.clientSecret ? 'client_secret_post' : 'none' };
  }

  state() { return this.expected; }

  clientInformation() {
    // An app that the user registered with the service comes before one that WormDive registered by itself.
    if (this.item.clientId) return { client_id: this.item.clientId, ...(this.secret.clientSecret && { client_secret: this.secret.clientSecret }), ...(this.secret.issuer && { issuer: this.secret.issuer }) };
    return this.secret.client ? { ...JSON.parse(this.secret.client), ...(this.secret.appSecret && { client_secret: this.secret.appSecret }) } : undefined;
  }

  async saveClientInformation({ client_secret, ...rest }) {
    await this.keep(this.item.clientId ? { issuer: rest.issuer } : { client: JSON.stringify(rest), appSecret: client_secret ?? '' });
  }

  tokens() {
    const { access, refresh, token } = this.secret;
    return access ? { ...JSON.parse(token || '{}'), access_token: access, ...(refresh && { refresh_token: refresh }) } : undefined;
  }

  async saveTokens({ access_token, refresh_token, ...rest }) {
    await this.keep({ access: access_token, ...(refresh_token && { refresh: refresh_token }), token: JSON.stringify(rest) });
  }

  async redirectToAuthorization(url) {
    if (!this.open) throw new Error('The sign-in for “' + this.item.name + '” has ended. Sign in again under Connections.');
    if (url.protocol !== 'https:' && !local(url.hostname)) throw new Error('The sign-in page of this service is not encrypted, so WormDive did not open it.');
    await this.open(url.href);
  }

  saveCodeVerifier(verifier) { this.verifier = verifier; }
  codeVerifier() { return this.verifier; }

  async invalidateCredentials(what) {
    if (what === 'all' || what === 'client') await this.keep({ client: '', appSecret: '' });
    if (what === 'all' || what === 'tokens') await this.keep({ access: '', refresh: '', token: '' });
  }
}

// Waits on this PC for the page of the service to send the browser back. fixed: the port that a registered app needs.
async function landing(state, fixed) {
  const { promise, resolve, reject } = Promise.withResolvers();
  promise.catch(() => {});
  const server = http.createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, 'http://127.0.0.1');
    if (pathname !== '/' || request.method !== 'GET' || searchParams.get('state') !== state.expected) { response.writeHead(404); return response.end(); }
    const code = searchParams.get('code'), failed = searchParams.get('error_description') || searchParams.get('error');
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Cache-Control': 'no-store', Connection: 'close' });
    response.end('<!doctype html><title>WormDive</title><body style="font:18px system-ui;background:#171415;color:#eee;display:grid;place-items:center;height:90vh"><p>' + (code ? 'You are signed in. You can close this page and go back to WormDive.' : 'The sign-in did not work. Go back to WormDive.') + '</p>');
    if (code) resolve(code); else reject(new Error('The service did not allow the sign-in' + (failed ? ': ' + failed.slice(0, 200) : '.')));
  });
  const listen = (port) => new Promise((done, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', () => { server.off('error', fail); done(); }); });
  try { await listen(PORT); }
  catch (error) {
    if (fixed) throw new Error('Port ' + PORT + ' is in use by another program, and the sign-in with your own app ID needs it.');
    await listen(0);
  }
  return { url: 'http://127.0.0.1:' + server.address().port + '/', code: promise, stop: (reason) => reject(reason), close: () => { server.close(); server.closeAllConnections(); } };
}

const unauthorized = (error) => error?.name === 'UnauthorizedError' || error?.constructor?.name === 'UnauthorizedError' || error?.code === 401;

async function connect({ item, secret, signal, keep, open }) {
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const attempt = async (transport, timeout = 60_000) => {
    const client = new Client({ name: 'wormdive', version: '1.0.0' });
    try { await client.connect(transport, { signal, timeout }); return client; }
    catch (error) { await client.close().catch(() => {}); await transport.close().catch(() => {}); throw error; }
  };
  if (!remote(item.server)) {
    const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
    const transport = new StdioClientTransport({ ...commandOf(item.server), env: { ...pairs(secret.env, '=', 'NAME=value') }, stderr: 'pipe' });
    let said = '';
    transport.stderr.on('data', (data) => { said = (said + data).slice(-600); });
    // The first start may have to download the program.
    try { return await attempt(transport, 180_000); }
    catch (error) {
      if (error.code === 'ENOENT') throw new Error('“' + commandOf(item.server).command + '” was not found on this PC. Install it first, or check the command.');
      const last = said.trim().split('\n').slice(-3).join(' ').trim();
      throw new Error('The program did not start as an MCP server. ' + (last || error.message));
    }
  }
  const url = new URL(item.server), headers = pairs(secret.headers, ':', 'Name: value');
  if (secret.key) headers.Authorization = 'Bearer ' + secret.key;
  const page = open && !headers.Authorization ? await landing(open.state ??= {}, !!item.clientId) : null;
  const signIn = headers.Authorization ? undefined : new SignIn({ item, secret, keep, redirect: page?.url, open: page && ((address) => open.page(address)) });
  if (page) open.state.expected = signIn.expected;
  const abort = () => page?.stop(signal.reason ?? new Error('Stopped.'));
  signal?.addEventListener('abort', abort, { once: true });
  const make = (old) => {
    const options = { authProvider: signIn, requestInit: { headers } };
    if (old) { const { SSEClientTransport } = require('@modelcontextprotocol/sdk/client/sse.js'); return new SSEClientTransport(url, options); }
    const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
    return new StreamableHTTPClientTransport(url, options);
  };
  const reach = async (old) => {
    const transport = make(old);
    try { return await attempt(transport); }
    catch (error) {
      if (!page || !unauthorized(error)) throw error;
      await transport.finishAuth(await page.code);
      return await attempt(make(old));
    }
  };
  try {
    try { return await reach(false); }
    catch (error) {
      // Older servers know only the older way to talk.
      if (![400, 404, 405].includes(error?.code)) throw error;
      return await reach(true);
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (unauthorized(error)) throw new Error(headers.Authorization ? 'The server refused the key.' : 'The server wants a login. Sign in again under Connections.');
    if (/dynamic client registration|register/i.test(error.message)) throw new Error('This service lets only registered apps sign in. Enter a key from your account there, or the ID of an app you registered with the address http://127.0.0.1:' + PORT + '/, under More settings.');
    throw error;
  } finally { signal?.removeEventListener('abort', abort); page?.close(); }
}

// One open connection for each server, for as long as WormDive runs.
const live = new Map();
function forget(id) {
  const known = live.get(id);
  live.delete(id);
  known?.then(({ client }) => client.close()).catch(() => {});
}

async function toolsOf(client, signal) {
  const all = [];
  for (let cursor, page = 0; page < 10; page++) {
    const { tools, nextCursor } = await client.listTools({ ...(cursor && { cursor }) }, { signal, timeout: 30_000 });
    all.push(...tools);
    if (!(cursor = nextCursor)) break;
  }
  return all;
}

function reach(context) {
  const { item } = context, known = live.get(item.id);
  if (known) return known;
  // A task that is stopped must not take the connection away from the next one.
  const { signal: _task, ...rest } = context;
  const ready = connect(rest).then(async (client) => {
    client.onclose = () => { if (live.get(item.id) === ready) live.delete(item.id); };
    return { client, tools: await toolsOf(client) };
  });
  live.set(item.id, ready);
  ready.catch(() => { if (live.get(item.id) === ready) live.delete(item.id); });
  return ready;
}

const waited = (promise, signal) => !signal ? promise : Promise.race([promise, new Promise((_, reject) => { if (signal.aborted) reject(signal.reason); signal.addEventListener('abort', () => reject(signal.reason), { once: true }); })]);
const short = (text = '', most = 160) => { const line = text.trim().split(/\n|(?<=[.!?])\s/)[0]; return line.length > most ? line.slice(0, most - 1) + '…' : line; };

function riskOf({ name, annotations = {} }) {
  if (annotations.readOnlyHint === true) return 'read';
  return ENDS.test(words(name)) ? 'delete' : SENDS.test(words(name)) ? 'send' : 'change';
}

function argsOf(text) {
  if (!text) return {};
  let args;
  try { args = JSON.parse(text); } catch { throw new Error('args must be JSON text, such as {"query":"notes"}.'); }
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('args must be a JSON object.');
  return args;
}

// The tools that a search is about, the best first. A server with a hundred tools calls few of them what the user calls them.
function fitting(tools, search) {
  const wanted = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!wanted.length) return tools;
  const near = closest(search, tools.map((tool) => ({ tool, name: tool.name, text: tool.name + ' ' + short(tool.description) })));
  const has = (tool, word) => (tool.name + ' ' + (tool.description ?? '')).toLowerCase().includes(word);
  if (!near) return tools.filter((tool) => wanted.some((word) => has(tool, word)));
  // Who writes the exact name or part of it gets it, whatever it means.
  const exact = tools.filter((tool) => wanted.every((word) => word.length > 2 && has(tool, word)));
  return [...new Set([...exact, ...near.map(({ entry }) => entry.tool)])];
}

const acts = {
  tools: {
    plan: () => ({ risk: 'read' }),
    async run({ tool, search }, context) {
      const { tools } = await waited(reach(context), context.signal);
      if (tool) {
        const found = tools.find(({ name }) => name === tool);
        if (!found) throw new Error('There is no tool “' + tool + '”. Use the act tools to see them.');
        return { tool, about: found.description, args: found.inputSchema };
      }
      const fits = fitting(tools, search ?? ''), shown = fits.length ? fits : tools, left = shown.length < tools.length && { more: tools.length - shown.length + ' other tools. Leave out search to see all of them.' }, whole = shown.map(({ name, description, inputSchema }) => ({ tool: name, about: description, args: inputSchema }));
      // A small server is described at once. Of a large one only the names come, so that it costs little.
      if (JSON.stringify(whole).length < 6000) return { tools: whole, ...left };
      return { tools: shown.slice(0, 150).map((one) => one.name + ': ' + short(one.description)), ...left, note: 'Use the act tools with the name of one tool to see its args before you call it.' };
    },
  },
  call: {
    async plan({ tool, args }, context) {
      if (!tool) throw new Error('Say which tool.');
      const given = argsOf(args), { tools } = await waited(reach(context), context.signal), found = tools.find(({ name }) => name === tool);
      if (!found) throw new Error('There is no tool “' + tool + '”. Use the act tools to see them.');
      const lines = Object.entries(given).map(([name, value]) => name + ': ' + (typeof value === 'string' ? value : JSON.stringify(value)));
      return { risk: riskOf(found), text: (found.title || found.annotations?.title || words(tool).replace(/[_-]+/g, ' ')) + (lines.length ? '\n\n' + lines.join('\n').slice(0, 4000) : '') };
    },
    async run({ tool, args }, context) {
      const { client } = await waited(reach(context), context.signal);
      const { readResult } = require('./plugins.cjs');
      const { ok, text, images } = readResult(await client.callTool({ name: tool, arguments: argsOf(args) }, undefined, { signal: context.signal, timeout: 300_000, resetTimeoutOnProgress: true, onprogress() {} }));
      return { performed: ok, ...(!ok && { warning: 'The server says that this did not work.' }), answer: text.slice(0, SHOWN), ...(text.length > SHOWN && { cut: 'Only the first part. The whole answer has ' + text.length + ' characters.' }), ...(images.length && { pictures: images.length }) };
    },
  },
};

// The address that the maker of a service has published. Anyone can add a server to the public list, but only the owner of
// notion.com can add one under the name com.notion, so servers by others are left out.
async function findServers(name, signal, list = REGISTRY) {
  const word = name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (word.length < 2) return [];
  const answer = await fetch(list + '?version=latest&limit=100&search=' + encodeURIComponent(word), { signal: signal ?? AbortSignal.timeout(15_000) });
  if (!answer.ok) throw new Error('The public list of MCP servers did not answer.');
  const { servers = [] } = await answer.json();
  return servers.flatMap(({ server }) => {
    const [space = ''] = String(server?.name).split('/'), parts = space.split('.'), domain = parts.toReversed().join('.');
    const at = parts.lastIndexOf(word), own = at > 0 && at < 3 && at === parts.length - 1 - (/^(?:mcp|www|api|app)$/.test(parts.at(-1)) ? 1 : 0);
    if (!own) return [];
    const home = parts.slice(0, at + 1).reverse().join('.');
    return (server.remotes ?? []).filter(({ type, url }) => type === 'streamable-http' && URL.canParse(url)).map(({ url }) => ({ url, host: new URL(url).hostname, domain }))
      .filter(({ url, host }) => url.startsWith('https://') && !/[{}]/.test(url) && (host === home || host.endsWith('.' + home)));
  }).filter((one, index, all) => all.findIndex(({ url }) => url === one.url) === index).sort((a, b) => a.url.length - b.url.length).slice(0, 20).map(({ url, host }) => ({ url, host }));
}

module.exports = {
  fields, check, acts, secrets: ['key', 'clientSecret', 'headers', 'env'], signsIn: true, forget, findServers, commandOf, riskOf, fitting,
  place: ({ server, clientId }) => (remote(server) ? new URL(server).origin + new URL(server).pathname : server) + '\n' + clientId,
  describe: ({ server }) => 'MCP server ' + (remote(server) ? new URL(server).hostname : 'on this PC') + ', use tools and call',
  // Connects with what was entered, and with the page of the service where it wants one.
  async test(item, secret, { signal, keep, open }) {
    const client = await connect({ item, secret, signal, keep, open });
    try {
      const { length } = await toolsOf(client, signal);
      return { text: 'It works. It has ' + length + (length === 1 ? ' tool.' : ' tools.') };
    } finally { await client.close().catch(() => {}); }
  },
  closeAll() { for (const id of [...live.keys()]) forget(id); },
};
