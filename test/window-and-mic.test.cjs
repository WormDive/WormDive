const { EventEmitter } = require('node:events');
const assert = require('node:assert/strict');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { runInNewContext } = require('node:vm');
const { setTimeout: delay } = require('node:timers/promises');
const { VoiceInput, VoiceDraft, VoiceLine, SAMPLE_RATE, MAX_SECONDS } = require('../src/voice-input.cjs');
const { parseFollowUp, parseSignal, parseWake } = require('../src/wake-phrase.cjs');
const { stopsPlay } = require('../src/play-words.cjs');

function controllerFixture(mode) {
  const calls = [];
  const native = new EventEmitter();
  native.request = async (method, fields) => {
    calls.push({ method, fields });
    if (method === 'findWindows') return [{
      title: 'Windows test target', app: 'fixture.exe', handle: '441', process: 83, minimized: true, focused: false,
    }];
    return true;
  };
  const controller = new Controller(native, { speed: 'balanced', approvals: 'important' });
  controller.display = 'display-1';
  const session = { mode, generation: 1, abort: new AbortController() };
  controller.session = session;
  return { controller, session, native, calls };
}

test('window activation checks its identity, invalidates the previous frame and guards new keyboard input', async () => {
  const { controller, session, calls } = controllerFixture('control');
  session.frame = { id: 'old', foreground: '111', time: Date.now() };
  controller.activateWindow = async (window, check) => {
    assert.equal(window.handle, '441');
    await check();
  };
  const { text: { windows } } = await controller.runTool(session, 'find_windows', { query: 'test target' });
  const [target] = windows;
  assert.equal(target.handle, undefined);
  assert.equal(target.process, undefined);
  assert.equal(target.minimized, true);

  assert.deepEqual((await controller.runTool(session, 'focus_window', { windowId: target.windowId })).text,
    { title: target.title, performed: true });
  assert.equal(session.frame, null);
  assert.equal(session.focusedWindow, '441');
  assert.deepEqual(calls[1], { method: 'checkWindow', fields: {
    display: 'display-1', window: '441', process: 83, generation: 1,
  } });

  session.frame = { id: 'new', foreground: '111', time: Date.now() };
  await assert.rejects(controller.runTool(session, 'type_text', { frameId: 'new', text: 'Wrong window' }), /lost focus/);
  assert.ok(!calls.some(({ method }) => method === 'action'));
});

test('Guide mode can identify a named window and blocks changing its focus', async () => {
  const { controller, session, calls } = controllerFixture('guide');
  const { text } = await controller.runTool(session, 'find_windows', { query: 'test target' });
  await assert.rejects(controller.runTool(session, 'focus_window', { windowId: text.windows[0].windowId }), /guidance only/);
  assert.equal(calls.length, 1);
});

test('voice only accepts one released clip from the window that started it', async () => {
  const decoded = [];
  const voice = new VoiceInput(async (audio) => {
    decoded.push(audio.byteLength);
    return ' Recognized command ';
  });
  const sample = () => new Float32Array(SAMPLE_RATE).buffer;
  assert.equal(await voice.finish(7, 'invalid', sample()), null);
  const id = voice.begin(7);
  assert.equal(voice.canRecord(7), true);
  assert.equal(voice.canRecord(6), false);
  assert.equal(await voice.finish(6, id, sample()), null);
  assert.throws(() => voice.begin(8), /already open/);
  assert.equal(voice.ready(6, id), false);
  assert.equal(voice.ready(7, id), true);
  assert.equal(await voice.finish(7, id, sample()), 'Recognized command');
  assert.equal(await voice.finish(7, id, sample()), null);
  assert.equal(voice.phase, 'idle');
  assert.deepEqual(decoded, [SAMPLE_RATE * 4]);
});

