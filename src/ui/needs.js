// "This PC": what WormDive lacks on this PC. It shows only when there is something to say.
(() => {
  const { call, on } = window.wormdive;
  const byId = (id) => document.getElementById(id);
  const card = byId('needs'), list = byId('needs-list'), note = byId('needs-note');
  const make = (tag, values, ...inside) => { const made = Object.assign(document.createElement(tag), values); made.append(...inside); return made; };

  function render({ items, hidden }) {
    card.hidden = hidden || !items.length;
    list.replaceChildren(...items.map(({ id, title, text, works, button, tab, part, level }) => {
      const fix = make('button', { type: 'button', textContent: button, className: level === 'stops' ? 'primary' : '' });
      fix.addEventListener('click', () => { if (tab) openTab(tab).then(() => part && openPart(part)); else act('fix', id); });
      return make('li', {}, make('div', {}, make('b', { textContent: title }), make('p', { textContent: text }), ...(works ? [make('p', { className: 'muted', textContent: works })] : [])), fix);
    }));
  }

  async function act(what, id) {
    note.textContent = what === 'check' ? 'Checking…' : '';
    try { render(await call('needs', { what, ...(id && { id }) })); note.textContent = ''; }
    catch (error) { note.textContent = errorText(error); }
  }

  byId('needs-check').addEventListener('click', () => act('check'));
  byId('needs-hide').addEventListener('click', () => act('hide'));
  on('needs', render);
  act('view');
})();
