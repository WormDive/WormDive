const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, readFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { Controller } = require('../src/controller.cjs');
const { WordSense } = require('../src/word-sense.cjs');
const { understand, pick, appIn, listed, corrected, AppMaps } = require('../src/app-map.cjs');
const { at } = require('../src/desktop-plan.cjs');

let sense = null;
try { sense = new WordSense(path.join(__dirname, '..', 'build', 'meaning')); } catch { /* Not built here. */ }
const box = (name, x, y, more) => ({ kind: 'button', name, x, y, width: 40, height: 30, hidden: false, on: null, ...more });
const items = (count, name, x) => Array.from({ length: count }, (_, i) => box(name + ' ' + (i + 1), x, 40 + i * 18, { kind: 'item' }));
const APPS = {
  chat: [...items(45, 'Server', 5), ...items(30, 'Message', 500), box('Mute', 150, 1000, { on: false }), box('Deafen', 190, 1000, { on: false }), box('User Settings', 230, 1000), box('Inbox', 1700, 10), box('Show Member List', 1650, 10), box('Send a gift', 1500, 1000), box('Open emoji picker', 1600, 1000), box('Start Video Call', 1500, 10)],
  music: [box('Shuffle', 700, 1000, { on: true }), box('Previous', 750, 1000), box('Next', 850, 1000), box('Repeat', 900, 1000, { on: false }), box('Lyrics', 1500, 1000), box('Full screen', 1800, 1000), box('Create playlist', 20, 100), box('Notifications', 1700, 10)],
  editor: [box('Bold (Ctrl+B)', 300, 60, { on: false }), box('Italic (Ctrl+I)', 340, 60, { on: true }), box('Increase font size', 380, 60), box('Eraser', 420, 60), box('Fill with color', 460, 60), box('Text', 500, 60), box('Brushes', 540, 60), box('Brushes', 540, 90),
    box('Red', 700, 60, { kind: 'item' }), box('Dark red', 720, 60, { kind: 'item' }), box('Heart', 640, 60, { kind: 'item' }), box('Paste', 20, 60, { off: true }), box('View', 100, 20, { kind: 'tab', on: false }), box('', 1880, 20, { id: 'btnHelp' })],
};
const say = (app, text) => {
  const wanted = understand(text), found = wanted && pick(wanted, APPS[app], sense);
  return !found ? null : found.several ? 'several' : (found.already ? 'already ' : found.off ? 'gray ' : '') + (found.control.name || found.control.id);
};

test('what somebody wants from the app in front is found on its map, in many words', { skip: !sense }, () => {
  for (const [app, text, control] of [
    ['chat', 'mute me', 'Mute'], ['chat', 'Hey, could you mute my mic please?', 'Mute'], ['chat', 'turn my microphone off', 'Mute'], ['chat', 'switch off the mic', 'Mute'], ['chat', 'click the microphone icon', 'Mute'],
    ['chat', 'unmute me', 'already Mute'], ['chat', 'Unmut me', 'already Mute'], ['chat', 'deafen me', 'Deafen'], ['chat', 'hit the cogwheel', 'User Settings'], ['chat', 'open my settings', 'User Settings'], ['chat', 'bring up the preferences', 'User Settings'],
    ['chat', 'press the gear at the bottom left', 'User Settings'], ['chat', 'show the member list', 'Show Member List'], ['chat', 'click on the smiley', 'Open emoji picker'], ['chat', 'start a video call', 'Start Video Call'],
    ['music', 'turn off shuffle', 'Shuffle'], ['music', 'turn shuffle on', 'already Shuffle'], ['music', 'enable repeat', 'Repeat'], ['music', 'show me the lyrics', 'Lyrics'], ['music', 'tap the bell', 'Notifications'], ['music', 'click fullscreen', 'Full screen'], ['music', 'make a new playlist', null], ['music', 'create a playlist', 'Create playlist'],
    ['editor', 'make it bold', 'Bold (Ctrl+B)'], ['editor', 'turn off italic', 'Italic (Ctrl+I)'], ['editor', 'make the font bigger', 'Increase font size'], ['editor', 'use the rubber', 'Eraser'], ['editor', 'grab the paint bucket', 'Fill with color'],
    ['editor', 'choose the text tool', 'Text'], ['editor', 'pick the red color', 'Red'], ['editor', 'select dark red', 'Dark red'], ['editor', 'choose the heart shape', 'Heart'], ['editor', 'click brushes', 'Brushes'], ['editor', 'open the view tab', 'View'], ['editor', 'click paste', 'gray Paste'], ['editor', 'open help', 'btnHelp'],
  ]) assert.equal(say(app, text), control, app + ': ' + text);
});

