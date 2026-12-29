// Splits a live 16 kHz stream into utterances. Loudness is judged against the room's own noise level.
// Where a speech detector says whether there is a voice, that decides when someone has finished.
class SpeechSegmenter {
  constructor({ rate = 16000, preRoll = 0.4, silence = 0.8, minimum = 0.35, maximum = 15, pause = 0.28 } = {}) {
    Object.assign(this, { rate, preRoll, silence, minimum, maximum, pause });
    this.floor = 0.004;
    this.reset();
  }

  reset() {
    this.chunks = [];
    this.length = 0;
    this.speaking = false;
    this.quiet = 0;
    this.voiced = 0;
    this.loud = 0;
    this.offered = false;
    this.looked = 0;
    this.wait = null;
    this.pauses = (this.pauses ?? 0) + 1;
  }

  // At a short pause, what was said so far. Once per pause, and "same" tells later that nothing was added to it.
  // With "every", also without a pause, that many seconds after the last time.
  soFar(every) {
    if (every && this.speaking && this.voiced >= this.minimum && this.length - this.looked >= every * this.rate) {
      this.looked = this.length;
      return this.join();
    }
    if (!this.speaking || this.offered || this.quiet < this.pause || this.voiced < this.minimum) return null;
    this.offered = true;
    // What is still on its way about the words before is not about this pause.
    this.pauses++;
    return this.join();
  }

  // How long this pause has to last to be the end, once the words are known. Too late when the voice went on.
  settle(pause, seconds) {
    const known = pause === this.pauses && this.offered && seconds > 0;
    if (known) this.wait = seconds;
    return known;
  }

  join() {
    const joined = new Float32Array(this.length);
    let offset = 0;
    for (const part of this.chunks) { joined.set(part, offset); offset += part.length; }
    return joined;
  }

  // voice: what the detector says about the newest sound, or undefined.
  push(chunk, voice) {
    let sum = 0;
    for (const value of chunk) sum += value * value;
    const energy = Math.sqrt(sum / chunk.length);
    const seconds = chunk.length / this.rate;
    const threshold = Math.max(0.006, this.floor * (this.speaking ? 2 : 3));
    // The detector answers a little late, so loudness can also begin an utterance. It cannot keep one going.
    const active = this.speaking ? voice ?? energy > threshold : voice || energy > threshold;
    this.level = energy;
    // Fall to a quieter room quickly and rise to a noisier one slowly, so steady noise stops counting as speech.
    this.floor += (energy - this.floor) * Math.min(1, seconds * (energy < this.floor ? 4 : this.speaking ? 0.04 : 0.25));
    this.chunks.push(chunk);
    this.length += chunk.length;

    if (!this.speaking) {
      this.loud = active ? this.loud + seconds : 0;
      if (this.loud >= 0.1) {
        this.speaking = true;
        this.voiced = this.loud;
        this.quiet = 0;
      } else {
        while (this.length - this.chunks[0].length > this.preRoll * this.rate) this.length -= this.chunks.shift().length;
      }
      return null;
    }
    if (active) {
      this.voiced += seconds;
      this.quiet = 0;
      if (this.offered) { this.offered = false; this.wait = null; this.pauses++; }
    } else this.quiet += seconds;
    if (this.quiet < (this.wait ?? this.silence) && this.length < this.maximum * this.rate) return null;

    const joined = this.voiced >= (voice === undefined ? this.minimum : Math.min(0.2, this.minimum)) ? this.join() : null;
    this.same = this.offered;
    const { chunks } = this;
    this.reset();
    // Words can begin right as a noise ends, so its last moment stays.
    if (!joined) for (const part of chunks.reverse()) {
      if (this.length + part.length > this.preRoll * this.rate) break;
      this.chunks.unshift(part);
      this.length += part.length;
    }
    return joined;
  }
}

if (typeof module !== 'undefined') module.exports = { SpeechSegmenter };
