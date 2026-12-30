const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { FileWork, fileWork } = require('../src/file-work.cjs');
const { Downloads } = require('../src/downloads.cjs');
const { Copies } = require('../src/copies.cjs');
const { calendar, mail } = require('../src/outlook.cjs');
const { parseCommand } = require('../src/local-commands.cjs');
const { otherName } = require('../src/wake-phrase.cjs');

async function room(work) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'wormdive-files-'));
  const folder = (name) => path.join(root, name), put = (place, name, text = name) => fs.writeFile(path.join(root, place, name), text);
  try {
    for (const name of ['downloads', 'documents', 'pictures']) await fs.mkdir(folder(name));
    await work({ root, folder, put, names: async (place) => (await fs.readdir(folder(place))).sort(), files: new FileWork({ folder }) });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
const yes = async () => true;

test('Work on many files needs a kind, a folder, and what to do', () => {
  assert.deepEqual(fileWork('move all my PDFs from downloads to documents'), { act: 'move', kind: 'pdf', from: 'downloads', to: 'documents' });
  assert.deepEqual(fileWork('zip up the photos on my desktop'), { act: 'zip', kind: 'picture', from: 'desktop' });
  assert.deepEqual(fileWork('sort my downloads folder by type'), { act: 'sort', from: 'downloads', by: 'type' });
  assert.deepEqual(fileWork('rename all screenshots in pictures to Trip'), { act: 'rename', kind: 'screenshot', from: 'pictures', name: 'Trip' });
  assert.equal(parseCommand('Can you move all the pdfs from downloads to documents please?')[0].target, 'files');
  for (const text of ['clean up my downloads', 'organize my files', 'move the old files from downloads to documents', 'delete all pdfs in downloads', 'move my taxes to documents', 'zip these files']) assert.equal(fileWork(text), undefined, text);
});

test('Files are moved without replacing any, and come back', () => room(async ({ folder, put, names, files }) => {
  await put('downloads', 'a.pdf', 'new'); await put('downloads', 'b.pdf'); await put('downloads', 'c.png'); await put('downloads', 'd.pdf.crdownload');
  await put('documents', 'a.pdf', 'old');
  await assert.rejects(files.do(fileWork('move all pdfs from downloads to documents'), async () => false), (error) => error.declined);
  assert.deepEqual(await names('documents'), ['a.pdf']);
  assert.match(await files.do(fileWork('move all pdfs from downloads to documents'), yes), /Moved 2 PDFs/);
  assert.deepEqual(await names('documents'), ['a (2).pdf', 'a.pdf', 'b.pdf']);
  assert.equal(await fs.readFile(path.join(folder('documents'), 'a.pdf'), 'utf8'), 'old');
  assert.deepEqual(await names('downloads'), ['c.png', 'd.pdf.crdownload']);
  assert.match(await files.do({ act: 'back' }), /2 files back/);
  assert.deepEqual(await names('downloads'), ['a.pdf', 'b.pdf', 'c.png', 'd.pdf.crdownload']);
  await files.do(fileWork('sort my downloads by type'), yes);
  assert.deepEqual(await names('downloads'), ['Documents', 'Pictures', 'd.pdf.crdownload']);
  await assert.rejects(files.do({ act: 'move', kind: 'png', from: 'documents', folder: '..\\x' }, yes));
}));

test('Files are renamed in order, zipped, and unzipped', () => room(async ({ folder, put, names, files }) => {
  await put('pictures', 'Screenshot 2.png', 'zwei'); await put('pictures', 'Screenshot 10.png', 'zehn'); await put('pictures', 'cat.png');
  await files.do(fileWork('rename the screenshots in pictures to Trip'), yes);
  assert.deepEqual(await names('pictures'), ['Trip 1.png', 'Trip 2.png', 'cat.png']);
  assert.equal(await fs.readFile(path.join(folder('pictures'), 'Trip 1.png'), 'utf8'), 'zwei');
  await put('downloads', 'Grüße 😀.txt', 'hallo');
  assert.match(await files.do(fileWork('zip all files in downloads'), yes), /Downloads\.zip/);
  assert.match(await files.do(fileWork('unzip the latest download')), /Unzipped/);
  assert.equal(await fs.readFile(path.join(folder('downloads'), 'Downloads', 'Grüße 😀.txt'), 'utf8'), 'hallo');
}));

test('A download is reported once it is whole', () => room(async ({ folder, put }) => {
  const loads = new Downloads({ folder: folder('downloads') }), into = (from, to) => fs.rename(path.join(folder('downloads'), from), path.join(folder('downloads'), to));
  await put('downloads', 'old.txt');
  await put('downloads', 'Unconfirmed 1.crdownload');
  const state = await loads.begin();
  assert.equal(state.running.length, 1);
  assert.equal(await loads.check(state), null);
  await into('Unconfirmed 1.crdownload', 'game.zip');
  assert.deepEqual(await loads.check(state), ['game.zip']);
  // Cancelled: the unfinished file is gone, and nothing took its place.
  await put('downloads', 'Unconfirmed 2.crdownload');
  const second = await loads.begin();
  await fs.rm(path.join(folder('downloads'), 'Unconfirmed 2.crdownload'));
  let ended = null;
  for (let i = 0; i < 3 && !ended; i++) ended = await loads.check(second);
  assert.deepEqual(ended, []);
}));

test('Older copies are kept, but not private ones', async () => {
  let count = 0, text = '', hidden = false;
  const copy = async (next, secret = false) => { text = next; hidden = secret; count++; await copies.look(); };
  const copies = new Copies({ count: async () => count, read: () => text, secret: () => hidden, write: (next) => { text = next; } });
  await copy('one'); await copy('two'); await copy('hunter2', true); await copy('three');
  assert.doesNotMatch(copies.list(), /hunter2/);
  await copies.use(1);
  assert.equal(text, 'two');
  await assert.rejects(copies.use(9), /No older copy/);
});

test('Calendar and mail are read, or left to the AI', async () => {
  assert.match(await calendar(async () => JSON.stringify([{ subject: 'Dentist', start: '2026-12-29T16:00:00', day: false, place: '' }])), /one event today: at 4:00 PM, Dentist\./);
  assert.match(await calendar(async () => '[]', 'tomorrow'), /nothing on your calendar tomorrow/);
  assert.match(await mail(async () => JSON.stringify([{ count: 7 }, { from: 'Sam', subject: 'Lunch' }])), /7 unread emails\. The latest are from Sam, “Lunch”/);
  await assert.rejects(mail(async () => 'none'), /browser/);
});

test('Songs, downloads, and copies in the words people use', () => {
  const target = (text) => parseCommand(text)?.map((step) => step.target ?? step.do).join();
  for (const [text, wanted] of [['play Thriller by Michael Jackson', 'music'], ['play the song Yesterday', 'music'], ['play lofi beats on YouTube', 'music'], ['tell me when my download is done', 'watch'], ['let me know when the download finishes', 'watch'], ['paste what I copied before that', 'earlier'], ['what did I copy earlier?', 'copies'], ['what’s on my calendar today?', 'calendar'], ['do I have any new emails?', 'mail'], ['check my email', 'mail']])
    assert.equal(target(text), wanted, text);
  for (const text of ['play chess', 'play Minecraft', 'play my workout playlist', 'play something by the Beatles', 'play it by ear', 'tell me when Sam replies', 'tell me when the build is done', 'what’s on Sam’s calendar?', 'reply to my last email', 'check my email from Sam']) assert.equal(parseCommand(text), null, text);
});

test('A wrong name is understood, and another assistant is asked about', () => {
  assert.deepEqual(otherName('Skydive, open Paint'), { text: 'open Paint', sure: true, stop: false });
  assert.equal(otherName('Hey computer what is the weather').sure, true);
  assert.deepEqual(otherName('Alexa, play some music'), { text: 'play some music', sure: false, stop: false });
  assert.equal(otherName('Alexa, stop').stop, true);
  for (const text of ['Computer science is hard', 'Google was better before', 'Dan, open the door', 'Siri is worse', 'open Paint', 'Alexa']) assert.equal(otherName(text), null, text);
});
