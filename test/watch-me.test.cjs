const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const test = require('node:test');

// The day on which these tests take place, whenever they run
test.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 31, 10) });

const { Skills } = require('../src/skills.cjs');
const { Recipes, valid } = require('../src/recipes.cjs');
const { WatchMe, guard, daysIn, dayMeant, writeDay, placeFor } = require('../src/watch-me.cjs');

// A Thursday
const NOW = new Date(2026, 11, 31, 10).getTime(), TODAY = '12/31/2026';
const control = (name, kind = 'button', more) => ({ name, hint: '', id: '', kind, x: 10, y: 10, width: 80, height: 20, near: [], inside: [], ...more });
const field = (name, more) => control(name, 'field', more), row = (name, list, more) => control(name, 'item', { row: { name, number: 1, cells: [name, 'Rome'] }, inside: [{ name: list, kind: 'list' }], ...more });

// Made-up events, in the format of the helper (native/Shown.cs).
function show(app, title = app) {
  const events = [{ what: 'start', n: 1 }], windows = { main: { id: '1', title, app, process: 5 } };
  let window = windows.main;
  const add = (event) => { events.push({ event: 'shown', n: events.length + 1, at: events.length * 900, window, ...event }); return own; };
  const own = {
    events,
    window: (id, title, app = window.app, more) => { window = { id, title, app, process: 5 }; return add({ what: 'window', why: 'front', ...more }); },
    title: (title) => { window = { ...window, title }; return add({ what: 'window', why: 'title' }); },
    click: (what, more) => add({ what: 'click', button: 'left', times: 1, held: [], x: 40, y: 20, sure: true, control: what, ...more }),
    type: (what, text, more) => add({ what: 'type', text, value: text, control: what, ...more }),
    keys: (keys, what = null, more) => add({ what: 'keys', keys: keys.split('+'), times: 1, control: what, ...more }),
    add,
  };
  add({ what: 'window', why: 'front' });
  return own;
}

