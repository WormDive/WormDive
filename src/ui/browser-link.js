// The browser extension, on the Connections page: setting it up, and which browsers have it.
(() => {
  const { call, on } = window.wormdive;
  const byId = (id) => document.getElementById(id);
  let found = [];

  function render(view) {
    found = view.found ?? found;
    const names = view.browsers.map(({ name }) => name), linked = names.length > 0;
    byId('browser-set-up').hidden = view.on;
    byId('browser-off').hidden = !view.on;
    byId('browser-steps').hidden = !view.on || linked;
    byId('browser-folder').textContent = view.folder;
    byId('browser-state').textContent = linked ? 'Connected: ' + [...new Set(names)].join(', ') + '. To add another browser, load the same folder there.' : view.on ? 'Your browser has to be told once. This line changes when it worked.' : '';
    byId('browser-open').replaceChildren(...found.map((name) => {
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Open in ' + name });
      button.addEventListener('click', () => act('open', name));
      return button;
    }));
  }

  async function act(what, name) {
    try { render(await call('browser-link', { what, ...(name && { name }) })); return true; } catch (error) { byId('browser-state').textContent = errorText(error); return false; }
  }

  byId('browser-set-up').addEventListener('click', () => act('set-up'));
  byId('browser-off').addEventListener('click', async () => { if (await act('turn-off')) byId('browser-state').textContent = 'Turned off. You can now remove the extension in your browser too.'; });
  byId('browser-show').addEventListener('click', () => act('folder'));
  byId('browser-copy').addEventListener('click', async () => { if (await act('copy')) byId('browser-copy').textContent = 'Copied'; });
  on('browser-link', render);
  act('view');
})();
