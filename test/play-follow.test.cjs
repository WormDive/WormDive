const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

// Made-up games in test/fixtures/follow-world.cs, each with its own delay, pictures per second, speed of the mouse, and size of the target.
const root = path.resolve(__dirname, '..'), windows = { skip: process.platform !== 'win32' };
let folder;
function build() {
  if (folder) return path.join(folder, 'follow.exe');
  folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-follow-'));
  const program = path.join(folder, 'follow.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, ...['native/Pilot.cs', 'native/Referee.cs', 'native/Tactics.cs', 'test/fixtures/follow-world.cs'].map((file) => path.join(root, file))], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  return program;
}
test.after(() => { if (folder) rmSync(folder, { recursive: true, force: true }); });
const play = (...args) => spawnSync(build(), args, { encoding: 'utf8' }).stdout.trim().split('\n').map(JSON.parse);
const mean = (games, what) => games.reduce((sum, one) => sum + one[what], 0) / games.length;

test('a moving target is followed evenly and for long with the button held', windows, (t) => {
  // The least part of the time on the target, the most trembling, and how much the view may change its speed in a second, in speeds of the target
  const wanted = { plain: [0.93, 0.069, 9], noise: [0.92, 0.08, 11.5], bar: [0.92, 0.075, 9.5], joined: [0.86, 0.09, 11], early: [0.92, 0.075, 9], flash: [0.9, 0.08, 9.5], barflash: [0.9, 0.08, 9.5], cover: [0.92, 0.073, 9], split: [0.92, 0.075, 9], stale: [0.91, 0.08, 9.5], fast: [0.8, 0.13, 9], two: [0.84, 0.15, 10], dies: [0.7, 0.09, 9.5], all: [0.82, 0.13, 16], cursor: [0.9, 0.06, 6], cursorall: [0.82, 0.11, 11.5] };
  const games = play(...Object.keys(wanted), 'seeds=24');
  for (const [kind, [on, jitter, shake]] of Object.entries(wanted)) {
    const of = games.filter((one) => one.kind === kind), is = { on: mean(of, 'on'), jitter: mean(of, 'jitter'), shake: mean(of, 'shake'), lost: mean(of, 'lost') };
    t.diagnostic(kind + ': ' + Object.entries(is).map(([name, value]) => name + ' ' + value.toFixed(3)).join(', '));
    assert.equal(of.length, 24);
    assert.ok(is.on > on && is.jitter < jitter && is.shake < shake, kind + ' ' + JSON.stringify(is));
  }
  // Without anything that disturbs, it never stays away from the target for long.
  for (const one of games.filter(({ kind }) => ['plain', 'bar', 'stale', 'cursor'].includes(kind))) assert.ok(one.on > 0.55 && one.longest < 1200, JSON.stringify(one));
});

test('a bar that is the target stays one: alone, over a figure that is never found, or when only it can be hit', windows, (t) => {
  const games = play('onlybar', 'onlyright', 'barself', 'barcounts', 'seeds=24');
  for (const [kind, on] of [['onlybar', 0.65], ['onlyright', 0.6], ['barself', 0.65], ['barcounts', 0.3]]) {
    const is = mean(games.filter((one) => one.kind === kind), 'on');
    t.diagnostic(kind + ': on ' + is.toFixed(3));
    assert.ok(is > on, kind + ' ' + is);
  }
});

test('the bar of a figure is no target of its own, but what it shows is known', windows, () => {
  for (const { what, keys, ...is } of play('parts')) {
    const name = what + (keys ? ' with keys' : '');
    // It gets shorter, and how full it is belongs to the figure.
    if (what === 'worn') { assert.deepEqual([is.wanted, is.avoided, is.own], [1, 0, 0], name); if (!keys) assert.ok(Math.abs(is.aimY - 450) < 5 && is.share > 0.45 && is.share < 0.65, name + JSON.stringify(is)); }
    // It only came by, so it stays a thing of its own.
    if (what === 'passing') { assert.equal(is.wanted, 2, name); if (!keys) assert.ok(Math.abs(is.aimY - 450) < 5, name); }
    // The bar of the player is neither a target nor lost.
    if (what === 'own') assert.deepEqual([is.wanted, is.own, is.share], [1, 1, -1], name);
    // The goal names the bar, and the figure is something to keep away from.
    if (what === 'other') assert.deepEqual([is.wanted, is.avoided], [1, 1], name);
  }
});
