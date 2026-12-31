const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('no rough game makes it stand still, turn away, or shoot at nothing', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-rough-')), program = path.join(folder, 'rough.exe'), root = path.resolve(__dirname, '..');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, path.join(root, 'native', 'Pilot.cs'), path.join(root, 'native', 'Referee.cs'), path.join(root, 'native', 'Tactics.cs'), path.join(__dirname, 'fixtures', 'rough-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const games = spawnSync(program, { encoding: 'utf8', maxBuffer: 1e8 }).stdout.trim().split('\n').map(JSON.parse), mean = (game, rough) => { const list = games.filter((one) => one.game === game && one.rough === rough); return list.reduce((sum, one) => sum + one.hits, 0) / list.length; };
  assert.ok(games.filter(({ hits }) => hits === 0).length <= 5, JSON.stringify(games.filter(({ hits }) => hits === 0)));
  for (const [rough, least] of [['none', 340], ['drops', 260], ['delay', 220], ['fov50', 150], ['fov120', 320], ['tremble', 300], ['late', 130], ['sight', 340]]) assert.ok(mean('grid', rough) > least, rough + ': ' + mean('grid', rough));
});
