const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Watcher } = require('../src/watcher.cjs');
const { WebPages } = require('../src/web-pages.cjs');
const { desktopTools, special, SIDE_TOOLS } = require('../src/protocol.cjs');
const { parseCommand } = require('../src/local-commands.cjs');
const { quiet } = require('../src/pc-words.cjs');

// screen: windows by their number, the first one in front.
function setup(screen, more = {}) {
  const told = [], asked = [], clock = { time: 1_000_000 }, choice = { diary: false, minutes: 30, skip: '', away: false };
  const watcher = new Watcher({
    peek: async (what) => { asked.push(what); const id = what.window ?? Object.keys(screen)[0], found = screen[id]; return found ? { window: id, process: 1, app: 'app', full: found.title, stuck: false, page: true, ...found, text: what.text ? found.text ?? '' : '' } : { gone: true }; },
    find: async (query) => Object.entries(screen).filter(([, { title }]) => title.toLowerCase().includes(query.toLowerCase())).map(([handle]) => ({ handle })),
    tell: (text) => told.push(text), diary: () => choice.diary, minutes: () => choice.minutes, skip: () => choice.skip, away: () => choice.away, turn: (on) => { choice.diary = on; if (!on) watcher.forget(); }, now: () => clock.time, pause: 1, ...more,
  });
  // The tests make it look by themselves.
  watcher.start = () => {};
  const pass = async (ms = 9000) => { clock.time += ms; await watcher.tick(); };
  return { watcher, told, asked, clock, choice, pass, screen };
}

test('It tells once when words appear, also in a window behind others', async () => {
  const { watcher, told, pass, screen } = setup({ 1: { title: 'Mail', text: 'Inbox' }, 2: { title: 'Studio', text: 'Uploading 40%' } });
  assert.equal((await watcher.add({ until: 'appears', text: 'Done', window: 'studio', say: 'Your upload is done.' })).watching, true);
  screen[2].text = 'Upload abandoned';
  await pass();
  assert.deepEqual(told, []);
  screen[2].text = 'Upload  done.';
  await pass(); await pass();
  assert.deepEqual(told, ['Your upload is done.']);
  assert.equal(watcher.active, false);
});

test('Words that are there already, missing words, and pictures without words are said at once', async () => {
  const { watcher } = setup({ 1: { title: 'Page', text: 'In stock' }, 2: { title: 'Game', text: '' } });
  assert.equal((await watcher.add({ until: 'appears', text: 'in stock', say: 'x' })).already, true);
  assert.equal((await watcher.add({ until: 'disappears', text: 'Sold out', say: 'x' })).already, true);
  await assert.rejects(watcher.add({ until: 'changes', window: 'game', say: 'x' }), /without readable words/);
  await assert.rejects(watcher.add({ until: 'appears', say: 'x' }), /Give the words/);
  await assert.rejects(watcher.add({ until: 'closes', window: 'nothing', say: 'x' }), /No open window/);
  assert.equal(watcher.watches.length, 0);
});

test('A moment without words, a clock, and another tab are not taken for the news', async () => {
  const { watcher, told, pass, screen } = setup({ 1: { title: 'Queue', app: 'chrome', text: 'Please wait 12:01' } });
  await watcher.add({ until: 'disappears', text: 'please wait', say: 'It is your turn.' });
  await watcher.add({ until: 'changes', say: 'The page changed.' });
  for (const [title, text] of [['Queue', ''], ['Queue', 'Please wait 12:02'], ['News', 'Something else'], ['News', 'Something else'], ['Queue', 'Drawing'], ['Queue', 'Please wait 12:05']]) { Object.assign(screen[1], { title, text }); await pass(); }
  assert.deepEqual(told, []);
  screen[1].text = 'Welcome';
  await pass(); await pass();
  assert.deepEqual(told.sort(), ['It is your turn.', 'The page changed.']);
});

