const fs = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { z } = require('zod');
const { authors } = require('./authors.cjs');
const { safeName } = require('./files.cjs');
const { macroFields, scheduleText, plain } = require('./macros.cjs');
const { slug, isSkill, skillFolders, skillInfo, shortly, mentioned, JUNK } = require('./skill-files.cjs');
const { version } = require('../package.json');

const MB = 1024 * 1024;
const LIMITS = { archive: 20 * MB, total: 50 * MB, files: 2000, manifest: 256 * 1024, skill: 200 * 1024, icon: 64 * 1024, tools: 100, schema: 30_000, text: 50_000, images: 5 * MB };
const TIMEOUTS = { connect: 30_000, call: 60_000, tools: 10_000, retry: 30_000 };
const ID = /^(?!(?:con|prn|aux|nul|com\d|lpt\d)$)[a-z0-9][a-z0-9-]{0,39}$/;
const MANIFEST = 'plugin.json';
const STATE = 'approved.json';
const GUIDE = 'README.md';
const FEATURES = { macros: 'Turns on macros: tasks you save, repeat, and can have WormDive start by itself at times you choose.',
  learning: 'Turns on learning: WormDive notes what worked in your apps, keeps the notes on this PC, and sends the ones that fit a request to the AI you use.',
  games: 'Turns on training for games: WormDive watches the keys and a small gray picture of a game you choose while you play it, and presses keys in it to practice.',
  dictionary: 'Turns on the dictionary: your own words for things, kept on this PC, are used in every request.' };

// Hidden and direction-changing characters could make the approval screen say something else than what runs.
const HIDDEN = [/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u, 'Hidden characters are not allowed.'];
const visible = (limit) => z.string().trim().min(1).max(limit).regex(...HIDDEN);
const loopback = (host) => host === 'localhost' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host);
const address = visible(500).refine((text) => {
  if (!URL.canParse(text)) return false;
  const url = new URL(text);
  return !url.username && !url.password && (url.protocol === 'https:' || (url.protocol === 'http:' && loopback(url.hostname)));
}, 'Use an https address without a password in it, or http on this PC.');
const unique = (items) => new Set(items.map(({ name }) => name.toLowerCase())).size === items.length;

// Macros from someone else cannot go on without an end. Those of WormDive and of the user can.
const MOST_REPEATS = 100;
const manifest = z.strictObject({
  id: z.string().regex(ID, 'Use lowercase letters, numbers, and hyphens.'),
  name: visible(60),
  version: visible(30),
  description: visible(500),
  authors,
  icon: visible(200).optional(),
  needs: z.string().regex(/^\d+\.\d+\.\d+$/, 'Use a version of WormDive such as 1.2.0.').optional(),
  features: z.array(z.enum(Object.keys(FEATURES))).max(10).transform((names) => [...new Set(names)]).default([]),
  macros: z.array(z.strictObject({ ...macroFields, name: visible(60), steps: z.array(visible(2000)).min(1).max(50) })).max(50).refine(unique, 'Two macros have the same name.').default([]),
  words: z.array(z.strictObject({ say: visible(60).refine((text) => /[\p{L}\p{N}]{2}/u.test(text) && text.split('*').length < 3, 'Use a word, and at most one star.'), means: visible(120) })).max(2000).default([]),
  skills: z.array(z.strictObject({ name: visible(60), description: visible(500), file: visible(200) })).max(50).refine(unique, 'Two skills have the same name.').default([]),
  mcpServers: z.record(z.string().regex(/^[A-Za-z0-9_-]{1,30}$/), z.union([
    z.strictObject({
      command: visible(400).refine((text) => !/^[\\/]{2}/.test(text), 'Programs on other computers are not allowed.'),
      args: z.array(z.string().max(1000).regex(...HIDDEN)).max(50).default([]),
      env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/), z.string().max(4000).refine((text) => !text.includes('\0'))).refine((env) => Object.keys(env).length <= 50).default({}),
    }),
    z.strictObject({ url: address }),
  ])).refine((servers) => Object.keys(servers).length <= 10, 'Use at most 10 servers.').default({}),
});

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

function parseJson(source) {
  return JSON.parse(source.toString('utf8').replace(/^\ufeff/, ''), (key, value) => {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('The name ' + key + ' is not allowed.');
    return value;
  });
}

// Collects files by their relative path, whatever they came from, and enforces the same limits for all.
class Files extends Map {
  total = 0;
  seen = new Set();

  check(name, size) {
    let safe;
    try {
      const { directories, stem, ext } = safeName(name);
      safe = [...directories, stem + ext].join('/');
    } catch {}
    if (safe !== name || name.length > 200) throw new Error('This plugin has a file name that is not allowed: ' + name.slice(0, 100));
    if (this.seen.has(name.toLowerCase())) throw new Error('This plugin has the same file twice: ' + name);
    if (this.size >= LIMITS.files) throw new Error('This plugin has more than ' + LIMITS.files + ' files.');
    if (this.total + size > LIMITS.total) throw new Error('This plugin is larger than ' + LIMITS.total / MB + ' MB.');
  }

