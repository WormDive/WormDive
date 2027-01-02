const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const only = { skip: process.platform !== 'win32' }, folder = only.skip ? '' : mkdtempSync(path.join(os.tmpdir(), 'wormdive-edge-')), program = path.join(folder, 'world.exe'), root = path.resolve(__dirname, '..');
test.before(() => {
  if (only.skip) return;
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, ...['native/Pilot.cs', 'native/Referee.cs', 'native/Tactics.cs', 'native/Actions.cs', 'native/Kit.cs', 'native/Ground.cs', 'test/fixtures/edge-world.cs'].map((file) => path.join(root, file))], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
});
test.after(() => { if (folder) rmSync(folder, { recursive: true, force: true }); });
const run = (...way) => JSON.parse(spawnSync(program, way.map(String), { encoding: 'utf8' }).stdout);

test('a figure that is knocked out over the edge comes back when there is a way', only, (t) => {
  const all = [];
  for (const [places, key] of [['near', 'up'], ['wide', 'up'], ['wide', 'act']]) for (const jumps of [1, 2, 3]) {
    const one = run(jumps, key, places), said = `${places}, ${key}, ${jumps}: ${JSON.stringify(one)}`;
    t.diagnostic(said);
    all.push({ ...one, jumps, backs: one.back * one.outs });
    assert.ok(one.early >= 16, 'after three seconds it knows nearly all 18 platforms, also those where nobody was: ' + said);
    assert.ok(one.back * one.outs >= one.possible * 0.78, 'it comes back: ' + said);
    assert.ok(one.near >= 0.13, 'it still goes for the other one: ' + said);
  }
  const sum = (name, some = all) => some.reduce((whole, one) => whole + one[name], 0), several = all.filter((one) => one.jumps > 1);
  // Before the ground in view was known it came back in about 70 of 100 cases, fell 4 times a minute with two or three jumps, and fell 120 times without being hit.
  assert.ok(sum('backs') >= sum('possible') * 0.88, 'nearly always when there is a way: ' + sum('backs') / sum('possible'));
  assert.ok(sum('falls', several) / several.length <= 2, 'it falls half as often: ' + sum('falls', several) / several.length);
  assert.ok(sum('ownFalls') <= 30, 'it does not go out further than it can come back from: ' + sum('ownFalls'));
});

test('nothing changes where the ground goes on or nothing falls, and nothing holds it down over the edge', only, () => {
  const [endless, found, above, listed, out] = run('checks');
  assert.ok(endless && found, 'ground that goes on beyond the picture has no edge');
  assert.ok(above && !listed, 'without falling no ground is looked for');
  assert.ok(out, 'over the edge it steers back, waits with the jump until it falls, and lets go of down');
});
