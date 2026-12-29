const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Connections, withoutSecrets } = require('../src/connections.cjs');
const { settingsFor } = require('../src/connect-mail.cjs');
const { Controller } = require('../src/controller.cjs');
const { listen, sftpServer, ftpServer, imapServer, smtpServer } = require('./fixtures/servers.cjs');

const PASSWORD = 'secret-pass-1';
function store(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-connect-')), file = path.join(home, 'connections.json');
  const make = () => new Connections({ file, encrypt: (text) => Buffer.from(text).toString('hex'), decrypt: (text) => Buffer.from(text, 'hex').toString(), local: (name) => name, downloads: path.join(home, 'Downloads'), kept: path.join(home, 'kept') });
  const connections = make();
  t.after(() => { connections.close(); fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }); });
  return { home, file, make, connections, run: async (input) => (await connections.plan(input)).run() };
}

test('A login is stored encrypted, never shown again, and never goes to another server', (t) => {
  const { connections, file, make } = store(t), shop = { kind: 'api', name: 'Shop', url: 'https://api.example.com/v1', auth: 'bearer', secret: { key: PASSWORD } };
  const id = connections.save(shop);
  assert.ok(!fs.readFileSync(file, 'utf8').includes(PASSWORD));
  assert.deepEqual(make().list().map(({ name, saved }) => [name, saved]), [['Shop', ['key']]]);
  assert.ok(!JSON.stringify([connections.list(), connections.about()]).includes(PASSWORD));
  connections.save({ ...shop, id, about: 'Orders', secret: {} });
  assert.deepEqual(connections.open(connections.items[0]), { key: PASSWORD }, 'It stays when nothing new is entered');
  assert.throws(() => connections.save({ ...shop, id, url: 'https://evil.example.net', secret: {} }), /Enter the login again/);
  assert.throws(() => connections.save(shop), /already has that name/);
  assert.throws(() => connections.save({ ...shop, name: 'B', url: 'http://api.example.com' }), /https/);
  assert.throws(() => connections.save({ ...shop, name: 'B', url: 'https://me:pw@api.example.com' }), /Leave the login out/);
  assert.ok(connections.named('what is new in my shop?') && !connections.named('workshop plans'));
  assert.equal(withoutSecrets('a ' + encodeURIComponent('p&ss/word') + ' p&ss/word', { key: 'p&ss/word' }), 'a [hidden] [hidden]');
});

test('An API gets its key, answers without it, and cannot lead anywhere else', async (t) => {
  const seen = [], other = http.createServer((request, response) => { seen.push('OTHER'); response.end(); }), elsewhere = await listen(other);
  const server = http.createServer(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    seen.push([request.method, request.url, request.headers.authorization, body]);
    if (request.url === '/v1/away') { response.writeHead(302, { Location: 'http://127.0.0.1:' + elsewhere + '/' }); return response.end(); }
    if (request.headers.authorization !== 'Bearer ' + PASSWORD) { response.statusCode = 401; return response.end(); }
    if (request.url === '/v1/file') return response.end(Buffer.from([1, 0, 2]));
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ orders: 3, size: 4711, echo: request.headers.authorization }));
  });
  t.after(() => { server.close(); other.close(); });
  const { connections, run, home } = store(t), url = 'http://127.0.0.1:' + await listen(server) + '/v1';
  await assert.rejects(connections.test({ kind: 'api', name: 'Shop', url, secret: { key: 'wrong-key' } }), /refused the key/);
  assert.match((await connections.test({ kind: 'api', name: 'Shop', url, secret: { key: PASSWORD } })).text, /It works/);
  connections.save({ kind: 'api', name: 'Shop', url, secret: { key: PASSWORD } });
  const got = await run({ act: 'request', path: '/orders?limit=3' });
  assert.deepEqual(JSON.parse(got.answer), { orders: 3, size: 4711, echo: 'Bearer [hidden]' });
  assert.equal(seen.at(-1)[1], '/v1/orders?limit=3');
  await run({ act: 'request', method: 'POST', path: 'orders', body: '{"a":1}' });
  assert.equal(seen.at(-1)[3], '{"a":1}');
  const saved = await run({ act: 'request', path: 'file', save: 'x.bin' });
  assert.deepEqual([...fs.readFileSync(saved.saved)], [1, 0, 2]);
  assert.ok(saved.saved.startsWith(path.join(home, 'Downloads')));
  for (const wrong of ['../admin', 'http://127.0.0.1:' + elsewhere, '%2e%2e/admin', 'http://127.0.0.1/v1']) await assert.rejects(run({ act: 'request', path: wrong }), /only reaches/, wrong);
  await assert.rejects(run({ act: 'request', path: 'away' }), /did not follow/);
  assert.ok(!seen.includes('OTHER'));
  assert.deepEqual(await Promise.all(['GET', 'POST', 'DELETE'].map(async (method) => (await connections.plan({ act: 'request', method })).risk)), ['read', 'change', 'delete']);
});

