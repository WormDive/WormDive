const { z } = require('zod');
const { desktopTools } = require('./protocol.cjs');

// What was done by position on the screen, written down so that it can be done again when things have moved.
// A named control is found by its name, a place without one by a small picture of it, and a canvas by its part of the window.
const share = z.number().min(-0.2).max(1.2);
const picture = z.strictObject({ width: z.number().int().min(4).max(64), height: z.number().int().min(4).max(64), step: z.number().int().min(1).max(8), x: z.number().int().min(0).max(512), y: z.number().int().min(0).max(512), data: z.string().max(20_000) });
const size = { width: z.number().int().min(20).max(20_000), height: z.number().int().min(20).max(20_000) };
const coordinates = { x: share.optional(), y: share.optional(), toX: share.optional(), toY: share.optional() };
const drawing = desktopTools.draw_picture.schema.omit({ frameId: true, reply: true, more: true, area: true, palette: true, fix: true }).required({ shapes: true, width: true, height: true });
const box = z.strictObject({ x: share, y: share, toX: share, toY: share });
const HAND = z.strictObject({
  do: z.literal('hand'), action: z.enum(['click', 'drag', 'scroll', 'draw', 'picture', 'open']),
  target: z.string().min(1).max(500).optional(), ...coordinates, look: picture.optional(), window: z.strictObject(size).optional(),
  button: z.enum(['left', 'right', 'middle']).optional(), count: z.number().int().min(1).max(2).optional(),
  vertical: z.number().int().min(-20).max(20).optional(), horizontal: z.number().int().min(-20).max(20).optional(),
  strokes: z.array(z.array(z.tuple([share, share])).min(1).max(2000)).min(1).max(60).optional(),
  picture: drawing.extend({ area: box, palette: box.optional() }).optional(),
});
// These hold other things. Their name says nothing about the place in them.
const PLACES = new Set(['document', 'window', 'pane', 'group', 'custom', 'image', 'title bar']);
// Longer drawings are not worth keeping.
const ROOM = 60_000;
const round = (value) => Math.round(value * 10_000) / 10_000;

// Between 0 to 1000 across the screen and a share of the window.
const scale = (bounds, area) => ({
  in: ({ x, y }) => ({ x: round((bounds.x + x * (bounds.width - 1) / 1000 - area.x) / area.width), y: round((bounds.y + y * (bounds.height - 1) / 1000 - area.y) / area.height) }),
  out: ({ x, y }) => ({ x: Math.round((area.x + x * area.width - bounds.x) * 1000 / (bounds.width - 1)), y: Math.round((area.y + y * area.height - bounds.y) * 1000 / (bounds.height - 1)) }),
});
const corners = (both, area) => { const a = both({ x: area.x, y: area.y }), b = both({ x: area.toX, y: area.toY }); return { x: a.x, y: a.y, toX: b.x, toY: b.y }; };

class ByHand {
  constructor(native, display) { this.native = native; this.display = display; }

  async area(handle) {
    const window = (await this.native.request('findWindows', { query: '' })).find((entry) => entry.handle === handle);
    if (!window?.area?.width) throw new Error('The window closed.');
    return window.area;
  }

  // Before the input, because a click can change what is there. Null when it cannot be written down.
  async before(frame, name, action) {
    try {
      if (action.type === 'type') return { do: 'type', text: action.text };
      if (action.type === 'press') return { do: 'press', keys: action.keys };
      const area = await this.area(frame.foreground), { in: part } = scale(frame.bounds, area), window = { width: area.width, height: area.height };
      const start = action.x === undefined ? {} : part(action);
      if (action.type === 'scroll') return { do: 'hand', action: 'scroll', ...start, vertical: action.vertical, horizontal: action.horizontal };
      if (action.type === 'click') {
        const target = PLACES.has(String(action.control?.kind).toLowerCase()) || !action.control?.kind ? '' : action.control?.name?.trim().slice(0, 200);
        const look = await this.native.request('look', { display: this.display(), x: action.x, y: action.y }).catch(() => null);
        if (!target && !look) return null;
        return { do: 'hand', action: 'click', ...start, window, ...(target && { target }), ...(look && { look }), button: action.button, count: action.count };
      }
      if (action.type === 'drag') { const end = part({ x: action.toX, y: action.toY }); return { do: 'hand', action: 'drag', ...start, toX: end.x, toY: end.y, window, button: action.button }; }
      if (name === 'draw') return { do: 'hand', action: 'draw', window, button: action.button, strokes: action.strokes.map((points) => points.map((point) => { const { x, y } = part(point); return [x, y]; })) };
      if (name === 'draw_picture') {
        const { frameId, reply, area: room, palette, ...picture } = action.input;
        return { do: 'hand', action: 'picture', window, picture: { ...picture, area: corners(part, room), ...(palette && { palette: corners(part, palette) }) } };
      }
    } catch { /* The task matters more than the note about it. */ }
    return null;
  }

