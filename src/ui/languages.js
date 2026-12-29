// The optional speech model for more languages, on the Voice page.
(() => {
  const { call, on } = window.wormdive;
  const byId = (id) => document.getElementById(id);
  let view = null;

  function render(next) {
    view = next;
    const { installed, progress, error, size, started } = view, busy = progress !== null;
    byId('languages-act').hidden = installed;
    byId('languages-act').textContent = busy ? 'Cancel' : started ? 'Go on with the download' : 'Download (' + Math.round(size / 1e6) + ' MB)';
    byId('languages-remove').hidden = busy || (!installed && !started);
    byId('languages-progress').hidden = !busy;
    if (busy) byId('languages-progress').value = progress;
    byId('languages-note').textContent = error || (busy ? 'Downloading, ' + progress + '%. You can keep using WormDive.' : installed ? 'Installed.' : '');
  }

  async function act(what) {
    try { render(await call('languages', what)); }
    catch (error) { byId('languages-note').textContent = errorText(error); }
  }

  byId('languages-act').addEventListener('click', () => act(view?.progress !== null && view ? 'cancel' : 'download'));
  byId('languages-remove').addEventListener('click', () => act('remove'));
  on('languages', render);
  act('view');
})();
