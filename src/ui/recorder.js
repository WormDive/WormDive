// Records the sound of the PC and the microphone together, when the user presses the button or says so.
(() => {
  const RATE = 48000, CHANNELS = 2, BLOCK = 4096;
  const api = window.wormdive, button = document.getElementById('hud-record'), time = button.querySelector('span');
  const plain = (error) => error.message.replace(/^Error invoking remote method 'wormdive': (?:Error: )?/, '').slice(0, 1000);
  const report = (error) => { api.call('report', plain(error)).catch(() => {}); };
  let current = null, since = 0;

  const release = (stream) => stream?.getTracks().forEach((track) => track.stop());

  async function connect(take, source, again) {
    const wanted = () => current === take, old = take.inputs[source];
    const input = take.inputs[source] = { opening: true };
    old?.node?.disconnect();
    release(old?.stream);
    try {
      const stream = await (source === 'pc' ? window.wormdiveMeetingAudio.openDesktop(wanted, again) : window.wormdiveSound.openMicrophone());
      if (!wanted()) { release(stream); return; }
      input.stream = stream;
      input.node = take.context.createMediaStreamSource(stream);
      input.node.connect(take.mix);
    } catch (error) { input.error = error; }
    finally { input.opening = false; input.tried = Date.now(); }
  }

  function close(take) {
    clearInterval(take.timer);
    if (take.tap) { take.tap.onaudioprocess = null; take.tap.disconnect(); }
    for (const { stream } of Object.values(take.inputs)) release(stream);
    take.context.close().catch(() => {});
  }

  async function start({ id, source }) {
    await stop();
    const context = new AudioContext({ sampleRate: RATE, sinkId: { type: 'none' } });
    const take = current = { id, context, inputs: {}, sources: source === 'both' ? ['pc', 'microphone'] : [source], samples: 0 };
    try {
      // Two loud sources together must not crackle.
      take.mix = context.createDynamicsCompressor();
      take.mix.threshold.value = -6;
      take.mix.ratio.value = 12;
      take.tap = context.createScriptProcessor(BLOCK, CHANNELS, CHANNELS);
      take.encoder = new AudioEncoder({
        output(chunk) {
          const data = new Uint8Array(chunk.byteLength);
          chunk.copyTo(data);
          take.unsent = [...take.unsent ?? [], data];
          if (take.unsent.length >= 40) deliver(take);
        },
        error(error) { if (current === take) api.call('recording', { what: 'broke', id, error: plain(error) }).catch(() => {}); },
      });
      const config = { codec: 'mp4a.40.2', sampleRate: RATE, numberOfChannels: CHANNELS, bitrate: 128_000, aac: { format: 'adts' } };
      if (!(await AudioEncoder.isConfigSupported(config)).supported) throw new Error('This Windows has no AAC sound. Install the Media Feature Pack in Windows Settings, under Optional features.');
      take.encoder.configure(config);
      await Promise.all(take.sources.map((name) => connect(take, name)));
      const failed = take.sources.filter((name) => take.inputs[name].error);
      if (failed.length === take.sources.length) throw take.inputs[failed[0]].error;
      if (current !== take) return;
      take.tap.onaudioprocess = ({ inputBuffer }) => {
        const data = new Float32Array(BLOCK * CHANNELS);
        for (let channel = 0; channel < CHANNELS; channel++) inputBuffer.copyFromChannel(data.subarray(channel * BLOCK, (channel + 1) * BLOCK), channel);
        const block = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: BLOCK, numberOfChannels: CHANNELS, timestamp: Math.round(take.samples / RATE * 1e6), data });
        take.samples += BLOCK;
        take.encoder.encode(block);
        block.close();
      };
      take.mix.connect(take.tap);
      take.tap.connect(context.destination);
      await context.resume();
      // A device that was unplugged or changed is opened again. Until then the other one goes on.
      take.timer = setInterval(() => {
        for (const name of take.sources) {
          const { stream, opening, tried } = take.inputs[name];
          if (!opening && stream?.getAudioTracks()[0].readyState !== 'live' && Date.now() - tried > 1000) connect(take, name);
        }
      }, 1000);
      await api.call('recording', { what: 'ready', id, missing: failed[0] ?? '' });
    } catch (error) {
      if (current === take) current = null;
      close(take);
      api.call('recording', { what: 'ready', id, error: plain(error) }).catch(() => {});
    }
  }

  // One after the other, in order.
  function deliver(take) {
    const parts = take.unsent ?? [];
    if (!parts.length) return;
    take.unsent = [];
    const data = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) { data.set(part, at); at += part.length; }
    take.sending = api.call('recording', { what: 'data', id: take.id, data }).catch(report);
  }

  async function stop() {
    const take = current;
    current = null;
    if (!take) return;
    close(take);
    if (take.encoder?.state === 'configured') await take.encoder.flush().catch(() => {});
    deliver(take);
    await take.sending;
    await api.call('recording', { what: 'finished', id: take.id }).catch(() => {});
  }

  // The speakers can change while the old ones still answer, with silence.
  let changed;
  navigator.mediaDevices.addEventListener('devicechange', () => {
    clearTimeout(changed);
    changed = setTimeout(() => {
      const take = current, pc = take?.inputs.pc;
      if (pc && !pc.opening && window.wormdiveMeetingAudio.isPlain(pc)) connect(take, 'pc', true);
    }, 700);
  });
  api.on('microphone', () => { if (current?.inputs.microphone) connect(current, 'microphone'); });

  function tick() {
    const seconds = since ? Math.floor((Date.now() - since) / 1000) : 0, two = (value) => String(value).padStart(2, '0');
    time.textContent = since ? (seconds >= 3600 ? Math.floor(seconds / 3600) + ':' + two(Math.floor(seconds / 60) % 60) : Math.floor(seconds / 60)) + ':' + two(seconds % 60) : '';
  }

  function show({ recordingSince = 0 }) {
    since = recordingSince;
    button.setAttribute('aria-pressed', !!since);
    time.hidden = !since;
    button.title = since ? 'Recording. Click to stop and save.' : 'Record. Saves the sound as a file on this PC.';
    button.setAttribute('aria-label', since ? 'Stop the recording' : 'Start a recording');
    tick();
  }

  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await api.call('recording', { what: 'toggle' }); } catch (error) { report(error); } finally { button.disabled = false; }
  });
  api.on('record', (order) => { if (order) start(order); else stop(); });
  api.on('state', show);
  api.call('state').then(show).catch(() => {});
  setInterval(tick, 500);
})();
