const assert = require('node:assert/strict');
const { execFile, spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { promisify } = require('node:util');
const { stepsFrom } = require('../src/action-steps.cjs');
const { gameKey } = require('../src/protocol.cjs');

const keyFor = (name) => gameKey.safeParse(name).data ?? null, keys = { left: ['A'], right: ['D'], up: ['W'], down: ['S'] };

test('it learns what the keys do to the figure, goes around what is in the way, and knows its own figure', { skip: process.platform !== 'win32' }, async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-steer-')), program = path.join(folder, 'world.exe'), root = path.resolve(__dirname, '..');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, ...['native/Pilot.cs', 'native/Referee.cs', 'native/Tactics.cs', 'native/Actions.cs', 'test/fixtures/steer-world.cs'].map((file) => path.join(root, file))], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const run = async (...args) => { const made = JSON.parse((await promisify(execFile)(program, args)).stdout); t.diagnostic(args.join(' ') + ': ' + JSON.stringify(made)); return made; };
  // How many goals each way of moving has to reach in two minutes, without anything in the way and with it. Before it learned this, it
  // reached 97 and 16 by walking, 20 and 29 by gliding, none where the keys turn the figure, and 1 with a wall.
  const least = { walks: [85, 45], glides: [55, 50], turns: [50, 40], rolls: [20], drifts: [30, 30], wall: [12] };
  await Promise.all(Object.entries(least).flatMap(([kind, all]) => all.flatMap((goals, place) => ['exact', 'seen'].map(async (view) => {
    const made = await run(kind, place ? 'still' : 'free', view);
    assert.ok(made.goals >= goals, kind + ' ' + view + ': ' + JSON.stringify(made));
    if (kind !== 'rolls') assert.ok(made.longest < 20, 'it does not stop for good: ' + kind + ' ' + view);
  }))));
  // What was learned is right from the start of the next round, and does no harm when the figure moves in another way by then.
  const first = await run('turns', 'free', 'exact'), [again, other, broken] = await Promise.all([run('turns', 'free', 'exact', first.known), run('walks', 'free', 'exact', first.known), run('walks', 'free', 'exact', 'turns x')]);
  assert.match(first.known, /^turns( -?\d+){6}$/);
  assert.ok(again.first < first.first, 'the first goal is reached sooner');
  assert.ok(other.goals >= 80 && /^walks/.test(other.known), 'it notices that the keys do something else now');
  assert.equal(broken.goals, (await run('walks', 'free', 'exact')).goals);
  const told = await run('alike', 'told'), untold = await run('alike', 'untold');
  assert.ok(told.late === 0 && told.wrong < told.looks * 0.1, 'the one that follows the keys');
  assert.ok(untold.changes <= 2, 'without the keys it at least stays with one');
});

test('the keys that walk are the same ones in an action', () => {
  const made = (said) => { const { buttons, list: [{ steps }] } = stepsFrom([said], keys, keyFor); return { buttons, steps }; };
  assert.deepEqual(made('D+J'), { buttons: [['J']], steps: [[2 | 16, 50]] });
  assert.deepEqual(made('A J'), { buttons: [['J']], steps: [[1, 50], [16, 50]] });
  // It comes up first, because it can be down from walking.
  for (const [said, flag] of [['D D', 2], ['A, A', 1], ['S S', 8], ['forward forward', 1 << 20]]) assert.deepEqual(made(said), { buttons: [], steps: [[0, 36], [flag, 50], [flag, 50]] }, said);
  assert.deepEqual(stepsFrom(['D'], {}, keyFor).buttons, [['D']], 'a key that does not walk is one of its own');
});
