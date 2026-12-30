const { readFileSync } = require('node:fs');
const path = require('node:path');

// Which words mean similar things: a list of word parts, and for each a direction in a space where related words lie close
// together. A text is the average of its parts. That takes well under a millisecond and needs no internet.
const SIZE = 256;

class WordSense {
  constructor(folder) {
    this.names = new Map(readFileSync(path.join(folder, 'words.txt'), 'utf8').split('\n').filter(Boolean).map((word, i) => [word, i]));
    const data = readFileSync(path.join(folder, 'words.bin')), count = this.names.size;
    if (data.length !== count * (SIZE + 4)) throw new Error('The word list and its numbers do not belong together.');
    this.sizes = new Float32Array(count);
    for (let i = 0; i < count; i++) this.sizes[i] = data.readFloatLE(i * 4);
    this.rows = new Int8Array(data.buffer, data.byteOffset + count * 4, count * SIZE);
  }

  // Words that are not in the list are put together from parts that are.
  parts(text) {
    const found = [];
    for (const [word] of String(text).toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '').replace(/[’‘]/g, "'").matchAll(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu)) {
      const own = [];
      for (let from = 0; from < word.length;) {
        let to = word.length, id;
        while (to > from && (id = this.names.get((from ? '##' : '') + word.slice(from, to))) === undefined) to--;
        if (to === from) { own.length = 0; break; }
        own.push(id);
        from = to;
      }
      found.push(...own);
    }
    return found;
  }

  // Null when none of the words is known.
  of(text) {
    const { of, size } = this.measure(text);
    return size ? of : null;
  }

  // The direction, and how much it weighs: a rare word weighs more than one that is in every sentence.
  measure(text) {
    const parts = this.parts(text), of = new Float32Array(SIZE);
    for (const id of parts) for (let i = 0, at = id * SIZE, size = this.sizes[id]; i < SIZE; i++) of[i] += this.rows[at + i] * size;
    let size = 0;
    for (let i = 0; i < SIZE; i++) size += of[i] * of[i];
    size = Math.sqrt(size);
    if (size) for (let i = 0; i < SIZE; i++) of[i] /= size;
    return { of, size };
  }
}

// 1 is the same meaning, 0 is unrelated.
function likeness(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

// The numbers as they are published, in a quarter of the room.
function shrink(floats, count) {
  const data = Buffer.alloc(count * (SIZE + 4));
  for (let row = 0; row < count; row++) {
    const values = floats.subarray(row * SIZE, (row + 1) * SIZE), size = values.reduce((most, value) => Math.max(most, Math.abs(value)), 0) / 127;
    data.writeFloatLE(size, row * 4);
    for (let i = 0; i < SIZE; i++) data.writeInt8(size ? Math.round(values[i] / size) : 0, count * 4 + row * SIZE + i);
  }
  return data;
}

module.exports = { WordSense, likeness, shrink };
