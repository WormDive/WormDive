const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseCommand } = require('../src/local-commands.cjs');
const { reminder, quiet, needsName } = require('../src/pc-words.cjs');
const { Pc, calculate } = require('../src/pc.cjs');
const { Reminders } = require('../src/reminders.cjs');

const now = new Date(2026, 11, 29, 7, 30).getTime(); // A Tuesday
const act = (text) => { const steps = parseCommand(text); return steps && steps.map(({ do: what, target }) => what === 'pc' ? target : what).join(); };

test('Requests about the PC itself need no AI, however they are put', () => {
  const cases = {
    lock: ['lock my computer', 'lock the screen'], sleep: ['put my computer to sleep'], restart: ['restart my computer', 'reboot the PC'], shutdown: ['shut down my computer', 'turn off the PC', 'shut the computer down'],
    empty: ['empty the recycle bin', 'empty the trash'], 'dark mode': ['turn on dark mode', 'switch to dark mode'], 'light mode': ['turn off dark mode'],
    brightness: ['turn the brightness up', 'set the brightness to 40', 'make the screen brighter', 'dim my screen a bit'], wifi: ['turn off wifi', 'turn the Wi-Fi on'], bluetooth: ['turn on bluetooth', 'disable bluetooth'],
    speakers: ['switch the sound to my headphones', 'use my headphones', 'change my speakers to Realtek'], settings: ['open bluetooth settings', 'open the display settings'], download: ['open my latest download'],
    search: ['search for tacos', 'search for pizza places'], remind: ['set a timer for 10 minutes', 'remind me in 20 minutes to check the oven and close the door', 'wake me up at 7 am'], cancel: ['cancel the timer', 'cancel all my reminders'],
  };
  for (const [target, texts] of Object.entries(cases)) for (const text of texts)
    for (const said of [text, 'Can you ' + text + ' for me please?', 'Um, okay, so just ' + text + '.']) assert.equal(act(said), target, said);
  for (const [text, target] of [['What time is it?', 'time'], ['what’s today’s date?', 'date'], ['What’s 15% of 80?', 'sum'], ['How much battery do I have left?', 'battery'], ['How much space is left?', 'space'], ['What’s on my clipboard?', 'clipboard'], ['What timers do I have?', 'reminders'], ['How much time is left on the timer?', 'reminders']])
    assert.equal(act(text), target, text);
  for (const text of ['save this file', 'save my work', 'save the changes']) assert.equal(act(text), 'save', text);
  assert.deepEqual(parseCommand('snap this window left'), [{ do: 'window', change: 'left' }]);
  assert.equal(act('turn on dark mode and set the volume to 30').startsWith('dark mode,volume'), true);
});

test('Whatever needs thought still reaches the AI', () => {
  for (const text of [
    // Searches that want a choice or an answer, or that are about the user's own things
    'search for the best laptop under $500', 'search for a good restaurant', 'search for flights and tell me the cheapest', 'search for my notes', 'search for the budget spreadsheet', 'search for him on Facebook',
    'search for how to fix this error', 'search for tacos and pick one', 'search for a file', 'search for emails from Sam', 'look up tacos', 'find me some tacos', 'search for which phone is better',
    // Nearly the same words with another meaning
    'what time is it in Tokyo?', 'what time does the store close?', 'what is the date of the meeting?', 'how much time is left?', 'what’s my day like?', 'lock the door', 'lock this file', 'lock the cell', 'restart the game', 'restart the video', 'restart the server',
    'turn off the lights', 'turn off the TV', 'should I restart my computer?', 'how do I turn on dark mode?', 'how do I restart my computer?', 'my computer keeps restarting', 'turn on dark mode in Discord', 'why is my wifi slow?',
    'why is my computer going to sleep?', 'fix my wifi', 'my screen is too dark', 'make the picture brighter', 'turn the brightness up in this photo', 'is dark mode better?', 'empty the cart', 'empty this folder', 'clear the trash emails',
    'use my name', 'use my card', 'switch to my work account', 'open the latest invoice', 'open my last email', 'open the latest version', 'save this page as a PDF and email it', 'save this picture', 'save my spot', 'save me a seat', 'cancel my subscription', 'cancel my meeting', 'cancel the order',
    'connect my printer to the wifi', 'open Discord and go to sound settings', 'what is 5 miles in kilometers?', 'what is 20% off a $50 shirt?', 'what is the square root of 2?', 'what’s 9-11?',
    // Reminders whose time only a person can tell
    'remind me to call mom', 'remind me when I get home to eat', 'remind me every day at 5 to stretch', 'remind me before the meeting', 'remind me about my meeting at 5', 'remind me to be at the dentist at 4', 'remind me later',
    'remind me at 25 to go', 'remind me what we did yesterday', 'set a timer', 'set an alarm', 'set a timer for the eggs', 'set an alarm for every morning at 7', 'remind Sam to call me at 5', 'wake me up early',
  ]) assert.equal(parseCommand(text), null, text);
});