test('short, oversized, and cancelled clips cannot produce voice drafts', async () => {
  let complete;
  const voice = new VoiceInput(() => new Promise((resolve) => { complete = resolve; }));
  const short = voice.begin(7);
  voice.ready(7, short);
  assert.equal(await voice.finish(7, short, new Float32Array(20).buffer), '');
  const oversized = voice.begin(7);
  voice.ready(7, oversized);
  await assert.rejects(voice.finish(7, oversized, new Float32Array(SAMPLE_RATE * (MAX_SECONDS + 1)).buffer), /invalid/i);
  const active = voice.begin(7);
  voice.ready(7, active);
  const pending = voice.finish(7, active, new Float32Array(SAMPLE_RATE).buffer);
  assert.equal(voice.phase, 'transcribing');
  assert.equal(voice.canRecord(7), false);
  voice.cancel();
  complete('Discard this');
  assert.equal(await pending, null);
  assert.equal(voice.phase, 'idle');
});

test('one voice draft can be retried with its edits until the provider accepts it', () => {
  const drafts = new VoiceDraft();
  drafts.publish('Original transcription.');
  assert.equal(drafts.current.edited, false);
  const id = drafts.current.id;
  assert.throws(() => drafts.claim('another-id', 'A stale draft'), /changed/);
  const claimed = drafts.claim(id, 'Edited transcription.');
  assert.equal(drafts.current.sending, true);
  assert.throws(() => drafts.claim(id, 'Duplicate'), /already starting/);
  drafts.discard(id);
  assert.equal(drafts.current, claimed);
  drafts.settle(claimed, false);
  assert.equal(drafts.current.sending, false);
  assert.equal(drafts.current.text, 'Edited transcription.');
  const retried = drafts.claim(id, drafts.current.text);
  assert.equal(retried.edited, true);
  drafts.settle(retried, true);
  assert.equal(drafts.current, null);
  drafts.discard(undefined);
});

test('a recording can follow a command that is already running but cannot replace a different pending draft', async () => {
  const drafts = new VoiceDraft(), voice = new VoiceInput(async () => 'A correction');
  drafts.publish('First command');
  const first = drafts.claim(drafts.current.id, drafts.current.text);
  const id = voice.begin(7, first);
  assert.equal(voice.clip.follows, first);
  voice.ready(7, id);
  const follows = voice.clip.follows;
  const text = await voice.finish(7, id, new Float32Array(SAMPLE_RATE).buffer);
  assert.throws(() => drafts.publish(text), /current voice request/);
  drafts.publish(text, false, follows);
  const next = drafts.claim(drafts.current.id, drafts.current.text);
  drafts.settle(first, true);
  assert.equal(drafts.current, next);
  assert.throws(() => drafts.publish('Unrelated', false, first), /current voice request/);
  drafts.settle(next, false);
  assert.equal(drafts.current.text, 'A correction');
});

