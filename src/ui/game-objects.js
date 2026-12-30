// Objects that WormDive recognizes in games, on the Games page: the model for it, what it knows, and showing it something new.
const objectPage = (() => {
  const { call, on } = window.wormdive;
  const byId = (id) => document.getElementById(id);
  const canvas = byId('object-canvas'), context = canvas.getContext('2d');
  let view = null, picture = null, box = null, start = null;

  const make = (tag, text = '', className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
  const tell = (text) => { byId('objects-note').textContent = text; };

  function render(next) {
    view = next;
    const { installed, progress, error, size, started, games } = view, busy = progress !== null;
    byId('objects-act').hidden = installed;
    byId('objects-act').textContent = busy ? 'Cancel' : started ? 'Go on with the download' : 'Download (' + Math.round(size / 1e6) + ' MB)';
    byId('objects-remove').hidden = busy || (!installed && !started);
    byId('objects-progress').hidden = !busy;
    if (busy) byId('objects-progress').value = progress;
    byId('show-object').hidden = !installed;
    tell(error || (busy ? 'Downloading, ' + progress + '%. You can keep using WormDive.' : ''));
    byId('object-list').replaceChildren(...games.flatMap((game) => [make('h4', game.name), ...game.objects.map((object) => {
      const row = make('div', '', 'object-row'), about = make('div'), remove = Object.assign(make('button', 'Remove', 'plain remove'), { type: 'button' });
      about.append(make('strong', object.name), make('span', ' ' + object.examples + (object.examples === 1 ? ' example' : ' examples'), 'muted'));
      remove.setAttribute('aria-label', 'Remove, ' + object.name);
      remove.addEventListener('click', () => act({ what: 'forget', id: game.id, name: object.name }));
      row.append(object.picture ? Object.assign(new Image(), { src: object.picture, alt: '' }) : make('i'), about, remove);
      return row;
    })]));
  }

  async function act(request) {
    try { render(await call('objects', request)); return true; } catch (error) { tell(errorText(error)); return false; }
  }

  function draw() {
    if (!picture) return;
    context.drawImage(picture.image, picture.left, picture.top, picture.width, picture.height, 0, 0, canvas.width, canvas.height);
    if (!box) return;
    const line = Math.max(2, canvas.width / 400), [left, top, wide, high] = [box.left * canvas.width, box.top * canvas.height, (box.right - box.left) * canvas.width, (box.bottom - box.top) * canvas.height];
    for (const [color, width] of [['#000', line * 2], ['#ff938b', line]]) { context.strokeStyle = color; context.lineWidth = width; context.strokeRect(left, top, wide, high); }
  }

  async function windows() {
    const list = await call('games', { what: 'windows' }).catch(() => []), choice = byId('object-window'), before = choice.value;
    choice.replaceChildren(...list.map(({ handle, title, app }) => new Option(title === app ? title : title + ' (' + app + ')', handle)));
    if (list.some(({ handle }) => handle === before)) choice.value = before;
  }

  function close() {
    picture = box = null;
    byId('object-marking').hidden = true;
    byId('object-name').value = '';
    byId('object-alone').checked = false;
  }

  byId('object-window').addEventListener('mousedown', windows);
  byId('object-window').addEventListener('change', close);
  byId('object-picture').addEventListener('click', async () => {
    try {
      const { data, part } = await call('objects', { what: 'picture', handle: byId('object-window').value }), image = new Image();
      image.src = 'data:image/jpeg;base64,' + data;
      await image.decode();
      picture = { image, left: part.left * image.width, top: part.top * image.height, width: (part.right - part.left) * image.width, height: (part.bottom - part.top) * image.height };
      Object.assign(canvas, { width: Math.round(picture.width), height: Math.round(picture.height) });
      box = null;
      tell('');
      byId('object-marking').hidden = false;
      draw();
    } catch (error) { tell(errorText(error)); }
  });

  const at = (event) => { const area = canvas.getBoundingClientRect(), side = (value) => Math.max(0, Math.min(1, value)); return { x: side((event.clientX - area.left) / area.width), y: side((event.clientY - area.top) / area.height) }; };
  canvas.addEventListener('pointerdown', (event) => { start = at(event); canvas.setPointerCapture(event.pointerId); });
  canvas.addEventListener('pointermove', (event) => {
    if (!start) return;
    const { x, y } = at(event);
    box = { left: Math.min(x, start.x), top: Math.min(y, start.y), right: Math.max(x, start.x), bottom: Math.max(y, start.y) };
    draw();
  });
  for (const end of ['pointerup', 'pointercancel']) canvas.addEventListener(end, () => { start = null; });
  canvas.addEventListener('keydown', (event) => {
    const [x, y] = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[event.key] ?? [];
    if (x === undefined) return;
    event.preventDefault();
    const now = box ?? { left: 0.45, top: 0.45, right: 0.55, bottom: 0.55 }, next = { ...now, right: now.right + x, bottom: now.bottom + y };
    if (!event.shiftKey) { next.left += x; next.top += y; }
    if (next.left >= 0 && next.top >= 0 && next.right <= 1 && next.bottom <= 1 && next.right - next.left > 0.01 && next.bottom - next.top > 0.01) box = next; else box = now;
    draw();
  });

  byId('object-cancel').addEventListener('click', close);
  byId('object-save').addEventListener('click', async () => {
    const name = byId('object-name').value.trim();
    if (!box || box.right - box.left < 0.005 || box.bottom - box.top < 0.005) return tell('Draw a box around it first.');
    if (!name) return tell('Give it a name.');
    if (!byId('object-alone').checked) return tell('This is only for games that you play alone. If this is one, check the box.');
    byId('object-save').disabled = true;
    tell('Learning what it looks like.');
    if (await act({ what: 'teach', name, alone: true, box })) { close(); tell('WormDive knows “' + name + '” now. Show it another one from a different side to make it surer.'); }
    byId('object-save').disabled = false;
  });
  byId('objects-act').addEventListener('click', () => act({ what: view?.progress !== null && view ? 'cancel' : 'download' }));
  byId('objects-remove').addEventListener('click', () => act({ what: 'remove-model' }));
  on('objects', render);
  return { load: () => { act({ what: 'view' }); windows(); } };
})();
