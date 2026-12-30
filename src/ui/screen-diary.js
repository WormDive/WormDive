// What WormDive keeps of the screen and watches for, on the Personal page, Memory.
(() => {
  const { call, on } = window.wormdive, byName = (name) => document.getElementById('diary-' + name), note = byName('note');
  const fields = { on: byName('on'), minutes: byName('minutes'), skip: byName('skip') };
  const act = (value) => call('watching', value).then((view) => { note.textContent = ''; show(view); }, (error) => { note.textContent = errorText(error); });
  function show({ diary, minutes, skip, watches }) {
    fields.on.checked = diary;
    fields.minutes.value = minutes;
    // Not while the user is typing there.
    if (document.activeElement !== fields.skip) fields.skip.value = skip;
    document.getElementById('watch-card').hidden = !watches.length;
    document.getElementById('watch-list').replaceChildren(...watches.map(({ id, say }) => {
      const item = document.createElement('li'), text = document.createElement('span'), stop = document.createElement('button');
      text.textContent = say;
      Object.assign(stop, { type: 'button', className: 'plain remove', textContent: 'Stop' });
      stop.addEventListener('click', () => act({ what: 'stop', id }));
      item.append(text, stop);
      return item;
    }));
  }
  fields.on.addEventListener('change', () => act({ what: 'set', on: fields.on.checked }));
  fields.minutes.addEventListener('change', () => act({ what: 'set', minutes: Number(fields.minutes.value) }));
  fields.skip.addEventListener('change', () => act({ what: 'set', skip: fields.skip.value.trim() }));
  on('watching', show);
  act({ what: 'view' });
})();
