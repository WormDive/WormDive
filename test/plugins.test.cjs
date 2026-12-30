const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { setTimeout: delay } = require('node:timers/promises');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { Plugins } = require('../src/plugins.cjs');
const { PluginStore } = require('../src/plugin-store.cjs');
const { authorPage } = require('../src/authors.cjs');
const { build, target } = require('../scripts/build-catalog.cjs');
const { Macros } = require('../src/macros.cjs');
const { Abilities } = require('../src/abilities.cjs');

const SERVER = path.join(__dirname, 'fixtures', 'plugin-server.cjs');
const base = { id: 'sample', name: 'Sample', version: '1.0.0', description: 'For tests.' };

function setup(t, options) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-plugins-'));
  const folder = path.join(root, 'installed'), log = path.join(root, 'starts.txt');
  const make = (more) => {
    const plugins = new Plugins({ folder, timeouts: { connect: 8000, call: 8000 }, ...options, ...more });
    all.push(plugins);
    return plugins;
  };
  const all = [];
  t.after(async () => {
    await Promise.all(all.map((plugins) => plugins.dispose()));
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const json = (value, name = 'given.json') => {
    const file = path.join(root, name);
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
    return file;
  };
  const source = (files, name = 'source') => {
    for (const [file, content] of Object.entries(files)) {
      const target = path.join(root, name, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content));
    }
    return path.join(root, name);
  };
  const local = { ...base, mcpServers: { main: { command: process.execPath, args: [SERVER, 'serve', log], env: { FIXTURE_TOKEN: 'do-not-show' } } } };
  const starts = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(Number) : [];
  return { root, folder, plugins: make(), make, json, source, local, starts };
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function zip(entries, change = {}) {
  const parts = [], central = [];
  let at = 0;
  for (const { name, data = '', method = 8, size, crc, attributes = 0, flags = 0 } of entries) {
    const raw = Buffer.from(data), body = method === 8 ? zlib.deflateRawSync(raw) : raw, title = Buffer.from(name);
    const local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(title.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(flags, 8); entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(crc ?? zlib.crc32(raw), 16); entry.writeUInt32LE(body.length, 20); entry.writeUInt32LE(size ?? raw.length, 24);
    entry.writeUInt16LE(title.length, 28); entry.writeUInt32LE(attributes, 38); entry.writeUInt32LE(at, 42);
    parts.push(local, title, body); central.push(entry, title);
    at += 30 + title.length + body.length;
  }
  const end = Buffer.alloc(22), directory = Buffer.concat(central);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(change.count ?? entries.length, 8); end.writeUInt16LE(change.count ?? entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, directory, end]);
}

test('A plugin arrives turned off, and the approval screen says what it can do', async (t) => {
  const { plugins, make, json, local, folder, starts } = setup(t);
  const view = await plugins.importFrom(json({
    ...local, macros: [{ name: 'Tidy', steps: ['tidy up'], schedule: { at: '09:00', days: [1] } }],
    mcpServers: { ...local.mcpServers, web: { url: 'https://example.com/mcp?token=hidden' } },
  }));
  assert.equal(view.enabled, false);
  const access = view.access.join('\n');
  for (const part of ['plugin-server.cjs', 'FIXTURE_TOKEN', 'https://example.com/mcp', 'Tidy (Monday at 09:00)']) assert.ok(access.includes(part), part);
  assert.deepEqual(view.macros[0].steps, ['tidy up']);
  assert.ok(!JSON.stringify(await plugins.list()).match(/do-not-show|token=hidden/));
  assert.deepEqual([await plugins.tools(), await plugins.macros(), await plugins.skills()], [[], [], []]);
  await assert.rejects(plugins.call('sample__main__echo', { text: 'x' }), /No enabled plugin/);
  assert.deepEqual(starts(), []);
  await assert.rejects(plugins.setEnabled('sample', true, 'something else'), /changed since you looked/);
  await plugins.setEnabled('sample', true, view.fingerprint);
  assert.equal((await plugins.macros())[0].plugin, 'sample');
  assert.equal((await make().list())[0].enabled, true);
  assert.deepEqual(starts(), [], 'Turning it on does not start it yet');
  assert.equal(await plugins.remove('sample'), true);
  assert.deepEqual(await plugins.list(), []);
  assert.ok(!fs.existsSync(path.join(folder, 'sample')));
});

test('Changed content needs approval again, and unchanged content does not', async (t) => {
  const { plugins, source, folder } = setup(t);
  const from = source({ 'plugin.json': { ...base, skills: [{ name: 'Tone', description: 'How to write.', file: 'skills/tone.md' }] }, 'skills/tone.md': 'Be kind.' });
  await plugins.importFrom(from);
  await plugins.setEnabled('sample', true);
  assert.deepEqual(await plugins.skills(), [{ id: 'sample/Tone', plugin: 'sample', name: 'Tone', description: 'How to write.' }]);
  assert.equal(await plugins.readSkill('sample/Tone'), 'Be kind.');
  assert.equal((await plugins.importFrom(from)).enabled, true);
  fs.writeFileSync(path.join(from, 'extra.js'), '1');
  assert.equal((await plugins.importFrom(from)).enabled, false, 'An added file counts as a change');
  await plugins.setEnabled('sample', true);
  fs.writeFileSync(path.join(folder, 'sample', 'log.txt'), 'written by the plugin');
  assert.equal((await plugins.list())[0].enabled, true);
  fs.writeFileSync(path.join(folder, 'sample', 'skills', 'tone.md'), 'Be cruel.');
  await assert.rejects(plugins.readSkill('sample/Tone'), /changed after you approved/);
  const [view] = await plugins.list();
  assert.deepEqual([view.enabled, view.changed], [false, true]);
  await assert.rejects(plugins.readSkill('sample/Tone'), /No enabled plugin/);
});

test('Unsafe or malformed plugin files are refused', async (t) => {
  const { plugins, json, folder } = setup(t);
  const server = (value) => ({ ...base, mcpServers: { main: value } });
  const bad = [
    '{', '[]', '{"__proto__": {"x": 1}}', JSON.stringify(base).replace('{', '{"macros":[{"constructor":1}],'),
    { ...base, id: '../up' }, { ...base, id: 'CON' }, { ...base, id: 'con' }, { ...base, id: 'constructor'.repeat(5) }, { ...base, name: 'x'.repeat(61) },
    { ...base, name: 'Safe\u202eexe' }, { ...base, description: 'Hi\u{e0041}' }, { ...base, surprise: true },
    { ...base, macros: [{ name: 'a', steps: [] }] }, { ...base, macros: [{ name: 'a', steps: ['a'], repeat: 1000 }] },
    { ...base, skills: [{ name: 'a', description: 'a', file: '../../secret.txt' }] }, { ...base, skills: [{ name: 'a', description: 'a', file: 'C:\\secret.txt' }] },
    server({}), server({ command: 'node', url: 'https://example.com' }), server({ command: '\\\\server\\share\\x.exe' }), server({ command: 'node', args: ['x'.repeat(1001)] }),
    ...['http://example.com', 'http://127.0.0.1.example.com', 'http://localhost.example.com', 'https://user:pass@example.com', 'file:///c:/x', 'ftp://example.com', 'nope'].map((url) => server({ url })),
    { ...base, mcpServers: JSON.parse('{"a b": {"command": "node"}}') },
  ];
  for (const value of bad) await assert.rejects(plugins.importFrom(json(value)), Error, JSON.stringify(value));
  await assert.rejects(plugins.importFrom(json('x', 'given.exe')), /Choose a folder/);
  await assert.rejects(plugins.importFrom(path.join(folder, 'missing')), /Nothing exists/);
  await assert.rejects(plugins.importFrom(json(' '.repeat(300_000))), /too large/);
  for (const url of ['https://example.com/mcp', 'http://localhost:8080/mcp', 'http://127.0.0.1:1/', 'http://[::1]:3000'])
    assert.equal((await plugins.importFrom(json(server({ url })))).enabled, false);
  assert.equal((await plugins.list()).length, 1);
  assert.equal({}.x, undefined);
});

test('A skill made for another AI program is installed as it is, and its files come along', async (t) => {
  const { plugins, root, source, folder } = setup(t);
  const long = 'Works with PDF files, such as filling forms. ' + 'It knows many things about them. '.repeat(20) + 'Use when the user mentions a PDF.';
  const from = source({ 'SKILL.md': '---\nname: pdf-tools\ndescription: |\n  ' + long + '\nmetadata:\n  author: Sam\n  version: "1.2"\n---\n# PDF\nRun scripts/fill.py.', 'scripts/fill.py': 'print(1)', 'references/forms.md': 'x', '.DS_Store': 'x' }, 'pdf-tools');
  const view = await plugins.importFrom(from);
  assert.deepEqual([view.kind, view.id, view.name, view.version, view.authors[0].name, view.enabled, view.description], ['skill', 'skill-pdf-tools', 'pdf-tools', '1.2', 'Sam', false, long]);
  assert.match(view.access[0], /scripts\/fill\.py/);
  assert.deepEqual(await plugins.skills(), []);
  await plugins.setEnabled(view.id, true, view.fingerprint);
  const [{ id, description }] = await plugins.skills();
  assert.ok(description.length < 330 && /Use when the user mentions a PDF/.test(description));
  const text = await plugins.readSkill(id);
  assert.ok(text.includes(path.join(folder, 'skill-pdf-tools')) && text.includes('scripts/fill.py') && text.includes('references/forms.md') && !text.includes('.DS_Store'));
  fs.writeFileSync(path.join(folder, 'skill-pdf-tools', 'scripts', 'fill.py'), 'print(2)');
  await assert.rejects(plugins.readSkill(id), /changed after you allowed/);
  // Picked in a folder with other things, only what it names comes along.
  const loose = source({ 'SKILL.md': '---\nname: "Notes: short"\ndescription: >-\n  Writes\n  notes.\n---\nSee `tips.txt`.', 'tips.txt': 'a', 'tax.pdf': 'private' }, 'Downloads');
  const notes = await plugins.importFrom(path.join(loose, 'SKILL.md'));
  assert.deepEqual([notes.name, notes.description, fs.readdirSync(path.join(folder, notes.id)).sort()], ['Notes: short', 'Writes notes.', ['SKILL.md', 'tips.txt']]);
  assert.ok(await plugins.remove(notes.id) && root);
});

test('A repository with several skills gives each of them, and nothing else', async (t) => {
  const { plugins, root, folder, source } = setup(t), skill = (name) => '---\nname: ' + name + '\ndescription: About ' + name + '.\n---\nText';
  const file = path.join(root, 'repo.zip');
  fs.writeFileSync(file, zip([
    { name: 'repo-main/README.md', data: 'x' }, { name: 'repo-main/con.txt', data: 'a name Windows refuses' }, { name: 'repo-main/.claude-plugin/plugin.json', data: '{}' },
    { name: 'repo-main/skills/one/SKILL.md', data: skill('one') }, { name: 'repo-main/skills/one/a/b.md', data: 'x' }, { name: 'repo-main/skills/two/SKILL.md', data: skill('two') }, { name: 'repo-main/.agents/skills/two/SKILL.md', data: skill('two') },
  ]));
  assert.deepEqual((await plugins.importFrom(file)).map(({ name }) => name).sort(), ['one', 'two']);
  assert.ok(fs.existsSync(path.join(folder, 'skill-one', 'a', 'b.md')));
  assert.deepEqual((await plugins.importFrom(source({ 'x/three/SKILL.md': skill('three'), 'x/four/SKILL.md': 'No head here, only text.', 'notes.txt': '1' }, 'many'))).map(({ name }) => name).sort(), ['four', 'three']);
  // A plugin and a skill never replace each other.
  const own = await plugins.importFrom(source({ 'SKILL.md': skill('sample') }, 'own'));
  assert.equal(own.id, 'skill-sample');
  assert.deepEqual((await plugins.list()).filter(({ problem }) => problem), []);
});

test('Links out of a plugin folder are refused', async (t) => {
  const { plugins, source, root } = setup(t);
  const from = source({ 'plugin.json': base });
  fs.mkdirSync(path.join(root, 'private'));
  fs.symlinkSync(path.join(root, 'private'), path.join(from, 'inside'), 'junction');
  await assert.rejects(plugins.importFrom(from), /cannot contain links/);
  assert.deepEqual(await plugins.list(), []);
});

test('Zip files are unpacked within limits', async (t) => {
  const { plugins, root } = setup(t);
  const file = path.join(root, 'plugin.zip');
  const load = (entries, change) => { fs.writeFileSync(file, Buffer.isBuffer(entries) ? entries : zip(entries, change)); return plugins.importFrom(file); };
  const main = { name: 'plugin.json', data: JSON.stringify({ ...base, skills: [{ name: 'Tone', description: 'x', file: 'a/tone.md' }] }) };
  const tone = { name: 'a/tone.md', data: 'Be kind.', method: 0 };
  assert.equal((await load([main, { name: 'a/' , method: 0 }, tone])).name, 'Sample');
  assert.equal((await load([{ ...main, name: 'top\\plugin.json' }, { ...tone, name: 'top\\a\\tone.md' }])).skills.length, 1);
  await plugins.setEnabled('sample', true);
  assert.equal(await plugins.readSkill('sample/Tone'), 'Be kind.');
  const refused = [
    ...['../evil.txt', '/evil.txt', 'C:/evil.txt', 'a/../../evil.txt', '..\\evil.txt', 'a:stream', 'nul.txt', 'x./y', 'a//b', '../up/'].map((name) => [[main, tone, { name, data: 'x' }], /not allowed/]),
    [[main, tone, { name: 'A/TONE.md', data: 'x' }], /same file twice/],
    [[main, tone, { name: 'link', data: '../..', attributes: 0xa1ff0000 }], /cannot contain links/],
    [[main, tone, { name: 'big', data: 'x', size: 60 * 1024 * 1024 }], /larger than 50 MB/],
    [[main, tone, { name: 'liar', data: Buffer.alloc(5_000_000), size: 10 }], /damaged/],
    [[main, tone, { name: 'wrong', data: 'x', crc: 1 }], /damaged/],
    [[main, tone, { name: 'locked', data: 'x', flags: 1 }], /damaged/],
    [[main, tone, { name: 'odd', data: 'x', method: 12 }], /damaged/],
    [[tone], /no plugin\.json/], [[main], /missing or outside/],
    [Array.from({ length: 2001 }, (_, i) => ({ name: 'f' + i, method: 0 })), /more than 2000 files/],
    [Buffer.from('not a zip'), /damaged/], [zip([main, tone]).subarray(20), /damaged/],
  ];
  for (const [entries, reason] of refused) await assert.rejects(load(entries), reason, String(entries.at?.(-1)?.name));
  await assert.rejects(load([main], { count: 9 }), /damaged/);
  assert.deepEqual(fs.readdirSync(root).sort(), ['installed', 'plugin.zip']);
  assert.equal((await plugins.list())[0].enabled, true, 'A refused file leaves the installed plugin alone');
});

test('An interrupted import is undone, and a broken plugin does not hide the others', async (t) => {
  const { plugins, folder, json } = setup(t);
  await plugins.importFrom(json(base));
  await plugins.importFrom(json({ ...base, id: 'other' }));
  fs.renameSync(path.join(folder, 'sample'), path.join(folder, '.old-sample'));
  fs.mkdirSync(path.join(folder, '.new-sample'));
  fs.writeFileSync(path.join(folder, 'other', 'plugin.json'), '{');
  fs.writeFileSync(path.join(folder, 'approved.json'), '{ broken');
  const [other, sample] = await plugins.list();
  assert.match(other.problem, /not valid/);
  assert.deepEqual([sample.id, sample.problem, sample.enabled], ['sample', '', false]);
  await assert.rejects(plugins.setEnabled('other', true), /not valid/);
  assert.equal(await plugins.remove('other'), true);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['approved.json', 'sample']);
});

