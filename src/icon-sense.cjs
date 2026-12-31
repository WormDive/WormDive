const fs = require('node:fs');
const path = require('node:path');
const { look, SIDE } = require('./icon-look.js');

// Says what an icon shows, such as a gear or a crossed-out microphone, on this PC. The model is small and was trained for WormDive
// from free icon sets (training/icons). It is a row of 3 × 3 convolutions, an average, and one sum for each kind of icon.
class IconSense {
  constructor(folder = path.join(__dirname, 'icon-model')) {
    const { labels, layers, scale } = JSON.parse(fs.readFileSync(path.join(folder, 'model.json'), 'utf8')), data = fs.readFileSync(path.join(folder, 'model.bin'));
    let at = 0;
    // Each output has its own scale, kept before its numbers.
    const floats = (count) => { const out = new Float32Array(count); for (let i = 0; i < count; i++, at += 4) out[i] = data.readFloatLE(at); return out; };
    this.labels = labels;
    this.scale = scale ?? 1;
    this.layers = layers.map(({ from, to, step, side }) => {
      const scales = floats(to), bias = floats(to), weights = new Float32Array(side * side * from * to);
      for (let i = 0; i < weights.length; i++) weights[i] = data.readInt8(at++) * scales[i % to];
      return { from, to, step, side, weights, bias };
    });
  }

  // view: from look(). The likeliest kinds with how sure that is, from 0 to 1.
  guess(view, most = 3) {
    let size = SIDE, now = new Float32Array(SIDE * SIDE);
    for (let i = 0; i < now.length; i++) now[i] = view[i] / 255;
    for (const { from, to, step, side, weights, bias } of this.layers.slice(0, -1)) {
      const wide = Math.ceil(size / step), next = new Float32Array(wide * wide * to), before = Math.floor(Math.max(0, (wide - 1) * step + side - size) / 2);
      for (let y = 0; y < wide; y++) for (let x = 0; x < wide; x++) {
        const out = (y * wide + x) * to;
        for (let f = 0; f < to; f++) next[out + f] = bias[f];
        for (let v = 0; v < side; v++) {
          const row = y * step + v - before;
          if (row < 0 || row >= size) continue;
          for (let u = 0; u < side; u++) {
            const column = x * step + u - before;
            if (column < 0 || column >= size) continue;
            const source = (row * size + column) * from, start = (v * side + u) * from * to;
            for (let c = 0; c < from; c++) {
              const value = now[source + c];
              // About half of the values are 0.
              if (value !== 0) for (let f = 0, w = start + c * to; f < to; f++, w++) next[out + f] += value * weights[w];
            }
          }
        }
        for (let f = 0; f < to; f++) if (next[out + f] < 0) next[out + f] = 0;
      }
      now = next;
      size = wide;
    }
    const { from, to, weights, bias } = this.layers.at(-1), sums = Float32Array.from(bias);
    for (let c = 0; c < from; c++) {
      let sum = 0;
      for (let i = c; i < now.length; i += from) sum += now[i];
      sum /= size * size;
      for (let f = 0; f < to; f++) sums[f] += sum * weights[c * to + f];
    }
    let top = -Infinity, total = 0;
    for (const sum of sums) if (sum > top) top = sum;
    for (let i = 0; i < to; i++) total += sums[i] = Math.exp((sums[i] - top) * this.scale);
    return [...sums].map((sum, i) => ({ label: this.labels[i], sure: sum / total })).sort((a, b) => b.sure - a.sure).slice(0, most);
  }

  // points: red, green, and blue of every point. { view, solid, guesses }, or null when there is nothing.
  see(points, width, height) {
    const seen = look(points, width, height);
    return seen && { ...seen, guesses: seen.view ? this.guess(seen.view) : [] };
  }
}

module.exports = { IconSense };