  // Checks a step that was read from a file.
  static check(step) {
    const plain = HAND.parse(JSON.parse(JSON.stringify(step)));
    if (JSON.stringify(plain).length > ROOM) throw new Error('This drawing is too long to keep.');
    return plain;
  }

  // Does it again. plan: the DesktopPlan that carries out the step.
  async again(plan, session, step, signal) {
    const { controller } = plan;
    if (step.action === 'open') {
      const item = await controller.files.check({ path: step.target });
      if ((item.runs || controller.settings.approvals === 'always') && !await controller.askReview(session, (item.runs ? 'Run' : 'Open') + ' “' + item.path + '”?', signal)) throw Object.assign(new Error('The user declined this step. Do not retry it.'), { declined: true });
      controller.require(session, signal);
      await this.native.request('allowForeground', { any: true });
      await controller.files.open(item);
      return 'opened ' + item.path;
    }
    if (step.action === 'click' && step.target) {
      try { return await plan.clickOn(session, { ...step, do: 'click' }, await plan.find(session, step.target, { sure: true, seconds: step.look ? 2 : 5 }, signal), signal); }
      catch (error) { if (!step.look || plan.presses || error.declined) throw error; }
    }
    const frame = await plan.ready(session), area = await this.area(frame.foreground), { out } = scale(frame.bounds, area);
    const same = !step.window || Math.abs(area.width / step.window.width - 1) < 0.02 && Math.abs(area.height / step.window.height - 1) < 0.02;
    // named: the helper refuses when the window of another app covers the place.
    const press = (action) => plan.press(session, frame, { ...action, named: true }, signal);
    if (step.action === 'click') {
      let place;
      for (const until = Date.now() + 5000; !place; ) {
        const found = await this.native.request('seek', { display: this.display(), foreground: frame.foreground, look: step.look });
        const near = out(step), away = ({ x, y }) => Math.hypot(x - near.x, y - near.y);
        // Several places can look alike, such as the pictures in a list. Then only the one where it was before counts.
        place = found.length === 1 ? found[0] : same ? found.filter((spot) => away(spot) < 25).sort((a, b) => away(a) - away(b))[0] : null;
        if (place) break;
        if (Date.now() > until) throw new Error(found.length ? 'Several places look like the one to click.' : 'The place to click is not on the screen.');
        await plan.pause(session, signal, 300);
      }
      await press({ type: 'click', ...place, button: step.button, count: step.count ?? 1 });
      return 'clicked the same place as before';
    }
    if (step.action === 'scroll') {
      await press({ type: 'scroll', ...out(step.x === undefined ? { x: 0.5, y: 0.5 } : step), vertical: step.vertical, horizontal: step.horizontal });
      return 'scrolled';
    }
    // On an empty canvas nothing shows whether the place is right, so the window has to be as it was.
    if (!same) throw new Error('The window has another size than the last time.');
    if (step.action === 'drag') {
      const end = out({ x: step.toX, y: step.toY });
      await press({ type: 'drag', ...out(step), toX: end.x, toY: end.y, button: step.button });
      return 'dragged';
    }
    if (step.action === 'draw') {
      const strokes = step.strokes.map((points) => points.map(([x, y]) => out({ x, y })));
      await press({ type: 'draw', button: step.button, strokes, ...strokes[0][0] });
      return 'drew it';
    }
    const { area: room, palette, ...picture } = step.picture;
    plan.presses++;
    const result = await controller.drawPicture(session, frame, { ...picture, area: corners(out, room), ...(palette && { palette: corners(out, palette) }) }, signal);
    if (result.performed === false || result.leftOut) throw new Error(result.reason ?? result.note ?? 'The picture could not be drawn.');
    return 'drew the picture';
  }
}

module.exports = { ByHand, scale };
