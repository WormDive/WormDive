const { Worker } = require('node:worker_threads');
const { join } = require('node:path');

// Asks the speech detector whether the newest sound is a voice. Without an answer, the caller goes by loudness.
class VoiceWatch {
  // idle: after this long without sound it gives its memory back. It starts again within a moment.
  constructor(modelDir, onProblem = () => {}, idle = 60_000) {
    Object.assign(this, { modelDir, onProblem, idle, nextId: 0, waiting: new Map() });
  }

  start() {
    const worker = this.worker = new Worker(join(__dirname, 'voice-watch-worker.cjs'), { workerData: { modelDir: this.modelDir } });
    const ended = (error) => {
      if (this.worker !== worker) return;
      this.worker = null;
      this.failed = true;
      this.settle();
      worker.terminate().catch(() => {});
      this.onProblem('Voice detection stopped, so WormDive goes by loudness until it restarts. ' + (error?.message ?? ''));
    };
    worker.on('message', ({ id, voice, error }) => {
      if (error) return ended(new Error(error));
      this.waiting.get(id)?.(voice);
      this.waiting.delete(id);
    });
    worker.on('error', ended);
    worker.on('exit', () => ended());
  }

  settle() {
    for (const answer of this.waiting.values()) answer(null);
    this.waiting.clear();
  }

  // channel: which listener this is. fresh: a new recording, which has nothing to do with the sound before it.
  hear(channel, audio, fresh = false) {
    if (this.failed) return Promise.resolve(null);
    if (!this.worker) this.start();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.rest(), this.idle);
    this.timer.unref?.();
    const id = ++this.nextId;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.worker.postMessage({ id, channel, audio, fresh }, [audio]);
    });
  }

  close() { this.failed = true; this.rest(); }

  rest() {
    clearTimeout(this.timer);
    const { worker } = this;
    this.worker = null;
    this.settle();
    worker?.terminate().catch(() => {});
  }
}

module.exports = { VoiceWatch };
