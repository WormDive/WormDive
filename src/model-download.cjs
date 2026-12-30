const { createHash } = require('node:crypto');
const { createReadStream, createWriteStream, existsSync, statSync } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

// An optional model. It is downloaded only when the user asks. source: one fixed version. files: { name, size, hash } of each.
class ModelDownload {
  constructor(folder, { source, files, fetcher = fetch, onChange = () => {} } = {}) {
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

module.exports = { ModelDownload };
