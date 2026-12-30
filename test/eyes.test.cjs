const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { NativeDesktop } = require('../src/native.cjs');

const HELPER = join(__dirname, '..', 'build', 'WormDiveNative.exe');
// Two buttons with the same words, one title with its letters set apart, and small words in a corner.
const DRAW = `Add-Type -AssemblyName System.Drawing
$b = New-Object Drawing.Bitmap 900,500; $g = [Drawing.Graphics]::FromImage($b); $g.Clear([Drawing.Color]::FromArgb(20,30,60)); $g.TextRenderingHint = 'AntiAlias'
$w = [Drawing.Brushes]::White; $f = New-Object Drawing.Font 'Segoe UI',24,'Bold','Pixel'
$g.DrawString('Open door', $f, $w, 100, 100); $g.DrawString('Open door', $f, $w, 600, 300)
$x = 300; foreach ($c in 'VICTORY'.ToCharArray()) { $g.DrawString([string]$c, $f, $w, $x, 200); $x += 28 }
$g.DrawString('Ammo 42', (New-Object Drawing.Font 'Segoe UI',12,'Regular','Pixel'), $w, 760, 460)
$m = New-Object IO.MemoryStream; $b.Save($m, 'Png'); [Convert]::ToBase64String($m.ToArray())`;

test('Words in a picture come with their places, and a part of it is read alone', { skip: process.platform !== 'win32' || !existsSync(HELPER) }, async (t) => {
  const picture = execFileSync('powershell', ['-NoProfile', '-Command', DRAW], { encoding: 'utf8', windowsHide: true }).trim();
  const native = new NativeDesktop(HELPER);
  t.after(() => native.close());
  await once(native, 'ready');
  const view = (more) => native.request('view', { picture, name: 'test', read: 'all', keep: null, send: null, ...more });
  const near = (entry, x, y) => Math.abs(entry.x - x) < 15 && Math.abs(entry.y - y) < 20;
  const whole = await view({ places: true });
  if (whole.ocr === false) return t.skip('This Windows cannot read pictures.');
  assert.deepEqual(whole.inside, { x: 0, y: 0, width: 900, height: 500 });
  const doors = whole.words.filter(({ text }) => text === 'Open door');
  assert.ok([[100, 100], [600, 300]].every(([x, y]) => doors.some((door) => near(door, x, y))), 'The same words in two places are there twice');
  assert.deepEqual(doors[0].words.map(({ text }) => text), ['Open', 'door']);
  assert.ok(doors[0].words[1].x > doors[0].words[0].x + doors[0].words[0].width);
  const title = whole.words.find(({ text }) => text === 'VICTORY');
  assert.ok(title && near(title, 300, 200) && title.words.length === 1 && title.width > 160, 'Letters that are set apart are one word with one place');
  const corner = await view({ places: true, area: { x: 0.8, y: 0.88, width: 0.2, height: 0.12 } });
  assert.match(corner.text, /Ammo 42/);
  assert.doesNotMatch(corner.text, /Open|VICTORY/);
  assert.ok(near(corner.words.find(({ text }) => text === 'Ammo 42'), 760, 460), 'Places are those in the whole picture');
  assert.equal((await view({})).words, undefined);
  assert.equal((await view({})).text, whole.text, 'Reading a part does not change what is known of the whole');
  await assert.rejects(view({ area: { x: 2, y: 0, width: 1, height: 1 } }), /from 0 to 1/);
});
