const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Watcher, sees, moved } = require('../src/watcher.cjs');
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
  await assert.rejects(watcher.add({ until: 'changes', window: 'game', say: 'x' }), /can be read or seen/);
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

// Tiny pictures: a still one, and those of something that moves.
const still = Buffer.alloc(576, 90).toString('base64'), frame = (n) => Buffer.from(Array.from({ length: 576 }, (_, i) => (i * 7 + n * 41) % 256)).toString('base64');
function scene(screen, shown, more) {
  const looks = [];
  let n = 0;
  const made = setup(screen, { view: async (what) => { looks.push(what); if (what.end) return true; const now = shown(); return { process: 1, sign: now.moves ? frame(n++) : now.sign ?? still, text: what.read ? now.text ?? '' : undefined, ...(what.send && { image: 'x' }), ...now.more }; }, ...more });
  return { ...made, looks };
}

test('A game is watched by its picture alone, and a window with text by its text alone', async () => {
  let now = { moves: true, text: 'Health 45' };
  const { watcher, told, asked, looks, pass } = scene({ 1: { title: 'Game', text: '' } }, () => now);
  assert.equal((await watcher.add({ until: 'appears', text: 'Victory', say: 'You won.' })).how, 'reading its picture');
  asked.length = 0;
  await pass();
  assert.equal(asked.length, 0);
  now = { moves: true, text: 'V I C T 0 R Y' };
  await pass(); await pass();
  assert.deepEqual(told, ['You won.']);
  const other = scene({ 1: { title: 'Editor', text: 'A long text that anybody can read here, line after line.' } }, () => ({}));
  assert.equal((await other.watcher.add({ until: 'appears', text: 'Saved', say: 'Saved.' })).how, 'reading its text');
  other.looks.length = 0;
  await other.pass(); await other.pass();
  assert.equal(other.looks.length, 0);
  assert.equal(looks.some(({ read }) => read === 'all'), true);
});

test('A video that begins later is noticed, and its words count then', async () => {
  let now = {};
  const { watcher, told, pass } = scene({ 1: { title: 'Page', text: 'A page with a lot of text around the video, as they have.' } }, () => now);
  await watcher.add({ until: 'appears', text: 'Episode 5', say: 'It begins.' });
  now = { moves: true, text: 'Episode 4' };
  for (let i = 0; i < 25; i++) await pass(700);
  assert.deepEqual(told, []);
  now = { moves: true, text: 'EPISODE 5' };
  await pass(700);
  assert.deepEqual(told, ['It begins.']);
});

test('The AI looks only after the user agreed, only when something moved, and not more often than said', async () => {
  let now = { moves: true }, on = false, judged = 0, offer;
  const { watcher, told, pass } = scene({ 1: { title: 'Game', text: '' } }, () => now, { judge: async ({ image, what }) => { judged++; assert.equal(image + what, 'xthe boss is down'); return on; } });
  assert.equal((await watcher.add({ until: 'seen', what: 'the boss is down', say: 'x' }, async (about) => { offer = about; return false; })).declined, true);
  assert.deepEqual([offer.every, offer.most, watcher.watches.length], ['10 seconds', 120, 0]);
  await watcher.add({ until: 'seen', what: 'the boss is down', minutes: 60, say: 'He is down.' });
  for (let i = 0; i < 60; i++) await pass(1000);
  assert.ok(judged >= 2 && judged <= 3, String(judged));
  now = {};
  await pass(31_000); await pass(31_000);
  const before = judged;
  for (let i = 0; i < 5; i++) await pass(31_000);
  assert.equal(judged, before);
  now = { moves: true }; on = true;
  await pass(31_000); await pass(31_000);
  assert.deepEqual(told, ['He is down.']);
});

test('A window that is minimized is told about once, and watching goes on', async () => {
  let now = { moves: true, text: '' };
  const { watcher, told, pass } = scene({ 1: { title: 'Game', text: '' } }, () => now);
  await watcher.add({ until: 'appears', text: 'Victory', say: 'You won.' });
  now = { more: { minimized: true } };
  for (let i = 0; i < 5; i++) await pass();
  assert.equal(told.length, 1);
  assert.match(told[0], /while it is minimized/);
  assert.equal(watcher.state().watches[0].lost, true);
  now = { moves: true, text: 'VICTORY' };
  await pass();
  assert.equal(told[1], 'You won.');
});

