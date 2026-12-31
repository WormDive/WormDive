const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Lessons } = require('../src/lessons.cjs');
const { Abilities } = require('../src/abilities.cjs');

const place = (t) => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-lessons-')); t.after(() => fs.rmSync(root, { recursive: true, force: true })); return root; };

test('What worked comes back for requests like it, and for no others', async (t) => {
  const lessons = new Lessons(path.join(place(t), 'lessons.json'));
  const pdf = await lessons.add({ task: 'export a document as PDF', app: 'LibreOffice Writer', way: 'File, Export As, Export Directly as PDF.' });
  await lessons.add({ task: 'export a clip', app: 'DaVinci Resolve', way: 'Use the Deliver page.' });
  await lessons.add({ task: 'mute a channel', app: 'Discord', way: 'Right-click the channel, then Mute.' });
  const ways = async (text) => (await lessons.fitting(text)).map(({ app }) => app);
  assert.deepEqual(await ways('Please export this document to PDF'), ['LibreOffice Writer']);
  assert.deepEqual(await ways('exporting my clip in resolve'), ['DaVinci Resolve']);
  assert.deepEqual(await ways('Mute the news channel'), ['Discord']);
  for (const text of ['What time is it?', 'Open Discord', 'open the document', '']) assert.deepEqual(await ways(text), [], text);

  await lessons.add({ task: 'Export a document as PDF.', app: 'libreoffice writer', way: 'Click the PDF button in the toolbar.' });
  let all = await lessons.list();
  assert.deepEqual([all.length, all.some(({ id }) => id === pdf.id)], [3, false], 'The better way took the place of the old one');
  await lessons.add({ task: 'silence a channel', app: 'Discord', way: 'Use the bell.', instead: 3 });
  all = await lessons.list();
  assert.deepEqual(all.filter(({ app }) => app === 'Discord').map(({ way }) => way), ['Use the bell.']);
  await assert.rejects(lessons.add({ task: 'sign in', app: 'x', way: 'The password is hunter2' }), /does not keep/);
  assert.equal((await lessons.add({ task: 'x', app: 'x', way: 'Use the menu. ' + 'word '.repeat(200) })).way, 'Use the menu.');
  await lessons.remove((await lessons.list()).at(-1).id);
  await lessons.remove(all[0].id);
  assert.equal((await lessons.list()).length, 2);
  await lessons.clear();
  assert.deepEqual(await lessons.list(), []);
});

test('When there is no room, what has not helped for the longest time goes first', async (t) => {
  const file = path.join(place(t), 'lessons.json'), lessons = new Lessons(file);
  fs.writeFileSync(file, JSON.stringify(Array.from({ length: 300 }, (_, index) => ({ id: index + 1, task: 'task number' + index, app: 'app', way: 'w', added: '2026-01-01T00:00:00Z', ...(index === 0 && { helped: '2026-06-01T00:00:00Z' }) }))));
  await lessons.add({ task: 'something else', app: 'app', way: 'w' });
  const ids = (await lessons.list()).map(({ id }) => id);
  assert.deepEqual([ids.length, ids.includes(1), ids.includes(2), ids.includes(301)], [300, true, false, true]);
});

test('The AI learns only while the plugin is on', async (t) => {
  const root = place(t), said = [];
  const abilities = new Abilities({ controller: { message: (role, text) => said.push(text) }, memory: () => null, folder: path.join(root, 'plugins'), macroFile: path.join(root, 'macros.json'), lessonFile: path.join(root, 'lessons.json'), store: {}, isIdle: async () => false, runTask() {}, onChange() {}, onProblem() {} });
  t.after(() => abilities.dispose());
  const session = { request: 'export this document as PDF' }, signal = AbortSignal.timeout(20_000), names = (task) => task.tools.map(({ name }) => name);
  assert.ok(!names(await abilities.forTask(session, signal)).includes('learn_way'));
  const { fingerprint } = await abilities.plugins.importFrom(path.join(__dirname, '..', 'plugins', 'learning'));
  await abilities.plugins.setEnabled('learning', true, fingerprint);
  const task = await abilities.forTask(session, signal);
  assert.ok(names(task).includes('learn_way'));
  assert.doesNotMatch(task.note, /What worked before/);
  await task.run('learn_way', { task: 'export a document as PDF', app: 'Writer', way: 'Use the PDF button.' });
  assert.deepEqual(said, ['Learned: export a document as PDF']);
  assert.match((await abilities.forTask(session, signal)).note, /What worked before[^]*1\. Writer, export a document as PDF: Use the PDF button\./);
  assert.equal((await abilities.view()).lessons.length, 1);
});
