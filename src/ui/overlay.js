const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
let marks = [];

// Like a highlighter pen over the words, or a line around a thing. A question gets both.
function highlight({ shape, color }, area) {
  const edge = shape === 'marker' ? 2 : 5;
  const left = area.x * innerWidth / 1000 - edge, top = area.y * innerHeight / 1000 - edge;
  const width = (area.toX - area.x) * innerWidth / 1000 + 2 * edge, height = (area.toY - area.y) * innerHeight / 1000 + 2 * edge;
  const ink = color ?? '#ffd84a';
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left, top, width, height, shape === 'marker' ? 3 : 7);
  if (shape !== 'box') {
    ctx.shadowBlur = 0;
    ctx.globalAlpha = shape === 'marker' ? .42 : .26;
    ctx.fillStyle = ink;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  if (shape !== 'marker') {
    // A dark edge keeps the line visible on bright pages too.
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#10191a99';
    ctx.lineWidth = 5.5;
    ctx.stroke();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  ctx.restore();
}

function draw() {
  const density = window.devicePixelRatio;
  canvas.width = Math.round(innerWidth * density);
  canvas.height = Math.round(innerHeight * density);
  ctx.scale(density, density);
  ctx.lineWidth = 3.5;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  for (const mark of marks) {
    const x = mark.x * innerWidth / 1000;
    const y = mark.y * innerHeight / 1000;
    const toX = (mark.toX ?? Math.min(1000, mark.x + 45)) * innerWidth / 1000;
    const toY = (mark.toY ?? Math.min(1000, mark.y + 45)) * innerHeight / 1000;
    ctx.strokeStyle = mark.color ?? '#d3f17a';
    ctx.fillStyle = ctx.strokeStyle;
    ctx.shadowColor = '#10191a';
    ctx.shadowBlur = 6;
    ctx.beginPath();
    if (mark.shape === 'circle') {
      ctx.ellipse(x, y, Math.max(4, Math.abs(toX - x)), Math.max(4, Math.abs(toY - y)), 0, 0, 2 * Math.PI);
      ctx.stroke();
    } else if (['box', 'marker', 'ask'].includes(mark.shape)) {
      for (const area of mark.areas ?? [{ x: mark.x, y: mark.y, toX: mark.toX ?? mark.x + 45, toY: mark.toY ?? mark.y + 45 }]) highlight(mark, area);
    } else if (mark.shape === 'stroke') {
      mark.points.forEach((point, index) => ctx[index ? 'lineTo' : 'moveTo'](
        point.x * innerWidth / 1000, point.y * innerHeight / 1000,
      ));
      ctx.stroke();
    } else if (mark.shape === 'pointer') {
      ctx.moveTo(x, y);
      ctx.lineTo(x + 4, y + 26);
      ctx.lineTo(x + 11, y + 17);
      ctx.lineTo(x + 22, y + 14);
      ctx.closePath();
      ctx.fill();
    }
    if (mark.text) {
      ctx.font = '600 15px "Segoe UI", sans-serif';
      const width = Math.min(innerWidth - 18, Math.min(390, ctx.measureText(mark.text).width + 24));
      // A note goes under what it is about, or above it at the bottom of the screen, and never on top of it.
      const left = Math.max(8, Math.min(innerWidth - width - 8, mark.areas ? x : x + 15));
      const top = !mark.areas ? Math.min(innerHeight - 46, y + 17) : toY + 42 < innerHeight ? toY + 9 : Math.max(8, y - 42);
      ctx.fillStyle = mark.background ?? '#172127';
      ctx.beginPath();
      ctx.roundRect(left, top, width, 33, 7);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = mark.color ?? '#eef5dc';
      ctx.fillText(mark.text, left + 12, top + 22, width - 24);
    }
  }
}
window.addEventListener('resize', draw);
const glow = document.querySelector('#glow'), cursor = document.querySelector('#cursor');
function show(view) {
  const { body } = document;
  body.style.setProperty('--glow', view.color);
  body.dataset.strength = view.strength;
  body.classList.toggle('theirs', view.theirs);
  glow.classList.toggle('on', view.glow);
  cursor.classList.toggle('on', view.cursor);
  trailing = view.trail && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  trailStrength = { slight: .38, medium: .55, strong: .8 }[view.strength];
  // Drawing the marks again costs time on large screens, so only when they changed.
  if (JSON.stringify(marks) === JSON.stringify(view.marks)) return;
  marks = view.marks;
  draw();
}
window.wormdive.on('marks', show);

// A short tail behind the moving cursor. It only draws while something moves, and only clears the part it drew on.
const LIFE = 260;
const trail = document.querySelector('#trail'), pen = trail.getContext('2d');
let trailing = false, trailStrength, points = [], drawn = null, waiting = false;
function drawTrail() {
  waiting = false;
  if (drawn) pen.clearRect(...drawn);
  drawn = null;
  const now = performance.now();
  points = trailing ? points.filter(({ at }) => now - at < LIFE) : [];
  if (!points.length) return;
  // The same color as the glow, also while that fades from one to the other.
  pen.strokeStyle = getComputedStyle(cursor).color;
  pen.lineCap = 'butt';
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1], to = points[index], left = 1 - (now - to.at) / LIFE;
    pen.globalAlpha = left * left * trailStrength;
    pen.lineWidth = 2 + 8 * left;
    pen.beginPath();
    pen.moveTo(from.x, from.y);
    pen.lineTo(to.x, to.y);
    pen.stroke();
  }
  const xs = points.map(({ x }) => x), ys = points.map(({ y }) => y), x = Math.min(...xs) - 12, y = Math.min(...ys) - 12;
  drawn = [x, y, Math.max(...xs) - x + 12, Math.max(...ys) - y + 12];
  waiting = true;
  requestAnimationFrame(drawTrail);
}
function fitTrail() { trail.width = innerWidth; trail.height = innerHeight; drawn = null; }
window.addEventListener('resize', fitTrail);
fitTrail();
window.wormdive.on('cursor', ({ x, y }) => {
  cursor.style.transform = 'translate(' + x + 'px, ' + y + 'px)';
  if (!trailing) return;
  points.push({ x, y, at: performance.now() });
  if (!waiting) { waiting = true; requestAnimationFrame(drawTrail); }
});
window.wormdive.call('marks').then(show);

