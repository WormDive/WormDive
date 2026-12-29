// Hears a meeting from two sides: what the PC plays ("desktop") and the user ("microphone"). Gives finished utterances of each.
(() => {
  const inNode = typeof module !== 'undefined';
  const RATE = 16000;
  const Segmenter = inNode ? require('./segmenter.js').SpeechSegmenter : SpeechSegmenter;

  // Counts samples, because blocks arrive in bursts. A gap, such as a PC that slept, sets it right again.
  class SampleClock {
    constructor(rate = RATE) { this.rate = rate; }

    after(length, now) {
      this.time = (this.time ?? now) + length / this.rate * 1000;
      if (Math.abs(now - this.time) > 250) this.time = now;
      return this.time;
    }
  }

  // Like SpeechSegmenter, but speech that goes on and on is cut where it is quietest, and the rest is kept for the next piece.
  class MeetingSegmenter {
    constructor({ rate = RATE, maximum = 15, search = 4 } = {}) {
      Object.assign(this, { rate, maximum, search });
      this.segmenter = new Segmenter({ rate, maximum: Infinity });
    }

    get level() { return this.segmenter.level ?? 0; }

    piece(audio, ended) {
      return { audio, began: ended - audio.length / this.rate * 1000, ended };
    }

    // "now" is when the chunk ended. The times of a piece are those of its audio, with the short silence around the words.
    push(chunk, now, voice) {
      const { segmenter } = this;
      const speech = segmenter.push(chunk, voice);
      if (speech) return this.piece(speech, now);
      if (!segmenter.speaking || segmenter.length + chunk.length <= this.maximum * this.rate) return null;

      const { chunks } = segmenter;
      let cut = chunks.length - 1;
      let least = Infinity;
      for (let i = cut, length = 0; i > 0 && length < this.search * this.rate; i--) {
        const energy = chunks[i].reduce((sum, value) => sum + value * value, 0) / chunks[i].length;
        length += chunks[i].length;
        if (energy < least) { least = energy; cut = i; }
      }
      const kept = chunks.splice(cut);
      const left = kept.reduce((sum, part) => sum + part.length, 0);
      segmenter.length -= left;
      const head = segmenter.join();
      segmenter.chunks = kept;
      segmenter.length = left;
      segmenter.offered = false;
      // The end of a word counts however short it is. Silence alone does not.
      segmenter.voiced = segmenter.quiet >= left / this.rate ? 0 : segmenter.minimum;
      return this.piece(head, now - left / this.rate * 1000);
    }

    // What was being said when the listening ends.
    finish(now) {
      const { segmenter } = this;
      const audio = segmenter.speaking && segmenter.voiced >= segmenter.minimum ? segmenter.join() : null;
      segmenter.reset();
      return audio && this.piece(audio, now);
    }
  }

  // How loud low, middle and high tones are over time. Words can share a rhythm, but not all of these too.
  class ToneLevels {
    constructor({ rate = RATE, step = 512 } = {}) {
      this.step = step;
      this.bands = [350, 700, 1400, 2800].map((center) => {
        const turn = 2 * Math.PI * center / rate;
        const width = Math.sin(turn) / 2.8;
        return { in0: width / (1 + width), out1: 2 * Math.cos(turn) / (1 + width), out2: (width - 1) / (1 + width), x1: 0, x2: 0, y1: 0, y2: 0 };
      });
    }

    of(audio) {
      const frames = Array.from({ length: Math.floor(audio.length / this.step) }, () => []);
      for (const band of this.bands) for (let frame = 0; frame < frames.length; frame++) {
        let sum = 0;
        for (let i = frame * this.step; i < (frame + 1) * this.step; i++) {
          const y = band.in0 * (audio[i] - band.x2) + band.out1 * band.y1 + band.out2 * band.y2;
          band.x2 = band.x1; band.x1 = audio[i];
          band.y2 = band.y1; band.y1 = y;
          sum += y * y;
        }
        frames[frame].push(Math.sqrt(sum / this.step));
      }
      return frames;
    }
  }

  // Without headphones the microphone hears the speakers too. Such an utterance gets loud and quiet together with the desktop.
  class EchoCheck {
    constructor({ rate = RATE, step = 512, keep = 25, alike = 0.8 } = {}) {
      Object.assign(this, { rate, step, keep, alike });
      this.frame = step / rate * 1000;
      this.tones = new ToneLevels({ rate, step });
      this.past = [];
    }

    hear(chunk, now) {
      const frames = this.tones.of(chunk);
      frames.forEach((levels, index) => this.past.push({ time: now - (frames.length - index) * this.frame, levels }));
      while (this.past[0]?.time < now - this.keep * 1000) this.past.shift();
    }

    // How alike the two sound, up to 1, at the delay that fits best. Speakers and Bluetooth add up to half a second.
    likeness({ audio, began }) {
      let own = new ToneLevels(this).of(audio);
      // The silence around the words is alike in everything.
      const loud = own.map((levels) => Math.hypot(...levels));
      const least = Math.max(...loud) * 0.1;
      const first = loud.findIndex((level) => level > least);
      own = own.slice(first, loud.findLastIndex((level) => level > least) + 1);
      if (own.length < 6 || !this.past.length) return 0;
      const silent = [0, 0, 0, 0];
      let best = 0;
      for (let delay = -200; delay <= 600; delay += this.frame) {
        let at = 0;
        const other = own.map((_, index) => {
          const time = began + (first + index) * this.frame - delay;
          while (at < this.past.length - 1 && this.past[at + 1].time <= time) at++;
          return Math.abs(this.past[at].time - time) <= 2 * this.frame ? this.past[at].levels : silent;
        });
        if (!other.some((levels) => Math.hypot(...levels) > 0.003)) continue;
        const match = silent.reduce((sum, _, band) =>
          sum + correlation(own.map((levels) => levels[band]), other.map((levels) => levels[band])), 0) / silent.length;
        best = Math.max(best, match);
      }
      // A single short word fits somewhere by chance, so it must fit better. Losing the user's words is worse than an echo.
      return own.length * this.frame < 1000 ? best - 0.1 : best;
    }

    isEcho(utterance) { return this.likeness(utterance) >= this.alike; }
  }

  // Each level is averaged with its neighbors, since a room blurs the sound. The root keeps one loud word from deciding alone.
  function correlation(first, second) {
    const smooth = (levels) => levels.map((level, i) => Math.sqrt(((levels[i - 1] ?? level) + level + (levels[i + 1] ?? level)) / 3));
    const [a, b] = [smooth(first), smooth(second)];
    const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
    const [meanA, meanB] = [mean(a), mean(b)];
    let both = 0, onlyA = 0, onlyB = 0;
    for (let i = 0; i < a.length; i++) {
      both += (a[i] - meanA) * (b[i] - meanB);
      onlyA += (a[i] - meanA) ** 2;
      onlyB += (b[i] - meanB) ** 2;
    }
    return onlyA && onlyB ? both / Math.sqrt(onlyA * onlyB) : 0;
  }

  if (inNode) { module.exports = { SampleClock, MeetingSegmenter, EchoCheck }; return; }

  const RETRY = 5000;
  let meeting = null;

  // Windows gives the sound of the PC to one capture at a time, so everything that listens shares it.
  const live = new Map();
  let opening = Promise.resolve();

  // again: the last one fell silent, so an old capture is not used any more.
  function openDesktop(wanted, again = false) {
    const next = opening.then(async () => {
      for (const [stream, since] of live) {
        const [track] = stream.getAudioTracks();
        if (again && Date.now() - since > RETRY) track.stop();
        if (track.readyState !== 'live') live.delete(stream);
      }
      const [shared] = live.keys(), stream = shared?.clone() ?? await captureDesktop(wanted);
      live.set(stream, shared ? live.get(shared) : Date.now());
      return stream;
    });
    opening = next.catch(() => {});
    return next;
  }

  // main.cjs answers this with the sound of the PC. Without video nothing of the screen is ever captured.
  async function captureDesktop(wanted) {
    for (let left = 5; ; left--) {
      try {
        return await navigator.mediaDevices.getDisplayMedia({
          video: false, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
      } catch (error) {
        // Windows needs a moment to let go of a listening that has only just ended.
        if (error.name !== 'NotReadableError' || !left || !wanted()) throw new Error('WormDive cannot hear the sound of this PC.', { cause: error });
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
  }

  const release = (stream) => stream?.getTracks().forEach((track) => track.stop());

  // Hears all speakers but never WormDive itself. The plain kind hears the Windows default only, with WormDive in it.
  const isPlain = (capture) => capture?.stream?.getAudioTracks()[0]?.getSettings().deviceId === 'loopback';

  function deliver(current, source, utterance) {
    if (!utterance || (source === 'microphone' && current.echo.isEcho(utterance))) return;
    // A failing listener must not leave a stream open.
    try { current.onUtterance?.({ source, ...utterance }); } catch (error) { console.error(error); }
  }

  function close(current, source) {
    const capture = current.captures[source];
    current.captures[source] = null;
    if (!capture) return;
    if (capture.node) { capture.node.onaudioprocess = null; capture.node.disconnect(); }
    release(capture.stream);
    capture.context?.close().catch(() => {});
    deliver(current, source, capture.segmenter?.finish(capture.clock.time ?? Date.now()));
    current.onLevel?.(source, 0);
  }

  async function open(current, source, again) {
    close(current, source);
    const capture = { tried: Date.now() };
    current.captures[source] = capture;
    const wanted = () => meeting === current && current.captures[source] === capture;
    try {
      const stream = await (source === 'desktop' ? openDesktop(wanted, again) : window.wormdiveSound.openMicrophone());
      if (!wanted()) { release(stream); return; }
      capture.stream = stream;
      stream.getAudioTracks()[0].addEventListener('ended', () => { if (wanted()) open(current, source); });
      capture.clock = new SampleClock();
      capture.segmenter = new MeetingSegmenter();
      capture.watch = window.wormdiveSound.voiceWatch(source);
      capture.heard = Date.now();
      // It plays nothing, so it must not stall when the speakers are unplugged.
      capture.context = new AudioContext({ sampleRate: RATE, sinkId: { type: 'none' } });
      capture.node = capture.context.createScriptProcessor(1024, 1, 1);
      capture.node.onaudioprocess = ({ inputBuffer }) => {
        if (!wanted()) return;
        capture.heard = Date.now();
        if (!capture.works) { capture.works = true; current.problems.delete(source); }
        const chunk = inputBuffer.getChannelData(0).slice();
        const now = capture.clock.after(chunk.length, capture.heard);
        // WormDive's own voice is not part of the meeting.
        if (window.wormdiveSpeech?.active && (source === 'microphone' || isPlain(capture))) {
          deliver(current, source, capture.segmenter.finish(now));
          capture.watch.restart();
          return;
        }
        if (source === 'desktop') current.echo.hear(chunk, now);
        capture.watch.hear(chunk);
        const utterance = capture.segmenter.push(chunk, now, capture.watch.voice);
        current.onLevel?.(source, Math.min(100, Math.round(320 * capture.segmenter.level)));
        deliver(current, source, utterance);
      };
      capture.context.createMediaStreamSource(stream).connect(capture.node);
      capture.node.connect(capture.context.destination);
      await capture.context.resume();
    } catch (error) {
      if (!wanted()) return;
      close(current, source);
      current.captures[source] = { tried: Date.now(), failed: true };
      report(current, source, error);
    }
  }

  // Once, not at every new try.
  function report(current, source, error) {
    if (current.problems.has(source)) return;
    current.problems.set(source, error);
    current.onProblem?.(error);
  }

  // A device that is back is used again, and one that went silent without a word is opened anew.
  function watch(current) {
    for (const source of current.sources) {
      const capture = current.captures[source];
      const stuck = capture?.failed ? capture.tried : capture?.heard;
      if (!stuck || Date.now() - stuck <= RETRY) continue;
      if (!capture.failed && !capture.works)
        report(current, source, new Error(source === 'desktop' ? 'The sound of this PC does not arrive.' : 'The microphone does not respond.'));
      open(current, source, true);
    }
  }

  // Ends at once. What was being said is still delivered, before this returns.
  function stop() {
    const current = meeting;
    meeting = null;
    if (!current) return;
    clearInterval(current.timer);
    for (const source of current.sources) close(current, source);
  }

  // Resolves once it listens. Rejects only when no source works at all.
  async function start({ microphone = true, onUtterance, onLevel, onProblem } = {}) {
    stop();
    const current = {
      onUtterance, onLevel, onProblem, sources: microphone ? ['desktop', 'microphone'] : ['desktop'],
      captures: {}, problems: new Map(), echo: new EchoCheck(),
    };
    meeting = current;
    current.timer = setInterval(watch, 1000, current);
    await Promise.all(current.sources.map((source) => open(current, source)));
    if (meeting !== current) return;
    if (current.sources.every((source) => current.problems.has(source))) {
      stop();
      throw current.problems.get('desktop');
    }
  }

  let changed;
  navigator.mediaDevices.addEventListener('devicechange', () => {
    clearTimeout(changed);
    changed = setTimeout(async () => {
      const current = meeting;
      if (!current) return;
      for (const source of current.sources) if (current.captures[source]?.failed) open(current, source);
      if (isPlain(current.captures.desktop)) open(current, 'desktop', true);
      const used = current.captures.microphone;
      if (!used?.stream) return;
      const { microphone } = await window.wormdive.call('audio-devices');
      const wanted = microphone.id && await window.wormdiveSound.find('audioinput', microphone);
      if (meeting === current && current.captures.microphone === used && wanted && wanted.id !== used.stream.getTracks()[0].getSettings().deviceId)
        open(current, 'microphone');
    }, 500);
  });
  window.wormdive.on('microphone', () => { if (meeting?.sources.includes('microphone')) open(meeting, 'microphone'); });
  window.addEventListener('pagehide', stop);
  window.wormdiveMeetingAudio = { start, stop, openDesktop, isPlain };
})();
