// Who is the own figure and who is an opponent, in a scene where much else moves too. The fights are made up by test/fixtures/figures-world.cs.
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('figures are told from sparks, scenery, and a drawn pointer, and from each other', { skip: process.platform !== 'win32' }, async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-figures-')), program = path.join(folder, 'world.exe'), root = path.resolve(__dirname, '..');
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, ...['native/Pilot.cs', 'native/Referee.cs', 'native/Tactics.cs', 'native/Actions.cs', 'native/Kit.cs', 'test/fixtures/figures-world.cs'].map((file) => path.join(root, file))], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const run = (...words) => new Promise((resolve, reject) => {
    const world = spawn(program, words);
    let text = '';
    world.stdout.on('data', (data) => { text += data; });
    world.on('error', reject).on('close', () => { try { resolve(JSON.parse(text)); } catch (error) { reject(error); } });
  });
  const scenes = ['fight', 'twins', 'many', 'late', 'waits', 'swarm', 'big', 'pointer', 'hunt'];
  const [blind, ...results] = await Promise.all([run('hunt', '4', '30', 'blind'), ...scenes.map((scene) => run(scene, '4', '30'))]), all = Object.fromEntries(scenes.map((scene, i) => [scene, results[i]]));
  for (const [scene, one] of Object.entries({ ...all, blind })) t.diagnostic(scene + ' ' + JSON.stringify(one));
  for (const scene of ['fight', 'twins', 'many', 'late', 'waits', 'pointer']) {
    const one = all[scene], said = scene + ' ' + JSON.stringify(one);
    assert.ok(one.targetsRight > 0.8 && one.nearestRight > 0.8, 'What is given as a target is an opponent: ' + said);
    assert.ok(one.opponentsFound > 0.92, 'Every opponent is found, also one that stands still: ' + said);
    assert.ok(one.ownRight > 0.89 && one.ownWrong < 0.1, 'The own figure stays the own one: ' + said);
  }
  assert.ok(all.late.slowestFound < 1500, 'Somebody who comes later is found soon: ' + all.late.slowestFound);
  // Where small things are all there is, each of them still counts. Somebody very large needs longer to be told from the scenery.
  assert.ok(all.swarm.opponentsFound > 0.95, JSON.stringify(all.swarm));
  assert.ok(all.big.opponentsFound > 0.85 && all.big.targetsRight > 0.3, JSON.stringify(all.big));
  // A pointer that the game draws goes where the cursor goes. Small things that the cursor is after are not it.
  const pointers = (one) => Number(/(?:^| )pointer:(\d+)/.exec(one.mistaken)?.[1] ?? 0) / one.looks, mine = (one) => Number(/own=pointer:(\d+)/.exec(one.mistaken)?.[1] ?? 0) / one.looks;
  assert.ok(pointers(all.pointer) < 0.005 && mine(all.pointer) < 0.005, JSON.stringify(all.pointer));
  assert.ok(pointers(blind) > 0.15 && pointers(all.hunt) < pointers(blind) / 5 && all.hunt.opponentsFound > 0.9, JSON.stringify([all.hunt, blind]));
});
