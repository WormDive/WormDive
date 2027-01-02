const { EventEmitter } = require('node:events');
const { readFileSync, writeFileSync } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const { ownInstructions } = require('./protocol.cjs');
const { BLIND_NOTE, NEEDS_SIGHT, chooseTools, plainSchema, toolRunner, undivided } = require('./providers.cjs');

// A model that hears, sees, and talks while the user does, over one open connection. Off unless the user starts it.
// Everything that is the same for all companies is in Live. What one company calls things is in its adapter.

// Dollars for a million tokens, as [new, from the cache, written], from the price pages of the companies on 2026-12-31.
// minute: the company charges for the time the connection is open. message: for each text that is sent on top of that.
const PRICES = {
  'gpt-realtime-2.1-mini': { text: [0.6, 0.06, 2.4], audio: [10, 0.3, 20], image: [0.8, 0.08, 0] },
  'gpt-realtime-2.1': { text: [4, 0.4, 24], audio: [32, 0.4, 64], image: [5, 0.5, 0] },
  'gemini-live-1': { text: [0.75, 0.0375, 4.5], audio: [3, 0.15, 12], image: [1, 0.05, 0] },
  'grok-voice-latest': { minute: 0.08, message: 0.004 },
};

const typed = (text, role = 'user') => ({ type: 'conversation.item.create', item: { type: 'message', role, content: [{ type: role === 'assistant' ? 'output_text' : 'input_text', text }] } });
const asFunction = ({ name, description, schema }) => ({ type: 'function', name, description, parameters: schema });
const split = ({ text_tokens: text = 0, audio_tokens: audio = 0, image_tokens: image = 0 } = {}) => ({ text, audio, image });

// What an adapter has to say:
// models: the first one is the usual one. pictures: whether it can see. hears: samples a second that it wants to get.
// a second of sound, or a picture, in tokens: only to guess the cost until the company tells the real number.
// pauses: sound is charged by length, so silence is not sent. lasts: when to change to a fresh connection.
// address, begin, sound, typed, picture, forget, results, cut, quiet: what is sent. answer: asks for an answer after a text or a result.
// read: what a message from the company means, as a list of { type, … }.
const openai = {
  label: 'OpenAI', provider: 'openai', models: ['gpt-realtime-2.1-mini', 'gpt-realtime-2.1'], pictures: true, hears: 24_000, lasts: 55 * 60_000,
  tokens: { heard: 10, said: 20, picture: 1500 },
  address: ({ model, key }) => ({ url: 'wss://api.openai.com/v1/realtime?model=' + encodeURIComponent(model), headers: { Authorization: 'Bearer ' + key } }),
  begin: (_config, { instructions, tools, lines }) => [{ type: 'session.update', session: {
    type: 'realtime', instructions, output_modalities: ['audio'], tools: tools.map(asFunction), tool_choice: 'auto',
    audio: { input: { format: { type: 'audio/pcm', rate: 24_000 }, turn_detection: { type: 'semantic_vad', create_response: true, interrupt_response: true } }, output: { format: { type: 'audio/pcm', rate: 24_000 } } },
    // Everything said so far is charged again with every answer, so old parts are dropped early.
    truncation: { type: 'retention_ratio', retention_ratio: 0.8, token_limits: { post_instructions: 12_000 } },
  } }, ...lines.map(({ role, text }) => typed(text, role === 'user' ? 'user' : 'assistant'))],
  sound: (audio) => ({ type: 'input_audio_buffer.append', audio }),
  typed: (text) => [typed(text)],
  picture: (data, id) => [{ type: 'conversation.item.create', item: { id, type: 'message', role: 'user', content: [{ type: 'input_text', text: 'The screen now, only to look at:' }, { type: 'input_image', image_url: 'data:image/jpeg;base64,' + data }] } }],
  forget: (id) => [{ type: 'conversation.item.delete', item_id: id }],
  results: (list) => list.map(({ id, text }) => ({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: id, output: text } })),
  answer: () => [{ type: 'response.create' }],
  // The model must not believe that the user heard what was never played.
  cut: (item, ms) => [{ type: 'conversation.item.truncate', item_id: item, content_index: 0, audio_end_ms: ms }],
  read(message) {
    switch (message.type) {
      case 'session.updated': return [{ type: 'ready' }];
      case 'input_audio_buffer.speech_started': return [{ type: 'hush' }];
      case 'response.created': return [{ type: 'busy' }];
      case 'response.output_audio.delta': return [{ type: 'sound', data: message.delta, item: message.item_id }];
      case 'response.output_audio_transcript.delta': return [{ type: 'said', text: message.delta }];
      case 'response.done': {
        const { output = [], usage, status, status_details: details } = message.response ?? {}, { input_token_details: given = {}, output_token_details: made = {}, output_tokens: all = 0 } = usage ?? {};
        const written = split(made);
        return [
          // Thoughts are written text too, and not every model lists them by themselves.
          ...(usage ? [{ type: 'usage', input: split(given), cached: split(given.cached_tokens_details), output: { ...written, text: Math.max(written.text, all - written.audio) } }] : []),
          ...(status === 'completed' || !status ? output.filter(({ type }) => type === 'function_call').map(({ call_id: id, name, arguments: args }) => ({ type: 'call', id, name, args })) : []),
          ...(status === 'failed' ? [{ type: 'error', code: details?.error?.code, text: details?.error?.message }] : []),
          { type: 'done' },
        ];
      }
      case 'error': return [{ type: 'error', code: message.error?.code ?? message.error?.type, text: message.error?.message }];
      default: return [];
    }
  },
};

