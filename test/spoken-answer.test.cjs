const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { SpokenAnswer, readAnswer } = require('../src/answer-stream.cjs');
const { configFor, runProvider } = require('../src/providers.cjs');
const { LocalSpeech, AnyLanguage } = require('../src/local-speech.cjs');
const { ReplyVoice } = require('../src/reply-voice.cjs');

const LONG = 'Okay, there are three good places near you. The first one is Bella, which is open until ten and has a garden. The second one is Roma 🍕, and it is cheaper. The last one is closed today.';
const pieces = (text, size = 7) => text.match(new RegExp('[^]{1,' + size + '}', 'gu'));

function spoken(more = {}) {
  const said = [], cuts = [];
  return { said, cuts, answer: new SpokenAnswer({ give: (text) => { said.push(text); }, cut: (wrong) => cuts.push(wrong), never: 'NOT_FOR_ME', ...more }) };
}
const write = (answer, text, sure) => { let so = ''; for (const piece of pieces(text)) answer.write(so += piece, sure); };

test('sentences go out while the answer is written, and nothing is said twice', () => {
  const { said, answer } = spoken();
  write(answer, LONG);
  assert.ok(said.length >= 2, said.join('|'));
  assert.equal(said[0].startsWith('Okay, there are three'), true);
  const { begun, text } = answer.rest(LONG.replace('🍕, and', '🍕,\nand'));
  assert.equal(begun, true);
  assert.equal([...said, text].join(' '), LONG);
});

test('short words before a tool call, and code that is not finished, are held back', () => {
  const { said, cuts, answer } = spoken();
  write(answer, 'Okay. I’ll look at the weather first. Then I open the page.');
  answer.write(null);
  assert.deepEqual([said, cuts], [[], []]);
  write(answer, 'Here is how you do it on this PC, step by step, with everything that you need for it to work well. ```\nrun this. And that. \nnow');
  assert.deepEqual(said, ['Here is how you do it on this PC, step by step, with everything that you need for it to work well.']);
  answer.write(null);
  assert.deepEqual(cuts, [false]);
  // The next answer is said from its start.
  assert.deepEqual(answer.rest('All done.'), { begun: false, text: 'All done.' });
});

test('words that were not meant for WormDive are never answered', () => {
  const { said, cuts, answer } = spoken();
  write(answer, 'NOT_FOR_ME. ' + LONG);
  assert.deepEqual(said, []);
  write(answer, LONG + ' NOT_FOR_ME');
  assert.deepEqual(cuts, [true]);
});

test('an answer that comes again after a broken connection goes on where it was', () => {
  const { said, answer } = spoken();
  write(answer, LONG.slice(0, 150));
  const before = said.length;
  write(answer, LONG);
  assert.ok(before && said.length > before);
  assert.equal([...said, answer.rest(LONG).text].join(' '), LONG);
  // A different one is said as a whole.
  assert.equal(answer.rest('Something else.').begun, false);
});

test('a sentence waits while it is not its time, and a final answer that is marked does not wait', () => {
  let now = false;
  const said = [], answer = new SpokenAnswer({ give: (text) => now ? void said.push(text) : false });
  answer.write(LONG);
  assert.deepEqual(said, []);
  now = true;
  answer.write(LONG + ' ');
  assert.equal(said.length, 1);
  const { said: sure, answer: marked } = spoken();
  marked.write('Sure. It is', true);
  assert.deepEqual(sure, ['Sure.']);
});

const formats = {
  openai: (text) => [{ type: 'response.output_item.added', output_index: 0, item: { type: 'message', content: [] } }, ...pieces(text).map((delta) => ({ type: 'response.output_text.delta', output_index: 0, content_index: 0, delta })), { type: 'response.completed', response: { output: [{ type: 'message', content: [{ type: 'output_text', text }] }] } }],
  anthropic: (text) => [{ type: 'message_start', message: {} }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, ...pieces(text).map((text) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })), { type: 'message_stop' }],
  compatible: (text) => [...pieces(text).map((content) => ({ choices: [{ delta: { content } }] })), { choices: [{ delta: {}, finish_reason: 'stop' }] }],
};
const body = (events, gap = 0) => new Response(new ReadableStream({ async pull(to) { const next = events.shift(); if (gap) await delay(gap); if (next) to.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(next) + '\n\n')); else to.close(); } }), { headers: { 'content-type': 'text/event-stream' } });