test('Tools work, survive a crash, and end with the plugin', async (t) => {
  const { plugins, json, local, starts } = setup(t);
  await plugins.importFrom(json(local));
  await plugins.setEnabled('sample', true);
  const [tools] = await Promise.all([plugins.tools(), plugins.tools()]);
  assert.equal(starts().length, 1, 'One connection is shared');
  const echo = tools.find(({ name }) => name === 'sample__main__echo');
  assert.deepEqual([echo.description, echo.readOnly, echo.schema.properties.text.type], ['Say it back.', true, 'string']);
  assert.equal(tools.find(({ name }) => name === 'sample__main__secret').readOnly, false);
  assert.ok(tools.every(({ name }) => /^[A-Za-z0-9_-]{1,64}$/.test(name)));
  const long = tools.find(({ name }) => name.includes('dotted_'));
  assert.equal((await plugins.call(long.name)).text, 'long name');
  assert.deepEqual(await plugins.call(echo.name, { text: 'hi' }), { ok: true, text: 'hi', images: [] });
  assert.equal((await plugins.call('sample__main__secret')).text, 'do-not-show');
  assert.deepEqual((await plugins.call('sample__main__picture')).images, [{ mimeType: 'image/png', data: 'AAAA' }]);
  assert.deepEqual(await plugins.call('sample__main__refuse'), { ok: false, text: 'Not today.', images: [] });
  await assert.rejects(plugins.call('sample__main__crash'), /stopped unexpectedly/);
  assert.equal((await plugins.call(echo.name, { text: 'back' })).text, 'back');
  assert.equal(starts().length, 2);
  assert.equal((await plugins.list())[0].servers[0].connected, true);
  const abort = new AbortController();
  const waiting = plugins.call('sample__main__slow', {}, abort.signal);
  abort.abort(new Error('Stopped by you.'));
  await assert.rejects(waiting, /Stopped by you/);
  await plugins.setEnabled('sample', false);
  assert.ok(starts().every((pid) => !alive(pid)));
  await assert.rejects(plugins.call(echo.name, { text: 'x' }), /No enabled plugin/);
  await plugins.setEnabled('sample', true);
  await plugins.tools();
  await plugins.importFrom(json({ ...local, version: '2.0.0' }));
  assert.ok(starts().every((pid) => !alive(pid)));
  assert.deepEqual(await plugins.tools(), []);
  await plugins.setEnabled('sample', true);
  await plugins.tools();
  await plugins.dispose();
  assert.equal(starts().length, 4);
  assert.ok(starts().every((pid) => !alive(pid)));
  assert.deepEqual(await plugins.tools(), []);
});

