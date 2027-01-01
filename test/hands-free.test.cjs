const assert = require('node:assert/strict');
const test = require('node:test');
const { execFileSync } = require('node:child_process');
const { tmpdir } = require('node:os');
const { LocalSpeech } = require('../src/local-speech.cjs');
const { runInNewContext } = require('node:vm');
const { withoutNods } = require('../src/echo.cjs');
const { pauseFor } = require('../src/turn-end.cjs');
const { parseWake, parseFollowUp } = require('../src/wake-phrase.cjs');
const { SpeechSegmenter } = require('../src/ui/segmenter.js');
const { VoiceWatch } = require('../src/voice-watch.cjs');
const { existsSync, mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');

const models = join(__dirname, '..', 'build', 'voice-model');

test('only speech addressed to WormDive becomes a command', () => {
  for (const [heard, command] of [
    ['WormDive, open Notepad.', 'open Notepad.'],
    ['Hey, worm dive. Open Notepad.', 'Open Notepad.'],
    ['Okay Warm Dive click Save', 'click Save'],
    ['And then we left. Hey Worm Drive, scroll down.', 'scroll down.'],
  ]) assert.deepEqual(parseWake(heard), { kind: 'command', text: command });
  for (const heard of ['Open Notepad.', 'The worm dived under the soil.', 'I like WormDive a lot.', 'Warm drinks are nice.', ''])
    assert.equal(parseWake(heard).kind, 'ignore', heard);
  assert.equal(parseWake('Hey WormDive.').kind, 'wake');
  assert.equal(parseWake('WormDive, stop.').kind, 'stop');
  assert.equal(parseWake('WormDive, stop the music in Spotify').kind, 'command');
});

test('the next phrase counts after the name is said alone', () => {
  assert.deepEqual(parseWake('Open Notepad.', true), { kind: 'command', text: 'Open Notepad.' });
  assert.equal(parseWake('never mind', true).kind, 'stop');
  assert.equal(parseWake('...', true).kind, 'ignore');
});

test('utterances are split on silence, keep their first word, and ignore clicks and steady noise', () => {
  const segmenter = new SpeechSegmenter();
  const feed = (seconds, amplitude) => {
    const found = [];
    for (let i = 0; i < seconds * 16000 / 1024; i++) {
      const clip = segmenter.push(Float32Array.from({ length: 1024 }, (_, n) => amplitude * Math.sin(n * 0.3)));
      if (clip) found.push(clip.length / 16000);
    }
    return found;
  };
  assert.deepEqual(feed(2, 0.001), []);
  assert.deepEqual(feed(2, 0.2), []);
  const [length, ...rest] = feed(2, 0.001);
  assert.deepEqual(rest, []);
  assert.ok(length > 2.7 && length < 3.5, 'Speech with its lead-in: ' + length);
  feed(1, 0.2);
  assert.equal(segmenter.soFar(), null, 'Nothing is offered mid-word');
  feed(0.4, 0.001);
  assert.ok(segmenter.soFar().length > 16000, 'A short pause offers what was said so far');
  assert.equal(segmenter.soFar(), null, 'Once per pause');
  feed(0.6, 0.001);
  assert.equal(segmenter.same, true);
  feed(0.12, 0.3);
  assert.deepEqual(feed(2, 0.001), [], 'A click is not speech');
  feed(40, 0.03);
  assert.deepEqual(feed(20, 0.03), [], 'A fan is not speech');
  assert.equal(new SpeechSegmenter({ maximum: 3 }).push(new Float32Array(1024)), null);
});

test('with a speech detector, loud noise neither keeps an utterance open nor becomes one', () => {
  const segmenter = new SpeechSegmenter();
  const feed = (seconds, amplitude, voice) => {
    const found = [];
    for (let i = 0; i < seconds * 16000 / 1024; i++) {
      const clip = segmenter.push(Float32Array.from({ length: 1024 }, (_, n) => amplitude * Math.sin(n * 0.3)), voice);
      if (clip) found.push(clip.length / 16000);
    }
    return found;
  };
  assert.deepEqual(feed(6, 0.2, false), [], 'Loud noise is not a request');
  assert.deepEqual(feed(2, 0.2, true), []);
  const [length, ...rest] = feed(4, 0.2, false);
  assert.deepEqual(rest, []);
  assert.ok(length > 2.7 && length < 4, 'It ends although the noise goes on: ' + length);
  feed(1, 0.003, true);
  assert.equal(feed(2, 0.003, false).length, 1, 'A soft voice counts');
});

test('the speech detector tells a voice from noise, and says nothing when it cannot run', { skip: !existsSync(join(models, 'silero_vad.onnx')) }, async (t) => {
  const watch = new VoiceWatch(models);
  t.after(() => watch.close());
  let heard = false;
  for (let i = 0; i < 40; i++) heard ||= await watch.hear('request', Float32Array.from({ length: 1024 }, () => (Math.random() - 0.5) * 0.3).buffer, i === 0);
  assert.equal(heard, false);
  watch.rest();
  assert.equal(watch.worker, null);
  assert.equal(await watch.hear('request', new Float32Array(1024).buffer, true), false, 'It starts again after a rest');
  const said = [];
  const broken = new VoiceWatch(join(models, 'missing'), (text) => said.push(text));
  assert.equal(await broken.hear('request', new Float32Array(1024).buffer, true), null);
  assert.equal(await broken.hear('request', new Float32Array(1024).buffer), null);
  assert.equal(said.length, 1);
});

test('how long a silence is the end depends on what was said', () => {
  for (const text of ['You’ll see that I have a.', 'I wanna say...', 'I want you to send...', 'And then I want you to send Dan a message.', 'Okay, so now what I want you to send him is that',
    'Open Discord and', 'Tell him', 'Tell Dan.', 'I need you to', 'So click on the,'])
    assert.ok(pauseFor(text) >= 3, text);
  for (const text of ['Open up Discord.', 'Click Save', 'Scroll down.', 'stop', 'hold on', 'yes']) assert.ok(pauseFor(text) <= 0.8, text);
  for (const text of ['No, we need to edit it.', 'What is this for?', 'Make the heart bigger.']) assert.equal(pauseFor(text), 1.1, text);
  assert.ok(pauseFor('Skydive is cooked.', true) > pauseFor('Skydive is cooked.'), 'After a question, any words can be the start of the answer');
  assert.ok(pauseFor('...') > 0);
});

test('a pause to think does not end a request, and a finished one does not wait', () => {
  const segmenter = new SpeechSegmenter({ silence: 4, maximum: 60 });
  const feed = (seconds, voice) => {
    for (let i = 0; i < seconds * 16000 / 1024; i++) {
      const clip = segmenter.push(new Float32Array(1024).fill(voice ? 0.2 : 0.001), voice);
      if (clip) return i * 1024 / 16000;
    }
    return null;
  };
  feed(1, true);
  assert.equal(feed(0.4, false), null);
  assert.ok(segmenter.soFar());
  const first = segmenter.pauses;
  segmenter.settle(first, 3.5);
  assert.equal(feed(2, false), null, 'It waits for the rest');
  feed(1, true);
  segmenter.settle(first, 0.6);
  assert.equal(feed(1, false), null, 'What was known about the pause before does not count for this one');
  assert.ok(segmenter.soFar());
  segmenter.settle(segmenter.pauses, 0.8);
  assert.ok(feed(1, false) < 0.1, 'It ends as soon as the words are known to be complete');
  assert.equal(segmenter.same, true);
});

test('talking about WormDive keeps its name in the words', () => {
  for (const text of ['WormDive is on top.', 'WormDive and Skydive', 'WormDive’s on top']) {
    assert.equal(parseWake(text).kind, 'ignore', text);
    assert.equal(parseFollowUp(text, 'WormDive', 'done', true).text, text);
  }
  assert.equal(parseWake('WormDive, is it open?').text, 'is it open?');
  assert.equal(parseWake('WormDive can you open Discord').text, 'can you open Discord');
});

test('speech longer than half a minute is understood to the end', { skip: !existsSync(join(models, 'encoder.int8.onnx')) || process.platform !== 'win32' }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'wormdive-long-'));
  const speech = new LocalSpeech(models);
  t.after(() => { speech.close(); rmSync(folder, { recursive: true, force: true }); });
  const file = join(folder, 'long.wav'), words = 'The first word is banana. ' + 'We walk along the quiet river and look at the old stone bridge. '.repeat(9) + 'The last word is elephant.';
  execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -A System.Speech; $s = New-Object Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${file}', (New-Object Speech.AudioFormat.SpeechAudioFormatInfo(16000, 'Sixteen', 'Mono'))); $s.Speak('${words}'); $s.Dispose()`]);
  const wave = readFileSync(file), samples = Float32Array.from({ length: (wave.length - 46) >> 1 }, (_, i) => wave.readInt16LE(46 + i * 2) / 32768);
  assert.ok(samples.length > 30 * 16000);
  const text = await speech.transcribe(samples.buffer, AbortSignal.timeout(60_000));
  assert.match(text, /banana[^]*elephant/i);
  assert.ok((text.match(/bridge/gi) ?? []).length >= 8, text);
});

