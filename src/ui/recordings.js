// What a recording contains, and where the files are, on the Voice page, Recording.
(() => {
  const { call } = window.wormdive;
  const from = document.getElementById('recording-from'), note = document.getElementById('recording-note');
  const act = (value) => call('recording', value).then((view) => { note.textContent = ''; return view; }, (error) => { note.textContent = errorText(error); });
  from.addEventListener('change', () => act({ what: 'from', from: from.value }));
  document.getElementById('recording-folder').addEventListener('click', () => act({ what: 'folder' }));
  act({ what: 'view' }).then((view) => { if (view) from.value = view.from; });
})();
