(() => {
  const api = window.wormdive;
  let current = null;
  let context;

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
    const speech = current;
    current = null;
    speech?.source?.stop();
    window.speechSynthesis?.cancel();
  }

  function play(speech, { samples, rate }) {
    if (!samples.length) return Promise.resolve();
    context ??= new AudioContext();
    const buffer = context.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    speech.source = source;
    return new Promise((resolve) => {
      source.addEventListener('ended', resolve, { once: true });
      context.resume().then(() => source.start());
    });
  }

  // Windows' own voice, only when the natural one is missing or fails.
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

  async function say(value) {
    stop();
    const { text, voice } = typeof value === 'string' ? { text: value } : value;
    const parts = sentences(spoken(text));
    if (!parts.length) return;
    const speech = {};
    current = speech;
    const make = (index) => index < parts.length ? api.call('voice-audio', { text: parts[index], ...(voice && { voice }) }).catch(() => null) : null;
    let next = make(0);
    for (let i = 0; i < parts.length && current === speech; i++) {
      const audio = await next;
      if (current !== speech) return;
      if (!audio) { await basic(parts.slice(i).join(' ')); break; }
      next = make(i + 1);
      await play(speech, audio);
    }
    if (current === speech) current = null;
  }

  window.wormdiveSpeech = { say, stop, get active() { return !!current; } };
  api.on('speak', say);
  // A new task or the user's own voice ends the last reply. Notes within a task may finish.
  let busy = false;
  api.on('state', (state) => {
    if (state.microphone || (state.session && !busy)) stop();
    busy = !!state.session;
  });
})();
