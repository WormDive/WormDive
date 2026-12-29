// Troubleshooting on the About page: what went wrong in WormDive or in plugins, newest first.
const developerPage = (() => {
  const { call, on } = window.wormdive;
  const byId = (id) => document.getElementById(id);
  const areas = [...byId('problem-area').querySelectorAll('[data-area]')], area = { value: 'app' }, list = byId('problem-list'), note = byId('problem-note');
  const make = (tag, text, className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
  let waiting;

  function render(entries) {
    list.replaceChildren(...entries.map(({ time, source, kind, text }) => {
      const row = document.createElement('li');
      const when = make('time', new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' }));
      when.dateTime = time;
      const head = make('p', '', 'problem-head');
      head.append(when, ...(source ? [make('b', source)] : []), ...(kind === 'output' ? [make('span', 'Program output')] : []));
      row.append(head, make('p', text, 'problem-text'));
      return row;
    }));
    byId('problem-empty').hidden = entries.length > 0;
    byId('copy-problems').disabled = byId('clear-problems').disabled = !entries.length;
  }

  async function act(what, done = '') {
    try {
      const wanted = area.value;
      const entries = await call('problems', { what, area: wanted });
      if (wanted === area.value) render(entries);
      note.textContent = done;
    } catch (error) { note.textContent = errorText(error); }
  }

  for (const button of areas) button.addEventListener('click', () => {
    area.value = button.dataset.area;
    for (const other of areas) other.setAttribute('aria-pressed', other === button);
    act('list');
  });
  byId('copy-problems').addEventListener('click', () => act('copy', 'Copied.'));
  byId('clear-problems').addEventListener('click', () => {
    if (window.confirm('Delete this list?')) act('clear');
  });
  on('problems', (changed) => {
    if (byId('tab-about').hidden || changed !== area.value) return;
    clearTimeout(waiting);
    waiting = setTimeout(() => act('list'), 200);
  });
  return { load: () => act('list') };
})();