test('Notifications, spoken words, every time, and what to do then', async () => {
  let items = [{ id: 1, app: 'Chat', text: 'Sam: old' }], words = 'nothing yet';
  const acted = [], { watcher, told, pass, choice } = scene({ 1: { title: 'Page', text: 'x' } }, () => ({}), { notices: async () => ({ allowed: true, items }), hear: async () => words, act: async ({ text, asked }, finished) => { acted.push(text + '/' + asked); finished(); return true; } });
  await watcher.add({ until: 'notified', window: 'chat', text: 'Sam', say: 'Sam wrote.', then: 'open Chat' }, async () => true, 'my words');
  await watcher.add({ until: 'said', text: 'new recipe', say: 'The recipe comes.', again: true });
  assert.equal(watcher.hears, true);
  await pass();
  items = [...items, { id: 2, app: 'Chat', text: 'Anna: hi' }, { id: 3, app: 'Mail', text: 'Sam sent a file' }];
  await pass();
  assert.deepEqual(told, []);
  items = [...items, { id: 4, app: 'Chat', text: 'Sam\nhello' }];
  await pass();
  await pass();
  assert.deepEqual([told, acted], [['Sam wrote.'], ['open Chat/my words']]);
  for (const now of ['and here is the new recipe', 'the new recipe says', 'salt', 'one more new recipe']) { words = now; await pass(); }
  assert.deepEqual(told.slice(1), ['The recipe comes.', 'The recipe comes.']);
  choice.skip = '';
  watcher.deafen();
  assert.equal(watcher.active, false);
});

test('What is to be done then needs a yes, waits for its turn, and ends with “stop watching”', async () => {
  let items = [], stops = 0, busy = true;
  const acted = [], { watcher, pass } = scene({ 1: { title: 'Page', text: 'x' } }, () => ({}), { notices: async () => ({ allowed: true, items }), stops: () => stops, act: async ({ text }) => { if (busy) return false; acted.push(text); return true; } });
  assert.equal((await watcher.add({ until: 'notified', say: 'x', then: 'send it' }, async () => false)).declined, true);
  await watcher.add({ until: 'notified', say: 'x', then: 'send it' });
  items = [{ id: 1, app: 'A', text: 'b' }];
  await pass(); await pass();
  assert.deepEqual([acted.length, watcher.watches.length, watcher.queue.length, watcher.active], [0, 0, 1, true]);
  watcher.stop();
  busy = false;
  await pass();
  assert.deepEqual([acted.length, watcher.active], [0, false]);
  // What it does can bring about the same again. That must not go on without an end.
  await watcher.add({ until: 'notified', say: 'x', then: 'again', again: true });
  for (let i = 2; i < 60; i++) { items = [{ id: i, app: 'A', text: 'b' }]; await pass(); watcher.doing = null; }
  assert.equal(acted.length, 20);
});

test('No picture of a private, left out, or other page goes to the AI, and the time also ends while the PC is locked', async () => {
  const kept = [], sent = [];
  const { watcher, told, pass, choice, screen } = scene({ 1: { title: 'Stream - Chrome', app: 'chrome', text: '' } }, () => ({ moves: true }), { judge: async () => { sent.push([...kept]); return false; } });
  const view = watcher.view;
  watcher.view = async (what) => { if (what.end) kept.length = 0; else if (what.keep && !what.send) kept.push(screen[1].title); return view(what); };
  await watcher.add({ until: 'seen', what: 'a goal', say: 'x' });
  choice.skip = 'my bank';
  for (let i = 0; i < 100; i++) {
    screen[1] = { title: i % 40 < 20 ? 'Stream - Chrome' : i % 80 < 40 ? 'My Bank - Chrome' : 'Inbox - Chrome', app: 'chrome', text: '' };
    await pass(1000);
  }
  assert.ok(sent.length > 0 && sent.flat().every((title) => title === 'Stream - Chrome'), JSON.stringify(sent));
  assert.equal(told.filter((text) => /Another page/.test(text)).length, 1);
  choice.away = true;
  await pass(2 * 3600_000);
  assert.equal(watcher.watches.length, 0);
});

