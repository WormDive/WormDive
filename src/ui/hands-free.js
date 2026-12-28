(() => {
  const api = window.wormdive;
  const rate = 16000;
  let capture;
  let blocked = false;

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
      const stream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (capture !== current) { stream.getTracks().forEach((track) => track.stop()); return; }
      current.stream = stream;
      stream.getTracks()[0].addEventListener('ended', () => {
        if (capture === current) fail(new Error('The microphone was disconnected.'));
      });
      current.context = new AudioContext({ sampleRate: rate });
      const segmenter = new window.SpeechSegmenter({ rate });
      current.node = current.context.createScriptProcessor(1024, 1, 1);
      current.node.onaudioprocess = ({ inputBuffer }) => {
        if (capture !== current) return;
        if (blocked || window.wormdiveSpeech?.active) { segmenter.reset(); return; }
        const speech = segmenter.push(inputBuffer.getChannelData(0).slice());
        window.dispatchEvent(new CustomEvent('hands-free-level', { detail: Math.min(100, Math.round(320 * segmenter.level)) }));
        const part = speech ? null : segmenter.soFar();
        const audio = (speech ?? part)?.buffer;
        if (audio) api.call('utterance', { audio, part: !speech, same: !!speech && segmenter.same }).catch((error) =>
          window.dispatchEvent(new CustomEvent('voice-error', { detail: error.message })));
      };
      current.context.createMediaStreamSource(stream).connect(current.node);
      current.node.connect(current.context.destination);
      await current.context.resume();
    } catch (error) {
      if (capture === current) fail(error);
    }
  }

  function apply(state) {
    // Hold to talk owns the microphone while it is held.
    blocked = state.voicePhase !== 'idle';
    if (state.handsFree && !capture) start();
    if (!state.handsFree && capture) stop();
  }

  window.SpeechSegmenter ??= SpeechSegmenter;
  api.on('state', apply);
  api.call('state').then(apply).catch(() => {});
  window.addEventListener('pagehide', stop);
})();
