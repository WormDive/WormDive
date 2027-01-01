// Live talk on the Voice page: who with, and what it may cost in a day.
(() => {
  const { call } = window.wormdive, byName = (name) => document.getElementById('live-' + name);
  const note = byName('note'), fields = { on: byName('on'), with: byName('with'), model: byName('model'), limit: byName('limit') };
  const dollars = (amount) => '$' + (amount < 0.1 ? amount.toFixed(3) : amount.toFixed(2));
  function show(view) {
    const company = view.companies.find(({ id }) => id === view.with);
    fields.with.replaceChildren(...view.companies.map(({ id, label }) => new Option(label, id)));
    byName('models').replaceChildren(...company.models.map((model) => new Option(model, model)));
    fields.model.placeholder = company.models[0];
    fields.on.checked = view.on;
    for (const name of ['with', 'model', 'limit']) fields[name].value = view[name];
    const cost = company.cost[Math.max(0, company.models.indexOf(view.model))];
    note.textContent = (company.ready ? '' : 'Add an API key for ' + company.label + ' under AI first. ') + 'Roughly ' + dollars(cost) + ' for each minute of talking. Today: ' + dollars(view.today) + '.' + (company.sees ? '' : ' It cannot see pictures of the screen.');
  }
  const act = (value) => call('live', value).then(show, (error) => { note.textContent = errorText(error); });
  for (const [name, field] of Object.entries(fields)) field.addEventListener('change', () => act({ what: 'set', [name]: field.type === 'checkbox' ? field.checked : name === 'limit' ? Number(field.value) : field.value }));
  act({ what: 'view' });
})();
