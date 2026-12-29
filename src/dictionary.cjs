const { readFileSync, writeFileSync, renameSync, mkdirSync } = require('node:fs');
const path = require('node:path');
const { SECRET } = require('./memory.cjs');

const MOST = 500;
// From one of these words on, a sentence holds what someone else will read or what is searched for. That stays as it was said.
const DICTATED = /\b(?:type|write|say|saying|send|tell|text|message|reply|answer|email|post|comment|dictate|google|search|look up|remind|named|called|rename)\b|["“]/i;
// Where a new request can begin. "Kill" in the middle of a name is not a request to close something.
const BEGINS = String.raw`(?:^|[,.;:!?]\s*|\b(?:and|then|please|just|now|also|you|to|gotta|wanna|gonna|let.?s|go ahead and)\s+)`;
const TOO_COMMON = new Set('a an and are as at be by can could do for from get go have how i in into is it its me my new of on one or please set so that the then there this to up use what when with you your yes no stop'.split(' '));

const clean = (text) => String(text ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
const plain = (text) => clean(text).toLowerCase().replace(/[’‘]/g, "'");
const escaped = (text) => plain(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, '[’‘\']?').replace(/ /g, String.raw`[\s-]+`);

// A star stands for a few words: "scoot * left".
function compile({ say, means }, free) {
  const body = say.split('*').map((part) => escaped(part) || '').join('*');
  const spaced = say.split('*').map(escaped).join(String.raw`\s+(\S+(?:\s+\S+){0,5}?)\s+`);
  const whole = say.endsWith('*') ? spaced.replace(/\\s\+$/, '') : spaced;
  return { means, length: body.length, pattern: new RegExp((free ? String.raw`(?<![\p{L}\p{N}])()` : '(' + BEGINS + ')') + whole.replace(/^\\s\+/, '') + String.raw`(?![\p{L}\p{N}])`, 'giu') };
}

// The longest phrase first, so "kill the music" is not "kill" and something named music.
const prepare = (entries, free) => entries.map((entry) => compile(entry, free)).sort((a, b) => b.length - a.length);

// Every place is changed only once, so two entries cannot send each other in circles.
function swap(text, entries) {
  const cut = DICTATED.exec(text)?.index ?? text.length;
  let part = text.slice(0, cut);
  const kept = [];
  for (const { pattern, means } of entries)
    part = part.replace(pattern, (_all, before, filled) => {
      kept.push(means.replace('*', () => typeof filled === 'string' ? filled : ''));
      return before + '\u0000' + (kept.length - 1) + '\u0000';
    });
  while (/\u0000\d+\u0000/.test(part)) part = part.replace(/\u0000(\d+)\u0000/g, (_all, index) => kept[index]);
  return part + text.slice(cut);
}

const quoted = String.raw`["“']?(.{2,60}?)["”']?`;
const TEACHES = [
  new RegExp(String.raw`^(?:please |remember,? |remember that )?(?:when|whenever|if) i say ${quoted},? (?:i (?:actually |really )?mean|it means|that means|i want you to) ["“']?(.{2,200}?)["”']?[.!]*$`, 'i'),
  new RegExp(String.raw`^by ${quoted},? i (?:actually |really )?mean ["“']?(.{2,200}?)["”']?[.!]*$`, 'i'),
];

// Slang and other words for things, from plugins and from the user, so that ordinary requests need no AI to be understood.
class Dictionary {
  constructor(file) {
    this.file = file;
    this.on = false;
    this.shared = [];
    this.items = this.read();
    this.own = prepare(this.items, true);
  }

  read() {
    try {
      const items = JSON.parse(readFileSync(this.file, 'utf8'));
      return Array.isArray(items) ? items.filter((item) => Number.isInteger(item?.id) && [item.say, item.means].every((text) => typeof text === 'string' && text.trim())).slice(0, MOST) : [];
    } catch { return []; }
  }

  write(items) {
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(this.file + '.tmp', JSON.stringify(items, null, 2), { mode: 0o600 });
    renameSync(this.file + '.tmp', this.file);
    this.items = items;
    this.own = prepare(items, true);
  }

  use(on, entries) {
    this.on = on;
    this.shared = prepare(entries);
  }

  list() { return structuredClone(this.items); }

  add({ say, means }) {
    const item = { say: clean(say).replaceAll('*', ''), means: clean(means) };
    if (!item.say || !item.means) throw new Error('Enter what you say and what it means.');
    if (item.say.length > 60 || item.means.length > 200) throw new Error('That is too long for a dictionary entry.');
    if (TOO_COMMON.has(plain(item.say)) || !/[\p{L}\p{N}]{2}/u.test(item.say)) throw new Error('“' + item.say + '” is in too many sentences to get another meaning. Choose a different word.');
    if (SECRET.test(item.say + ' ' + item.means)) throw new Error('WormDive does not keep passwords, codes, keys, or card numbers.');
    const kept = this.items.filter((old) => plain(old.say) !== plain(item.say));
    if (kept.length >= MOST) throw new Error('The dictionary is full. Delete an entry first.');
    const saved = { id: Math.max(0, ...this.items.map(({ id }) => id)) + 1, ...item };
    this.write([...kept, saved]);
    return saved;
  }

  remove(id) {
    if (!this.items.some((item) => item.id === id)) throw new Error('That entry is not in the dictionary anymore.');
    this.write(this.items.filter((item) => item.id !== id));
  }

  // "When I say lab, I mean Visual Studio Code."
  taught(text) {
    if (!this.on) return null;
    for (const pattern of TEACHES) {
      const match = pattern.exec(clean(text));
      if (match) return { say: match[1], means: match[2] };
    }
    return null;
  }

  // The user's own words always count.
  meant(text) { return this.on && this.own.length ? swap(text, this.own) : text; }

  // Slang only counts when the result is something WormDive can do by itself. Everything else goes to the AI as it was said.
  understand(text, parse) {
    const known = parse(text);
    if (known || !this.shared.length) return known;
    const other = swap(text, this.shared);
    return other === text ? known : parse(other);
  }
}

module.exports = { Dictionary };
