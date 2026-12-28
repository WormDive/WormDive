const test = require('node:test');
const assert = require('node:assert/strict');
const { UserFiles, safeName, runs } = require('../src/files.cjs');

test('New files stay inside the chosen folder', () => {
  assert.deepEqual(safeName('my-game/src/main.py'), { directories: ['my-game', 'src'], stem: 'main', ext: '.py' });
  assert.deepEqual(safeName('app/.gitignore'), { directories: ['app'], stem: '.gitignore', ext: '' });
  for (const name of ['../x.txt', 'a/../../x.txt', 'C:\\Windows\\x.txt', '\\\\server\\x.txt', '/x.txt', 'con.txt', 'a:b.txt', 'x.', '..'])
    assert.throws(() => safeName(name), undefined, name);
});

test('Programs and scripts are recognized, and network paths are refused', async () => {
  for (const name of ['a.exe', 'a.bat', 'a.ps1', 'a.lnk', 'a.js', 'a.py', 'a.hta', 'a']) assert.ok(runs(name), name);
  for (const name of ['a.pdf', 'a.docx', 'a.PNG', 'a.md']) assert.ok(!runs(name), name);
  const files = new UserFiles({ home: 'C:\\Users\\someone', places: { documents: 'D:\\Docs' } });
  assert.equal(files.resolve('My documents folder'), 'D:\\Docs');
  assert.equal(files.resolve('~\\notes'), 'C:\\Users\\someone\\notes');
  for (const value of ['\\\\server\\share', '//server/share', 'notes', '\\\\?\\C:\\x', 'https://example.com'])
    assert.throws(() => files.resolve(value), undefined, value);
});