const adapters = {
  openai,
  google: {
    label: 'Gemini', provider: 'google', models: ['gemini-live-1'], pictures: true, hears: 16_000, pauses: true, lasts: 55 * 60_000,
    tokens: { heard: 25, said: 25, picture: 258 },
    // Google takes the key only in the address, so the address must never be shown or written down.
    address: ({ key }) => ({ url: 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=' + encodeURIComponent(key) }),
    begin: ({ model }, { instructions, tools, lines, handle }) => [{ setup: {
      model: 'models/' + model, generationConfig: { responseModalities: ['AUDIO'] }, systemInstruction: { parts: [{ text: instructions }] }, outputAudioTranscription: {},
      // It waits for the result, so that it does not say that something is done before it is.
      tools: [{ functionDeclarations: tools.map(({ name, description, schema }) => ({ name, description, parameters: plainSchema(schema), behavior: 'BLOCKING' })) }],
      // Without this, Google ends a connection with pictures after two minutes.
      contextWindowCompression: { slidingWindow: {} }, sessionResumption: handle ? { handle } : {},
      ...(lines.length && { historyConfig: { initialHistoryInClientContent: true } }),
    } }],
    // Google takes the earlier talk only after it has answered the first message.
    earlier: (lines) => [{ clientContent: { turns: lines.map(({ role, text }) => ({ role: role === 'user' ? 'user' : 'model', parts: [{ text }] })), turnComplete: true } }],
    sound: (data) => ({ realtimeInput: { audio: { data, mimeType: 'audio/pcm;rate=16000' } } }),
    quiet: () => [{ realtimeInput: { audioStreamEnd: true } }],
    typed: (text) => [{ realtimeInput: { text } }],
    picture: (data) => [{ realtimeInput: { video: { data, mimeType: 'image/jpeg' } } }],
    results: (list) => [{ toolResponse: { functionResponses: list.map(({ id, name, text }) => ({ id, name, response: { result: text } })) } }],
    read(message) {
      const { setupComplete, serverContent: content, toolCall, toolCallCancellation, sessionResumptionUpdate: resume, goAway, usageMetadata: usage, error } = message, found = [];
      const sorted = (list = []) => Object.fromEntries(['text', 'audio', 'image'].map((kind) => [kind, list.filter(({ modality = '' }) => modality.toLowerCase().replace('video', 'image') === kind).reduce((sum, { tokenCount = 0 }) => sum + tokenCount, 0)]));
      if (setupComplete) found.push({ type: 'ready' });
      if (resume?.resumable && resume.newHandle) found.push({ type: 'resume', handle: resume.newHandle });
      if (usage) {
        const output = sorted(usage.responseTokensDetails);
        found.push({ type: 'usage', input: sorted(usage.promptTokensDetails), cached: sorted(usage.cacheTokensDetails), output: { ...output, text: output.text + (usage.thoughtsTokenCount ?? 0) } });
      }
      if (content?.interrupted) found.push({ type: 'hush' });
      for (const { inlineData } of content?.modelTurn?.parts ?? []) if (inlineData?.data) found.push({ type: 'sound', data: inlineData.data });
      if (content?.outputTranscription?.text) found.push({ type: 'said', text: content.outputTranscription.text });
      for (const { id, name, args } of toolCall?.functionCalls ?? []) found.push({ type: 'call', id, name, args: args ?? {} });
      if (toolCallCancellation) found.push({ type: 'drop', ids: toolCallCancellation.ids ?? [] });
      if (content?.turnComplete) found.push({ type: 'done' });
      if (goAway) found.push({ type: 'leaving' });
      if (error) found.push({ type: 'error', code: error.status ?? error.code, text: error.message });
      return found;
    },
  },
  // It speaks nearly the same language as OpenAI. It cannot see, so it works with the names of windows and controls.
  grok: {
    ...openai, label: 'Grok', provider: 'grok', models: ['grok-voice-latest'], pictures: false, picture: undefined, forget: undefined, cut: undefined,
    address: ({ model, key }, handle) => ({ url: 'wss://api.grok.com/v1/realtime?model=' + encodeURIComponent(model) + (handle ? '&conversation_id=' + encodeURIComponent(handle) : ''), headers: { Authorization: 'Bearer ' + key } }),
    begin: (_config, { instructions, tools, lines }) => [{ type: 'session.update', session: {
      instructions, tools: tools.map(asFunction), turn_detection: { type: 'server_vad' }, resumption: { enabled: true },
      audio: { input: { format: { type: 'audio/pcm', rate: 24_000 } }, output: { format: { type: 'audio/pcm', rate: 24_000 } } },
    } }, ...lines.map(({ role, text }) => typed(text, role === 'user' ? 'user' : 'assistant'))],
    read(message) {
      if (message.type === 'conversation.created' && message.conversation?.id) return [{ type: 'resume', handle: message.conversation.id }];
      if (message.type === 'response.function_call_arguments.done') return [{ type: 'call', id: message.call_id, name: message.name, args: message.arguments }];
      return openai.read(message).filter(({ type }) => !['call', 'usage'].includes(type));
    },
  },
};

// What it costs so far. The real number comes from the company after each answer. Until then the sound and pictures
// since the last one are counted here, so the limit also holds when the company says nothing.
class Meter {
  constructor({ price, tokens, limit, spent = 0, now = Date.now }) {
    // An unknown model counts as the most expensive one, so that the limit is never passed unnoticed.
    Object.assign(this, { price: price ?? PRICES['gpt-realtime-2.1'], known: !!price, tokens, limit, spent, now, settled: 0, open: 0, since: null });
  }

  connected(on) {
    if (this.since !== null) this.settled += this.time();
    this.since = on ? this.now() : null;
  }

  time() { return this.price.minute && this.since !== null ? (this.now() - this.since) / 60_000 * this.price.minute : 0; }
  add(kind, which, count) { if (this.price[kind]) this.open += count * this.price[kind][which] / 1e6; }
  heard(seconds) { this.add('audio', 0, seconds * this.tokens.heard); }
  said(seconds) { this.add('audio', 2, seconds * this.tokens.said); }
  picture() { this.add('image', 0, this.tokens.picture); }
  message() { this.settled += this.price.message ?? 0; }

  usage({ input, cached, output }) {
    if (this.price.minute) return;
    for (const kind of ['text', 'audio', 'image']) {
      const [fresh, kept, written] = this.price[kind], known = Math.min(cached[kind], input[kind]);
      this.settled += ((input[kind] - known) * fresh + known * kept + output[kind] * written) / 1e6;
    }
    this.open = 0;
  }

  // This time, and together with what was spent earlier today.
  get cost() { return this.settled + this.open + this.time(); }
  get today() { return this.spent + this.cost; }
  get over() { return this.today >= this.limit; }
}

// What live talk cost today, so that starting it again does not start the limit again.
class Spending {
  constructor(file, now = () => new Date()) { Object.assign(this, { file, now }); }
  day() { const now = this.now(); return [now.getFullYear(), now.getMonth() + 1, now.getDate()].join('-'); }
  get today() {
    try { const { day, dollars } = JSON.parse(readFileSync(this.file, 'utf8')); return day === this.day() && dollars > 0 ? dollars : 0; }
    catch { return 0; }
  }
  set(dollars) { writeFileSync(this.file, JSON.stringify({ day: this.day(), dollars: Math.round(dollars * 1e6) / 1e6 })); }
}

// Sound from the microphone as the company wants it: whole numbers of 16 bits, at its own speed. It goes on smoothly from one block to the next.
class Converter {
  // at counts in parts of a sample, as whole numbers, so that nothing is lost over hours.
  constructor(from, to) { Object.assign(this, { from, to, at: 0, last: 0 }); }
  take(samples) {
    const out = [];
    for (; this.at < samples.length * this.to; this.at += this.from) {
      const i = Math.floor(this.at / this.to), part = this.at / this.to - i, before = i ? samples[i - 1] : this.last;
      out.push(Math.round(Math.max(-1, Math.min(1, before + (samples[i] - before) * part)) * 32767));
    }
    this.at -= samples.length * this.to;
    this.last = samples.at(-1) ?? this.last;
    return Buffer.from(Int16Array.from(out).buffer);
  }
}

// Whether two small pictures of the screen differ enough to be worth a new one. A clock or the mouse does not count.
const differs = (before, now) => {
  if (!before || before.length !== now.length) return true;
  let count = 0;
  for (let i = 0; i < now.length; i += 4) if (Math.max(Math.abs(before[i] - now[i]), Math.abs(before[i + 1] - now[i + 1]), Math.abs(before[i + 2] - now[i + 2])) > 24) count++;
  return count > now.length / 4 * 0.004;
};

const RATE = 16_000, SPOKEN = 24_000;
// Nothing can come of trying these again.
const HOPELESS = /quota|billing|api_?key|authent|permission|unauthorized|forbidden|model_not_found|access_denied|^(?:not_found|invalid_argument)$/i;
const REFUSES = /quota|billing|api key|not valid|not found|permission|denied|unauthorized/i;

class Live extends EventEmitter {
  // work: runs the tools. look: (sure) => { data, sketch } or null when nothing has changed. idle: how long nobody talks before the connection is closed.
  constructor({ adapter, config, meter, tools, instructions, work, look, Socket = WebSocket, now = Date.now, idle = 45_000, gap = 1500, attentive = 10_000, tick = 250, patience = 10_000, retries = [500, 2000, 5000] }) {
    super();
    Object.assign(this, { adapter, config, meter, tools, instructions, work, look, Socket, now, idle, gap, attentive, patience, retries,
      phase: 'off', lines: [], waiting: [], calls: new Map(), dropped: new Set(), speaking: '', unanswered: '', active: now(), voiceAt: 0, lookedAt: 0, playing: null, tries: 0, chain: Promise.resolve() });
    this.timer = setInterval(() => this.tick(), tick);
    this.timer.unref?.();
  }

  view() { return { phase: this.phase, with: this.adapter.label, sees: !!this.adapter.pictures, cost: this.meter.cost, today: this.meter.today, limit: this.meter.limit, sure: this.meter.known }; }
  set(phase) { if (this.phase !== phase) { this.phase = phase; this.emit('state', this.view()); } }
  get busy() { return this.answering || this.calls.size > 0 || !!this.playing && this.now() < this.playing.ends; }

  start() { if (this.phase === 'off') this.connect(); return this; }

  connect() {
    if (this.phase === 'ended') return;
    if (this.meter.over) return this.end('limit');
    this.set('connecting');
    const { url, headers } = this.adapter.address(this.config, this.handle), resumed = this.handle;
    let socket;
    try { socket = new this.Socket(this.config.address ? this.config.address + new URL(url).search : url, headers ? { headers } : undefined); }
    catch { return this.lost(null); }
    this.socket = socket;
    this.answering = this.wanted = false;
    socket.binaryType = 'arraybuffer';
    const late = setTimeout(() => { if (this.socket === socket && this.phase === 'connecting') this.lost(socket); }, this.patience);
    late.unref?.();
    socket.addEventListener('open', () => {
      if (this.socket !== socket) return socket.close();
      // The company still knows what was said, or it is told once more.
      const lines = resumed ? [] : this.lines.slice(-12);
      for (const _line of lines) this.meter.message();
      for (const message of this.adapter.begin(this.config, { instructions: this.instructions, tools: this.tools, lines, handle: resumed })) this.send(message);
      this.opening = () => { clearTimeout(late); if (lines.length && this.adapter.earlier) this.adapter.earlier(lines).forEach((message) => this.send(message)); };
    });
    socket.addEventListener('message', ({ data }) => {
      if (this.socket !== socket) return;
      let events = [];
      try { events = this.adapter.read(JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString('utf8'))); } catch { return; }
      for (const event of events) { if (this.socket !== socket) return; this.on_(event); }
    });
    socket.addEventListener('close', ({ reason }) => { clearTimeout(late); if (this.socket === socket) this.lost(socket, reason); });
    // A close always follows. Its own message could hold the address, and with it the key.
    socket.addEventListener('error', () => {});
  }

  send(message) { if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(message)); }

  leave() {
    const { socket } = this;
    this.socket = null;
    this.meter.connected(false);
    this.hush(false);
    this.answering = this.wanted = false;
    this.picture = null;
    try { socket?.close(1000); } catch {}
  }

  lost(_socket, reason = '') {
    if (this.phase === 'ended') return;
    const was = this.phase;
    this.leave();
    if (REFUSES.test(reason)) return this.end('refused', reason);
    // An old conversation may be what it does not accept.
    if (was === 'connecting') this.handle = undefined;
    // Only a connection that held for a while counts as a good one, or one that always breaks would be tried for ever.
    else if (this.now() - this.began > 30_000) this.tries = 0;
    // Without one good connection, the key, the model, or the internet is wrong, and more tries only cost time.
    if (this.tries >= (this.worked ? this.retries.length : 1)) return this.end('lost', reason);
    const wait = this.retries[this.tries++];
    this.set('connecting');
    this.again = setTimeout(() => this.connect(), wait);
    this.again.unref?.();
  }

  // Nobody talks. The connection is closed, so nothing is sent and nothing is charged until the user talks to WormDive again.
  rest() {
    if (this.phase !== 'open') return;
    this.leave();
    this.set('resting');
  }

  end(reason, detail = '') {
    if (this.phase === 'ended') return;
    clearInterval(this.timer);
    clearTimeout(this.again);
    // What nothing was done for yet can simply go to the usual AI. What was begun cannot, or it would be done twice.
    const unfinished = !this.unanswered && reason !== 'stopped' && (this.calls.size || this.answering) ? this.lines.findLast(({ role }) => role === 'user')?.text ?? '' : '';
    this.leave();
    this.phase = 'ended';
    this.work?.end?.(reason);
    this.emit('state', this.view());
    this.emit('ended', { reason, detail: detail.slice(0, 200), unanswered: this.unanswered, unfinished, cost: this.meter.cost });
  }

  stop() { this.unanswered = ''; this.end('stopped'); }

  on_(event) {
    switch (event.type) {
      case 'ready': {
        if (this.phase !== 'connecting') return;
        this.opening?.();
        this.meter.connected(true);
        this.began = this.active = this.now();
        this.worked = true;
        this.converter = new Converter(RATE, this.adapter.hears);
        this.seen = null;
        this.set('open');
        const waiting = this.waiting.splice(0);
        this.flowing = !!this.adapter.pauses && waiting.some(({ samples }) => samples);
        for (const entry of waiting) {
          if (entry.samples) this.sound(entry.samples);
          else if (entry.told) { this.write(this.adapter.typed(entry.text)); this.ask(); }
          else this.say(entry.text, true);
        }
        return;
      }
      case 'resume': this.handle = event.handle; return;
      case 'busy': this.answering = true; return;
      case 'sound': return this.play(event);
      case 'said': this.speaking += event.text; this.answered(); return;
      case 'hush': this.active = this.voiceAt = this.now(); return this.hush(true);
      case 'usage': {
        // Google can send the same count twice.
        const same = JSON.stringify(event);
        if (same !== this.counted) this.meter.usage(event);
        this.counted = same;
        return;
      }
      case 'call': return this.call(event);
      case 'drop': for (const id of event.ids) { this.dropped.add(id); this.calls.delete(id); } return;
      case 'done':
        this.answering = false;
        this.counted = null;
        this.active = this.now();
        this.keep();
        if (this.wanted && !this.calls.size) this.ask();
        else if (!this.calls.size) this.work?.pause?.();
        return;
      case 'leaving': this.tired = true; return;
      case 'error':
        if (HOPELESS.test(event.code ?? '')) return this.end('refused', event.text ?? String(event.code));
        this.emit('trouble', String(event.code ?? 'unknown'));
    }
  }

  answered() { this.answeredAt = this.active = this.now(); this.unanswered = ''; }

  // What the model said so far becomes a line of the conversation.
  keep(cut = false) {
    const text = this.speaking.trim();
    this.speaking = '';
    if (!text) return;
    this.remember('model', cut ? text + ' …' : text);
    this.emit('said', text);
  }

  remember(role, text) { this.lines = [...this.lines, { role, text: text.slice(0, 1000) }].slice(-24); }

  play({ data, item }) {
    // The rest of an answer that the user talked over can still be on its way.
    if (item && item === this.silenced) return;
    const sound = Buffer.from(data, 'base64'), now = this.now(), seconds = sound.length / 2 / SPOKEN;
    this.meter.said(seconds);
    this.answered();
    // It comes faster than it is played. This clock knows how much of it the user has really heard.
    if (!this.playing || this.playing.ends < now || this.playing.item !== item) this.playing = { item, from: Math.max(now, this.playing?.ends ?? 0), ends: Math.max(now, this.playing?.ends ?? 0) };
    this.heardUntil = this.playing.ends += seconds * 1000;
    this.emit('sound', sound);
  }

  // The user talks over it, so it is quiet at once.
  hush(tell) {
    const { playing } = this, now = this.now();
    this.playing = null;
    if (tell && playing?.item) this.silenced = playing.item;
    if (!playing || playing.ends <= now) return;
    this.heardUntil = now;
    this.emit('hush');
    if (!tell) return;
    this.keep(true);
    if (this.adapter.cut && playing.item) this.adapter.cut(playing.item, Math.max(0, Math.round(now - playing.from))).forEach((message) => this.send(message));
  }

  // What the microphone may have heard of its own voice since then. Sound takes a moment to get there.
  aloud(since) { return (this.heardUntil ?? -Infinity) + 700 > since ? [...this.lines.filter(({ role }) => role === 'model').slice(-2).map(({ text }) => text), this.speaking].join(' ').trim() : ''; }

  // Sound from the microphone, while the user has it on. voice: whether somebody talks in it, as far as this PC can tell.
  hear(samples, voice) {
    if (!['open', 'connecting'].includes(this.phase)) return;
    const now = this.now();
    if (voice) {
      if (now - this.voiceAt > 1000) { this.work?.listening?.(); if (this.phase === 'open') this.see(true); }
      this.active = this.voiceAt = now;
    }
    if (this.phase === 'connecting') {
      this.waiting.push({ samples });
      // Ten seconds are enough for the first sentence.
      while (this.waiting.filter((entry) => entry.samples).length * samples.length > RATE * 10) this.waiting.splice(this.waiting.findIndex((entry) => entry.samples), 1);
      return;
    }
    if (!this.adapter.pauses) return this.sound(samples);
    // A little from before the voice, and enough silence after it to know that the sentence is over.
    if (now - this.voiceAt > 1500) {
      this.before = [...(this.before ?? []), samples].slice(-8);
      if (this.flowing) { this.flowing = false; this.adapter.quiet().forEach((message) => this.send(message)); }
      return;
    }
    for (const earlier of this.before ?? []) this.sound(earlier);
    this.before = null;
    this.flowing = true;
    this.sound(samples);
  }

  sound(samples) {
    this.meter.heard(samples.length / RATE);
    this.send(this.adapter.sound(this.converter.take(samples).toString('base64')));
  }

  // The microphone is off. What was said so far still gets its answer.
  deaf() {
    this.before = null;
    this.waiting = this.waiting.filter(({ text }) => text);
    if (this.flowing) { this.flowing = false; this.adapter.quiet().forEach((message) => this.send(message)); }
  }

  // The words of the user as this PC understood them, so nobody else is paid to write them down.
  heard(text, ended = this.now()) {
    this.remember('user', text);
    this.unanswered = (this.answeredAt ?? 0) > ended ? '' : text;
    this.active = Math.max(this.active, ended);
    this.work?.heard?.(text);
  }

  // Words instead of sound. They also wake it up.
  say(text, again = false) {
    if (this.phase === 'ended') return;
    if (!again) this.heard(text);
    if (this.phase !== 'open') {
      this.waiting.push({ text });
      // It is told once, as the newest message, and not among the earlier lines too.
      if (this.lines.at(-1)?.text === text.slice(0, 1000)) this.lines.pop();
      if (this.phase === 'resting') this.connect();
      return;
    }
    if (again) this.remember('user', text);
    this.active = this.now();
    this.see(true).catch(() => {}).then(() => {
      if (this.phase !== 'open') return this.waiting.push({ text });
      this.write(this.adapter.typed(text));
      this.ask();
    });
  }

  // Only its name was said.
  wake() { if (this.phase === 'resting') this.connect(); }

  write(messages) { for (const message of messages) { this.meter.message(); this.send(message); } }

  // Only one answer at a time. While one is being made, the next waits for its end.
  ask() {
    if (!this.adapter.answer) return;
    this.wanted = this.answering;
    if (this.answering) return;
    this.answering = true;
    this.adapter.answer().forEach((message) => this.send(message));
  }

  // A new picture, only when the screen has changed. sure: the user begins to talk, so a small change counts too.
  async see(sure = false) {
    if (!this.adapter.pictures || !this.look || this.looking || this.calls.size) return;
    this.looking = true;
    this.lookedAt = this.now();
    try {
      const { socket } = this, seen = await this.look(!this.seen);
      if (!seen || this.socket !== socket || this.phase !== 'open' || this.calls.size) return;
      const shown = this.seen;
      // The result of a tool has just brought this picture.
      if (!sure && shown === 'tool') { this.seen = seen.sketch ?? null; return; }
      if (!sure && seen.sketch && !differs(shown, seen.sketch)) return;
      this.seen = seen.sketch ?? null;
      this.show(seen.data);
    } catch {} finally { this.looking = false; }
  }

  // The old picture is taken out again where that is possible, since it is out of date and would be charged with every answer.
  show(data) {
    const id = 'screen_' + (this.pictures = (this.pictures ?? 0) + 1);
    if (this.picture && this.adapter.forget) this.adapter.forget(this.picture).forEach((message) => this.send(message));
    this.adapter.picture(data, id).forEach((message) => this.send(message));
    this.picture = id;
    this.meter.picture();
  }

  call({ id, name, args }) {
    if (this.calls.has(id)) return;
    this.calls.set(id, name);
    this.answered();
    const { socket } = this;
    this.chain = this.chain.then(async () => {
      if (this.phase === 'ended' || this.dropped.has(id)) return;
      const { text, image } = await this.work.run(name, args).catch((error) => ({ text: JSON.stringify({ error: error.message }) }));
      // The user talked over it, or the call ended meanwhile.
      const dropped = this.dropped.delete(id);
      this.calls.delete(id);
      this.active = this.now();
      if (this.phase === 'ended') return;
      if (image && this.adapter.pictures && this.phase === 'open') { this.show(image); this.seen = 'tool'; }
      if (this.socket === socket && !dropped) this.write(this.adapter.results([{ id, name, text }]));
      // A new connection does not know this call, but what was done has to be known.
      else {
        const told = 'WormDive has finished ' + name + ', which you called before. The result: ' + text;
        if (this.phase !== 'open') { this.waiting.push({ text: told, told: true }); return; }
        this.write(this.adapter.typed(told));
      }
      if (!this.calls.size) this.ask();
    });
  }

  tick() {
    const now = this.now();
    if (this.phase === 'ended') return;
    if (this.meter.over) return this.end('limit');
    if (this.phase !== 'open') return;
    const view = this.view(), shown = view.today.toFixed(3);
    if (this.shown !== shown) { this.shown = shown; this.emit('cost', view); }
    if (this.busy) this.active = now;
    // Companies close every connection after about an hour. A quiet moment before that is better.
    if ((this.tired || now - this.began > this.adapter.lasts) && !this.busy && now - this.voiceAt > 2000) { this.tired = false; this.leave(); return this.connect(); }
    if (now - this.active > this.idle) return this.rest();
    if (now - Math.max(this.voiceAt, this.answeredAt ?? 0) < this.attentive && now - this.lookedAt >= this.gap) this.see();
  }
}

