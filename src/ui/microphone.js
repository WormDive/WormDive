(() => {
  const api = window.wormdive;
  const talk = document.querySelector('#hud-mic');
  const monitor = document.querySelector('.mic-monitor');
  const label = monitor.querySelector('.mic-state');
  const canvas = monitor.querySelector('canvas');
  const modes = monitor.querySelectorAll('[data-voice-mode]');
  const sound = window.wormdiveSound;
  const bars = sound.meter(canvas);
  const rate = 16000;
  const recordingLimit = 60_000;
  // A short press keeps recording, so the mouse and keyboard are free while talking. It ends with the words or the next press.
  // How long a silence is the end depends on the words. Until they are known, it can be a moment to think.
  const TAP = 350, THINKING = 4000, BREATH = 300, NOTHING_SAID = 8000;
  let clip;
  let timer;
  let level = 0;
  let talking = false;
  let state;

  // It ends by itself, so the bar tells when.
  function left(until) {
    const seconds = Math.ceil((until - Date.now()) / 1000);
    return seconds > 0 && seconds < 100 ? ' (' + seconds + ' s)' : '';
  }

  // At a short pause the words so far are already recognized, so nothing is left to do when it was the end.
  function offer(current) {
    const part = current.part = {};
    const length = current.sound.reduce((sum, chunk) => sum + chunk.length, 0), audio = new Float32Array(length);
    let at = 0;
    for (const chunk of current.sound) { audio.set(chunk, at); at += chunk.length; }
    if (length < rate * 0.4) return;
    api.call('voice-part', { id: current.id, audio: audio.buffer, nodded: current.nods?.made, early: !!current.free && !document.querySelector('#hud-prompt').value.trim() }).then((wait) => {
      if (wait > 0) part.wait = wait * 1000;
      if (wait >= 3 && current.part === part && clip === current && !current.releasing) current.nods?.encourage();
    }).catch(() => {});
  }

  function render() {
    if (clip?.analyser && clip.id && !clip.releasing) {
      level = sound.levelOf(clip.analyser);
      api.voiceLevel(clip.id, level);
      const now = performance.now(), { voice } = clip.watch;
      clip.listening ??= now;
      // A fan, a keyboard, or music can be loud all the time. Only a voice keeps the recording going.
      talking = voice ?? level > 2;
      if (talking) { clip.heard = (clip.heard ?? 0) + 1; clip.last = now; clip.part = null; }
      // By loudness alone, one click of the mouse is not speech yet.
      if (clip.heard >= (voice === undefined ? 4 : 2)) clip.said = true;
      if (clip.said && !clip.part && now - clip.last > BREATH) offer(clip);
      if (clip.free && (clip.said ? now - clip.last > (clip.part?.wait ?? THINKING) : now - clip.listening > NOTHING_SAID)) finish(!!clip.said);
    } else talking = level > 2;
    bars.push(level);
    monitor.classList.toggle('speaking', talking);
    const status = !state?.microphone && state?.handsFree ? state.awake ? 'Go ahead' : state.missed ? state.needName ? 'Start with “' + state.wakeWord + '”' : 'Say “continue”' : state.followListening ? state.session ? 'Say a change any time' : state.temporaryListening ? 'Say a change' + left(state.followUntil) : 'Listening' : !state.needName ? 'Listening' : 'Say “' + state.wakeWord + ', …”' : state?.voicePhase === 'arming' ? 'Opening mic' : talking ? 'Hearing you' : 'Recording';
    if (label.textContent !== status) label.textContent = status;
  }

  function show(next) {
    state = next;
    const listening = next.handsFree && document.body.classList.contains('hud');
    const open = next.microphone || listening;
    monitor.hidden = !open;
    // One button for the voice: hands-free, or push to talk if the user prefers that.
    talk.setAttribute('aria-pressed', !!next.microphone || !next.pushToTalk && !!next.handsFree && !next.temporaryListening);
    talk.disabled = !!next.pushToTalk && (next.voicePhase === 'transcribing' || (!!next.microphone && !clip));
    talk.setAttribute('aria-label', next.pushToTalk ? 'Talk' : 'Hands-free');
    talk.title = next.pushToTalk ? 'Click and talk. It ends when you stop talking. You can also hold it down while you talk.'
      : next.handsFree && !next.temporaryListening ? 'Hands-free is on. Click to turn it off.' : 'Hands-free. Click, and WormDive listens until you click again. Speech is turned into text on this PC.';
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
      bars.clear();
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
    current.node?.disconnect();
    closeTracks(current.stream);
    current.context?.close().catch(() => {});
  }

  function showError(error) {
    const text = error.message.replace(/^Error invoking remote method 'wormdive': (?:Error: )?/, '');
    window.dispatchEvent(new CustomEvent('voice-error', { detail: text }));
  }

  function release() {
    if (!clip || clip.releasing || clip.free) return;
    if (performance.now() - clip.pressed < TAP) clip.free = true;
    else finish(true);
  }

  async function begin(pointer) {
    if (clip?.free) { finish(true); return; }
    if (clip || state?.voicePhase !== 'idle') return;
    const current = { pointer, pressed: performance.now(), releasing: false, chunks: [], sound: [], watch: sound.voiceWatch(), nods: window.wormdiveNods?.listener() };
    clip = current;
    try {
      current.id = await api.call('voice-start');
      if (clip !== current) {
        await api.call('voice-cancel', current.id);
        return;
      }

      const stream = await sound.openMicrophone();
      if (clip !== current || current.releasing) { closeTracks(stream); return; }
      current.stream = stream;
      current.context = new AudioContext({ sampleRate: rate });
      current.analyser = current.context.createAnalyser();
      current.analyser.fftSize = 256;
      const source = current.context.createMediaStreamSource(stream);
      source.connect(current.analyser);
      current.node = current.context.createScriptProcessor(1024, 1, 1);
      current.node.onaudioprocess = ({ inputBuffer }) => {
        if (current.releasing) return;
        const heard = inputBuffer.getChannelData(0);
        current.watch.hear(heard);
        // While keys are held, the end is not a pause, but a small sound still fits in one.
        if (current.said) current.nods?.hear(heard.length / rate, talking);
        current.sound.push(new Float32Array(heard));
      };
      source.connect(current.node);
      current.node.connect(current.context.destination);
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
          showError(new Error('The microphone stopped recording. Try again.'));
        }
      }, { once: true });
      recorder.start();
      current.timeout = setTimeout(() => {
        // What was said so far still counts.
        finish(true);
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
      const prefix = document.querySelector('#hud-prompt').value;
      await api.call('voice-finish', { id: current.id, audio: samples.buffer, nodded: current.nods?.take(), prefix, same: !!current.part });
    } catch (error) {
      if (current.id) await api.call('voice-cancel', current.id).catch(() => {});
      showError(error);
    } finally {
      if (clip === current) clip = null;
    }
  }

  talk.addEventListener('pointerdown', (event) => {
    if (!state?.pushToTalk || !event.isTrusted || event.button !== 0 || (clip && !clip.free)) return;
    event.preventDefault();
    if (!clip) talk.setPointerCapture(event.pointerId);
    begin(event.pointerId);
  });
  talk.addEventListener('pointerup', (event) => {
    if (clip?.pointer === event.pointerId) release();
  });
  for (const name of ['pointercancel', 'lostpointercapture']) {
    talk.addEventListener(name, (event) => {
      if (clip?.pointer === event.pointerId && !clip.free) finish(false);
    });
  }
  talk.addEventListener('keydown', (event) => {
    if (!state?.pushToTalk || !event.isTrusted || event.repeat || ![' ', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    begin(event.key);
  });
  talk.addEventListener('keyup', (event) => {
    if (event.isTrusted && clip?.pointer === event.key) {
      event.preventDefault();
      release();
    }
  });
  talk.addEventListener('click', () => {
    if (!state || state.pushToTalk) return;
    // Talking that began with the key ends with the button too.
    if (clip) { finish(true); return; }
    api.call('hands-free', !state.handsFree || !!state.temporaryListening).catch(showError);
  });
  // The user's own key, held in any app.
  if (document.body.classList.contains('hud')) api.on('talk', (down) => {
    if (down) begin('binding');
    else if (clip?.pointer === 'binding') release();
  });
  talk.addEventListener('blur', () => {
    if (clip?.pointer === 'binding' || clip?.free) return;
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
