// The optional speech model for more languages, on the Plugins page, and which of its languages to listen for.
(() => {
  const { call, on } = window.wormdive;
  const byId = (id) => document.getElementById(id);
  let view = null;

  function render(next) {
    view = next;
    const { installed, progress, error, size, started, languages, chosen } = view, busy = progress !== null;
    byId('languages-act').hidden = installed;
    byId('languages-act').textContent = busy ? 'Cancel' : started ? 'Go on with the download' : 'Download (' + Math.round(size / 1e6) + ' MB)';
    byId('languages-remove').hidden = busy || (!installed && !started);
    byId('languages-progress').hidden = !busy;
    if (busy) byId('languages-progress').value = progress;
    showChoice(languages, chosen);
    byId('languages-note').textContent = error || (busy ? 'Downloading, ' + progress + '%. You can keep using WormDive.' : installed ? 'Installed.' : '');
  }

  // A change is kept at once.
  function showChoice(languages, chosen) {
    if (byId('languages-chosen').querySelector('input')) {
      for (const box of byId('languages-chosen').querySelectorAll('input')) box.checked = chosen.includes(box.value);
      return;
    }
    byId('languages-chosen').append(...languages.map(([code, name]) => {
      const label = document.createElement('label'), box = Object.assign(document.createElement('input'), { type: 'checkbox', value: code, checked: chosen.includes(code) });
      box.addEventListener('change', () => act({ chosen: [...byId('languages-chosen').querySelectorAll('input:checked')].map(({ value }) => value) }));
      label.append(box, name);
      return label;
    }));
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
