const { corrects, parseWake, parseFollowUp, parseSignal } = require('./wake-phrase.cjs');
const { distance } = require('./match.cjs');
const { parseCommand } = require('./local-commands.cjs');
const { aside } = require('./aside.cjs');

// The microphone can pick up WormDive's own voice from the speakers. What it was saying is known, so those words are left out.
const split = (text) => [...text.matchAll(/[\p{L}\p{N}'’]+/gu)].map((match) => ({
  at: match.index, end: match.index + match[0].length, word: match[0].toLowerCase().replace(/['’]/g, ''),
}));
const alike = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && distance(a, b) <= (Math.max(a.length, b.length) >= 8 ? 2 : 1));

// How many words match from here on, as [heard, said]. Speech recognition can write one word as two, or two as one.
function run(heard, i, said, j) {
  const from = [i, j];
  while (i < heard.length && j < said.length) {
    if (alike(heard[i].word, said[j].word)) { i++; j++; }
    else if (heard[i + 1] && alike(heard[i].word + heard[i + 1].word, said[j].word)) { i += 2; j++; }
    else if (said[j + 1] && alike(heard[i].word, said[j].word + said[j + 1].word)) { i++; j += 2; }
    else break;
  }
  return [i - from[0], j - from[1]];
}

// The echo has the words in the order they were said, and each only once. So a name the user adds is not taken for the one in the reply.
// The longest match comes first, then what is before and after it. One shared word proves nothing: "stop" is in many sentences.
function matches(heard, said, i = 0, j = 0) {
  let best = null;
  for (let a = 0; a < heard.length; a++) for (let b = 0; b < said.length; b++) {
    const [length, other] = run(heard, a, said, b);
    if (Math.min(length, other) >= 2 && length > (best?.length ?? 0)) best = { a, b, length, other };
  }
  if (!best) return [];
  const { a, b, length, other } = best;
  return [...matches(heard.slice(0, a), said.slice(0, b), i, j), { from: i + a, to: i + a + length, said: j + b, end: j + b + other },
    ...matches(heard.slice(a + length), said.slice(b + other), i + a + length, j + b + other)];
}

// What is left of the text without the words WormDive was saying at that time.
function withoutEcho(text, over) {
  const heard = split(text), said = split(over);
  const found = matches(heard, said);
  const known = heard.filter(({ word }) => said.some((other) => alike(word, other.word))).length;
  if (!found.length) return heard.length > 2 && known >= heard.length * 0.7 ? { own: '', echo: true } : { own: text, echo: false };
  const echo = heard.map(() => false);
  for (const [index, { from, to, end }] of found.entries()) {
    echo.fill(true, from, to);
    // A few misheard words between two matches.
    const next = found[index + 1];
    if (next && next.from - to <= 3 && next.said - end >= 1 && next.said - end <= 3) echo.fill(true, to, next.from);
  }
  // The same just before the first match.
  const [{ from, said: start }] = found;
  if (from <= 3 && start >= from - 1 && heard.slice(0, from).some(({ word }, i) => said.slice(Math.max(0, start - from - 1), start).some((other) => alike(word, other.word)))) echo.fill(true, 0, from);
  const parts = [];
  // Its own voice cannot account for more words than it said there. A longer stretch is the user, talking at the same time.
  let more = false;
  for (let i = 0; i < heard.length; i++) {
    if (echo[i]) continue;
    const from = i;
    while (i + 1 < heard.length && !echo[i + 1]) i++;
    parts.push(text.slice(heard[from].at, heard[i].end));
    const length = i + 1 - from, before = found.findLast((match) => match.to <= from), after = found.find((match) => match.from > i);
    const there = said.slice(before?.end ?? 0, after?.said ?? said.length);
    const shared = heard.slice(from, i + 1).filter(({ word }) => there.some((other) => alike(word, other.word))).length;
    more ||= (length >= 4 && length - there.length >= 3) || (length >= 5 && shared <= length / 3);
  }
  return { own: parts.join(' '), echo: true, more };
}

// What the user said while WormDive was talking, or null. "ends" means that WormDive should stop talking.
function heardOver(text, over, name) {
  const { own, echo, more } = withoutEcho(text, over);
  if (!own) return null;
  const signal = parseSignal(own);
  const named = parseWake(own, false, name).kind !== 'ignore';
  const correction = split(own).length > 2 && corrects(own);
  const ends = named || correction || !!aside(own, name) || signal === 'quiet' || signal === 'pause' || parseFollowUp(own, name).kind === 'stop';
  // Next to an echo, a leftover may just be misheard. Only what is clearly meant for WormDive, or clearly too much for an echo, counts.
  return ends || signal || !echo || more || parseCommand(own) ? { text: own, ends } : null;
}

// Speech recognition has no good spelling for a hum.
const HUM = String.raw`(?:mm+\W{0,2}h?m+|m+h+m+|m\W{0,2}hem|i(?:.?m|n) him|imhem)`;

// The small sounds WormDive made while the user talked. The microphone can pick them up as a sentence of their own, never as the first one.
function withoutNods(text, nodded) {
  if (!text || !Array.isArray(nodded)) return text;
  for (const nod of nodded.slice(0, 20)) {
    const word = String(nod).replace(/[^\p{L}'’ -]/gu, '').trim();
    if (!word) continue;
    const sound = /^m/i.test(word) ? HUM : word.replace('-', '\\W?');
    if (new RegExp('^\\W*' + sound + '\\W*$', 'i').test(text)) return '';
    text = text.replace(new RegExp('([.!?,…]\\s+)' + sound + '(?:[.!?,…]+(?=\\s|$)|$)', 'i'), (all, before) => before.trimEnd());
  }
  return text.trim();
}

module.exports = { withoutEcho, heardOver, withoutNods };
