const fs = require('node:fs');
const path = require('node:path');
const { SECRET } = require('./memory.cjs');

const LIMIT = 4000;
const START = '# WORMDIVE.md\n\nHow WormDive talks to you and works with you. Change anything here in your own words.\n';
const words = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const item = (line) => /^\s*[-*]\s+(.+?)\s*$/.exec(line)?.[1];
const STYLE = /^(?:talk|speak|sound|act)\b/i;
const GREETING = /^greet me\b/i;

// WORMDIVE.md: what to call the user, how to talk, and standing wishes. A plain file that the user can edit in any app.
class Personality {
  constructor(folder) { this.file = path.join(folder, 'WORMDIVE.md'); }

  read() {
    try { return fs.readFileSync(this.file, 'utf8').replace(/^\uFEFF/, '').slice(0, LIMIT); }
    catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
  }

  write(text) {
    if (text.length > LIMIT) throw new Error('WORMDIVE.md is full. Remove something from it first.');
    const temporary = this.file + '.tmp';
    fs.writeFileSync(temporary, text, { mode: 0o600 });
    fs.renameSync(temporary, this.file);
  }

  // Makes sure there is a file to open.
  open() {
    if (!fs.existsSync(this.file)) this.write(START);
    return this.file;
  }

  // Adds one wish. A new name or way of talking takes the place of the one before.
  add(raw) {
    const text = String(raw).replace(/\s+/g, ' ').trim().replace(/^[-*#\s]+/, '');
    if (!text) throw new Error('There is nothing to add.');
    if (text.length > 300) throw new Error('That is too long. Use one short sentence.');
    if (SECRET.test(text)) throw new Error('WormDive does not keep passwords, codes, keys, or card numbers.');
    const line = text[0].toUpperCase() + text.slice(1).replace(/([^.!?])$/, '$1.');
    const replaced = (old) => words(old) === words(line) || (/^call me\b/i.test(line) && /^call me\b/i.test(old)) || (STYLE.test(line) && STYLE.test(old)) || (GREETING.test(line) && GREETING.test(old));
    const before = this.read() || START;
    const kept = before.split(/\r?\n/).filter((entry) => !item(entry) || !replaced(item(entry)));
    this.write(kept.join('\n').trimEnd() + (item(kept.findLast((entry) => entry.trim()) ?? '') ? '\n' : '\n\n') + '- ' + line + '\n');
    return line;
  }

  // Removes the wishes that fit, and says how many there were.
  remove(fits) {
    const lines = this.read().split(/\r?\n/);
    const kept = lines.filter((entry) => !item(entry) || !fits(item(entry)));
    if (kept.length < lines.length) this.write(kept.join('\n'));
    return lines.length - kept.length;
  }

  removeLine(text) {
    if (!this.remove((entry) => words(entry) === words(String(text)))) throw new Error('WORMDIVE.md has no such line. Give the whole line.');
  }

  get name() {
    for (const line of this.read().split(/\r?\n/)) {
      const [, name] = /^call me (.{1,40}?)[.!]?$/i.exec(item(line) ?? '') ?? [];
      if (name) return name;
    }
    return '';
  }
}

// "Call me Sam", "talk like a pirate", and "from now on, …" need no AI. Anything less plain is left to it.
function parsePersonality(raw) {
  const text = String(raw).trim().replace(/^(?:(?:please|hey|ok|okay|can you|could you)[\s,]+)+/i, '').replace(/[.!]+$/, '');
  if (!text || text.length > 300 || /[?\n]/.test(text)) return null;
  if (/^(?:stop calling me\b.*|(?:don.?t|do not) call me (?:that|by (?:my|that) name)\b.*)$/i.test(text)) return { what: 'no-name' };
  if (/^(?:talk|speak|act|sound) (?:normal(?:ly)?|like (?:yourself|normal))(?: again)?(?: please)?$/i.test(text)) return { what: 'no-style' };
  const lasting = /^from now on\b|\bfrom now on$/i.test(text);
  const wish = text.replace(/^from now on[\s,]*/i, '').replace(/[\s,]*\bfrom now on$/i, '').trim();
  const [, name] = /^call me (.+)$/i.exec(wish) ?? [];
  // "Call me a taxi" and "call me later" are something else.
  if (name) return name.split(/\s+/).length <= 3 && name.length <= 40 && !/^(?:an?|later|back|when|if|at|in|on|as|tomorrow|today|tonight|now|every|before|after)\b/i.test(name)
    ? { what: 'name', text: 'Call me ' + name, name } : null;
  if (/^greet me (?:with|by saying|saying) (?!(?:an?|my|the|some|something|nothing|silence)\b).+/i.test(wish)) return { what: 'wish', text: wish };
  if (/^(?:talk|speak|sound|act) (?:to me )?(?:like|with|in|as)\b.+/i.test(wish) || (lasting && wish)) return { what: 'wish', text: wish };
  return null;
}

module.exports = { Personality, parsePersonality, LIMIT };
