const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseCommand } = require('../src/local-commands.cjs');
const { quiet, needsName } = require('../src/pc-words.cjs');
const { Pc } = require('../src/pc.cjs');

const step = (text) => { const steps = parseCommand(text); return steps?.length === 1 && steps[0].do === 'pc' ? [steps[0].target, steps[0].text, steps[0].onto, steps[0].amount].filter((part) => part !== undefined).join(' | ') : steps && 'other'; };
const job = (id, name, more) => ({ id, name, mine: true, status: 0, said: '', pages: 2, printed: 0, minutes: 1, ...more });
const printer = (name, more) => ({ name, answers: true, port: 'USB001', driver: name + ' driver', status: 0, offline: false, jobs: [], ...more });
const PDF = printer('Microsoft Print to PDF', { port: 'PORTPROMPT:', driver: 'Microsoft Print To PDF' });

// A stand-in for Windows with these printers. Nothing here reaches a real one.
function desk(printers, { standard = printers[0]?.name ?? null, managed = false, service = true, way = 'pdf', pages = 3, yes = true, files = [], stays = false, appPrints = true } = {}) {
  const sent = [], asked = [], folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-printers-'));
  for (const file of files) { fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true }); fs.writeFileSync(path.join(folder, file), 'x'); }
  let going = 2;
  const native = { request: async (method, { act, ...more }) => {
    if (method === 'findFiles') {
      const all = more.roots.flatMap((root) => fs.existsSync(root) ? fs.readdirSync(root).map((name) => path.join(root, name)) : []);
      return { files: all.filter((file) => more.words.every((word) => path.basename(file).toLowerCase().includes(word))).map((file) => ({ path: file })), complete: true };
    }
    assert.equal(method, 'machine');
    if (act === 'printers') return structuredClone({ service, standard, managed, printers });
    if (act === 'printable') return { way, pages: way === 'pdf' ? pages : 0 };
    sent.push({ act, ...more });
    if (act === 'default printer') { standard = more.name; return { standard }; }
    if (act === 'cancel prints') { const one = printers.find(({ name }) => name === more.name); if (!stays) one.jobs = one.jobs.filter(({ id }) => !more.ids.includes(id)); return { gone: more.ids.length, refused: 0 }; }
    if (act === 'print') { if (way.startsWith('app')) { if (appPrints) printers.find(({ name }) => name === more.name).jobs.push(job(99, 'from the app')); return { going: false, pages: 0, app: true }; } return { going: true, pages: 1, app: false }; }
    if (act === 'printing') return { going: --going > 0, pages: 3, app: false };
    throw new Error('Unexpected: ' + act);
  } };
  const pc = new Pc({ native, folder: (name) => path.join(folder, name) });
  const ask = async (question, must) => { asked.push([question, must]); return yes; };
  const go = async (target, more) => { const waiting = pc.do({ do: 'pc', target, ...more }, ask); pc.printing.wait = async () => {}; return waiting; };
  return { go, sent, asked, done: () => fs.rmSync(folder, { recursive: true, force: true }) };
}

