const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('abilities are used at the right moment in every way of playing', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-kit-')), program = path.join(folder, 'world.exe'), root = path.resolve(__dirname, '..');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, ...['native/Pilot.cs', 'native/Referee.cs', 'native/Tactics.cs', 'native/Actions.cs', 'native/Kit.cs', 'test/fixtures/kit-world.cs'].map((file) => path.join(root, file))], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const run = (fight, way, seeds = 3, minutes = 1) => spawnSync(program, [fight, way, seeds, minutes].map(String), { encoding: 'utf8' }).stdout.trim().split('\n').map(JSON.parse);
  const sum = (games, name, at) => games.reduce((all, one) => all + (at === undefined ? one[name] : one[name][at]), 0);
  const safe = (games, what) => {
    assert.equal(sum(games, 'down'), 0, what + ': nothing stays down');
    assert.equal(sum(games, 'crossed'), 0, what + ': an ability with the mouse and the ordinary attack are never pressed at once, and a pause lets go of all');
    assert.ok(Math.min(...games.map(({ gap }) => gap)) > 90, what + ': one after the other');
  };
  for (const fight of ['side', 'above', 'first']) {
    const before = run(fight, 'before'), games = run(fight, 'kit');
    t.diagnostic(`${fight}: ${sum(before, 'kills')} to ${sum(games, 'kills')} won, ${sum(before, 'deaths')} to ${sum(games, 'deaths')} rounds lost`);
    safe(games, fight);
    assert.ok(sum(games, 'kills') > sum(before, 'kills') * 1.2 && sum(games, 'deaths') < sum(before, 'deaths'), fight + ': better than without');
    for (let i = 0; i < 4; i++) {
      assert.ok(sum(games, 'used', i) > 0, `${fight}: ability ${i} is used`);
      assert.equal(sum(games, 'early', i), 0, `${fight}: ability ${i} is not pressed before it is ready`);
    }
    assert.equal(sum(games, 'right', 3), sum(games, 'used', 3), fight + ': it heals only when it is hurt');
    assert.ok(sum(games, 'right', 2) > 0, fight + ': it gets through dangers');
    // Nobody said how long they take or how far they go.
    const unsaid = run(fight, 'unsaid', 2);
    safe(unsaid, fight + ' unsaid');
    assert.ok(sum(unsaid, 'kills') > sum(before.slice(0, 2), 'kills'), fight + ': it also works without numbers');
  }
  for (const fight of ['side', 'above']) {
    const before = run(fight, 'before', 2), fixed = run(fight, 'fixed', 2);
    safe(fixed, fight + ' fixed');
    assert.ok(sum(fixed, 'kills') > sum(before, 'kills') && Math.max(...fixed.map(({ still }) => still)) < 0.3, fight + ': it moves well when only the place of the figure is known');
    // Nobody said what anything looks like.
    const [found] = run(fight, 'found', 1, 0.5);
    safe([found], fight + ' found');
    assert.ok(found.own > 0.7 && found.kills > 3, `${fight}: what moves is found: ${JSON.stringify(found)}`);
  }
});
