const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

// The real play loop of native/Skills.cs in the made-up world of test/fixtures/loop-world.cs. No window is looked at, and no key is pressed.
const native = path.resolve(__dirname, '..', 'native'), ITEM = JSON.stringify([[0xf0c020, 0.2, 3, 0]]);
const compiler = path.join(process.env.SystemRoot ?? '', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');

// without: a part of the loop that is taken out, to see that the test notices it.
function build(folder, name, without, instead = '', change = (source) => source) {
  let source = readFileSync(path.join(native, 'Skills.cs'), 'utf8').replaceAll('\r\n', '\n');
  const from = source.indexOf('    [DllImport("user32.dll")] private static extern bool GetCursorInfo'), to = source.indexOf('\n    }\n', from) + 7;
  assert.ok(from > 0 && to > from);
  source = source.slice(0, from) + source.slice(to);
  if (without) { assert.equal(source.split(without).length, 2, 'The loop has another form: ' + without); source = source.replace(without, () => instead); }
  source = change(source);
  const code = path.join(folder, name + '.cs'), program = path.join(folder, name + '.exe');
  writeFileSync(code, source);
  const built = spawnSync(compiler, ['/nologo', '/optimize+', '/nowarn:0649,0169,0414', '/r:System.Web.Extensions.dll', '/out:' + program, code, ...['Pilot', 'Referee', 'Tactics', 'Kit', 'Actions', 'Ground', 'Finds', 'Runner', 'Bars', 'Whereabouts', 'Bout'].map((one) => path.join(native, one + '.cs')), path.join(__dirname, 'fixtures', 'loop-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  return (...words) => new Promise((resolve, reject) => {
    const run = spawn(program, words.map(String));
    let text = '';
    run.stdout.on('data', (data) => { text += data; });
    run.on('error', reject).on('close', () => { try { const one = JSON.parse(text); assert.equal(one.error, null); assert.equal(one.left, 0, 'Every key is let go'); resolve(one); } catch (error) { reject(error); } });
  });
}

test('a play that is left presses nothing any more, also not what was to go down a moment later', { skip: process.platform !== 'win32' }, async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-leaves-'));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  const play = build(folder, 'left'), loose = build(folder, 'loose', null, '', (source) => source.replaceAll('Fingers.Settle();', '').replaceAll('foreach (Rule rule in held) Drop(rule);', 'foreach (Rule rule in held) if (rule.Down) Push(rule, false);').replaceAll('Fingers.Up(Weapon, true);', 'if (weaponDown) Push(button, false);'));
  // Stopped, the hand of the user, another window, and a menu, with a key, a click, and a button that is held
  const ways = ['leavequit', 'leaveuser', 'leavewindow', 'leavemenu'].flatMap((way) => ['key', 'button', 'hold'].map((kind) => [way, 3000, kind]));
  const [now, before] = await Promise.all([play, loose].map((one) => Promise.all(ways.map((words) => one(...words)))));
  for (const [i, words] of ways.entries()) {
    const said = words.join(' ') + ' ' + JSON.stringify([now[i], before[i]]);
    assert.ok(now[i].leftAt > 0 && now[i].after === 0, said);
    assert.ok(before[i].leftAt > 0 && before[i].after > 0, said);
  }
  // A walk lets go in the same way.
  const route = readFileSync(path.join(native, 'Route.cs'), 'utf8');
  assert.doesNotMatch(route, /foreach \(Rule rule in held\.Values\) Push\(rule, false\)/);
  assert.equal(route.split('foreach (Rule rule in held.Values) Drop(rule);').length, 4);
});

test('a window that is moved takes everything along, and one of another size ends the play', { skip: process.platform !== 'win32' }, async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-moved-'));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  const play = build(folder, 'moves'), fixed = build(folder, 'fixed', 'if (time - placeAt > (placement.Other ? 50 : 200))', 'if (time < 0)');
  const [moved, stood, resized] = await Promise.all([play('moved', 5000), fixed('moved', 5000), play('resized', 6000)]);
  t.diagnostic(JSON.stringify([moved, stood, resized]));
  assert.ok(moved.hits > 20 && moved.health === 100, JSON.stringify(moved));
  assert.deepEqual([moved.inside.x, moved.inside.y, moved.began.x, moved.began.y], [-700, -45, 0, 0]);
  assert.ok(stood.hits < moved.hits / 2, JSON.stringify(stood));
  assert.equal(resized.ended, 'the window has another size now');
});