test('Requests about printers need no AI, however they are put', () => {
  const cases = {
    printers: ['which printers do I have?', 'what printers are connected to my PC', 'show my printers', 'list all the printers', 'do I have a printer', 'What is my default printer?', 'which printer is the default one', 'how many printers are there', 'which printer do I use by default'],
    'print queue': ['what’s in the print queue?', 'show me the printer queue', 'what is waiting to be printed', 'is anything still waiting to print?', 'are there any print jobs in the print queue', 'which documents are waiting to be printed?', 'what are my print jobs', 'list my print jobs', 'what is being printed right now', 'check the print queue'],
    'printer problem': ['why is my printer not printing?', 'why isn’t my printer working', 'why won’t the printer print', 'why does it not print?', 'why doesn’t my printer print anything', 'why can’t I print', 'why is nothing printing', 'what’s wrong with my printer?', 'my printer isn’t printing', 'my printer does not work', 'the printer stopped printing', 'is my printer offline?', 'is the printer out of paper', 'check my printer', 'why is the printer offline', 'nothing comes out of the printer'],
    'cancel prints | all': ['clear the print queue', 'cancel all print jobs', 'delete everything in the print queue', 'empty the printer queue', 'cancel my print jobs', 'remove all the old print jobs', 'stop all printing', 'get rid of the print jobs', 'purge the print spooler', 'cancel everything in the printer', 'delete the documents in the print queue'],
    'cancel prints | stuck': ['clear the stuck print job', 'delete stuck print jobs', 'remove the stuck documents from the print queue', 'cancel the hanging print job'],
    'cancel prints': ['cancel the print job', 'stop printing', 'stop the printer', 'cancel printing', 'cancel my last print job', 'abort the print job', 'cancel the print'],
    'cancel prints | report.pdf': ['stop printing report.pdf'],
    'default printer | brother': ['make the Brother my default printer', 'set the Brother printer as default', 'change my default printer to the Brother', 'set my default printer to Brother', 'always print on the Brother'],
    'default printer | hp laserjet 200': ['use the HP LaserJet 200 as my default printer'],
    'print | report.pdf': ['print report.pdf', 'print the file report.pdf', 'print out my report.pdf', 'print the document called report.pdf', 'print report dot pdf'],
    'print | report.pdf in downloads': ['print report.pdf from my downloads', 'print the report.pdf in the downloads folder'],
    'print | tax form in documents': ['print the tax form from my documents'],
    'print | report.pdf | Brother': ['print report.pdf on the Brother', 'print report.pdf with the Brother printer'],
    'print | report.pdf | 3': ['print 3 copies of report.pdf', 'print three copies of the file report.pdf', 'print report.pdf three times', 'print report.pdf in 3 copies'],
    'print | C:\\My files\\a b.docx': ['print C:\\My files\\a b.docx'],
  };
  const wrong = [];
  for (const [wanted, texts] of Object.entries(cases)) for (const text of texts) if (step(text) !== wanted) wrong.push([text, step(text), wanted]);
  assert.deepEqual(wrong, []);
  assert.equal(parseCommand('what is my default printer')[0].act, 'default');
});

test('Look-alikes keep their meaning', () => {
  for (const text of ['print', 'print this', 'print it', 'print this page']) assert.deepEqual(parseCommand(text), [{ do: 'press', keys: ['ControlKey', 'P'] }], text);
  const taken = ['print hello world in python', 'print two per page and staple them', 'print only page three', 'print page 2 of report.pdf', 'print the first page of report.pdf', 'print a.pdf and b.pdf', 'print all the PDFs in my downloads', 'print report.pdf double sided', 'print report.pdf in black and white', 'print it tomorrow', 'print money',
    'why won’t my printer print in color', 'why is my wifi not working', 'why doesn’t it work', 'why can’t I work today', 'how do I print double sided', 'which printer should I get', 'which printer is the best one', 'what is a print queue', 'my printer is out of ink', 'buy printer ink', 'add a printer', 'remove the printer', 'clean the printer',
    'make Chrome my default browser', 'set Brother as default', 'make it my default printer', 'make this my default printer', 'cancel my print subscription', 'stop the music queue', 'clear the queue', 'delete the print button', 'stop printing money', 'cancel the order for the printer', 'open Word and print report.docx', 'in Photoshop, print photo.png', 'don’t print report.pdf', 'print when it is done',
    'is my paper ready', 'why is the paper not printed in the magazine', 'print this file', 'print the document', 'print the ticket', 'print these pages', 'print one copy', 'print out this letter', 'print on canvas', 'print photos from my phone', 'print everything in my documents'].filter((text) => /^(?:printers?|print queue|printer problem|default printer|cancel prints|print)(?: \||$)/.test(step(text) ?? ''));
  assert.deepEqual(taken, []);
  assert.equal(step('open printer settings'), 'settings | printers');
});

test('Questions run next to a task, and everything that changes something does not', () => {
  for (const text of ['which printers do I have', 'what is in the print queue', 'why is my printer not printing']) { assert.ok(quiet(parseCommand(text)), text); assert.ok(needsName(parseCommand(text)), text); }
  for (const text of ['clear the print queue', 'print report.pdf', 'make the Brother my default printer']) assert.ok(!quiet(parseCommand(text)), text);
});