test('what is something else, unclear, or for later is left to the AI', { skip: !sense }, () => {
  for (const [app, text] of [
    ['chat', 'mute him'], ['chat', 'mute Sam'], ['chat', 'what does the mute button do?'], ['chat', 'don’t mute me'], ['chat', 'mute me when he joins'], ['chat', 'send Sam a message'], ['chat', 'send'], ['chat', 'send it'], ['chat', 'I want you to mute...'], ['chat', 'open the settings and,'], ['chat', 'open a gift'], ['chat', 'search for my settings'],
    ['chat', 'I muted it already'], ['chat', 'mute me and tell them I’m away'], ['chat', 'write that I like the settings'], ['chat', 'close the settings'], ['chat', 'how are you?'], ['chat', 'delete the message'], ['chat', 'open server settings'],
    ['music', 'play the next song by Queen'], ['music', 'delete the playlist'], ['music', 'is shuffle on?'], ['music', 'create a playlist for my workout'],
    ['editor', 'draw a red heart'], ['editor', 'write a text about erasers'], ['editor', 'make the brush red'], ['editor', 'print it'],
  ]) assert.ok([null, 'several'].includes(say(app, text)), app + ': ' + text + ' → ' + say(app, text));
  // Three of them are there, so somebody has to look.
  assert.equal(say('chat', 'click the thing at the bottom left'), 'several');
  assert.equal(say('music', 'click the button at the bottom right'), 'several');
});

test('an app that is named is told apart from the rest', () => {
  const known = (name) => ['discord', 'visual studio code', 'spotify'].includes(name.toLowerCase());
  for (const [text, app, rest] of [['mute me on Discord', 'Discord', 'mute me'], ['open Discord and mute me', 'Discord', 'mute me'], ['in Spotify, turn on shuffle', 'Spotify', 'turn on shuffle'], ['open the settings of Discord please', 'Discord', 'open the settings'], ['go to Visual Studio Code and open the settings', 'Visual Studio Code', 'open the settings']])
    assert.deepEqual(appIn(text, known), { app, rest }, text);
  for (const text of ['turn on the light', 'mute me', 'write to Sam on Monday']) assert.equal(appIn(text, known), null, text);
});

test('words that only correct the place belong to the request before', () => {
  const known = (name) => ['discord', 'zoom', 'slack'].includes(name.toLowerCase());
  for (const [text, before, meant] of [
    ['No, I meant um on Discord.', 'Unmut me', 'Unmut me on Discord'], ['no on discord', 'unmute me', 'unmute me on discord'], ['not there, in Slack', 'mute my mic', 'mute my mic on Slack'],
    ['I meant in the Discord app', 'Unmute me on Zoom', 'Unmute me on Discord'], ['on Discord', 'write a poem', null], ['No, for Rome', 'mute me', null], ['put it on Discord', 'mute me', null], ['on Discord', '', null],
  ]) assert.equal(corrected(text, before, known), meant, text);
});

