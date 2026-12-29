const { createHash } = require('node:crypto');
const { createReadStream, createWriteStream, existsSync, statSync } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { languageOf } = require('./translate.cjs');

// Qwen3-ASR 0.6B by the Qwen team, Apache 2.0, in 8 bits for sherpa-onnx. One fixed version, and every file is checked.
const SOURCE = 'https://huggingface.co/csukuangfj2/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/resolve/68818b2313fe77bd06f6a7c5068ff3ef59d02b8a/';
const FILES = [
  { name: 'tokenizer/tokenizer_config.json', size: 12487, hash: '4942d005604266809309cabc9f4e9cb89ce855d59b14681fdc0e1cc62ea26c4c' },
  { name: 'tokenizer/merges.txt', size: 1671853, hash: '8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5' },
  { name: 'tokenizer/vocab.json', size: 2776833, hash: 'ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910' },
  { name: 'conv_frontend.onnx', size: 44148281, hash: 'd22dc4423e0940e49884e903d2ea2f7e5567c14fc1aed97e4e26d6b8f208ef9e' },
  { name: 'encoder.int8.onnx', size: 182491662, hash: '60748d3e6744a57c9c91e1b17424a6c2990567e8adceb0783940c03ed98fa9d9' },
  { name: 'decoder.int8.onnx', size: 755914231, hash: '4f6885be5959ae26af3089d38ee7972c5fafbeeb1cf8d5e76eab6d8b61ca5771' },
];

// The languages it adds. Where its letters give one away, they are listed too.
const HAN = /\p{Script=Han}/u, ARABIC = /\p{Script=Arabic}/u;
const ADDED = {
  ar: ARABIC, yue: HAN, zh: HAN, fil: null, hi: /\p{Script=Devanagari}/u, id: null, ja: /[\p{Script=Hiragana}\p{Script=Katakana}]/u, ko: /\p{Script=Hangul}/u,
  mk: null, ms: null, fa: ARABIC, th: /\p{Script=Thai}/u, tr: null, vi: null,
};

// Whether a text can be in one of the chosen languages, or in one of those that are always understood. In doubt it can.
function fits(text, chosen) {
  const has = (code) => ADDED[code]?.test(text);
  // Japanese and Korean can contain Chinese letters, so their own come first.
  for (const code of ['ja', 'ko']) if (has(code)) return chosen.includes(code);
  if (HAN.test(text)) return ['zh', 'yue', 'ja'].some((code) => chosen.includes(code));
  const letters = Object.keys(ADDED).filter(has);
  if (letters.length) return letters.some((code) => chosen.includes(code));
  const guess = languageOf(text);
  return !(guess in ADDED) || chosen.includes(guess) || (['id', 'ms'].includes(guess) && ['id', 'ms'].some((code) => chosen.includes(code)));
}

// The optional speech model for languages that the included one does not know. It is downloaded only when the user asks.
class MoreLanguages {
  constructor(folder, { source = SOURCE, files = FILES, fetcher = fetch, onChange = () => {} } = {}) {
    Object.assign(this, { folder, source, files, fetcher, onChange, progress: null, error: '' });
    this.total = files.reduce((sum, { size }) => sum + size, 0);
  }

  // A file gets its name only after it was checked.
  has({ name, size }) { try { return statSync(path.join(this.folder, name)).size === size; } catch { return false; } }
  get installed() { return this.files.every((file) => this.has(file)); }
  get view() { return { installed: this.installed, progress: this.progress, error: this.error, size: this.total, started: !this.installed && existsSync(this.folder) }; }

  set(state) { Object.assign(this, state); this.onChange(this.view); }

  download() { return this.working ??= this.load().finally(() => { this.working = this.stopper = null; }); }

  async load() {
    if (this.installed) return;
    const { signal } = this.stopper = new AbortController();
    this.set({ progress: 0, error: '' });
    try {
      await fs.mkdir(this.folder, { recursive: true });
      const { bavail, bsize } = await fs.statfs(this.folder);
      if (bavail * bsize < this.total * 1.1) throw Object.assign(new Error(), { code: 'ENOSPC' });
      let before = 0;
      for (const file of this.files) {
        if (!this.has(file)) await this.fetch(file, before, signal);
        before += file.size;
      }
      this.set({ progress: null });
    } catch (error) {
      this.set({ progress: null, error: signal.aborted ? '' : error.code === 'ENOSPC' ? 'There is not enough free disk space.'
        : ['fetch failed', 'terminated'].includes(error.message) || error.name === 'TimeoutError' ? 'The connection was lost. What is already here is kept, so try again.' : error.message });
    }
  }

  async fetch({ name, size, hash }, before, signal) {
    const target = path.join(this.folder, name), part = target + '.part';
    await fs.mkdir(path.dirname(target), { recursive: true });
    const digest = createHash('sha256');
    let have = await fs.stat(part).then((found) => found.size, () => 0);
    if (have > size) have = 0;
    const response = have < size ? await this.fetcher(this.source + name, { headers: { 'user-agent': 'WormDive', ...(have && { range: 'bytes=' + have + '-' }) }, signal }) : null;
    if (response && (!response.ok || !response.body)) throw new Error('The download failed with error ' + response.status + '.');
    // Not every server goes on where it stopped.
    if (response && response.status !== 206) have = 0;
    if (have) for await (const chunk of createReadStream(part, { end: have - 1 })) digest.update(chunk);
    const meter = new Transform({ transform: (chunk, _encoding, done) => {
      have += chunk.length;
      digest.update(chunk);
      const progress = Math.min(99, Math.floor((before + have) / this.total * 100));
      if (progress > this.progress) this.set({ progress });
      done(have > size ? new Error('The download is larger than expected.') : null, chunk);
    } });
    if (response) await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(part, { flags: have ? 'a' : 'w' }), { signal });
    if (have !== size || digest.digest('hex') !== hash) {
      await fs.rm(part, { force: true });
      throw new Error('The download is damaged. Try again.');
    }
    await fs.rename(part, target);
  }

  // What has arrived stays, so that a later download goes on from there.
  async cancel() { this.stopper?.abort(); await this.working; }

  async remove() {
    await this.cancel();
    await fs.rm(this.folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    this.set({ error: '' });
  }
}

module.exports = { MoreLanguages, ADDED: Object.keys(ADDED), fits };
