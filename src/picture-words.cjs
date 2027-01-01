// Works with words that were read from the picture of a window, for apps that describe nothing: games, remote desktops, scans.
// words: what the helper's "view" gives with places: lines with their single words, in pixels of the screen. One place can have
// several entries, because the picture is read in several ways and letters are easily mixed up.
const { score } = require('./match.cjs');
const { controlRisk } = require('./risk.cjs');
const { sees } = require('./watcher.cjs');

// A click by read words needs this much, whatever is asked of names that the app gives itself.
const CLEAR = 84;
const plain = (text) => String(text).toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
// Letters and digits that are often taken for each other become the same.
const fold = (text) => plain(text).replace(/0/g, 'o').replace(/[1|!i]/g, 'l').replace(/5/g, 's').replace(/[^\p{L}\p{N}]+/gu, '');
const around = (parts) => {
  const x = Math.min(...parts.map((part) => part.x)), y = Math.min(...parts.map((part) => part.y));
  return { x, y, width: Math.max(...parts.map((part) => part.x + part.width)) - x, height: Math.max(...parts.map((part) => part.y + part.height)) - y };
};
// Whether two areas cover each other so far that they are one thing.
function together(a, b) {
  const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x), down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return across > 0 && down > 0 && across * down >= Math.min(a.width * a.height, b.width * b.height) / 2;
}

// The reader makes one line of buttons that are side by side. A wide gap tells where the next one begins.
function phrases(words) {
  return words.flatMap((line) => {
    const parts = line.words?.length ? line.words : [line], height = Math.max(...parts.map((part) => part.height)), groups = [[parts[0]]];
    for (let i = 1; i < parts.length; i++) {
      if (parts[i].x - parts[i - 1].x - parts[i - 1].width > height * 1.6) groups.push([]);
      groups.at(-1).push(parts[i]);
    }
    return groups.map((group) => ({ name: groups.length === 1 ? line.text : group.map(({ text }) => text).join(' '), times: line.times ?? 1, parts: group, ...around(group) }));
  });
}

// How well read words fit, from 0 to 100. A wrong letter in a long word is forgiven, a wrong number never.
function fit(target, name) {
  const usual = score(target, name);
  if (usual === 100 || !fold(target)) return usual;
  const digits = (text) => (plain(text).match(/\p{N}+/gu) ?? []).join();
  if (fold(target) === fold(name)) return !/\p{N}/u.test(target) || digits(target) === digits(name) ? 96 : 0;
  const long = plain(target).split(' ').length === plain(name).split(' ').length && Math.abs(fold(target).length - fold(name).length) < 2;
  return Math.max(usual, long && sees(name, plain(target)) ? 90 : 0);
}

// The places that clearly read like the target, each once: { name, x, y, width, height, score }.
function matches(target, words) {
  const wanted = fold(target), all = phrases(words), found = [];
  for (const phrase of all) {
    // Only the words that are meant, because what stands beside them can belong to something else.
    let own = null;
    for (let from = 0; !own && from < phrase.parts.length; from++) for (let to = from + 1; to <= phrase.parts.length; to++) {
      const run = phrase.parts.slice(from, to);
      if (fold(run.map(({ text }) => text).join('')) === wanted) { own = run; break; }
    }
    const value = fit(target, phrase.name);
    if (value >= CLEAR) found.push({ name: phrase.name, score: value, ...(own ? around(own) : { x: phrase.x, y: phrase.y, width: phrase.width, height: phrase.height }) });
  }
  // Titles can have wide gaps between their words.
  for (const line of words) if (fit(target, line.text) >= 96) found.push({ name: line.text, score: 96, x: line.x, y: line.y, width: line.width, height: line.height });
  const places = [];
  for (const match of found.sort((a, b) => b.score - a.score || a.width - b.width)) if (!places.some((place) => together(place, match))) places.push(match);
  for (const place of places) {
    // Whatever way of reading saw something risky here, the question before the click names it.
    const names = [place.name, target, ...all.filter((phrase) => together(phrase, place)).map(({ name }) => name)];
    place.name = names.find((name) => controlRisk({ kind: 'button', name })) ?? place.name;
  }
  // Something that only resembles the target is no clear match while something else does so too.
  return places[0]?.score >= 96 ? places.filter(({ score: value }) => value === places[0].score) : places;
}

// Whether the target is somewhere in these words.
const shows = (words, target) => words.some(({ text }) => sees(text, plain(target))) || sees(words.map(({ text }) => text).join(' '), plain(target));

// What stands there, for reading: every place once, in the way that most ways of reading agree on, from top to bottom.
function listed(words) {
  const letters = (text) => (text.match(/[\p{L}\p{N}]/gu) ?? []).length;
  const good = ({ name, times }) => times * 2 + letters(name) / Math.max(1, name.replace(/\s/g, '').length);
  const kept = [];
  // A single way of reading often sees letters in a pattern, but then hardly any that make sense.
  for (const phrase of phrases(words).filter(({ name, times }) => letters(name) > (times > 1 || /\p{N}/u.test(name) ? 0 : 1) && letters(name) >= name.replace(/\s/g, '').length * 0.7).sort((a, b) => good(b) - good(a)))
    if (!kept.some((other) => together(other, phrase))) kept.push(phrase);
  return kept.sort((a, b) => Math.abs(a.y + a.height / 2 - b.y - b.height / 2) > Math.min(a.height, b.height) / 2 ? a.y - b.y : a.x - b.x)
    .map(({ name, x, y, width, height }) => ({ name, x, y, width, height }));
}

// All of it as one text, to see whether anything has changed.
const textOf = (words) => words.map(({ text }) => plain(text)).sort().join('\n');

module.exports = { textOf, matches, shows, listed, together, plain };
