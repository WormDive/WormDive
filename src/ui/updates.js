// The Updates page: which version this is, which is the newest, and one button to change it.
const updatePage = (() => {
  const { call, on } = window.wormdive;
  const byId = (id) => document.getElementById(id);
  const day = (date) => new Date(date).toLocaleDateString([], { dateStyle: 'long' });

  function render(view) {
    const { phase, latest, available, error, packaged, progress = 0 } = view;
    const busy = phase !== 'idle';
    for (const badge of document.querySelectorAll('[data-update-badge]')) badge.hidden = !available;
    byId('update-title').textContent = available ? 'A new version is ready' : 'Updates';
    byId('update-current').textContent = view.version;
    byId('update-latest').textContent = latest?.version ?? (view.checked ? 'None released yet' : '–');
    byId('update-progress').hidden = !busy;
    if (phase === 'downloading') byId('update-progress').value = progress; else byId('update-progress').removeAttribute('value');
    byId('update-note').textContent = error ||
      (phase === 'downloading' ? 'Downloading, ' + progress + '%. You can keep using WormDive.' :
        phase === 'unpacking' ? 'Unpacking…' : phase === 'ready' ? 'Ready. WormDive closes and opens again by itself.' :
          available && !packaged ? 'This copy runs from its source code. Get the new code with git.' :
            available && !latest.ready ? 'This version has no Windows download yet.' :
              available ? 'Released ' + day(latest.date) + ', ' + Math.round(latest.size / 1e6) + ' MB. WormDive restarts by itself. Your settings and history stay.' :
                latest ? 'You have the newest version.' : '');
    byId('update-install').hidden = !available || !packaged || !latest.ready;
    byId('update-install').textContent = phase === 'ready' ? 'Restart now' : 'Download and install';
    byId('update-install').disabled = ['downloading', 'unpacking'].includes(phase);
    byId('update-check').hidden = busy;
    byId('update-page').hidden = !latest;
    byId('update-news').hidden = !available || !latest.notes;
    byId('update-notes').textContent = latest?.notes ?? '';
  }

  async function act(action) {
    try { render(await call('update', action)); }
    catch (error) { render(await call('update', 'view')); byId('update-note').textContent = errorText(error); }
  }

  byId('update-install').addEventListener('click', () => act('install'));
  byId('update-page').addEventListener('click', () => act('page'));
  byId('update-check').addEventListener('click', async () => {
    byId('update-check').disabled = true;
    byId('update-note').textContent = 'Checking…';
    await act('check');
    byId('update-check').disabled = false;
  });
  on('update', render);
  act('view');
  return { load: () => act('view') };
})();
