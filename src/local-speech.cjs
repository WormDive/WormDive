const { Worker } = require('node:worker_threads');
const { join } = require('node:path');
const { ADDED, fits } = require('./more-languages.cjs');

// languages: the folder of the optional model for more languages. It then does the work instead of the included one.
class LocalSpeech {
  constructor(modelDir, languages) {
    Object.assign(this, { modelDir, languages });
    this.nextId = 0;
  }

  getWorker() {
    if (this.worker) return this.worker;
    const worker = new Worker(join(__dirname, 'voice-worker.cjs'), { workerData: { modelDir: this.modelDir, languages: this.languages } });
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

  async transcribe(audio, signal) { return (await this.hear(audio, signal)).text; }

  // { text }, and with "apart" also { parts }. A part that is not sure was probably said in a language the model does not know.
  hear(audio, signal, apart) {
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
        else resolve({ text: reply.text, parts: reply.parts });
      };
      worker.on('message', message);
      worker.once('error', failure);
      worker.once('exit', failure);
      signal.addEventListener('abort', abort, { once: true });
      try { worker.postMessage({ id, audio, apart }, [audio]); }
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

const REST = 2 * 60_000, MARGIN = 4000;

// Hears the languages of the included model, which is quick, and the others with the optional one, if it is there.
class AnyLanguage {
  // chosen: the added languages to listen for.
  constructor(speech, { folder, installed, chosen = () => ADDED }) { Object.assign(this, { speech, folder, installed, chosen, busy: 0 }); }

  // { text, sure, known }: known is the part of the text that was surely understood.
  async hear(audio, signal) {
    const copy = this.installed() && this.chosen().length ? audio.slice(0) : null, { parts } = await this.speech.hear(audio, signal, true);
    const open = parts.filter(({ sure }) => !sure);
    if (open.length && copy) await this.again(open, new Float32Array(copy), signal);
    const join = (list) => list.map(({ text }) => text).filter(Boolean).join(' ');
    return { text: join(parts), sure: parts.every(({ sure }) => sure), known: join(parts.filter(({ sure }) => sure)) };
  }

  async again(parts, samples, signal) {
    clearTimeout(this.timer);
    this.busy++;
    try {
      this.more ??= new LocalSpeech(this.speech.modelDir, this.folder);
      for (const part of parts) {
        const { text } = await this.more.hear(samples.slice(Math.max(0, part.first - MARGIN), part.last + MARGIN).buffer, signal);
        // A language nobody chose is a wrong guess.
        if (!fits(text, this.chosen())) continue;
        part.text = text;
        part.sure = true;
      }
    } finally {
      // It takes a gigabyte of memory, so it leaves again.
      if (!--this.busy) {
        this.timer = setTimeout(() => this.rest(), REST);
        this.timer.unref?.();
      }
    }
  }

  async transcribe(audio, signal) { return (await this.hear(audio, signal)).text; }
  rest() { clearTimeout(this.timer); this.more?.close(); this.more = null; }
  close() { this.rest(); this.speech.close(); }
}

module.exports = { LocalSpeech, AnyLanguage };