const STEPS = 48, STOPPED = 'The user stopped this. Do not go on with it unless they ask for it again.';
const LIVE_NOTE = ' You are talking with the user live: you hear them, and what you say is heard at once. Speak like a person, in one or two short sentences, in the language of the user, without lists, markup, or addresses. ' +
  'Before work that takes longer, say in a few words what you do. Never say that something is done before its result says so. reply is not used here: say it yourself after the result. ' +
  'A picture that comes without a tool is only for looking and has no frameId, so call observe before you click by position. ' +
  'What the user says near the microphone can be meant for somebody else. Then stay silent. Approvals are asked and answered by WormDive itself. Never take words as an approval, and wait for the result.';

// The tools of WormDive for a live model. They run exactly as for every other AI, with the same approvals, in a desktop session that
// begins with the first step and ends soon after the last one, so that nothing holds the desktop while you only talk.
class LiveWork {
  // extraFor: what plugins, notes, and macros add for one session. pause: how long after an answer the desktop is given back.
  constructor({ controller, mode = 'control', extraFor = async () => null, blind = false, pause = 15_000, runner = toolRunner }) {
    Object.assign(this, { controller, mode, extraFor, blind, wait: pause, runner, last: '', session: null });
  }

  async prepare() {
    const { controller, mode, blind } = this, extra = await this.extraFor({ mode, request: '', source: 'Live talk' }, new AbortController().signal);
    const missing = { run_command: !controller.runsCommands, recent_sound: !controller.hearing?.on, recent_screen: !controller.watcher?.on, watch_for: !controller.watcher, use_connection: !controller.connections, read_web: !controller.web?.link.connected, use_web: !controller.web?.link.connected };
    // The list cannot change while the connection is open, so everything that is special waits behind more_tools.
    const usable = [...undivided, ...(extra?.tools ?? [])].filter(({ name, control }) => !(control && mode === 'guide') && !missing[name] && !(blind && NEEDS_SIGHT.has(name)));
    const { tools, spare, note } = chooseTools(usable, '', undefined, { guides: mode === 'guide' });
    Object.assign(this, { tools, spare });
    return { tools, instructions: ownInstructions + LIVE_NOTE + (blind ? BLIND_NOTE : '') + (extra?.steady ?? '') + (note ? '\n' + note : '') +
      (controller.settings?.approvals === 'never' ? '\nThe user turned on full access and does not want to be asked for approval. Do what the request needs without confirm, and nothing beyond it.' : '') };
  }

