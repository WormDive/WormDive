// Compare what a person said with the names Windows reports. Nothing here knows about particular apps.
const words = (text) => String(text ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .match(/[\p{L}\p{N}]+/gu) ?? [];
const compact = (text) => words(text).join('');

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

// 100 is the same name. Below 50 is not a match.
function score(query, name) {
  const plain = scoreWords(query, name);
  // Web apps can run the parts of a row together, as in "SamServer Tag: ABC" or "Inbox12 unread". What it is comes first.
  const parts = String(name ?? '').replace(/(\p{Ll})(?=\p{Lu})|(\p{L})(?=\p{N})/gu, '$& ');
  if (plain >= 88 || parts === name) return plain;
  const wanted = words(query), have = words(parts);
  const first = wanted.length > 0 && have.length > wanted.length && wanted.every((word, i) => word === have[i]);
  return Math.max(plain, first ? 88 : 0);
}

function scoreWords(query, name) {
  const wanted = words(query), have = words(name);
  if (!wanted.length || !have.length) return 0;
  const a = wanted.join(''), b = have.join('');
  if (a === b) return 100;
  const extra = Math.min(15, (have.length - wanted.length) * 3);
  if (wanted.every((word) => have.includes(word))) return 90 - Math.max(0, extra);
  // "VS Code" is Visual Studio Code: a short word can be the initials of neighbouring words.
  const letters = (word) => have.some((_, i) => word.length > 1 && have.slice(i, i + word.length).map((part) => part[0]).join('') === word);
  // "DMs" is Direct Messages.
  const initials = (word) => letters(word) || word.length > 2 && word.endsWith('s') && letters(word.slice(0, -1));
  if (wanted.every((word) => have.includes(word) || initials(word))) return 82;
  if (a.length >= 3 && wanted.every((word) => have.some((part) => part.startsWith(word)))) return 72 - Math.max(0, extra);
  // Speech recognition splits and misspells names.
  if (a.length >= 4 && b.length <= a.length * 2) {
    const similar = 1 - distance(a, b) / Math.max(a.length, b.length);
    if (similar >= 0.78) return Math.round(similar * 75);
  }
  return 0;
}

function rank(query, items, nameOf = (item) => item.name) {
  return items.map((item) => ({ item, score: score(query, nameOf(item)) }))
    .filter((entry) => entry.score >= 50).sort((a, b) => b.score - a.score);
}

const KEY_NAMES = { ControlKey: 'Ctrl', ShiftKey: 'Shift', Menu: 'Alt', LWin: 'Windows', Return: 'Enter', Back: 'Backspace', Oemplus: '+', OemMinus: '-', PageUp: 'Page Up', PageDown: 'Page Down', VolumeUp: 'Volume up', VolumeDown: 'Volume down', VolumeMute: 'Mute', MediaPlayPause: 'Play/Pause', MediaNextTrack: 'Next track', MediaPreviousTrack: 'Previous track' };
const keyLabel = (keys = []) => keys.map((key) => KEY_NAMES[key] ?? key.replace(/^D(\d)$/, '$1')).join('+');

// “Alright, perfect. Now what I want you to do is open Steam” begins with “open Steam”.
const OPENING = /^(?:(?:(?:alright|all right|okay|ok|perfect|great|nice|cool|awesome|sweet|good|excellent|thanks|thank you|yes|yeah|yep)(?:[\s,]+(?:there|then|great|cool|perfect|good|nice|awesome|man|bro|dude))*(?:\s*[,.!]+\s*|\s+(?=(?:so|now|then|and|can|could|would|will|please|what i)\b)))+(?=\S))?(?:(?:so|now|then|and|okay|ok)[\s,]+)*(?:what (?:i|i.?d) (?:want|need|would like|like)(?: for)?(?: you)?(?: to do)?(?: now| next)? is(?: for you)?(?: to)?[\s,]+)?/i;
const withoutOpening = (text) => String(text ?? '').trim().replace(OPENING, '') || String(text ?? '').trim();

module.exports = { withoutOpening, distance, keyLabel, words, compact, score, rank };
