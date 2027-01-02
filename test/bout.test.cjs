const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('hits, knockouts, and what each key does are seen from movement alone', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-bout-')), program = path.join(folder, 'world.exe'), root = path.resolve(__dirname, '..');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/main:BoutWorld', '/out:' + program, ...['native/Pilot.cs', 'native/Referee.cs', 'native/Tactics.cs', 'native/Bout.cs', 'test/fixtures/bout-world.cs'].map((name) => path.join(root, name))], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const run = (way) => { const one = JSON.parse(spawnSync(program, [way], { encoding: 'utf8' }).stdout); t.diagnostic(way + ' ' + JSON.stringify(one)); return one; };
  const fight = run('fight'), hurt = run('hurt'), miss = run('miss'), air = run('air'), lively = run('lively');
  for (const one of [fight, hurt]) {
    assert.ok(one.hits > 8 && Math.abs(one.landed - one.hits) <= one.hits * 0.3, 'Hits are counted');
    assert.ok(one.out > 0 && Math.abs(one.downs - one.out) <= 1, 'Knockouts are counted');
  }
  // Some are missed while it jumps, but none is made up.
  assert.ok(hurt.gaveTaken > 4 && hurt.taken >= hurt.gaveTaken * 0.4 && hurt.taken <= hurt.gaveTaken + 1, 'Being hit is counted');
  // Hitting the air, or somebody who does not mind, counts for nothing.
  for (const one of [miss, air]) assert.ok(one.landed <= 2 && one.downs === 0 && one.taken <= 2);
  // Somebody who dashes and jumps away from every strike was not hit, and who is out of sight for a moment was not knocked out.
  assert.ok(lively.landed <= 6 && lively.downs === 0 && lively.taken <= 3, 'Own moves of the others are no hits: ' + lively.landed + ', ' + lively.downs);
  const key = (one, name) => one.found.find((text) => text.includes('keys = ' + name));
  assert.match(key(miss, 'J'), /up = [1-9]/);
  assert.match(key(miss, 'K'), /up = -?0(?:\.[0-4])?,/);
  // The one color that only this figure has, and none where nothing stands
  assert.deepEqual(fight.picks, [0xd02020, -1]);
});
