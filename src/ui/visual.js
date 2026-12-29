// The map on the Developer page: where WormDive moved, clicked, drew, and pressed keys, on a small picture of the screens.
const visualPage = (() => {
  const { call, on } = window.wormdive;
  const byId = (id) => document.getElementById(id);
  const map = byId('visual-map'), tip = byId('visual-tip');
  const svg = (tag, attributes) => { const made = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [name, value] of Object.entries(attributes)) made.setAttribute(name, value); return made; };
  const when = (time) => new Date(time).toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
  let view = { displays: [], entries: [] }, waiting;

  function show(entry, mark) {
    tip.replaceChildren(...[['strong', entry.what + (entry.worked ? '' : ' (did not finish)')], ['span', when(entry.time)], ...(entry.app ? [['span', entry.app]] : []), ...(entry.task ? [['span', '“' + entry.task + '”']] : [])]
      .map(([tag, textContent]) => Object.assign(document.createElement(tag), { textContent })));
    tip.hidden = false;
    const here = mark.getBoundingClientRect(), box = map.parentElement.getBoundingClientRect();
    const left = here.x + here.width / 2 - box.x, above = here.y - box.y > tip.offsetHeight + 12;
    tip.style.left = Math.max(4, Math.min(box.width - tip.offsetWidth - 4, left - tip.offsetWidth / 2)) + 'px';
    tip.style.top = (above ? here.y - box.y - tip.offsetHeight - 8 : here.bottom - box.y + 8) + 'px';
  }
  const hide = () => { tip.hidden = true; };

  function render(next = view) {
    view = next;
    hide();
    const kinds = new Set([...document.querySelectorAll('[data-visual]')].filter(({ checked }) => checked).map(({ dataset }) => dataset.visual));
    const last = view.entries.at(-1)?.task, all = byId('visual-range').value === 'all';
    const entries = view.entries.filter(({ kind, task }) => kinds.has(kind) && (all || task === last));
    map.replaceChildren();
    byId('visual-empty').hidden = view.entries.length > 0;
    byId('clear-visual').disabled = !view.entries.length;
    byId('visual-count').textContent = view.entries.length ? entries.length + (entries.length === 1 ? ' input' : ' inputs') : '';
    if (!view.displays.length) return;
    const left = Math.min(...view.displays.map(({ x }) => x)), top = Math.min(...view.displays.map(({ y }) => y));
    const width = Math.max(...view.displays.map((screen) => screen.x + screen.width)) - left, height = Math.max(...view.displays.map((screen) => screen.y + screen.height)) - top;
    const unit = width / 640;
    map.setAttribute('viewBox', [left - unit * 2, top - unit * 2, width + unit * 4, height + unit * 4].join(' '));
    for (const { x, y, width, height } of view.displays) map.append(svg('rect', { x, y, width, height, rx: unit * 5, class: 'screen', 'stroke-width': unit }));
    for (const { path, kind, end, x, y } of entries) {
      const points = path.length > 1 ? path : [path[0], { x, y }, ...(end ? [end] : [])];
      map.append(svg('polyline', { points: points.map((point) => point.x + ',' + point.y).join(' '), class: 'way ' + kind, 'stroke-width': unit * (kind === 'draw' ? 1.6 : 1) }));
    }
    for (const entry of entries) {
      const { x, y, kind } = entry, r = unit * 5;
      // Each kind has a form of its own, not only a color.
      const mark = kind === 'keys' ? svg('rect', { x: x - r, y: y - r, width: r * 2, height: r * 2, rx: unit * 1.5 }) :
        kind === 'draw' ? svg('path', { d: `M${x} ${y - r * 1.2}L${x + r * 1.2} ${y}L${x} ${y + r * 1.2}L${x - r * 1.2} ${y}Z` }) : svg('circle', { cx: x, cy: y, r: kind === 'click' ? r : r * 0.6 });
      mark.setAttribute('class', 'mark ' + kind);
      mark.setAttribute('stroke-width', unit * 1.2);
      mark.setAttribute('tabindex', '0');
      mark.setAttribute('role', 'img');
      mark.setAttribute('aria-label', entry.what + ', ' + when(entry.time));
      for (const event of ['pointerenter', 'focus']) mark.addEventListener(event, () => show(entry, mark));
      for (const event of ['pointerleave', 'blur']) mark.addEventListener(event, hide);
      map.append(mark);
    }
  }

  async function load(what = 'list') { try { render(await call('activity', what)); } catch (error) { byId('visual-count').textContent = errorText(error); } }

  function open(name) {
    for (const button of document.querySelectorAll('[data-developer]')) button.setAttribute('aria-pressed', button.dataset.developer === name);
    byId('developer-messages').hidden = name !== 'messages';
    byId('developer-visual').hidden = name !== 'visual';
    if (name === 'visual') load();
  }

  for (const button of document.querySelectorAll('[data-developer]')) button.addEventListener('click', () => open(button.dataset.developer));
  for (const field of [byId('visual-range'), ...document.querySelectorAll('[data-visual]')]) field.addEventListener('change', () => render());
  byId('clear-visual').addEventListener('click', () => load('clear'));
  on('activity', () => {
    if (byId('tab-developer').hidden || byId('developer-visual').hidden || !tip.hidden) return;
    clearTimeout(waiting);
    waiting = setTimeout(load, 300);
  });
  return { render, open };
})();
