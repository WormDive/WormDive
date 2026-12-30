// Hands on what is played into it, without losing any of it. It runs on the thread for sound, which nothing in the window can hold up.
registerProcessor('sound-tap', class extends AudioWorkletProcessor {
  constructor({ processorOptions: { block, channels } }) {
    super();
    Object.assign(this, { block, channels, filled: 0, data: new Float32Array(block * channels) });
    // Whoever is about to stop asks for what a block has so far. Only for one channel.
    this.port.onmessage = () => { this.port.postMessage(this.data.slice(0, this.filled)); this.filled = 0; };
  }

  // Without any source it gets nothing, and that is silence.
  process([input]) {
    const size = input[0]?.length ?? 128;
    for (let channel = 0; channel < this.channels; channel++) {
      const from = input[channel] ?? input[0];
      if (from) this.data.set(from, channel * this.block + this.filled);
    }
    this.filled += size;
    if (this.filled === this.block) {
      this.port.postMessage(this.data, [this.data.buffer]);
      this.data = new Float32Array(this.block * this.channels);
      this.filled = 0;
    }
    return true;
  }
});