function setup(t, more) {
  const folder = fs.mkdtempSync(path.join(tmpdir(), 'wormdive-shown-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'skills.json'), recipes = new Recipes(new Skills(file, valid));
  let now = NOW;
  const watchMe = new WatchMe({ recipes, now: () => now, ...more });
  return { file, recipes, watchMe, at: (time) => { now = time; }, saved: () => fs.readFileSync(file, 'utf8'), again: () => new Recipes(new Skills(file, valid)), learn: async (shown, name) => { const read = watchMe.read(shown.events); return { read, item: await watchMe.keep(shown.events, name) }; } };
}
const brief = (steps) => steps.map(({ do: what, target, text, keys, near, person }) => [what, target ?? person ?? keys?.join('+'), text ?? near].filter((part) => part !== undefined).join(' | '));

// A program for invoices, with a detour and a correction
const invoice = (name = 'Anna Smith', amount = '50', day = TODAY) => show('ledger', 'Invoices')
  .click(control('File', 'menu item')).click(control('Settings', 'menu item')).keys('Escape')
  .click(control('New invoice'))
  .click(field('Customer name *')).type(field('Customer name *'), 'Bob').keys('Tab').type(field('Amount'), amount)
  .click(field('Customer name *')).type(field('Customer name *'), name)
  .click(field('Invoice date')).type(field('Invoice date'), day).keys('Tab')
  .click(control('Paid', 'checkbox', { on: false }), { after: { on: true } }).click(control('Paid', 'checkbox', { on: true }), { after: { on: false } })
  .keys('ControlKey+S');

test('A form: detours go, and "again for Anna with tomorrow’s date" fills it in', async (t) => {
  const { watchMe, learn, again } = setup(t), { read, item } = await learn(invoice(), 'new invoice');
  assert.deepEqual(read.lines, ['Open Ledger.', 'Click “New invoice”.', 'Type “50” in “Amount”.', 'Type “Anna Smith” in “Customer name *”.', 'Type “12/31/2026” (today) in “Invoice date”.', 'Save.']);
  assert.deepEqual(read.values.map(({ name }) => name), ['amount', 'customer name', 'invoice date']);
  assert.match(read.missed, /left out 3 detours/);
  const filled = (words) => { const found = watchMe.asked(item.id, words); return found && [found.steps[3].text, found.steps[2].text, found.steps[4].text]; };
  assert.deepEqual(filled('Carla Jones with tomorrow’s date'), ['Carla Jones', '50', '01/01/2027']);
  assert.deepEqual(filled('ben and the amount 75'), ['Ben', '75', TODAY]);
  assert.deepEqual(filled('75 instead of 50'), ['Anna Smith', '75', TODAY]);
  assert.deepEqual(filled('invoice date next friday, for Zoe'), ['Zoe', '50', '01/01/2027']);
  assert.deepEqual(filled(''), ['Anna Smith', '50', TODAY]);
  for (const words of ['him', 'Carla unless it is late', 'Carla with the color red', 'Carla with 4 and 5', 'the amount lots']) assert.equal(filled(words), null, words);
  const recipes = again();
  const named = (said) => recipes.match(said)?.steps[3].text ?? null;
  assert.equal(recipes.list()[0].name, 'new invoice');
  for (const said of ['new invoice for Carla', 'Do the new invoice for Carla', 'please do a new invoice again, for Carla', 'run new invoice with customer name Carla', 'new invoise for Carla', 'new invoice task for Carla, please']) assert.equal(named(said), 'Carla', said);
  for (const said of ['do not do the new invoice', 'what is a new invoice', 'new invoice template in Word', 'open the new invoice', 'the new invoice is wrong', 'new invoice for him', 'invoice for Carla']) assert.equal(named(said), null, said);
});

test('A day that was today is today again', async (t) => {
  const { watchMe, learn, at } = setup(t), { item } = await learn(invoice(), 'new invoice');
  at(new Date(2027, 0, 5, 9).getTime());
  assert.equal(watchMe.asked(item.id, '').steps[4].text, '01/05/2027');
  assert.equal(watchMe.values(item.id)[2].text, '01/05/2027');
  assert.equal(watchMe.again(item.id, ['50', 'Bob', 'tomorrow']).steps[4].text, '01/06/2027');
  assert.equal(watchMe.again(item.id, ['50', 'Bob', 'no idea']), null);
});

test('A chat: the wrong chat goes, the name is in the message too, and sending asks', async (t) => {
  const chat = (name) => control(name, 'item', { inside: [{ name: 'Chats', kind: 'list' }] }), shown = show('chatter', 'Chatter')
    .click(chat('Ben')).title('Ben').click(chat('Anna')).title('Anna')
    .click(field('', { hint: 'Message @Anna' })).type(field('', { hint: 'Message @Anna' }), 'Hi Anna, lunch on 31.12.2026?').keys('Return', field('', { hint: 'Message @Anna' }));
  const { learn, again } = setup(t), { read } = await learn(shown, 'lunch message');
  assert.deepEqual(read.lines, ['Open Chatter.', 'Click “Anna”.', 'Send “Hi Anna, lunch on 31.12.2026?” to “Anna”. I ask first.']);
  const steps = again().match('lunch message for carla with tomorrow’s date').steps;
  assert.deepEqual(steps.slice(1).map(({ ask, ...step }) => step), [{ do: 'click', target: 'Carla' }, { do: 'send', text: 'Hi Carla, lunch on 01.01.2027?', person: 'Carla' }]);
  assert.match(steps[2].ask, /send/);
  assert.equal(again().match('do lunch message for Carla saying see you at five, and bring Ben').steps[2].text, 'See you at five, and bring Ben');
  const many = again().match('do lunch message for Carla, Ben and Zoe').steps;
  assert.deepEqual(many.filter((step) => step.do === 'send').map(({ person }) => person), ['Carla', 'Ben', 'Zoe']);
  assert.ok(many.filter((step) => step.do === 'send').every(({ ask }) => ask));
});

test('A browser: the address, a page that was the wrong one, and what was ordered', async (t) => {
  const bar = field('Address and search bar'), page = [{ name: 'Shop', kind: 'document' }];
  const shown = show('chrome', 'New Tab - Google Chrome').keys('ControlKey+L').type(bar, 'shop.example', { value: 'shop.example/offers' }).keys('Return', bar).title('Shop - Google Chrome')
    .click(control('Help', 'link', { inside: page })).title('Help - Google Chrome').click(control('Shipping', 'link', { inside: page })).title('Shipping - Google Chrome').keys('Menu+Left').title('Help - Google Chrome').click(control('Back', 'button')).title('Shop - Google Chrome')
    .type(field('Search products', { inside: page }), 'green tea').keys('Return', field('Search products', { inside: page }))
    .click(control('Size', 'dropdown', { inside: page })).click(control('500 g', 'option')).click(control('Buy now', 'button', { inside: page }));
  const { learn, again } = setup(t), { read } = await learn(shown, 'order tea');
  assert.deepEqual(read.lines, ['Open the page shop.example.', 'Type “green tea” in “Search products”.', 'Press Enter.', 'Choose “500 g” in “Size”.', 'Click “Buy now”. I ask first.']);
  const { steps } = again().match('order tea but with black tea instead of green tea');
  assert.equal(steps[1].text, 'black tea');
  assert.match(steps[4].ask, /pay/);
  assert.equal(again().match('order tea with size 1 kg').steps[3].text, '1 kg');
});

test('A table: the same for each row is one round, and several can be named', async (t) => {
  const shown = show('sheets', 'Book');
  for (const [name, hours] of [['Anna', '8'], ['Ben', '6'], ['Carla', '7']]) shown.click(row(name, 'People')).type(field('Hours'), hours).click(control('Save'));
  const { learn, again } = setup(t), { read } = await learn(shown, 'enter hours');
  assert.deepEqual(read.lines, ['Open Sheets.', 'Click “Anna”.', 'Type “8” in “Hours”.', 'Click “Save”.']);
  assert.match(read.missed, /3 times/);
  assert.deepEqual(read.values, [{ name: 'person', text: 'Anna' }, { name: 'hours', text: '8' }]);
  assert.deepEqual(brief(again().match('enter hours for Dan and Eve').steps).filter((step) => /click \| [DE]|open/.test(step)), ['open_app | sheets', 'click | Dan', 'click | Eve']);
  assert.equal(again().match('enter hours for Dan with 5 hours').steps[2].text, '5');
  assert.equal(again().match('enter hours for Dan with hours 5').steps[2].text, '5');
  assert.deepEqual(again().match('enter hours for Dan and Eve with 5 and 6').steps.filter((step) => step.do === 'type').map(({ text }) => text), ['5', '6']);
});

test('Files and two apps: an entry, its row, a dialog, copying, and a second app', async (t) => {
  const open = [{ name: 'Save as', kind: 'window' }], shown = show('explorer', 'Reports')
    .click(row('Report 2026-12-31.xlsx', 'Items View'), { times: 2 }).window('2', 'Report 2026-12-31 - Excel', 'excel', { opened: true })
    .click(control('B7', 'item', { inside: [{ name: 'Grid', kind: 'group' }] })).keys('ControlKey+C')
    .window('', '', 'explorer').click(control('Notes', 'button')).window('3', 'Untitled', 'writer')
    .click(control('Text editor', 'document')).keys('ControlKey+V', control('Text editor', 'document')).type(control('Text editor', 'document'), 'Total', { pasted: true, value: undefined })
    .click(control('Export')).click(control('Options', 'button', { inside: open })).click(control('Cancel', 'button', { inside: open }))
    .keys('ControlKey+ShiftKey+S').type(field('File name:', { inside: open }), 'Summary Anna.docx').click(control('Save', 'button', { inside: open }));
  const { learn, again } = setup(t), { read } = await learn(shown, 'monthly summary');
  assert.deepEqual(read.lines, ['Open File Explorer.', 'Double-click “Report 2026-12-31.xlsx”.', 'Click “B7”.', 'Press Ctrl+C.', 'Open Writer.', 'Press Ctrl+V.', 'Press Ctrl+Shift+S.', 'Type “Summary Anna.docx” in “File name:”.', 'Click “Save”.']);
  const { steps } = again().match('do the monthly summary with yesterday’s date');
  assert.equal(steps[1].target, 'Report 2026-12-30.xlsx');
  assert.equal(again().match('monthly summary with file name Summary Ben').steps[7].text, 'Summary Ben.docx');
});

test('Undo, a double correction, sliders, switches, and dragging in a settings or drawing app', async (t) => {
  const canvas = control('', 'custom', { id: '' }), look = { width: 28, height: 28, step: 2, x: 28, y: 28, data: 'AAAA' }, place = { x: 0.5, y: 0.5, window: { width: 1600, height: 900 }, look };
  const shown = show('painter', 'Picture')
    .click(control('Brush')).click(control('Eraser')).keys('ControlKey+Z').click(control('Grid', 'checkbox', { on: false }), { after: { on: true } })
    .add({ what: 'drag', button: 'left', held: [], from: { x: 1, y: 1, control: control('Opacity', 'slider', { min: 0, max: 200 }) }, to: { x: 9, y: 1, control: null }, after: { value: 50 } })
    .click(canvas, { place }).add({ what: 'drag', button: 'left', held: [], from: { x: 1, y: 1, control: control('Layer 1', 'item') }, to: { x: 1, y: 90, control: control('Group', 'item') } });
  const { watchMe, learn } = setup(t), { read, item } = await learn(shown, 'prepare picture');
  assert.deepEqual(read.lines, ['Open Painter.', 'Click “Brush”.', 'Turn “Grid” on.', 'Set “Opacity” to 25%.', 'Click the same place as now, known by a small picture of it.', 'Drag “Layer 1” onto “Group”.']);
  assert.deepEqual(watchMe.asked(item.id, '').steps[4], { do: 'hand', action: 'click', ...place, button: 'left', count: 1 });
});

test('Secrets never get past the first look: fields, cards, codes, keys, and PINs on buttons', async (t) => {
  const pad = (shown, digits) => { for (const digit of digits) shown.click(control(digit)); return shown; };
  const shown = show('bank', 'Login').type(field('User'), 'anna.s').keys('Tab').add({ what: 'secret', control: field('Password', { secret: true }) }).keys('Return', field('Password', { secret: true }));
  pad(shown, '4711').click(control('OK')).type(field('Card'), '4111 1111 1111 1111').type(field('Note'), 'sk-abcdefghijk123').type(field('', { near: [{ name: 'Enter the verification code', kind: 'text', side: 'right' }] }), '482913')
    .type(field('Security code'), '123').type(field('Memo'), 'my password is hunter2').type(field('Amount'), '1500');
  for (const digit of '9082') shown.type(field('', { x: 200 + Number(digit) }), digit).keys('Tab');
  const asked = [], { watchMe, learn, saved } = setup(t, { ai: async (question) => { asked.push(JSON.stringify(question)); return '{}'; } }), { read, item } = await learn(shown, 'pay rent');
  const all = JSON.stringify(read) + saved() + asked.join() + JSON.stringify(guard(shown.events).events) + watchMe.note(item.id);
  for (const secret of ['4711', '4111', 'sk-abc', '482913', '"123"', 'hunter2', '9082']) assert.ok(!all.includes(secret), secret);
  assert.ok(all.includes('1500') && read.values.some(({ text }) => text === 'anna.s'));
  assert.match(read.missed, /enter it yourself/);
  assert.ok(watchMe.asked(item.id, '').steps.filter((step) => step.do === 'yours').length >= 6);
  assert.equal(watchMe.asked(item.id, 'user 4111 1111 1111 1111'), null);
});

test('What could not be read is asked for, and can be said', async (t) => {
  const { watchMe, learn } = setup(t), { read, item } = await learn(show('editor', 'Trip').click(field('Town')).type(field('Town'), null, { unread: true, value: undefined }).click(control('Search')), 'find trip');
  assert.match(read.lines[2], /wait for you to enter what I could not read in “Town”/i);
  assert.deepEqual(read.values, [{ name: 'town', text: '' }]);
  assert.deepEqual(watchMe.asked(item.id, '').steps[2], { do: 'yours', target: 'Town' });
  assert.deepEqual(watchMe.asked(item.id, 'Oslo').steps[2], { do: 'type', target: 'Town', replace: true, text: 'Oslo' });
  assert.deepEqual(watchMe.again(item.id, ['Oslo']).steps[2].text, 'Oslo');
});

test('Private windows are left out, and an app or page that only has such a word is not', (t) => {
  const { watchMe } = setup(t), mixed = (title, open) => { const shown = show('msedge', 'News - Microsoft Edge').click(control('Sports', 'link')); open?.(shown); return shown.window('2', title, 'msedge', { opened: true }).click(control('Hidden thing', 'link')).window('1', 'News - Microsoft Edge', 'msedge'); };
  for (const shown of [mixed('Bank - [InPrivate] - Microsoft Edge'), mixed('New Incognito Tab'), mixed('Bank - Google Chrome (Incognito)'), mixed('Bank', (shown) => shown.keys('ControlKey+ShiftKey+N')), mixed('Bank', (shown) => shown.click(control('New private window', 'menu item')))]) {
    const read = watchMe.read(shown.events);
    assert.ok(!JSON.stringify(read).includes('Hidden thing') && /private windows/.test(read.missed), shown.events.at(-3).window.title);
  }
  const read = watchMe.read(mixed('Private lessons in Rome - Microsoft Edge').events);
  assert.ok(JSON.stringify(read.lines).includes('Hidden thing'));
});

test('Nothing is kept or asked before the steps were shown, and only labels go to the AI', async (t) => {
  const asked = [], { watchMe, saved } = setup(t, { means: (text) => text === 'mute', ai: async (question) => { asked.push(question.text); return 'Here: {"0":"Supplier","1":"due date","2":"<b>"}'; } });
  const cell = (name) => control(name, 'field'), { events } = show('calc', 'Sheet').type(cell('A1'), 'Anna Smith').type(cell('B1'), '2027-02-01').type(cell('C1'), 'Oslo');
  await assert.rejects(watchMe.keep(events, 'add row'), /not shown/);
  const read = watchMe.read(events);
  assert.equal(asked.length, 0);
  assert.throws(saved);
  await assert.rejects(watchMe.keep(events, 'mute'), /already means/);
  await assert.rejects(watchMe.keep(events, 'password is hunter2'), /passwords/);
  const { id } = await watchMe.keep(events, 'add row');
  assert.equal(read.lines.length, 4);
  assert.equal(asked.length, 1);
  assert.ok(!/Anna|2027|Oslo/.test(asked[0]));
  assert.deepEqual(watchMe.values(id).map(({ name }) => name), ['supplier', 'due date', 'name']);
});

test('Shown twice, what stayed the same is no blank, and the version before can be taken back', async (t) => {
  const { watchMe, learn, recipes } = setup(t), task = (name, town) => show('crm', 'People').type(field('Name'), name).type(field('Office'), town).click(control('Add'));
  const first = (await learn(task('Anna', 'Oslo'), 'add person')).item, second = (await learn(task('Ben', 'Oslo'), 'add person')).item;
  assert.equal(first.id, second.id);
  assert.deepEqual(watchMe.values(first.id), [{ name: 'name', text: 'Ben' }]);
  assert.equal(recipes.list()[0].earlier, 1);
  recipes.skills.back(first.id);
  assert.equal(watchMe.values(first.id).length, 2);
});

test('It lives with the other recipes: hints, failures, damaged files, and a name with a blank in it', async (t) => {
  const { watchMe, learn, recipes, file, again, saved } = setup(t), { item } = await learn(invoice(), 'invoice for Anna Smith');
  assert.equal(recipes.match('invoice for Ben').steps[3].text, 'Ben');
  assert.match(recipes.hint('write the invoice for somebody in Ledger'), /\{customer name\}/);
  assert.ok(!recipes.hint('write the invoice for somebody in Ledger').includes('Anna Smith”: [{"do":"open_app","target":"ledger","new":false},{"do":"click","target":"New invoice","kind":"button"},{"do":"type","target":"Amount","text":"50"'));
  await recipes.learn({ request: 'invoice for Anna Smith', done: [{ step: { do: 'open_app', target: 'ledger' } }] });
  assert.equal(recipes.match('invoice for Ben').steps.length, 6, 'What the AI did never replaces what the user showed');
  for (let i = 0; i < 2; i++) await recipes.result({ id: item.id, names: [] }, false);
  assert.equal(recipes.match('invoice for Ben')?.id === item.id, false);
  assert.match(watchMe.note(item.id), /\{amount\}/);
  const [kept, ...rest] = JSON.parse(saved()), broken = [(one) => { one.steps[0].do = 'format_disk'; }, (one) => { one.watched.holes[0].step = 99; }, (one) => { one.watched.asks = [{ step: 0, kind: 'nothing' }]; }, (one) => { one.watched = {}; }];
  for (const change of broken) { const copy = structuredClone(kept); change(copy); fs.writeFileSync(file, JSON.stringify([copy])); assert.deepEqual(again().list(), []); }
  recipes.skills.remove(item.id);
  assert.equal(recipes.list().length, rest.length);
});

test('What cannot be done again is said, and then the AI does it', async (t) => {
  const { watchMe, learn, recipes } = setup(t), { read, item } = await learn(show('files', 'Photos').click(row('a.jpg', 'Photos')).click(row('b.jpg', 'Photos'), { held: ['ControlKey'] }).keys('Delete', row('b.jpg', 'Photos')), 'clean photos');
  assert.match(read.missed, /could not learn clicking with Ctrl held down/);
  assert.match(read.missed, /ask before I delete/);
  assert.equal(item.ready, false);
  assert.equal(recipes.match('do clean photos'), null);
  assert.equal(watchMe.asked(item.id, ''), null);
  assert.match(watchMe.note(item.id), /clean photos/);
  assert.equal(watchMe.read(show('files').events), null);
});

test('Days as people say and write them', () => {
  const day = (said, format) => { const time = dayMeant(said, NOW, format); return time === null ? null : writeDay(time, 'YYYY-MM-DD'); };
  for (const [said, wanted] of Object.entries({ today: '2026-12-31', 'tomorrow’s date': '2027-01-01', 'the date of tomorrow': '2027-01-01', 'next Friday': '2027-01-01', thursday: '2027-01-07', 'last Monday': '2026-12-28', 'in two weeks': '2027-01-14', 'the 5th': '2027-01-05', 'May 3, 2027': '2027-05-03', '3rd of May 2027': '2027-05-03', '2027-02-03': '2027-02-03', 'the end of the month': '2026-12-31', '3 days ago': '2026-12-28' })) assert.equal(day(said), wanted, said);
  assert.equal(day('5/6/2027', 'DD/MM/YYYY'), '2027-06-05');
  assert.equal(day('5/6/2027', 'M/D/YYYY'), '2027-05-06');
  for (const said of ['Anna', 'May', 'a day', '32/13/2026', 'the 40th', 'monday meeting', '12']) assert.equal(day(said), null, said);
  assert.deepEqual(daysIn('From 31 December 2026 to Jan 2, 2027', NOW).map(({ time, format }) => writeDay(time, format)), ['31 December 2026', 'Jan 2, 2027']);
});

test('A place without a name is looked at on the right screen, and never in a private window', async (t) => {
  const asked = [], native = { request: async (what, input) => { asked.push([what, input]); return what === 'findWindows' ? [{ handle: '1', area: { x: 1000, y: 0, width: 500, height: 400 } }] : { data: 'x' }; } };
  const { watchMe } = setup(t, { place: placeFor(native, () => [{ id: 'a', bounds: { x: 0, y: 0, width: 1000, height: 1000 } }, { id: 'b', bounds: { x: 1000, y: 0, width: 1001, height: 1001 } }]) });
  const shown = show('painter').click(control('', 'custom'), { x: 1250, y: 100 }), event = shown.events.at(-1);
  await watchMe.see(event);
  assert.deepEqual([event.place.x, event.place.y, asked[1]], [0.5, 0.25, ['look', { display: 'b', x: 250, y: 100 }]]);
  assert.equal(watchMe.see(show('chrome', 'Bank - Google Chrome (Incognito)').click(control('', 'custom')).events.at(-1)), null);
  assert.equal(watchMe.see(show('painter').click(control('Brush')).events.at(-1)), null);
});
