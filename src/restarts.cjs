const { linesOf: wordsOf, refused, harms } = require('./round-words.cjs');

// How the next round begins in a game, step by step: what was pressed or clicked, and which words stood there at that moment. It is learned from
// the user or from the AI, once. Then the same screen gets the same answer without either of them.
const MOST = 8;
const wordsIn = (lines) => wordsOf(lines.map(({ text }) => text).join('\n'));
const same = (a, b) => !a.length && !b.length || a.filter((word) => b.includes(word)).length >= Math.max(1, Math.min(a.length, b.length) * 0.5);
// Going on after a pause is for the user to decide, and nothing that costs something or leaves the game is ever learned.
const paused = (words) => words.some((word) => /\b(?:paused?|pausiert|pausado|pausa)\b|^(?:resume|fortsetzen|reanudar)(?!\p{L})/u.test(word));

const under = (lines, { x, y }) => lines.find(({ box }) => box && x >= box.x * 1000 - 12 && x <= (box.x + box.width) * 1000 + 12 && y >= box.y * 1000 - 12 && y <= (box.y + box.height) * 1000 + 12);

class Restarts {
  constructor(steps = []) { this.steps = Array.isArray(steps) ? steps.filter((one) => Array.isArray(one?.words) && (one.way?.keys || one.way?.click)) : []; }

  // One input that somebody made on a screen with these lines. Null when it must not be repeated.
  step(lines, way) {
    const words = wordsIn(lines), line = way.click && under(lines, way.click), word = line ? wordsOf(line.text)[0] ?? line.text.toLowerCase() : null;
    if (paused(words) || word && harms(line.text) || refused(lines, way)) return null;
    return { words, way, ...(word && { word }) };
  }

  // The round did begin after these.
  learn(steps) {
    for (const one of steps.filter(Boolean)) this.steps = [one, ...this.steps.filter(({ words }) => !same(words, one.words))].slice(0, MOST);
  }

  // What to do on this screen, or null. A button is found again by its word, wherever it is now.
  // named: only when it has a word. A bare place can be another button on a screen that looks almost the same.
  for(lines, named) {
    const words = wordsIn(lines);
    if (paused(words)) return null;
    const known = this.steps.find((one) => same(one.words, words));
    if (!known) return null;
    const line = known.word && lines.find(({ text, box }) => box && (wordsOf(text)[0] ?? text.toLowerCase()) === known.word);
    if (named && known.way.click && !line) return null;
    const way = line ? { click: { x: Math.round((line.box.x + line.box.width / 2) * 1000), y: Math.round((line.box.y + line.box.height / 2) * 1000) } } : known.way;
    // It may say something else there by now, or have been learned before this was looked at.
    return refused(lines, way) ? null : way;
  }

  // What it began was something else. Somebody has to show it again.
  wrong(way) { this.steps = this.steps.filter((one) => JSON.stringify(one.way) !== JSON.stringify(way)); }

  forget(lines) { const words = wordsIn(lines); this.steps = this.steps.filter((one) => !same(one.words, words)); }
}

// Whether the picture moves. a and b: small gray pictures.
function moves(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let changed = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 10) changed++;
  return changed > a.length * 0.004;
}

module.exports = { Restarts, moves, paused, wordsIn };
