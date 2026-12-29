// Keeps the last half minute of what this PC plays, in memory only, for "what did they just say?". Nothing older exists.
(() => {
  const RATE = 16000, SECONDS = 35, STUCK = 5000;

  // Always the newest samples. Older ones are written over.
  class RecentSound {
    constructor(length = RATE * SECONDS) { this.samples = new Float32Array(length); this.clear(); }

    push(chunk) {
      const { samples } = this;
      for (const value of chunk.subarray(Math.max(0, chunk.length - samples.length))) {
        samples[this.at] = value;
        this.at = (this.at + 1) % samples.length;
      }
      this.filled = Math.min(samples.length, this.filled + chunk.length);
    }

    take() {
      const start = this.filled < this.samples.length ? 0 : this.at, taken = new Float32Array(this.filled);
      taken.set(this.samples.subarray(start, start + this.filled));
      if (start) taken.set(this.samples.subarray(0, start), this.samples.length - start);
      return taken;
    }

    clear() { this.samples.fill(0); this.at = this.filled = 0; }
  }

  if (typeof module !== 'undefined') { module.exports = { RecentSound }; return; }

  const api = window.wormdive, button = document.getElementById('hud-hearing');
  const plain = (error) => error.message.replace(/^Error invoking remote method 'wormdive': (?:Error: )?/, '').slice(0, 1000);
  let capture = null, told = false;

  function close() {
    const current = capture;
    capture = null;
    if (!current) return;
    clearInterval(current.timer);
    if (current.node) { current.node.onaudioprocess = null; current.node.disconnect(); }
    current.stream?.getTracks().forEach((track) => track.stop());
    current.context?.close().catch(() => {});
  }

  function stop() {
    capture?.recent.clear();
    close();
    told = false;
  }

  async function start(recent = new RecentSound(), again = false) {
    close();
    const current = capture = { recent, heard: Date.now() }, wanted = () => capture === current;
    // A device that went away or fell silent is opened again.
    current.timer = setInterval(() => { if (Date.now() - current.heard > STUCK) start(recent, true); }, 1000);
    try {
      const { openDesktop, isPlain } = window.wormdiveMeetingAudio, stream = await openDesktop(wanted, again);
      if (!wanted()) { stream.getTracks().forEach((track) => track.stop()); return; }
      current.stream = stream;
      stream.getAudioTracks()[0].addEventListener('ended', () => { if (wanted()) start(recent); });
      current.context = new AudioContext({ sampleRate: RATE, sinkId: { type: 'none' } });
      current.node = current.context.createScriptProcessor(4096, 1, 1);
      current.node.onaudioprocess = ({ inputBuffer }) => {
        if (!wanted()) return;
        current.heard = Date.now();
        told = false;
        const chunk = inputBuffer.getChannelData(0);
        // WormDive's own voice is nothing the user asks about.
        recent.push(window.wormdiveSpeech?.active && isPlain(current) ? new Float32Array(chunk.length) : chunk);
      };
      current.context.createMediaStreamSource(stream).connect(current.node);
      current.node.connect(current.context.destination);
      await current.context.resume();
    } catch (error) {
      if (!wanted()) return;
      current.heard = Date.now();
      // Once, not at every new try.
      if (!told) { told = true; api.call('report', plain(error)).catch(() => {}); }
    }
  }

  function show({ recentSound }) {
    button.hidden = !recentSound;
    if (recentSound && !capture) start();
    if (!recentSound && capture) stop();
  }

  button.addEventListener('click', () => api.call('recent-sound', { on: false }).catch((error) => api.call('report', plain(error)).catch(() => {})));
  api.on('recent-sound', (id) => api.call('recent-sound', { id, audio: capture?.recent.take() ?? new Float32Array() }).catch(() => {}));
  api.on('state', show);
  api.call('state').then(show).catch(() => {});
  window.addEventListener('pagehide', stop);
})();
