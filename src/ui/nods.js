// Small sounds while the user talks, so that it does not feel like talking to a wall. They are quiet, and come only in a pause.
window.wormdiveNods = (() => {
  const api = window.wormdive;
  const SOUNDS = ['Mhm.', 'Mm-hmm.', 'Yeah.', 'Uh-huh.', 'I see.'];
  // Seconds of talking before a sound, how long a pause in a long story is before one, and how far sounds are apart.
  const TALKED = 1, STORY = 8, PAUSE = 0.45, APART = 6, VOLUME = 0.35;
  // A sound can still reach the microphone after the words it belongs to are over.
  const LATE = 2500;
  let on = false, ready = [], voice, context, last = '', playedAt = -Infinity;

  // Made ahead, because a sound that comes late is worse than none. Real speech goes first.
  async function prepare(wanted) {
    voice = wanted;
    const mine = ready = [];
    for (const text of SOUNDS) {
      do await new Promise((resolve) => setTimeout(resolve, 1500)); while (window.wormdiveSpeech?.active);
      const audio = mine === ready && await api.call('voice-audio', { text }).catch(() => null);
      if (mine !== ready) return;
      if (audio?.samples.length) mine.push({ text, ...audio });
    }
  }

  async function play({ samples, rate }, wanted) {
    context ??= new AudioContext();
    await window.wormdiveSound.useSpeaker(context);
    const buffer = context.createBuffer(1, samples.length, rate), source = context.createBufferSource(), quiet = context.createGain();
    buffer.copyToChannel(samples, 0);
    source.buffer = buffer;
    quiet.gain.value = VOLUME;
    source.connect(quiet).connect(context.destination);
    await window.wormdiveSound.play(context, source, wanted);
  }

  // Give it every piece of sound. It keeps which sounds it made meanwhile.
  function listener() {
    let talked = 0, quiet = 0, made = [];
    const sound = (enough) => {
      const now = performance.now();
      if (!on || talked < enough || !quiet || now - playedAt < APART * 1000 || window.wormdiveSpeech?.active) return;
      const choices = ready.filter(({ text }) => text !== last);
      if (!choices.length) return;
      const chosen = choices[Math.floor(Math.random() * choices.length)];
      last = chosen.text;
      playedAt = now;
      talked = 0;
      made.push({ text: chosen.text, at: now });
      // Speakers can answer late. Then the user may be talking again.
      play(chosen, () => quiet > 0).catch(() => {});
    };
    return {
      hear(seconds, voiced) {
        if (voiced) { talked += seconds; quiet = 0; return; }
        const before = quiet;
        quiet += seconds;
        if (before < PAUSE && quiet >= PAUSE) sound(STORY);
      },
      // The words so far are unfinished, so the user is thinking.
      encourage() { sound(TALKED); },
      take() {
        const all = made.map(({ text }) => text);
        made = made.filter(({ at }) => performance.now() - at < LATE);
        talked = quiet = 0;
        return all;
      },
      get made() { return made.map(({ text }) => text); },
    };
  }

  function apply(state) {
    // Nothing during a meeting, where others would hear it, and nothing that could sound like the answer to a question.
    const active = !!state.nods && !state.meeting && (state.handsFree || state.microphone);
    if (active && state.replyVoice !== voice) prepare(state.replyVoice);
    // Talk in the room that is not for WormDive gets no answer.
    on = active && !state.review && !state.waiting && (state.microphone || !state.needName || state.awake || state.followListening);
  }
  api.on('state', apply);
  api.call('state').then(apply).catch(() => {});
  return { listener };
})();
