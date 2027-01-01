const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createServer } = require('node:http');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { Converter, Live, LiveWork, Meter, PRICES, Spending, adapters, differs, roughly } = require('../src/live.cjs');
const { LiveTalk } = require('../src/live-talk.cjs');
const { parseCommand } = require('../src/local-commands.cjs');

// A pretend company on this PC: just enough of a WebSocket server to talk in JSON. onMessage(message, client) decides what it answers.
async function company(t, onMessage, { refuse = () => false } = {}) {
  const clients = [], all = [];
  const server = createServer((_request, response) => response.writeHead(426).end());
  server.on('upgrade', (request, socket) => {
    if (refuse(clients.length)) { clients.push(null); return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); }
    socket.on('error', () => {});
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
      createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
    const frame = (code, data) => socket.writable && socket.write(Buffer.concat([data.length < 126 ? Buffer.from([0x80 | code, data.length]) : data.length < 65536 ? Buffer.from([0x80 | code, 126, data.length >> 8, data.length & 255]) : (() => { const head = Buffer.alloc(10); head[0] = 0x80 | code; head[1] = 127; head.writeBigUInt64BE(BigInt(data.length), 2); return head; })(), data]));
    const client = { headers: request.headers, url: request.url, got: [], send: (message, binary) => frame(binary ? 2 : 1, Buffer.from(JSON.stringify(message))), close: (code = 1000, reason = '') => { const data = Buffer.alloc(2 + Buffer.byteLength(reason)); data.writeUInt16BE(code); data.write(reason, 2); frame(8, data); socket.end(); }, drop: () => socket.destroy(), open: true };
    clients.push(client);
    let rest = Buffer.alloc(0), parts = [];
    socket.on('close', () => { client.open = false; });
    socket.on('data', (chunk) => {
      rest = Buffer.concat([rest, chunk]);
      for (;;) {
        if (rest.length < 2) return;
        let size = rest[1] & 127, at = 2;
        if (size === 126) { if (rest.length < 4) return; size = rest.readUInt16BE(2); at = 4; } else if (size === 127) { if (rest.length < 10) return; size = Number(rest.readBigUInt64BE(2)); at = 10; }
        if (rest.length < at + 4 + size) return;
        const mask = rest.subarray(at, at + 4), data = Buffer.from(rest.subarray(at + 4, at + 4 + size)), code = rest[0] & 15, last = rest[0] & 128;
        for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
        rest = rest.subarray(at + 4 + size);
        if (code === 8) { client.closed = true; frame(8, data); socket.end(); return; }
        if (code > 2) continue;
        parts.push(data);
        if (!last) continue;
        const message = JSON.parse(Buffer.concat(parts));
        parts = [];
        client.got.push(message);
        all.push(message);
        onMessage?.(message, client);
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { for (const client of clients) client?.drop(); server.close(); });
  return { address: 'ws://127.0.0.1:' + server.address().port + '/', clients, all };
}

const until = async (what, limit = 4000) => { for (const end = Date.now() + limit; Date.now() < end; await delay(5)) { const found = what(); if (found) return found; } assert.fail('It never happened: ' + what); };
const silence = (seconds, rate = 24_000) => Buffer.alloc(seconds * rate * 2).toString('base64');
const block = () => new Float32Array(1024).fill(0.1);
const none = { text: 0, audio: 0, image: 0 };

function rig(t, name, server, options = {}) {
  const adapter = adapters[name], work = { ran: [], heard() {}, pause() {}, end(reason) { this.over = reason; }, async run(tool, args) { this.ran.push([tool, args]); return { text: '{"performed":true}', ...(options.image && { image: options.image }) }; }, ...options.work };
  const meter = options.meter ?? new Meter({ price: PRICES[adapter.models[0]], tokens: adapter.tokens, limit: 1 });
  const live = new Live({ adapter, config: { model: adapter.models[0], key: 'pretend', address: server.address }, meter, tools: [{ name: 'observe', description: 'Look', schema: { type: 'object', properties: {} } }], instructions: 'Help.', work, tick: 10, gap: 20, retries: [10, 20, 30], ...options.live });
  const log = { sound: 0, hush: 0, said: [], ended: null, phases: [] };
  live.on('sound', (data) => { log.sound += data.length; }).on('hush', () => { log.hush++; }).on('said', (text) => log.said.push(text)).on('ended', (end) => { log.ended = end; }).on('state', ({ phase }) => log.phases.push(phase));
  t.after(() => live.stop());
  return { live, work, meter, log };
}
// What each company says first
const greets = (message, client) => { if (message.type === 'session.update') client.send({ type: 'session.updated' }); if (message.setup) client.send({ setupComplete: {} }, true); };

test('OpenAI: sound goes in and out, a tool runs, and the answer comes only after its result', async (t) => {
  const server = await company(t, (message, client) => {
    greets(message, client);
    if (message.type === 'input_audio_buffer.append' && client.got.filter(({ type }) => type === message.type).length === 3) {
      client.send({ type: 'response.created' });
      client.send({ type: 'response.done', response: { status: 'completed', usage: { output_tokens: 100, input_token_details: { text_tokens: 1000, audio_tokens: 100, cached_tokens_details: { text_tokens: 400 } }, output_token_details: { text_tokens: 100 } },
        output: [{ type: 'function_call', call_id: 'c1', name: 'observe', arguments: '{"display":"1"}' }, { type: 'function_call', call_id: 'c2', name: 'observe', arguments: '{}' }] } });
    }
    if (message.type === 'response.create') {
      client.send({ type: 'response.created' });
      client.send({ type: 'response.output_audio.delta', item_id: 'i1', delta: silence(0.05) });
      client.send({ type: 'response.output_audio_transcript.delta', delta: 'It is ' });
      client.send({ type: 'response.output_audio_transcript.delta', delta: 'open.' });
      client.send({ type: 'response.done', response: { status: 'completed', output: [] } });
    }
  });
  const { live, work, log, meter } = rig(t, 'openai', server, { image: 'PICTURE' });
  live.start();
  await until(() => live.phase === 'open');
  for (let i = 0; i < 3; i++) live.hear(block(), true);
  await until(() => log.said.length);
  const [client] = server.clients, kinds = client.got.map(({ type, item }) => item ? item.type + (item.content?.some(({ type }) => type === 'input_image') ? ' picture' : '') : type);
  assert.equal(client.headers.authorization, 'Bearer pretend');
  assert.match(client.url, /model=gpt-realtime-2\.1-mini/);
  const { session } = client.got[0];
  assert.deepEqual([session.type, session.tools[0].type, session.audio.input.format.rate], ['realtime', 'function', 24_000]);
  assert.deepEqual(work.ran, [['observe', '{"display":"1"}'], ['observe', '{}']]);
  assert.equal(kinds.filter((kind) => kind === 'response.create').length, 1, 'One answer for both results');
  assert.ok(kinds.indexOf('response.create') > kinds.lastIndexOf('function_call_output'));
  // The first picture is out of date and would be charged again with every answer.
  assert.deepEqual([kinds.filter((kind) => kind === 'message picture').length, kinds.filter((kind) => kind === 'conversation.item.delete').length], [2, 1]);
  assert.deepEqual(log.said, ['It is open.']);
  assert.equal(log.sound, 0.05 * 24_000 * 2);
  // 600 new and 400 kept words, 100 of sound, and 100 written, at the prices of the small model
  assert.ok(Math.abs(meter.settled - (600 * 0.6 + 400 * 0.06 + 100 * 10 + 100 * 2.4) / 1e6) < 1e-9);
  // 1024 samples of 16,000 a second become 1536 of 24,000.
  assert.equal(Buffer.from(client.got.find(({ audio }) => audio).audio, 'base64').length, 1536 * 2);
});

test('OpenAI: when the user talks over it, it is quiet at once, and the model learns how much was heard', async (t) => {
  const server = await company(t, greets), { live, log } = rig(t, 'openai', server);
  live.start();
  await until(() => live.phase === 'open');
  const [client] = server.clients;
  client.send({ type: 'response.created' });
  client.send({ type: 'response.output_audio.delta', item_id: 'i7', delta: silence(5) });
  client.send({ type: 'response.output_audio_transcript.delta', delta: 'A long story' });
  await until(() => log.sound);
  await delay(120);
  client.send({ type: 'input_audio_buffer.speech_started' });
  const cut = await until(() => client.got.find(({ type }) => type === 'conversation.item.truncate'));
  assert.equal(cut.item_id, 'i7');
  assert.ok(cut.audio_end_ms >= 100 && cut.audio_end_ms < 1500, String(cut.audio_end_ms));
  assert.equal(log.hush, 1);
  const before = log.sound;
  client.send({ type: 'response.output_audio.delta', item_id: 'i7', delta: silence(1) });
  client.send({ type: 'response.output_audio.delta', item_id: 'i8', delta: silence(0.1) });
  await until(() => log.sound > before);
  assert.equal(log.sound - before, 0.1 * 48_000, 'What was still on its way is not played');
});

test('Gemini: tools wait for their result, silence is not sent, and a new connection goes on with the same conversation', async (t) => {
  const server = await company(t, greets), { live, work, log } = rig(t, 'google', server, { image: 'PICTURE' });
  live.start();
  await until(() => live.phase === 'open');
  const [client] = server.clients, { setup } = client.got[0];
  assert.equal(setup.model, 'models/gemini-live-1');
  assert.equal(setup.tools[0].functionDeclarations[0].behavior, 'BLOCKING');
  assert.ok(setup.contextWindowCompression.slidingWindow);
  live.hear(block(), false);
  await delay(30);
  assert.ok(!client.got.some(({ realtimeInput }) => realtimeInput?.audio), 'Nobody talks');
  live.hear(block(), true);
  await until(() => client.got.filter(({ realtimeInput }) => realtimeInput?.audio).length === 2);
  live.deaf();
  await until(() => client.got.some(({ realtimeInput }) => realtimeInput?.audioStreamEnd));
  client.send({ sessionResumptionUpdate: { resumable: true, newHandle: 'h1' } }, true);
  client.send({ toolCall: { functionCalls: [{ id: 'f1', name: 'observe', args: { display: '2' } }] } }, true);
  const answer = await until(() => client.got.find(({ toolResponse }) => toolResponse));
  assert.deepEqual(answer.toolResponse.functionResponses[0], { id: 'f1', name: 'observe', response: { result: '{"performed":true}' } });
  assert.ok(client.got.findIndex(({ realtimeInput }) => realtimeInput?.video) < client.got.indexOf(answer), 'The picture is there before the result');
  assert.deepEqual(work.ran, [['observe', { display: '2' }]]);
  client.send({ serverContent: { outputTranscription: { text: 'Done.' } } });
  client.send({ serverContent: { turnComplete: true }, usageMetadata: { promptTokensDetails: [{ modality: 'TEXT', tokenCount: 1000 }, { modality: 'IMAGE', tokenCount: 258 }], responseTokensDetails: [{ modality: 'AUDIO', tokenCount: 50 }] } });
  await until(() => log.said.length);
  client.drop();
  const again = await until(() => server.clients[1]?.got[0]);
  assert.equal(again.setup.sessionResumption.handle, 'h1');
  await until(() => live.phase === 'open');
});

test('Gemini: without a conversation to go on with, the earlier words are told again', async (t) => {
  const server = await company(t, greets), { live } = rig(t, 'google', server);
  live.remember('user', 'My dog is called Rex');
  live.remember('model', 'Nice name.');
  live.start();
  const told = await until(() => server.all.find(({ clientContent }) => clientContent));
  assert.deepEqual(told.clientContent.turns.map(({ role }) => role), ['user', 'model']);
  assert.equal(server.all[0].setup.historyConfig.initialHistoryInClientContent, true);
});

test('Grok: charged by the minute, cannot see, and its calls come one by one', async (t) => {
  let now = 1e6;
  const server = await company(t, greets), { live, work, meter } = rig(t, 'grok', server, { image: 'PICTURE', meter: new Meter({ price: PRICES['grok-voice-latest'], tokens: adapters.grok.tokens, limit: 1, now: () => now }), live: { look: async () => ({ data: 'P' }) } });
  live.start();
  await until(() => live.phase === 'open');
  const [client] = server.clients;
  client.send({ type: 'response.created' });
  client.send({ type: 'response.function_call_arguments.done', call_id: 'g1', name: 'observe', arguments: '{}' });
  await until(() => client.got.some(({ item }) => item?.type === 'function_call_output'));
  await delay(30);
  assert.ok(!client.got.some(({ type }) => type === 'response.create'), 'Its answer is not over yet');
  client.send({ type: 'response.done', response: { status: 'completed', output: [{ type: 'function_call', call_id: 'g1', name: 'observe', arguments: '{}' }] } });
  await until(() => client.got.some(({ type }) => type === 'response.create'));
  assert.equal(work.ran.length, 1);
  live.hear(block(), true);
  await delay(30);
  assert.ok(!JSON.stringify(client.got).includes('input_image'));
  now += 60_000;
  assert.ok(Math.abs(meter.cost - 0.084) < 1e-9, 'A minute, and one text');
});

test('Pictures go out only when the screen has really changed, and only while somebody talks', async (t) => {
  const screen = (fill) => new Uint8Array(64 * 36 * 4).fill(fill);
  let now = screen(10), looks = 0;
  const server = await company(t, greets), { live } = rig(t, 'openai', server, { live: { attentive: 600, look: async () => { looks++; return { data: 'P', sketch: now.slice() }; } } });
  live.start();
  await until(() => live.phase === 'open');
  await delay(60);
  assert.equal(looks, 0, 'Nobody has said anything');
  const pictures = () => server.all.filter(({ item }) => item?.content?.some(({ type }) => type === 'input_image')).length;
  live.hear(block(), true);
  await until(() => pictures() === 1);
  await until(() => looks > 3);
  assert.equal(pictures(), 1);
  // A clock: two of 2304 places
  now.fill(200, 0, 8);
  const seen = looks;
  await until(() => looks > seen + 1);
  assert.equal(pictures(), 1);
  now = screen(120);
  live.active = live.voiceAt = Date.now();
  await until(() => pictures() === 2);
  await delay(750);
  const last = looks;
  await delay(80);
  assert.equal(looks, last, 'It does not watch a quiet room');
  assert.ok(differs(null, now) && !differs(now, now.slice()));
});

test('In a quiet room it closes the connection, and words wake it up with what was said before', async (t) => {
  const server = await company(t, greets), { live } = rig(t, 'openai', server, { live: { idle: 60 } });
  live.start();
  await until(() => live.phase === 'open');
  live.heard('Open my notes');
  live.remember('model', 'They are open.');
  await until(() => live.phase === 'resting');
  assert.ok(await until(() => server.clients[0].closed));
  live.hear(block(), true);
  await delay(40);
  assert.equal(server.clients.length, 1, 'Sound alone does not open it again');
  live.say('And now close them');
  const words = await until(() => { const got = server.clients[1]?.got ?? []; return got.some(({ type }) => type === 'response.create') && got; });
  assert.deepEqual(words.filter(({ item }) => item).map(({ item }) => [item.role, item.content[0].text]), [['user', 'Open my notes'], ['assistant', 'They are open.'], ['user', 'And now close them']]);
});

test('The limit holds without a word from the company, and what nobody answered is handed on', async (t) => {
  const server = await company(t, greets);
  const meter = new Meter({ price: PRICES['gpt-realtime-2.1'], tokens: adapters.openai.tokens, limit: 0.5, spent: 0.4999 }), { live, log, work } = rig(t, 'openai', server, { meter });
  live.start();
  await until(() => live.phase === 'open');
  live.heard('What is on my screen?');
  for (let i = 0; i < 6; i++) live.hear(block(), true);
  await until(() => log.ended);
  assert.deepEqual([log.ended.reason, log.ended.unanswered, work.over], ['limit', 'What is on my screen?', 'limit']);
  assert.ok(await until(() => server.clients[0].closed));
  // It was spent, so starting again does not help.
  const second = rig(t, 'openai', server, { meter: new Meter({ price: PRICES['gpt-realtime-2.1'], tokens: adapters.openai.tokens, limit: 0.5, spent: meter.today }) });
  second.live.start();
  assert.equal(second.log.ended.reason, 'limit');
  assert.equal(server.clients.length, 1);
});

test('A connection that breaks is opened again, one that always breaks is given up, and a refused key is not tried for long', async (t) => {
  const steady = await company(t, greets), one = rig(t, 'openai', steady);
  one.live.start();
  await until(() => one.live.phase === 'open');
  steady.clients[0].drop();
  await until(() => steady.clients.length === 2 && one.live.phase === 'open');
  const shaky = await company(t, (message, client) => { greets(message, client); setTimeout(() => client.drop(), 5); }), two = rig(t, 'openai', shaky);
  two.live.start();
  await until(() => two.log.ended);
  assert.deepEqual([two.log.ended.reason, shaky.clients.length], ['lost', 4]);
  const closed = await company(t, null, { refuse: () => true }), three = rig(t, 'openai', closed);
  three.live.start();
  await until(() => three.log.ended);
  assert.deepEqual([three.log.ended.reason, closed.clients.length], ['lost', 2]);
  const broke = await company(t, (message, client) => { greets(message, client); client.send({ type: 'error', error: { code: 'insufficient_quota', message: 'You exceeded your quota' } }); }), four = rig(t, 'openai', broke);
  four.live.start();
  await until(() => four.log.ended);
  assert.equal(four.log.ended.reason, 'refused');
  const rude = await company(t, (_message, client) => client.close(1008, 'API key not valid')), five = rig(t, 'google', rude);
  five.live.start();
  await until(() => five.log.ended);
  assert.deepEqual([five.log.ended.reason, rude.clients.length], ['refused', 1]);
  assert.ok(!JSON.stringify(five.log.ended).includes('pretend'), 'The key is never in a message');
});

test('What a tool did is known after the connection changed under it, and what was begun is not handed on as new', async (t) => {
  let finish;
  const server = await company(t, greets), { live } = rig(t, 'openai', server, { work: { run: () => new Promise((resolve) => { finish = () => resolve({ text: '{"saved":true}' }); }) } });
  live.start();
  await until(() => live.phase === 'open');
  live.heard('Save it');
  const call = { type: 'response.done', response: { status: 'completed', output: [{ type: 'function_call', call_id: 'c1', name: 'write_file', arguments: '{}' }] } };
  server.clients[0].send(call);
  await until(() => finish);
  server.clients[0].drop();
  await until(() => server.clients.length === 2 && live.phase === 'open');
  finish();
  const told = await until(() => server.clients[1].got.find(({ item }) => /finished write_file/.test(item?.content?.[0].text)));
  assert.match(told.item.content[0].text, /"saved":true/);
  finish = null;
  server.clients[1].send({ ...call, response: { ...call.response, output: [{ ...call.response.output[0], call_id: 'c2' }] } });
  await until(() => finish);
  const ended = new Promise((resolve) => live.once('ended', resolve));
  live.end('limit');
  const { unanswered, unfinished } = await ended;
  assert.deepEqual([unanswered, unfinished], ['', 'Save it']);
});

// The real tool runner with a pretend desktop
function desktop(approve = () => true) {
  const ran = [], asked = [];
  const controller = {
    settings: { approvals: 'important' }, runsCommands: true, session: null, ran, asked, ended: [], message() {}, plan: { state: async () => ({ foreground: '1' }), read: async () => ({ controls: [] }) },
    start(source, title, mode) { if (this.session) throw new Error('busy'); this.session = { source, title, mode, abort: new AbortController(), log: [], frame: { id: 'f', foreground: '1' } }; return this.session; },
    end(session, status) { if (this.session !== session) return; this.session = null; session.abort.abort(); this.ended.push(status); },
    stop() { this.end(this.session, 'Stopped'); },
    async observe() { return { image: 'I' + ran.length, text: { frameId: 'f' } }; },
    async runTool(session, name, args) {
      if (name === 'confirm') { asked.push(args.question ?? args.reason ?? ''); return { text: { approved: await approve(session) } }; }
      ran.push([name, args]);
      return name === 'observe' ? this.observe() : { text: { performed: true } };
    },
  };
  return controller;
}

test('Its tools run through the same runner, without reply, and the desktop is given back afterwards', async () => {
  const controller = desktop(), work = new LiveWork({ controller, pause: 20 }), { tools, instructions } = await work.prepare();
  const names = tools.map(({ name }) => name);
  assert.ok(names.includes('observe') && names.includes('click') && names.includes('more_tools') && !names.includes('recent_sound'));
  assert.ok(!('more' in tools.find(({ name }) => name === 'run_plan').schema.properties));
  assert.match(instructions, /live/);
  work.heard('Click the blue one');
  const { image, text } = await work.run('click', '{"frameId":"f","x":1,"y":2,"reply":"Done"}');
  assert.deepEqual(controller.ran, [['click', { frameId: 'f', x: 1, y: 2 }]]);
  assert.equal(image, 'I1');
  assert.ok(!/reply/i.test(text));
  assert.equal(controller.session.request, 'Click the blue one');
  work.pause();
  await until(() => !controller.session);
  assert.deepEqual(controller.ended, ['Finished']);
  const bad = await work.run('no_such_tool', '{}');
  assert.match(bad.text, /unavailable/);
  const wrong = await work.run('click', '{broken');
  assert.match(wrong.text, /error/);
  work.end('stopped');
  controller.start('This PC', 'Other', 'control');
  await assert.rejects(work.run('click', '{}'), /Another task/);
});

test('A step that the user does not allow is not done, and the model learns it', async () => {
  const controller = desktop(), work = new LiveWork({ controller }), plain = controller.runTool;
  await work.prepare();
  controller.runTool = function (session, name, args) { if (name === 'write_file') throw new Error('The user declined this step. Do not retry it.'); return plain.call(this, session, name, args); };
  assert.match((await work.run('more_tools', '{"names":["write_file"]}')).text, /./);
  assert.match((await work.run('write_file', '{"path":"C:/x.txt","text":"x"}')).text, /declined/);
  assert.ok(!controller.ran.some(([name]) => name === 'write_file'));
  work.end('stopped');
});

test('A tool that is stopped tells the model so, a blind model gets no tools for pictures, and Guide has no hands', async () => {
  const controller = desktop(), work = new LiveWork({ controller });
  await work.prepare();
  controller.runTool = (session) => new Promise((_, reject) => session.abort.signal.addEventListener('abort', () => reject(session.abort.signal.reason)));
  const running = work.run('click', '{}');
  await until(() => controller.session);
  await delay(10);
  controller.stop();
  assert.match((await running).text, /user stopped this/);
  await assert.rejects(work.run('click', '{}'), /user stopped this/, 'A step that was already on its way does not begin it again');
  assert.equal(controller.session, null);

  work.heard('Go on');
  work.run('click', '{}').catch(() => {});
  assert.ok(await until(() => controller.session), 'New words do');
  controller.stop();
  const blind = await new LiveWork({ controller, blind: true }).prepare();
  assert.ok(!blind.tools.some(({ name }) => ['click', 'move', 'draw'].includes(name)) && /cannot see images/.test(blind.instructions));
  const guide = await new LiveWork({ controller, mode: 'guide' }).prepare();
  assert.ok(!guide.tools.some(({ name }) => ['click', 'type_text', 'write_file', 'run_plan'].includes(name)));
});

// The app around it
async function app(t, server, { settings = { on: true, limit: 1 }, key = 'pretend', yes = true, controller = desktop(), needsName = true, file = path.join(mkdtempSync(path.join(tmpdir(), 'live-')), 'spent.json') } = {}) {
  t.after(() => rmSync(path.dirname(file), { recursive: true, force: true }));
  const log = { asked: [], sent: [], told: [], submitted: [], messages: [], answers: [] };
  controller.message = (role, text) => log.messages.push([role, text]);
  let words = '';
  const talk = new LiveTalk({
    file, settings: () => settings, save: (next) => { settings = next; }, key: () => key, controller, extraFor: async () => null, mode: () => 'control', name: () => 'WormDive', needsName: () => needsName, listens: () => true,
    capture: async () => ({ stamp: '1', data: 'P' }), sketch: () => new Uint8Array(16), recognize: async () => words, understand: (text) => /^wormdive/i.test(text) ? { kind: 'command', text: text.replace(/^wormdive,? */i, '') } : { kind: 'ignore' },
    ends: (text) => parseCommand(text)?.[0].target === 'live', answer: (_review, text, approved) => log.answers.push([text, approved]), send: (value) => log.sent.push(value), changed() {}, note() {}, tell: (text) => log.told.push(text), submit: (text) => log.submitted.push(text),
    address: server?.address, options: { tick: 10, retries: [10] },
  });
  t.after(() => talk.stop());
  return { talk, log, file, controller, ask: async (question) => { log.asked.push(question); return yes; }, hear: (text, began = Date.now()) => { words = text; return talk.hear({ audio: new ArrayBuffer(8), began, still: () => true }); }, get settings() { return settings; } };
}

test('It is off by default, needs a key, and asks with the price before anything is opened', async (t) => {
  const server = await company(t, greets);
  const fresh = await app(t, server, { settings: {} });
  assert.equal(fresh.talk.page().on, false);
  await assert.rejects(fresh.talk.turn('on', fresh.ask), /turned off/);
  const poor = await app(t, server, { key: '' });
  await assert.rejects(poor.talk.turn('on', poor.ask), /API key/);
  const no = await app(t, server, { yes: false });
  await assert.rejects(no.talk.turn('on', no.ask), { declined: true });
  assert.match(no.log.asked[0], /\$0\.\d+ for each minute.*\$1\.00 a day.*pictures of your screen/s);
  assert.deepEqual([fresh.log.asked.length, poor.log.asked.length, server.clients.length], [0, 0, 0]);
  const spent = await app(t, server);
  new Spending(spent.file).set(1);
  await assert.rejects(spent.talk.turn('on', spent.ask), /your limit/);
});

test('The microphone: nothing is sent while a question is open, and its answer stays on this PC', async (t) => {
  const server = await company(t, greets), { talk, log, ask, hear, controller } = await app(t, server);
  assert.match(await talk.turn('on', ask), /on/);
  await until(() => talk.view().phase === 'open');
  const sounds = () => server.all.filter(({ type }) => type === 'input_audio_buffer.append').length;
  talk.sound(block().buffer, true);
  await until(() => sounds() === 1);
  controller.review = { id: 'r', asked: Date.now() - 10 };
  talk.sound(block().buffer, true);
  await hear('yes');
  assert.deepEqual(log.answers, [], 'With a name set, a bare yes can be for somebody else');
  await hear('WormDive, yes');
  await hear('WormDive, no', Date.now() - 1000);
  assert.deepEqual(log.answers, [['yes', true]], 'Words from before the question are no answer');
  await delay(30);
  assert.equal(sounds(), 1);
  controller.review = null;
  controller.start('Live talk', 'x', 'control');
  await hear('stop');
  assert.equal(controller.session, null);
  await hear('stop live talk');
  assert.equal(talk.on, false);
  assert.deepEqual(log.told, []);
});

test('At the limit the usual AI gets the open request, and the day remembers what was spent', async (t) => {
  const server = await company(t, greets), { talk, log, ask, hear, file } = await app(t, server);
  await talk.turn('on', ask);
  await until(() => talk.view().phase === 'open');
  await hear('What does this button do?');
  talk.manage({ what: 'set', limit: 0.05 });
  server.clients[0].send({ type: 'response.done', response: { status: 'cancelled', output: [], usage: { input_token_details: { text_tokens: 100_000 }, output_token_details: {} } } });
  await until(() => !talk.on);
  assert.deepEqual(log.submitted, ['What does this button do?']);
  assert.match(log.told[0], /limit for today/);
  assert.ok(Math.abs(JSON.parse(readFileSync(file, 'utf8')).dollars - 0.06) < 0.001);
  writeFileSync(file, JSON.stringify({ day: '2020-1-1', dollars: 9 }));
  assert.equal(new Spending(file).today, 0, 'A new day begins at nothing');
});

test('What it says itself does not stop it, and a resting one hears only what is meant for it', async (t) => {
  const server = await company(t, greets), { talk, hear, ask, controller, log } = await app(t, server);
  await talk.turn('on', ask);
  await until(() => talk.view().phase === 'open');
  controller.start('Live talk', 'x', 'control');
  server.clients[0].send({ type: 'response.output_audio_transcript.delta', delta: 'Press the red button and then stop the video there' });
  server.clients[0].send({ type: 'response.output_audio.delta', item_id: 'a', delta: silence(3) });
  await until(() => log.sent.length);
  await hear('and then stop the video there');
  assert.ok(controller.session);
  controller.stop();
  talk.live.playing = null;
  talk.live.heardUntil = 0;
  talk.live.rest();
  await hear('I will have pizza tonight');
  await delay(30);
  assert.equal(server.clients.length, 1);
  await hear('WormDive, open my mail');
  await until(() => server.clients[1]?.got.some(({ item }) => item?.content?.[0].text === 'open my mail'));
});

test('Settings: a new company forgets the model of the old one, and nothing strange is taken', async (t) => {
  const { talk } = await app(t, null, { settings: { on: true, with: 'openai', model: 'gpt-realtime-2.1', limit: 2 } });
  assert.deepEqual((({ with: id, model, limit }) => [id, model, limit])(talk.manage({ what: 'set', with: 'google' })), ['google', '', 2]);
  assert.throws(() => talk.manage({ what: 'set', limit: -1 }));
  assert.throws(() => talk.manage({ what: 'set', model: 'x y?key=' }));
  assert.ok(talk.page().companies.every(({ cost }) => cost.every((amount) => amount > 0 && amount < 1)));
});

test('The bar plays pieces without gaps, is quiet at once, and shows the cost', async () => {
  const on = {}, started = [], stopped = [], button = { hidden: true, querySelector: () => button.price, price: { textContent: '' }, addEventListener(_name, run) { this.click = run; } }, calls = [];
  class AudioContext {
    currentTime = 1;
    resume() {} close() { stopped.push('context'); return Promise.resolve(); }
    createBuffer(_channels, length, rate) { const data = new Float32Array(length); return { duration: length / rate, getChannelData: () => data }; }
    createBufferSource() { return { connect() {}, addEventListener() {}, start: (at) => started.push(at), stop: () => stopped.push('sound') }; }
  }
  const api = { on: (name, run) => { on[name] = run; }, call: async (name, value) => { calls.push([name, value]); return { live: null }; } };
  require('node:vm').runInNewContext(readFileSync(path.join(__dirname, '..', 'src', 'ui', 'live.js'), 'utf8'), { window: { wormdive: api, wormdiveSound: { useSpeaker: async () => {} } }, document: { getElementById: () => button }, AudioContext, Int16Array, Set, Math, Promise });
  await delay(5);
  on.state({ live: { phase: 'open', with: 'OpenAI', today: 0.04, limit: 1 } });
  assert.deepEqual([button.hidden, button.price.textContent], [false, '$0.04']);
  for (let i = 0; i < 2; i++) on.live({ audio: new Uint8Array(4800) });
  await delay(5);
  assert.ok(Math.abs(started[1] - started[0] - 0.1) < 1e-9, 'A tenth of a second each');
  on.live({ audio: new Uint8Array(4800) });
  on.live({ hush: true });
  await delay(5);
  assert.deepEqual([started.length, stopped.length], [2, 2], 'What had not begun is never played');
  button.click();
  assert.deepEqual({ ...calls.at(-1)[1] }, { what: 'stop' });
  on.state({ live: null });
  assert.ok(button.hidden && stopped.includes('context'));
});

test('Small parts: sound keeps its length over many blocks, and an unknown model counts as the most expensive', () => {
  const converter = new Converter(16_000, 24_000), wave = Float32Array.from({ length: 16_000 }, (_, i) => Math.sin(i / 20));
  let samples = [];
  for (let at = 0; at < wave.length; at += 1000) samples.push(...new Int16Array(converter.take(wave.subarray(at, at + 1000)).buffer.slice(0)));
  assert.ok(Math.abs(samples.length - 24_000) <= 1);
  const steps = samples.slice(1).map((value, i) => Math.abs(value - samples[i]));
  assert.ok(Math.max(...steps) < 32767 / 20, 'No clicks between the blocks');
  const meter = new Meter({ tokens: { heard: 10, said: 20, picture: 1 }, limit: 1 });
  meter.heard(60);
  assert.ok(!meter.known && Math.abs(meter.cost - 600 * 32 / 1e6) < 1e-9);
  meter.usage({ input: none, cached: none, output: none });
  assert.equal(meter.cost, 0);
  assert.ok(roughly('gpt-realtime-2.1', adapters.openai) > roughly('gpt-realtime-2.1-mini', adapters.openai));
});

test('Plain words start and stop it, and going live somewhere else does not', () => {
  const change = (text) => { const steps = parseCommand(text); return steps?.length === 1 && steps[0].target === 'live' ? steps[0].change : null; };
  for (const text of ['start live talk', 'Turn on live talk', 'let’s talk live', 'Talk to me live', 'start a live conversation', 'start a real-time conversation', 'switch to real-time voice', 'can we talk in real time', 'turn live talk on', 'please start the live voice mode', 'begin a live chat with me', 'I want to talk to you live'])
    assert.equal(change(text), 'on', text);
  for (const text of ['stop live talk', 'end the live conversation', 'turn off live talk', 'turn the live talk off', 'leave live voice mode', 'stop talking live', 'quit the real-time conversation'])
    assert.equal(change(text), 'off', text);
  for (const text of ['go live', 'start my live stream', 'start live streaming', 'go live on Twitch', 'open live chat', 'turn on live captions', 'stop the live stream', 'talk to support in the live chat', 'start a live chat with support', 'what is live talk', 'play talk live by nobody', 'open the live settings', 'stop talking'])
    assert.equal(change(text), null, text);
});
