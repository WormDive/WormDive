const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { parseCommand } = require('../src/local-commands.cjs');
const { quiet, needsName } = require('../src/pc-words.cjs');
const { Installed, tables, details, short } = require('../src/installed.cjs');
const { Pc } = require('../src/pc.cjs');

const act = (text) => { const steps = parseCommand(text); return steps && steps.map((step) => step.target + (step.text ? ' ' + step.text : '')).join(); };
const row = (...cells) => cells.slice(0, -1).map((cell, i) => cell.padEnd([32, 32, 14, 14][i])).join('') + cells.at(-1);
const table = (...rows) => [rows[0], '-'.repeat(100), ...rows.slice(1)].map((line) => Array.isArray(line) ? row(...line) : line).join('\r\n') + '\r\n';
const APPS = [
  { id: 'pc|vlc', name: 'VLC media player', version: '3.0.20', publisher: 'VideoLAN', from: '', size: 180 },
  { id: 'pc|fox', name: 'Mozilla Firefox (x64 en-US)', version: '131.0', publisher: 'Mozilla', from: '', size: 250 },
  { id: 'pc|foxdev', name: 'Firefox Developer Edition (x64 en-US)', version: '132.0', publisher: 'Mozilla', from: '', size: 260 },
  { id: 'pc|py', name: 'Python 3.11.2 (64-bit)', version: '3.11.2', publisher: 'Python Software Foundation', from: '', size: 0 },
  { id: 'user|py', name: 'Python 3.12.4 (64-bit)', version: '3.12.4', publisher: 'Python Software Foundation', from: '', size: 120 },
  { id: 'store|notes', name: 'Quick Notes', version: '1.2.0', publisher: 'Notes Ltd.', from: 'store', size: 30 },
  { id: 'pc|game', name: 'Star Farm', version: '', publisher: 'Small Studio', from: 'steam', size: 90_000, partly: true },
  { id: 'store|part', name: 'Windows Part', version: '1', publisher: 'Microsoft', from: 'package', size: 1, kept: true },
];

// A stand-in for the PC: it writes down what would be removed or run and changes nothing. answers: by the first word for winget.
function stand(t, { winget = {}, has = true, removed = [{ gone: true }], ...options } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-installed-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  if (has) fs.writeFileSync(path.join(folder, 'winget.exe'), '');
  const sent = [], ran = [], told = [], opened = [], asked = [], looks = [...removed];
  let changed = 0;
  const installed = new Installed({
    native: { request: async (_method, fields) => { if (fields.act === 'installed') return APPS; sent.push(fields); return fields.act === 'uninstall' ? { quiet: options.quiet ?? true } : looks.length > 1 ? looks.shift() : looks[0]; } },
    run: async (file, args) => { assert.equal(path.dirname(file), folder); ran.push(args); const answer = winget[args[0]]; return { code: 0, text: '', ...(typeof answer === 'function' ? await answer(args) : answer) }; },
    open: async (page) => opened.push(page), tell: (text) => told.push(text), changed: () => changed++, places: () => ['', 'relative', folder], rest: 1, ...options,
  });
  const ask = (...answers) => async (question, must, choices) => { asked.push({ question, must, choices }); return answers.shift() ?? false; };
  return { installed, sent, ran, told, opened, asked, ask, changed: () => changed };
}