// The part of the main process that starts a recording and sends what was said. hold: how long each request takes to be sent.
function voiceMain({ session = null, autoSend = true, fails = () => false } = {}) {
  const source = readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8').replaceAll('\r\n', '\n');
  const part = (from, to) => { const at = source.indexOf(from), end = source.indexOf(to, at); assert.ok(at >= 0 && end > at, from); return source.slice(at, end); };
  const words = ['first words'], sent = [], composed = [], errors = [], gates = [], controller = { session, stops: 0, pauses: 0, reportError: (text) => text && errors.push(text), stop() { this.stops++; }, playing: () => null, letGo() {} };
  const world = {
    controller, VoiceLine, settings: { autoSend, wakeWord: 'WormDive' }, voiceDraft: new VoiceDraft(), voiceInput: new VoiceInput(async (audio) => words[audio.byteLength / 4 / SAMPLE_RATE - 1]), talkEarly: null, voiceMode: 'control', submitting: false, talkBegan: 0,
    parseFollowUp, parseWake, stopsPlay, signalOf: parseSignal, obey: (what) => { if (what !== 'pause' || !controller.session) return false; controller.pauses++; return true; }, withoutNods: (text) => text, showReply() {}, openComposer: async () => composed.push(world.voiceDraft.current.text),
    quickModel: { prepare() {} }, localSpeech: { prepare() {} }, replyVoice: { prepare() {} }, warmAi() {}, peekAhead() {}, Date, Promise,
    async submitPrompt({ text, draftId }) {
      if (world.submitting) throw new Error('A request is already starting.');
      world.submitting = true;
      const draft = world.voiceDraft.claim(draftId, text);
      try {
        await new Promise((resolve) => gates.push(resolve));
        if (fails(text)) throw new Error('No account.');
        controller.session ??= {};
        sent.push(text);
        // The AI answers later. Until then the draft is still on its way.
        setTimeout(() => world.voiceDraft.settle(draft, true), 60);
      } catch (error) { world.voiceDraft.settle(draft, false); throw error; } finally { world.submitting = false; }
    },
  };
  runInNewContext(part('const inGame = ', '// Whether words during a game are about') + part('const voiceLine = ', '\n') + '\n' + part('async function finishVoice(', '// While hands-free is on, a change') + '\nfunction begin(id) { switch (0) { ' + part("case 'voice-start': {", "case 'voice-ready'").replace("case 'voice-start'", 'case 0') + ' } }', world);
  const start = () => { const id = world.begin(7); world.voiceInput.ready(7, id); return id; };
  // Which words are meant goes by the length, so each recording has its own.
  const finish = (id, text, prefix = '') => { const at = words.indexOf(text) + 1 || words.push(text); return world.finishVoice(7, { id, audio: new Float32Array(SAMPLE_RATE * at).buffer, prefix }); };
  return { world, controller, sent, composed, errors, start, finish, next: async () => { for (let i = 0; i < 200 && !gates.length; i++) await delay(5); gates.shift()(); await delay(20); } };
}

test('talking while the last request is being sent is no error, and every word goes out once and in order', async () => {
  const voice = voiceMain(), one = voice.finish(voice.start(), 'first words');
  await delay(10);
  assert.equal(voice.world.submitting, true);
  // The composer still shows the words that are on their way.
  const two = voice.finish(voice.start(), 'aim lower', 'first words');
  await delay(10);
  const three = voice.finish(voice.start(), 'and faster');
  await delay(50);
  assert.deepEqual(voice.sent, []);
  await voice.next(); await voice.next(); await voice.next();
  await Promise.all([one, two, three]);
  assert.deepEqual([voice.sent, voice.composed, voice.errors], [['first words', 'aim lower', 'and faster'], [], []]);
  await delay(100);
  assert.equal(voice.world.voiceDraft.current, null);
});

test('when the request before cannot be sent, its words stay beside the new ones', async () => {
  const voice = voiceMain({ fails: (text) => text === 'first words' }), one = voice.finish(voice.start(), 'first words');
  await delay(10);
  const two = voice.finish(voice.start(), 'aim lower', 'first words');
  await delay(30);
  await voice.next();
  await Promise.all([one, two]);
  assert.deepEqual([voice.sent, voice.composed.at(-1)], [[], 'first words aim lower']);
});

test('stop and hold on do not wait for the request before, and what was said before a stop is not sent after it', async () => {
  const voice = voiceMain({ session: {} }), one = voice.finish(voice.start(), 'first words');
  await delay(10);
  await voice.finish(voice.start(), 'hold on');
  assert.equal(voice.controller.pauses, 1);
  const two = voice.finish(voice.start(), 'aim lower');
  await delay(10);
  await voice.finish(voice.start(), 'stop');
  assert.equal(voice.controller.stops, 1);
  await voice.next();
  await Promise.all([one, two]);
  assert.deepEqual(voice.sent, ['first words']);
});

test('a request that hangs does not hold the next words for ever', async () => {
  const line = new VoiceLine(() => true, { most: 60, every: 10 }), place = line.join();
  assert.equal(await place.turn(), false);
  place.leave();
  const order = [], free = new VoiceLine(() => false), first = free.join(), second = free.join();
  second.turn().then(() => order.push('second'));
  await delay(10);
  order.push('first');
  first.leave();
  await delay(10);
  assert.deepEqual(order, ['first', 'second']);
});