test('small sounds come in a pause after some talking, quietly spaced, and only when wanted', async () => {
  const run = async (given) => {
    const state = { replyVoice: 'bella', ...given };
    let now = 0, apply;
    const made = [];
    const window = { wormdive: { on: (_, listener) => { apply = listener; }, call: async (name, { text } = {}) => name === 'state' ? state : { samples: Object.assign(new Float32Array(10), { text }), rate: 24000 } },
      wormdiveSound: { useSpeaker: async () => {}, play: async (_, source, wanted) => { if (wanted()) made.push(source.buffer.text); } }, };
    const node = { connect: (next) => next, gain: {} };
    runInNewContext(readFileSync(join(__dirname, '..', 'src', 'ui', 'nods.js'), 'utf8'), { window, performance: { now: () => now }, Float32Array, setTimeout: (done) => setTimeout(done, 1),
      AudioContext: class { createBuffer() { return { copyToChannel(samples) { this.text = samples.text; } }; } createBufferSource() { return { ...node }; } createGain() { return { ...node }; } } });
    apply(state);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const listener = window.wormdiveNods.listener();
    const talk = async (seconds, voice) => { for (let i = 0; i < seconds * 10; i++) { now += 100; listener.hear(0.1, voice); } await new Promise((resolve) => setTimeout(resolve, 5)); };
    await talk(4, true); await talk(1, false);
    const short = made.length;
    await talk(5, true);
    const during = made.length;
    await talk(3, false);
    const once = made.length;
    await talk(4, true); await talk(3, false);
    listener.encourage();
    listener.encourage();
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { short, during, once, all: made, taken: listener.take(), after: listener.take() };
  };
  const { short, during, once, all, taken, after } = await run({ nods: true, handsFree: true, needName: false });
  assert.deepEqual([short, during, once, all.length], [0, 0, 1, 2], 'Not after a short request, not over the voice, once in a long story, and once while the user thinks');
  assert.notEqual(all[0], all[1]);
  assert.ok(taken.length === 2 && after.length <= 1);
  assert.equal((await run({ nods: false, handsFree: true })).all.length, 0);
  assert.equal((await run({ nods: true, handsFree: true, meeting: true })).all.length, 0);
  assert.equal((await run({ nods: true, handsFree: true, review: {} })).all.length, 0, 'It could sound like an answer');
  assert.equal((await run({ nods: true, handsFree: true, needName: true })).all.length, 0, 'Talk in the room gets no answer');
});

