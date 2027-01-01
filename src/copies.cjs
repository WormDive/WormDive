// The last texts that were copied. They stay in memory only, and what a password manager marks as private is left out.
const KEPT = 20, LONGEST = 20_000;

class Copies {
  // count: a number that Windows changes with every copy. read: the text. secret: whether it is marked as private.
  constructor({ count, read, secret, write, every = 1000 }) { Object.assign(this, { count, read, secret, write, every, items: [] }); }

  start() { this.timer = setInterval(() => this.look(), this.every); this.look(); }

  async look() {
    if (this.busy) return;
    this.busy = true;
    try {
      const count = await this.count();
      if (count === this.seen) return;
      const text = await this.secret() ? '' : await this.read();
      this.seen = count;
      if (!text.trim() || text.length > LONGEST) return;
      this.items = [text, ...this.items.filter((item) => item !== text)].slice(0, KEPT);
    } catch { /* Another app has the clipboard open. The next look gets it. */ }
    finally { this.busy = false; }
  }

  // back: 1 is the copy before the one on the clipboard now.
  async use(back) {
    await this.look();
    const now = await this.read(), before = this.items.filter((item) => item !== now), text = before[back - 1];
    if (!text) throw new Error('No older copy is known. WormDive remembers text copied since it started.');
    await this.write(text);
  }

  list() {
    if (!this.items.length) return 'I have not seen you copy any text since I started.';
    return 'You copied: ' + this.items.slice(0, 5).map((item, index) => (index + 1) + '. ' + (item.trim().length > 120 ? item.trim().slice(0, 120) + '…' : item.trim())).join('\n') + (this.items.length > 5 ? '\nand ' + (this.items.length - 5) + ' more before that.' : '');
  }

  dispose() { clearInterval(this.timer); this.items = []; }
}

module.exports = { Copies };