test('the AI gets every button, its state, and only the beginning of long lists', () => {
  const bounds = { x: 0, y: 0, width: 1920, height: 1080 }, { lines, more } = listed([...APPS.chat, ...APPS.editor], { at, bounds, most: 40, brief: true });
  assert.equal(lines.length + more, APPS.chat.length + APPS.editor.length);
  for (const start of ['button “Mute” ', 'button “User Settings” ', 'button without a name (help) ']) assert.ok(lines.some((line) => line.startsWith(start)), start);
  assert.match(lines.find((line) => line.includes('“Mute”')), / off$/);
  assert.match(lines.find((line) => line.includes('“Italic')), / on$/);
  assert.match(lines.find((line) => line.includes('“Paste”')), / grayed out$/);
  assert.ok(lines.filter((line) => line.startsWith('item')).length <= 12);
});

test('places are remembered with the way to them, but no content and no web pages', async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-map-')), file = path.join(folder, 'maps.json');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const maps = new AppMaps(file), first = { app: 'Chat', controls: [box('User Settings', 1, 1), box('Mute', 50, 1), box('Sam Miller', 1, 90, { kind: 'item' }), box('sam@example.com', 1, 120)] };
  maps.see(first);
  maps.click(first, first.controls[0]);
  const second = { app: 'Chat', controls: [box('Back', 1, 1), box('Voice & Video', 1, 60), box('Mute', 50, 1)] };
  maps.see(second);
  maps.click(second, second.controls[1]);
  maps.see({ app: 'Chat', controls: [box('Back', 1, 1), box('Input Sensitivity', 90, 60, { kind: 'slider' })] });
  assert.deepEqual(maps.find(understand('open voice and video'.replace('and', '&')), first), { name: 'Voice & Video', path: ['User Settings'] });
  assert.deepEqual(maps.find(understand('go to the input sensitivity'), first).path, ['User Settings', 'Voice & Video']);
  assert.ok(maps.hidden(first).includes('“Voice & Video” by “User Settings”'));
  assert.equal(maps.find(understand('open the billing page'), first), null);
  maps.see({ app: 'chrome', controls: [box('Pay now', 1, 1)] }, { web: true });
  await maps.write();
  const kept = readFileSync(file, 'utf8');
  assert.ok(kept.includes('Voice & Video') && !/Sam Miller|example\.com|Pay now/.test(kept));
  const again = new AppMaps(file);
  await again.load();
  assert.equal(again.find(understand('go to the input sensitivity'), first).path.length, 2);
  await again.clear();
  assert.equal(readFileSync(file, 'utf8'), '{}');
  const off = new AppMaps(file, { on: () => false });
  off.see(first);
  assert.equal(off.apps.size, 0);
});

// A pretend chat app in which a click changes what is there.
function desktop({ app = 'Chat', front = app } = {}) {
  const clicks = [], state = { front, muted: false, page: 'main' };
  const controls = () => state.front !== app ? [box('Bin', 5, 5), box('Reply', 50, 5)] : state.page === 'main'
    ? [...items(60, 'Server', 5), box('Mute', 150, 1000, { on: state.muted }), box('User Settings', 230, 1000)] : [box('Close', 1800, 10), box('Voice & Video', 20, 300), box('Appearance', 20, 340)];
  const seen = () => ({ foreground: state.front === app ? '1' : '2', process: 10, own: false, title: state.front, app: state.front, here: true, display: 'D', bounds: { x: 0, y: 0, width: 1920, height: 1080 } });
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    async request(method, fields = {}) {
      if (method === 'action') {
        const x = fields.action.x * 1919 / 1000, y = fields.action.y * 1079 / 1000, hit = controls().find((one) => x >= one.x && x <= one.x + one.width && y >= one.y && y <= one.y + one.height);
        clicks.push(hit?.name);
        if (hit?.name === 'Mute') state.muted = !state.muted;
        if (hit?.name === 'User Settings') state.page = 'settings';
      }
      if (method === 'state') return seen();
      if (method === 'controls') return { ...seen(), controls: controls(), rest: [], text: '' };
      return method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : ['findWindows', 'apps'].includes(method) ? [] : true;
    },
  });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {} });
  controller.plan.meaning = { sense, alike: () => null };
  controller.plan.installed = [{ name: 'Chat' }, { name: 'Mail' }];
  const session = controller.start('Test', 'Test', 'control');
  return { controller, session, clicks, state, steps: (text, understood, before) => controller.plan.stepsFor(text, understood, false, before), run: (list) => controller.runTool(session, 'run_plan', { steps: list }, undefined, true).then(({ text }) => text) };
}