test('A browser that has not handed over its page yet is waited for', async () => {
  const { watcher, told, pass, screen } = setup({ 1: { title: 'Queue', app: 'chrome', text: 'Reload\nBack', web: true, page: false } });
  setTimeout(() => Object.assign(screen[1], { text: 'Please wait', page: true }), 5);
  assert.equal((await watcher.add({ until: 'disappears', text: 'please wait', say: 'Your turn.' })).watching, true);
  Object.assign(screen[1], { text: 'Reload\nBack', page: false });
  await pass(); await pass(); await pass();
  assert.deepEqual(told, []);
  watcher.do('on');
  await pass();
  assert.equal(watcher.recall(), '');
  Object.assign(screen[1], { text: 'Welcome', page: true });
  await pass(2000); await pass(2000);
  assert.deepEqual(told, ['Your turn.']);
  assert.match(watcher.recall(), /Welcome/);
});

test('With the extension a tab is watched in the background, and without it the user hears what it takes', async () => {
  const page = { title: 'Queue', text: 'Please wait <bk3 button Leave>' }, tabs = [{ id: 7, title: 'Queue', url: 'https://a.example/q?x', active: true }, { id: 8, title: 'Shop', url: 'https://b.example/' }, { id: 9, title: 'Secret', url: 'https://c.example/', private: true }];
  let answer = () => ({ tab: page, text: page.text });
  const browser = { name: 'Google Chrome', used: 1 }, link = { browsers: [browser], choose: () => browser, ask: async (_, what) => what === 'tabs' ? tabs : answer() };
  const { watcher, told, pass, screen } = setup({ 1: { title: 'Queue - Google Chrome', app: 'chrome', text: 'Please wait', web: true } }, { web: new WebPages({ link }) });
  assert.match((await watcher.add({ until: 'disappears', text: 'please wait', say: 'Your turn.' })).note, /in the background/);
  assert.equal((await watcher.add({ until: 'appears', text: 'in stock', window: 'shop', say: 'There again.' })).watching, true);
  await assert.rejects(watcher.add({ until: 'changes', window: 'secret', say: 'x' }), /No open window/);
  // The user looks at something else, and the browser does not answer for a moment.
  screen[1].title = 'News - Google Chrome';
  answer = () => { throw new Error('The browser did not answer.'); };
  await pass(); await pass();
  assert.deepEqual(told, []);
  answer = () => ({ tab: page, text: 'Welcome' });
  await pass(); await pass();
  assert.deepEqual(told, ['Your turn.']);
  answer = () => { throw new Error('That tab is closed. List the tabs again.'); };
  await pass();
  assert.match(told[1], /has closed: Queue|has closed: Shop/);
  screen[1].title = 'Shop - Google Chrome';
  answer = () => ({ tab: tabs[1], text: 'Blue hats <bk4 link Cart>' });
  watcher.do('on');
  tabs[1].active = true;
  await pass();
  assert.match(watcher.recall(), /Blue hats Cart/);
  link.browsers = [];
  assert.match((await watcher.add({ until: 'appears', text: 'x1', say: 'x' })).note, /must stay in view/);
});

test('A closed window, and a time that is over, are told', async () => {
  const { watcher, told, pass, screen } = setup({ 1: { title: 'Setup', text: 'Installing' }, 2: { title: 'Build', text: 'Running' } });
  await watcher.add({ until: 'closes', window: 'setup', say: 'The setup is finished.' });
  await watcher.add({ until: 'appears', text: 'failed', window: 'build', minutes: 5, say: 'The build failed.' });
  assert.match(watcher.list(), /2 things/);
  delete screen[1];
  await pass();
  await pass(5 * 60_000);
  assert.equal(told[0], 'The setup is finished.');
  assert.match(told[1], /did not happen in time: The build failed/);
  assert.match(watcher.stop(), /wasn’t watching/);
});

test('The diary keeps new words only, in memory, for the chosen time', async () => {
  const { watcher, choice, pass, screen } = setup({ 1: { title: 'Shop', text: 'Red shoes\n45 €' } });
  await pass();
  assert.equal(watcher.recall(), '');
  watcher.do('on');
  await pass();
  screen[1].text = 'Red shoes\n45 €\nOnly two left';
  await pass();
  assert.equal(watcher.recall().match(/Red shoes/g).length, 1);
  assert.match(watcher.recall({ find: 'two left' }), /Only two left/);
  assert.equal(watcher.recall({ find: 'blue' }), '');
  await pass(31 * 60_000);
  screen[1].text = 'New page';
  await pass();
  assert.doesNotMatch(watcher.recall(), /Red shoes/);
  watcher.do('off');
  assert.deepEqual([choice.diary, watcher.entries.length, watcher.seen.size], [false, 0, 0]);
});

