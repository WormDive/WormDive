const { linesOf } = require('./round-words.cjs');
const { folded, nearly } = require('./name-tags.cjs');

// Tells when a window does not show the game any more, without knowing any word on it. After a match comes a page with rewards, a table, or only a button,
// and it can be in any language. While a game is played, the same few lines stand there again and again. On another page those are gone and many
// new ones have come. What somebody writes, who hit whom, and a combo are a few new lines beside the ones that stay.

// MANY: new lines that make another page. CROWD: when the lines that always stand there say nothing. LOOKS: looks at the play before anything is said.
// LARGER: how many more lines than the play a page has. Without that, a fight that begins after a lobby would look like the end of one.
// ODD: looks in a row that fit neither. Then the play itself looks different from now on.
const MANY = 5, CROWD = 8, LOOKS = 3, LARGER = 1.5, ODD = 4, KEPT = 120;
// Letters that a reader of pictures sees in a pattern are mostly no word.
const isWord = (line) => /\p{L}{3}/u.test(line) || /[\p{Script=Han}\p{Script=Hangul}\p{Script=Katakana}\p{Script=Hiragana}]{2}/u.test(line);
const same = (a, b) => a.text === b.text || a.signs.length > 4 && nearly(a, b);

class StillPlaying {
  constructor() { this.forget(); }

  forget() { Object.assign(this, { known: [], looks: 0, size: 0, noise: 0, odd: 0, ready: false, by: null }); }

  // A new round. What stands there is checked once before anything is said about it.
  again() { Object.assign(this, { odd: 0, ready: false, by: null }); }

  // names: of the figures. Those also stand in the table at the end, so they say nothing.
  compare(text, names = []) {
    const lines = linesOf(text).filter(isWord).map((line) => ({ text: line, ...folded(line) })), called = names.map((name) => folded(name).signs.join('')).filter(Boolean);
    const always = this.known.filter((one) => one.looks * 2 > this.looks && !called.some((name) => one.signs.join('').includes(name)));
    return { lines, fresh: lines.filter((line) => !this.known.some((one) => same(one, line))).length, always: always.length, kept: always.filter((one) => lines.some((line) => same(one, line))).length };
  }

  learn({ lines, fresh }) {
    const first = !this.looks++;
    for (const line of lines) { const had = this.known.find((one) => same(one, line)); if (had) had.looks++; else this.known.push({ ...line, looks: 1 }); }
    this.size = first ? lines.length : this.size + 0.25 * (lines.length - this.size);
    if (!first) this.noise += 0.25 * (fresh - this.noise);
    // Older looks fade, so that a new level with other words is known after a while.
    if (this.looks >= 16) { this.looks /= 2; for (const one of this.known) one.looks /= 2; }
    if (this.known.length > KEPT) this.known = this.known.sort((a, b) => b.looks - a.looks).slice(0, KEPT);
  }

  // Whether this look shows another page. plays: it is played right now as far as anybody can tell. lostOwn: the name over the own figure is gone.
  isOther(text, { plays = true, lostOwn = false, names } = {}) {
    const seen = this.compare(text, names), { lines, fresh, always, kept } = seen, usual = this.noise * 2;
    const gone = always > 1 ? kept * 3 <= always : !kept && fresh >= CROWD + usual, other = fresh >= MANY + usual && (gone || lostOwn && fresh >= CROWD + usual);
    if (other && this.ready && this.looks >= LOOKS && lines.length >= this.size * LARGER) { this.odd = 0; this.by = gone && always > 1 ? 'gone' : 'new'; return true; }
    if (!this.looks || !other && !(always > 1 && gone)) { this.odd = 0; this.ready = true; if (plays) this.learn(seen); }
    else if (++this.odd >= ODD && plays) { this.forget(); this.learn(seen); this.ready = true; }
    return false;
  }

  // Whether it is still another page, once that was found out. A page with fewer words may follow the first one.
  staysOther(text, { names } = {}) {
    const { fresh, always, kept } = this.compare(text, names);
    return this.by === 'gone' ? kept * 3 <= always : fresh >= MANY;
  }
}

module.exports = { StillPlaying };