test('a clear request is done on this PC, and an unclear one is not touched', { skip: !sense }, async () => {
  const task = desktop();
  const steps = await task.steps('mute me on Chat');
  assert.deepEqual(steps, [{ do: 'use', request: 'mute me', seconds: 1 }]);
  assert.deepEqual((await task.run(steps)).completed, ['clicked “Mute”']);
  assert.deepEqual([task.clicks, task.state.muted], [['Mute'], true]);
  // It is muted now, so nothing is clicked.
  assert.match((await task.run(await task.steps('mute my microphone'))).completed[0], /already on/);
  assert.equal(task.clicks.length, 1);
  await task.run(await task.steps('unmute'));
  assert.equal(task.state.muted, false);
  for (const text of ['mute Sam', 'write hello', 'how do I mute myself?']) assert.equal(await task.steps(text), null, text);
  // Plain words that were understood as something else stay what they are.
  assert.equal(await task.steps('mute', [{ do: 'pc', target: 'mute' }]), null);
  // The place says more than a click on “thing”.
  assert.equal(await task.steps('click the thing at the bottom left', [{ do: 'click', target: 'thing' }]), false);
});

test('a place behind another control is reached when the way is known', { skip: !sense }, async () => {
  const task = desktop();
  task.controller.plan.maps = new AppMaps(path.join(os.tmpdir(), 'never-written-' + process.pid + '.json'));
  task.controller.plan.maps.save = () => {};
  assert.equal(await task.steps('open the appearance'), null);
  await task.run([{ do: 'click', target: 'User Settings' }]);
  await task.controller.plan.controls(false, false);
  task.state.page = 'main';
  const { completed } = await task.run(await task.steps('open the appearance'));
  assert.deepEqual(completed, ['clicked “User Settings”, then clicked “Appearance”']);
});

test('another app is only opened first for something that apps have', { skip: !sense }, async () => {
  const task = desktop({ front: 'Mail' });
  assert.deepEqual((await task.steps('open Chat and mute me')).map((step) => step.do), ['open_app', 'use']);
  assert.equal(await task.steps('open Chat and congratulate Sam'), null);
  // A moment later the same thing without the app's name is still about that app, and only the same thing.
  assert.deepEqual(await task.steps('unmute me'), [{ do: 'open_app', target: 'Chat' }, { do: 'use', request: 'unmute me', seconds: 3 }]);
  assert.equal(await task.steps('open the settings'), null);
  assert.equal(await desktop({ front: 'Mail' }).steps('unmute me'), null);
  assert.deepEqual((await desktop({ front: 'Mail' }).steps('No, I meant on Chat', undefined, 'unmute me')).map((step) => step.target ?? step.request), ['Chat', 'unmute me']);
  // The app is meant, also when there is a button with that name.
  assert.equal(await desktop({ app: 'Mute' }).steps('open a chat'), null);
});

test('words heard without the name are plain when they name an app that is here', { skip: !sense }, async () => {
  const { plan } = desktop().controller;
  assert.equal(await plan.isPlain('open Chat', [{ do: 'open_app', target: 'Chat' }]), true);
  assert.equal(await plan.isPlain('open the door', [{ do: 'open_app', target: 'the door' }]), false);
  assert.equal(await plan.isPlain('scroll down', [{ do: 'scroll' }]), false);
  assert.equal(await plan.isPlain('mute me', null), true);
  assert.equal(await plan.isPlain('did you see that?', null), false);
});
