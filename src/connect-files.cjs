const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Writable, Readable } = require('node:stream');
const { z } = require('zod');
const { freeName, onThisPc } = require('./connect-local.cjs');

// File servers over SFTP, FTPS, or plain FTP. Both programs below offer the same few things, so the rest does not care which it is.
const PORTS = { sftp: 22, ftps: 21, ftp: 21 };
const TEXT = 200_000, SHOWN = 20_000, FILES = 500, REST = 30_000, KEPT_DAYS = 30, LARGEST = 100_000_000;

const fields = (line) => ({
  protocol: z.enum(['sftp', 'ftps', 'ftp']).default('sftp'), host: line(250).regex(/^[^\s/@]+$/, 'Enter the address of the server, such as ftp.example.com.'), port: z.number().int().min(1).max(65535).optional(),
  user: line(200).min(1, 'Enter the user name.'), folder: line(400).default(''), keyFile: line(400).default(''),
});
const portOf = (item) => item.port ?? PORTS[item.protocol];
const fingerprint = (key) => 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '');

// Collects what is read, up to a limit.
class Collect extends Writable {
  constructor(most) { super(); this.parts = []; this.size = 0; this.most = most; }
  _write(part, _encoding, done) { this.size += part.length; this.parts.push(part); done(this.size > this.most ? new Error('The file is too large to read as text. Download it instead.') : null); }
}

async function openSftp(item, secret, { signal, local }) {
  const { Client } = require('ssh2'), client = new Client();
  const privateKey = item.keyFile ? await fs.readFile(local(item.keyFile)).catch(() => { throw new Error('The key file is not at ' + item.keyFile + '.'); }) : undefined;
  let strange = null;
  const stop = () => client.destroy?.() ?? client.end();
  const { promise, resolve, reject } = Promise.withResolvers();
  signal?.addEventListener('abort', stop, { once: true });
  client.on('ready', resolve).on('error', (error) => reject(strange ?? (/authentication/i.test(error.message) ? new Error('The server refused the login. Check the user name and the ' + (item.keyFile ? 'key.' : 'password.')) : error)))
    .on('close', () => reject(strange ?? new Error('The server closed the connection.')))
    .on('keyboard-interactive', (_name, _about, _language, prompts, answer) => answer(prompts.map(() => secret.password ?? '')));
  client.connect({
    host: item.host, port: portOf(item), username: item.user, readyTimeout: 20_000, keepaliveInterval: 10_000, tryKeyboard: !!secret.password,
    ...(privateKey ? { privateKey, ...(secret.password && { passphrase: secret.password }) } : { password: secret.password ?? '' }),
    hostVerifier(key) {
      const shown = fingerprint(key);
      if (shown === item.trusted) return true;
      // The login is only sent after the user has accepted this key.
      strange = Object.assign(new Error(item.trusted ? 'The server shows a different key than before. Somebody could be in between, or the server was set up anew. WormDive did not send your login. If the change is expected, open the connection and save it again.' : 'Open this connection under Connections and save it once, to accept the key of the server.'), { key: shown });
      return false;
    },
  });
  await promise;
  const sftp = await new Promise((done, fail) => client.sftp((error, made) => error ? fail(new Error('The server allows no file transfer over SFTP.')) : done(made)));
  const ask = (name, ...args) => new Promise((done, fail) => sftp[name](...args, (error, value) => error ? fail(error) : done(value)));
  const entry = (name, info) => ({ name, folder: info.isDirectory(), size: info.size, changed: new Date(info.mtime * 1000).toISOString().slice(0, 16) });
  const missing = (error) => { if (error.code === 2) return null; throw error; };
  return {
    start: await ask('realpath', '.'), alive: () => !client._ended && !!client._sock?.writable, close: () => client.end(),
    list: async (folder) => (await ask('readdir', folder)).filter(({ filename }) => !['.', '..'].includes(filename)).map(({ filename, attrs }) => entry(filename, attrs)),
    look: (file) => ask('stat', file).then((info) => entry(path.posix.basename(file), info), missing),
    get: (file, to) => require('node:stream/promises').pipeline(sftp.createReadStream(file), to),
    put: (from, file) => require('node:stream/promises').pipeline(from, sftp.createWriteStream(file)),
    move: (file, to) => ask('rename', file, to), makeFolder: (folder) => ask('mkdir', folder),
    remove: (file, isFolder) => ask(isFolder ? 'rmdir' : 'unlink', file),
  };
}