test('Apps are asked about, installed, updated, and uninstalled in many wordings', () => {
  const cases = {
    installed: ['what apps do I have installed', 'which programs are installed on this PC', 'show me my installed apps', 'list all the programs I have installed', 'how many apps do I have installed', 'what’s installed on my computer', 'what software do I have'],
    'installed blender': ['do I have Blender installed', 'is Blender installed', 'is Blender installed on this PC', 'what version of Blender do I have'],
    'app sizes': ['which apps are the biggest', 'what apps take up the most space', 'which games use the most storage', 'show me my biggest programs', 'what are my largest apps', 'list my apps by size'],
    'app sizes blender': ['how much space does Blender take up', 'how big is the Blender app'],
    updates: ['are my apps up to date', 'do any of my apps need an update', 'which apps have updates', 'check my apps for updates', 'check for app updates', 'which programs are outdated'],
    'updates blender': ['is Blender up to date', 'is there an update for Blender', 'is there a newer version of Blender', 'does Blender need an update', 'do I have the latest version of Blender', 'check for updates for Blender'],
    update: ['update my apps', 'update all my programs', 'upgrade all apps', 'bring my apps up to date', 'install all app updates'],
    'update blender': ['update Blender to the latest version', 'update the Blender app', 'update the app Blender', 'bring Blender up to date', 'install the latest update for Blender'],
    'uninstall blender': ['uninstall Blender', 'uninstall the Blender app', 'uninstall Blender from my PC', 'remove Blender from my computer', 'delete the Blender app', 'get rid of Blender from this PC', 'take Blender off my laptop', 'uninstall Blender completely'],
    'install obs studio': ['install OBS Studio', 'install OBS Studio on my PC', 'download and install OBS Studio', 'install the app OBS Studio', 'download the OBS Studio app', 'get me the app OBS Studio'],
  };
  for (const [wanted, texts] of Object.entries(cases)) for (const text of texts) for (const said of [text, 'Can you ' + text + ' please?', 'Okay, ' + text + '.']) {
    // "Can you is it up to date" is no sentence.
    if (said.startsWith('Can') && !/^(?:un|in|up|down|sh|li|ch|re|de|ge|ta|br)/.test(text)) continue;
    assert.equal(act(said), wanted, said);
  }
  assert.ok(quiet(parseCommand('what apps do I have installed')));
  for (const text of ['uninstall Blender', 'install Blender', 'update my apps', 'is Blender up to date']) { assert.ok(!quiet(parseCommand(text)), text); assert.ok(needsName(parseCommand(text)), text); }
});

test('Sentences that only look like it are left to the AI', () => {
  for (const text of ['uninstall it', 'uninstall this', 'uninstall the last update', 'uninstall the printer driver', 'uninstall this extension', 'uninstall everything', 'uninstall Blender and Slack', 'how do I uninstall Blender?', 'should I uninstall Blender?', 'uninstall Blender when I am done',
    'install the shelf', 'install a new kitchen', 'install the updates', 'install Windows', 'install the driver for my printer', 'install this skill', 'install numpy with pip', 'install a mod for Minecraft', 'install the extension in Chrome', 'install something for drawing',
    'remove the photos from my PC', 'delete photos from my computer', 'remove the virus from my computer', 'remove Blender from the taskbar', 'delete my Spotify account', 'delete the files from my computer',
    'update the spreadsheet', 'update my resume', 'update my status', 'update the readme to the latest version', 'update Windows', 'is Windows up to date', 'is my PC up to date', 'is this page up to date', 'is the list up to date', 'update WormDive', 'uninstall WormDive', 'is there an update on the delivery',
    'which apps are open', 'which apps should I install', 'what is the biggest country', 'how big is Jupiter', 'which folder is the biggest', 'how much space does this folder take up', 'how much space do I need', 'in Steam, uninstall Star Farm', 'open Steam and uninstall Star Farm'])
    assert.ok(!/^(?:installed|app sizes|updates?|install|uninstall)\b/.test(act(text) ?? ''), text + ': ' + act(text));
});

test('The list, the sizes, and one app are told in a sentence, and nothing is asked', async (t) => {
  const { installed, sent, ran } = stand(t), pc = new Pc({ installed });
  assert.equal(await pc.do({ target: 'installed' }), '8 apps are installed, 2 of them from the Microsoft Store or as a package: Firefox Developer Edition, Mozilla Firefox, Python, Quick Notes, Star Farm, VLC media player, Windows Part.');
  assert.match(await pc.do({ target: 'installed', text: 'vlc' }), /^Yes, “VLC media player” version 3\.0\.20 by VideoLAN is installed\.$/);
  assert.match(await pc.do({ target: 'installed', text: 'krita' }), /^No, /);
  assert.match(await pc.do({ target: 'app sizes', act: 'all' }), /^The biggest apps are Star Farm \(at least 87\.9 GB\), Firefox Developer Edition \(260 MB\).* 2 apps is not known\.$/);
  assert.equal(await pc.do({ target: 'app sizes', text: 'vlc' }), '“VLC media player” takes 180 MB.');
  await assert.rejects(pc.do({ target: 'app sizes', text: 'my homework' }), /No installed app/);
  assert.deepEqual([sent, ran], [[], []]);
});

