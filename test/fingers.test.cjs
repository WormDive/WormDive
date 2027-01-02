// Who holds which key: everything that goes down comes up again, and nothing that somebody still holds.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const native = path.join(__dirname, '..', 'native');

test('keys and buttons that several want at once, that the user holds, or that Windows refuses', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-fingers-')), program = path.join(folder, 'world.exe');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/r:System.Web.Extensions.dll', '/out:' + program, path.join(native, 'Fingers.cs'), path.join(__dirname, 'fixtures', 'fingers-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const ran = spawnSync(program, { encoding: 'utf8', timeout: 30_000 });
  assert.equal(ran.status, 0, ran.stderr);
  const all = JSON.parse(ran.stdout), { combo, other, walk, button, soon, taken, user, refused, wanted, press, passed, end, left, missed, owed, closed } = all, said = JSON.stringify(all);
  // Space goes up and down once more for the jump, J is never touched, and both come up with the combination.
  assert.deepEqual([combo.held, combo.log], [true, '+32 +74 -32 +32 -74 -32'], said);
  assert.ok(combo.gap >= 18 && combo.gap < 60, said);
  assert.deepEqual([other.held, other.log], [true, '+32 +74 -74 -32'], said);
  assert.deepEqual([walk.first, walk.second, walk.held, walk.more], ['+68 +74 -74', '-68 +68 -68 +68', true, '+68'], said);
  assert.deepEqual([button.once, button.click, button.held, button.log], [1, '+1 -1', true, '+1 -1 +1 -1'], said);
  assert.ok(soon.held && soon.gap >= 18 && soon.log === '+74 -74 +74 -74', said);
  assert.ok(taken.gone && taken.stays && taken.now && taken.later, said);
  assert.deepEqual([user.held, user.log, user.left, user.stale], [true, '+68', 0, '+160 -160'], said);
  assert.deepEqual(refused, { free: true, waits: true, down: 0, left: 0 }, said);
  assert.deepEqual(wanted, { held: true, down: 0 }, said);
  assert.match(press.error + press.half, /rejected.*rejected/, said);
  assert.deepEqual([press.down, press.left, passed.held, passed.down], [0, 0, true, 0], said);
  // Each press before it, and none after.
  assert.deepEqual(left, ['+74 -74', '+74 -74', 'True 0', '+1 -1', '+1 -1', 'True 0'], said);
  assert.deepEqual(missed, { held: true, log: '+68 -68', down: 0 }, said);
  assert.deepEqual(owed, { button: true, still: true, user: true, other: true }, said);
  assert.equal(closed.split('+74').length, 2, said);
  assert.deepEqual(end, { down: 0, after: true }, said);
});

test('nothing that is held gets to Windows in another way', () => {
  for (const name of readdirSync(native).filter((one) => one.endsWith('.cs'))) {
    const source = readFileSync(path.join(native, name), 'utf8');
    // The only one left is where the strokes of Fingers.cs become inputs.
    const buttons = source.split('\n').filter((line) => /Mouse\(0, 0, 0, (?!0\))/.test(line) && !/fingers\.stroke|one\.Down \?/i.test(line));
    const keys = source.split('\n').filter((line) => /\bSend\(.*\bKey\(/.test(line));
    assert.deepEqual([...buttons, ...keys], [], name);
    if (name !== 'Desktop.cs') assert.doesNotMatch(source, /\bSendInput\(/, name);
  }
  const desktop = readFileSync(path.join(native, 'Desktop.cs'), 'utf8');
  assert.match(desktop, /ProcessExit \+= delegate \{ Fingers\.Close\(\)/);
  assert.equal(desktop.match(/Fingers\.User\(/g).length, 2);
});

test('a damaged note about held keys stops nothing, and after a crash only what the user does not hold comes up', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-notes-')), program = path.join(folder, 'notes.exe'), code = path.join(folder, 'notes.cs');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const source = readFileSync(path.join(native, 'Desktop.cs'), 'utf8').replaceAll('\r\n', '\n'), from = source.indexOf('    private static class HeldNotes'), to = source.indexOf('\n    }\n', from) + 7;
  assert.ok(from > 0 && to > from);
  writeFileSync(code, 'using System;\nusing System.IO;\ninternal static partial class Desktop\n{\n' + source.slice(from, to) + '}\n');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/r:System.Web.Extensions.dll', '/r:System.Core.dll', '/out:' + program, path.join(native, 'Fingers.cs'), code, path.join(__dirname, 'fixtures', 'notes-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const ran = spawnSync(program, { encoding: 'utf8', timeout: 30_000, env: { ...process.env, TEMP: folder, TMP: folder } });
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(JSON.parse(ran.stdout), { error: null, damaged: true, button: false, early: true, theirs: true, ours: false, gone: true });
});