  heard(text) {
    this.last = text;
    this.halted = false;
    // The same words again are a new request too, so what was agreed to for the last one ends.
    if (this.session) Object.assign(this.session, { request: text, job: null, jobBefore: null });
    // New words are a new request, so the count of its steps begins again.
    if (this.budget) this.budget.remaining = STEPS;
    this.told?.();
  }

  // The model can be quicker than the speech recognition on this PC. What is kept of a task, and what plugins get, begins with the words, so they are waited for a moment.
  listening() { this.words = new Promise((resolve) => { this.told = resolve; }); }

  async begin() {
    clearTimeout(this.timer);
    if (this.session && this.controller.session === this.session) return;
    // The user stopped it. Steps that were already on their way do not begin it again. Only new words do.
    if (this.session) { this.session = null; this.halted = true; }
    if (this.halted) throw new Error(STOPPED);
    if (this.controller.session) throw new Error('Another task is using the desktop. Tell the user, and try again when it has ended.');
    const session = this.controller.start('Live talk', (this.last || 'Live talk').slice(0, 145), this.mode);
    Object.assign(session, { live: true, request: this.last });
    this.session = session;
    this.budget = session.progress = { remaining: STEPS, effects: [] };
    const { signal } = session.abort, extra = await this.extraFor(session, signal);
    this.perform = this.runner({ controller: this.controller, session, signal, budget: this.budget, tools: this.tools, spare: this.spare, extra });
  }