test('Private windows, password managers, apps left out, cards, and a locked PC never get into the diary', async () => {
  const { watcher, choice, pass, screen, asked } = setup({ 1: { title: 'Bank', text: 'Balance' } });
  watcher.do('on');
  choice.skip = 'my bank, whatsapp, bank';
  const secret = [{ title: 'Bank', text: 'Balance' }, { title: 'Page - Google Chrome', full: 'Page - Google Chrome (Incognito)', app: 'chrome', text: 'Balance' }, { title: 'Page - Google Chrome', full: 'Page - Google Chrome（シークレット モード）', app: 'chrome', text: 'Balance' }, { title: 'Page - Google Chrome', full: 'Page - Google Chrome (anonym)', app: 'chrome', text: 'Balance' }, { title: 'Page', full: '', app: 'chrome', text: 'Balance' }, { title: 'Page — Mozilla Firefox (Geheimes)', app: 'firefox', text: 'Balance' }, { title: 'Page - [InPrivate] - Edge', text: 'Balance' }, { title: 'Vault', app: 'KeePassXC', text: 'Balance' }, { title: 'Chat', app: 'WhatsApp', text: 'Balance' }];
  for (const one of secret) { screen[1] = one; await pass(); await assert.rejects(watcher.add({ until: 'changes', say: 'x' }), /does not watch private/); }
  assert.equal(watcher.recall(), '');
  screen[1] = { title: 'News (3) — Mozilla Firefox', app: 'firefox', text: 'Public news' };
  await pass();
  assert.match(watcher.recall(), /Public news/);
  screen[1] = { title: 'Checkout', text: 'Card 4111 1111 1111 1111\nOrder 1234567890123' };
  await pass();
  assert.match(watcher.recall(), /Card \[hidden\]\nOrder 1234567890123/);
  choice.away = true;
  const before = asked.length;
  await pass();
  assert.equal(asked.length, before);
});

test('What is turned off while a window is being read is not kept', async () => {
  const { watcher, pass } = setup({ 1: { title: 'Page', text: 'Words' } });
  watcher.do('on');
  const peek = watcher.peek;
  watcher.peek = async (what) => { const seen = await peek(what); if (what.text) watcher.do('off'); return seen; };
  await pass();
  assert.equal(watcher.entries.length, 0);
});

test('A long diary fits into one answer, and the newest part stays', async () => {
  const { watcher, pass, screen } = setup({ 1: { title: 'Page', text: '' } });
  watcher.do('on');
  for (let i = 0; i < 60; i++) { screen[1] = { title: 'Page ' + i, text: ('word' + String.fromCharCode(97 + i % 26) + ' ').repeat(400) }; await pass(); }
  const told = watcher.recall();
  assert.ok(told.length < 12_500 && told.includes('Page 59') && !told.includes('Page 0\n'));
});

test('The user turns it on and off in words, and the AI gets the tools when a request is about it', () => {
  for (const [text, act] of [['turn on the screen diary', 'on'], ['Stop my screen diary.', 'off'], ['what are you watching for?', 'list'], ['stop watching', 'stop'], ['stop watching my screen', 'stop']]) {
    const steps = parseCommand(text);
    assert.deepEqual([steps?.[0].target, steps?.[0].act], ['diary', act], text);
    assert.ok(quiet(steps));
  }
  for (const words of ['tell me when the export is finished', 'as soon as she writes back, let me know', 'keep an eye on this until it says ready']) assert.match(words, special.watching.fits);
  for (const words of ['what did I miss', 'what was that page earlier']) assert.match(words, special.diary.fits);
  assert.doesNotMatch('make the text bigger', special.watching.fits);
  assert.ok(SIDE_TOOLS.has('watch_for') && SIDE_TOOLS.has('recent_screen'));
  const fits = (input) => desktopTools.watch_for.schema.safeParse(input).success;
  assert.ok(fits({ until: 'closes', say: 'Done.' }) && !fits({ until: 'someday', say: 'Done.' }) && !fits({ until: 'changes' }));
});
