const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

// The real code of native/Route.cs in a made-up Windows with two tiny worlds. It never touches the real mouse or keyboard.
const root = path.resolve(__dirname, '..'), windows = { skip: process.platform !== 'win32' };
let folder;
function walk(part) {
  const program = path.join(folder ??= mkdtempSync(path.join(os.tmpdir(), 'wormdive-route-')), 'route.exe');
  if (!walk.built) {
    const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649,0169,0414', '/out:' + program, '/r:System.Drawing.dll', '/r:System.Web.Extensions.dll', '/r:System.Core.dll',
      ...['native/Route.cs', 'native/Whereabouts.cs', 'native/Game.cs', 'native/Referee.cs', 'native/Fingers.cs', 'test/fixtures/route-world.cs'].map((file) => path.join(root, file))], { encoding: 'utf8' });
    assert.equal(built.status, 0, built.stdout);
    walk.built = true;
  }
  const run = spawnSync(program, [part], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  const found = Object.fromEntries(run.stdout.trim().split(/\r?\n/).map(JSON.parse).map(({ name, what }) => [name, what]));
  for (const [name, one] of Object.entries(found)) { const { down, playing } = one.walk ?? one; assert.deepEqual([down, playing], [0, false], name + ' leaves a key down'); }
  return found;
}
test.after(() => { if (folder) rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const last = (one) => one.result.steps.at(-1);

test('it goes through an opening and turns behind it, whatever the speed of the mouse and the delay', windows, () => {
  for (const [name, one] of Object.entries(walk('opening'))) {
    assert.deepEqual(one.result.steps.slice(0, 2).map(({ done, lost, stuck }) => [done, lost, stuck]), [[true, false, false], [true, false, false]], name);
    // Behind the wall, and after the turn at the end of the room there
    assert.ok(one.x > 8 && one.y > 8.5 && one.turned < 220 && one.jerk < 4, name + ' ' + JSON.stringify(one));
    assert.ok(one.result.view.x > 0 && one.result.view.width === 640, name);
  }
});

test('turns by degrees and toward places are right, also with a mouse that is turned over or known wrongly', windows, () => {
  for (const [name, one] of Object.entries(walk('turn'))) assert.ok(Math.abs(one.yaw + 45) < 5, name + ' ' + one.yaw);
  for (const [name, one] of Object.entries(walk('known'))) assert.ok(one.result.ended === 'done' && one.x > 8, name);
  const { two, ...high } = walk('places');
  for (const [name, one] of Object.entries(high)) assert.ok(Math.abs(one.yaw + 31) < 2 && Math.abs(one.pitch - 6) < 2, name + ' ' + JSON.stringify(one));
  assert.ok(two.result.ended === 'done' && Math.hypot(two.x - 7, two.y - 7.5) < 1.5, JSON.stringify(two));
});

test('a place that is lost is told, and the view does not spin', windows, () => {
  const { never, midway } = walk('lost');
  assert.ok(last(never).lost && never.turned < 1, JSON.stringify(never));
  assert.ok(last(midway).lost && midway.turned < 30, JSON.stringify(midway));
});

test('being stuck is noticed, tried once, and kept apart from a game that stands still', windows, () => {
  const { wall, until, jumping, hopping, box, post, paused, free } = walk('stuck');
  for (const one of [wall, jumping]) assert.deepEqual([one.result.ended, last(one).stuck, last(one).done], ['stuck', true, false]);
  // The steps after that are not done any more.
  assert.equal(wall.result.steps.length, 1);
  assert.deepEqual([until.result.ended, until.result.steps[0].done, until.result.steps.length], ['done', true, 2]);
  assert.ok(box.result.ended === 'done' && box.x > 6 && last(box).freed, JSON.stringify(box));
  assert.ok(post.result.ended === 'done' && post.x > 6 && last(post).freed, JSON.stringify(post));
  assert.ok(/stands still/.test(paused.result.ended) && !last(paused).stuck, JSON.stringify(paused));
  for (const one of [free, hopping]) assert.deepEqual([one.result.ended, last(one).freed], ['done', null]);
});

test('it also goes in a game seen from the side', windows, () => {
  const all = walk('side');
  for (const kind of ['fixed', 'scrolls']) {
    assert.deepEqual([all[kind + ' free'].result.ended, all[kind + ' free'].result.steps[0].freed], ['done', null]);
    assert.ok(all[kind + ' box'].x > 9, kind);
    assert.equal(all[kind + ' wall'].result.ended, 'stuck', kind);
    assert.ok(last(all[kind + ' until']).done, kind);
  }
});

test('every ending lets go of every key, and a step follows without a gap', windows, () => {
  const ends = walk('ends');
  assert.equal(ends.whole.result.ended, 'done');
  assert.equal(ends.whole.log.match(/\+W/g).length, 1, 'the way forward is held through both steps');
  assert.equal(ends.quit.result.ended, 'told to stop');
  assert.equal(ends.user.result.ended, 'the user took over');
  assert.match(ends.stop.error, /stopped/);
  assert.match(ends.window.result.ended, /another window/);
  assert.match(ends.menu.result.ended, /a menu/);
  // The window was moved, and it looks where that is now. In another size it stops.
  assert.deepEqual([ends.moved.result.ended, ends.beside.count], ['done', 0]);
  assert.match(ends.resized.result.ended, /another size/);
  // Windows refuses to let go for a while, and that ends nothing.
  assert.deepEqual([ends.refused.error, ends.refused.result.ended, ends.refused.down], [null, 'done', 0]);
  assert.deepEqual([ends.passes.rested, ends.passes.walk.result.ended], [0, 'done']);
});
