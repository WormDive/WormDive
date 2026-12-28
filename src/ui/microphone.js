(() => {
  const api = window.wormdive;
  const talk = document.querySelector('#hud-mic, #mic');
  const monitor = document.querySelector('.mic-monitor');
  const label = monitor.querySelector('.mic-state');
  const canvas = monitor.querySelector('canvas');
  const modes = monitor.querySelectorAll('[data-voice-mode]');
  const draw = canvas.getContext('2d');
  const bars = Array(24).fill(0);
  const rate = 16000;
  const recordingLimit = 16000;
  let clip;
  let timer;
  let level = 0;
  let state;

  function render() {
    if (clip?.analyser && clip.id && !clip.releasing) {
      clip.analyser.getByteTimeDomainData(clip.meter);
      let squares = 0;
      for (const value of clip.meter) squares += ((value - 128) / 128) ** 2;
      level = Math.min(100, Math.round(320 * Math.sqrt(squares / clip.meter.length)));
      api.voiceLevel(clip.id, level);
    }
    bars.shift();
    bars.push(level);
    const { width, height } = canvas;
    draw.clearRect(0, 0, width, height);
    const step = width / bars.length;
    for (let i = 0; i < bars.length; i++) {
      const amplitude = bars[i];
      const size = 2 + Math.sqrt(amplitude / 100) * (height - 3);
      draw.fillStyle = amplitude > 1 ? '#ff938b' : '#6f5356';
      draw.globalAlpha = 0.35 + 0.65 * (i + 1) / bars.length;
      draw.fillRect(i * step + 1, (height - size) / 2, Math.max(2, step - 2), size);
    }
    draw.globalAlpha = 1;
    canvas.setAttribute('aria-valuenow', String(level));
    monitor.classList.toggle('speaking', level > 2);
    const status = !state?.microphone && state?.handsFree ? state.awake ? 'Go ahead' : state.missed ? 'Start with “' + state.wakeWord + '”' : state.followListening ? state.temporaryListening || state.session ? 'Listening for changes' : 'Listening' : 'Say “' + state.wakeWord + ', …”' : state?.voicePhase === 'arming' ? 'Opening mic' : level > 2 ? 'Sound detected' : 'Recording';
    if (label.textContent !== status) label.textContent = status;
  }

  function show(next) {
    state = next;
    const listening = next.handsFree && document.body.classList.contains('hud');
    const open = next.microphone || listening;
    monitor.hidden = !open;
    talk.setAttribute('aria-pressed', next.microphone);
    talk.disabled = next.voicePhase === 'transcribing' || (!!next.microphone && !clip);
    const selected = next.session?.mode ?? next.modeChoice ?? 'guide';
    for (const button of modes) {
      button.setAttribute('aria-pressed', button.dataset.voiceMode === selected);
      button.disabled = Boolean(next.session);
    }
    if (!next.microphone && clip?.id && !clip.releasing && next.voicePhase === 'idle') finish(false);
    if (!open) {
      clearInterval(timer);
      timer = undefined;
      level = 0;
      bars.fill(0);
    } else if (!timer) {
      render();
      timer = setInterval(render, 65);
    }
  }

  function closeTracks(stream) {
    stream?.getTracks().forEach((track) => track.stop());
  }

  function stopMedia(current) {
    clearTimeout(current.timeout);
    if (current.recorder?.state === 'recording') current.recorder.stop();
    closeTracks(current.stream);
    current.context?.close().catch(() => {});
  }

  function showError(error) {
    const text = error.message.replace(/^Error invoking remote method 'wormdive': (?:Error: )?/, '');
    window.dispatchEvent(new CustomEvent('voice-error', { detail: text }));
  }

  async function begin(pointer) {
    if (clip || state?.voicePhase !== 'idle') return;
    const current = { pointer, releasing: false, chunks: [] };
    clip = current;
    try {
      current.id = await api.call('voice-start');
      if (clip !== current) {
        await api.call('voice-cancel', current.id);
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (clip !== current || current.releasing) { closeTracks(stream); return; }
      current.stream = stream;
      current.context = new AudioContext({ sampleRate: rate });
      current.analyser = current.context.createAnalyser();
      current.analyser.fftSize = 256;
      current.meter = new Uint8Array(current.analyser.fftSize);
      current.context.createMediaStreamSource(stream).connect(current.analyser);
      const recorder = new MediaRecorder(stream);
      current.recorder = recorder;
      current.encoded = new Promise((resolve) => {
        recorder.addEventListener('dataavailable', (event) => {
          if (event.data.size > 0) current.chunks.push(event.data);
        });
        recorder.addEventListener('stop', () => resolve(new Blob(current.chunks, { type: recorder.mimeType })), { once: true });
        recorder.addEventListener('error', () => resolve(null), { once: true });
      });
      recorder.addEventListener('error', () => {
        if (clip === current && !current.releasing) {
          finish(false);
          showError(new Error('The microphone stopped recording. Try holding Talk again.'));
        }
      }, { once: true });
      recorder.start();
      current.timeout = setTimeout(() => {
        finish(false);
        showError(new Error('The voice clip reached 16 seconds. Hold Talk again for a shorter command.'));
      }, recordingLimit);
      current.context.resume().catch(() => {});
      if (!await api.call('voice-ready', current.id) && !current.releasing) finish(false);
    } catch (error) {
      if (clip === current && !current.releasing) {
        finish(false);
        showError(new Error('Could not start the microphone. ' + error.message));
      }
    }
  }

  async function finish(keep) {
    const current = clip;
    if (!current || current.releasing) return;
    current.releasing = true;
    const recorded = current.recorder?.state === 'recording';
    stopMedia(current);
    try {
      if (!current.id) return;
      if (!keep || !recorded) {
        await api.call('voice-cancel', current.id);
        return;
      }
      const blob = await current.encoded;
      if (!blob?.size) throw new Error('The microphone did not return an audio clip.');
      const decode = new OfflineAudioContext(1, 1, rate);
      const decoded = await decode.decodeAudioData(await blob.arrayBuffer());
      const samples = decoded.getChannelData(0).slice(0, rate * (recordingLimit / 1000));
      const prefix = document.querySelector('#hud-prompt, #prompt').value;
      await api.call('voice-finish', { id: current.id, audio: samples.buffer, prefix });
    } catch (error) {
      if (current.id) await api.call('voice-cancel', current.id).catch(() => {});
      showError(error);
    } finally {
      if (clip === current) clip = null;
    }
  }

  talk.addEventListener('pointerdown', (event) => {
    if (!event.isTrusted || event.button !== 0 || clip) return;
    event.preventDefault();
    talk.setPointerCapture(event.pointerId);
    begin(event.pointerId);
  });
  talk.addEventListener('pointerup', (event) => {
    if (clip?.pointer === event.pointerId) finish(true);
  });
  for (const name of ['pointercancel', 'lostpointercapture']) {
    talk.addEventListener(name, (event) => {
      if (clip?.pointer === event.pointerId) finish(false);
    });
  }
  talk.addEventListener('keydown', (event) => {
    if (!event.isTrusted || event.repeat || ![' ', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    begin(event.key);
  });
  talk.addEventListener('keyup', (event) => {
    if (event.isTrusted && clip?.pointer === event.key) {
      event.preventDefault();
      finish(true);
    }
  });
  // The user's own key, held in any app.
  if (document.body.classList.contains('hud')) api.on('talk', (down) => {
    if (down) begin('binding');
    else if (clip?.pointer === 'binding') finish(true);
  });
  talk.addEventListener('blur', () => {
    if (clip?.pointer === 'binding') return;
    if (typeof clip?.pointer === 'string') finish(false);
  });
  window.addEventListener('pagehide', () => finish(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && clip && !clip.releasing) finish(false);
  });
  api.on('state', show);
  api.on('voice-level', (sample) => { if (!clip?.analyser) level = sample; });
  window.addEventListener('hands-free-level', ({ detail }) => { if (!clip) level = detail; });
  api.call('state').then(show);
  for (const button of modes) {
    button.addEventListener('click', () => api.voiceMode(button.dataset.voiceMode));
  }
  monitor.querySelector('.mic-stop').addEventListener('click', () => {
    if (clip && !clip.releasing) finish(false);
    else if (state?.handsFree && !state.microphone) api.call('hands-free', false).catch(showError);
    else api.call('voice-cancel').catch(showError);
  });
})();