async function openFtp(item, secret, { signal }) {
  const { Client } = require('basic-ftp'), client = new Client(20_000);
  signal?.addEventListener('abort', () => client.close(), { once: true });
  try {
    await client.access({ host: item.host, port: portOf(item), user: item.user, password: secret.password ?? '', secure: item.protocol === 'ftp' ? false : portOf(item) === 990 ? 'implicit' : true, secureOptions: { ...(!/^[\d.]+$|:/.test(item.host) && { servername: item.host }), rejectUnauthorized: !onThisPc(item.host) } });
  } catch (error) {
    client.close();
    if (error.code === 530) throw new Error('The server refused the login. Check the user name and the password.');
    if (item.protocol === 'ftps' && [500, 502, 504, 534].includes(error.code)) throw new Error('This server offers no encryption for FTP. Ask its owner for SFTP or FTPS.');
    throw error;
  }
  const entry = (info) => ({ name: info.name, folder: info.isDirectory, size: info.size, ...(info.modifiedAt && { changed: info.modifiedAt.toISOString().slice(0, 16) }) });
  const list = async (folder) => (await client.list(folder)).filter(({ name }) => !['.', '..'].includes(name)).map(entry);
  return {
    start: await client.pwd(), alive: () => !client.closed, close: () => client.close(), list,
    // Not every server can tell about a single file, but each can list the folder it is in.
    look: async (file) => file === '/' ? { name: '/', folder: true } : (await list(path.posix.dirname(file)).catch((error) => { if (error.code === 550) return []; throw error; })).find(({ name }) => name === path.posix.basename(file)) ?? null,
    get: (file, to) => client.downloadTo(to, file), put: (from, file) => client.uploadFrom(from, file),
    move: (file, to) => client.rename(file, to), makeFolder: (folder) => client.send('MKD ' + folder),
    remove: (file, isFolder) => isFolder ? client.send('RMD ' + file) : client.remove(file),
  };
}

const open = (item, secret, options) => (item.protocol === 'sftp' ? openSftp : openFtp)(item, secret, options);

// A connection stays open for a moment, because one task often needs it several times. One thing at a time goes over it.
const running = new Map();
async function using({ item, secret, local, signal }, work) {
  let line = running.get(item.id);
  if (!line) running.set(item.id, line = { turn: Promise.resolve() });
  const before = line.turn, { promise, resolve } = Promise.withResolvers();
  line.turn = promise;
  await before;
  clearTimeout(line.timer);
  const drop = () => { line.server?.close(); line.server = null; };
  const now = JSON.stringify([item, secret]);
  signal?.addEventListener('abort', drop, { once: true });
  try {
    signal?.throwIfAborted();
    if (line.now !== now || !line.server?.alive()) { drop(); line.server = await open(item, secret, { local }); line.now = now; }
    return await work(line.server);
  } catch (error) { drop(); throw error; }
  finally {
    signal?.removeEventListener('abort', drop);
    line.timer = setTimeout(drop, REST);
    line.timer.unref?.();
    resolve();
  }
}
const closeAll = () => { for (const { server, timer } of running.values()) { clearTimeout(timer); server?.close(); } running.clear(); };

// Paths start in the folder of the connection and cannot leave it.
function placed(server, item, value = '') {
  if (/\p{Cc}/u.test(value)) throw new Error('That path has characters that are not allowed.');
  const root = path.posix.resolve(server.start || '/', item.folder || '.'), full = path.posix.resolve(root, value.replace(/\\/g, '/'));
  if (item.folder && full !== root && !full.startsWith(root.replace(/\/$/, '') + '/')) throw new Error('This connection only reaches ' + root + ' and what is in it.');
  return full;
}

async function ensureFolder(server, folder) {
  if (folder === '/' || await server.look(folder)) return;
  await ensureFolder(server, path.posix.dirname(folder));
  await server.makeFolder(folder);
}

// Everything that an upload brings: one file, or a folder with what is in it.
async function gather(from) {
  const info = await fs.stat(from).catch(() => { throw new Error('There is nothing at ' + from + '.'); });
  if (info.isFile()) return [{ full: from, under: '' }];
  const found = [];
  for (const entry of await fs.readdir(from, { recursive: true, withFileTypes: true })) if (entry.isFile()) {
    const full = path.join(entry.parentPath, entry.name);
    found.push({ full, under: path.relative(from, full).replace(/\\/g, '/') });
    if (found.length > FILES) throw new Error('The folder has more than ' + FILES + ' files. Upload a smaller part of it.');
  }
  if (!found.length) throw new Error('That folder is empty.');
  return found;
}

