(() => {
  const api = window.wormdive;
  const rate = 16000;
  let capture;
  let blocked = false;
  let live = false;
  // Until the words are known, a pause can be a moment to think. Talk in the room without the name is not waited for that long.
  const THINKING = 4, ROOM = 2.4, LONGEST = 60;
  let patience = THINKING;

  function fail(error) {
    stop();
    api.call('hands-free', false).catch(() => {});
    window.dispatchEvent(new CustomEvent('voice-error', { detail: 'Hands-free stopped. ' + error.message }));
  }

  function stop() {
    const current = capture;
    capture = null;
    if (!current) return;
    current.node?.disconnect();
    current.stream?.getTracks().forEach((track) => track.stop());
    current.context?.close().catch(() => {});
    window.dispatchEvent(new CustomEvent('hands-free-level', { detail: 0 }));
  }

  async function start() {
    const current = {};
    capture = current;
    try {
      const stream = await window.wormdiveSound.openMicrophone();
      if (capture !== current) { stream.getTracks().forEach((track) => track.stop()); return; }
      current.stream = stream;
      stream.getTracks()[0].addEventListener('ended', () => {
        // Goes on with the Windows default, or stops with a message when no microphone is left.
        if (capture === current) restart();
      });
      current.context = new AudioContext({ sampleRate: rate });
      const segmenter = new window.SpeechSegmenter({ rate, maximum: LONGEST });
      const watch = window.wormdiveSound.voiceWatch();
      const nods = window.wormdiveNods?.listener();
      const node = await window.wormdiveSound.tap(current.context, 1024, (samples) => {
        if (capture !== current) return;
        if (blocked) { segmenter.reset(); watch.restart(); nods?.take(); return; }
        watch.hear(samples);
        // Live talk gets every moment of it. The same words are still understood here, to stop it at once.
        if (live) api.call('live-sound', samples.slice().buffer).catch(() => {});
        segmenter.silence = patience;
        const speech = segmenter.push(samples, watch.voice);
        if (segmenter.speaking) nods?.hear(samples.length / rate, segmenter.quiet === 0);
        const nodded = speech ? nods?.take() : nods?.made;
        // WormDive's own voice can reach the microphone. The main process gets the words, so it can tell them apart.
        const over = window.wormdiveSpeech?.during((speech?.length ?? segmenter.length) / rate) ?? '';
        window.dispatchEvent(new CustomEvent('hands-free-level', { detail: Math.min(100, Math.round(320 * segmenter.level)) }));
        // While WormDive talks there may be no pause, so "stop" is looked for once a second.
        const part = speech ? null : segmenter.soFar() ?? (window.wormdiveSpeech?.active ? segmenter.soFar(1) : null);
        const audio = (speech ?? part)?.buffer;
        const pause = segmenter.pauses;
        if (audio) api.call('utterance', { audio, part: !speech, same: !!speech && segmenter.same, ...(over && { over }), ...(nodded?.length && { nodded: [...nodded] }) }).then((wait) => { if (segmenter.settle(pause, wait) && wait >= 3) nods?.encourage(); }).catch((error) =>
          window.dispatchEvent(new CustomEvent('voice-error', { detail: error.message })));
      });
      if (capture !== current) return;
      current.node = node;
      current.context.createMediaStreamSource(stream).connect(node);
      await current.context.resume();
    } catch (error) {
      if (capture === current) fail(error);
    }
  }

  function restart() {
    stop();
    start();
  }

  function apply(state) {
    // Talk owns the microphone while it records.
    blocked = state.voicePhase !== 'idle';
    live = ['connecting', 'open'].includes(state.live?.phase);
    patience = state.needName && !state.awake && !state.followListening ? ROOM : THINKING;
    if (state.handsFree && !capture) start();
    if (!state.handsFree && capture) stop();
  }

  window.SpeechSegmenter ??= SpeechSegmenter;
  api.on('state', apply);
  api.on('microphone', () => { if (capture) restart(); });
  // A chosen microphone that is plugged in again is used again.
  let changed;
  navigator.mediaDevices.addEventListener('devicechange', () => {
    clearTimeout(changed);
    changed = setTimeout(async () => {
      if (!capture?.stream) return;
      const { microphone } = await api.call('audio-devices');
      const wanted = microphone.id && await window.wormdiveSound.find('audioinput', microphone);
      if (wanted && wanted.id !== capture?.stream?.getTracks()[0].getSettings().deviceId) restart();
    }, 500);
  });
  api.call('state').then(apply).catch(() => {});
  window.addEventListener('pagehide', stop);
})();
