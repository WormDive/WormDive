// Records the sound of the PC and the microphone together, when the user presses the button or says so.
(() => {
  const api = window.wormdive, button = document.getElementById('hud-record'), time = button.querySelector('span');
  const plain = (error) => error.message.replace(/^Error invoking remote method 'wormdive': (?:Error: )?/, '').slice(0, 1000);
  const report = (error) => { api.call('report', plain(error)).catch(() => {}); };
  let current = null, since = 0;

  async function start({ id, source }) {
    await stop();
    const take = current = { id };
    take.mix = window.wormdiveMix.open({
      sources: source === 'both' ? ['pc', 'microphone'] : [source], format: 'adts',
      onChunk(chunk) {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        take.unsent = [...take.unsent ?? [], data];
        if (take.unsent.length >= 40) deliver(take);
      },
      onError(error) { if (current === take) api.call('recording', { what: 'broke', id, error: plain(error) }).catch(() => {}); },
    });
    try {
      if (!await take.mix.started || current !== take) return;
      await api.call('recording', { what: 'ready', id, missing: take.mix.missing[0] ?? '' });
    } catch (error) {
      if (current === take) current = null;
      take.mix.close();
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
    await take.mix.finish();
    deliver(take);
    await take.sending;
    await api.call('recording', { what: 'finished', id: take.id }).catch(() => {});
  }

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
