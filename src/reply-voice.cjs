const { Worker } = require('node:worker_threads');
const { existsSync } = require('node:fs');
const { join } = require('node:path');

const VOICES = ['bella', 'sarah', 'nicole', 'sky', 'adam', 'michael', 'emma', 'isabella', 'george', 'lewis'];
const NUMBERS = { bella: 1, nicole: 2, sarah: 3, sky: 4, adam: 5, michael: 6, emma: 7, isabella: 8, george: 9, lewis: 10 };
const IDLE = 5 * 60_000;

// The natural voice for replies. It runs apart from speech recognition, and is unloaded when unused to free memory.
class ReplyVoice {
  constructor(modelDir) {
    this.modelDir = modelDir;
    this.pending = new Map();
    this.nextId = 0;
  }

  get installed() { return existsSync(join(this.modelDir, 'model.onnx')); }

  prepare() {
    if (this.worker || !this.installed) return this.worker;
    const worker = new Worker(join(__dirname, 'reply-voice-worker.cjs'), { workerData: { modelDir: this.modelDir } });
    this.worker = worker;
    worker.on('message', ({ id, error, samples, rate }) => {
      const waiting = this.pending.get(id);
      this.pending.delete(id);
      if (error) waiting?.reject(new Error(error));
      else waiting?.resolve({ samples, rate });
    });
    const lost = () => {
      if (this.worker !== worker) return;
      this.worker = null;
      for (const { reject } of this.pending.values()) reject(new Error('The reply voice stopped.'));
      this.pending.clear();
    };
    worker.on('error', lost);
    worker.on('exit', lost);
    this.rest();
    return worker;
  }

  rest() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.pending.size ? this.rest() : this.close(), IDLE);
    this.idle.unref?.();
  }

  say(text, voice) {
    const worker = this.prepare();
    if (!worker) return Promise.reject(new Error('The reply voice is not installed.'));
    this.rest();
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ id, text, speaker: NUMBERS[voice] ?? NUMBERS.bella, speed: 1 });
    });
  }

  close() {
    clearTimeout(this.idle);
    const worker = this.worker;
    this.worker = null;
    for (const { reject } of this.pending.values()) reject(new Error('The reply voice stopped.'));
    this.pending.clear();
    worker?.terminate().catch(() => {});
  }
}

module.exports = { ReplyVoice, VOICES };
