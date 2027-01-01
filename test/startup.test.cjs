const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const test = require('node:test');
const { parseCommand } = require('../src/local-commands.cjs');
const { quiet, needsName } = require('../src/pc-words.cjs');
const { Pc } = require('../src/pc.cjs');
const { Openers, kindOf } = require('../src/openers.cjs');

const root = path.resolve(__dirname, '..');
const meant = (text) => { const [step, more] = parseCommand(text) ?? []; return !step || more || step.do !== 'pc' ? null : [step.target, step.change ?? '', step.text ?? '', step.app ?? ''].join('|').toLowerCase(); };

test('Starting with Windows is switched for one app, however it is said', () => {
  const off = ['stop Spotify from starting with Windows', 'Can you stop Spotify from opening when I turn on my PC?', 'prevent Spotify from launching at startup', 'don’t let Spotify start with Windows', 'don’t open Spotify when I log in', 'I don’t want Spotify to open on startup anymore',
    'keep Spotify from running automatically at boot', 'remove Spotify from startup', 'take Spotify out of my startup apps', 'disable Spotify at startup', 'turn off autostart for Spotify', 'turn off Spotify’s autostart', 'turn Spotify off at startup', 'stop Spotify from auto-starting', 'Spotify shouldn’t start with my computer',
    'stop the Spotify app from starting up with the PC', 'never start Spotify when the computer starts', 'Stop Spotify opening every time I start my computer.', 'stop Spotify from popping up when I sign in to Windows', 'disable startup for Spotify'];
  const on = ['start Spotify when I turn on the PC', 'open Spotify when my computer starts', 'launch Spotify at startup', 'start Spotify with Windows', 'Could you make Spotify start with Windows please?', 'have Spotify open automatically when I log in', 'add Spotify to startup', 'put Spotify in my startup apps', 'enable Spotify at startup',
    'turn on autostart for Spotify', 'turn Spotify back on at startup', 'let Spotify start with Windows again', 'I want Spotify to open every time I turn my computer on', 'always open Spotify at startup', 'load Spotify on login', 'run Spotify on boot', 'open Spotify whenever I start up my laptop', 'set Spotify to run at login'];
  for (const text of off) assert.equal(meant(text), 'startup|off|spotify|', text);
  for (const text of on) assert.equal(meant(text), 'startup|on|spotify|', text);
  assert.equal(meant('open Discord and Spotify at startup'), 'startup|on|discord and spotify|');
  assert.equal(meant('does Spotify start with Windows?'), 'startup||spotify|');
  assert.equal(meant('which apps start with Windows?'), 'startup|||');
  // People say such things to each other, and no window is needed for it.
  assert.ok(needsName(parseCommand(off[0])) && quiet(parseCommand(off[0])));
});

test('The app for a file or a link is told, or its page is opened', () => {
  const cases = {
    'what’s my default browser?': 'opener||browser|', 'which browser is my default?': 'opener||browser|', 'which app opens PDFs?': 'opener||pdfs|', 'what opens my photos?': 'opener||photos|', 'what program do zip files open with?': 'opener||zip files|', 'which app is used to open .blend files?': 'opener||.blend files|',
    'what is the default app for links?': 'opener||links|', 'what is my default email app?': 'opener||email app|', 'which app opens png files by default?': 'opener||png files|',
    'change my default browser': 'default app||browser|', 'make Firefox my default browser': 'default app||browser|firefox', 'set my default browser to Chrome': 'default app||browser|chrome', 'use VLC as the default video player': 'default app||video player|vlc', 'always open PDFs with Edge': 'default app||pdfs|edge',
    'open links in Firefox by default': 'default app||links|firefox', 'change which app opens pictures': 'default app||pictures|', 'change the default app for mp3 files to VLC': 'default app||mp3 files|vlc', 'make my photos open in IrfanView': 'default app||photos|irfanview', 'set Notepad as the default app for text files': 'default app||text files|notepad',
    'change my default apps': 'settings||defaultapps|',
  };
  for (const [text, wanted] of Object.entries(cases)) assert.equal(meant(text), wanted, text);
  assert.ok(quiet(parseCommand('which app opens PDFs?')) && !quiet(parseCommand('change my default browser')));
});