test('Uninstalling names the app, its publisher, and its source, and happens only after a yes', async (t) => {
  const { installed, sent, asked, ask, changed } = stand(t);
  await assert.rejects(installed.do({ target: 'uninstall', text: 'vlc' }, ask(false)), (error) => error.declined);
  assert.deepEqual(asked, [{ question: 'Uninstall “VLC media player” version 3.0.20 by VideoLAN? It came from its own installer. What it keeps only for itself can be lost.', must: true, choices: undefined }]);
  assert.deepEqual(sent, []);
  // Agreed to at another time is no yes now.
  await assert.rejects(installed.do({ target: 'uninstall', text: 'vlc', agreed: true }, ask(false)), (error) => error.declined);
  assert.equal(await installed.do({ target: 'uninstall', text: 'vlc' }, ask(true)), '“VLC media player” is uninstalled.');
  assert.deepEqual(sent, [{ act: 'uninstall', id: 'pc|vlc' }, { act: 'uninstalled', id: 'pc|vlc' }]);
  assert.equal(changed(), 1);
  await assert.rejects(installed.do({ target: 'uninstall', text: 'star farm' }, ask(false)), (error) => error.declined);
  assert.match(asked.at(-1).question, /by Small Studio\? It came from Steam\./);
  await assert.rejects(installed.do({ target: 'uninstall', text: 'windows part' }, ask(true)), /does not let/);
  await assert.rejects(installed.do({ target: 'uninstall', text: 'krita' }, ask(true)), /No installed app/);
  await assert.rejects(installed.do({ target: 'uninstall' }, ask(true)), /Name the app/);
  assert.equal(sent.length, 2);
});

test('A name that fits several apps offers them, and the chosen one is still confirmed', async (t) => {
  const { installed, sent, asked, ask } = stand(t);
  await installed.do({ target: 'uninstall', text: 'python' }, ask('Python 3.12.4 (64-bit)', true));
  assert.deepEqual(asked[0].choices, ['Python 3.11.2 (64-bit)', 'Python 3.12.4 (64-bit)', 'None of them']);
  assert.match(asked[1].question, /Python 3\.12\.4 \(64-bit\)” by Python Software Foundation/);
  assert.equal(sent[0].id, 'user|py');
  await assert.rejects(installed.do({ target: 'uninstall', text: 'python' }, ask('None of them')), (error) => error.declined);
  await assert.rejects(installed.do({ target: 'uninstall', text: 'python' }, ask()), (error) => error.declined);
  assert.equal(sent.filter((one) => one.act === 'uninstall').length, 1);
  // The plain name is the plain app, not its other edition.
  asked.length = 0;
  await installed.do({ target: 'uninstall', text: 'firefox' }, ask(true));
  assert.equal(asked.length, 1);
  assert.match(asked[0].question, /Mozilla Firefox/);
});

