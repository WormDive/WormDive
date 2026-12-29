const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { Copies } = require('../src/copies.cjs');
const { Pc, whatHappened } = require('../src/pc.cjs');

const root = path.join(__dirname, '..');

test('everything that the app asks of Electron exists in the installed version', () => {
  const types = fs.readFileSync(path.join(root, 'node_modules/electron/electron.d.ts'), 'utf8'), missing = [];
  for (const name of fs.readdirSync(path.join(root, 'src')).filter((file) => file.endsWith('.cjs'))) {
    const code = fs.readFileSync(path.join(root, 'src', name), 'utf8');
    for (const [, names] of code.matchAll(/const \{([^}]*)\} = require\('electron'\)/g)) for (const part of names.split(',')) {
      const object = part.split(':').pop().trim();
      if (!object) continue;
      for (const [, member] of code.matchAll(new RegExp('\\b' + object + '\\.(\\w+)\\(', 'g')))
        if (!new RegExp('^\\s+(?:static )?' + member + '[(<]', 'm').test(types)) missing.push(name + ': ' + object + '.' + member);
    }
  }
  assert.deepEqual(missing, []);
});

test('the clipboard answers later, and copies, the question about it, and pictures wait for it', async () => {
  let text = 'one', count = 1;
  const copies = new Copies({ count: async () => count, read: async () => text, secret: async () => false, write: async (next) => { text = next; } });
  await copies.look();
  text = 'two'; count = 2;
  await copies.use(1);
  assert.equal(text, 'one');
});

test('what is said about a picture is only what happened', () => {
  assert.deepEqual([whatHappened(true, true), whatHappened(true, false), whatHappened(false, true), whatHappened(false, false)], ['open, copied, and ', 'open and ', 'copied and ', '']);
});
