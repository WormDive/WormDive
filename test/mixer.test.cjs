const assert = require('node:assert/strict');
const test = require('node:test');
const { parseCommand } = require('../src/local-commands.cjs');
const { quiet } = require('../src/pc-words.cjs');
const { Pc } = require('../src/pc.cjs');
const { knowApps, mixerWords } = require('../src/mixer.cjs');

const APPS = ['Spotify', 'Discord', 'Google Chrome', 'OBS Studio', 'Camera', 'Xbox Game Bar', 'Blender'];
test.beforeEach(() => knowApps(APPS));
test.after(() => knowApps([]));
const said = (text) => { const steps = parseCommand(text); return steps && steps.map(({ do: what, target, text: name, change, amount, than, except, size }) => what === 'pc' ? [target, change, name, amount, than, except, size].filter((part) => part !== undefined).join(' ') : what).join(', '); };

// A mixer that only exists here. Nothing in this file reaches the sound of the PC.
function mixer(apps, more = {}) {
  const sent = [], state = { speakers: { level: 60, muted: false }, inputs: [{ id: 'a', name: 'Microphone (Yeti)', current: true }, { id: 'b', name: 'Headset Microphone (HyperX)' }], ...more };
  const all = apps.map((app) => ({ id: app.name.toLowerCase(), file: app.name + '.exe', title: '', level: 100, muted: false, sounds: true, playing: false, listening: false, own: false, game: false, front: false, full: false, windows: false, ...app }));
  const pc = new Pc({ ownMicrophone: more.ownMicrophone, native: { request: async (method, fields) => {
    if (method === 'browsers') return [{ name: 'Chrome', command: '"C:\\Apps\\Google Chrome.exe" --single "%1"' }];
    if (fields.act === 'inputs') return state.inputs.map((item) => ({ ...item }));
    if (fields.act === 'volume') return { level: 80, muted: !!more.micMuted };
    if (fields.act === 'output') { sent.push(fields); if (!more.stuck) for (const item of state.inputs) item.current = item.id === fields.id; return true; }
    assert.equal(fields.act, 'mixer');
    for (const { id, to, mute } of fields.set ?? []) { sent.push({ id, ...(to !== undefined && { to }), ...(mute !== undefined && { mute }) }); const app = all.find((item) => item.id === id); if (more.stuck) continue; if (to !== undefined) app.level = to; if (mute !== undefined) app.muted = mute; }
    return { apps: all.map((app) => ({ ...app })), speakers: state.speakers };
  } } });
  return { sent, all, say: async (text) => { const answers = []; for (const step of parseCommand(text) ?? assert.fail('not understood: ' + text)) answers.push(await pc.do(step)); return answers.join(' '); }, ai: (text, target = 'app sound') => pc.do({ do: 'pc', target, text }) };
}
const evening = () => mixer([{ name: 'Spotify', level: 80, playing: true }, { name: 'Discord', level: 50, listening: true, playing: true }, { name: 'Google Chrome' }, { name: 'Space Race', level: 90, game: true, playing: true }, { name: 'WormDive', own: true }, { name: 'System sounds', id: 'windows', windows: true }]);

test('The sound of one app is understood however it is said', () => {
  const cases = {
    'app sound mute Spotify': ['mute Spotify', 'Can you mute spotify please?', 'silence Spotify', 'turn off the sound of Spotify', 'turn Spotify’s sound off', 'turn the sound off in Spotify', 'put Spotify on mute', 'mute the Spotify app', 'mute the sound of Spotify'],
    'app sound unmute Google Chrome': ['unmute Chrome', 'take Chrome off mute', 'turn Chrome’s sound back on', 'turn the sound of Chrome on'],
    'app sound down Discord': ['turn Discord down', 'turn down Discord', 'make Discord quieter', 'Discord is too loud', 'Discord is way too loud', 'lower the volume of Discord', 'reduce Discord’s volume', 'turn the Discord volume down', 'bring the volume of Discord down'],
    'app sound up Discord': ['turn Discord up', 'make Discord louder', 'Discord is too quiet', 'raise the volume of Discord', 'turn up the sound of Discord', 'more sound from Discord'],
    'app sound down Spotify bit': ['turn Spotify down a bit', 'make Spotify a little quieter', 'turn down Spotify slightly'],
    'app sound down Spotify half': ['cut the volume of Spotify in half', 'halve Spotify’s volume'],
    'app sound set Spotify 30': ['set Spotify’s volume to 30%', 'turn Spotify down to 30', 'set the volume of Spotify to thirty percent', 'Spotify volume 30'],
    'app sound mute browser': ['mute the browser', 'mute my web browser'], 'app sound down game': ['turn the game down', 'the game is too loud', 'turn down the game'], 'app sound up call': ['turn up the call', 'make the call louder'],
    'app sound down game call': ['make the game quieter than the call', 'the game is louder than the call', 'I can’t hear the call over the game', 'the game is drowning out the call', 'turn the game down lower than the call'],
    'app sound mute all call': ['mute everything except the call', 'mute all apps but the call', 'I only want to hear the call'], 'app sound mute front': ['mute this app', 'mute the current app'], 'app sound unmute all': ['unmute all apps', 'unmute every app'], 'app sound mute windows': ['mute the system sounds', 'mute notification sounds'],
    mixer: ['what app is making that noise?', 'which apps are playing sound', 'where is that sound coming from?'], 'mixer listening': ['what is using my microphone?', 'which app is listening to my mic'], 'mixer Spotify': ['how loud is Spotify?', 'is Spotify muted?'],
  };
  for (const [wanted, texts] of Object.entries(cases)) for (const text of texts) assert.equal(said(text), wanted, text);
  assert.equal(said('mute Spotify and turn on dark mode'), 'app sound mute Spotify, dark mode');
});