test('Sentences that only sound alike are left alone', () => {
  for (const text of ['start Spotify', 'open Spotify', 'stop Spotify', 'start the car when I turn on the lights', 'stop my phone from starting a call', 'stop it from starting with Windows', 'stop everything from starting with Windows', 'write an app that starts with Windows', 'why does Spotify start with Windows?', 'how do I stop Spotify from starting with Windows?',
    'should I remove Spotify from startup?', 'open my email when I log in', 'remove Sam from the startup pitch', 'add a slide to my startup deck', 'open Spotify when the download is done', 'open Spotify after I restart the PC', 'stop the video from starting automatically', 'Spotify crashes when the PC starts', 'log in to Spotify', 'start recording when I turn on the PC',
    'open this PDF', 'open the PDF in Edge', 'open links in new tabs by default', 'always open PDFs in full screen', 'what is the best browser?', 'which browser should I use?', 'what opens at nine?', 'change my browser theme', 'set the default font to Arial', 'make Sam my default contact', 'which app is best for PDFs?', 'what is the default password?'])
    assert.ok(!/^(?:startup|opener|default app)\|/.test(meant(text) ?? ''), text + ' -> ' + meant(text));
});

// The real code for Windows on a registry of its own. The real one is not touched.
async function standIn(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-startup-')), program = path.join(folder, 'startup.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/r:System.Web.Extensions.dll', '/out:' + program, path.join(root, 'native', 'Startup.cs'), path.join(root, 'test', 'fixtures', 'startup-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const world = spawn(program, [folder], { windowsHide: true }), lines = readline.createInterface({ input: world.stdout })[Symbol.asyncIterator]();
  t.after(async () => { world.stdin.end(); if (world.exitCode === null) await once(world, 'exit'); fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const ask = async (fields) => { world.stdin.write(JSON.stringify(fields) + '\n'); const answer = JSON.parse((await lines.next()).value); if (answer?.error) throw new Error(answer.error); return answer; };
  const apps = [{ id: 'Maker.Tunes_abc!App', name: 'Tunes' }, { id: 'Maker.Office_abc!App', name: 'Work Office' }, { id: 'Nowhere.App', name: 'Ghost' }];
  return { folder, raw: (name) => ask({ raw: name }), pc: new Pc({ native: { request: (method, { act, ...fields }) => ask(fields) }, apps: async () => apps }), apps };
}
const SAID = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\', RUN = 'Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const TUNES = 'Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\SystemAppData\\Maker.Tunes_abc\\TunesTask';

test('An app is switched off and on again as the Task Manager does it, and its entry stays', { skip: process.platform !== 'win32' }, async (t) => {
  const { pc, raw } = await standIn(t), run = (text, change) => pc.do({ target: 'startup', text, change });
  const before = await raw(RUN), list = await run();
  assert.match(list, /^7 apps start with Windows: Chatter, Notepad, Alpha Helper, Old Shortcut, Guard, .*Switched off: Beta Helper\.$/);
  assert.match(await run('notepad', 'off'), /^“Notepad” no longer starts/);
  const mark = (await raw(SAID + 'Run')).PadTray.split('-');
  assert.equal(mark.length, 12);
  assert.equal(mark.slice(0, 4).join(), '03,00,00,00');
  const since = Number(Buffer.from(mark.slice(4).join(''), 'hex').readBigUInt64LE() / 10_000n) - 11_644_473_600_000;
  assert.ok(Math.abs(since - Date.now()) < 60_000, 'The time is that of Windows');
  assert.match(await run('notepad', 'off'), /already/);
  assert.match(await run('notepad'), /switched off/);
  assert.match(await run('notepad', 'on'), /starts with Windows from now on/);
  assert.equal((await raw(SAID + 'Run')).PadTray, '02-00-00-00-00-00-00-00-00-00-00-00');
  // The rest of the first byte is kept.
  await run('beta helper', 'on');
  assert.match((await raw(SAID + 'Run'))['Beta Helper'], /^06-00/);
  await run('old shortcut', 'off');
  assert.match((await raw(SAID + 'StartupFolder'))['Old Shortcut.lnk'], /^03/);
  assert.deepEqual(await raw(RUN), before);
  await assert.rejects(run('helper', 'off'), /not clear.*Beta Helper.*Alpha Helper|not clear.*Alpha Helper.*Beta Helper/);
  assert.match(await run('Chatter and Alpha Helper', 'off'), /Chatter.*Alpha Helper/);
  assert.match(await run('Something Else', 'off'), /nothing to switch off/);
});

test('Apps from the Store have their own switch, and what belongs to others is said and not changed', { skip: process.platform !== 'win32' }, async (t) => {
  const { pc, raw } = await standIn(t), run = (text, change) => pc.do({ target: 'startup', text, change });
  await run('tunes', 'off');
  const off = await raw(TUNES);
  assert.equal(off.State, 1);
  assert.ok(Math.abs(off.LastDisabledTime - Date.now() / 1000) < 60);
  await run('tunes', 'on');
  assert.deepEqual([(await raw(TUNES)).State, (await raw(TUNES)).UserEnabledStartupOnce], [2, 1]);
  assert.match(await run('guard', 'off'), /everyone who uses this PC.*administrator rights.*not changed/);
  assert.match(await run('guard'), /starts with Windows\.$/);
  assert.match(await run('work office', 'off'), /whoever manages this PC/);
});

test('A new app gets a shortcut in the Startup folder, and an AI asks before', { skip: process.platform !== 'win32' }, async (t) => {
  const { pc, folder, apps } = await standIn(t), asked = [];
  // Any installed app will do. Nothing is started.
  const listed = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "@((New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder').Items())[0].Path"], { encoding: 'utf8', windowsHide: true }).stdout.trim();
  apps.push({ id: listed, name: 'My: App' });
  await assert.rejects(pc.do({ target: 'startup', text: 'My App on' }, async (question) => { asked.push(question); return false; }), (error) => error.declined);
  assert.equal(asked.length, 1);
  assert.deepEqual(fs.readdirSync(path.join(folder, 'mine')).sort(), ['Old Shortcut.lnk', 'desktop.ini']);
  assert.match(await pc.do({ target: 'startup', text: 'my app', change: 'on' }), /from now on/);
  assert.ok(fs.statSync(path.join(folder, 'mine', 'My  App.lnk')).size > 50);
  assert.match(await pc.do({ target: 'startup', text: 'my app', change: 'off' }), /no longer/);
  assert.match(await pc.do({ target: 'startup', text: 'My App on' }, async () => assert.fail('It is in the list, so nothing is added')), /from now on/);
  await assert.rejects(pc.do({ target: 'startup', text: 'ghost', change: 'on' }), /not installed/);
  await assert.rejects(pc.do({ target: 'startup', text: 'no such thing', change: 'on' }), /No installed app/);
});

