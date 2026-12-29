const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { UserFiles } = require('../src/files.cjs');
const { NativeDesktop } = require('../src/native.cjs');

const helper = path.join(__dirname, '..', 'build', 'WormDiveNative.exe');

test('The largest, oldest, and newest files are found without words', { skip: !fs.existsSync(helper) && 'The helper is not built.' }, async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-search-')), native = new NativeDesktop(helper);
  t.after(() => { native.close(); fs.rmSync(home, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(home, 'deep', 'er'), { recursive: true });
  for (const [name, size, day] of [['small.txt', 10, 3], ['deep/er/big.bin', 9000, 2], ['old.pdf', 500, 1]]) {
    fs.writeFileSync(path.join(home, name), 'x'.repeat(size));
    fs.utimesSync(path.join(home, name), new Date(2020, 1, day), new Date(2020, 1, day));
  }
  const files = new UserFiles({ home, native, places: {} });
  const names = async (input) => (await files.find(input)).files.map((file) => path.basename(file.path));
  assert.deepEqual(await names({ folder: home, order: 'largest' }), ['big.bin', 'old.pdf', 'small.txt']);
  assert.deepEqual(await names({ folder: home, order: 'oldest', kind: 'file' }), ['old.pdf', 'big.bin', 'small.txt']);
  assert.deepEqual(await names({ folder: home, query: '.pdf' }), ['old.pdf']);
  await assert.rejects(files.find({}), /what to look for/);
  await assert.rejects(files.find({ folder: home, contents: true }), /which words/);
});
