const { Worker } = require('node:worker_threads');
const { join } = require('node:path');
const { ADDED, fits } = require('./more-languages.cjs');

const IDLE = 5 * 60_000, GRACE = 5000;

// languages: the folder of the optional model for more languages. It then does the work instead of the included one.
// One copy serves commands and meetings. It takes most of a gigabyte, so it leaves after some idle minutes, unless keep says to stay.
class LocalSpeech {
  constructor(modelDir, languages, { keep = () => false, idle = IDLE } = {}) {
    Object.assign(this, { modelDir, languages, keep, idle, job: null, waiting: [], nextId: 0 });
  }

  getWorker() {
    if (this.worker) return this.worker;
    const worker = this.start();
    this.worker = worker;
    const lost = () => {
      if (this.worker !== worker) return;
      this.worker = null;
      this.settle(new Error('The local speech engine could not start. Check that the WormDive model files are installed.'));
    };
    worker.on('message', ({ id, error, text, parts }) => {
      if (this.worker !== worker || id !== this.job?.id) return;
      this.settle(error && new Error('Local transcription failed: ' + error), { text, parts });
    });
    worker.on('error', lost);
    worker.on('exit', lost);
    this.used();
    return worker;
  }

  start() { return new Worker(join(__dirname, 'voice-worker.cjs'), { workerData: { modelDir: this.modelDir, languages: this.languages } }); }

  // Loads the model while someone is still talking.
  prepare() {
    if (this.worker) this.used();
    else this.getWorker().postMessage({});
  }

  used() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.job || this.keep() ? this.used() : this.close(), this.idle);
    this.timer.unref?.();
  }

  async transcribe(audio, signal, later) { return (await this.hear(audio, signal, false, later)).text; }

  // { text }, and with "apart" also { parts }. A part that is not sure was probably said in a language the model does not know.
  // later: nobody waits for these words, so a command goes first.
  hear(audio, signal, apart, later = false) {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const job = { audio, apart, later, resolve, reject, done: () => signal.removeEventListener('abort', leave) };
      const leave = () => {
        reject(signal.reason);
        if (this.job !== job) { this.waiting = this.waiting.filter((other) => other !== job); return; }
        // The decoder cannot be interrupted, only ended. It is mostly done in a moment, while loading it again takes seconds.
        setTimeout(() => { if (this.job === job) this.drop(); }, GRACE).unref?.();
      };
      signal.addEventListener('abort', leave, { once: true });
      const at = later ? -1 : this.waiting.findIndex((other) => other.later);
      this.waiting.splice(at < 0 ? this.waiting.length : at, 0, job);
      this.next();
    });
  }

  next() {
    if (this.job || !this.waiting.length) return;
    const job = this.job = this.waiting.shift();
    job.id = ++this.nextId;
    try { this.getWorker().postMessage({ id: job.id, audio: job.audio, apart: job.apart }, [job.audio]); }
    catch (error) { this.settle(error); }
  }

  settle(error, result) {
    const { job } = this;
    if (!job) return;
    this.job = null;
    job.done();
    if (error) job.reject(error); else job.resolve(result);
    // Silence needs no model, so whoever only listens for a word does not keep it.
    if (result?.text) this.used();
    this.next();
  }

  drop() {
    const { worker } = this;
    this.worker = null;
    worker?.terminate().catch(() => {});
    this.settle(new Error('Transcription was interrupted.'));
  }

  close() {
    clearTimeout(this.timer);
    const left = this.waiting;
    this.waiting = [];
    this.drop();
    for (const job of left) { job.done(); job.reject(new Error('Transcription was interrupted.')); }
  }
}

const REST = 2 * 60_000, MARGIN = 4000;

// Hears the languages of the included model, which is quick, and the others with the optional one, if it is there.
class AnyLanguage {
  // chosen: the added languages to listen for.
  constructor(speech, { folder, installed, chosen = () => ADDED }) { Object.assign(this, { speech, folder, installed, chosen, busy: 0 }); }

  // { text, sure, known }: known is the part of the text that was surely understood.
  async hear(audio, signal, later) {
    const copy = this.installed() && this.chosen().length ? audio.slice(0) : null, { parts } = await this.speech.hear(audio, signal, true, later);
    const open = parts.filter(({ sure }) => !sure);
    if (open.length && copy) await this.again(open, new Float32Array(copy), signal, later);
    const join = (list) => list.map(({ text }) => text).filter(Boolean).join(' ');
    return { text: join(parts), sure: parts.every(({ sure }) => sure), known: join(parts.filter(({ sure }) => sure)) };
  }

  async again(parts, samples, signal, later) {
    clearTimeout(this.timer);
    this.busy++;
    try {
      this.more ??= new LocalSpeech(this.speech.modelDir, this.folder);
      for (const part of parts) {
        const { text } = await this.more.hear(samples.slice(Math.max(0, part.first - MARGIN), part.last + MARGIN).buffer, signal, false, later);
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

  async transcribe(audio, signal, later) { return (await this.hear(audio, signal, later)).text; }

  // For a meeting: the same models, after everything that somebody is waiting for.
  aside() { return { transcribe: (audio, signal) => this.transcribe(audio, signal, true), close() {} }; }

  rest() { clearTimeout(this.timer); this.more?.close(); this.more = null; }
  close() { this.rest(); this.speech.close(); }
}

module.exports = { LocalSpeech, AnyLanguage };

