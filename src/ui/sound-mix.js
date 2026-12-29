// Mixes the sound of the PC and the microphone and turns it into AAC, for recordings and for clips of the screen.
(() => {
  const RATE = 48000, CHANNELS = 2, BLOCK = 4096;
  const open = new Set();
  const release = (stream) => stream?.getTracks().forEach((track) => track.stop());

  async function connect(mix, source, again) {
    const wanted = () => open.has(mix), old = mix.inputs[source];
    const input = mix.inputs[source] = { opening: true };
    old?.node?.disconnect();
    release(old?.stream);
    try {
      const stream = await (source === 'pc' ? window.wormdiveMeetingAudio.openDesktop(wanted, again) : window.wormdiveSound.openMicrophone());
      if (!wanted()) { release(stream); return; }
      input.stream = stream;
      input.node = mix.context.createMediaStreamSource(stream);
      input.node.connect(mix.all);
    } catch (error) { input.error = error; }
    finally { input.opening = false; input.tried = Date.now(); }
  }

  // Ends at once. finish() gives what is still in the encoder first.
  function close(mix) {
    if (!open.delete(mix)) return;
    clearInterval(mix.timer);
    if (mix.tap) { mix.tap.port.onmessage = null; mix.tap.disconnect(); }
    for (const { stream } of Object.values(mix.inputs)) release(stream);
    mix.context.close().catch(() => {});
  }

  // sources: 'pc', 'microphone', or both. onChunk: gets each encoded piece and its description. onBlock: how many samples came so far, at each block.
  // silent: it also runs while no source works. Gives null when it was closed meanwhile.
  function openMix({ sources, format, onChunk, onError, onBlock = () => {}, silent = false }) {
    const context = new AudioContext({ sampleRate: RATE, sinkId: { type: 'none' } });
    const mix = { context, inputs: {}, sources, samples: 0, missing: [] };
    open.add(mix);
    mix.close = () => close(mix);
    mix.finish = async () => { close(mix); if (mix.encoder?.state === 'configured') await mix.encoder.flush().catch(() => {}); };
    mix.started = (async () => {
      try {
        // Two loud sources together must not crackle.
        mix.all = context.createDynamicsCompressor();
        mix.all.threshold.value = -6;
        mix.all.ratio.value = 12;
        await context.audioWorklet.addModule('sound-tap.js');
        mix.tap = new AudioWorkletNode(context, 'sound-tap', { channelCount: CHANNELS, channelCountMode: 'explicit', processorOptions: { block: BLOCK, channels: CHANNELS } });
        mix.encoder = new AudioEncoder({ output: onChunk, error(error) { if (open.has(mix)) onError(error); } });
        const config = { codec: 'mp4a.40.2', sampleRate: RATE, numberOfChannels: CHANNELS, bitrate: 128_000, aac: { format } };
        if (!(await AudioEncoder.isConfigSupported(config)).supported) throw new Error('This Windows has no AAC sound. Install the Media Feature Pack in Windows Settings, under Optional features.');
        mix.encoder.configure(config);
        await Promise.all(sources.map((name) => connect(mix, name)));
        mix.missing = sources.filter((name) => mix.inputs[name].error);
        if (!silent && mix.missing.length === sources.length) throw mix.inputs[sources[0]].error;
        if (!open.has(mix)) return null;
        mix.tap.port.onmessage = ({ data }) => {
          const block = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: BLOCK, numberOfChannels: CHANNELS, timestamp: Math.round(mix.samples / RATE * 1e6), data });
          mix.samples += BLOCK;
          onBlock(mix.samples);
          mix.encoder.encode(block);
          block.close();
        };
        mix.all.connect(mix.tap);
        mix.tap.connect(context.destination);
        await context.resume();
        // A device that was unplugged or changed is opened again. Until then the other one goes on.
        mix.timer = setInterval(() => {
          for (const name of sources) {
            const { stream, opening, tried } = mix.inputs[name];
            if (!opening && stream?.getAudioTracks()[0].readyState !== 'live' && Date.now() - tried > 1000) connect(mix, name);
          }
        }, 1000);
        return mix;
      } catch (error) { close(mix); throw error; }
    })();
    return mix;
  }

  // The speakers can change while the old ones still answer, with silence.
  let changed;
  navigator.mediaDevices.addEventListener('devicechange', () => {
    clearTimeout(changed);
    changed = setTimeout(() => {
      for (const mix of open) {
        const { pc } = mix.inputs;
        if (pc && !pc.opening && window.wormdiveMeetingAudio.isPlain(pc)) connect(mix, 'pc', true);
      }
    }, 700);
  });
  window.wormdive.on('microphone', () => { for (const mix of open) if (mix.inputs.microphone) connect(mix, 'microphone'); });
  window.addEventListener('pagehide', () => { for (const mix of open) close(mix); });
  window.wormdiveMix = { open: openMix, RATE };
})();