test('the small sounds never become part of the request', () => {
  assert.equal(withoutNods('I want you to send Dan a message. Mhm. Tell him it works.', ['Mhm.']), 'I want you to send Dan a message. Tell him it works.');
  assert.equal(withoutNods('Open the second tab. Mm hmm.', ['Mm-hmm.']), 'Open the second tab.');
  assert.equal(withoutNods('Click the right button.', ['Right.']), 'Click the right button.');
  assert.equal(withoutNods('Okay, open Discord', ['Okay.']), 'Okay, open Discord');
  assert.equal(withoutNods('Yeah.', ['Yeah.']), '');
  assert.equal(withoutNods('Send Dan a message. In him? Tell him it works.', ['Mm-hmm.']), 'Send Dan a message. Tell him it works.');
  assert.equal(withoutNods(null, ['Okay.']), null);
});

test('the hello fits the user', () => {
  const { hello } = require('../src/small-talk.cjs');
  const { parsePersonality } = require('../src/personality.cjs');
  assert.match(hello({ name: 'Sam' }, () => 0.5), /\bSam\b/);
  assert.match(hello({ hour: 8 }, () => 0), /^Good morning/);
  assert.equal(hello({ name: 'Sam', wishes: '# WORMDIVE.md\n\n- Greet me with ahoy, captain!' }), 'ahoy, captain!');
  assert.equal(parsePersonality('greet me with ahoy, captain').what, 'wish');
  assert.ok(hello({ recent: true }).length < 30);
});

test('Talk never sends the words of an earlier pause as the whole request', async () => {
  const { VoiceInput } = require('../src/voice-input.cjs');
  const voice = new VoiceInput(async (audio) => { await new Promise((resolve) => setTimeout(resolve, 20)); return audio.byteLength + ''; });
  const id = voice.begin(1), clip = (seconds) => new Float32Array(16000 * seconds).buffer;
  voice.ready(1, id);
  const first = voice.hearPart(1, id, clip(1));
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = voice.hearPart(1, id, clip(2)), third = voice.hearPart(1, id, clip(3));
  assert.equal(await voice.finish(1, id, clip(3), true), 3 * 64000 + '');
  assert.deepEqual([await first, await second, await third], [64000 + '', null, 3 * 64000 + '']);
});

test('the name and "stop" are heard right after another sentence', () => {
  assert.deepEqual(parseWake('I’m hungry. WormDive, open Discord.'), { kind: 'command', text: 'open Discord.' });
  assert.equal(parseWake('I saw it. WormDive is the best.').kind, 'ignore');
  assert.equal(parseFollowUp('Not that one. Stop.', undefined, 'during').kind, 'stop');
});

