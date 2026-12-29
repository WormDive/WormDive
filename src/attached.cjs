const fs = require('node:fs');
const path = require('node:path');
const { z } = require('zod');

// Pictures the user puts into the text box. The AI gets a smaller copy. The original is kept as a file until WormDive starts
// again, so that it can also be opened, uploaded, or sent.
const KINDS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp' };
const MOST = 4;
const bytes = (most) => z.instanceof(Uint8Array).refine(({ length }) => length > 0 && length <= most, 'That picture is too large.');
const pictures = z.array(z.strictObject({ name: z.string().max(200), type: z.enum(Object.keys(KINDS)), file: bytes(40e6), small: bytes(5e6), mime: z.enum(['image/png', 'image/jpeg']) })).max(MOST).optional();
const REFERS = /\b(?:it|its|that|this|these|those|them|they|one|both|same|picture|pic|image|photo|screenshot|drawing|again)\b/i;

class Attached {
  constructor(folder) {
    this.folder = folder;
    this.last = null;
    try { fs.rmSync(folder, { recursive: true, force: true }); } catch { /* A file is still open somewhere. */ }
  }

  keep(list) {
    fs.mkdirSync(this.folder, { recursive: true });
    return list.map(({ name, type, file, small, mime }, index) => {
      // Windows reads some names as devices, and a name from another program can hold a path.
      const base = path.parse(name.replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ').trim()).name.slice(0, 60).trim() || 'Picture';
      const place = path.join(this.folder, Date.now() + '-' + (index + 1) + ' ' + base + '.' + KINDS[type]);
      fs.writeFileSync(place, file);
      return { name: base, file: place, image: Buffer.from(small).toString('base64'), mime };
    });
  }

  // "Now make it blue" shortly after is still about the same pictures.
  later(text, now = Date.now()) { return this.last && now - this.last.at < 600_000 && REFERS.test(text) ? this.last.pictures : undefined; }
}

const about = (list) => 'The user put ' + (list.length === 1 ? 'a picture' : list.length + ' pictures') + ' into this request: ' + list.map(({ name, file }) => '“' + name + '”, saved as ' + file).join('; ') +
  '. ' + (list.length === 1 ? 'It comes' : 'They come') + ' first. A picture after that is the screen. If only words are wanted, answer without using the desktop. Use the file when the picture itself has to be opened, uploaded, or sent.';

module.exports = { Attached, pictures, about, MOST };
