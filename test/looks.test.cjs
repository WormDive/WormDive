const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('what has the color of the target but is none is told apart by its look', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-looks-')), program = path.join(folder, 'looks.exe'), root = path.resolve(__dirname, '..');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const windows = process.env.SystemRoot, framework = path.join(windows, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  // The search for colors is a part of the whole helper, so all of it is built, with another beginning.
  const parts = ['Foundation', 'Graphics', 'Globalization', 'Media', 'Security', 'Storage', 'UI', 'ApplicationModel', 'Data', 'Management', 'System'].map((name) => '/r:' + path.join(windows, 'System32', 'WinMetadata', `Windows.${name}.winmd`));
  const uses = ['UIAutomationClient', 'UIAutomationTypes', 'WindowsBase', 'Microsoft.CSharp', 'System.Core', 'System.Data', 'System.Drawing', 'System.Management', 'System.Windows.Forms', 'System.Web.Extensions', 'System.Runtime', 'System.Runtime.InteropServices.WindowsRuntime', 'System.Runtime.WindowsRuntime'].map((name) => `/r:${name}.dll`);
  const built = spawnSync(path.join(framework, 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649,0169,0414', '/main:Desktop.LookWorld', '/lib:' + path.join(framework, 'WPF'), ...uses, ...parts, '/out:' + program, path.join(root, 'native', '*.cs'), path.join(__dirname, 'fixtures', 'look-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const run = (...args) => spawnSync(program, args, { encoding: 'utf8' }).stdout.trim().split('\n').map(JSON.parse);
  const sum = (games, name) => games.reduce((all, one) => all + one[name], 0), wrong = (games) => sum(games, 'wrong') / sum(games, 'shots');
  // bare: the same games without the looks
  for (const kind of ['signs', 'all']) {
    const games = run(kind, 'seeds=2'), before = run(kind, 'seeds=2', 'bare');
    // Signs cost shots, but hardly any time.
    assert.ok(sum(games, 'kills') > sum(before, 'kills') * (kind === 'signs' ? 0.93 : 1.2), `${kind}: ${sum(before, 'kills')} to ${sum(games, 'kills')} hits`);
    assert.ok(wrong(games) < wrong(before) * 0.75, `${kind}: ${wrong(before)} to ${wrong(games)} beside`);
  }
  // Where nothing else has the color, it plays as well as before.
  assert.ok(sum(run('clean', 'seeds=2'), 'kills') > sum(run('clean', 'seeds=2', 'bare'), 'kills') * 0.93, 'clean');
  // A second round in another place begins with what the first one left. Figures that look different from then on do not make it worse than that.
  for (const [first, then, least] of [['all', 'all', 0.9], ['all', 'changed', 1]]) {
    const rounds = run(first, 'then=' + then, 'seeds=2'), fresh = rounds.filter(({ known }) => known === false), kept = rounds.filter(({ known }) => known === true), third = (games) => Math.round(sum(games, 'third') / games.length);
    t.diagnostic(`${first}, then ${then}: the third hit after ${third(fresh)} ms, with what was kept after ${third(kept)} ms`);
    assert.ok(third(kept) < third(fresh) * least && sum(kept, 'kills') > sum(fresh, 'kills') * 0.95, `${first}, then ${then}: ${third(fresh)} to ${third(kept)} ms, ${sum(fresh, 'kills')} to ${sum(kept, 'kills')} hits`);
    // A window of another height. The same turn moves the picture as much more as it is higher.
    const size = rounds.find(({ kind }) => kind === 'size');
    assert.ok(Math.abs(size.x - 1) < 0.01 && Math.abs(size.y - 1) < 0.01 && Math.abs(size.wide - 1) < 0.01 && size.looks > 0, JSON.stringify(size));
  }
  const [time] = run('time');
  // before: the same without looks. A slow PC needs more than a millisecond for that alone.
  assert.ok(time.look < 1 && time.pilot < Math.max(1, time.before * 1.5), JSON.stringify(time));
});