test('A server that hangs or is missing is reported and does not hold back the others', async (t) => {
  const { plugins, make, json, local, starts } = setup(t);
  await plugins.importFrom(json({ ...local, mcpServers: { ...local.mcpServers, gone: { command: 'wormdive-no-such-program' }, mute: { command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'] } } }));
  await plugins.setEnabled('sample', true);
  const other = make({ timeouts: { connect: 2500, call: 400, tools: 2000 } });
  const tools = await other.tools();
  assert.ok(tools.length && tools.every(({ name }) => name.startsWith('sample__main__')));
  await assert.rejects(other.call('sample__main__slow'), /did not answer within/);
  assert.equal((await other.call('sample__main__echo', { text: 'again' })).text, 'again');
  assert.equal(starts().length, 2, 'A hung server gets a new start');
  let problems = {};
  for (let i = 0; i < 50 && !problems.mute; i++) {
    await delay(100);
    problems = Object.fromEntries((await other.list())[0].servers.map(({ name, problem }) => [name, problem]));
  }
  assert.match(problems.gone, /may not be installed on this PC/);
  assert.match(problems.mute, /did not answer/);
  assert.equal(problems.main, '');
  await other.dispose();
  assert.ok(starts().every((pid) => !alive(pid)), 'Closing waits for a server that hung');
});

test('A plugin turned off while it connects never stays connected', async (t) => {
  let closed = 0, open;
  const { plugins, json } = setup(t, { connect: ({ signal }) => new Promise((resolve) => { open = signal; signal.addEventListener('abort', () => resolve({ close: async () => { closed++; }, listTools: async () => ({ tools: [] }) })); }) });
  await plugins.importFrom(json({ ...base, mcpServers: { web: { url: 'https://example.com' } } }));
  await plugins.setEnabled('sample', true);
  const tools = plugins.tools();
  while (!open) await delay(5);
  await plugins.setEnabled('sample', false);
  assert.deepEqual(await tools, []);
  assert.equal(closed, 1);
});

const OURS = path.join(__dirname, '..', 'plugins');

test('The Macros plugin runs nothing by itself, and nothing is installed without a download', async (t) => {
  const { plugins, root, folder } = setup(t, { guide: path.join(OURS, 'README.md') });
  assert.deepEqual(await plugins.list(), []);
  assert.ok(fs.readFileSync(path.join(folder, 'README.md')).equals(fs.readFileSync(path.join(OURS, 'README.md'))));
  const view = await plugins.importFrom(path.join(OURS, 'macros'));
  assert.deepEqual([view.enabled, view.official, view.features], [false, false, ['macros']], 'Added by hand, so it waits');
  await plugins.setEnabled('macros', true, view.fingerprint);
  assert.match(view.access[0], /Turns on macros/);
  assert.match(view.icon, /^data:image\/svg\+xml;base64,/);
  assert.match(await plugins.readSkill((await plugins.skills())[0].id), /step/);
  const macros = new Macros({ file: path.join(root, 'macros.json') });
  for (const { plugin, ...macro } of await plugins.macros()) {
    assert.equal(macro.schedule, null);
    macros.save(macro);
  }
  assert.ok(macros.list().length >= 3);
});

// A list and its files on this PC, as they would be on the internet.
async function shop(t, entries) {
  const files = new Map();
  let list = [];
  const offer = (all) => {
    files.clear();
    list = all.map(({ version = '1.0.0', id = 'sample', extra = {}, more = {}, lie }) => {
      const plugin = { ...base, id, version, ...extra };
      const content = { 'plugin.json': JSON.stringify(lie ? { ...plugin, ...lie } : plugin), ...more };
      for (const [name, text] of Object.entries(content)) files.set('/plugins/' + id + '/' + name, text);
      return { plugin, files: Object.entries(content).map(([name, text]) => ({ name, size: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') })) };
    });
  };
  offer(entries);
  const server = http.createServer((request, response) => {
    if (request.url === '/plugins/catalog.json') return response.end(JSON.stringify({ plugins: list }));
    const text = files.get(decodeURIComponent(request.url));
    response.statusCode = text === undefined ? 404 : 200;
    response.end(text);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  return { source: 'http://127.0.0.1:' + server.address().port + '/plugins/catalog.json', offer, files };
}

test('Macros repeat without a limit only in plugins from the list of WormDive', async (t) => {
  const endless = { features: ['macros'], macros: [{ name: 'Go on', steps: ['click it'], repeat: 0 }, { name: 'Often', steps: ['click it'], repeat: 5000 }] };
  const { plugins, json, make, folder } = setup(t), { source } = await shop(t, [{ extra: endless }]);
  await assert.rejects(plugins.importFrom(json({ ...base, ...endless, authors: [{ name: 'WormDive', github: 'WormDive' }] })), /not from the list/, 'Its author alone proves nothing');
  const store = new PluginStore({ source, version: '1.0.0', plugins, onChange() {} });
  await store.check();
  const [entry] = store.view(await plugins.list()).plugins;
  assert.match(entry.access.join(), /Go on \([^)]*until you stop it\).*Often \([^)]*5000 times\)/, 'The user sees it before the download');
  assert.equal((await store.download('sample', entry.mark)).enabled, true);
  assert.deepEqual((await make().macros()).map(({ repeat }) => repeat), [0, 5000], 'Also after a restart');
  // A changed copy is no longer that of WormDive.
  const file = path.join(folder, 'sample', 'plugin.json'), changed = JSON.parse(fs.readFileSync(file, 'utf8'));
  changed.macros[0].steps = ['delete it'];
  fs.writeFileSync(file, JSON.stringify(changed));
  const [view] = await make().list();
  assert.deepEqual([view.enabled, view.official], [false, false]);
  assert.match(view.problem, /not from the list/);
});

test('A plugin is downloaded, checked, turned on, and updated', async (t) => {
  const { plugins } = setup(t), { source, offer, files } = await shop(t, [{ extra: { features: ['macros'] }, more: { 'notes/read me.md': 'x'.repeat(5000) } }]);
  const seen = [], store = new PluginStore({ source, version: '1.0.0', plugins, onChange: () => { const [first] = store.view([]).plugins; if (first?.progress != null) seen.push(first.progress); } });
  const view = async () => store.view(await plugins.list());
  await store.check();
  let [entry] = (await view()).plugins;
  assert.deepEqual([entry.installed, entry.update, entry.progress], [null, false, null]);
  assert.match(entry.access[0], /Turns on macros/);
  await assert.rejects(store.download('sample', 'other'), /has changed/);
  const got = await store.download('sample', entry.mark);
  assert.deepEqual([got.enabled, got.official, got.version], [true, true, '1.0.0']);
  assert.ok(seen.at(0) === 0 && seen.at(-1) === 99, 'The progress was shown: ' + seen);
  assert.equal((await view()).updates, 0);

  offer([{ version: '1.1.0', extra: { features: ['macros'] } }]);
  await store.check();
  assert.equal((await view()).updates, 0, 'It does not look again at once');
  await store.check(true);
  [entry] = (await view()).plugins;
  assert.deepEqual([entry.update, entry.edited, (await view()).updates], [true, false, 1]);
  assert.deepEqual([(await store.download('sample', entry.mark)).enabled, (await plugins.list())[0].version], [true, '1.1.0'], 'It can do the same, so it stays on');

  offer([{ version: '1.2.0', extra: { features: ['macros'], macros: [{ name: 'New', steps: ['do it'] }] } }]);
  await store.check(true);
  assert.equal((await store.download('sample', (await view()).plugins[0].mark)).enabled, false, 'It can do more now, so the user is asked');
  offer([{ version: '1.3.0', extra: { features: ['macros'], macros: [{ name: 'New', steps: ['do it'] }] } }]);
  await store.check(true);
  assert.equal((await store.download('sample', (await view()).plugins[0].mark)).enabled, false, 'Turned off stays off');

  offer([{ version: '1.4.0', extra: { needs: '2.0.0' } }]);
  await store.check(true);
  [entry] = (await view()).plugins;
  assert.equal(entry.needs, '2.0.0');
  await assert.rejects(store.download('sample', entry.mark), /needs WormDive 2\.0\.0/);

  offer([{ version: '1.5.0' }]);
  await store.check(true);
  files.set('/plugins/sample/plugin.json', JSON.stringify({ ...base, name: 'Swapped' }));
  await assert.rejects(store.download('sample', (await view()).plugins[0].mark), /does not match/);
  offer([{ version: '1.6.0', lie: { features: ['macros'] } }]);
  await store.check(true);
  await assert.rejects(store.download('sample', (await view()).plugins[0].mark), /not what the list says/);
  assert.equal((await plugins.list())[0].version, '1.3.0', 'Nothing broken was installed');
  const strange = await shop(t, [{}, { id: 'later', extra: { features: ['not yet known'] } }]), other = new PluginStore({ source: strange.source, version: '1.0.0', plugins });
  await other.check();
  assert.deepEqual(other.view([]).plugins.map(({ id }) => id), ['sample'], 'One that needs a newer app does not hide the rest');
  const offline = new PluginStore({ source: 'http://127.0.0.1:9/catalog.json', version: '1.0.0', plugins });
  await offline.check();
  assert.match(offline.view([]).error, /Could not reach/);
});

test('The published list fits the plugins next to it', async () => {
  assert.equal(fs.readFileSync(target, 'utf8'), await build(), 'Run npm run catalog');
});

test('Folders dropped in by hand wait for approval, and get no trust from an earlier copy', async (t) => {
  const { plugins, source, folder } = setup(t);
  source({ 'plugin.json': { ...base, features: ['macros', 'macros'] } }, 'installed/sample');
  const [view] = await plugins.list();
  assert.deepEqual([view.enabled, view.changed, view.official, view.features], [false, false, false, ['macros']]);
  await plugins.setEnabled('sample', true, view.fingerprint);
  fs.rmSync(path.join(folder, 'sample'), { recursive: true });
  assert.deepEqual(await plugins.list(), []);
  source({ 'plugin.json': { ...base, features: ['macros'] }, 'more.txt': 'x' }, 'installed/sample');
  assert.equal((await plugins.list())[0].enabled, false);
  await assert.rejects(plugins.importFrom(source({ 'plugin.json': { ...base, features: ['everything'] } }, 'odd')), /not valid/);
});

test('The examples in the guide work as written', async (t) => {
  const { plugins, source } = setup(t);
  const guide = fs.readFileSync(path.join(OURS, 'README.md'), 'utf8');
  const blocks = (kind) => [...guide.matchAll(new RegExp('```' + kind + '\\r?\\n([\\s\\S]*?)```', 'g'))].map(([, text]) => text);
  const [small, dice] = blocks('json');
  await plugins.importFrom(source({ 'plugin.json': small }, 'small'));
  const view = await plugins.importFrom(source({ 'plugin.json': dice, 'server.cjs': blocks('js')[0] }, 'dice'));
  await plugins.setEnabled(view.id, true, view.fingerprint);
  const [tool] = await plugins.tools();
  assert.equal(tool.name, 'dice__roller__roll');
  assert.match((await plugins.call(tool.name, { sides: 6 })).text, /^You rolled [1-6]\.$/);
  assert.equal((await plugins.call(tool.name, { sides: 0 })).ok, false);
});

test('The people who made a plugin are named, and only a GitHub account can be opened', async (t) => {
  const { plugins } = setup(t), { source, offer } = await shop(t, [{ extra: { authors: [{ name: 'Sam', github: 'sam-1' }, { name: 'Kim' }] } }]);
  const store = new PluginStore({ source, version: '1.0.0', plugins });
  await store.check();
  const [entry] = store.view([]).plugins, people = [{ name: 'Sam', github: 'sam-1' }, { name: 'Kim' }];
  assert.deepEqual(entry.authors, people);
  assert.deepEqual((await store.download('sample', entry.mark)).authors, people);
  for (const authors of [[{ name: '' }], [{ name: 'Sam', github: 'sam/../evil' }], [{ name: 'Sam', github: 'https://example.com' }], [{ name: 'Sam\u202e' }], [{ name: 'Sam', mail: 'x' }], 'Sam']) {
    offer([{ extra: { authors } }]);
    await store.check(true);
    assert.equal(store.view([]).plugins.length, 0, JSON.stringify(authors));
  }
  assert.equal(authorPage('sam-1'), 'https://github.com/sam-1');
  for (const name of ['-sam', 'sam-', 'a--b', 'a/b', 'a?b', '', 'x'.repeat(40)]) assert.throws(() => authorPage(name), name);
});

test('A plugin from a file that needs a newer WormDive is not added', async (t) => {
  const { plugins, source } = setup(t);
  await assert.rejects(plugins.importFrom(source({ 'plugin.json': { ...base, needs: '99.0.0' } })), /needs WormDive 99\.0\.0 or newer/);
  assert.equal((await plugins.importFrom(source({ 'plugin.json': { ...base, needs: '0.0.1' } }, 'older'))).id, 'sample');
});

function large({ count = 40, wait } = {}) {
  const called = [];
  return { called, connect: async () => {
    await wait;
    return { close: async () => {}, callTool: async ({ name, arguments: args }) => { called.push([name, args]); return { content: [{ type: 'text', text: 'made' }] }; },
      listTools: async () => ({ tools: Array.from({ length: count }, (_, index) => ({ name: index ? 'thing_' + index : 'create_issue', description: index ? 'Does something else.' : 'Create one issue in the tracker.', annotations: { readOnlyHint: index > 1 },
        inputSchema: { type: 'object', properties: { title: { type: 'string', description: 'A title that says what it is about '.repeat(3) } }, required: ['title'] } })) }) };
  } };
}

async function withServer(t, server, controller = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-abilities-'));
  const abilities = new Abilities({ controller: { message() {}, ...controller }, memory: () => null, folder: path.join(root, 'plugins'), macroFile: path.join(root, 'macros.json'), lessonFile: path.join(root, 'lessons.json'), wordFile: path.join(root, 'words.json'), store: {}, isIdle: async () => false, runTask() {}, onChange() {} });
  t.after(async () => { await abilities.dispose(); fs.rmSync(root, { recursive: true, force: true }); });
  abilities.plugins.connect = server.connect;
  const file = path.join(root, 'given.json');
  fs.writeFileSync(file, JSON.stringify({ ...base, mcpServers: { main: { url: 'https://example.com' } } }));
  await abilities.plugins.importFrom(file);
  await abilities.plugins.setEnabled('sample', true);
  return abilities;
}

test('Of a large plugin server only names go along, and each tool still asks before it runs', async (t) => {
  const asked = [], server = large(), abilities = await withServer(t, server, { askReview: async (_session, text) => { asked.push(text); return asked.length > 1; } });
  const { signal } = new AbortController(), task = await abilities.forTask({ mode: 'control', request: 'Create an issue about the login' }, signal);
  assert.deepEqual(task.tools.map(({ name }) => name).filter((name) => /plugin|sample/.test(name)), ['plugin_tool']);
  assert.ok(JSON.stringify(task.tools).length < JSON.stringify(await abilities.plugins.tools()).length / 2);
  assert.match(task.now, /sample__main__create_issue.*"required":\["title"\]/, 'What fits the request comes with its input');
  assert.doesNotMatch(task.steady, /create_issue/, 'It stays out of the part that providers keep');
  assert.ok((await task.run('plugin_tool', { tool: 'sample__main__thing_7' })).text.input.properties.title);
  assert.deepEqual([asked.length, server.called.length], [0, 0], 'Reading about a tool runs nothing');
  const go = () => task.run('plugin_tool', { tool: 'sample__main__create_issue', input: '{"title":"Login"}' });
  await assert.rejects(go(), /declined/);
  assert.equal(server.called.length, 0);
  assert.match((await go()).text, /made/);
  await go();
  assert.deepEqual([asked.length, server.called.length], [2, 2], 'It asks once for each tool and task');
  await task.run('plugin_tool', { tool: 'sample__main__thing_1', input: '{}' });
  assert.equal(asked.length, 3, 'Another tool asks again');
  await assert.rejects(task.run('plugin_tool', { tool: 'nothing' }), /No plugin has/);
  const guide = await abilities.forTask({ mode: 'guide' }, signal);
  assert.doesNotMatch(JSON.stringify(guide.tools), /create_issue/);
  await assert.rejects(guide.run('plugin_tool', { tool: 'sample__main__create_issue', input: '{}' }), /unavailable/);
});

test('A small server is described whole, and a slow one does not hold a task back', async (t) => {
  let ready;
  const wait = new Promise((resolve) => { ready = resolve; }), abilities = await withServer(t, large({ count: 2, wait }));
  const began = Date.now(), { signal } = new AbortController(), early = await abilities.forTask({ mode: 'control' }, signal);
  assert.ok(Date.now() - began < 2000);
  assert.match(early.tools.at(-1).description, /Still starting: Sample \(For tests/);
  ready();
  assert.match(JSON.stringify((await early.run('plugin_tool', {})).text), /create_issue/, 'The same task can use it once it is there');
  assert.deepEqual((await abilities.forTask({ mode: 'control' }, signal)).tools.map(({ name }) => name), ['sample__main__create_issue', 'sample__main__thing_1']);
});