test('Printers, the default one, and the queue are told', async () => {
  const office = printer('Brother HL', { offline: true, jobs: [job(1, 'Letter', { minutes: 25 }), job(2, 'Map', { status: 0x1, pages: 0, minutes: 0 })] });
  const { go, sent, asked, done } = desk([office, PDF], { managed: true });
  assert.equal(await go('printers'), 'You have 1 printer: Brother HL, which is offline. Microsoft Print to PDF only saves or sends files. The default is Brother HL.');
  assert.equal(await go('printers', { act: 'default' }), 'Your default printer is Brother HL. Windows changes it to the one you used last.');
  assert.match(await go('print queue'), /^2 documents are on Brother HL: “Letter” \(2 pages, since 25 minutes\), “Map” \(paused\)\. It is offline\./);
  assert.equal(await go('print queue', { text: 'pdf' }), 'Nothing is waiting to be printed on Microsoft Print to PDF.');
  await assert.rejects(go('print queue', { text: 'kitchen' }), /not clear which printer.*Brother HL/);
  assert.deepEqual([sent, asked], [[], []]);
  done();
  const none = desk([]);
  assert.match(await none.go('printers'), /^No printer is set up/);
  none.done();
});

test('It says why nothing prints', async () => {
  const why = async (printers, more, fields) => { const one = desk(printers, more); try { return await one.go('printer problem', fields); } finally { one.done(); } };
  assert.match(await why([printer('Brother', { offline: true, jobs: [job(1, 'a')] })]), /^Brother is offline\. Check that it is on and connected.* 1 document is waiting for it\.$/);
  assert.match(await why([printer('Brother', { status: 0x1 })]), /is paused/);
  assert.match(await why([printer('Brother', { jobs: [job(1, 'a', { status: 0x40 })] })]), /is out of paper\. Put paper in/);
  assert.match(await why([printer('Brother', { status: 0x8 | 0x400000 })]), /has a paper jam and has a door open/);
  assert.match(await why([printer('Brother', { status: 0x2 | 0x10 })]), /^Brother is out of paper\. Put paper in\./);
  assert.match(await why([printer('Brother', { status: 0x2 })]), /reports an error/);
  assert.match(await why([printer('Brother', { jobs: [job(1, 'a', { status: 0x1 })] })]), /“a” is paused in its queue/);
  assert.match(await why([printer('Brother', { jobs: [job(1, 'a', { minutes: 40 })] })]), /has been waiting for 40 minutes.*clear the print queue/);
  assert.match(await why([printer('Brother', { jobs: [job(1, 'a', { status: 0x10 })] })]), /is printing now/);
  assert.match(await why([printer('Brother', { answers: false })]), /does not answer/);
  // Where something waits counts more than the default one.
  assert.match(await why([printer('Brother'), printer('Canon', { offline: true, jobs: [job(1, 'a')] })]), /^Canon is offline/);
  // What everybody runs into: the default is no printer at all.
  assert.match(await why([PDF, printer('Brother')]), /^Brother reports no problem\. Nothing is waiting for it\. Your default printer is Microsoft Print to PDF, which only saves files/);
  assert.match(await why([PDF]), /no printer for paper/);
  await assert.rejects(why([], { service: false }), /Print Spooler, is not running/);
});

test('Another printer becomes the default only when it is clear which', async () => {
  const { go, sent, done } = desk([printer('Brother HL-2350'), printer('Brother MFC 9000 color wide'), printer('Canon TS5000'), PDF]);
  await assert.rejects(go('default printer', { text: 'brother' }), /not clear/);
  assert.equal(await go('default printer', { text: 'canon' }), 'Canon TS5000 is now your default printer.');
  assert.match(await go('default printer', { text: 'the Canon printer' }), /is already/);
  assert.deepEqual(sent, [{ act: 'default printer', name: 'Canon TS5000' }]);
  done();
  const two = desk([printer('Brother'), printer('Canon'), PDF]);
  assert.equal(await two.go('default printer', { text: 'other' }), 'Canon is now your default printer.');
  two.done();
});

