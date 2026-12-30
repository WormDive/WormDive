const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { test } = require('node:test');
const { BrowserLink, idOf } = require('../src/browser-link.cjs');
const { WebPages, riskOf } = require('../src/web-pages.cjs');
const { desktopTools, special } = require('../src/protocol.cjs');

const extension = path.join(__dirname, '..', 'extension');
const later = (ms = 30) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function setup(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'wormdive-browser-')), helper = path.join(home, 'helper.exe'), keys = [];
  await fs.writeFile(helper, 'program');
  const link = new BrowserLink({ home, extension, helper, reg: async (...args) => { keys.push(args); } });
  t.after(async () => { await link.close(); await fs.rm(home, { recursive: true, force: true }); });
  return { home, link, keys, helper };
}

// A browser as the helper connects it. answers: what each question gives.
async function browser(link, name, answers = {}, { token, version } = {}) {
  const known = JSON.parse(await fs.readFile(link.address, 'utf8')), socket = net.connect(known.pipe), heard = [], send = (body) => socket.write(JSON.stringify(body) + '\n');
  socket.on('error', () => {});
  createInterface({ input: socket }).on('error', () => {}).on('line', (line) => {
    const message = JSON.parse(line);
    heard.push(message);
    if (!message.what) return;
    try { const value = answers[message.what]?.(message.input) ?? null; if (value !== 'wait') send({ id: message.id, value }); } catch (error) { send({ id: message.id, error: error.message }); }
  });
  send({ token: token ?? known.token });
  send({ hello: { name, version: version ?? (await link.version(extension)) } });
  await later();
  return { socket, heard, send };
}

test('setting up registers one extension only, and turning it off leaves nothing', async (t) => {
  const { home, link, keys, helper } = await setup(t);
  await link.start();
  assert.equal(link.on, false);
  await link.setUp();
  const { key } = JSON.parse(await fs.readFile(path.join(extension, 'manifest.json'), 'utf8')), host = JSON.parse(await fs.readFile(link.manifest, 'utf8'));
  assert.match(idOf(key), /^[a-p]{32}$/);
  assert.deepEqual(host.allowed_origins, ['chrome-extension://' + idOf(key) + '/']);
  assert.equal(await fs.readFile(host.path, 'utf8'), 'program');
  assert.ok(keys.every(([what, place]) => what === 'add' && place.startsWith('HKCU\\')));
  await fs.writeFile(helper, 'newer program');
  await link.setUp();
  assert.equal((await fs.readdir(link.folder)).filter((name) => name.endsWith('.exe')).length, 1);
  await link.turnOff();
  assert.deepEqual([link.on, link.connected, (await fs.readdir(home)).sort()], [false, false, ['helper.exe']]);
  assert.equal(keys.filter(([what]) => what === 'delete').length, 3);
});

test('only the helper with the right key gets in, and the browser used last or named is chosen', async (t) => {
  const { link } = await setup(t);
  await link.setUp();
  assert.throws(() => link.choose(), /No browser is connected/);
  await browser(link, 'Stranger', {}, { token: 'x'.repeat(64) });
  assert.equal(link.connected, false);
  const chrome = await browser(link, 'Google Chrome'), edge = await browser(link, 'Microsoft Edge');
  link.browsers[0].used = 1;
  assert.equal(link.choose().name, 'Microsoft Edge');
  assert.equal(link.choose('chrome').name, 'Google Chrome');
  assert.throws(() => link.choose('Firefox'), /not connected/);
  chrome.send({ used: true });
  link.browsers[1].used = 1;
  await later();
  assert.equal(link.choose().name, 'Google Chrome');
  assert.equal(link.recent, true);
  edge.socket.destroy();
  await later();
  assert.deepEqual(link.view().browsers.map(({ name }) => name), ['Google Chrome']);
});

test('an old extension is told once to load the new version, and a lost browser ends what waits for it', async (t) => {
  const { link } = await setup(t);
  await link.setUp();
  const old = await browser(link, 'Google Chrome', { read: () => 'wait' }, { version: '0.0.1' }), again = await browser(link, 'Google Chrome', {}, { version: '0.0.1' });
  assert.deepEqual([old.heard, again.heard], [[{ reload: true }], []]);
  const first = link.browsers[0], asking = assert.rejects(link.ask(first, 'read', {}), /ended/);
  await later();
  old.socket.destroy();
  await asking;
  const stop = new AbortController(), stopped = assert.rejects(link.ask({ ...link.browsers[0] }, 'read', {}, stop.signal), /ended/);
  await stopped;
});