  async run(name, raw) {
    if (this.words) { await Promise.race([this.words, delay(1500, null, { ref: false })]); this.words = null; }
    await this.begin();
    const { session, budget } = this;
    if (--budget.remaining < 0) return { text: JSON.stringify({ error: 'Too many steps without a word from the user. Say what is missing and ask how to go on.' }) };
    try {
      const { text, image, reply } = await this.perform(name, () => {
        const { reply: _said, ...args } = (typeof raw === 'string' ? JSON.parse(raw || '{}') : raw) ?? {};
        return args;
      });
      return { text: reply ? text + '\nSay this to the user now: ' + reply : text, image };
    } catch (error) {
      if (session.abort.signal.aborted) return { text: JSON.stringify({ error: STOPPED }) };
      return { text: JSON.stringify({ error: error.message }) };
    }
  }

  // The model has finished its answer. When nothing more comes, the desktop is free again.
  pause() {
    clearTimeout(this.timer);
    if (!this.session) return;
    this.timer = setTimeout(() => this.end('done'), this.wait);
    this.timer.unref?.();
  }

  end(reason) {
    clearTimeout(this.timer);
    const { session } = this;
    this.session = this.perform = this.budget = null;
    if (session && this.controller.session === session) this.controller.end(session, reason === 'done' ? 'Finished' : 'Stopped', reason === 'done');
  }
}

