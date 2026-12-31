// The window that opens with WormDive when there is a new version. The Updates page shows the same later.
(() => {
  const { call, on } = window.wormdive, byId = (id) => document.getElementById(id);
  // The notes are Markdown. Here only the words matter.
  const plain = (text) => text.replace(/^#+\s*(.*)$/gm, '$1').replace(/^\s*[-*]\s+/gm, '• ').replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  let phase = 'idle', problem = '';

  function render(view) {
    const { latest, version, progress = 0 } = view;
    phase = view.phase;
    if (!latest) return;
    const busy = ['downloading', 'unpacking'].includes(phase);
    byId('versions').textContent = 'Version ' + latest.version + '. You have ' + version + '.';
    byId('notes').textContent = plain(latest.notes);
    byId('notes').hidden = !latest.notes;
    byId('progress').hidden = !busy;
    if (phase === 'downloading') byId('progress').value = progress; else byId('progress').removeAttribute('value');
    byId('note').textContent = phase === 'downloading' ? 'Downloading, ' + progress + '% of ' + Math.round(latest.size / 1e6) + ' MB. You can keep using WormDive.' :
      phase === 'unpacking' ? 'Unpacking…' : problem || view.error || (phase === 'ready' ? 'Ready. WormDive closes and opens again by itself.' : Math.round(latest.size / 1e6) + ' MB. WormDive then restarts by itself. Your settings and history stay.');
    byId('install').disabled = busy;
    byId('install').textContent = phase === 'ready' ? 'Restart now' : problem || view.error ? 'Try again' : 'Download';
    byId('later').textContent = phase === 'idle' ? 'Cancel' : 'Hide';
  }

  byId('install').addEventListener('click', async () => {
    problem = '';
    try { await call('update', 'install'); }
    catch (error) {
      problem = error.message.replace(/^Error invoking remote method 'wormdive': (?:Error: )?/, '');
      render(await call('update', 'view'));
    }
  });
  byId('later').addEventListener('click', () => window.close());
  document.addEventListener('keydown', ({ key }) => { if (key === 'Escape') window.close(); });
  on('update', render);
  call('update', 'view').then((view) => { render(view); byId('install').focus(); });
})();