test('How an uninstaller ends is told as it is', async (t) => {
  const end = (removed, more) => { const one = stand(t, { removed, ...more }); return one.installed.do({ target: 'uninstall', text: 'vlc' }, one.ask(true)).then((text) => [text, one], (error) => [error.message, one]); };
  assert.match((await end([{ gone: false, problem: 'declined' }]))[0], /not uninstalled\. You did not allow it/);
  assert.match((await end([{ gone: false, ended: true }]))[0], /still installed/);
  assert.match((await end([{ gone: false }, { gone: true, code: 3010 }]))[0], /Restart the PC/);
  let on = false;
  const slow = stand(t, { patience: 20, quiet: false, native: { request: async (_method, { act }) => act === 'installed' ? APPS : act === 'uninstall' ? { quiet: false } : { gone: on } } });
  assert.match(await slow.installed.do({ target: 'uninstall', text: 'vlc' }, slow.ask(true)), /is open and asks the rest itself/);
  on = true;
  for (let i = 0; i < 200 && !slow.told.length; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(slow.told, ['“VLC media player” is uninstalled.']);
});

test('The tables of winget are read in any language, without what was cut off', () => {
  const text = '\r   - \r   \\ \r' + table(['Name', 'ID', 'Version', 'Übereinstimmung'], ['Krita', 'KDE.Krita', '5.2.6', 'Tag: paint'], ['Long', 'Somebody.Very…', '1.0', ''], ['Two  Words', 'A.B', '< 2.0', '']) + '\r\n3 Pakete\r\n';
  assert.deepEqual(tables(text), [['Krita', 'KDE.Krita', '5.2.6', 'Tag: paint'], ['Two  Words', 'A.B', '< 2.0', '']]);
  // Wide signs take two columns.
  assert.deepEqual(tables('名前       ID       バージョン\n-----------------------------\n微信       A.WeChat 3.9\n'), [['微信', 'A.WeChat', '3.9']]);
  assert.deepEqual(tables('No package found.'), []);
  assert.equal(short('7-Zip 24.08 (x64)'), '7-Zip');
  assert.equal(short('Mozilla Firefox (x64 en-US)'), 'Mozilla Firefox');
});

const SHOW = 'Gefunden Krita [KDE.Krita]\r\nVersion: 5.2.6\r\nHerausgeber: KDE e.V.\r\nHerausgeber-URL: https://kde.org\r\nVersionshinweise:\r\n  https://notes.example/1\r\nInstallationsprogramm:\r\n  Typ: exe\r\n  Installer-URL: https://download.kde.org/krita.exe\r\n  SHA256: ' + 'a1'.repeat(32) + '\r\n';
test('Installing names the publisher and the address of the file, and runs exactly what was shown', async (t) => {
  assert.deepEqual(details(SHOW, { key: 'KDE.Krita', version: '5.2.6', publisher: 'KDE' }), { publisher: 'KDE e.V.', site: 'download.kde.org' });
  assert.deepEqual(details('something else', { key: 'KDE.Krita', version: '5.2.6', publisher: 'KDE' }), { publisher: 'KDE', site: '' });
  const search = { text: table(['Name', 'Id', 'Version', 'Match'], ['Krita', 'KDE.Krita', '5.2.6', ''], ['Krita Beta', 'KDE.Krita.Beta', '6.0', '']) };
  const { installed, ran, asked, ask, changed } = stand(t, { winget: { search, show: { text: SHOW } } });
  await assert.rejects(installed.do({ target: 'install', text: 'krita' }, ask(false)), (error) => error.declined);
  assert.equal(asked[0].question, 'Install “Krita” by KDE e.V., version 5.2.6? It comes from winget as KDE.Krita, downloaded from download.kde.org. This also accepts its license terms.');
  assert.equal(asked[0].must, true);
  assert.ok(!ran.some(([what]) => what === 'install'));
  assert.equal(await installed.do({ target: 'install', text: 'krita' }, ask(true)), '“Krita” is installed.');
  assert.deepEqual(ran.at(-1), ['install', '--id', 'KDE.Krita', '--exact', '--source', 'winget', '--disable-interactivity', '--accept-package-agreements']);
  assert.equal(changed(), 1);
  assert.match(await installed.do({ target: 'install', text: 'vlc media player' }, ask()), /already installed, version 3\.0\.20/);
  // What looks like an option is no option.
  await installed.do({ target: 'install', text: '--krita' }, ask(true));
  assert.equal(ran.findLast(([what]) => what === 'search')[2], 'krita');
});

test('An unclear name to install offers choices, and a short name of an app is enough', async (t) => {
  const search = { text: table(['Name', 'Id', 'Version', 'Match'], ['Paint Box', 'A.Box', '1', ''], ['Paint Pot', 'B.Pot', '2', ''], ['Visual Code Editor', 'C.Code', '3', 'Moniker: vsc'], ['Theme Maker', 'D.Theme', '4', 'Tag: vsc']) };
  const { installed, ran, asked, ask } = stand(t, { winget: { search } });
  await installed.do({ target: 'install', text: 'paint' }, ask('Paint Pot', true));
  assert.deepEqual(asked[0].choices, ['Paint Box', 'Paint Pot', 'None of them']);
  assert.equal(ran.at(-1)[2], 'B.Pot');
  asked.length = 0;
  await installed.do({ target: 'install', text: 'vsc' }, ask(true));
  assert.equal(asked.length, 1);
  assert.equal(ran.at(-1)[2], 'C.Code');
  asked.length = 0;
  await assert.rejects(installed.do({ target: 'install', text: 'drawing tool' }, ask()), (error) => error.declined);
  assert.equal(asked[0].choices.length, 5);
});

test('What winget could not do is said in words', async (t) => {
  const search = { text: table(['Name', 'Id', 'Version', 'Match'], ['Krita', 'KDE.Krita', '5.2.6', '']) }, end = (winget) => { const one = stand(t, { winget: { search, ...winget } }); return one.installed.do({ target: 'install', text: 'krita' }, one.ask(true)).catch((error) => error.message); };
  assert.match(await end({ search: { code: 0x8A150014 } }), /does not list “krita”/);
  assert.match(await end({ search: { code: 0x8A150107 } }), /no internet/);
  assert.match(await end({ install: { code: 0x8A150105 } }), /was not installed\. The drive is full/);
  assert.match(await end({ install: { code: 0x8A150109 } }), /is installed\. Restart the PC/);
  assert.match(await end({ install: { code: 0x8A15FFFF } }), /0x8A15FFFF/);
  assert.match(await end({ install: { code: -1 } }), /did not answer/);
});

test('Updates are listed, and all or one of them are done after a yes', async (t) => {
  const upgrade = ([, id, key]) => id === '--id' ? { code: key === 'A.Two' ? 0x8A150101 : 0 } : { text: table(['Name', 'Id', 'Version', 'Available'], ['VLC media player', 'VideoLAN.VLC', '3.0.20', '3.0.21'], ['App Two', 'A.Two', '1', '2']) + '2 upgrades available.\r\n' };
  const { installed, ran, asked, ask } = stand(t, { winget: { upgrade } });
  assert.equal(await installed.do({ target: 'updates' }), '2 apps have an update: VLC media player (3.0.21) and App Two (2).');
  assert.match(await installed.do({ target: 'updates', text: 'vlc' }), /you have 3\.0\.20, and 3\.0\.21 is out/);
  assert.equal(await installed.do({ target: 'updates', text: 'quick notes' }), 'winget knows no newer version of “Quick Notes”. You have 1.2.0. Its updates come from the Microsoft Store.');
  await assert.rejects(installed.do({ target: 'update', act: 'all' }, ask(false)), (error) => error.declined);
  assert.match(asked[0].question, /VLC media player from 3\.0\.20 to 3\.0\.21; App Two from 1 to 2/);
  assert.ok(!ran.some((args) => args.includes('--id')));
  assert.equal(await installed.do({ target: 'update', text: 'all' }, ask(true)), '“VLC media player” is updated. “App Two” was not updated. It is open. Close it and try again.');
  assert.equal(await installed.do({ target: 'update', text: 'vlc' }, ask(true)), '“VLC media player” is updated.');
  assert.match(asked.at(-1).question, /^Update “VLC media player” by VideoLAN from 3\.0\.20 to 3\.0\.21\? It comes from winget as VideoLAN\.VLC\./);
  await assert.rejects(installed.do({ target: 'update', text: 'homework' }, ask(true)), /No installed app/);
});

test('A PC without winget says so, and nothing is installed', async (t) => {
  const { installed, ran, opened, asked, ask } = stand(t, { has: false });
  await assert.rejects(installed.do({ target: 'install', text: 'krita' }, ask(true)), /winget is not on this PC.*official website.*Ask the user/);
  await assert.rejects(installed.do({ target: 'updates' }), /winget is not on this PC/);
  await assert.rejects(installed.do({ target: 'updates', text: 'vlc' }), /version 3\.0\.20 here/);
  assert.match(await installed.do({ target: 'update' }, ask(true)), /^Opened the page of the Microsoft Store/);
  assert.deepEqual([ran, asked, opened], [[], [], ['ms-windows-store://downloadsandupdates']]);
});
