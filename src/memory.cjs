const fs = require('node:fs/promises');
const path = require('node:path');

// Everything here goes to the AI with each task, so it stays small.
const ROOM = 4000;
const SECRET = /\b(?:pass(?:word|code|phrase)|pin(?: code| number)?|cvv|security code|(?:api|secret|private|recovery) key|(?:access|auth) token|seed phrase|social security)\b|\bsk-[\w-]{12,}|(?:\d[ -]?){13,19}/i;
const plain = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Facts and preferences the user asked WormDive to keep, in one file on this PC.
class Memory {
  constructor(folder) {
    this.file = path.join(folder, 'memory.json');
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
    try {
      const items = JSON.parse(source);
      return Array.isArray(items) ? items.filter((item) => Number.isInteger(item?.id) && typeof item.text === 'string') : [];
    } catch { return []; }
  }

  async write(items) {
    const temporary = this.file + '.tmp';
    await fs.writeFile(temporary, JSON.stringify(items, null, 2), { mode: 0o600 });
    await fs.rename(temporary, this.file);
  }

  list() { return this.serial(() => this.read()); }

  // "learned" marks what WormDive noticed on its own. When there is no room, the oldest of those makes way.
  add(raw, { learned = false, instead } = {}) {
    return this.serial(async () => {
      const text = String(raw).replace(/\s+/g, ' ').trim();
      if (!text) throw new Error('There is nothing to remember.');
      if (text.length > 300) throw new Error('That is too long to remember. Use one short sentence.');
      if (SECRET.test(text)) throw new Error('WormDive does not remember passwords, codes, keys, or card numbers.');
      let items = await this.read();
      if (instead !== undefined) items = items.filter(({ id }) => id !== instead);
      const same = items.find((item) => plain(item.text) === plain(text));
      if (same) {
        // What the user now asks to keep is no longer only noticed.
        if (same.learned && !learned) { delete same.learned; await this.write(items); }
        return same;
      }
      const full = () => items.reduce((sum, item) => sum + item.text.length, text.length) > ROOM;
      while (full() && items.some((item) => item.learned)) items.splice(items.findIndex((item) => item.learned), 1);
      if (full()) throw new Error('Memory is full. Remove something under Settings, Memory first.');
      const item = { id: Math.max(0, ...items.map(({ id }) => id)) + 1, text, added: new Date().toISOString(), ...(learned && { learned }) };
      await this.write([...items, item]);
      return item;
    });
  }

  remove(id) {
    return this.serial(async () => {
      const items = await this.read();
      const item = items.find((entry) => entry.id === id);
      if (!item) throw new Error('Nothing is remembered under that number.');
      await this.write(items.filter((entry) => entry !== item));
      return item;
    });
  }

  clear() { return this.serial(() => fs.rm(this.file, { force: true })); }
}

// "Remember that my editor is VS Code" and "what do you remember" need no AI. Anything less plain is left to it.
function parseMemory(raw) {
  const text = String(raw).trim().replace(/^(?:(?:please|hey|ok|okay)[\s,]+)+/i, '');
  if (/^what (?:do|have) you (?:remember(?:ed)?|know)(?: about me)?\s*[?.!]*$/i.test(text)) return { what: 'list' };
  const [, fact] = /^(?:can you |could you )?remember,? (?:that )?((?:my|i|i'm|i’m|we|our|the|when i)\b.+)$/is.exec(text) ?? [];
  return fact && fact.length <= 300 && !/[?\n]/.test(fact) ? { what: 'add', text: fact.replace(/\.$/, '') } : null;
}

module.exports = { Memory, parseMemory, SECRET };