test('The PC, the microphone, people, and buttons in an app are not taken for an app', () => {
  for (const text of ['mute', 'mute it', 'mute everything', 'mute the sound', 'mute my PC']) assert.equal(said(text), 'mute on', text);
  for (const text of ['mute my mic', 'mute my microphone', 'turn my mic off']) assert.equal(said(text), 'microphone off', text);
  for (const text of ['turn it down', 'turn the volume down', 'turn the music down']) assert.equal(said(text), 'press', text);
  for (const text of ['mute me', 'mute me on Discord', 'mute Sam', 'mute him', 'mute everyone', 'mute the call', 'unmute the meeting', 'mute the video', 'mute the tab', 'mute this channel', 'mute the channel in Discord', 'mute Discord notifications', 'mute Sam on Discord', 'mute Spotify for 5 minutes', 'mute Spotify when I talk',
    'don’t mute Spotify', 'how do I mute Discord?', 'turn down the offer', 'turn the lights down', 'turn up the heat', 'make the camera louder', 'my neighbour is too loud', 'this is too loud', 'the mic is too loud', 'the call is too long', 'Discord is too expensive', 'make Discord better than Spotify', 'turn off Discord', 'bring up Spotify', 'put Spotify down', 'take Spotify down', 'crank up Spotify', 'put this window down'])
    assert.doesNotMatch(said(text) ?? '', /app sound|mixer/, text);
  assert.equal(said('set Blender to 50%'), 'set', 'That can be its zoom');
  assert.ok(quiet(parseCommand('which apps are playing sound')) && !quiet(parseCommand('mute Spotify')));
});

test('Only the app that is meant is changed, and the answer says how it is now', async () => {
  let room = evening();
  assert.equal(await room.say('turn Spotify down'), 'Spotify is now at 48%.');
  assert.deepEqual(room.sent, [{ id: 'spotify', to: 48 }]);
  assert.equal(await room.say('mute the browser'), 'Google Chrome is muted.');
  assert.equal(await room.say('mute Chrome'), 'Google Chrome is already muted.');
  assert.equal(await room.say('unmute the browser'), 'Google Chrome is on again.');
  assert.match(await room.say('turn Chrome up'), /already as loud as Windows lets it be\. The volume of the PC itself is at 60%/);
  room = evening();
  assert.equal(await room.say('make the game quieter than the call'), 'Space Race is now at 30%, and Discord is at 50%.');
  assert.deepEqual(room.sent, [{ id: 'space race', to: 30 }]);
  room = evening();
  assert.equal(await room.say('make the call louder than the game'), 'Discord is now at 100%, and Space Race is at 60%.');
  room = evening();
  assert.match(await room.say('mute everything except the call'), /^Spotify, Google Chrome and Space Race are muted\. Discord stays on\.$/);
  assert.ok(!room.sent.some(({ id }) => ['wormdive', 'windows', 'discord'].includes(id)), 'Not itself, not Windows, and not the call');
  assert.equal(await room.say('unmute all apps'), '4 apps are on again.');
  assert.match(await room.say('what app is making that noise?'), /^Sound comes from Spotify \(80%\), Discord \(50%\) and Space Race \(90%\)\. Quiet at the moment: Google Chrome \(100%\)\.$/);
  assert.equal(await room.say('what is using my microphone?'), 'Discord is using a microphone.');
});

