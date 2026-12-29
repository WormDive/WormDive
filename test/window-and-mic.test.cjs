const { EventEmitter } = require('node:events');
const assert = require('node:assert/strict');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { VoiceInput, VoiceDraft, SAMPLE_RATE, MAX_SECONDS } = require('../src/voice-input.cjs');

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
