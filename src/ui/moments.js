// Keeps the last moments of the screen and its sound, in memory only, for "clip that". Nothing older exists, and nothing is on the disk until the user saves it.
(() => {
  const SECOND = 1e6, KEY = SECOND, STILL = SECOND, LOOK = SECOND / 4, MOVING = 3;
  // Sound takes this much longer to get here than the picture, measured with a flash that beeps.
  const LATE = 60_000;
  // A clock or a text cursor changes a little all the time.
  const CALM = 150;

  // Encoded pictures and sound, oldest first. A clip can only begin at a whole picture, so everything goes from one of those to the next.
  class Moments {
    constructor(seconds) { this.seconds = seconds; this.clear(); }

    clear() { this.pictures = []; this.sound = []; }

    picture(piece) {
      this.pictures.push(piece);
      if (!piece.key) return;
      const next = this.beginning(piece.time - this.seconds * SECOND);
      if (next > 0) this.pictures.splice(0, next);
      const first = this.sound.findIndex(({ time }) => time >= this.pictures[0].time);
      if (first > 0) this.sound.splice(0, first);
    }

    // The last whole picture at or before this time, or the oldest one.
    beginning(time) {
      const later = this.pictures.findIndex((piece) => piece.key && piece.time > time);
      const before = this.pictures.slice(0, later < 0 ? undefined : later).findLastIndex((piece) => piece.key);
      return before < 0 ? this.pictures.findIndex((piece) => piece.key) : before;
    }

    // What toMp4 needs, or null when there is nothing yet.
    take(seconds, end) {
      const first = this.beginning(end - seconds * SECOND);
      if (first < 0) return null;
      const pictures = this.pictures.slice(first), from = pictures[0].time, sound = this.sound.filter(({ time }) => time >= from && time < end);
      const keys = pictures.flatMap(({ key }, i) => key ? [i] : []);
      return { video: { ...join(pictures), keys }, sound: sound.length ? join(sound) : null, end: Math.max(end, pictures.at(-1).time + 1) };
    }
  }

  // Windows also sends a picture when nothing in it has changed, for example because something behind it was drawn again. Tells
  // whether this one has to be encoded. While much moves, it compares only now and then. While the screen stands still, it compares
  // each one, so the first that differs is never missed.
  class Stillness {
    constructor() { this.forget(); }

    // The next picture counts as new, because the last one did not get into the clip.
    forget() { this.seen = null; this.changes = 0; this.lookAt = -Infinity; }

    async changed(frame, time) {
      if (time < this.lookAt) return true;
      const size = frame.allocationSize(), data = this.spare?.byteLength === size ? this.spare : new Uint8Array(size);
      this.spare = null;
      await frame.copyTo(data);
      const same = !!this.seen && alike(this.seen, data), moving = this.changes >= MOVING;
      this.spare = this.seen;
      this.seen = data;
      this.changes = same ? 0 : this.changes + 1;
      if (this.changes >= MOVING) this.lookAt = time + LOOK;
      // After movement, the last encoded picture can be another one than the one that was compared.
      return !same || moving;
    }
  }

  function alike(one, other) {
    if (one.length !== other.length) return false;
    const whole = one.length >> 2, a = new Uint32Array(one.buffer, 0, whole), b = new Uint32Array(other.buffer, 0, whole);
    for (let i = 0; i < whole; i++) if (a[i] !== b[i]) return false;
    for (let i = whole * 4; i < one.length; i++) if (one[i] !== other[i]) return false;
    return true;
  }

  function join(pieces) {
    const data = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.data.length, 0));
    let at = 0;
    for (const piece of pieces) { data.set(piece.data, at); at += piece.data.length; }
    return { times: pieces.map(({ time }) => time), sizes: pieces.map((piece) => piece.data.length), data };
  }

  if (typeof module !== 'undefined') { module.exports = { Moments, Stillness }; return; }

  const api = window.wormdive, button = document.getElementById('hud-clip');
  const plain = (error) => error.message.replace(/^Error invoking remote method 'wormdive': (?:Error: )?/, '').slice(0, 1000);
  const report = (error) => { api.call('report', plain(error)).catch(() => {}); };
  const now = () => performance.now() * 1000;
  const bytes = (chunk) => { const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data); return data; };
  const copy = (source) => new Uint8Array(ArrayBuffer.isView(source) ? source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength) : source.slice(0));
  let capture = null, wants = '', told = false, failed = false;

  function close() {
    const current = capture;
    capture = null;
    if (!current) return;
    clearInterval(current.timer);
    clearInterval(current.calm);
    clearTimeout(current.again);
    current.stream?.getTracks().forEach((track) => track.stop());
    current.mix?.close();
    current.shown?.close();
    if (current.encoder && current.encoder.state !== 'closed') current.encoder.close();
    current.kept.clear();
  }

  // The graphics card does it if it can. Some allow only a few at a time, and then the processor does.
  async function openEncoder(current, width, height, fps) {
    const config = { codec: 'avc1.4D0033', width, height, framerate: fps, bitrate: Math.round(width * height * (fps > 30 ? 6 : 4)), latencyMode: 'realtime', avc: { format: 'avc' } };
    for (const hardwareAcceleration of current.plainly ? ['prefer-software'] : ['prefer-hardware', 'prefer-software']) {
      const full = { ...config, hardwareAcceleration };
      if (!(await VideoEncoder.isConfigSupported(full).catch(() => ({}))).supported) continue;
      const encoder = new VideoEncoder({
        output(chunk, { decoderConfig } = {}) {
          if (current.encoder !== encoder) return;
          if (decoderConfig?.description) current.look = { width, height, description: copy(decoderConfig.description) };
          current.kept.picture({ time: chunk.timestamp, key: chunk.type === 'key', data: bytes(chunk) });
          current.works = true;
          told = false;
        },
        // One that never worked gives way to the processor. One that did, such as before the driver was updated, is opened again.
        error(error) { if (current.encoder === encoder) retry(current, current.plainly && !current.works ? error : null, current.plainly || !current.works); },
      });
      try { encoder.configure(full); } catch { continue; }
      Object.assign(current, { encoder, size: width + ' ' + height, keyAt: -Infinity, last: 0, still: new Stillness() });
      current.kept.clear();
      return;
    }
    throw new Error('This PC cannot make videos, so WormDive cannot keep your last moments.');
  }

  function encode(current, frame, time) {
    // A PC that is busy for a moment leaves pictures out. They must not pile up.
    if (current.encoder?.state !== 'configured' || current.encoder.encodeQueueSize > 10) { current.still?.forget(); return; }
    current.last = time = Math.max(Math.round(time), current.last + 1);
    const keyFrame = time - current.keyAt >= KEY, picture = new VideoFrame(frame, { timestamp: time });
    if (keyFrame) current.keyAt = time;
    current.encoder.encode(picture, { keyFrame });
    picture.close();
  }

  async function watch(current, order) {
    const [track] = current.stream.getVideoTracks(), reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
    let shift = Infinity;
    for (;;) {
      const { value: frame, done } = await reader.read();
      if (done || capture !== current) { frame?.close(); return; }
      try {
        // Its own clock starts somewhere else. The fastest arrival tells how far apart they are.
        const arrived = now();
        if (arrived - frame.timestamp > shift + SECOND) shift = Infinity;
        shift = Math.min(shift, arrived - frame.timestamp);
        const width = frame.displayWidth & ~1, height = frame.displayHeight & ~1;
        if (current.size !== width + ' ' + height) await openEncoder(current, width, height, order.fps);
        if (capture !== current) { frame.close(); return; }
        const time = frame.timestamp + shift, changed = await current.still.changed(frame, time).catch(() => { current.still.forget(); return true; });
        if (capture !== current) { frame.close(); return; }
        if (changed) { current.changes = (current.changes ?? 0) + 1; encode(current, frame, time); }
        current.shown?.close();
        current.shown = frame;
      } catch (error) { frame.close(); throw error; }
    }
  }

  function listen(current, order) {
    let began = null, look;
    current.mix = window.wormdiveMix.open({
      sources: order.microphone ? ['pc', 'microphone'] : ['pc'], format: 'aac', silent: true,
      // Samples that were counted are more even than their arrivals. After a gap the arrival counts.
      onBlock(samples) {
        const start = now() - LATE - samples / window.wormdiveMix.RATE * SECOND;
        if (began === null || Math.abs(start - began) > SECOND / 4) began = start;
        else if (start < began) began = start;
      },
      onChunk(chunk, { decoderConfig } = {}) {
        if (decoderConfig?.description) look = current.soundLook = copy(decoderConfig.description);
        if (look) current.kept.sound.push({ time: Math.round(began + chunk.timestamp), data: bytes(chunk) });
      },
      onError() { if (capture === current) { current.mix.close(); listen(current, order); } },
    });
    // A clip without sound is better than none.
    current.mix.started.catch((error) => { if (capture === current && !told) { told = true; report(error); } });
  }

  function retry(current, error, plainly = current.plainly) {
    if (capture !== current) return;
    // Once, not at every new try.
    if (error && !told) { told = true; report(error); }
    failed = !!error;
    const { order } = current;
    close();
    capture = { kept: new Moments(order.seconds), again: setTimeout(start, error ? 3000 : 500, order, plainly) };
  }

  async function start(order, plainly = false) {
    close();
    const current = capture = { order, kept: new Moments(order.seconds), plainly };
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ audio: false, video: { frameRate: { max: order.fps }, width: { max: order.width }, height: { max: order.height } } });
      if (capture !== current) { stream.getTracks().forEach((track) => track.stop()); return; }
      current.stream = stream;
      failed = false;
      // The display was unplugged, or Windows took it away for a moment.
      stream.getVideoTracks()[0].addEventListener('ended', () => retry(current));
      listen(current, order);
      // A still screen sends nothing, but the clip goes on.
      current.timer = setInterval(() => { if (current.shown && now() - current.last > STILL) encode(current, current.shown, now()); }, 250);
      // Whether next to nothing moved in the last minute. Looking at the screen keeps the display on, so it ends when nobody is there either.
      current.calm = setInterval(() => { api.call('moments', { what: 'calm', calm: (current.changes ?? 0) < CALM }).catch(() => {}); current.changes = 0; }, 60_000);
      await watch(current, order);
    } catch (error) { retry(current, error.name === 'NotAllowedError' || error.name === 'NotReadableError' ? new Error('WormDive cannot see the screen right now, so it does not keep your last moments.') : error); }
  }

  const spell = (seconds) => seconds === 60 ? 'minute' : seconds > 60 ? seconds / 60 + ' minutes' : seconds + ' seconds';
  function show({ moments }) {
    button.hidden = !moments;
    if (moments) {
      button.title = 'Keeps the last ' + spell(moments.seconds) + ' of your screen in memory. Click to save them as a clip. Right-click to stop.';
      button.setAttribute('aria-label', 'Save the last ' + spell(moments.seconds) + ' of the screen');
    }
    const wanted = moments && !moments.paused ? JSON.stringify(moments) : '';
    if (wanted === wants) return;
    wants = wanted;
    told = false;
    if (wanted) start(moments); else close();
  }

  api.on('moments', ({ id, seconds }) => {
    const current = capture, end = now(), taken = current?.kept.take(seconds, end);
    const answer = taken && current.look ? { ...taken, video: { ...taken.video, ...current.look }, sound: taken.sound && { ...taken.sound, description: current.soundLook } }
      : { error: failed ? 'WormDive cannot see the screen right now, so there is nothing to save.' : 'WormDive has only just begun to keep the screen. Try again in a few seconds.' };
    api.call('moments', { what: 'clip', id, clip: answer }).catch((error) => { api.call('moments', { what: 'clip', id, clip: { error: plain(error) } }).catch(() => {}); });
  });
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await api.call('moments', { what: 'save' }); } catch (error) { report(error); } finally { button.disabled = false; }
  });
  button.addEventListener('contextmenu', (event) => { event.preventDefault(); api.call('moments', { what: 'off' }).catch(report); });
  api.on('state', show);
  api.call('state').then(show).catch(() => {});
  window.addEventListener('pagehide', close);
})();