// What is about to be replaced on the server is kept on this PC for a month.
async function keepOld(server, file, size, kept) {
  if (size > LARGEST) return null;
  const old = Date.now() - KEPT_DAYS * 86_400_000;
  for (const name of await fs.readdir(kept).catch(() => [])) { const full = path.join(kept, name); if (await fs.stat(full).then((info) => info.isFile() && info.mtimeMs < old, () => false)) await fs.rm(full, { force: true }); }
  const full = await freeName(kept, new Date().toISOString().slice(0, 10) + ' ' + path.posix.basename(file));
  await server.get(file, require('node:fs').createWriteStream(full));
  return full;
}

const many = (count, word) => count === 1 ? 'one ' + word : count + ' ' + word + 's';
const keptIn = ({ downloads, kept }) => kept ?? path.join(downloads, 'Replaced by WormDive');

// Uploads and written text go the same way: look what is there, say it, keep the old version, and send.
async function planPut(context, pairs, what) {
  const { item } = context;
  const { all, over } = await using(context, async (server) => {
    const all = pairs.map((pair) => ({ ...pair, to: placed(server, item, pair.to) })), folders = new Map();
    for (const { to } of all) { const folder = path.posix.dirname(to); if (!folders.has(folder)) folders.set(folder, await server.look(folder) ? await server.list(folder) : []); }
    const there = all.map((pair) => ({ ...pair, old: folders.get(path.posix.dirname(pair.to)).find(({ name }) => name === path.posix.basename(pair.to)) }));
    if (there.some(({ old }) => old?.folder)) throw new Error('There is a folder with that name on the server.');
    return { all: there, over: there.filter(({ old }) => old) };
  });
  const lost = over.filter(({ old }) => old.size > LARGEST);
  return {
    pairs: all, risk: lost.length ? 'delete' : 'change',
    text: what + ' to ' + (all.length === 1 ? all[0].to : path.posix.dirname(all[0].to)) + (over.length ? '\n' + (over.length === 1 ? 'It replaces ' : 'It replaces ' + over.length + ' files, such as ') + over[0].to + '. ' + (lost.length ? 'The old version is too large to keep.' : 'The old version is kept on this PC.') : ''),
  };
}

async function runPut(context, source) {
  const saved = [];
  await using(context, async (server) => {
    for (const pair of context.pairs) {
      if (pair.old) { const kept = await keepOld(server, pair.to, pair.old.size, keptIn(context)); if (kept) saved.push(kept); }
      else await ensureFolder(server, path.posix.dirname(pair.to));
      await server.put(source(pair), pair.to);
      const now = await server.look(pair.to);
      if (!now) throw new Error('The server took ' + pair.to + ', but it is not there afterwards.');
    }
  });
  return { performed: true, files: context.pairs.length, to: context.pairs.length === 1 ? context.pairs[0].to : path.posix.dirname(context.pairs[0].to), ...(saved.length && { oldVersions: saved.slice(0, 5) }) };
}

