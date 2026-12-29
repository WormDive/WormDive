// A small neural network without dependencies: dense layers with ReLU between them and plain numbers at the end.
// It is meant for games on this PC, where a decision has to take well under a millisecond.
//
// Weights of a layer lie input by input: the weight from input i to output j is at i * outputs + j. Inputs that are
// zero are skipped, which is most of them when only a few things in a picture move. native/Play.cs adds in the same
// order with the same rounding, so both give exactly the same numbers.

const FORMAT = 'wormdive-net', VERSION = 1;
// A net from somebody else may not take the memory of the PC. The total also has to fit into one message to the helper.
const LIMITS = { layers: 5, inputs: 32 * 32 * 3, hidden: 256, outputs: 32, numbers: 340_000, largest: 10_000 };

// Repeatable chance, so that training and tests can be run again with the same result.
function randomFrom(seed) {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  random.state = () => state;
  return random;
}

function checkSizes(sizes) {
  const whole = (value, most) => Number.isInteger(value) && value >= 1 && value <= most;
  if (!Array.isArray(sizes) || sizes.length < 2 || sizes.length > LIMITS.layers + 1) throw new Error('A net needs between 1 and ' + LIMITS.layers + ' layers.');
  sizes.forEach((size, i) => {
    if (!whole(size, i === 0 ? LIMITS.inputs : i === sizes.length - 1 ? LIMITS.outputs : LIMITS.hidden)) throw new Error('A layer of the net has a size that is not allowed.');
  });
  if (countNumbers(sizes) > LIMITS.numbers) throw new Error('The net is too large.');
  return sizes;
}

const countNumbers = (sizes) => sizes.slice(1).reduce((sum, size, i) => sum + (sizes[i] + 1) * size, 0);

function checkNumbers(values) {
  for (let i = 0; i < values.length; i++) if (!(Math.abs(values[i]) <= LIMITS.largest)) throw new Error('The net contains numbers that are not usable.');
  return values;
}

const encode = (array) => Buffer.from(array.buffer, array.byteOffset, array.byteLength).toString('base64');

// Exactly this many bytes, in the one spelling base64 has for them.
function decode(text, bytes) {
  if (typeof text !== 'string' || text.length !== Math.ceil(bytes / 3) * 4) throw new Error('A part of the file has the wrong length.');
  const data = Buffer.from(text, 'base64');
  if (data.length !== bytes || data.toString('base64') !== text) throw new Error('A part of the file is damaged.');
  return data;
}

function decodeFloats(text, count) {
  const data = decode(text, count * 4), values = new Float32Array(count);
  for (let i = 0; i < count; i++) values[i] = data.readFloatLE(i * 4);
  return checkNumbers(values);
}

function onlyKeys(value, names, what) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('This is not ' + what + '.');
  for (const name of Object.keys(value)) if (!names.includes(name)) throw new Error('This is not ' + what + ': it contains something unknown.');
  return value;
}

class TinyNet {
  constructor(sizes, random = randomFrom(1)) {
    this.sizes = [...checkSizes(sizes)];
    this.layers = this.sizes.slice(1).map((outputs, index) => {
      const inputs = this.sizes[index], last = index === this.sizes.length - 2;
      const weights = new Float32Array(inputs * outputs), biases = new Float32Array(outputs);
      // The end starts small, so that no answer is preferred before anything was learned.
      const range = Math.sqrt(6 / inputs) * (last ? 0.1 : 1);
      if (random) for (let i = 0; i < weights.length; i++) weights[i] = (random() * 2 - 1) * range;
      return { inputs, outputs, weights, biases, values: new Float32Array(outputs) };
    });
  }

  // The answer is the net's own memory. Copy it before the next call if it has to stay.
  forward(input) {
    let from = input;
    for (let n = 0; n < this.layers.length; n++) {
      const { inputs, outputs, weights, biases, values } = this.layers[n];
      values.set(biases);
      for (let i = 0, at = 0; i < inputs; i++, at += outputs) {
        const value = from[i];
        if (value === 0) continue;
        for (let j = 0; j < outputs; j++) values[j] += value * weights[at + j];
      }
      if (n < this.layers.length - 1) for (let j = 0; j < outputs; j++) if (!(values[j] > 0)) values[j] = 0;
      from = values;
    }
    return from;
  }

  copyFrom(other) {
    this.layers.forEach((layer, n) => { layer.weights.set(other.layers[n].weights); layer.biases.set(other.layers[n].biases); });
    return this;
  }

  // Moves a part of the way towards another net.
  follow(other, part) {
    this.layers.forEach((layer, n) => {
      for (const name of ['weights', 'biases']) {
        const mine = layer[name], theirs = other.layers[n][name];
        for (let i = 0; i < mine.length; i++) mine[i] += (theirs[i] - mine[i]) * part;
      }
    });
  }

  clone() { return new TinyNet(this.sizes, null).copyFrom(this); }

