// Live talk in the bar: plays what comes in, is quiet at once when the user talks over it, and shows what it costs.
(() => {
  const api = window.wormdive, button = document.getElementById('hud-live'), price = button.querySelector('span'), RATE = 24_000;
  let context, next = 0, playing = new Set(), turn = 0, order = Promise.resolve();

  function hush() {
    turn++;
    for (const source of playing) try { source.stop(); } catch {}
    playing.clear();
    next = 0;
  }

  async function play(bytes, mine) {
    if (!context) {
      context = new AudioContext({ sampleRate: RATE });
      await window.wormdiveSound.useSpeaker(context);
      await context.resume();
    }
    const whole = new Int16Array(bytes.slice().buffer, 0, bytes.length >> 1);
    if (mine !== turn || !whole.length) return;
    const buffer = context.createBuffer(1, whole.length, RATE), samples = buffer.getChannelData(0);
    for (let i = 0; i < whole.length; i++) samples[i] = whole[i] / 32768;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    // One piece begins where the last one ends. After a gap there is a short start, so that the next piece is not late.
    next = Math.max(next, context.currentTime + 0.06);
    source.start(next);
    next += buffer.duration;
    playing.add(source);
    source.addEventListener('ended', () => playing.delete(source), { once: true });
  }

  const dollars = (amount) => '$' + amount.toFixed(2);
  function show({ live }) {
    button.hidden = !live;
    if (!live) {
      hush();
      // Speakers that were changed in Settings count from the next time.
      context?.close().catch(() => {});
      context = null;
      return;
    }
    const text = { connecting: 'Connecting', resting: 'Resting' }[live.phase] ?? dollars(live.today);
    if (price.textContent !== text) price.textContent = text;
    button.title = 'Live talk with ' + live.with + '. Today it has cost about ' + dollars(live.today) + ' of ' + dollars(live.limit) + '.' + (live.phase === 'resting' ? ' It rests and costs nothing until you talk to WormDive.' : '') + ' Click to end it.';
  }

  api.on('live', ({ audio, hush: quiet }) => {
    if (quiet) return hush();
    const mine = turn;
    order = order.then(() => play(audio, mine)).catch(() => {});
  });
  button.addEventListener('click', () => api.call('live', { what: 'stop' }).catch(() => {}));
  api.on('state', show);
  api.call('state').then(show).catch(() => {});
})();