test('Default apps are told from what Windows says, and changed only by the user', async () => {
  const opened = [], chosen = { https: 'Firefox', '.pdf': 'Microsoft Edge', '.jpg': 'Photos', '.png': 'Paint' };
  const native = { request: async (method, { act, types }) => act === 'registered' ? [{ id: 'Firefox-308', name: 'Firefox', shared: true }, { id: 'Chrome.1', name: 'Google Chrome', shared: false }] : types.map((type) => ({ type, app: chosen[type] ?? null })) };
  const make = (newer) => new Openers({ native, newer, open: async (address) => { opened.push(address); } }), old = make(false), newer = make(true);
  assert.equal(await old.tell(''), 'Web links open in Firefox.');
  assert.equal(await old.tell('pdf'), 'PDF files open in Microsoft Edge.');
  assert.equal(await old.tell('pictures'), 'JPG files open in Photos, and PNG files open in Paint.');
  assert.match(await old.tell('.blend files'), /^No app is set for BLEND files/);
  await assert.rejects(old.tell('happiness'), /no kind of file/);
  assert.match(await old.change({ text: 'browser', app: 'firefox' }), /already/);
  assert.deepEqual(opened, []);
  assert.match(await old.change({ text: 'browser', app: 'chrome' }), /only you.*Under “Web browser”, choose Chrome/);
  assert.match(await old.change({ text: 'pdf: Firefox' }), /by file type.*\.pdf.*choose Firefox/);
  assert.match(await newer.change({ text: 'browser', app: 'chrome' }), /Set default/);
  await newer.change({ text: 'links', app: '' });
  assert.deepEqual(opened, ['ms-settings:defaultapps', 'ms-settings:defaultapps', 'ms-settings:defaultapps?registeredAppUser=Chrome.1', 'ms-settings:defaultapps']);
  assert.equal(kindOf('my JPEG files').types[0], '.jpeg');
});
