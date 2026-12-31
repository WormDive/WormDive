// Where the bar is. Somebody can drag it by its logo to any place on any display.
// The place is kept as a share of the room there, so it still fits after the resolution or the scale changes.
const EDGE = 12, NEAR = 4, REST = 56;

const between = (value, least, most) => Math.round(Math.max(least, Math.min(Math.max(least, most), value)));
const share = (value, from, room) => room > 0 ? Math.max(0, Math.min(1, (value - from) / room)) : 0;

// The spot for a bar whose left upper corner was dragged to x, y. work: the area without the taskbar.
const spotOf = ({ x, y, width }, { id, workArea: work }) => ({
  display: String(id), x: share(x, work.x + NEAR, work.width - width - 2 * NEAR), y: share(y, work.y + NEAR, work.height - REST - 2 * NEAR),
});

// Where it goes. side: left, center, or right at the top, while it was not dragged. It opens downward, and moves up when there is no room below.
function placeBar({ spot, side, width, height, work }) {
  const x = spot ? work.x + NEAR + spot.x * (work.width - width - 2 * NEAR)
    : side === 'left' ? work.x + EDGE : side === 'right' ? work.x + work.width - width - EDGE : work.x + Math.floor((work.width - width) / 2);
  const y = spot ? work.y + NEAR + spot.y * (work.height - REST - 2 * NEAR) : work.y + EDGE;
  return { x: between(x, work.x, work.x + work.width - width), y: between(y, work.y, work.y + work.height - height - (spot ? NEAR : 0)), width, height };
}

// The reply goes under the bar, or above it where there is more room, and never over the edge of the screen.
function besideBar(bar, { width, height }, work, gap = 6) {
  const under = bar.y + bar.height + gap, over = bar.y - gap - height;
  return { x: between(bar.x + Math.floor((bar.width - width) / 2), work.x + NEAR, work.x + work.width - width - NEAR),
    y: under + height <= work.y + work.height - NEAR || over < work.y ? under : over };
}

const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

module.exports = { spotOf, placeBar, besideBar, overlap };