function pages(answers, { yes = true, always = false } = {}) {
  const asked = [], sent = [];
  const link = { choose: () => ({ name: 'Chrome' }), ask: async (_browser, what, input) => { sent.push([what, input]); return answers[what]?.(input) ?? {}; } };
  return { asked, sent, web: new WebPages({ link, always: () => always, review: async (_session, about) => { asked.push(about); return yes; } }) };
}
const item = (name, more) => () => ({ tab: 1, url: 'https://shop.example/a?b=c', kind: 'button', name, ...more });

test('a page step that sends, pays, or deletes is asked about by what the page calls it', async () => {
  const { web, asked, sent } = pages({ look: item('Place order') }, { yes: false });
  const result = await web.use({}, { steps: [{ do: 'click', ref: 'ab1' }, { do: 'click', ref: 'ab2' }] });
  assert.match(asked[0].reason, /“Place order” on shop\.example, which may pay or order/);
  assert.deepEqual([result.declined, result.done, sent.map(([what]) => what)], [true, [], ['look']]);
  assert.equal(riskOf({ do: 'press', key: 'Enter' }, { kind: 'field', name: 'Name', sends: 'Send message' }).kind, 'send');
  assert.equal(riskOf({ do: 'press', key: 'Enter' }, { kind: 'field', name: 'Search', sends: 'Search' }), null);
  assert.equal(riskOf({ do: 'press', key: 'Enter' }, { kind: 'field', name: 'Write a reply' }).kind, 'send');
  const risky = pages({ look: item('Discard') });
  await risky.web.use({}, { steps: [{ do: 'click', ref: 'ab1' }] });
  assert.equal(risky.asked[0].must, true);
});

test('ordinary steps run without a question unless the user wants to be asked every time', async () => {
  const quiet = pages({ look: item('Next'), act: () => ({ tab: 1 }), news: () => ({ text: 'Page 2' }) });
  const result = await quiet.web.use({}, { tab: 1, steps: [{ do: 'click', ref: 'ab1' }] });
  assert.deepEqual([result.done, result.text, quiet.asked.length], [['clicked “Next”'], 'Page 2', 0]);
  assert.equal(quiet.sent.find(([what]) => what === 'act')[1].name, 'Next');
  assert.equal(quiet.sent.find(([what]) => what === 'news')[1].from, 'https://shop.example/a?b=c');
  const asks = pages({ look: item('Next'), act: () => ({ tab: 1 }) }, { always: true });
  await asks.web.use({}, { steps: [{ do: 'click', ref: 'ab1' }] });
  assert.match(asks.asked[0].reason, /^Click “Next” on shop\.example\?$/);
});

test('secrets are not filled in, and a step that fails ends the rest with what was done', async () => {
  const { web, sent } = pages({ look: ({ ref }) => item(ref === 'ab1' ? 'Name' : 'Password', { kind: 'field', secret: ref !== 'ab1' })(), act: () => ({ tab: 1 }) });
  const result = await web.use({}, { steps: [{ do: 'fill', ref: 'ab1', text: 'Ann' }, { do: 'fill', ref: 'ab2', text: 'x' }, { do: 'click', ref: 'ab3' }] });
  assert.deepEqual(result.done, ['filled in “Name”']);
  assert.match(result.stopped, /does not fill in passwords/);
  assert.equal(sent.filter(([what]) => what === 'act').length, 1);
});

test('a task in the background opens its own tab behind the others, and tabs show no private part of an address', async () => {
  const { web, sent } = pages({ open: () => ({ id: 9, title: 'Shop' }), tabs: () => [{ id: 1, title: 'A', url: 'https://a.example/x?token=1#y' }] });
  await web.use({ desk: {} }, { steps: [{ do: 'open', url: 'https://shop.example' }] });
  assert.deepEqual(sent[0], ['open', { url: 'https://shop.example', tab: undefined, fresh: true, quiet: true }]);
  assert.equal((await web.read({ what: 'tabs' })).tabs[0].url, 'https://a.example/x');
});

test('steps are complete, only web addresses open, and the tools come with requests about the web', () => {
  const fits = (step) => desktopTools.use_web.schema.safeParse({ steps: [step] }).success;
  assert.ok(fits({ do: 'open', url: 'https://a.example' }) && fits({ do: 'click', ref: '12.ab3' }) && fits({ do: 'fill', ref: 'ab3', text: '' }));
  assert.ok(!fits({ do: 'open', url: 'file:///C:/x' }) && !fits({ do: 'open' }) && !fits({ do: 'press', ref: 'ab3' }) && !fits({ do: 'click', ref: '#id' }));
  for (const words of ['close all tabs about shoes', 'look up the opening hours', 'what is on this page']) assert.match(words, special.web.fits);
  for (const words of ['make the window bigger', 'turn the volume down', 'rename this file']) assert.doesNotMatch(words, special.web.fits);
});
