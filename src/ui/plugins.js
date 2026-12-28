// The Plugins page in Settings: what is installed, what each one can do, and the macros.
const pluginPage = (() => {
  const byId = (id) => document.getElementById(id);
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  let view = { plugins: [], macros: [], running: null };
  let editing = null;

  const make = (tag, text = '', className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
  const button = (text, run, className = '') => {
    const made = make('button', text, className);
    made.type = 'button';
    made.addEventListener('click', run);
    return made;
  };
  const say = (text) => { byId('settings-result').textContent = text; };

  async function act(what, value) {
    say('');
    try {
      const next = await window.wormdive.call('plugins', { what, ...value });
      if (next) { view = next; render(); }
      return next;
    } catch (error) {
      say(String(error.message).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
      return null;
    }
  }

  function pluginCard(plugin) {
    const card = make('article', '', 'card');
    const head = make('div', '', 'tab-head');
    const title = make('div');
    title.append(make('strong', plugin.name), make('span', ' ' + plugin.version + (plugin.bundled ? ' · Included with WormDive' : ''), 'muted'));
    const tools = make('div', '', 'account-actions');
    if (plugin.enabled) tools.append(button('Turn off', () => act('enable', { id: plugin.id, enabled: false })));
    else if (!plugin.problem) tools.append(button('Allow and turn on', () => act('enable', { id: plugin.id, enabled: true, fingerprint: plugin.fingerprint }), 'primary'));
    tools.append(button('Remove', () => { if (window.confirm('Remove the plugin “' + plugin.name + '”? Its files are deleted from the plugins folder.')) act('remove', { id: plugin.id }); }, 'plain'));
    head.append(title, tools);
    card.append(head, make('p', plugin.description));
    if (plugin.problem) card.append(make('p', plugin.problem, 'error'));
    if (plugin.changed) card.append(make('p', 'Its files changed since you allowed it. Check it and turn it on again.', 'error'));
    const access = make('details');
    // Anything not yet allowed shows what it can do without a click.
    access.open = !plugin.enabled;
    const list = make('ul');
    list.append(...plugin.access.map((line) => make('li', line)));
    access.append(make('summary', 'What it can do'), list);
    card.append(access);
    for (const server of plugin.servers) if (server.problem) card.append(make('p', server.name + ': ' + server.problem, 'error'));
    return card;
  }

  function macroCard(macro) {
    const card = make('article', '', 'card tab-head');
    const about = make('div');
    const running = view.running?.id === macro.id;
    const when = macro.schedule && (macro.enabled ? ' · ' + macro.when + (macro.nextRun ? ', next ' + new Date(macro.nextRun).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '') : ' · schedule off');
    about.append(make('strong', macro.name), make('span', ' ' + macro.steps.length + (macro.steps.length === 1 ? ' step' : ' steps') + (macro.repeat > 1 ? ', ' + macro.repeat + ' times' : '') + (when || ''), 'muted'));
    if (running) about.append(make('p', 'Running step ' + view.running.step + ' of ' + view.running.steps + '…'));
    else if (macro.lastResult) about.append(make('p', macro.lastResult.message, macro.lastResult.ok ? 'muted' : 'error'));
    const tools = make('div', '', 'account-actions');
    tools.append(running ? button('Stop', () => act('stop-macro')) : button('Run', () => act('run-macro', { id: macro.id })),
      button('Edit', () => edit(macro), 'plain'),
      button('Delete', () => { if (window.confirm('Delete the macro “' + macro.name + '”?')) act('remove-macro', { id: macro.id }); }, 'plain'));
    card.append(about, tools);
    return card;
  }

  function render() {
    byId('plugin-list').replaceChildren(...view.plugins.map(pluginCard));
    const on = view.features.includes('macros');
    byId('macros').hidden = !on;
    byId('macro-list').replaceChildren(...view.macros.map(macroCard));
    if (on && !view.macros.length) byId('macro-list').append(make('p', 'No macros yet.', 'muted'));
  }

  function showWhen() {
    const when = byId('macro-when').value;
    byId('macro-every-field').hidden = when !== 'every';
    byId('macro-at-field').hidden = when !== 'at';
  }

  function edit(macro = {}) {
    editing = macro.id ?? null;
    byId('macro-name').value = macro.name ?? '';
    byId('macro-steps').value = (macro.steps ?? []).join('\n');
    byId('macro-repeat').value = macro.repeat ?? 1;
    byId('macro-when').value = macro.schedule?.every ? 'every' : macro.schedule?.at ? 'at' : '';
    byId('macro-every').value = macro.schedule?.every ?? 60;
    byId('macro-at').value = macro.schedule?.at ?? '09:00';
    const days = macro.schedule?.days ?? [1, 2, 3, 4, 5];
    byId('macro-days').replaceChildren(...DAYS.map((name, day) => {
      const label = make('label', '', 'check');
      const box = Object.assign(document.createElement('input'), { type: 'checkbox', value: day, checked: days.includes(day) });
      label.append(box, name);
      return label;
    }));
    showWhen();
    byId('macro-editor').hidden = false;
    byId('macro-name').focus();
  }

  async function saveMacro() {
    const when = byId('macro-when').value;
    const schedule = when === 'every' ? { every: byId('macro-every').valueAsNumber } :
      when === 'at' ? { at: byId('macro-at').value, days: [...byId('macro-days').querySelectorAll('input:checked')].map(({ value }) => Number(value)) } : null;
    const saved = await act('save-macro', { macro: {
      ...(editing && { id: editing }), name: byId('macro-name').value, repeat: byId('macro-repeat').valueAsNumber, schedule, enabled: true,
      steps: byId('macro-steps').value.split('\n').map((line) => line.trim()).filter(Boolean),
    } });
    if (saved) byId('macro-editor').hidden = true;
  }

  byId('macro-name').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); saveMacro(); } });
  window.wormdive.on('plugins-changed', () => { if (!byId('tab-plugins').hidden && byId('preferences').open) act('list'); });
  byId('macro-when').addEventListener('change', showWhen);
  byId('new-macro').addEventListener('click', () => edit());
  byId('save-macro').addEventListener('click', saveMacro);
  byId('cancel-macro').addEventListener('click', () => { byId('macro-editor').hidden = true; });
  byId('import-plugin').addEventListener('click', () => act('import'));
  byId('open-plugin-folder').addEventListener('click', () => act('folder'));
  return { load: () => act('list'), edit };
})();
