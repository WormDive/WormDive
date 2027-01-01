const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const test = require('node:test');

test('every name that the sources use exists', () => {
  const { stdout, stderr } = spawnSync(process.execPath, ['--expose-internals', join(__dirname, 'fixtures', 'unknown-names.cjs')], { encoding: 'utf8' });
  assert.ok(stdout, stderr);
  const { found, works } = JSON.parse(stdout);
  assert.deepEqual(works, ['oldName in line 1'], 'The check itself finds one');
  assert.deepEqual(found, []);
});
