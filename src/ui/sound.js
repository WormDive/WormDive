// The microphone and speakers chosen in Settings, and the moving bars that show sound. Shared by everything that listens or speaks.
window.wormdiveSound = (() => {
  const api = window.wormdive;
  const chosen = () => api.call('audio-devices');

  // Windows lists its default device twice more under these names.
  async function list(kind) {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((device) => device.kind === kind && device.deviceId && !['default', 'communications'].includes(device.deviceId))
      .map(({ deviceId, label }) => ({ id: deviceId, label: label || 'Unnamed device' }));
  }

  // The same device can get a new id, for example in another USB port.
  async function find(kind, { id, label }) {
    const devices = await list(kind);
    return devices.find((device) => device.id === id) ?? devices.find((device) => device.label === label);
  }

  // A chosen device that is unplugged must not stop WormDive from hearing or speaking, so the Windows default steps in.
  async function openMicrophone(microphone) {
    const wanted = microphone ?? (await chosen()).microphone;
    const device = wanted.id && await find('audioinput', wanted);
    const audio = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    const report = (result) => { api.call('microphone-result', result).catch(() => {}); };
    const open = (id) => navigator.mediaDevices.getUserMedia({ video: false, audio: { ...audio, ...(id && { deviceId: { exact: id } }) } });
    try {
      // It can be unplugged right after it was found.
      const stream = await open(device?.id).catch((error) => { if (error.name === 'OverconstrainedError') return open(); throw error; });
      report({ opened: true });
      return stream;
    } catch (error) {
      report({ error: error.name });
      if (error.name === 'NotFoundError') throw new Error('No microphone is connected.');
      if (error.name === 'NotAllowedError') throw new Error('Windows does not let apps use the microphone. Allow it in Windows Settings, under Privacy, Microphone.');
      if (error.name === 'NotReadableError') throw new Error('The microphone does not respond. Another app may be using it.');
      throw error;
    }
  }

  async function useSpeaker(context, speaker) {
    const wanted = speaker ?? (await chosen()).speaker;
    const device = wanted.id && await find('audiooutput', wanted);
    // Speakers that do not answer must not keep WormDive silent.
    const choose = (id) => Promise.race([context.setSinkId(id), new Promise((_, reject) => setTimeout(reject, 2000, new Error('These speakers do not respond.')))]);
    await choose(device ? device.id : '').catch(() => choose('')).catch(() => {});
  }

  // Speakers that were opened cost a little all the time, so they rest after a while without sound.
  const rests = new WeakMap();

  // Plays to the end. Speakers that are unplugged meanwhile may never report the end.
  function play(context, source, wanted = () => true) {
    const rest = rests.get(context) ?? { playing: 0 };
    rests.set(context, rest);
    rest.playing++;
    clearTimeout(rest.timer);
    return new Promise((resolve) => {
      const late = setTimeout(resolve, source.buffer.duration * 1000 + 3000);
      source.addEventListener('ended', () => { clearTimeout(late); resolve(); }, { once: true });
      context.resume().then(() => { if (wanted()) source.start(); else resolve(); }).catch(resolve);
    }).finally(() => { if (!--rest.playing) rest.timer = setTimeout(() => context.suspend().catch(() => {}), 10_000); });
  }

  // Gives every sample that is played into it, in blocks, however busy the window is. A second channel follows the first in the same block.
  async function tap(context, block, onBlock, channels = 1) {
    await context.audioWorklet.addModule('sound-tap.js');
    const node = new AudioWorkletNode(context, 'sound-tap', { channelCount: channels, channelCountMode: 'explicit', processorOptions: { block, channels } });
    node.port.onmessage = ({ data }) => onBlock(data);
    node.connect(context.destination);
    return node;
  }

  // How loud it is right now, from 0 to 100.
  function levelOf(analyser) {
    const samples = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(samples);
    const squares = samples.reduce((sum, value) => sum + ((value - 128) / 128) ** 2, 0);
    return Math.min(100, Math.round(320 * Math.sqrt(squares / samples.length)));
  }

  // Whether the newest sound is a voice: true, false, or undefined while that is not known.
  function voiceWatch(channel = 'request') {
    let fresh = true, waiting = 0, voice;
    const watch = {
      get voice() { return waiting > 8 ? undefined : voice; },
      restart() { fresh = true; voice = undefined; },
      async hear(samples) {
        waiting++;
        const audio = samples.slice().buffer, first = fresh;
        fresh = false;
        const heard = await api.call('voice-watch', { channel, audio, fresh: first }).catch(() => null);
        waiting--;
        if (!fresh) voice = heard ?? undefined;
      },
    };
    return watch;
  }

  // Bars that move from right to left, one for each level.
  function meter(canvas, count = 24) {
    const draw = canvas.getContext('2d');
    const bars = Array(count).fill(0);
    const show = () => {
      const { width, height } = canvas;
      const step = width / count;
      draw.clearRect(0, 0, width, height);
      bars.forEach((level, index) => {
        const size = 2 + Math.sqrt(level / 100) * (height - 3);
        draw.fillStyle = level > 1 ? '#ff938b' : '#6f5356';
        draw.globalAlpha = 0.35 + 0.65 * (index + 1) / count;
        draw.fillRect(index * step + 1, (height - size) / 2, Math.max(2, step - 2), size);
      });
      draw.globalAlpha = 1;
    };
    show();
    return {
      push(level) {
        const same = bars.every((bar) => bar === level);
        bars.shift();
        bars.push(level);
        if (same) return;
        show();
        canvas.setAttribute('aria-valuenow', String(level));
      },
      clear() { bars.fill(0); show(); canvas.setAttribute('aria-valuenow', '0'); },
    };
  }

  return { list, find, openMicrophone, useSpeaker, play, tap, levelOf, voiceWatch, meter };
})();
