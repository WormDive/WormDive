// What an icon looks like, apart from its size, its colors, and the button around it. The recognizer was trained on exactly this view,
// so a change here needs a new training (training/icons).
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.iconLook = make(); })(globalThis, () => {
  const SIDE = 32, EDGE = 2, FAINT = 26;

  // The color that most of these points have, as the average of the fullest group.
  function common(points, each) {
    const groups = new Map();
    each((at) => {
      const r = points[at], g = points[at + 1], b = points[at + 2], key = (r >> 4) << 8 | (g >> 4) << 4 | b >> 4;
      let group = groups.get(key);
      if (!group) groups.set(key, group = [0, 0, 0, 0]);
      group[0]++; group[1] += r; group[2] += g; group[3] += b;
    });
    let best = null;
    for (const group of groups.values()) if (!best || group[0] > best[0]) best = group;
    return best && { color: [best[1] / best[0], best[2] / best[0], best[3] / best[0]], count: best[0] };
  }

  const apart = (points, at, [r, g, b]) => Math.max(Math.abs(points[at] - r), Math.abs(points[at + 1] - g), Math.abs(points[at + 2] - b));

  // How much each point stands out from the color behind it, from 0 to 1, and where. Null when nothing does.
  function ink(points, width, height, behind, inside) {
    const out = new Float32Array(width * height);
    let most = 0;
    for (let i = 0; i < out.length; i++) if (!inside || inside[i]) { out[i] = apart(points, i * 3, behind); if (out[i] > most) most = out[i]; }
    if (most < FAINT) return null;
    let left = width, top = height, right = -1, bottom = -1, sum = 0;
    for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
      out[i] = Math.min(1, out[i] / most * 1.1);
      if (out[i] < 0.12) { out[i] = 0; continue; }
      sum += out[i];
      if (out[i] < 0.3) continue;
      if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y;
    }
    if (right < left) return null;
    return { out, left, top, width: right - left + 1, height: bottom - top + 1, share: sum / ((right - left + 1) * (bottom - top + 1)) };
  }

  // points: red, green, and blue of every point. Gives { view, box, color } or null for an empty place.
  // view: SIDE × SIDE numbers from 0 to 255. box: where the icon is in it. solid: one color fills the whole place.
  function look(points, width, height) {
    if (width < 5 || height < 5) return null;
    const edge = common(points, (add) => {
      for (let x = 0; x < width; x++) { add(x * 3); add(((height - 1) * width + x) * 3); }
      for (let y = 1; y < height - 1; y++) { add(y * width * 3); add((y * width + width - 1) * 3); }
    });
    let found = ink(points, width, height, edge.color);
    if (!found) return { view: null, solid: edge.color, box: { x: 0, y: 0, width, height } };
    let solid = null;
    // A round or square button in its own color, with the icon inside.
    if (found.share > 0.55 && found.width >= 10 && found.height >= 10) {
      const inside = new Uint8Array(width * height);
      for (let i = 0; i < inside.length; i++) inside[i] = 1;
      const queue = [], leave = (x, y) => { const i = y * width + x; if (x >= 0 && y >= 0 && x < width && y < height && inside[i] && found.out[i] < 0.5) { inside[i] = 0; queue.push(x, y); } };
      for (let x = 0; x < width; x++) { leave(x, 0); leave(x, height - 1); }
      for (let y = 0; y < height; y++) { leave(0, y); leave(width - 1, y); }
      while (queue.length) { const y = queue.pop(), x = queue.pop(); leave(x + 1, y); leave(x - 1, y); leave(x, y + 1); leave(x, y - 1); }
      // Its rim is a mix of both colors.
      const core = new Uint8Array(inside);
      let size = 0;
      for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
        if (!inside[i]) continue;
        for (let dy = -1; dy <= 1 && core[i]; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= width || ny >= height || !inside[ny * width + nx]) { core[i] = 0; break; } }
        size += core[i];
      }
      const fill = size > 40 && common(points, (add) => { for (let i = 0; i < core.length; i++) if (core[i]) add(i * 3); });
      if (fill && fill.count > size * 0.35) {
        const inner = ink(points, width, height, fill.color, core);
        if (!inner) solid = fill.color;
        else if (inner.width >= 5 && inner.height >= 5 && inner.share < 0.9 && inner.width * inner.height > found.width * found.height * 0.06) found = inner;
      }
    }
    const { out, left, top } = found, long = Math.max(found.width, found.height), room = SIDE - EDGE * 2, step = long / room, view = new Uint8Array(SIDE * SIDE);
    const fromX = left + found.width / 2 - SIDE / 2 * step, fromY = top + found.height / 2 - SIDE / 2 * step, parts = Math.max(2, Math.ceil(step * 2));
    const point = (x, y) => x < 0 || y < 0 || x >= width || y >= height ? 0 : out[y * width + x];
    for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
      let sum = 0;
      for (let v = 0; v < parts; v++) for (let u = 0; u < parts; u++) {
        const px = fromX + (x + (u + 0.5) / parts) * step - 0.5, py = fromY + (y + (v + 0.5) / parts) * step - 0.5, x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
        sum += (point(x0, y0) * (1 - fx) + point(x0 + 1, y0) * fx) * (1 - fy) + (point(x0, y0 + 1) * (1 - fx) + point(x0 + 1, y0 + 1) * fx) * fy;
      }
      view[y * SIDE + x] = Math.round(sum / parts / parts * 255);
    }
    return { view, solid, box: { x: left, y: top, width: found.width, height: found.height } };
  }

  return { look, SIDE };
});