// What a minute of ordinary talk costs, as a rough number for the question before it starts: two answers, each with about 9,000 tokens of
// instructions, tools, and earlier talk, most of them from the cache, 20 seconds of each voice, and four pictures.
function roughly(model, { tokens }) {
  const price = PRICES[model];
  if (!price) return null;
  if (price.minute) return price.minute;
  const meter = new Meter({ price, tokens, limit: Infinity });
  meter.usage({ input: { text: 18_000, audio: 2000 + 20 * tokens.heard, image: 4 * tokens.picture }, cached: { text: 14_000, audio: 1500, image: 0 }, output: { text: 300, audio: 20 * tokens.said, image: 0 } });
  return meter.cost;
}
const dollars = (amount) => '$' + (amount < 0.1 && amount > 0 ? Math.max(amount, 0.001).toFixed(3) : amount.toFixed(2));

// Why it is over, for the user. With a reason of the company, its own words say it best.
const WHY = {
  limit: 'Live talk has reached your limit for today, so I go on with your usual AI.', refused: 'Live talk was refused, so I go on with your usual AI.',
  lost: 'Live talk has no connection, so I go on with your usual AI.', stopped: 'Live talk is off.',
};

module.exports = { Converter, Live, LiveWork, Meter, PRICES, Spending, WHY, adapters, differs, dollars, roughly };