  add(name, data) {
    this.check(name, data.length);
    this.seen.add(name.toLowerCase());
    this.total += data.length;
    this.set(name, data);
  }
}

async function readFolder(root) {
  const files = new Files();
  const visit = async (folder) => {
    for (const entry of await fs.readdir(path.join(root, folder), { withFileTypes: true })) {
      const name = folder ? folder + '/' + entry.name : entry.name;
      if (JUNK.test(name)) continue;
      if (entry.isSymbolicLink()) throw new Error('Plugins cannot contain links to other places: ' + name);
      if (entry.isDirectory()) { await visit(name); continue; }
      if (!entry.isFile()) throw new Error('This plugin has something that is not a file: ' + name);
      files.check(name, (await fs.stat(path.join(root, name))).size);
      files.add(name, await fs.readFile(path.join(root, name)));
    }
  };
  await visit('');
  return files;
}

function readZip(data) {
  const damaged = () => new Error('This zip file is damaged or uses a feature WormDive does not support.');
  let end = data.length - 22;
  while (end >= 0 && end >= data.length - 22 - 0xffff && data.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0 || data.readUInt32LE(end) !== 0x06054b50) throw damaged();
  const count = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16);
  if (data.readUInt32LE(end + 4) || count !== data.readUInt16LE(end + 8) || count === 0xffff || at === 0xffffffff) throw damaged();
  const files = new Files();
  // A whole repository can come along with a skill. Only what belongs to the skills is unpacked.
  const names = [];
  for (let i = 0, spot = at; i < count && spot + 46 <= data.length && data.readUInt32LE(spot) === 0x02014b50; i++) {
    const length = data.readUInt16LE(spot + 28);
    names.push(data.toString('utf8', spot + 46, spot + 46 + length).replaceAll('\\', '/'));
    spot += 46 + length + data.readUInt16LE(spot + 30) + data.readUInt16LE(spot + 32);
  }
  const own = names.some((name) => name === MANIFEST || /^[^./][^/]*\/plugin\.json$/.test(name)), folders = own ? [] : skillFolders(names);
  const wanted = (name) => !JUNK.test(name) && (!folders.length || folders.some((folder) => name.startsWith(folder)));
  try {
    for (let i = 0; i < count; i++) {
      if (data.readUInt32LE(at) !== 0x02014b50) throw damaged();
      const flags = data.readUInt16LE(at + 8), method = data.readUInt16LE(at + 10), crc = data.readUInt32LE(at + 16);
      const packed = data.readUInt32LE(at + 20), size = data.readUInt32LE(at + 24), length = data.readUInt16LE(at + 28);
      const kind = (data.readUInt32LE(at + 38) >>> 16) & 0xf000, local = data.readUInt32LE(at + 42);
      const name = data.toString('utf8', at + 46, at + 46 + length).replaceAll('\\', '/');
      at += 46 + length + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
      if (!wanted(name)) continue;
      if (kind === 0xa000) throw new Error('Plugins cannot contain links to other places: ' + name);
      if (name.endsWith('/')) { new Files().check(name.slice(0, -1), 0); continue; }
      if (flags & 1 || ![0, 8].includes(method) || data.readUInt32LE(local) !== 0x04034b50) throw damaged();
      files.check(name, size);
      const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
      if (start + packed > data.length) throw damaged();
      const body = data.subarray(start, start + packed);
      // The size in the zip can lie, so unpacking stops at the size it promised.
      const content = method ? zlib.inflateRawSync(body, { maxOutputLength: Math.max(1, size) }) : body;
      if (content.length !== size || zlib.crc32(content) !== crc) throw damaged();
      files.add(name, content);
    }
  } catch (error) {
    throw error.code ? damaged() : error;
  }
  return files;
}

// The skills in a folder, each as files of its own.
async function readSkills(root) {
  const names = [];
  const visit = async (folder, depth) => {
    for (const entry of await fs.readdir(path.join(root, folder), { withFileTypes: true })) {
      const name = folder + entry.name;
      if (JUNK.test(name) || entry.name === 'node_modules') continue;
      if (entry.isDirectory() && depth < 6) await visit(name + '/', depth + 1);
      else if (entry.isFile() && isSkill(name)) names.push(name);
    }
  };
  await visit('', 0);
  const result = [];
  for (const folder of skillFolders(names)) result.push(Object.assign(await readFolder(path.join(root, folder)), { title: path.basename(path.join(root, folder)) }));
  return result;
}

