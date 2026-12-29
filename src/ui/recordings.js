// What a recording contains, and where the files are, on the Voice page, Recording.
(() => {
  const { call } = window.wormdive;
  const from = document.getElementById('recording-from'), note = document.getElementById('recording-note');
  const act = (value) => call('recording', value).then((view) => { note.textContent = ''; return view; }, (error) => { note.textContent = errorText(error); });
  from.addEventListener('change', () => act({ what: 'from', from: from.value }));
  document.getElementById('recording-folder').addEventListener('click', () => act({ what: 'folder' }));
  act({ what: 'view' }).then((view) => { if (view) from.value = view.from; });
})();

// The last moments of the screen, on the same page.
(() => {
  const { call, on } = window.wormdive, byName = (name) => document.getElementById('moments-' + name), note = byName('note');
  const fields = { on: byName('on'), length: byName('length'), rate: byName('rate'), voice: byName('voice'), screen: byName('screen') };
  function show(view) {
    fields.screen.replaceChildren(...view.screens.map(([id, label]) => new Option(label, id)));
    byName('screens').hidden = view.screens.length < 2;
    for (const [name, field] of Object.entries(fields)) if (field.type === 'checkbox') field.checked = view[name]; else field.value = view[name];
  }
  const act = (value) => call('moments', value).then((view) => { note.textContent = ''; if (view) show(view); }, (error) => { note.textContent = errorText(error); });
  for (const [name, field] of Object.entries(fields)) field.addEventListener('change', () => act({ what: 'set', [name]: field.type === 'checkbox' ? field.checked : name === 'screen' ? field.value : Number(field.value) }));
  byName('folder').addEventListener('click', () => act({ what: 'folder' }));
  on('moments', show);
  act({ what: 'view' });
})();
