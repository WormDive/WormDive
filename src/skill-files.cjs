const { createHash } = require('node:crypto');

// Skills in the form other AI programs share: a folder with a SKILL.md that begins with its name and description.
const JUNK = /(?:^|\/)(?:\.git|\.DS_Store|Thumbs\.db|desktop\.ini|__MACOSX|__pycache__)(?:\/|$)/i;
const PROGRAM = /\.(?:py|pyw|js|cjs|mjs|ts|sh|bash|ps1|psm1|bat|cmd|exe|com|dll|vbs|rb|pl|php|lua|jar)$/i;
const isSkill = (name) => /(?:^|[\\/])skill\.md$/i.test(name);
const one = (text) => String(text).replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\p{Cf}/gu, '').replace(/ {2,}/g, ' ').trim();
const cut = (text, most) => text.length <= most ? text : text.slice(0, most).replace(/\s+\S*$/, '') + '…';

// The folders with a SKILL.md, as “a/b/”. What is inside of a skill belongs to it.
function skillFolders(names) {
  const all = names.filter((name) => isSkill(name) && !JUNK.test(name)).map((name) => name.slice(0, name.lastIndexOf('/') + 1)).sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
  const top = [];
  for (const folder of all) if (!top.some((outer) => folder.startsWith(outer))) top.push(folder);
  return top;
}

const unquoted = (text) => {
  if (/^"[^]*"$/.test(text)) try { return JSON.parse(text.replace(/\n\s*/g, ' ')); } catch { return text.slice(1, -1); }
  return /^'[^]*'$/.test(text) ? text.slice(1, -1).replaceAll("''", "'") : text.replace(/(?:^|\s)#.*$/gm, '');
};

// The few forms that such a head uses: plain and quoted text over one or more lines, blocks with | and >, and one level below a name.
function headOf(lines) {
  const found = {};
  for (let i = 0; i < lines.length; i++) {
    const [, key, rest] = /^([\w-]+):(?:\s+(.*))?$/.exec(lines[i]) ?? [];
    if (!key) continue;
    const below = [];
    while (i + 1 < lines.length && (/^\s/.test(lines[i + 1]) || !lines[i + 1].trim())) below.push(lines[++i]);
    const first = (rest ?? '').trim();
    if (/^[|>][+-]?\d?[+-]?\s*(?:#.*)?$/.test(first)) found[key] = below.map((line) => line.trim()).join('\n');
    else if (first) found[key] = unquoted([first, ...below.map((line) => line.trim())].join('\n').trim());
    else {
      const inner = below.filter((line) => line.trim()), edge = Math.min(...inner.map((line) => line.search(/\S/)));
      found[key] = inner.length && /^\s*[\w-]+:/.test(inner[0]) ? headOf(inner.map((line) => line.slice(edge))) : unquoted(inner.map((line) => line.trim()).join('\n'));
    }
  }
  return found;
}

function skillInfo(source, { file, files, title = '', id }) {
  const text = source.replace(/^\ufeff/, ''), [whole, inside] = /^\s*---[^\S\n]*\r?\n([^]*?)\r?\n---[^\S\n]*(?:\r?\n|$)/.exec(text) ?? ['', ''];
  const head = headOf(inside.split(/\r?\n/)), more = typeof head.metadata === 'object' ? head.metadata : {}, body = text.slice(whole.length);
  const word = (value) => typeof value === 'string' ? one(value) : '';
  const name = cut(word(head.name) || one(/^#\s+(.+)$/m.exec(body)?.[1] ?? '') || one(title || id?.replace(/^skill-/, '') || ''), 59);
  const description = cut(word(head.description) || one(body.split(/\r?\n\s*\r?\n/).find((part) => part.trim() && !/^\s*[#`|<!-]/.test(part)) ?? ''), 4000);
  if (!name || !description) throw new Error('This file does not say what the skill is called and what it is for. A SKILL.md begins with a name and a description between two lines of “---”.');
  const plain = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  // Its own beginning keeps a skill apart from a plugin with the same name.
  const safe = plain && plain.length <= 34 && /^[\x00-\x7f]*$/.test(name) ? plain : (plain.slice(0, 25).replace(/-+$/, '') + '-' + createHash('sha256').update(name).digest('hex').slice(0, 8)).replace(/^-/, '');
  return {
    kind: 'skill', id: id ?? 'skill-' + safe, name, description, version: cut(word(head.version) || word(more.version), 29), author: word(head.author) || word(more.author),
    skills: [{ name, description, file }], programs: files.filter((name) => PROGRAM.test(name)),
  };
}

// For the list that goes along with every request: what it does, and when to use it.
function shortly(text, most = 320) {
  if (text.length <= most) return text;
  const [first] = /^.*?[.!?](?=\s|$)/.exec(text) ?? [text], when = text.slice(first.length).search(/\b(?:use (?:it|this|when|for|if|before|whenever)|trigger)/i);
  return when < 0 ? cut(text, most) : cut(first, most / 2) + ' ' + cut(text.slice(first.length + when), most / 2);
}

// Whether the text of a skill names a file or folder next to it.
function mentioned(text, name, folder) {
  const safe = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?:^|[\\s`"\'(<\\[/])' + safe + (folder ? '[\\\\/]' : '(?![\\w-])'), 'im').test(text);
}

const slug = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');

module.exports = { slug, isSkill, skillFolders, skillInfo, shortly, mentioned, JUNK };