for (const provider of Object.keys(formats)) test(provider + ': the first sentence is there well before the end', async (t) => {
  const { said, answer } = spoken(), signal = new AbortController().signal, times = [];
  const controller = { settings: {}, observe: async () => ({ text: {}, image: '' }), plan: { state: async () => null } }, session = { mode: 'control', abort: new AbortController() };
  const began = Date.now();
  const text = await runProvider({ config: configFor(provider, { model: 'm', base: 'http://localhost:1/v1' }, 'k'), controller, session, prompt: 'Where can we eat', signal,
    onWords: (words, sure) => { const had = said.length; answer.write(words, sure); if (said.length > had) times.push(Date.now() - began); }, fetcher: async () => body(formats[provider](LONG), 15) });
  assert.equal(text, LONG);
  assert.equal([...said, answer.rest(text).text].join(' '), LONG);
  t.diagnostic('first sentence after ' + times[0] + ' ms, the whole answer after ' + (Date.now() - began) + ' ms');
  assert.ok(times[0] < Date.now() - began - 60);
});

test('every kind of stream says when a tool call follows', async () => {
  const calls = {
    responses: [{ type: 'response.output_item.added', output_index: 0, item: { type: 'function_call', name: 'x', arguments: '' } }],
    messages: [{ type: 'message_start', message: {} }, { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', name: 'x' } }],
    chat: [{ choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'x', arguments: '' } }] } }] }],
  };
  for (const [format, events] of Object.entries(calls)) {
    const words = [];
    await readAnswer(format, body(events).body, () => {}, (text) => words.push(text));
    assert.deepEqual(words, [null], format);
  }
});

test('the reply of a plan is known before its steps are done', async () => {
  const heard = [];
  let done = false;
  const args = JSON.stringify({ steps: [{ do: 'wait', seconds: 1 }], reply: 'There you go.' });
  const controller = {
    settings: {}, plan: { state: async () => null }, observe: async () => ({ text: {}, image: '' }), expectReply: (_session, text) => heard.push([text, done]),
    async runTool(_session, _name, _input, _signal, _sure, feed) { await feed?.whole; await delay(20); done = true; return { text: { performed: true, completed: ['waited'] } }; },
  };
  const text = await runProvider({ config: configFor('compatible', { model: 'm', base: 'http://localhost:1/v1' }, 'k'), controller, session: { mode: 'control', abort: new AbortController() }, prompt: 'Do this', signal: new AbortController().signal,
    fetcher: async () => body([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'run_plan', arguments: args } }] } }] }, { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }]) });
  assert.equal(text, 'There you go.');
  assert.deepEqual(heard, [['There you go.', false]]);
});

// The page that speaks, with a pretend voice and pretend speakers.
function page({ play = 20, make = 5 } = {}) {
  const on = {}, calls = [], played = [], stopped = [];
  const window = {
    wormdive: { on: (name, listener) => { on[name] = listener; }, async call(what, value) { calls.push([what, value]); if (what !== 'voice-audio') return; await delay(make); return { samples: { length: 9, text: value.text }, rate: 1 }; } },
    wormdiveSound: { useSpeaker: async () => {}, play: (_context, source, wanted) => new Promise((resolve) => { if (!wanted()) return resolve(); played.push(source.said()); source.end = resolve; setTimeout(resolve, play); }) },
  };
  // The sound carries its words, so that the test can read what was played.
  let last = '';
  const context = {
    destination: {}, createBuffer: () => ({ copyToChannel(samples) { last = samples.text; } }),
    createBufferSource: () => { const text = last; return { connect() {}, said: () => text, stop() { stopped.push(text); this.end?.(); } }; },
  };
  new Function('window', 'AudioContext', 'performance', readFileSync(join(__dirname, '..', 'src', 'ui', 'speech.js'), 'utf8'))(window, function () { return context; }, performance);
  const made = () => calls.filter(([what]) => what === 'voice-audio').map(([, { text }]) => text);
  return { on, played, stopped, made, speech: window.wormdiveSpeech };
}

test('the pieces of an answer are said in order, once, and the end is what is left', async () => {
  const { on, played, speech } = page();
  on['speak-part']({ id: 1, text: 'One. Two.' });
  await delay(70);
  assert.deepEqual(played, ['One.', 'Two.']);
  assert.equal(speech.active, true, 'It waits for more');
  on['speak-part']({ id: 1, text: 'Three.' });
  on['speak-part']({ id: 1, text: '', whole: true });
  await delay(60);
  assert.deepEqual(played, ['One.', 'Two.', 'Three.']);
  assert.equal(speech.active, false);
});