  // int8 takes a quarter of the space. Float32 keeps every number exactly.
  toFile({ encoding = 'float32' } = {}) {
    if (!['float32', 'int8'].includes(encoding)) throw new Error('Unknown way to store a net.');
    return {
      format: FORMAT, version: VERSION, sizes: [...this.sizes], encoding,
      layers: this.layers.map(({ weights, biases }) => {
        checkNumbers(weights); checkNumbers(biases);
        if (encoding === 'float32') return { weights: encode(weights), biases: encode(biases) };
        let largest = 0;
        for (const value of weights) largest = Math.max(largest, Math.abs(value));
        const scale = largest / 127 || 1;
        return { weights: encode(Int8Array.from(weights, (value) => Math.round(value / scale))), biases: encode(biases), scale };
      }),
    };
  }

  // Files can come from other people, so everything that is not exactly as expected is turned down.
  static fromFile(file) {
    onlyKeys(file, ['format', 'version', 'sizes', 'encoding', 'layers'], 'a net of WormDive');
    if (file.format !== FORMAT) throw new Error('This is not a net of WormDive.');
    if (file.version !== VERSION) throw new Error('This net was made by a different version of WormDive.');
    if (file.encoding !== 'float32' && file.encoding !== 'int8') throw new Error('The net is stored in an unknown way.');
    checkSizes(file.sizes);
    if (!Array.isArray(file.layers) || file.layers.length !== file.sizes.length - 1) throw new Error('The net does not have the layers it names.');
    const net = new TinyNet(file.sizes, null), small = file.encoding === 'int8';
    net.layers.forEach((layer, n) => {
      const stored = onlyKeys(file.layers[n], small ? ['weights', 'biases', 'scale'] : ['weights', 'biases'], 'a layer of a net');
      layer.biases.set(decodeFloats(stored.biases, layer.outputs));
      if (!small) { layer.weights.set(decodeFloats(stored.weights, layer.weights.length)); return; }
      if (typeof stored.scale !== 'number' || !(stored.scale > 0 && stored.scale <= LIMITS.largest / 127)) throw new Error('A layer of the net has a wrong scale.');
      const data = decode(stored.weights, layer.weights.length);
      for (let i = 0; i < data.length; i++) layer.weights[i] = data.readInt8(i) * stored.scale;
      checkNumbers(layer.weights);
    });
    return net;
  }
}

// Learns with Adam: collect the wishes of a few examples with add(), then change the net once with step().
class Adam {
  constructor(net, { rate = 0.001, first = 0.9, second = 0.999, clip = 10 } = {}) {
    Object.assign(this, { net, rate, first, second, clip, steps: 0, examples: 0 });
    const like = (array) => new Float32Array(array.length);
    this.parts = net.layers.flatMap((layer) => [layer.weights, layer.biases]).map((values) => ({ values, sum: like(values), mean: like(values), square: like(values) }));
    this.wishes = net.layers.map((layer) => like(layer.values));
  }

  // Call right after net.forward(input). wish: how the error grows with each output.
  add(input, wish) {
    const { layers } = this.net;
    this.wishes[layers.length - 1].set(wish);
    for (let n = layers.length - 1; n >= 0; n--) {
      const { inputs, outputs, weights } = layers[n], delta = this.wishes[n];
      const sums = this.parts[n * 2].sum, biasSums = this.parts[n * 2 + 1].sum;
      const from = n ? layers[n - 1].values : input, back = n ? this.wishes[n - 1] : null;
      for (let j = 0; j < outputs; j++) biasSums[j] += delta[j];
      for (let i = 0, at = 0; i < inputs; i++, at += outputs) {
        const value = from[i];
        // Behind a ReLU a zero passes nothing back either.
        if (value === 0) { if (back) back[i] = 0; continue; }
        let total = 0;
        for (let j = 0; j < outputs; j++) { total += weights[at + j] * delta[j]; sums[at + j] += value * delta[j]; }
        if (back) back[i] = total;
      }
    }
    this.examples++;
  }

  step() {
    if (!this.examples) return;
    let length = 0;
    for (const { sum } of this.parts) for (let i = 0; i < sum.length; i++) length += sum[i] * sum[i];
    length = Math.sqrt(length) / this.examples;
    const usable = Number.isFinite(length), scale = (length > this.clip ? this.clip / length : 1) / this.examples;
    this.examples = 0;
    if (!usable) { for (const { sum } of this.parts) sum.fill(0); return; }
    this.steps++;
    const { first, second } = this, evenSquare = 1 / (1 - second ** this.steps), pace = this.rate / (1 - first ** this.steps);
    for (const { values, sum, mean, square } of this.parts) {
      for (let i = 0; i < values.length; i++) {
        const wish = sum[i] * scale;
        sum[i] = 0;
        mean[i] = first * mean[i] + (1 - first) * wish;
        square[i] = second * square[i] + (1 - second) * wish * wish;
        values[i] -= pace * mean[i] / (Math.sqrt(square[i] * evenSquare) + 1e-8);
      }
    }
  }
}

module.exports = { TinyNet, Adam, randomFrom, countNumbers, encode, decode, onlyKeys, LIMITS };
