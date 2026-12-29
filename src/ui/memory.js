// The Memory page: everything WormDive keeps in mind, with a way to add and remove it.
const memoryPage = (() => {
  const { call } = window.wormdive;
  const byId = (id) => document.getElementById(id);

  function render(items) {
    byId('memory-list').replaceChildren(...items.map(({ id, text, learned }) => {
      const row = document.createElement('li');
      const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'plain remove', textContent: 'Remove' });
      remove.setAttribute('aria-label', 'Remove “' + text + '”');
      remove.addEventListener('click', () => act({ what: 'remove', id }));
      row.append(Object.assign(document.createElement('span'), { textContent: text + (learned ? ' (noticed)' : '') }), remove);
      return row;
    }));
    byId('memory-empty').hidden = items.length > 0;
    byId('clear-memory').disabled = !items.length;
  }

  async function act(request) {
    try {
      render(await call('memory', request));
      byId('memory-note').textContent = '';
      return true;
    } catch (error) { byId('memory-note').textContent = errorText(error); return false; }
  }

  async function add() {
    const text = byId('memory-text').value.trim();
    if (text && await act({ what: 'add', text })) byId('memory-text').value = '';
  }

  byId('add-memory').addEventListener('click', add);
  byId('memory-text').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    // Enter would save the settings and close them.
    event.preventDefault();
    add();
  });
  byId('clear-memory').addEventListener('click', () => {
    if (window.confirm('Delete everything WormDive remembers?')) act({ what: 'clear' });
  });
  return { load: () => act({ what: 'list' }) };
})();