// The part of the main process that opens and closes the microphone, with everything around it left out.
function microphone(settings = { followUps: true }) {
  const source = readFileSync(join(__dirname, '..', 'src', 'main.cjs'), 'utf8').replaceAll('\r\n', '\n');
  const part = source.slice(source.indexOf('function listenForFollowUp('), source.indexOf('function understand('));
  const controller = { session: null, snapshot: () => ({}), message() {}, reportError() {} };
  const quiet = () => {}, world = { settings, controller, handsFree: null, voiceInput: { phase: 'idle', cancel: quiet }, localSpeech: { prepare: quiet }, renderState: quiet, showReply: quiet, send: quiet,
    friendly: () => false, meeting: null, liveTalk: { deaf() { world.deaf = true; } }, bubbleVisible: false, setTimeout: () => 0, clearTimeout: quiet, Date, Math, Infinity, FOLLOW_UP_TIME: 60_000, OPENING_TIME: 60_000 };
  runInNewContext(part, world);
  return { world, controller };
}

test('only the user opens the microphone, whatever a task does', () => {
  const { world, controller } = microphone();
  // Asked with the key for talking, and the microphone is off again. Each step, a question, and the end of the task leave it that way.
  controller.session = { spoken: true };
  world.listenForFollowUp();
  world.holdMessage('Send Dan a message');
  controller.session = null;
  world.listenForFollowUp();
  assert.equal(world.handsFree, null, 'After talking with the key');
  // With hands-free on, changes count during the task, until it is turned off.
  world.setHandsFree(true);
  controller.session = { spoken: true };
  world.listenForFollowUp();
  assert.equal(world.handsFree.followUntil, Infinity);
  world.setHandsFree(false);
  assert.ok(world.deaf, 'Live talk hears nothing more either');
  world.listenForFollowUp();
  controller.session = null;
  world.listenForFollowUp();
  assert.equal(world.handsFree, null, 'After turning hands-free off');
});

// The page of the bar with everything around its microphone button left out.
function button(state) {
  const calls = [], listeners = {}, element = () => new Proxy({ classList: { toggle() {}, contains: (name) => name === 'hud' }, dataset: {}, style: {}, value: '', querySelector: element, querySelectorAll: () => [], addEventListener() {}, setAttribute() {} }, {});
  const document = { querySelector: element, body: element(), addEventListener() {} };
  let now = 0;
  const track = { stop() { calls.push('microphone closed'); }, addEventListener() {} };
  class AudioContext { createAnalyser() { return {}; } createMediaStreamSource() { return { connect() {} }; } resume() { return Promise.resolve(); } close() { return Promise.resolve(); } }
  const api = { call: async (name, value) => { calls.push(name + (typeof value === 'boolean' ? ' ' + value : '')); return name === 'state' ? state : name === 'voice-start' ? 'id' : true; }, on: (name, run) => { listeners[name] = run; }, voiceLevel() {}, voiceMode() {} };
  const window = { wormdive: api, addEventListener() {}, dispatchEvent() {}, wormdiveSound: { meter: () => ({ push() {}, clear() {} }), levelOf: () => 0, voiceWatch: () => ({ hear() {}, restart() {} }), openMicrophone: async () => ({ getTracks: () => [track] }),
    tap: async () => ({ disconnect() {}, connect() {}, port: { postMessage() {} } }) } };
  runInNewContext(readFileSync(join(__dirname, '..', 'src', 'ui', 'microphone.js'), 'utf8'), { window, document, AudioContext, Float32Array, performance: { now: () => now }, setTimeout: (run, time) => time === 150 && run(), clearTimeout() {}, setInterval: () => 1, clearInterval() {}, CustomEvent: class {}, Date, Math, Promise, Error });
  return { calls, press: async (held) => { listeners.talk(true); await new Promise(setImmediate); now += held; listeners.talk(false); await new Promise(setImmediate); await new Promise(setImmediate); } };
}

test('the key for talking turns the microphone off as well', async () => {
  const idle = { voicePhase: 'idle', handsFree: false, pushToTalk: true };
  // Pressed briefly: on with the first press, off with the second. Held: off when it is let go.
  const toggled = button(idle);
  await new Promise(setImmediate);
  await toggled.press(100);
  assert.ok(toggled.calls.includes('voice-start') && !toggled.calls.includes('microphone closed'));
  await toggled.press(100);
  assert.ok(toggled.calls.includes('microphone closed'));
  const held = button(idle);
  await new Promise(setImmediate);
  await held.press(900);
  assert.ok(held.calls.includes('microphone closed') && !held.calls.some((name) => name.startsWith('hands-free')));
  // With hands-free on, a short press is the same as a click on the button.
  const open = button({ ...idle, pushToTalk: false, handsFree: true });
  await new Promise(setImmediate);
  await open.press(100);
  assert.ok(open.calls.includes('hands-free false') && open.calls.includes('voice-cancel'), open.calls.join());
});
