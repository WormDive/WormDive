(() => {
  const api = window.wormdive;
  let current = null;
  let waiting = null;
  let context;
  // What was said aloud lately, and when.
  let recent = [];
  // The sound of what is probably said next.
  let ready = new Map();
  // The reply that is said while the AI still writes it. When the user silenced it, the rest of it stays silent too.
  let written = { id: 0 };
  const MOST = 420, REST = 'The rest is on screen.';

  // Sound takes a moment to reach the microphone.
  function during(seconds) {
    const now = performance.now(), from = now - seconds * 1000 - 700;
    recent = recent.filter(({ until }) => until > now - 20_000);
    return recent.filter(({ until }) => until > from).map(({ text }) => text).join(' ');
  }

  async function aloud(text, playing) {
    const entry = { text, until: Infinity };
    recent.push(entry);
    try { await playing(); } finally { entry.until = performance.now(); }
  }

  // Read what a person would say aloud: no markup, code, or web addresses.
  const readable = (text) => text.replace(/```[\s\S]*?```/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/g, 'a link').replace(/[*_`#>|]+/g, '').replace(/\s+/g, ' ').trim();

  function spoken(text) {
    const plain = readable(text);
    if (plain.length <= MOST) return plain;
    const cut = plain.slice(0, MOST);
    return cut.slice(0, Math.max(cut.lastIndexOf('. ') + 1, 200)) + ' ' + REST;
  }

  // One sentence at a time, so the first words come early and a stop takes effect at once.
  function sentences(text) {
    return (text.match(/[^.!?…]+(?:[.!?…](?!\s|$)[^.!?…]*)*[.!?…]*/g) ?? []).map((part) => part.trim())
      .filter((part) => /[\p{L}\p{N}]/u.test(part)).flatMap((part) => part.match(/.{1,300}(?:\s|$)|.{1,300}/g));
  }

  function stop() {
    waiting = null;
    if (written.speech) written.speech.silent = true;
    const speech = current;
    current = null;
    // It may not have started yet.
    try { speech?.source?.stop(); } catch { }
    speech?.wake?.();
    window.speechSynthesis?.cancel();
  }

  async function play(speech, { samples, rate }) {
    if (!samples.length) return;
    context ??= new AudioContext();
    await window.wormdiveSound.useSpeaker(context);
    if (current !== speech) return;
    const buffer = context.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    speech.source = source;
    await window.wormdiveSound.play(context, source, () => current === speech);
  }

  // Windows' own voice, only when the natural one is missing or fails. It always uses the Windows default speakers.
  function basic(text) {
    if (!window.speechSynthesis) return Promise.resolve();
    return new Promise((resolve) => {
      const speech = new SpeechSynthesisUtterance(text);
      speech.addEventListener('end', resolve);
      speech.addEventListener('error', resolve);
      window.speechSynthesis.speak(speech);
      // A PC without a voice never reports an end.
      setTimeout(() => { if (!window.speechSynthesis.speaking) resolve(); }, 3000);
    });
  }

  // A few words around the work. They never interrupt anything, and the reply lets them finish.
  const note = (text) => { if (!current) say(text, true); };

  // Waits until what is being said is over. Tells whether it is still the turn of who waits.
  async function turn() {
    const mine = waiting = {};
    await current.over;
    return waiting === mine;
  }

  async function say(text, small = false) {
    const parts = sentences(spoken(text));
    const speech = { small, parts, whole: true, at: 0, made: [] };
    if (!small && parts.length && current?.small && current.source) {
      ahead(speech);
      if (!await turn()) return;
    }
    stop();
    if (parts.length) await read(speech);
  }

  function make(text) {
    const made = ready.get(text) ?? api.call('voice-audio', { text }).catch(() => null);
    ready.delete(text);
    return made;
  }

  // Makes the sound of a reply before it is certain that it will be said. If something else is said, it is never heard.
  function prepare(text) {
    ready = new Map(sentences(spoken(text)).slice(0, 2).map((part) => [part, make(part)]));
  }

  // The next sentence is made while one is heard.
  function ahead(speech) {
    for (let i = speech.at; i < Math.min(speech.at + 2, speech.parts.length); i++) speech.made[i] ??= make(speech.parts[i]);
  }

  // Says all parts. While the reply is not whole yet, it waits for more of them.
  async function read(speech) {
    let over;
    speech.over = new Promise((resolve) => { over = resolve; });
    current = speech;
    api.call('talking', true).catch(() => {});
    // Windows only knows whether WormDive is muted once it makes a sound.
    setTimeout(() => api.call('speaking').catch(() => {}), 1500);
    try { while (current === speech) {
      if (speech.at >= speech.parts.length) {
        if (speech.whole) break;
        await new Promise((resolve) => { speech.wake = resolve; });
        continue;
      }
      ahead(speech);
      const audio = await speech.made[speech.at];
      if (current !== speech) return;
      if (!audio) {
        const rest = speech.parts.slice(speech.at).join(' ');
        speech.at = speech.parts.length;
        await aloud(rest, () => basic(rest));
        continue;
      }
      const text = speech.parts[speech.at];
      speech.made[speech.at++] = null;
      ahead(speech);
      await aloud(text, () => play(speech, audio));
    } } finally {
      over();
      if (current === speech) current = null;
      if (!current) api.call('talking', false).catch(() => {});
    }
  }

  // One more piece of the reply with this number. whole: nothing follows it.
  async function more({ id, text = '', whole = false }) {
    if (id < written.id) return;
    if (id > written.id) written = { id, length: 0, speech: { parts: [], whole: false, at: 0, made: [] } };
    const { speech } = written;
    if (speech.silent || speech.whole) return;
    let plain = readable(text);
    if (written.full) plain = '';
    else if (written.length + plain.length > MOST) {
      // As much of it as fits, and always something of the first piece.
      let kept = '';
      for (const part of sentences(plain)) { if (written.length + kept.length + part.length > MOST && (written.length || kept)) break; kept += (kept && ' ') + part; }
      plain = (kept + ' ' + REST).trim();
      written.full = true;
    }
    written.length += plain.length + 1;
    speech.parts.push(...sentences(plain));
    speech.whole = whole;
    if (speech.begun) { ahead(speech); speech.wake?.(); return; }
    if (!speech.parts.length) return;
    speech.begun = true;
    ahead(speech);
    // A few words that nobody heard yet are not needed any more. Those, and what was said before a step of the work, may finish.
    if (current?.small && !current.source) current = null;
    if (current) {
      current.whole = true;
      current.wake?.();
      if (!await turn()) speech.silent = true;
    }
    if (speech.silent) return;
    await read(speech);
    speech.silent = true;
  }

  window.wormdiveSpeech = { say, stop, during, get active() { return !!current; } };
  api.on('speak', (text) => say(text));
  api.on('speak-note', note);
  api.on('speak-ready', prepare);
  api.on('speak-part', more);
  // A new task or the user's own voice ends the last reply. Notes within a task may finish.
  let busy = false, held = false;
  api.on('state', (state) => {
    const paused = !!state.session?.paused;
    if (state.session && !busy) ready = new Map();
    if (state.microphone || (state.session && !busy) || (paused && !held)) stop();
    busy = !!state.session;
    held = paused;
  });
})();
