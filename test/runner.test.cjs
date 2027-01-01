const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { chooseTools } = require('../src/providers.cjs');

test('a figure that runs by itself gets past obstacles that nobody described', { skip: process.platform !== 'win32' }, (t) => {
  // It lives much longer than without, in colors that nobody told.
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-runner-')), program = path.join(folder, 'world.exe'), root = path.resolve(__dirname, '..');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, ...['native/Pilot.cs', 'native/Referee.cs', 'native/Tactics.cs', 'native/Runner.cs', 'test/fixtures/runner-world.cs'].map((file) => path.join(root, file))], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const runs = spawnSync(program, { encoding: 'utf8' }).stdout.trim().split('\n').map(JSON.parse), lost = (kind, helped) => runs.filter((one) => one.kind === kind && one.helped === helped).reduce((sum, one) => sum + one.lost, 0);
  for (const [kind, part] of [['aside', 0.25], ['mixed', 0.33], ['center', 0.25]]) assert.ok(lost(kind, true) < lost(kind, false) * part, kind + ': ' + lost(kind, true) + ' of ' + lost(kind, false));
});

test('a short remark after a round keeps the tools of the game', () => {
  const tools = ['observe', 'click', 'play', 'change_personality'].map((name) => ({ name, description: name, schema: {} }));
  const chosen = (words) => chooseTools(tools, words, (examples) => examples.includes('never do it that way again'), { inGame: true }).tools.map(({ name }) => name);
  assert.ok(chosen('So go again, do better.').includes('play'));
});