test('Times are understood as people mean them', () => {
  const cases = {
    'set a timer for an hour and a half': '9:00 AM 29', 'timer 1 hour and 15 minutes': '8:45 AM 29', 'remind me in twenty five minutes to go': '7:55 AM 29', 'remind me to stretch in half an hour': '8:00 AM 29',
    'remind me to call mom at 5': '5:00 PM 29', 'remind me at 8 to call': '8:00 AM 29', 'remind me tomorrow at 9 to email Sam': '9:00 AM 30', 'remind me tomorrow at 3 to call': '3:00 PM 30', 'remind me tonight at 8 to go': '8:00 PM 29',
    'set an alarm for 7': '7:00 AM 30', 'set an alarm for tomorrow morning at 6:30': '6:30 AM 30', 'remind me at noon to eat': '12:00 PM 29', 'remind me at midnight to sleep': '12:00 AM 30', 'remind me on Friday at 3 pm to pay rent': '3:00 PM 1', 'remind me at 17:30 to leave': '5:30 PM 29',
  };
  for (const [text, wanted] of Object.entries(cases)) {
    const when = new Date(reminder(text, now).when);
    assert.equal(when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) + ' ' + when.getDate(), wanted, text);
  }
  assert.equal(reminder('remind me to call mom and dad at 5', now).text, 'call mom and dad');
});

test('What people say to each other needs the name', () => {
  for (const text of ['What time is it?', 'shut down the computer', 'lock my computer']) assert.ok(needsName(parseCommand(text)), text);
  assert.ok(!needsName(parseCommand('set a timer for 5 minutes')));
  assert.ok(quiet(parseCommand('What time is it?')));
  assert.ok(!quiet(parseCommand('turn on dark mode')));
});

test('Sums come out right', () => {
  for (const [text, value] of [['(15/100)*80', 12], ['2+3*4', 14], ['(2+3)*4', 20], ['2^3^2', 512], ['10-4-3', 3], ['-2+5', 3], ['0.5*9', 4.5]]) assert.equal(calculate(text), value, text);
  for (const text of ['5/0', '2+', '(2', '2 2']) assert.throws(() => calculate(text), text);
});

test('Power is only touched after a yes, and settings go to Windows', async () => {
  const ran = [], asked = [], sent = [];
  const pc = new Pc({ run: async (file, args) => { ran.push([path.basename(file), ...args]); return 'ok'; }, clipboard: async () => 'secret', native: { request: async (method, fields) => {
    sent.push(fields);
    return { outputs: [{ id: 'a', name: 'Speakers (Realtek Audio)', current: true }, { id: 'b', name: 'Headset Earphone (HyperX)' }], brightness: { level: 40 }, battery: { percent: null } }[fields.act] ?? true;
  } } });
  const no = async (question, must) => { asked.push([question, must]); return false; };
  for (const target of ['restart', 'shutdown', 'signout', 'empty']) await assert.rejects(pc.do({ target }, no), (error) => error.declined);
  assert.deepEqual(asked.map(([, must]) => must), [true, true, true, false]);
  assert.deepEqual([ran, sent], [[], []]);
  await pc.do({ target: 'restart' }, async () => true);
  assert.deepEqual(ran, [['shutdown.exe', '/r', '/t', '3']]);
  assert.match(await pc.do({ target: 'speakers', text: 'headphones' }), /HyperX/);
  assert.deepEqual(sent.at(-1), { act: 'output', output: 'b' });
  await assert.rejects(pc.do({ target: 'speakers', text: 'kitchen' }), /not clear/);
  assert.match(await pc.do({ target: 'brightness', change: 'down', amount: 20 }), /40%/);
  assert.deepEqual(sent.at(-1), { act: 'brightness', by: -20 });
  assert.match(await pc.do({ target: 'battery' }), /no battery/);
  assert.match(await pc.do({ target: 'wifi', change: 'off' }), /^Wi-Fi is off\./);
});