test('an answer that is silenced stays silent, however it was silenced', async () => {
  const ways = { stop: (on) => on.speak(''), talk: (on) => on.state({ session: {}, microphone: true }), pause: (on) => on.state({ session: { paused: true } }) };
  for (const [name, silence] of Object.entries(ways)) {
    const { on, played, stopped, speech } = page({ play: 60 });
    on.state({ session: {} });
    on['speak-part']({ id: 1, text: 'One. Two.' });
    await delay(25);
    silence(on);
    assert.equal(speech.active, false, name);
    assert.deepEqual(stopped, ['One.'], name);
    on['speak-part']({ id: 1, text: 'Three.' });
    on['speak-part']({ id: 1, text: 'Four.', whole: true });
    await delay(40);
    assert.deepEqual(played, ['One.'], name);
    // The next answer is heard again.
    on['speak-part']({ id: 2, text: 'Next.', whole: true });
    await delay(30);
    assert.deepEqual(played, ['One.', 'Next.'], name);
  }
});

test('a few words around the work and an earlier answer are heard out first', async () => {
  const { on, played, stopped } = page();
  on['speak-note']('Okay, on it.');
  await delay(20);
  on['speak-part']({ id: 1, text: 'I look first.' });
  on['speak-part']({ id: 1, whole: true });
  on['speak-part']({ id: 2, text: 'Here it is.', whole: true });
  await delay(130);
  assert.deepEqual([played.at(0), played.at(-1), stopped], ['Okay, on it.', 'Here it is.', []]);
});

test('the answer is made while other words are said, and words that nobody heard yet give way to it', async () => {
  const { on, played, made } = page({ play: 60, make: 20 });
  on['speak-note']('Okay, on it.');
  await delay(40);
  on['speak-part']({ id: 1, text: 'Here it is.', whole: true });
  assert.deepEqual([played, made()], [['Okay, on it.'], ['Okay, on it.', 'Here it is.']]);
  await delay(150);
  on['speak-note']('Let me see.');
  on['speak-part']({ id: 2, text: 'Found it.', whole: true });
  await delay(100);
  assert.deepEqual(played, ['Okay, on it.', 'Here it is.', 'Found it.']);
});

test('a long answer ends with a word about the screen, once', async () => {
  const { on, played } = page({ play: 1, make: 0 });
  const sentence = 'This is one more sentence of an answer that goes on and on for a while.';
  for (let i = 0; i < 9; i++) on['speak-part']({ id: 1, text: sentence });
  on['speak-part']({ id: 1, text: sentence, whole: true });
  await delay(150);
  assert.equal(played.length, 6);
  assert.equal(played.at(-1), 'The rest is on screen.');
});

test('a reply that was made ahead is heard only when it is said, without making it again', async () => {
  const { on, played, made } = page();
  on['speak-ready']('It is open. Have fun.');
  await delay(30);
  assert.deepEqual([played, made()], [[], ['It is open.', 'Have fun.']]);
  on.speak('It is open. Have fun.');
  await delay(60);
  assert.deepEqual([played, made().length], [['It is open.', 'Have fun.'], 2]);
  on['speak-ready']('All is well.');
  on.speak('That did not work.');
  await delay(50);
  assert.equal(played.includes('All is well.'), false);
});

test('the sound of short phrases is kept for the voice in use, and not without end', async () => {
  const voice = new ReplyVoice('');
  let made = 0;
  voice.make = async () => { made++; return { samples: new Float32Array(100_000), rate: 24000 }; };
  await voice.say('Done.', 'bella'); await voice.say('Done.', 'bella');
  assert.equal(made, 1);
  await voice.say('Your code is 48291.', 'bella'); await voice.say('Your code is 48291.', 'bella');
  assert.equal(made, 3);
  for (const letter of 'abcdefghij') await voice.say(letter, 'bella');
  assert.ok([...voice.kept.values()].reduce((sum, { samples }) => sum + samples.byteLength, 0) <= 3_000_000);
  await voice.say('Done.', 'emma');
  assert.deepEqual([...voice.kept.keys()], ['Done.']);
});

// A pretend engine. It answers when it is told to.
function engine(options) {
  const speech = new LocalSpeech('', undefined, options), started = [];
  speech.start = () => Object.assign(new EventEmitter(), { jobs: [], postMessage(job) { this.jobs.push(job); }, terminate: async () => {}, number: started.push(1) });
  const answer = (text) => { const { id } = speech.worker.jobs.findLast(({ id }) => id); speech.worker.emit('message', { id, text }); };
  return { speech, started, answer };
}
const never = () => new AbortController().signal;

