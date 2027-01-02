const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

// Made-up games in test/fixtures/first-world.cs, seen through the own eyes, with blurred pictures and slow looks.
const games = (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-first-')), program = path.join(folder, 'first.exe'), root = path.resolve(__dirname, '..');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, ...['Pilot.cs', 'Referee.cs', 'Tactics.cs'].map((name) => path.join(root, 'native', name)), path.join(__dirname, 'fixtures', 'first-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const all = spawnSync(program, { encoding: 'utf8', maxBuffer: 1e8 }).stdout.trim().split('\n').map(JSON.parse);
  return (kind) => all.filter((one) => one.kind === kind);
};

test('in the first person it finds what is behind it, does not spin, and gets away from walls', { skip: process.platform !== 'win32' }, async (t) => {
  const of = games(t);
  await t.test('a target out of view is found before the view went around again and again', () => {
    // The first ones teach how fast the view may turn. After that hardly any goes by without being noticed.
    for (const kind of ['clear', 'behind', 'specks', 'health', 'struck', 'marked']) for (const one of of(kind)) assert.ok(one.mean < 3500 && one.worst < 9000 && one.passed <= 5 && one.circles <= 5, JSON.stringify(one));
    for (const one of of('clear')) assert.ok(one.passed === 0 && one.circles === 0, JSON.stringify(one));
  });
  await t.test('it knows where another one went out of the picture', () => {
    for (const one of of('kept')) assert.ok(one.mean < 2100, JSON.stringify(one));
  });
  await t.test('once around leaves no gap, and then it walks on or rests instead of spinning', () => {
    for (const one of of('empty')) assert.ok(one.gap <= 5 && one.first < 1.05 && one.circles < 6 && one.walked > 4000, JSON.stringify(one));
    for (const one of of('width')) assert.ok(one.gap === 0 && one.first > 0.95 && one.first < 1.15 && one.circles < 7, JSON.stringify(one));
  });
  await t.test('a mark on one side says from where it was hurt, and a flash says nothing', () => {
    assert.deepEqual(of('mark').map(({ told }) => Math.abs(told ?? 999) === 180 ? 180 : told), [0, 90, 180, -90, null, null]);
  });
  await t.test('it notices that it does not get on, and gets on', () => {
    for (const one of of('wall')) {
      assert.ok(one.stuck <= one.before * 0.7, JSON.stringify(one));
      if (['post', 'corner', 'low'].includes(one.what)) assert.ok(one.freed > 0 && one.got > 20 && one.stuck < 10000, JSON.stringify(one));
      // Who only stands and turns is not stuck.
      if (one.what === 'aim') assert.equal(one.times, 0, JSON.stringify(one));
    }
  });
});