test('Documents are only cancelled after a yes, and only those that were named', async () => {
  const printers = () => [printer('Brother', { jobs: [job(1, 'Letter', { minutes: 30 }), job(2, 'Tax form'), job(3, 'Secret', { mine: false })] })];
  const no = desk(printers(), { yes: false });
  await assert.rejects(no.go('cancel prints', { text: 'all' }), (error) => error.declined);
  assert.deepEqual(no.asked, [['Cancel printing these 2 documents: “Letter” and “Tax form” on Brother?', true]]);
  assert.deepEqual(no.sent, []);
  no.done();
  for (const [text, ids] of [['all', [1, 2]], ['stuck', [1]], ['tax form', [2]]]) {
    const one = desk(printers());
    assert.match(await one.go('cancel prints', { text }), /^Cancelled/);
    assert.deepEqual(one.sent, [{ act: 'cancel prints', name: 'Brother', ids }], text);
    one.done();
  }
  const open = desk(printers(), { stays: true });
  assert.match(await open.go('cancel prints'), /^2 documents are waiting: .* Say which one/);
  assert.match(await open.go('cancel prints', { text: 'recipe' }), /^No document called “recipe”/);
  assert.deepEqual([open.asked, open.sent], [[], []]);
  assert.match(await open.go('cancel prints', { text: 'letter' }), /still removing 1 document/);
  open.done();
  const empty = desk([printer('Brother')]);
  assert.equal(await empty.go('cancel prints', { text: 'all' }), 'Nothing is waiting to be printed.');
  assert.deepEqual(empty.asked, []);
  empty.done();
});

test('A file is printed only after a yes that names it, its pages, and the printer', async () => {
  const files = ['downloads/Report.pdf', 'documents/Tax form 2026.pdf', 'documents/Tax form 2025.pdf', 'desktop/notes.txt'];
  const no = desk([printer('Brother')], { files, yes: false });
  await assert.rejects(no.go('print', { text: 'report.pdf', amount: 2 }), (error) => error.declined);
  assert.deepEqual(no.asked, [['Print 2 copies of “report.pdf” (3 pages each) on Brother?', true]]);
  assert.deepEqual(no.sent, []);
  await assert.rejects(no.go('print', { text: 'tax form' }), /Several files fit/);
  await assert.rejects(no.go('print', { text: 'recipe.pdf in downloads' }), /No file called “recipe\.pdf” was found in downloads/);
  await assert.rejects(no.go('print', { text: '\\\\server\\a.pdf' }), /on this PC/);
  await assert.rejects(no.go('print', { text: 'C:\\does not exist.pdf' }), /not found/);
  assert.equal(no.asked.length, 1);
  no.done();
  const yes = desk([printer('Brother', { offline: true }), printer('Canon')], { files });
  assert.match(await yes.go('print', { text: 'tax form 2026' }), /^Sent “Tax form 2026\.pdf” to Brother\. It is offline, so it prints later/);
  assert.match(yes.asked[0][0], /It is offline, so this may have to wait/);
  assert.match(await yes.go('print', { text: 'report.pdf', onto: 'canon' }), /to Canon\.$/);
  assert.deepEqual(yes.sent.filter(({ act }) => act === 'print').map(({ name, copies }) => [name, copies]), [['Brother', 1], ['Canon', 1]]);
  yes.done();
});

test('A file that only its app can print is looked for in the queue', async () => {
  const files = ['desktop/letter.docx'], run = async (more, fields) => { const one = desk([printer('Brother'), printer('Canon')], { files, way: 'app', ...more }); try { return await one.go('print', { text: 'letter.docx', ...fields }); } finally { one.done(); } };
  assert.equal(await run(), 'Sent “letter.docx” to Brother.');
  assert.match(await run({ appPrints: false }), /nothing was seen in the queue/);
  await assert.rejects(run({}, { amount: 2 }), /one copy at a time/);
  await assert.rejects(run({ way: 'app default' }, { onto: 'canon' }), /only on the default printer/);
  await assert.rejects(run({ way: null }), /No app on this PC/);
  const pdf = desk([PDF], { files: ['desktop/a.pdf'] });
  await pdf.go('print', { text: 'a.pdf' });
  assert.match(pdf.asked[0][0], /uses no paper/);
  pdf.done();
});