test('in the running play it gets past a wall, turns to who hurts it, walks on, and picks up what it knows', { skip: process.platform !== 'win32' }, async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-loop-'));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  const play = build(folder, 'whole');
  const still = build(folder, 'still', 'headway.Steer(asked, has | (moves["act"].Keys.Count > 0 ? Headway.Jump : 0), pilot.Onward, time)', 'asked');
  const calm = build(folder, 'calm', 'pilot.Struck(time, headway.Mark(time));');
  const stays = build(folder, 'stays', 'if (may && walks && camera && pilot.Onward && FlagsOf(next) == 0) next.Up = true;');
  const passes = build(folder, 'passes', 'if (may && walks && camera && pilot.Fetching) next = new Walker.Keys { Up = true };');
  const forgets = build(folder, 'forgets', 'if (wish == "none") pilot.LieNot(); else pilot.Lie(finds.InView.ConvertAll(delegate(Finds.Box one) { return one.X + area.Left - middle.X; }), headShown);');
  const all = await Promise.all([play('behindwall', 12000), still('behindwall', 12000), play('hurt', 6200), calm('hurt', 6200), play('empty', 13000), stays('empty', 13000), play('teach', 9000),
    play('items', 13000, ITEM), passes('items', 6500, ITEM), play('items', 13000, ITEM, 'none'), play('fight', 13000, ITEM), play('itemwall', 13000, ITEM), play('prompt', 6000, ITEM), forgets('fight', 13000, ITEM)]);
  for (const one of all) t.diagnostic(JSON.stringify(one));
  const [wall, wallWithout, hurt, hurtWithout, empty, emptyWithout, taught, items, itemsWithout, unwanted, fight, behind, prompt, fightWithout] = all;
  await t.test('a wall between it and the target', () => {
    assert.ok(wall.y > 7 && wall.gotFree > 0 && wall.stuck < 6000, JSON.stringify(wall));
    assert.ok(wallWithout.y < 5.1 && wallWithout.stuck > 8000 && !wallWithout.gotStuck, JSON.stringify(wallWithout));
  });
  await t.test('somebody behind it that it never saw', () => {
    assert.ok(hurt.hits > 0 && hurt.firstShot < 5500, JSON.stringify(hurt));
    assert.equal(hurtWithout.hits, 0, JSON.stringify(hurtWithout));
  });
  await t.test('nothing around', () => {
    assert.ok(empty.walked > 3, JSON.stringify(empty));
    assert.equal(emptyWithout.walked, 0, JSON.stringify(emptyWithout));
  });
  await t.test('things on the ground: learned on the way, and then walked to, but not before the fight', () => {
    // Only the ones that gave something are known, and not the blue ones beside the way.
    assert.ok(taught.taken >= 3 && taught.finds.length === 1 && taught.finds[0][0] === 0xf0c020 && taught.finds[0][2] >= 2, JSON.stringify(taught));
    assert.ok(items.taken === 2 && items.firstTake < 4000, JSON.stringify(items));
    assert.equal(itemsWithout.taken, 0, JSON.stringify(itemsWithout));
    assert.equal(unwanted.taken, 0, JSON.stringify(unwanted));
    assert.ok(fight.hits > 0 && fight.taken > 0 && fight.firstShot < fight.firstTake, JSON.stringify(fight));
    // What was seen beside the fight is gone for right after it, without looking around first.
    assert.ok(fight.firstTake - fight.firstShot < 4500 && fightWithout.firstTake - fightWithout.firstShot > 5500, JSON.stringify([fight, fightWithout]));
  });
  await t.test('a wall before a thing, and a prompt on the way to one', () => {
    assert.ok(behind.taken === 1 && behind.gotFree > 0, JSON.stringify(behind));
    assert.ok(prompt.taken === 1 && prompt.used === 1, JSON.stringify(prompt));
  });
});

test('an opponent that is named by where it stands is followed when it goes, and hits on it are counted', { skip: process.platform !== 'win32' }, async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-arena-'));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  const play = build(folder, 'arena');
  for (const scene of ['arena', 'arenawalks', 'arenaspot', 'arenanames', 'arenanamesstill', 'arenakit']) {
    const one = await play(scene, 20_000);
    t.diagnostic(JSON.stringify(one));
    if (scene === 'arenaspot') { assert.ok(one.flung < 4, 'The place alone is soon empty'); continue; }
    if (scene.startsWith('arenanames')) { assert.ok(one.flung > 2, 'Two that look the same are told apart by their names'); assert.ok(one.landed >= one.flung * 0.6 && one.landed <= one.flung + 1, 'Hits on them are counted: ' + one.landed + ' of ' + one.flung); continue; }
    // With abilities only: it commits to a way instead of going back and forth, and does not strike all the time where nobody is.
    if (scene === 'arenakit') { assert.ok(one.flung > 5 && one.shots <= one.flung * 5 && one.ways < 50 && Math.abs(one.landed - one.flung) <= one.flung * 0.4, JSON.stringify(one)); continue; }
    assert.equal(one.colors[0], '#FF0000');
    assert.ok(one.flung > 7 && Math.abs(one.landed - one.flung) <= one.flung * 0.4 && one.fought > 10, JSON.stringify(one));
  }
});
