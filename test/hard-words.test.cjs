const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { NativeDesktop } = require('../src/native.cjs');
const { matches } = require('../src/picture-words.cjs');

const root = path.resolve(__dirname, '..'), helper = path.join(root, 'build', 'WormDiveNative.exe');

test('Words that an app only draws are found where they really are', { skip: process.platform !== 'win32' || !fs.existsSync(helper) }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-words-')), program = path.join(folder, 'words.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/r:System.Drawing.dll', '/out:' + program, path.join(root, 'test/fixtures/words-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const drawn = spawnSync(program, [folder], { encoding: 'utf8' }).stdout.trim().split(/\r?\n/).map((line) => line.split('|')), native = new NativeDesktop(helper);
  t.after(() => { native.close(); fs.rmSync(folder, { recursive: true, force: true }); });
  const look = (number, read) => native.request('view', { picture: fs.readFileSync(path.join(folder, number + '.png')).toString('base64'), name: 'words ' + number, read, keep: null, send: null, places: true });
  const first = [await look(0, 'all'), await look(1, 'all'), await look(2, 'all')];
  if (first[0].ocr === false) return t.skip('This Windows cannot read');
  const deep = [await look(0, 'deep'), await look(1, 'deep'), await look(2, 'deep')], missing = [];
  for (const [number, word, x, y, width, height] of drawn) {
    const found = [first, deep].map((looks) => matches(word, looks[number].words)).find(({ length }) => length) ?? [];
    if (!found.length) { missing.push(word); continue; }
    assert.equal(found.length, 1, word + ' is there once');
    const [place] = found, off = (from, size, at, wide) => Math.abs(from + size / 2 - at - wide / 2);
    assert.ok(off(place.x, place.width, +x, +width) < Math.max(8, width / 4) && off(place.y, place.height, +y, +height) < Math.max(6, height / 3), word + ' at ' + JSON.stringify(place) + ' and not at ' + [x, y, width, height]);
  }
  assert.ok(missing.length <= 1, 'Not found: ' + missing.join(', '));
});
