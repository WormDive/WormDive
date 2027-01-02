const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { pointerGrid } = require('../src/games.cjs');

const root = path.resolve(__dirname, '..');

// The real code for recording and playing with the mouse, in a made-up Windows. It never touches the real mouse or keyboard.
test('the mouse in a game is recorded and played as it is, and everything is let go at every end', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'wormdive-play-mouse-'));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const program = path.join(folder, 'mouse.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), [
    '/nologo', '/nowarn:649,169,414', '/out:' + program, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Core.dll',
    ...['FramePace.cs', 'Fingers.cs', 'Play.cs', 'PlayMouse.cs'].map((name) => path.join(root, 'native', name)), path.join(__dirname, 'fixtures', 'play-mouse.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const result = spawnSync(program, { encoding: 'utf8', timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
  // A net that learned from a recording has to see the same mark when it plays.
  const lines = result.stdout.trim().split(/\r?\n/);
  let marked = 0;
  for (const line of lines) {
    const [columns, rows, x, y, grid] = line.split(' '), plain = Uint8Array.from({ length: columns * rows }, (_, i) => i * 7);
    assert.deepEqual([...Buffer.from(grid, 'base64')], [...pointerGrid(plain, { x: +x, y: +y }, +columns, +rows)], line.slice(0, 20));
    if (+x >= 0) marked++;
  }
  assert.deepEqual([lines.length, marked], [90, 27]);
});

test('what is asked about a running round is answered while it runs, or its end would only be heard afterwards', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'native', 'Desktop.cs'), 'utf8');
  const beside = source.slice(source.indexOf('if (method == "capture"'), source.indexOf('else lock (Queue)'));
  for (const method of ['playNow', 'glance', 'view']) assert.ok(beside.includes('"' + method + '"'), method + ' waits for the round to end');
});