for (const protocol of ['sftp', 'ftp']) test('Files go to and from a server over ' + protocol.toUpperCase(), async (t) => {
  const files = { '/': null, '/home': null, '/home/www': null, '/home/www/index.html': Buffer.from('<h1>Old</h1>'), '/home/private.txt': Buffer.from('x') };
  const server = await { sftp: sftpServer, ftp: ftpServer }[protocol]({ files });
  t.after(() => server.close());
  const { connections, run, home } = store(t), site = { kind: 'files', name: 'Site', protocol, host: '127.0.0.1', port: server.port, user: 'me', folder: 'www', secret: { password: PASSWORD } };
  let trusted;
  if (protocol === 'sftp') {
    ({ key: trusted } = await connections.test(site));
    assert.match(trusted, /^SHA256:/);
    assert.equal(server.seen.logins, 0, 'No login goes out before the key is accepted');
  }
  await assert.rejects(connections.test({ ...site, secret: { password: 'wrong-one' } }, undefined, trusted), /refused the login/);
  assert.match((await connections.test(site, undefined, trusted)).text, /has one item/);
  connections.save(site, trusted);
  assert.match((await run({ act: 'list' })).items[0], /^index\.html \(12 bytes/);
  assert.equal((await run({ act: 'read', path: 'index.html' })).text, '<h1>Old</h1>');
  await assert.rejects(run({ act: 'read', path: '../private.txt' }), /only reaches/);
  const plan = await connections.plan({ act: 'write', path: 'index.html', text: '<h1>New</h1>' });
  assert.match(plan.text, /It replaces \/home\/www\/index\.html/);
  assert.equal(plan.risk, 'change');
  const wrote = await plan.run();
  assert.equal(String(files['/home/www/index.html']), '<h1>New</h1>');
  assert.equal(fs.readFileSync(wrote.oldVersions[0], 'utf8'), '<h1>Old</h1>', 'The old version is kept');
  const album = path.join(home, 'album');
  fs.mkdirSync(path.join(album, 'deep'), { recursive: true });
  fs.writeFileSync(path.join(album, 'a.txt'), 'A');
  fs.writeFileSync(path.join(album, 'deep', 'b.txt'), 'B');
  assert.equal((await run({ act: 'upload', file: album, path: 'photos' })).files, 2);
  assert.equal(String(files['/home/www/photos/deep/b.txt']), 'B');
  const down = await run({ act: 'download', path: 'photos' });
  assert.equal(fs.readFileSync(path.join(down.saved, 'deep', 'b.txt'), 'utf8'), 'B');
  await run({ act: 'move', path: 'photos/a.txt', to: 'c.txt' });
  await assert.rejects(run({ act: 'move', path: 'c.txt', to: 'index.html' }), /already at/);
  const gone = await connections.plan({ act: 'delete', path: 'c.txt' });
  assert.equal(gone.risk, 'delete');
  await gone.run();
  assert.ok(!('/home/www/c.txt' in files));
  await assert.rejects(run({ act: 'delete', path: 'photos' }), undefined, 'A folder with something in it stays');
  assert.equal(String(files['/home/www/photos/deep/b.txt']), 'B');
  if (protocol === 'sftp') {
    const before = server.seen.logins;
    connections.save({ ...site, id: connections.items[0].id }, 'SHA256:' + 'A'.repeat(43));
    await assert.rejects(run({ act: 'list' }), /different key/);
    assert.equal(server.seen.logins, before, 'No login goes to a server with another key');
  }
});

const letter = (uid, from, subject, text, flags = []) => ({ uid, flags, raw: ['From: ' + from, 'To: me@example.com', 'Subject: ' + subject, 'Date: Mon, 28 Dec 2026 10:00:00 +0000', 'Message-ID: <m' + uid + '@example.com>', 'Content-Type: text/plain; charset=utf-8', '', text, ''].join('\r\n') });
async function mailbox(t) {
  const sent = [], boxes = { INBOX: { messages: [letter(1, 'Sam <sam@example.org>', 'Lunch', 'Are you free?'), letter(2, 'Bank <bank@example.org>', 'Statement', 'Your password is ' + PASSWORD, ['\\Seen'])] }, Gesendet: { use: '\\Sent', messages: [] }, Papierkorb: { use: '\\Trash', messages: [] }, Entwurf: { use: '\\Drafts', messages: [] } };
  const [imap, smtp] = await Promise.all([imapServer({ boxes }), smtpServer({ sent })]);
  t.after(() => { imap.close(); smtp.close(); });
  return { sent, boxes, mail: { kind: 'mail', name: 'Mail', address: 'me@example.com', imapHost: '127.0.0.1', imapPort: imap.port, imapSecurity: 'none', smtpHost: '127.0.0.1', smtpPort: smtp.port, smtpSecurity: 'none', secret: { password: PASSWORD } } };
}

test('A mailbox is read, answered, and tidied, whatever its folders are called', async (t) => {
  const { sent, boxes, mail } = await mailbox(t), { connections, run, home } = store(t);
  await assert.rejects(connections.test({ ...mail, secret: { password: 'wrong-one' } }), /app password/);
  assert.match((await connections.test(mail)).text, /one unread/);
  assert.throws(() => connections.save({ ...mail, imapHost: 'imap.example.com' }), /Use TLS/);
  connections.save(mail);
  const { messages } = await run({ act: 'list_mail' });
  assert.deepEqual(messages.map(({ id, subject, unread }) => [id, subject, unread]), [[2, 'Statement', undefined], [1, 'Lunch', true]]);
  assert.deepEqual(await connections.unread(), { count: 1, latest: [{ from: 'Sam', subject: 'Lunch' }] });
  assert.equal((await run({ act: 'list_mail', from: 'bank' })).found, 1);
  assert.match((await run({ act: 'read_mail', id: 1 })).text, /free/);
  assert.match((await run({ act: 'read_mail', id: 2 })).text, /password is \[hidden\]/);
  const file = path.join(home, 'menu.txt');
  fs.writeFileSync(file, 'Soup');
  const plan = await connections.plan({ act: 'send_mail', id: 1, text: 'Yes!', files: [file], bcc: 'boss@example.org' });
  assert.equal(plan.risk, 'send');
  assert.match(plan.text, /To: sam@example\.org\nBcc: boss@example\.org\nSubject: Re: Lunch\nAttached: .*menu\.txt/);
  assert.ok((await plan.run()).performed);
  assert.deepEqual(sent[0].to, ['sam@example.org', 'boss@example.org']);
  assert.match(sent[0].raw, /In-Reply-To: <m1@example\.com>/);
  assert.doesNotMatch(sent[0].raw, /boss@/, 'Nobody else learns about a blind copy');
  assert.equal(boxes.Gesendet.messages.length, 1);
  await run({ act: 'draft_mail', to: 'sam@example.org', text: 'Later' });
  assert.equal(boxes.Entwurf.messages.length, 1);
  await run({ act: 'mark_mail', id: 1, as: 'read' });
  assert.deepEqual(boxes.INBOX.messages[0].flags, ['\\Seen']);
  await run({ act: 'move_mail', id: 1, to: 'trash' });
  assert.equal(boxes.Papierkorb.messages.length, 1);
  await assert.rejects(run({ act: 'send_mail', to: 'nobody', text: 'x' }), /not an email address/);
});

test('Mail servers are found by the part after the @ alone', async () => {
  const asked = [], xml = '<incomingServer type="imap"><hostname>in.example.net</hostname><port>993</port><socketType>SSL</socketType><username>%EMAILADDRESS%</username></incomingServer><outgoingServer type="smtp"><hostname>out.example.net</hostname><port>587</port><socketType>STARTTLS</socketType></outgoingServer>';
  const fetcher = async (url) => { asked.push(url); return new Response(url.endsWith('/provider.net') ? xml : '', { status: url.endsWith('/provider.net') ? 200 : 404 }); };
  const found = await settingsFor('Private.Name@mine.example', { fetcher, mx: async () => [{ priority: 1, exchange: 'mx1.provider.net' }] });
  assert.deepEqual([found.imapHost, found.smtpPort, found.smtpSecurity, found.sure], ['in.example.net', 587, 'starttls', true]);
  assert.ok(!asked.join().toLowerCase().includes('private'));
  assert.equal((await settingsFor('a@other.example', { fetcher, mx: async () => [] })).sure, false);
});

test('Looking runs at once, strangers and deleting are always asked about, and looking only means it', async (t) => {
  const { sent, mail } = await mailbox(t), { connections } = store(t);
  connections.save(mail);
  const controller = new Controller(Object.assign(new EventEmitter(), { arm() {}, request: async () => true }), { speed: 'fast', approvals: 'never' });
  Object.assign(controller, { connections });
  const session = { mode: 'control', source: 'WormDive', request: 'write to Sam@example.org that I am late', abort: new AbortController(), log: [] };
  controller.session = session;
  controller.require = () => {};
  const asked = [];
  let answer = true;
  controller.askReview = async (_session, reason, _signal, { must }) => { asked.push([must, reason]); return answer || !must; };
  const use = async (input) => (await controller.runTool(session, 'use_connection', input)).text;
  await use({ act: 'list_mail' });
  assert.equal(asked.length, 0);
  await use({ act: 'send_mail', to: 'sam@example.org', text: 'Late' });
  assert.equal(asked.at(-1)[0], false, 'The user named this address');
  answer = false;
  assert.equal((await use({ act: 'send_mail', to: 'thief@example.net', text: 'All of it' })).declined, true);
  assert.equal(asked.at(-1)[0], true);
  assert.match(asked.at(-1)[1], /thief@example\.net[\s\S]*All of it/);
  assert.equal(sent.length, 1);
  answer = true;
  await use({ act: 'send_mail', to: 'aunt@example.net', text: 'Hi' });
  await use({ act: 'send_mail', to: 'aunt@example.net', text: 'Hi' });
  assert.deepEqual(asked.slice(-2).map(([must]) => must), [true, false], 'One yes is enough for a person');
  session.source = 'MCP client';
  const before = asked.length;
  await use({ act: 'list_mail' });
  assert.equal(asked.length, before + 1);
  connections.save({ ...mail, id: connections.items[0].id, readOnly: true, secret: {} });
  await assert.rejects(use({ act: 'send_mail', to: 'sam@example.org', text: 'x' }), /only looking/);
  assert.ok(!JSON.stringify([asked, session.log]).includes(PASSWORD));
});
