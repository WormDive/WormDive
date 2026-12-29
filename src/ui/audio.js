// Microphone and speakers in Settings: choose them, see the sound, and try both before saving.
const audioPage = (() => {
  const { call } = window.wormdive;
  const sound = window.wormdiveSound;
  const byId = (id) => document.getElementById(id);
  const meter = sound.meter(byId('sound-meter'), 60);
  const tell = (text) => { byId('sound-note').textContent = byId('voice-note').textContent = text; };
  const lists = { audioinput: byId('microphone-device'), audiooutput: byId('speaker-device') };
  let test = null;

  const value = (kind) => {
    const { value: id, selectedOptions } = lists[kind];
    return { id, label: selectedOptions[0]?.dataset.label ?? '' };
  };

  const option = (text, id, label) => {
    const item = new Option(text, id);
    item.dataset.label = label;
    return item;
  };

  async function fill(kind, wanted) {
    const devices = await sound.list(kind);
    const present = wanted.id && await sound.find(kind, wanted);
    const options = [option('Windows default', '', ''), ...devices.map(({ id, label }) => option(label, id, label))];
    // It stays chosen, and is used again once it is back.
    if (wanted.id && !present) options.push(option(wanted.label + ' (not connected)', wanted.id, wanted.label));
    lists[kind].replaceChildren(...options);
    lists[kind].value = present ? present.id : wanted.id;
  }

  const refresh = (pick) => Promise.all(Object.keys(lists).map((kind) => fill(kind, pick(kind))))
    .catch((error) => { byId('sound-note').textContent = errorText(error); });

  function stop(note = '') {
    const current = test;
    test = null;
    if (current) {
      clearInterval(current.timer);
      current.stream?.getTracks().forEach((track) => track.stop());
      current.context?.close().catch(() => {});
      call('audio-test', false).catch(() => {});
    }
    meter.clear();
    byId('test-microphone').textContent = 'Test microphone';
    byId('test-speaker').textContent = 'Test speakers';
    byId('try-voice').textContent = 'Play a sample';
    tell(note);
  }

  // Both tests show their sound in the same bars. "connect" returns the source of the sound.
  async function start(button, note, connect, watch, options) {
    stop(note);
    const current = { context: new AudioContext(options) };
    test = current;
    byId(button).textContent = 'Stop';
    try {
      await call('audio-test', true);
      const analyser = current.context.createAnalyser();
      analyser.fftSize = 1024;
      const source = await connect(current);
      if (test !== current) {
        current.stream?.getTracks().forEach((track) => track.stop());
        return;
      }
      source.connect(analyser);
      await current.context.resume();
      if (test !== current) return;
      const began = Date.now();
      current.timer = setInterval(() => {
        const level = sound.levelOf(analyser);
        meter.push(level);
        watch?.(level, Date.now() - began);
      }, 50);
      return current;
    } catch (error) {
      if (test === current) stop(errorText(error));
    }
  }

  function testMicrophone() {
    let heard = 0, voiced = 0;
    const watch = sound.voiceWatch('test');
    return start('test-microphone', 'Say something.', async (current) => {
      current.stream = await sound.openMicrophone(value('audioinput'));
      current.stream.getTracks()[0].addEventListener('ended', () => { if (test === current) stop('The microphone was disconnected.'); });
      const source = current.context.createMediaStreamSource(current.stream);
      const node = current.context.createScriptProcessor(1024, 1, 1);
      node.onaudioprocess = ({ inputBuffer }) => { if (test === current) watch.hear(inputBuffer.getChannelData(0)); };
      source.connect(node);
      node.connect(current.context.destination);
      return source;
    }, (level, time) => {
      if (level > 4) heard++;
      if (watch.voice ?? level > 4) voiced++;
      byId('sound-note').textContent = voiced > 5 ? 'WormDive hears you.' : time > 5000 && heard > 5 ? 'There is sound, but no voice yet. Speak louder, or choose another microphone.' : time > 5000 ? 'No sound yet. Check that the microphone is not muted, or choose another one.' : 'Say something.';
      if (time > 60_000) stop('The test ended after a minute.');
    }, { sampleRate: 16000 });
  }

  async function play(button, text) {
    let source;
    const current = await start(button, 'Playing…', async ({ context }) => {
      const { samples, rate } = await call('voice-audio', { text, voice: byId('reply-voice').value });
      if (!samples.length) throw new Error('The voice made no sound.');
      await sound.useSpeaker(context, value('audiooutput'));
      const buffer = context.createBuffer(1, samples.length, rate);
      buffer.copyToChannel(samples, 0);
      source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      return source;
    });
    if (!current) return;
    await sound.play(current.context, source);
    if (test === current) stop(button === 'try-voice' ? '' : 'Did you hear it? If not, choose other speakers or turn up the volume.');
  }

  byId('test-microphone').addEventListener('click', () => {
    if (byId('test-microphone').textContent === 'Stop') stop(); else testMicrophone();
  });
  byId('test-speaker').addEventListener('click', () => {
    if (byId('test-speaker').textContent === 'Stop') stop(); else play('test-speaker', 'Hi, this is WormDive. If you can hear me, your speakers work.');
  });
  byId('try-voice').addEventListener('click', () => {
    if (byId('try-voice').textContent === 'Stop') stop(); else play('try-voice', 'Hi, this is how I sound.');
  });
  // A test goes on with the newly chosen microphone.
  lists.audioinput.addEventListener('change', () => { if (test?.stream) testMicrophone(); });
  lists.audiooutput.addEventListener('change', () => { if (test && !test.stream) stop(); });
  navigator.mediaDevices.addEventListener('devicechange', () => refresh(value));
  window.wormdive.on('hidden', () => stop());
  meter.clear();

  return {
    stop,
    show: ({ microphone, speaker }) => refresh((kind) => kind === 'audioinput' ? microphone : speaker),
    get chosen() { return { microphone: value('audioinput'), speaker: value('audiooutput') }; },
  };
})();