const need = (value, what) => { if (!value) throw new Error('Give ' + what + '.'); return value; };
const acts = {
  list: {
    plan: () => ({ risk: 'read' }),
    run: ({ path: folder }, context) => using(context, async (server) => {
      const full = placed(server, context.item, folder), items = (await server.list(full)).sort((a, b) => b.folder - a.folder || a.name.localeCompare(b.name));
      return { folder: full, count: items.length, items: items.slice(0, 200).map(({ folder: isFolder, name, size, changed }) => isFolder ? name + '/' : name + ' (' + size + ' bytes' + (changed ? ', ' + changed : '') + ')'), ...(items.length > 200 && { cut: 'Only the first 200.' }) };
    }),
  },
  read: {
    plan: () => ({ risk: 'read' }),
    run: ({ path: file }, context) => using(context, async (server) => {
      const to = new Collect(TEXT), full = placed(server, context.item, need(file, 'the path of the file'));
      await server.get(full, to);
      const data = Buffer.concat(to.parts), text = data.toString('utf8');
      if (data.includes(0)) return { file: full, bytes: data.length, note: 'This is no text. Use download.' };
      return { file: full, text: text.slice(0, SHOWN), ...(text.length > SHOWN && { cut: 'Only the first part of ' + text.length + ' characters. Download it to work with all of it.' }) };
    }),
  },
  download: {
    plan: () => ({ risk: 'read' }),
    run: ({ path: from }, context) => using(context, async (server) => {
      const full = placed(server, context.item, need(from, 'the path of the file')), info = await server.look(full), saved = [];
      if (!info) throw new Error('There is nothing at ' + full + ' on the server.');
      const take = async (file, folder) => { const to = await freeName(folder, path.posix.basename(file)); await server.get(file, require('node:fs').createWriteStream(to)); saved.push(to); };
      const walk = async (folder, into, deep) => {
        for (const entry of await server.list(folder)) {
          if (saved.length >= FILES || deep > 12) throw new Error('The folder is too large. ' + saved.length + ' files were saved in ' + into + '. Download a smaller part.');
          const next = path.posix.join(folder, entry.name);
          if (/[\\/]/.test(entry.name)) continue;
          if (entry.folder) await walk(next, path.join(into, entry.name.replace(/[<>:"|?*\p{Cc}]/gu, '_').replace(/[. ]+$/, '') || '_'), deep + 1); else await take(next, into);
        }
      };
      if (!info.folder) await take(full, context.downloads);
      else {
        let into = path.join(context.downloads, path.posix.basename(full).replace(/[<>:"|?*\p{Cc}]/gu, '_') || context.item.host);
        for (let i = 2; await fs.stat(into).catch(() => null); i++) into = into.replace(/(?: \(\d+\))?$/, ' (' + i + ')');
        await walk(full, into, 0);
        return { performed: true, saved: into, files: saved.length };
      }
      return { performed: true, saved: saved[0] };
    }),
  },
  upload: {
    async plan({ file, path: to = '' }, context) {
      const from = context.local(need(file, 'file, the path on this PC')), found = await gather(from), one = found.length === 1 && !found[0].under;
      const target = one ? !to || /[\\/]$/.test(to) ? to + path.basename(from) : to : to;
      const plan = await planPut(context, found.map((entry) => ({ from: entry.full, to: one ? target : path.posix.join(target.replace(/\\/g, '/'), entry.under) })), one ? 'Upload ' + from : 'Upload ' + many(found.length, 'file') + ' from ' + from);
      return plan;
    },
    run: (_input, context) => runPut(context, (pair) => require('node:fs').createReadStream(pair.from)),
  },
  write: {
    async plan({ path: to, text }, context) {
      if (text === undefined) throw new Error('Give text, what the file should contain.');
      const plan = await planPut(context, [{ to: need(to, 'the path of the file') }], 'Write a file');
      return { ...plan, text: plan.text + '\n\n' + text };
    },
    run: ({ text }, context) => runPut(context, () => Readable.from([Buffer.from(text)])),
  },
  move: {
    plan: ({ path: from, to }, context) => using(context, async (server) => {
      const source = placed(server, context.item, need(from, 'path')), target = placed(server, context.item, need(to, 'to, the new path'));
      if (await server.look(target)) throw new Error('Something is already at ' + target + '.');
      return { risk: 'change', source, target, text: 'Move ' + source + '\nto ' + target };
    }),
    run: (_input, context) => using(context, async (server) => { await server.move(context.source, context.target); return { performed: true, to: context.target }; }),
  },
  make_folder: {
    plan: ({ path: folder }, context) => using(context, async (server) => { const full = placed(server, context.item, need(folder, 'path')); return { risk: 'change', full, text: 'Make the folder ' + full }; }),
    run: (_input, context) => using(context, async (server) => { await ensureFolder(server, context.full); return { performed: true, folder: context.full }; }),
  },
  delete: {
    plan: ({ path: file }, context) => using(context, async (server) => {
      const full = placed(server, context.item, need(file, 'path')), info = await server.look(full);
      if (!info) throw new Error('There is nothing at ' + full + '.');
      if (full === placed(server, context.item)) throw new Error('The folder of the connection itself stays.');
      return { risk: 'delete', full, folder: info.folder, text: 'Delete ' + (info.folder ? 'the empty folder ' : '') + full };
    }),
    // A folder with something in it is refused by the server.
    run: (_input, context) => using(context, async (server) => { await server.remove(context.full, context.folder); return { performed: true, deleted: context.full }; }),
  },
};

module.exports = {
  fields, acts, closeAll, secrets: ['password'],
  check(item) { if (item.keyFile && item.protocol !== 'sftp') throw new Error('A key file only works with SFTP.'); },
  place: (item) => [item.protocol, item.host.toLowerCase(), portOf(item), item.user, item.keyFile].join('\n'),
  describe: (item) => 'file server' + (item.folder ? ', folder ' + item.folder : ''),
  async test(item, secret, options) {
    let server;
    try { server = await open(item, secret, options); }
    catch (error) { if (!error.key) throw error; return { key: error.key, changed: !!item.trusted }; }
    try {
      const folder = placed(server, item), items = await server.list(folder);
      return { text: 'It works. ' + folder + ' has ' + many(items.length, 'item') + '.' + (item.protocol === 'ftp' ? ' FTP sends your password unencrypted, so use SFTP or FTPS if the server has it.' : '') };
    } finally { server.close(); }
  },
};