// One text file. Next to it can be anything, for example all downloads, so only what the text names comes along.
async function readSkillFile(source) {
  const folder = path.dirname(source), text = await fs.readFile(source), files = Object.assign(new Files(), { title: isSkill(source) ? path.basename(folder) : path.basename(source, path.extname(source)) });
  if (text.length > LIMITS.skill) throw new Error('A skill must be under ' + LIMITS.skill / 1024 + ' KB.');
  // In a folder of its own name, everything belongs to it.
  if (isSkill(source) && slug(files.title) === slug(skillInfo(text.toString('utf8'), { file: 'SKILL.md', files: [], title: files.title }).name)) return Object.assign(await readFolder(folder), { title: files.title });
  files.add('SKILL.md', text);
  for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
    if (JUNK.test(entry.name) || isSkill(entry.name) || entry.name === path.basename(source) || !mentioned(text.toString('utf8'), entry.name, entry.isDirectory())) continue;
    if (entry.isFile()) { files.check(entry.name, (await fs.stat(path.join(folder, entry.name))).size); files.add(entry.name, await fs.readFile(path.join(folder, entry.name))); }
    if (entry.isDirectory()) for (const [name, data] of await readFolder(path.join(folder, entry.name))) files.add(entry.name + '/' + name, data);
  }
  return files;
}

async function readSource(source) {
  const info = await fs.stat(source).catch(() => { throw new Error('Nothing exists at ' + source + '.'); });
  if (info.isDirectory()) {
    const root = await fs.realpath(source), own = await fs.stat(path.join(root, MANIFEST)).catch(() => null), skills = own ? [] : await readSkills(root);
    return skills.length ? skills : [await readFolder(root)];
  }
  const type = path.extname(source).toLowerCase();
  if (type === '.json') {
    if (info.size > LIMITS.manifest) throw new Error('This plugin file is too large.');
    const files = new Files();
    files.add(MANIFEST, await fs.readFile(source));
    return [files];
  }
  if (type === '.md') return [await readSkillFile(source)];
  if (!['.zip', '.skill'].includes(type)) throw new Error('Choose a folder, a .zip file, the plugin.json of a plugin, or the SKILL.md of a skill.');
  if (info.size > LIMITS.archive) throw new Error('This zip file is larger than ' + LIMITS.archive / MB + ' MB.');
  const files = readZip(await fs.readFile(source));
  if (files.has(MANIFEST)) return [files];
  const folders = [...files.keys()].some((name) => /^[^./][^/]*\/plugin\.json$/.test(name)) ? [] : skillFolders([...files.keys()]);
  if (folders.length) return folders.map((folder) => {
    const part = Object.assign(new Files(), { title: folder ? path.posix.basename(folder) : path.basename(source, path.extname(source)) });
    for (const [name, data] of files) if (name.startsWith(folder)) part.add(name.slice(folder.length), data);
    return part;
  });
  // Windows often zips the folder itself instead of what is in it.
  const tops = new Set([...files.keys()].map((name) => name.split('/')[0]));
  const [top] = tops;
  if (tops.size !== 1 || !files.has(top + '/' + MANIFEST)) return [files];
  const inner = new Files();
  for (const [name, data] of files) inner.add(name.slice(top.length + 1), data);
  return [inner];
}

// A skill as other AI programs use it has no plugin.json. Everything comes from its SKILL.md then.
// id: the folder it is installed in. official: exactly these files are in the list of WormDive. What a plugin says about its authors proves nothing.
function readManifest(files, id, official = false) {
  const source = files.get(MANIFEST);
  if (!source) {
    const file = [...files.keys()].find((name) => isSkill(name) && !name.includes('/'));
    if (!file) throw new Error('There is no plugin.json and no SKILL.md here, so this is neither a plugin nor a skill.');
    const data = files.get(file);
    if (data.length > LIMITS.skill) throw new Error('A skill must be under ' + LIMITS.skill / 1024 + ' KB.');
    const { author, ...found } = skillInfo(data.toString('utf8'), { file, files: [...files.keys()], title: files.title, id }), known = authors.safeParse(author ? [{ name: author }] : []);
    return { features: [], macros: [], words: [], mcpServers: {}, ...found, authors: known.success ? known.data ?? [] : [] };
  }
  if (source.length > LIMITS.manifest) throw new Error('This plugin file is too large.');
  let info;
  try { info = manifest.parse(parseJson(source)); }
  catch (error) { throw new Error('This plugin.json is not valid. ' + plain(error).message); }
  if (!official && info.macros.some(({ repeat }) => repeat < 1 || repeat > MOST_REPEATS)) throw new Error('A macro in a plugin that is not from the list of WormDive can repeat 1 to ' + MOST_REPEATS + ' times. Your own macros have no such limit.');
  if (info.needs && newer(info.needs, version)) throw new Error('This plugin needs WormDive ' + info.needs + ' or newer.');
  for (const { name, file } of info.skills) {
    const data = files.get(file.replaceAll('\\', '/'));
    if (!data) throw new Error('The file for the skill ' + name + ' is missing or outside the plugin: ' + file);
    if (!/\.(?:md|txt)$/i.test(file) || data.length > LIMITS.skill) throw new Error('A skill must be a .md or .txt file under ' + LIMITS.skill / 1024 + ' KB: ' + file);
  }
  if (info.icon) {
    const data = files.get(info.icon.replaceAll('\\', '/'));
    if (!data || !/\.(?:svg|png)$/i.test(info.icon) || data.length > LIMITS.icon) throw new Error('The icon must be a .svg or .png file in the plugin, under ' + LIMITS.icon / 1024 + ' KB: ' + info.icon);
  }
  return info;
}

