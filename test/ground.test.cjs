const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('a figure that can fall stays on its ground, comes back, and jumps only with a reason', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-ground-')), program = path.join(folder, 'world.exe'), root = path.resolve(__dirname, '..');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, ...['native/Pilot.cs', 'native/Referee.cs', 'native/Tactics.cs', 'native/Actions.cs', 'native/Kit.cs', 'native/Ground.cs', 'test/fixtures/ground-world.cs'].map((file) => path.join(root, file))], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const run = (...way) => JSON.parse(spawnSync(program, way, { encoding: 'utf8' }).stdout);
  for (const view of ['still', 'moving']) {
    const before = run('without', view, 'known');
    for (const told of ['known', 'found']) {
      const now = run('with', view, told), all = `${view}, ${told}: ${JSON.stringify(before)} to ${JSON.stringify(now)}`;
      t.diagnostic(all);
      assert.ok(before.falls >= 8 && now.falls <= Math.max(1, before.falls * (told === 'known' ? 0.1 : 0.35)), 'it falls far less: ' + all);
      assert.ok(now.jumps < before.jumps * 0.5 && now.side && now.wrong <= 3 && now.shorter <= 25, 'it finds the ground and jumps less: ' + all);
      assert.ok(now.near >= 20, 'it still goes for the other one: ' + all);
    }
  }
  // On ice it slides over the edge at first. Each fall teaches it, from round to round.
  const ice = run('with', 'still', 'found', 'ice');
  t.diagnostic('ice: ' + JSON.stringify(ice));
  assert.ok(ice.counted >= ice.falls * 0.8, 'it notices that it fell');
  assert.ok(ice.early > 0 && ice.falls - ice.early <= ice.early * 0.5, 'later it falls far less than at first');
});
