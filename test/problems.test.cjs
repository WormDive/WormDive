const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Problems, asText } = require('../src/problems.cjs');
const { Plugins } = require('../src/plugins.cjs');

async function folder(t) {
  const path = await mkdtemp(join(tmpdir(), 'wormdive-problems-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('problems are kept by area, newest first, with the time', async (t) => {
  const home = await folder(t), changed = [];
  const problems = new Problems(home, (area) => changed.push(area));
  const now = Date.parse('2026-01-02T03:04:05Z');
  await problems.note('app', 'First', {}, now);
  await problems.note('app', 'First', {}, now + 5000);
  await problems.note('plugins', 'Broken', { source: 'Dice' }, now + 6000);
  await problems.note('app', 'Second', { source: 'Bar' }, now + 7000);
  await problems.note('app', '  ', {}, now + 8000);
  assert.deepEqual((await problems.show('app')).map(({ text }) => text), ['Second', 'First'], 'A quick repeat is one entry');
  assert.equal(asText(await problems.show('plugins')), '2026-01-02T03:04:11.000Z  Dice  Broken');
  assert.deepEqual(changed, ['app', 'plugins', 'app']);
  await problems.clear('app');
  assert.deepEqual(await problems.show('app'), []);
  assert.equal((await new Problems(home).show('plugins')).length, 1, 'The other list stays, also after a restart');
});

test('keys do not reach the file, and endless output is cut off', async (t) => {
  const home = await folder(t), problems = new Problems(home);
  await problems.note('app', 'Failed with sk-proj-abcdefghijklmnop1234 and Authorization: Bearer abcdefgh12345678, api_key="hunter2hunter2"');
  const file = await readFile(join(home, 'problems.jsonl'), 'utf8');
  assert.doesNotMatch(file, /abcdefgh|hunter2/);
  assert.match(file, /Failed with \[hidden\]/);
  await Promise.all(Array.from({ length: 300 }, (_, i) => problems.note('plugins', 'line ' + i, { kind: 'output' })));
  assert.equal((await problems.show('plugins')).length, 120);
});

test('what a plugin program writes and why it fails is reported', async (t) => {
  const { mkdir, writeFile } = require('node:fs/promises');
  const home = await folder(t), source = join(home, 'source'), seen = [];
  await mkdir(source);
  await writeFile(join(source, 'plugin.json'), JSON.stringify({ id: 'loud', name: 'Loud', version: '1.0.0', description: 'Fails.', mcpServers: { main: { command: process.execPath, args: ['server.cjs'] } } }));
  await writeFile(join(source, 'server.cjs'), 'process.stderr.write("Cannot find the "); process.stderr.write("settings file\\nlast words"); setTimeout(() => process.exit(3), 50);');
  const plugins = new Plugins({ folder: join(home, 'plugins'), bundled: join(home, 'none'), onProblem: (name, text, kind) => seen.push([name, text, kind]) });
  t.after(() => plugins.dispose());
  await plugins.importFrom(source);
  const [plugin] = await plugins.list();
  await plugins.setEnabled(plugin.id, true, plugin.fingerprint);
  assert.deepEqual(await plugins.tools(), []);
  assert.deepEqual(seen.filter(([, , kind]) => kind === 'output'), [['Loud', 'Cannot find the settings file', 'output'], ['Loud', 'last words', 'output']]);
  assert.match(seen.find(([name, , kind]) => name && !kind)[1], /^Loud could not start/);
});