// As a picture for the screen. Scripts in it do not run there.
function iconOf({ icon }, files) {
  const data = icon && files.get(icon.replaceAll('\\', '/'));
  return data ? 'data:image/' + (/svg$/i.test(icon) ? 'svg+xml' : 'png') + ';base64,' + data.toString('base64') : '';
}

// 1.10.0 is newer than 1.9.2.
function newer(a, b) {
  const [left, right] = [a, b].map((text) => (text.match(/\d+/g) ?? []).map(Number));
  for (let i = 0; i < Math.max(left.length, right.length); i++)
    if ((left[i] ?? 0) !== (right[i] ?? 0)) return (left[i] ?? 0) > (right[i] ?? 0);
  return false;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const hashes = (files) => [...files].map(([name, data]) => [name, sha256(data)]).sort(([a], [b]) => a < b ? -1 : 1);
const place = (url) => { const { origin, pathname, search } = new URL(url); return origin + pathname + (search && '?…'); };
const commandLine = ({ command, args }) => [command, ...args].map((part) => !part || /[\s"]/.test(part) ? JSON.stringify(part) : part).join(' ');

// What the user agrees to by turning the plugin on.
function access({ features, macros, words = [], skills, mcpServers, kind, programs = [] }) {
  const lines = features.map((name) => FEATURES[name]);
  for (const [name, server] of Object.entries(mcpServers)) {
    if (server.url) { lines.push('Connects to ' + place(server.url) + ' (' + name + ') and sends it what the AI asks it to do.'); continue; }
    const names = Object.keys(server.env);
    lines.push('Runs a program on this PC (' + name + '): ' + commandLine(server) + '. It can do anything you can do, including reading and changing your files and using the internet.' +
      (names.length ? ' It is given these settings: ' + names.join(', ') + '.' : ''));
  }
  if (macros.length) lines.push('Adds macros that can control this PC: ' + macros.map(({ name, schedule, repeat }) => name + ' (' + scheduleText(schedule) + (repeat === 0 ? ', repeats until you stop it' : repeat > MOST_REPEATS ? ', repeats ' + repeat + ' times' : '') + ')').join(', ') + '.');
  if (words.length) lines.push('Gives ' + words.length + ' words and phrases a meaning in your requests, such as “' + words[0].say.replace('*', '…') + '” for “' + words[0].means.replace('*', '…') + '”.');
  if (kind === 'skill') return ['Gives the AI instructions to follow when a request fits them. They can lead it to use apps, files, and commands on this PC, within your permissions.' +
    (programs.length ? ' It comes with programs the AI may run: ' + programs.slice(0, 8).join(', ') + (programs.length > 8 ? ', and ' + (programs.length - 8) + ' more' : '') + '.' : '')];
  if (skills.length) lines.push('Adds instructions the AI can read and follow: ' + skills.map(({ name }) => name).join(', ') + '.');
  return lines.length ? lines : ['Nothing.'];
}

// Closing can return a moment early, so wait until Windows has really ended the program.
async function ended(pid) {
  for (let i = 0; pid && i < 100; i++) {
    try { process.kill(pid, 0); } catch { return; }
    await delay(50);
  }
}

// Whole lines, also when they arrive in pieces.
function eachLine(stream, use) {
  let rest = '';
  stream.setEncoding('utf8');
  stream.on('data', (data) => {
    const lines = (rest + data).split(/\r?\n/);
    rest = lines.pop().slice(-4000);
    for (const line of lines) if (line.trim()) use(line);
  });
  stream.on('end', () => { if (rest.trim()) use(rest); });
  stream.on('error', () => {});
}

async function connectServer({ server, cwd, signal, timeout, output = () => {} }) {
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const client = new Client({ name: 'wormdive', version: '1.0.0' });
  let transport, pid;
  if (server.url) {
    const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
    transport = new StreamableHTTPClientTransport(new URL(server.url));
  } else {
    const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
    transport = new StdioClientTransport({ command: server.command, args: server.args, env: server.env, cwd, stderr: 'pipe' });
    eachLine(transport.stderr, output);
    const start = transport.start.bind(transport);
    transport.start = async () => { await start(); pid = transport.pid; };
  }
  try { await client.connect(transport, { signal, timeout }); }
  catch (error) { await client.close().catch(() => {}); await transport.close().catch(() => {}); await ended(pid); throw error; }
  const close = client.close.bind(client);
  client.close = async () => { try { await close(); } finally { await ended(pid); } };
  return client;
}

// AI providers accept only short, plain tool names.
function toolName(id, server, tool) {
  const full = [id, server, tool].join('__');
  const safe = full.replace(/[^A-Za-z0-9_-]/g, '_');
  return safe === full && full.length <= 64 ? full : safe.slice(0, 55) + '_' + sha256(full).slice(0, 8);
}

function readResult({ content = [], structuredContent, isError }) {
  const text = [], images = [];
  let size = 0;
  for (const part of content) {
    if (part.type === 'text') text.push(part.text);
    else if (part.type === 'resource' && typeof part.resource.text === 'string') text.push(part.resource.text);
    else if (part.type === 'resource_link') text.push(part.name + ': ' + part.uri);
    else if (part.type === 'image' && /^image\/(?:png|jpeg|webp|gif)$/.test(part.mimeType) && (size += part.data.length) <= LIMITS.images) images.push({ mimeType: part.mimeType, data: part.data });
    else text.push('[A result of type ' + part.type + ' was left out.]');
  }
  if (!text.length && structuredContent) text.push(JSON.stringify(structuredContent));
  const joined = text.join('\n');
  return { ok: !isError, text: joined.length > LIMITS.text ? joined.slice(0, LIMITS.text) + '\n[The rest was left out.]' : joined, images };
}

const abortable = (promise, signal) => !signal ? promise : new Promise((resolve, reject) => {
  const stop = () => reject(signal.reason);
  if (signal.aborted) stop();
  signal.addEventListener('abort', stop, { once: true });
  promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
});

// Windows keeps a folder busy for a moment after a program in it ends.
async function patiently(work) {
  for (let i = 0; ; i++) {
    try { return await work(); } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(error.code)) throw error;
      if (i >= 10) throw new Error('Windows says the plugin folder is still in use. Try again in a moment.');
      await delay(100 * (i + 1));
    }
  }
}

class Plugins {
  // guide: the page about writing plugins, which is kept in the folder.
  constructor({ folder, guide, connect = connectServer, onChange = () => {}, onProblem = () => {}, timeouts }) {
    Object.assign(this, { folder: path.resolve(folder), guide, connect, onChange, onProblem, timeouts: { ...TIMEOUTS, ...timeouts } });
    this.told = new Map();
    this.plugins = new Map();
    this.connections = new Map();
    this.closing = new Set();
    this.failures = new Map();
    this.names = new Map();
    this.queue = Promise.resolve();
  }

  serial(work) {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }

  // approved: the fingerprint of every file in each plugin the user turned on. No match means no approval.
  // official: the same for each plugin that was downloaded from the list of WormDive. In the file it has an older name.
  async readState() {
    let source;
    try { source = await fs.readFile(path.join(this.folder, STATE), 'utf8'); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return { approved: new Map(), official: new Map() };
    }
    try {
      const pairs = z.array(z.tuple([z.string(), z.string()]));
      const saved = z.object({ approved: z.record(z.string(), pairs), bundled: z.record(z.string(), z.object({ version: z.string(), files: pairs })) }).parse(JSON.parse(source));
      return { approved: new Map(Object.entries(saved.approved)), official: new Map(Object.entries(saved.bundled)) };
    } catch { return { approved: new Map(), official: new Map() }; }
  }

  async writeState({ approved, official }) {
    const target = path.join(this.folder, STATE), temporary = target + '.tmp';
    await fs.writeFile(temporary, JSON.stringify({ approved: Object.fromEntries(approved), bundled: Object.fromEntries(official) }), { mode: 0o600 });
    await patiently(() => fs.rename(temporary, target));
  }

  async approve(id, files) {
    const state = await this.readState();
    if (files) state.approved.set(id, files);
    else if (!state.approved.delete(id)) return;
    await this.writeState(state);
  }

  // Puts files in place as a whole: a problem leaves what was there before.
  async install(id, files) {
    const fresh = path.join(this.folder, '.new-' + id), old = path.join(this.folder, '.old-' + id), target = path.join(this.folder, id);
    try {
      for (const [name, data] of files) {
        await fs.mkdir(path.dirname(path.join(fresh, name)), { recursive: true });
        await fs.writeFile(path.join(fresh, name), data, { flag: 'wx' });
      }
      const existing = await fs.stat(target).then(() => true, () => false);
      if (existing) await patiently(() => fs.rename(target, old));
      await patiently(() => fs.rename(fresh, target)).catch(async (error) => {
        if (existing) await fs.rename(old, target);
        throw error;
      });
      await fs.rm(old, { recursive: true, force: true }).catch(() => {});
    } catch (error) {
      await fs.rm(fresh, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }

  // The approved files, or null when any of them changed. New files, such as a log the plugin writes, do not matter.
  async approvedFiles(id, expected) {
    const files = new Files();
    try {
      for (const [name, hash] of expected) {
        files.check(name, 0);
        const data = await fs.readFile(path.join(this.folder, id, name));
        if (sha256(data) !== hash) return null;
        files.add(name, data);
      }
    } catch { return null; }
    return files;
  }

  async folders() { return (await fs.readdir(this.folder, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map(({ name }) => name); }

  async scan() {
    await fs.mkdir(this.folder, { recursive: true });
    const folders = await this.folders();
    // Finish or undo an import that was cut off.
    for (const name of folders.filter((name) => /^\.(?:new|old)-/.test(name))) {
      const id = name.slice(5), full = path.join(this.folder, name);
      if (name.startsWith('.old-') && ID.test(id) && !folders.includes(id)) { await fs.rename(full, path.join(this.folder, id)); folders.push(id); }
      else await fs.rm(full, { recursive: true, force: true });
    }
    if (!this.loaded && this.guide) {
      const text = await fs.readFile(this.guide).catch(() => null), copy = path.join(this.folder, GUIDE);
      if (text && !(await fs.readFile(copy).catch(() => null))?.equals(text)) await fs.writeFile(copy, text).catch(() => {});
    }
    const state = await this.readState();
    // A plugin that was deleted by hand needs approval if it ever comes back.
    const gone = [...state.approved.keys()].filter((id) => !folders.includes(id));
    if (gone.length) { for (const id of gone) state.approved.delete(id); await this.writeState(state); }
    const next = new Map();
    for (const id of folders.filter((name) => ID.test(name)).sort()) {
      try {
        const expected = state.approved.get(id);
        const known = expected && await this.approvedFiles(id, expected);
        const files = known || await readFolder(path.join(this.folder, id));
        // An edited copy is the user's own, so it no longer counts as official.
        const official = same(known ? expected : hashes(files), state.official.get(id)?.files), info = readManifest(files, id, official);
        if (info.id !== id) throw new Error('This plugin is in a folder with another name: ' + id);
        next.set(id, { ...info, enabled: !!known, changed: !!expected && !known, files: known ? expected : hashes(files), picture: iconOf(info, files), official });
      } catch (error) {
        next.set(id, { id, name: id, version: '', description: '', features: [], macros: [], skills: [], mcpServers: {}, enabled: false, changed: false, official: false, files: [], problem: error.message });
      }
    }
    const lost = [...this.plugins.values()].filter(({ id, enabled }) => enabled && !next.get(id)?.enabled);
    this.plugins = next;
    this.loaded = true;
    // Each problem of a folder is noted once, not with every look at it.
    for (const { id, name, problem, changed } of next.values()) {
      const text = problem || (changed ? 'Its files changed after you approved it, so it is turned off.' : '');
      if (text && this.told.get(id) !== text) this.onProblem(name, text);
      this.told.set(id, text);
    }
    for (const { id } of lost) await this.shut(id);
  }

  load() { return this.serial(async () => { if (!this.loaded) await this.scan(); }); }

  view({ id, name, version, description, authors = [], enabled, changed, official, problem = '', picture = '', files, features, macros, words = [], skills, mcpServers, kind = 'plugin', programs }) {
    return {
      kind, id, name, version, description, authors, enabled, changed, official, problem, icon: picture, fingerprint: sha256(JSON.stringify(files)),
      access: access({ features, macros, words, skills, mcpServers, kind, programs }), features: [...features], macros: structuredClone(macros),
      skills: skills.map(({ name, description }) => ({ name, description })),
      servers: Object.entries(mcpServers).map(([server, spec]) => ({
        name: server, ...(spec.url ? { url: place(spec.url) } : { command: commandLine(spec), settings: Object.keys(spec.env) }),
        connected: !!this.connections.get(id + '/' + server)?.client, problem: this.failures.get(id + '/' + server)?.message ?? '',
      })),
    };
  }

  list() { return this.serial(async () => { await this.scan(); return [...this.plugins.values()].map((plugin) => this.view(plugin)); }); }

  // A file or folder can hold several skills. Each one is installed, allowed, and removed by itself.
  async importFrom(source) {
    const all = new Map((await readSource(source)).map((files) => [readManifest(files).id, files]).reverse());
    if (all.size > 50) throw new Error('There are ' + all.size + ' skills in here. Choose the folder of the ones you want.');
    const views = [];
    for (const files of [...all.values()].reverse()) views.push(await this.put(files));
    return views.length === 1 ? views[0] : views;
  }

  // official: it comes from the list of WormDive, where the user saw what it can do before the download. So it starts turned on.
  // An update stays as it was, and is off until the user allows it when it can do something new.
  async put(files, { official = false } = {}) {
    const info = readManifest(files, undefined, official), { id, version } = info;
    const view = await this.serial(async () => {
      await this.scan();
      const wanted = hashes(files), existing = this.plugins.get(id);
      if (existing && !existing.problem && existing.kind !== info.kind) throw new Error('“' + existing.name + '” already uses the folder ' + id + '. Remove it first.');
      const allowed = official && (!existing || existing.enabled && same(access(existing), access(info)));
      try {
        if (!same((await this.readState()).approved.get(id), wanted)) await this.approve(id, null);
        if (existing) {
          existing.enabled = false;
          await this.shut(id);
        }
        await this.install(id, files);
        if (official) {
          const state = await this.readState();
          state.official.set(id, { version, files: wanted });
          if (allowed) state.approved.set(id, wanted);
          await this.writeState(state);
        }
      } finally { await this.scan(); }
      return this.view(this.plugins.get(id));
    });
    this.onChange();
    return view;
  }

  // Pass the fingerprint the user was shown, so that nothing newer is approved by accident.
  async setEnabled(id, enabled, fingerprint) {
    const view = await this.serial(async () => {
      await this.scan();
      const plugin = this.plugins.get(id);
      if (!plugin) throw new Error('That plugin is no longer installed.');
      if (enabled) {
        if (plugin.problem) throw new Error(plugin.problem);
        if (fingerprint && fingerprint !== this.view(plugin).fingerprint) throw new Error('This plugin changed since you looked at it. Check what it can do again.');
        await this.approve(id, plugin.files);
      } else {
        plugin.enabled = false;
        await this.shut(id);
        await this.approve(id, null);
      }
      Object.assign(plugin, { enabled: !!enabled, changed: false });
      return this.view(plugin);
    });
    this.onChange();
    return view;
  }

  async remove(id) {
    const removed = await this.serial(async () => {
      await this.scan();
      const plugin = this.plugins.get(id);
      if (!plugin) return false;
      plugin.enabled = false;
      await this.shut(id);
      await this.approve(id, null);
      await patiently(() => fs.rm(path.join(this.folder, id), { recursive: true, force: true }));
      this.plugins.delete(id);
      return true;
    });
    if (removed) this.onChange();
    return removed;
  }

  async enabled() {
    await this.load();
    return [...this.plugins.values()].filter(({ enabled }) => enabled);
  }

  async features() { return [...new Set((await this.enabled()).flatMap(({ features }) => features))]; }

  async words() { return (await this.enabled()).flatMap(({ words = [] }) => words); }

  async macros() { return (await this.enabled()).flatMap(({ id, macros }) => structuredClone(macros).map((macro) => ({ plugin: id, ...macro }))); }

  async skills() {
    return (await this.enabled()).flatMap(({ id, kind, skills }) => skills.map(({ name, description }) => ({ id: id + '/' + name, plugin: id, name, description: kind === 'skill' ? shortly(description) : description })));
  }

  async readSkill(skill) {
    for (const { id, kind, skills, files } of await this.enabled()) {
      const found = skills.find(({ name }) => id + '/' + name === skill);
      if (!found) continue;
      const file = found.file.replaceAll('\\', '/');
      const data = await fs.readFile(path.join(this.folder, id, file)).catch(() => null);
      if (!data || !files.some(([name, hash]) => name === file && hash === sha256(data)))
        throw new Error('This skill changed after you approved the plugin. Turn the plugin on again to use it.');
      const text = data.toString('utf8').replace(/^\ufeff/, ''), others = files.map(([name]) => name).filter((name) => name !== file && name !== MANIFEST);
      if (kind !== 'skill') return text;
      // The AI may run what is in here, so all of it must still be what was allowed.
      if (!await this.approvedFiles(id, files)) throw new Error('The files of this skill changed after you allowed it. Turn it on again to use it.');
      return text + '\n\nThe folder of this skill is ' + path.join(this.folder, id) + '. Paths in the text start there.' + (others.length ? ' Its other files: ' + others.slice(0, 80).join(', ') +
        (others.length > 80 ? ', and ' + (others.length - 80) + ' more' : '') + '. Read or run one with a command when the text calls for it. Where the text names tools of another AI program, use your own that do the same.' : '');
    }
    throw new Error('No enabled plugin has the skill ' + skill + '.');
  }

  // Connects on first use and shares that connection.
  open(plugin, server) {
    const key = plugin.id + '/' + server;
    const current = this.connections.get(key);
    if (current) return current.ready;
    const abort = new AbortController();
    const entry = { abort };
    this.connections.set(key, entry);
    const drop = () => { if (this.connections.get(key) === entry) this.connections.delete(key); };
    entry.ready = (async () => {
      if (this.closed || !plugin.enabled) throw new Error(plugin.name + ' is turned off.');
      if (!await this.approvedFiles(plugin.id, plugin.files)) {
        plugin.enabled = false;
        plugin.changed = true;
        this.onChange();
        throw new Error(plugin.name + ' changed after you approved it. Turn it on again to use it.');
      }
      abort.signal.throwIfAborted();
      const timeout = this.timeouts.connect;
      const client = await this.connect({ plugin: plugin.id, name: server, server: plugin.mcpServers[server], cwd: path.join(this.folder, plugin.id), signal: abort.signal, timeout,
        output: (line) => this.onProblem(plugin.name, line, 'output') });
      client.onclose = drop;
      try {
        abort.signal.throwIfAborted();
        const tools = [];
        let cursor;
        for (let page = 0; page < 10 && tools.length < LIMITS.tools; page++) {
          const result = await client.listTools(cursor ? { cursor } : {}, { signal: abort.signal, timeout });
          tools.push(...result.tools);
          if (!(cursor = result.nextCursor)) break;
        }
        entry.tools = tools.slice(0, LIMITS.tools).filter(({ name, inputSchema }) => name.length <= 200 && JSON.stringify(inputSchema).length <= LIMITS.schema);
        abort.signal.throwIfAborted();
      } catch (error) { await client.close().catch(() => {}); throw error; }
      entry.client = client;
      this.failures.delete(key);
      for (const { name } of entry.tools) this.names.set(toolName(plugin.id, server, name), { id: plugin.id, server, tool: name });
      return entry;
    })();
    entry.ready.catch((error) => {
      drop();
      if (abort.signal.aborted) return;
      const message = this.explain(error, plugin.name, this.timeouts.connect, true);
      this.failures.set(key, { message, time: Date.now() });
      this.onProblem(plugin.name, message + (error?.message && !message.includes(error.message) ? ' (' + error.message + ')' : ''));
    });
    return entry.ready;
  }

  explain(error, name, timeout, starting) {
    if (error?.code === -32001) return name + ' did not answer within ' + Math.round(timeout / 1000) + ' seconds.';
    if (starting && (error?.code === -32000 || error?.code === 'ENOENT')) return name + ' could not start. The program it needs may not be installed on this PC.';
    if (error?.code === -32000) return name + ' stopped unexpectedly. What it was doing may be partly done.';
    return (error?.message || name + ' did not work.').slice(0, 1000);
  }

  // The servers that are not connected yet, with what their plugin is for.
  async starting() {
    return (await this.enabled()).flatMap((plugin) => Object.keys(plugin.mcpServers).filter((server) => {
      const key = plugin.id + '/' + server;
      return !this.connections.get(key)?.client && Date.now() - (this.failures.get(key)?.time ?? -Infinity) >= this.timeouts.retry;
    }).map((server) => ({ name: plugin.name, server, about: plugin.description })));
  }

  // Tools from every enabled plugin. A server that fails is reported in list(). A slow one keeps starting and joins a later call.
  // wait: how long to give a server that is not connected yet.
  async tools({ signal, wait = this.timeouts.tools } = {}) {
    const jobs = (await this.enabled()).flatMap((plugin) => Object.keys(plugin.mcpServers).map(async (server) => {
      const key = plugin.id + '/' + server;
      if (Date.now() - (this.failures.get(key)?.time ?? -Infinity) < this.timeouts.retry) return [];
      const entry = await Promise.race([this.open(plugin, server).catch(() => null), delay(wait, null, { ref: false })]);
      if (!entry || !plugin.enabled) return [];
      return entry.tools.map(({ name, title, description, inputSchema, annotations }) => ({
        name: toolName(plugin.id, server, name), description: (description || title || name).slice(0, 2000),
        schema: inputSchema, readOnly: annotations?.readOnlyHint === true, from: key,
      }));
    }));
    return (await abortable(Promise.all(jobs), signal)).flat();
  }

  async call(name, args = {}, signal) {
    signal?.throwIfAborted();
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Plugin tools need named values.');
    const known = this.names.get(name);
    const plugin = known && (await this.enabled()).find(({ id }) => id === known.id);
    if (!plugin?.mcpServers[known.server]) throw new Error('No enabled plugin has the tool ' + name + '.');
    const key = known.id + '/' + known.server;
    let entry;
    try { entry = await abortable(this.open(plugin, known.server), signal); }
    catch (error) { signal?.throwIfAborted(); throw new Error(this.explain(error, plugin.name, this.timeouts.connect, true)); }
    try {
      const result = readResult(await entry.client.callTool({ name: known.tool, arguments: args }, undefined, { signal, timeout: this.timeouts.call }));
      if (!result.ok) this.onProblem(plugin.name, known.tool + ': ' + (result.text || 'It reported an error.'));
      return result;
    } catch (error) {
      signal?.throwIfAborted();
      // A server that hangs or loses its session gets a new start next time. The call itself is not repeated, because it may have worked.
      if (!(error?.code < 0) || error.code === -32001) {
        if (this.connections.get(key) === entry) this.connections.delete(key);
        const closing = entry.client.close().catch(() => {}).finally(() => this.closing.delete(closing));
        this.closing.add(closing);
      }
      const message = this.explain(error, plugin.name, this.timeouts.call);
      this.onProblem(plugin.name, known.tool + ': ' + message);
      throw new Error(message);
    }
  }

  // Closes the servers of one plugin, or all of them, and waits until they are gone.
  async shut(id) {
    const keys = [...this.connections.keys()].filter((key) => !id || key.startsWith(id + '/'));
    await Promise.all(keys.map(async (key) => {
      const entry = this.connections.get(key);
      this.connections.delete(key);
      entry.abort.abort();
      const open = await entry.ready.catch(() => null);
      await open?.client.close().catch(() => {});
    }));
    await Promise.all(this.closing);
    for (const key of this.failures.keys()) if (!id || key.startsWith(id + '/')) this.failures.delete(key);
  }

  async dispose() {
    this.closed = true;
    await this.shut();
  }
}

module.exports = { Plugins, Files, LIMITS, readResult, manifest, access, newer, readFolder, readManifest, iconOf, same };
