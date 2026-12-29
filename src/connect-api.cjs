const { z } = require('zod');
const { saveNew } = require('./connect-local.cjs');

// Any web API with a key or a name and password. Requests go only to the address the user entered and to nothing else.
const MOST = 5_000_000, SHOWN = 20_000;
const LOCAL = /^(?:localhost|127(?:\.\d+){3}|\[::1\]|10(?:\.\d+){3}|192\.168(?:\.\d+){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d+){2}|[\w-]+\.(?:local|lan|home\.arpa))$/i;

const fields = (line) => ({ url: line(500), auth: z.enum(['bearer', 'header', 'query', 'basic', 'none']).default('bearer'), field: line(100).default(''), user: line(200).default(''), test: line(300).default('') });

function check(item) {
  let url;
  try { url = new URL(item.url); } catch { throw new Error('Enter the whole address of the API, starting with https://.'); }
  if (url.username || url.password) throw new Error('Leave the login out of the address. There are fields for it.');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL.test(url.hostname))) throw new Error('Use an address that starts with https://, so that nobody can read your key on the way.');
  if (['header', 'query'].includes(item.auth) && !/^[\w.-]+$/.test(item.field)) throw new Error('Enter the name of the ' + (item.auth === 'header' ? 'header' : 'parameter') + ' that the key goes into.');
}

// The path below the address of the API. It cannot lead to another server or out of the part that was entered.
function addressOf(item, path = '') {
  const base = new URL(item.url), root = base.pathname.replace(/\/+$/, '') + '/';
  const url = /^https?:/i.test(path) ? new URL(path) : new URL(base.origin + root + path.replace(/^\/+/, ''));
  if (url.origin !== base.origin || !(url.pathname + '/').startsWith(root) || /%2e|%2f|%5c/i.test(url.pathname)) throw new Error('This connection only reaches ' + base.origin + root + '.');
  for (const [name, value] of base.searchParams) if (!url.searchParams.has(name)) url.searchParams.set(name, value);
  return url;
}

function sign(item, { key = '', headers: extra = '' }, url, headers) {
  for (const entry of extra.split('\n').map((text) => text.trim()).filter(Boolean)) {
    const [, name, value] = /^([\w-]+):\s*(.+)$/.exec(entry) ?? [];
    if (!name) throw new Error('Write each extra header as “Name: value”.');
    headers.set(name, value);
  }
  if (item.auth === 'bearer' && key) headers.set('Authorization', 'Bearer ' + key);
  if (item.auth === 'header') headers.set(item.field, key);
  if (item.auth === 'query') url.searchParams.set(item.field, key);
  if (item.auth === 'basic') headers.set('Authorization', 'Basic ' + Buffer.from(item.user + ':' + key).toString('base64'));
}

async function send(item, secret, { method = 'GET', path, body, signal }) {
  let url = addressOf(item, path);
  const wait = AbortSignal.any([AbortSignal.timeout(60_000), ...(signal ? [signal] : [])]);
  for (let hop = 0; ; hop++) {
    const headers = new Headers({ Accept: 'application/json, */*;q=0.5' });
    if (body !== undefined) headers.set('Content-Type', /^\s*[[{"]/.test(body) ? 'application/json' : 'application/x-www-form-urlencoded');
    sign(item, secret, url, headers);
    const answer = await fetch(url, { method, headers, body, redirect: 'manual', signal: wait });
    const next = answer.status >= 300 && answer.status < 400 && answer.headers.get('location');
    if (!next) return answer;
    await answer.body?.cancel();
    const target = new URL(next, url);
    if (hop > 3 || target.origin !== url.origin) throw new Error('The API sent the request on to ' + target.origin + '. WormDive did not follow, because your key belongs to ' + url.origin + '.');
    if (!['GET', 'HEAD'].includes(method)) throw new Error('The API moved this to ' + target.pathname + '. Send it there.');
    url = addressOf(item, target.href);
  }
}

async function bytesOf(answer) {
  const parts = [];
  let size = 0;
  for await (const part of answer.body ?? []) {
    if ((size += part.length) > MOST) { throw new Error('The answer is larger than 5 MB. Ask for less, for example with a limit or a filter.'); }
    parts.push(part);
  }
  return Buffer.concat(parts);
}

const READS = new Set(['GET', 'HEAD']);
const acts = {
  request: {
    plan({ method = 'GET', path = '', body }, { item }) {
      const url = addressOf(item, path), shown = body === undefined ? '' : '\n\n' + body;
      return { risk: READS.has(method) ? 'read' : method === 'DELETE' ? 'delete' : 'change', text: method + ' ' + url.href + shown };
    },
    async run({ method, path, body, save }, { item, secret, signal, downloads }) {
      const answer = await send(item, secret, { method, path, body, signal }), data = await bytesOf(answer), type = answer.headers.get('content-type') ?? '';
      const result = { performed: answer.ok, status: answer.status, ...(!answer.ok && { warning: 'The API answered with ' + answer.status + ' ' + answer.statusText + '.' }) };
      if (save && answer.ok) return { ...result, saved: await saveNew(downloads, save, data) };
      if (data.length && !/json|text|xml|javascript|urlencoded/i.test(type) && data.includes(0)) return { ...result, type, bytes: data.length, note: 'This is a file. Set save to a file name to keep it.' };
      let text = data.toString('utf8');
      try { text = JSON.stringify(JSON.parse(text)); } catch { /* Not JSON. */ }
      return { ...result, answer: text.slice(0, SHOWN), ...(text.length > SHOWN && { cut: 'Only the first part. The whole answer has ' + text.length + ' characters.' }) };
    },
  },
};

module.exports = {
  fields, check, acts, secrets: ['key', 'headers'],
  place: ({ url, auth, user, field }) => { const { origin } = new URL(url); return [origin, auth, user, field].join('\n'); },
  describe: ({ url }) => 'API at ' + url,
  async test(item, secret, { signal }) {
    const answer = await send(item, secret, { path: item.test, signal });
    await answer.body?.cancel();
    if ([401, 403].includes(answer.status)) throw new Error('The API refused the key (' + answer.status + ').');
    if (answer.status >= 500) throw new Error('The API has a problem of its own right now (' + answer.status + ').');
    return { text: answer.ok ? 'It works.' : 'The API is there, but answered “' + answer.status + ' ' + answer.statusText + '” for this address. Enter a path to test with, to see if the key works too.' };
  },
};
