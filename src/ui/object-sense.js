// Recognizes objects in a picture that a vision model has turned into features, one list of numbers for each small square of it.
// An object is learned from one or a few examples: what tells its squares from all others, and its colors, which the model hardly sees.
(() => {
  const SIDE = 14, DEEP = 384, FLAT = 6, SIZE = DEEP + FLAT, HUES = 13;
  // SURE: from here on something counts as found. EDGE: squares around it that still belong to it. COLORS: how alike the colors have to be.
  const SURE = 0.3, EDGE = 0.18, COLORS = 0.7, SOFT = 0.003, OTHERS = 420, OWN = 160, STORED = 400;

  // pixels: red, green, and blue for each point. deep: the numbers of the model, one row for each square.
  function describe({ pixels, width, height, deep }) {
    const columns = width / SIDE, rows = height / SIDE, squares = columns * rows, data = new Float32Array(squares * SIZE), hues = new Float32Array(squares * HUES);
    for (let square = 0; square < squares; square++) {
      let length = 0;
      for (let i = 0; i < DEEP; i++) length += deep[square * DEEP + i] ** 2;
      length = Math.sqrt(length) || 1;
      for (let i = 0; i < DEEP; i++) data[square * SIZE + i] = deep[square * DEEP + i] / length;
      const sum = [0, 0, 0], squared = [0, 0, 0], left = square % columns * SIDE, top = Math.floor(square / columns) * SIDE;
      for (let y = top; y < top + SIDE; y++) for (let x = left; x < left + SIDE; x++) {
        const at = (y * width + x) * 3, r = pixels[at] / 255, g = pixels[at + 1] / 255, b = pixels[at + 2] / 255, high = Math.max(r, g, b), gap = high - Math.min(r, g, b) + 1e-6;
        [r, g, b].forEach((value, i) => { sum[i] += value; squared[i] += value * value; });
        const hue = 2 * (high === r ? ((g - b) / gap + 6) % 6 : high === g ? (b - r) / gap + 2 : (r - g) / gap + 4), color = Math.max(0, Math.min(1, gap / (high + 0.08) * 1.6 - 0.25)), first = Math.floor(hue) % 12, part = hue - Math.floor(hue);
        hues[square * HUES + first] += color * (1 - part);
        hues[square * HUES + (first + 1) % 12] += color * part;
        hues[square * HUES + 12] += 1 - color;
      }
      const points = SIDE * SIDE;
      for (let i = 0; i < 3; i++) {
        const mean = sum[i] / points;
        data[square * SIZE + DEEP + i] = 0.3 * mean;
        data[square * SIZE + DEEP + 3 + i] = 0.3 * Math.sqrt(Math.max(0, squared[i] / points - mean * mean));
      }
    }
    return { columns, rows, data, hues };
  }

  const row = (data, index) => data.subarray(index * SIZE, (index + 1) * SIZE);
  const alike = (a, b) => { let sum = 0; for (let i = 0; i < DEEP; i++) sum += a[i] * b[i]; return sum; };

  // How the colors of some squares are spread.
  function colorsOf({ hues }, squares) {
    const all = new Float32Array(HUES);
    for (const square of squares) for (let i = 0; i < HUES; i++) all[i] += hues[square * HUES + i];
    const sum = all.reduce((a, b) => a + b, 0) || 1;
    return Array.from(all, (value) => Math.round(value / sum * 1e4) / 1e4);
  }

  // Half of it is about all colors with gray, half about the colors alone, as far as there are any.
  function sameColors(a, b) {
    let whole = 0, bright = 0, first = 0, second = 0;
    for (let i = 0; i < HUES; i++) whole += Math.sqrt(a[i] * b[i]);
    for (let i = 0; i < HUES - 1; i++) { first += a[i]; second += b[i]; }
    for (let i = 0; i < HUES - 1; i++) bright += Math.sqrt(a[i] / (first + 1e-6) * b[i] / (second + 1e-6));
    const counts = Math.min(1, Math.max(first, second) / 0.12), share = Math.min(first, second) / Math.max(first, second, 1e-6);
    return (whole + counts * bright * Math.min(1, share * 2 + 0.2) + 1 - counts) / 2;
  }

  // Solves the equations of the best dividing line. The matrix is symmetric, so half of it is enough.
  function solve(matrix, right) {
    const n = right.length, low = matrix, x = right;
    for (let j = 0; j < n; j++) {
      const at = j * n;
      for (let k = 0; k < j; k++) { const value = low[at + k]; if (value) for (let i = j; i < n; i++) low[i * n + j] -= low[i * n + k] * value; }
      const root = Math.sqrt(Math.max(1e-12, low[at + j]));
      for (let i = j; i < n; i++) low[i * n + j] /= root;
    }
    for (let i = 0; i < n; i++) { let sum = x[i]; for (let k = 0; k < i; k++) sum -= low[i * n + k] * x[k]; x[i] = sum / low[i * n + i]; }
    for (let i = n - 1; i >= 0; i--) { let sum = x[i]; for (let k = i + 1; k < n; k++) sum -= low[k * n + i] * x[k]; x[i] = sum / low[i * n + i]; }
    return x;
  }

  function spread(rows, matrix) {
    const mean = new Float64Array(SIZE), n = rows.length;
    for (const values of rows) for (let i = 0; i < SIZE; i++) mean[i] += values[i] / n;
    const off = new Float64Array(SIZE);
    for (const values of rows) {
      for (let i = 0; i < SIZE; i++) off[i] = values[i] - mean[i];
      for (let i = 0; i < SIZE; i++) { const value = off[i] / n / 2, at = i * SIZE; for (let j = 0; j <= i; j++) matrix[at + j] += value * off[j]; }
    }
    return mean;
  }

  // The direction that tells the squares of an object from all others.
  function divide(own, others) {
    const matrix = new Float64Array(SIZE * SIZE), one = spread(own, matrix), two = spread(others, matrix);
    for (let i = 0; i < SIZE; i++) {
      matrix[i * SIZE + i] += SOFT;
      // Half of the distance between both middles is outside of what "spread" saw.
      for (let j = 0; j <= i; j++) matrix[i * SIZE + j] += (one[i] - two[i]) * (one[j] - two[j]) / 4;
    }
    const weights = solve(matrix, Float64Array.from(one, (value, i) => (value - two[i]) / 2));
    let base = 0;
    for (let i = 0; i < SIZE; i++) base -= weights[i] * (one[i] + two[i]) / 2;
    return { weights: Float32Array.from(weights), base };
  }

  function score({ data, columns, rows }, { weights, base }) {
    const all = new Float32Array(columns * rows);
    for (let square = 0; square < all.length; square++) { let sum = base; for (let i = 0, at = square * SIZE; i < SIZE; i++, at++) sum += data[at] * weights[i]; all[square] = sum; }
    return all;
  }

  // The share of each square that lies in a box. Boxes go from 0 to 1 across the picture.
  function covered({ columns, rows }, { left, top, right, bottom }) {
    const all = new Float32Array(columns * rows);
    for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++)
      all[y * columns + x] = Math.max(0, Math.min(right * columns, x + 1) - Math.max(left * columns, x)) * Math.max(0, Math.min(bottom * rows, y + 1) - Math.max(top * rows, y));
    return all;
  }

  const spaced = (list, most) => list.length <= most ? list : Array.from({ length: most }, (_, i) => list[Math.floor(i * list.length / most)]);
  // Small whole numbers take a quarter of the space.
  const pack = (view, squares) => { const all = new Int8Array(squares.length * SIZE); squares.forEach((square, n) => row(view.data, square).forEach((value, i) => { all[n * SIZE + i] = Math.max(-127, Math.min(127, Math.round(value * STORED))); })); return all; };
  const unpack = (all) => Array.from({ length: all.length / SIZE }, (_, n) => Float32Array.from(all.subarray(n * SIZE, (n + 1) * SIZE), (value) => value / STORED));

  // What is kept of one picture: squares of the object, squares of everything else, and the colors.
  // boxes: where it is, all of them. wrong: boxes of things that were taken for it.
  function example(view, boxes, wrong = []) {
    const inside = new Set(), touched = new Set(), bad = new Set();
    for (const box of boxes) {
      const shares = covered(view, box), most = shares.reduce((a, b) => Math.max(a, b), 0), enough = most > 0.6 ? 0.6 : most * 0.99;
      shares.forEach((share, square) => { if (share > 0) touched.add(square); if (share > 0 && share >= enough) inside.add(square); });
    }
    for (const box of wrong) covered(view, box).forEach((share, square) => { if (share > 0.5 && !touched.has(square)) bad.add(square); });
    const others = spaced([...Array(view.columns * view.rows).keys()].filter((square) => !touched.has(square) && !bad.has(square)), OTHERS), own = spaced([...inside], OWN);
    if (boxes.length && !own.length) throw new Error('The box is outside of the picture.');
    let colors = null;
    if (own.length && others.length) {
      const line = divide(own.map((square) => row(view.data, square)), others.map((square) => row(view.data, square))), sure = score(view, line);
      const clear = [...inside].filter((square) => sure[square] > EDGE);
      colors = colorsOf(view, clear.length ? clear : own);
    }
    return { own: pack(view, own), others: pack(view, others), wrong: pack(view, spaced([...bad], OWN)), colors };
  }

  // examples: what example() gave for one object, from one or more pictures.
  function learn(name, examples) {
    let own = examples.flatMap((entry) => unpack(entry.own));
    // Something that was mixed up once counts more than any other square.
    const wrong = examples.flatMap((entry) => unpack(entry.wrong)), others = examples.flatMap((entry) => unpack(entry.others)).concat(...Array(wrong.length ? 6 : 0).fill(wrong));
    if (!own.length || !others.length) throw new Error('WormDive has no example of “' + name + '”.');
    if (own.length > 4) {
      // A box has corners that show the surroundings.
      const near = own.map((square) => others.reduce((best, other) => Math.max(best, alike(square, other)), -1)), limit = Math.max(0.75, near.toSorted((a, b) => a - b)[near.length >> 1]);
      const clear = own.filter((_, i) => near[i] < limit);
      if (clear.length > 1) own = clear;
    }
    return { name, line: divide(own, others), colors: examples.map((entry) => entry.colors).filter(Boolean) };
  }

  // Squares next to each other, also across a corner, form one thing.
  function groups(sure, columns, rows) {
    const seen = new Uint8Array(sure.length), found = [];
    for (let start = 0; start < sure.length; start++) {
      if (seen[start] || sure[start] <= EDGE) continue;
      const group = [], open = [start];
      seen[start] = 1;
      while (open.length) {
        const square = open.pop(), x = square % columns, y = Math.floor(square / columns);
        group.push(square);
        for (let b = Math.max(0, y - 1); b <= Math.min(rows - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(columns - 1, x + 1); a++) {
          const next = b * columns + a;
          if (!seen[next] && sure[next] > EDGE) { seen[next] = 1; open.push(next); }
        }
      }
      found.push(group);
    }
    return found;
  }

  const fit = (thing, known) => Math.max(0, ...known.colors.map((colors) => sameColors(thing.colors, colors)));

  // Where the objects are, the surest first. All known objects compete, so that one is not taken for another. Positions go from 0 to 1 across the picture.
  function find(view, known, wanted = known.map(({ name }) => name)) {
    const { columns, rows } = view, things = [];
    for (const object of known) {
      const sure = score(view, object.line);
      for (const squares of groups(sure, columns, rows)) {
        const best = squares.reduce((most, square) => Math.max(most, sure[square]), 0);
        if (best < SURE) continue;
        let weight = 0, x = 0, y = 0, left = columns, top = rows, right = 0, bottom = 0;
        for (const square of squares) {
          const a = square % columns, b = Math.floor(square / columns), part = sure[square] - EDGE;
          weight += part; x += (a + 0.5) * part; y += (b + 0.5) * part;
          left = Math.min(left, a); top = Math.min(top, b); right = Math.max(right, a + 1); bottom = Math.max(bottom, b + 1);
        }
        const thing = { name: object.name, sure: best, x: x / weight / columns, y: y / weight / rows, left: left / columns, top: top / rows, right: right / columns, bottom: bottom / rows, squares: new Set(squares), colors: colorsOf(view, squares) };
        thing.color = fit(thing, object);
        things.push(thing);
      }
    }
    const objects = new Map(known.map((object) => [object.name, object]));
    const better = (thing, other) => {
      let both = 0;
      for (const square of other.squares) if (thing.squares.has(square)) both++;
      return both > 0.4 * Math.min(thing.squares.size, other.squares.size) && other.sure + 4 * fit(thing, objects.get(other.name)) > thing.sure + 4 * thing.color;
    };
    return things.filter((thing) => wanted.includes(thing.name) && thing.color >= COLORS && !things.some((other) => other.name !== thing.name && better(thing, other)))
      .sort((a, b) => b.sure - a.sure).map(({ squares, colors, color, ...thing }) => thing);
  }

  // The size at which a picture is looked at: its own shape, in whole squares, and about as many of them as asked.
  function sizeFor(width, height, squares) {
    const side = Math.sqrt(width * height / squares), across = Math.max(4, Math.round(width / side)), down = Math.max(4, Math.round(height / side));
    return { width: across * SIDE, height: down * SIDE };
  }

  const sense = { describe, example, learn, find, sizeFor, SIDE, DEEP };
  if (typeof module !== 'undefined') module.exports = sense; else window.wormdiveSense = sense;
})();