test('Covered windows go on only if the user wants it, only while one of them is watched, and not while the PC is locked', async () => {
  const said = [], { watcher, pass, choice, told } = scene({ 1: { title: 'Chat', text: 'Hello', web: true, page: true }, 2: { title: 'Notes', text: 'x' } }, () => ({ more: { covered: true } }), { awake: async (on) => { said.push(on); }, covered: () => choice.covered });
  await watcher.add({ until: 'appears', text: 'Sam', window: 'chat', say: 'x' });
  for (let i = 0; i < 12; i++) await pass();
  assert.deepEqual([said, told.length], [[], 1]);
  watcher.stop(); told.length = 0;
  choice.covered = true;
  await watcher.add({ until: 'appears', text: 'Sam', window: 'notes', say: 'x' });
  await pass();
  assert.deepEqual(said, []);
  await watcher.add({ until: 'appears', text: 'Sam', window: 'chat', say: 'x' });
  for (let i = 0; i < 12; i++) await pass();
  assert.ok(said.length >= 12 && said.every(Boolean) && !told.length);
  choice.away = true; await pass();
  assert.equal(said.at(-1), false);
  choice.away = false; await pass();
  assert.equal(said.at(-1), true);
  watcher.stop();
  await new Promise(setImmediate);
  assert.equal(said.at(-1), false);
});

test('Words from a picture may have a wrong letter, but no wrong number and no other word', () => {
  for (const [text, wanted] of [['VåCTCRY\nV I C T 0 R Y', 'victory'], ['MlSSlON C0MPLETE', 'mission complete'], ['Misslon Conplete', 'mission complete'], ['Round 12 beglns', 'round 12'], ['loading 100 %', '100 %']]) assert.ok(sees(text, wanted), text);
  for (const [text, wanted] of [['Round 13 begins', 'round 12'], ['the window', 'win'], ['history', 'victory'], ['1000', '100'], ['', 'victory']]) assert.ok(!sees(text, wanted), text + ' / ' + wanted);
  assert.ok(moved(frame(1), frame(2)) && !moved(still, still));
});

test('A closed window, and a time that is over, are told', async () => {
  const { watcher, told, pass, screen } = setup({ 1: { title: 'Setup', text: 'Installing' }, 2: { title: 'Build', text: 'Running' } });
  await watcher.add({ until: 'closes', window: 'setup', say: 'The setup is finished.' });
  await watcher.add({ until: 'appears', text: 'failed', window: 'build', minutes: 5, say: 'The build failed.' });
  assert.match(watcher.list(), /2 things/);
  delete screen[1];
  await pass();
  // Some last looks, for what happened while the PC was locked
  await pass(5 * 60_000);
  for (let i = 0; i < 6; i++) await pass();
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
  assert.ok(fits({ until: 'closes', say: 'Done.' }) && !fits({ until: 'someday', say: 'Done.' }));
});

test('A name is heard in other spellings, and a similar word is not', () => {
  const { hears } = require('../src/watcher.cjs');
  for (const [text, ...ways] of [['Hey John, look.', 'Jon'], ['I think Shivon is next.', 'Siobhan', 'Shivon'], ['Now level 42 starts', 'level forty-two'], ['now level forty two', 'level 42'], ["That is Kaitlin's.", 'Caitlyn'], ['Gate 5 is open', 'gate five'], ['Philip said', 'Filip'], ['a pull request.', 'Pull Request']]) assert.ok(hears(text, ways), text);
  for (const [text, ...ways] of [['level 42', 'level 40'], ['level 402', 'level 40'], ['Joan told a joke', 'Jon'], ['the sky and the key', 'Kai'], ['the same sum', 'Sam'], ['he was staring', 'starting'], ['the party may start', 'Mai'], ['free', 'fry'], ['Joey', 'Joe'], ['', 'Sam']]) assert.ok(!hears(text, ways), text + ' / ' + ways);
});