test('What is not clear changes nothing and names what there is', async () => {
  let room = mixer([{ name: 'Spotify' }, { name: 'Discord' }]);
  await assert.rejects(room.say('turn the call down'), /no call was found.*Spotify and Discord/);
  await assert.rejects(room.say('mute the game'), /not clear which app is the game/);
  await assert.rejects(room.say('mute Blender'), /made no sound yet/);
  await assert.rejects(room.ai('turn Spotify into a frog'), /Say it like/);
  await assert.rejects(room.say('make Spotify quieter than Spotify'), /one volume/);
  assert.deepEqual(room.sent, []);
  room = mixer([{ name: 'One', game: true }, { name: 'Two', game: true }]);
  await assert.rejects(room.say('mute the game'), /More than one game/);
  // The one that plays is the one that is heard.
  room = mixer([{ name: 'One', game: true }, { name: 'Two', game: true, playing: true }]);
  assert.equal(await room.say('mute the game'), 'Two is muted.');
  // A game that Windows does not know fills the screen.
  room = mixer([{ name: 'Odd', front: true, full: true }, { name: 'Google Chrome', playing: true }]);
  assert.equal(await room.say('mute the game'), 'Odd is muted.');
  room = mixer([{ name: 'Google Chrome', front: true, full: true }]);
  await assert.rejects(room.say('mute the game'), /not clear/);
  // What did not happen is not told as done.
  await assert.rejects(mixer([{ name: 'Spotify' }], { stuck: true }).say('mute Spotify'), /did not take/);
});

test('An AI says it in a sentence, with any name', async () => {
  const room = mixer([{ name: 'OpenJDK Platform binary', title: 'Blocks 1.21' }, { name: 'Google Chrome', title: 'Blocks trailer' }, { name: 'Discord', listening: true }]);
  assert.equal(await room.ai('turn Blocks down to 40%'), 'OpenJDK Platform binary is now at 40%.');
  assert.equal(await room.ai('mute the call'), 'Discord is muted.');
  assert.match(await room.ai(undefined), /No app is playing a sound right now\. Quiet at the moment/);
  assert.equal(mixerWords('mute Sam'), undefined);
  assert.equal(mixerWords('mute Sam', true).text, 'sam');
});

test('Muted PC speakers are named as the reason that an app stays silent', async () => {
  assert.match(await mixer([{ name: 'Spotify', muted: true }], { speakers: { level: 40, muted: true } }).say('unmute Spotify'), /on again\. The sound of the PC itself is muted\./);
  assert.match(await mixer([{ name: 'Spotify', muted: true, level: 0 }]).say('unmute Spotify'), /on again/);
});

test('Which microphone is used is told, and another one is chosen', async () => {
  for (const text of ['which microphone am I using?', 'what mic is active', 'what’s my microphone?', 'list my microphones', 'is my mic muted?', 'which microphone is in use']) assert.equal(said(text), 'microphones', text);
  for (const [text, name] of [['switch my mic to the headset', 'headset'], ['use the headset microphone', 'headset'], ['use my headset as my microphone', 'headset'], ['change the microphone to Yeti', 'yeti'], ['use the mic of my webcam', 'webcam'], ['switch to the other microphone', 'other']]) assert.equal(said(text), 'input ' + name, text);
  for (const text of ['change my mic to 50', 'which microphone should I buy?', 'use my headset', 'switch the sound to my headset', 'change the microphone in Discord to Yeti', 'switch my mic to the headset in Discord', 'open Discord and change my mic to the headset', 'use my microphone']) assert.doesNotMatch(said(text) ?? '', /input|microphones/, text);
  let room = mixer([]);
  assert.equal(await room.say('which microphone am I using?'), 'The microphone is Microphone (Yeti). There is also Headset Microphone (HyperX).');
  assert.match(await room.say('switch my mic to my earbuds'), /^The microphone is Headset Microphone \(HyperX\) now\./);
  assert.deepEqual(room.sent, [{ act: 'output', id: 'b' }]);
  assert.match(await room.say('switch to the other microphone'), /Yeti\) now/);
  assert.match(await room.say('change the microphone to Yeti'), /already/);
  await assert.rejects(room.say('change the microphone to the kitchen'), /not clear which microphone.*Yeti.*HyperX/);
  assert.match(await room.ai(undefined, 'input'), /^The microphone is/);
  room = mixer([], { ownMicrophone: () => 'Headset Microphone (HyperX) (0951:1234)', micMuted: true });
  assert.match(await room.say('which microphone am I using?'), /Yeti\), and it is muted\. I listen with Headset Microphone/);
  await assert.rejects(mixer([], { stuck: true }).say('use the headset microphone'), /did not switch/);
});
