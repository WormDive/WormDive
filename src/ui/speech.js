(() => {
  const api = window.wormdive;
  let current = null;
  let waiting = null;
  let context;
  // What was said aloud lately, and when.
  let recent = [];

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
  function spoken(text) {
    const plain = text.replace(/```[\s\S]*?```/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/g, 'a link').replace(/[*_`#>|]+/g, '').replace(/\s+/g, ' ').trim();
    if (plain.length <= 420) return plain;
    const cut = plain.slice(0, 420);
    return cut.slice(0, Math.max(cut.lastIndexOf('. ') + 1, 200)) + ' The rest is on screen.';
  }

  // One sentence at a time, so the first words come early and a stop takes effect at once.
  function sentences(text) {
    return (text.match(/[^.!?…]+(?:[.!?…](?!\s|$)[^.!?…]*)*[.!?…]*/g) ?? []).map((part) => part.trim())
      .filter((part) => /[\p{L}\p{N}]/u.test(part)).flatMap((part) => part.match(/.{1,300}(?:\s|$)|.{1,300}/g));
  }

  function stop() {
    waiting = null;
    const speech = current;
    current = null;
    // It may not have started yet.
    try { speech?.source?.stop(); } catch { }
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

  async function say(text, small = false) {
    const parts = sentences(spoken(text));
    const wait = !small && parts.length && current?.small ? current.over : null;
    if (wait) {
      const mine = waiting = {};
      await wait;
      if (waiting !== mine) return;
    }
    stop();
    if (!parts.length) return;
    const speech = { small };
    let over;
    speech.over = new Promise((resolve) => { over = resolve; });
    current = speech;
    api.call('talking', true).catch(() => {});
    // Windows only knows whether WormDive is muted once it makes a sound.
    setTimeout(() => api.call('speaking').catch(() => {}), 1500);
    const make = (index) => index < parts.length ? api.call('voice-audio', { text: parts[index] }).catch(() => null) : null;
    let next = make(0);
    try { for (let i = 0; i < parts.length && current === speech; i++) {
      const audio = await next;
      if (current !== speech) return;
      if (!audio) { const rest = parts.slice(i).join(' '); await aloud(rest, () => basic(rest)); break; }
      next = make(i + 1);
      await aloud(parts[i], () => play(speech, audio));
    } } finally {
      over();
      if (current === speech) current = null;
      if (!current) api.call('talking', false).catch(() => {});
    }
  }

  window.wormdiveSpeech = { say, stop, during, get active() { return !!current; } };
  api.on('speak', (text) => say(text));
  api.on('speak-note', note);
  // A new task or the user's own voice ends the last reply. Notes within a task may finish.
  let busy = false;
  api.on('state', (state) => {
    if (state.microphone || (state.session && !busy)) stop();
    busy = !!state.session;
  });
})();