test('commands go before the lines of a meeting, with one engine for both', async () => {
  const { speech, started, answer } = engine(), order = [];
  const any = new AnyLanguage({ hear: (audio, signal, apart, later) => speech.hear(audio, signal, apart, later).then(({ text }) => ({ parts: [{ text, sure: true }] })), close() {} }, { installed: () => false });
  const meeting = any.aside();
  const jobs = [meeting.transcribe(new ArrayBuffer(4), never()), meeting.transcribe(new ArrayBuffer(4), never()), speech.transcribe(new ArrayBuffer(4), never())].map((job, i) => job.then(() => order.push(i)));
  for (let i = 0; i < 3; i++) { answer('words'); await delay(1); }
  await Promise.all(jobs);
  assert.deepEqual([order, started.length], [[0, 2, 1], 1]);
  meeting.close();
  assert.ok(speech.worker, 'The end of a meeting leaves the engine to the commands');
  speech.close();
});

test('the engine leaves when nobody talks for a while, stays while it must, and comes back', async () => {
  let keep = true;
  const { speech, started, answer } = engine({ keep: () => keep, idle: 20 });
  speech.prepare();
  await delay(50);
  assert.ok(speech.worker, 'It stays for hands-free');
  keep = false;
  await delay(50);
  assert.equal(speech.worker, null);
  const words = speech.transcribe(new ArrayBuffer(4), never());
  await delay(50);
  assert.ok(speech.worker, 'It never leaves in the middle');
  answer('Hello');
  assert.equal(await words, 'Hello');
  assert.equal(started.length, 2);
  speech.close();
});

test('a request that is given up does not cost the engine, and does not hold up the next', async () => {
  const { speech, started, answer } = engine(), stop = new AbortController();
  const first = speech.transcribe(new ArrayBuffer(4), stop.signal), second = speech.transcribe(new ArrayBuffer(4), never());
  stop.abort();
  await assert.rejects(first, { name: 'AbortError' });
  answer('old');
  answer('new');
  assert.equal(await second, 'new');
  assert.equal(started.length, 1);
  const last = speech.transcribe(new ArrayBuffer(4), never());
  speech.close();
  await assert.rejects(last, /interrupted/);
});

test('Talk sends the samples that it heard, to the last word, without recording twice', async () => {
  const sent = [], on = {};
  let tap, asked = 0;
  const element = () => ({ querySelector: element, querySelectorAll: () => [], addEventListener(name, run) { this[name] = run; }, setAttribute() {}, classList: { toggle() {}, contains: () => true }, setPointerCapture() {}, value: '', dataset: {} });
  const talk = element(), track = { addEventListener() {}, stop() {} };
  const window = {
    addEventListener() {}, dispatchEvent: (event) => { throw new Error(event.detail); },
    wormdive: { on: (name, run) => { on[name] = run; }, voiceLevel() {}, call: async (what, value) => { if (what === 'voice-finish') sent.push(value); return what === 'voice-start' ? 'clip' : what === 'state' ? { pushToTalk: true, voicePhase: 'idle' } : true; } },
    wormdiveSound: { meter: () => ({ push() {}, clear() {} }), levelOf: () => 0, voiceWatch: () => ({ hear() {}, voice: true }), openMicrophone: async () => ({ getTracks: () => [track] }), tap: async (_context, _block, heard) => { tap = heard; return { disconnect() {}, port: { postMessage() { asked++; } } }; } },
  };
  const document = { querySelector: (what) => what === '#hud-mic' ? talk : element(), addEventListener() {}, body: element() };
  const context = function () { return { createAnalyser: () => ({}), createMediaStreamSource: () => ({ connect() {} }), resume: async () => {}, close: async () => {} }; };
  new Function('window', 'document', 'AudioContext', 'CustomEvent', readFileSync(join(__dirname, '..', 'src', 'ui', 'microphone.js'), 'utf8'))(window, document, context, function (_name, { detail }) { this.detail = detail; });
  await delay(5);
  on.talk(true);
  on.state({ pushToTalk: true, microphone: true, voicePhase: 'recording' });
  await delay(400);
  tap(new Float32Array(1024).fill(0.1));
  on.talk(false);
  await delay(5);
  assert.deepEqual([sent.length, asked], [0, 1], 'The last word is still on its way');
  tap(new Float32Array(500).fill(0.2));
  await delay(5);
  on.state({ pushToTalk: true, voicePhase: 'idle' });
  const samples = new Float32Array(sent[0].audio);
  assert.deepEqual([samples.length, samples[0].toFixed(1), samples.at(-1).toFixed(1)], [1524, '0.1', '0.2']);
});
