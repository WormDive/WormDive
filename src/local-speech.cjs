const { Worker } = require('node:worker_threads');
const { join } = require('node:path');

class LocalSpeech {
  constructor(modelDir) {
    this.modelDir = modelDir;
    this.nextId = 0;
  }

  getWorker() {
    if (this.worker) return this.worker;
    const worker = new Worker(join(__dirname, 'voice-worker.cjs'), { workerData: { modelDir: this.modelDir } });
    this.worker = worker;
    worker.on('error', () => {
      if (this.worker === worker) this.worker = null;
    });
    worker.once('exit', () => {
      if (this.worker === worker) this.worker = null;
    });
    return worker;
  }

  // Loads the model while someone is still talking.
  prepare() { this.getWorker().postMessage({}); }

  transcribe(audio, signal) {
    signal.throwIfAborted();
    const worker = this.getWorker();
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        signal.removeEventListener('abort', abort);
        worker.off('message', message);
        worker.off('error', failure);
        worker.off('exit', failure);
      };
      const abort = () => {
        cleanup();
        // Only the native decoder can be mid-clip, and it cannot be interrupted without its worker.
        if (this.worker === worker) this.close();
        reject(signal.reason);
      };
      const failure = () => {
        cleanup();
        if (worker.closed) { reject(new Error('Transcription was interrupted.')); return; }
        reject(new Error('The local speech engine could not start. Check that the WormDive model files are installed.'));
      };
      const message = (reply) => {
        if (reply.id !== id) return;
        cleanup();
        if (reply.error) reject(new Error('Local transcription failed: ' + reply.error));
        else resolve(reply.text);
      };
      worker.on('message', message);
      worker.once('error', failure);
      worker.once('exit', failure);
      signal.addEventListener('abort', abort, { once: true });
      try { worker.postMessage({ id, audio }, [audio]); }
      catch (error) { cleanup(); reject(error); }
    });
  }

  close() {
    const worker = this.worker;
    this.worker = null;
    if (worker) worker.closed = true;
    worker?.terminate().catch(() => {});
  }
}

module.exports = { LocalSpeech };