test('Reminders ring once, survive a restart, and are cancelled only when it is clear which', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-reminders-')), file = path.join(folder, 'reminders.json');
  let time = now;
  const rung = [], open = () => new Reminders({ file, now: () => time, ring: ({ text }) => rung.push(text) });
  try {
    const first = open();
    assert.equal(first.add({ kind: 'reminder', text: 'call mom', when: now + 3_600_000 }), 'I’ll remind you at 8:30 AM to call mom.');
    first.add({ kind: 'timer', when: now + 600_000, length: 600_000 });
    first.add({ kind: 'timer', text: 'pasta', when: now + 300_000, length: 300_000 });
    assert.match(first.cancel('timer'), /You have 2 timers/);
    time += 300_000;
    first.tick();
    first.tick();
    assert.deepEqual(rung.splice(0), ['Time’s up for pasta.']);
    assert.match(first.cancel('timer'), /cancelled the 10 minute timer/);
    first.dispose();
    time += 2 * 3_600_000;
    const second = open();
    second.start();
    assert.deepEqual(rung, ['Reminder: call mom. That was due 1 hour and 5 minutes ago.']);
    assert.equal(second.list(), 'You have no timers or reminders.');
    assert.throws(() => second.add({ kind: 'timer', when: time - 1 }), /passed/);
    second.add({ kind: 'reminder', text: 'see the dentist', when: time + 60_000 });
    second.add({ kind: 'reminder', text: 'car is due', join: 'that', when: time + 90_000 });
    assert.throws(() => second.cancel('meeting'), /not clear/);
    second.hush = () => 'timer';
    assert.equal(second.cancel('timer'), 'I stopped it.');
    assert.match(second.cancel('alarm'), /no alarm/);
    second.hush = () => null;
    assert.match(second.cancel('dentist'), /cancelled the reminder to see the dentist/);
    assert.match(second.cancel('reminders'), /reminder that car is due/);
    second.dispose();
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test('A search goes to the web unless what is in front has a search box of its own', async () => {
  const { DesktopPlan } = require('../src/desktop-plan.cjs');
  const run = async (fields, front = { foreground: '5', own: false }) => {
    const plan = new DesktopPlan({ display: 'd' });
    plan.state = async () => front;
    plan.controls = async () => ({ controls: fields.map((field) => ({ kind: 'field', ...field })) });
    plan.searchWeb = async (session, query) => 'web ' + query;
    return plan.searchHere({}, 'tacos').catch((error) => /search box of its own/.test(error.message) ? 'AI' : error.message);
  };
  const bar = { name: 'Address and search bar', value: 'youtube.com' };
  assert.equal(await run([]), 'web tacos');
  assert.equal(await run([], { own: true }), 'web tacos');
  assert.equal(await run([bar]), 'web tacos');
  assert.equal(await run([bar, { name: 'Search' }]), 'AI');
  assert.equal(await run([{ name: 'Search Downloads' }]), 'AI');
  assert.equal(await run([{ ...bar, value: 'google.com/search?q=cats' }, { name: 'Search' }]), 'web tacos');
  assert.equal(await run([bar, { name: 'Search Google or type a URL' }]), 'web tacos');
  assert.equal(await run([bar, { name: 'Search', hidden: true }]), 'web tacos');
});

test('An app keeps its own settings, and order matters', () => {
  for (const text of ['in Discord, turn on dark mode', 'open Chrome and turn off dark mode', 'in Photoshop, set the brightness to 50', 'in Outlook, delete the reminder', 'open Clock and delete the alarm', 'open YouTube and pause the video',
    'lock my computer and open Discord', 'restart the computer and open Discord', 'turn off wifi and open YouTube', 'search for tacos and type burritos', 'search for tacos. No, burritos.', 'search for tacos, no wait, burritos', 'search for report.docx', 'search for the invoice',
    'send the audio to Sam', 'play the audio on Steam', 'make a 5 minute countdown for my website', 'set a 5 minute timer for the eggs and a 10 minute timer for pasta', 'set a timer for 5 minutes, 10 minutes',
    '555 - 123 - 4567', '120 over 80', 'what is 7 / 4 / 1976', 'save this as a pdf', 'open the link', 'start a new game', 'go to page 5', 'go to line 20', 'start the song over', 'hide the taskbar', 'hide my desktop icons', 'close the other tabs', 'exit private mode', 'run notepad as administrator',
    'windows 11', 'open the file', 'type an email', 'find my order on amazon', 'open Chrome and it', 'open my music']) assert.equal(parseCommand(text), null, text);
  for (const words of ['on January 5th at 3 pm to call Bob', 'to call Bob on the 5th at 3 pm', 'to pay rent on the first at 9 am', 'to call a week from tomorrow at 5', 'to call Bob next week tuesday at 5', 'to stretch Mondays at 5', 'to stretch on weekdays at 5', 'to stretch tuesday and thursday at 5',
    'at 10 to 5 to leave', 'at 5 to 5 to leave', 'tonight at 12 to sleep', 'to sleep at 1 tonight', 'tomorrow at midnight to sleep', 'in 10 minutes to go. Open Discord.', 'in 10 minutes to go, then open Discord', 'in 10 minutes to go. Actually, make it 20.', 'in 10 minutes to go, never mind'])
    assert.equal(reminder('remind me ' + words, now), null, words);
  const noon = new Date(2026, 11, 29, 12, 0).getTime();
  assert.equal(new Date(reminder('set an alarm for 5 today', noon).when).getHours(), 17);
  assert.equal(reminder('set an alarm for 3', noon), null);
});

test('Each of these says which state is wanted, so nothing is only switched over', () => {
  const step = (text) => { const [{ do: what, target, change, amount, text: words }] = parseCommand(text) ?? [{}]; return [what === 'pc' ? target : what, change ?? amount ?? words].filter((part) => part !== undefined).join(' '); };
  const cases = { 'unmute my computer': 'mute off', unmute: 'mute off', 'mute the sound': 'mute on', 'turn off the sound': 'mute on', 'turn the sound back on': 'mute off', 'mute my mic': 'microphone off', 'unmute my microphone': 'microphone on',
    pause: 'pause', 'pause the music': 'pause', 'stop the video': 'pause', 'resume the video': 'play', 'keep playing': 'play', 'set the sound to 50': 'volume 50', 'set the volume to fifty percent': 'volume 50', 'turn the volume to max': 'volume 100', 'half volume': 'volume 50', 'set brightness to half': 'brightness 50',
    'open my downloads folder': 'folder downloads', 'open the d drive': 'folder d:', 'go to the desktop': 'press', 'what song is this?': 'song', 'whats the time': 'time', 'raise the volume': 'press', 'control c': 'press', 'youtube.com': 'open_site', 'change my wallpaper': 'settings personalization-background' };
  for (const [text, wanted] of Object.entries(cases)) assert.equal(step(text), wanted, text);
  assert.deepEqual(parseCommand('open Chrome and Spotify'), [{ do: 'open_app', target: 'Chrome and Spotify', several: true }]);
  assert.doesNotMatch(parseCommand('type today’s date')[0].text, /today/);
  assert.equal(calculate(parseCommand('what is 10 divided by half of 4?')[0].text), 5);
  assert.equal(calculate(parseCommand('what is 100 / 20% of 50?')[0].text), 10);
});
