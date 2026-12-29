const fs = require('node:fs/promises');
const path = require('node:path');

const LIMIT = 500;

// One JSON object per finished task, with the text of the request (typed or spoken) and the final reply.
// Screen images and audio are never written. Steps give only the length of text typed into apps.
class History {
  constructor(folder, name = 'history.jsonl', limit = LIMIT) {
    this.file = path.join(folder, name);
    this.limit = limit;
    this.queue = Promise.resolve();
  }

  serial(work) {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }

  async read() {
    let source;
    try { source = await fs.readFile(this.file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    return source.split('\n').flatMap((line) => {
      try { return line ? [JSON.parse(line)] : []; } catch { return []; }
    });
  }

  list() { return this.serial(async () => (await this.read()).slice(-this.limit).reverse()); }

  add(entry) {
    return this.serial(async () => {
      await fs.appendFile(this.file, JSON.stringify(entry) + '\n', { mode: 0o600 });
      const entries = await this.read();
      if (entries.length <= this.limit + 50) return;
      const temporary = this.file + '.tmp';
      await fs.writeFile(temporary, entries.slice(-this.limit).map((item) => JSON.stringify(item) + '\n').join(''), { mode: 0o600 });
      await fs.rename(temporary, this.file);
    });
  }

  clear() { return this.serial(() => fs.rm(this.file, { force: true })); }
}

module.exports = { History };
