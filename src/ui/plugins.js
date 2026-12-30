// The Plugins page: what is installed, what each one can do, and the macros.
const pluginPage = (() => {
  const byId = (id) => document.getElementById(id);
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  let view = { plugins: [], store: { plugins: [] }, lessons: [], words: [], macros: [], running: null };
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

  const isSkill = ({ kind }) => kind === 'skill';

  // Icon, name, one line under it, and who made it.
  function heading({ name, icon, authors, official = true, kind }, line) {
    const title = make('div', '', 'plugin-title'), words = make('div'), skill = isSkill({ kind });
    if (icon) title.append(Object.assign(document.createElement('img'), { src: icon, alt: '' }));
    words.append(make('strong', name), make('span', line, 'muted'), ...(authors.length || !skill ? [authorLine(authors, !official)] : []));
    title.append(words);
    return title;
  }

  const size = (bytes) => bytes < 1e6 ? Math.max(1, Math.round(bytes / 1000)) + ' KB' : (bytes / 1e6).toFixed(1) + ' MB';

  // How far a download is, or why it cannot be had.
  function state({ progress, needs, name }) {
    if (needs) return [make('p', 'Version ' + needs + ' of WormDive or newer is needed.', 'muted')];
    if (progress === null) return [];
    const bar = Object.assign(document.createElement('progress'), { max: 100, value: progress });
    bar.setAttribute('aria-label', 'Downloading ' + name);
    return [bar, make('p', 'Downloading, ' + progress + '%', 'muted')];
  }

  async function download(offer) {
    if (offer.edited && !window.confirm('You have your own version of “' + offer.name + '”. Replace its files with the ones from WormDive?')) return;
    if (await act('download', { id: offer.id, fingerprint: offer.mark })) say(offer.name + ' ' + offer.version + (offer.installed ? ' is up to date.' : ' is installed.'));
  }

  function accessOf(lines) {
    const access = make('details'), list = make('ul');
    list.append(...lines.map((line) => make('li', line)));
    access.append(make('summary', 'What it can do'), list);
    return access;
  }

  // What is not allowed yet says what it can do without a click.
  const allows = (lines) => make('p', lines.join(' '), 'hint allows');

  // The click on Download also allows what is listed here.
  function storeCard(offer) {
    const card = make('article', '', 'card'), head = make('div', '', 'tab-head');
    head.append(heading(offer, 'Version ' + offer.version + ', ' + size(offer.size)));
    if (offer.progress === null && !offer.needs) head.append(button('Download', () => download(offer)));
    card.append(head, make('p', offer.description), ...state(offer), allows(offer.access));
    return card;
  }

  function pluginCard(plugin) {
    const card = make('article', '', 'card');
    const head = make('div', '', 'tab-head');
    const title = heading(plugin, plugin.version && 'Version ' + plugin.version), offer = view.store.plugins.find(({ id, update }) => update && id === plugin.id);
    const tools = make('div', '', 'account-actions');
    if (offer && offer.progress === null && !offer.needs) tools.append(button('Update to ' + offer.version, () => download(offer), 'primary'));
    if (plugin.enabled) tools.append(button('Turn off', () => act('enable', { id: plugin.id, enabled: false })));
    else if (!plugin.problem) tools.append(button('Allow and turn on', () => act('enable', { id: plugin.id, enabled: true, fingerprint: plugin.fingerprint }), 'primary'));
    tools.append(button('Remove', () => { if (window.confirm('Remove the ' + (isSkill(plugin) ? 'skill' : 'plugin') + ' “' + plugin.name + '”? Its files are deleted from the plugins folder.')) act('remove', { id: plugin.id }); }, 'plain remove'));
    head.append(title, tools);
    // Skills describe themselves to the AI, often at length.
    const long = isSkill(plugin) && plugin.description.length > 260 && make('details');
    if (long) long.append(make('summary', 'All of it'), make('p', plugin.description));
    card.append(head, make('p', long ? plugin.description.slice(0, 220).replace(/\s+\S*$/, '') + '…' : plugin.description), ...(long ? [long] : []));
    if (offer) card.append(...state(offer));
    if (plugin.problem) card.append(make('p', plugin.problem, 'error'));
    if (plugin.changed) card.append(make('p', 'Its files changed since you allowed it. Check it and turn it on again.', 'error'));
    card.append(plugin.enabled ? accessOf(plugin.access) : allows(plugin.access));
    for (const server of plugin.servers) if (server.problem) card.append(make('p', server.name + ': ' + server.problem, 'error'));
    return card;
  }

  function macroCard(macro) {
    const card = make('article', '', 'card tab-head');
    const about = make('div');
    const running = view.running?.id === macro.id;
    const when = macro.schedule && (macro.enabled ? ' · ' + macro.when + (macro.nextRun ? ', next ' + new Date(macro.nextRun).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '') : ' · paused');
    about.append(make('strong', macro.name), make('span', ' ' + macro.steps.length + (macro.steps.length === 1 ? ' step' : ' steps') + (macro.repeat > 1 ? ', ' + macro.repeat + ' times' : macro.repeat === 0 ? ', until you stop it' : '') + (when || ''), 'muted'));
    if (running) about.append(make('p', 'Running step ' + view.running.step + ' of ' + view.running.steps + (view.running.repeat === 1 ? '' : ', round ' + view.running.round + (view.running.repeat ? ' of ' + view.running.repeat : '')) + '…'));
    else if (macro.lastResult) about.append(make('p', macro.lastResult.message, macro.lastResult.ok ? 'muted' : 'error'));
    const tools = make('div', '', 'account-actions');
    tools.append(running ? button('Stop', () => act('stop-macro')) : button('Run', () => act('run-macro', { id: macro.id })),
      ...(macro.schedule ? [button(macro.enabled ? 'Pause' : 'Resume', () => act('save-macro', { macro: { id: macro.id, enabled: !macro.enabled } }), 'plain')] : []),
      button('Edit', () => edit(macro), 'plain'),
      button('Delete', () => { if (window.confirm('Delete the macro “' + macro.name + '”?')) act('remove-macro', { id: macro.id }); }, 'plain remove'));
    card.append(about, tools);
    return card;
  }

  function lessonCard({ id, app, task, way }) {
    const card = make('li'), about = make('span');
    about.append(task, make('small', (app && ' ' + app + ': ') + ' ' + way, 'muted'));
    card.append(about, button('Delete', () => act('remove-lesson', { id: String(id) }), 'plain remove'));
    return card;
  }

  function wordCard({ id, say, means }) {
    const card = make('li'), about = make('span');
    about.append(say, make('small', ' means ' + means, 'muted'));
    card.append(about, button('Delete', () => act('remove-word', { id: String(id) }), 'plain remove'));
    return card;
  }

  function render() {
    const skills = view.plugins.filter(isSkill), plugins = view.plugins.filter((plugin) => !isSkill(plugin));
    byId('skill-list').replaceChildren(...skills.map(pluginCard));
    if (!skills.length) byId('skill-list').append(make('p', 'No skills yet. Add a folder with a SKILL.md, or its zip file.', 'empty'));
    byId('plugin-list').replaceChildren(...plugins.map(pluginCard));
    if (!plugins.length) byId('plugin-list').append(make('p', 'No plugins yet. Choose “Get more”, or add your own file.', 'empty'));
    const more = view.store.plugins.filter(({ installed }) => !installed);
    byId('store-list').replaceChildren(...more.map(storeCard));
    byId('store-note').textContent = view.store.error || (!view.store.checked ? 'Looking for plugins…' : more.length ? '' : 'You have every plugin there is.');
    showBadge();
    byId('lessons').hidden = !view.features.includes('learning');
    byId('clear-lessons').disabled = !view.lessons.length;
    byId('lesson-list').replaceChildren(...[...view.lessons].reverse().map(lessonCard));
    if (!view.lessons.length) byId('lesson-list').append(make('p', 'Nothing yet. Notes appear here when WormDive finds out what works in your apps.', 'empty'));
    byId('dictionary').hidden = !view.features.includes('dictionary');
    byId('word-list').replaceChildren(...[...view.words].reverse().map(wordCard));
    const on = view.features.includes('macros');
    byId('open-part-macros').hidden = !on;
    if (!on && !byId('part-macros').hidden) openPart('installed');
    byId('macro-list').replaceChildren(...view.macros.map(macroCard));
    if (on && !view.macros.length) byId('macro-list').append(make('p', 'No macros yet.', 'empty'));
  }

  function showBadge() { for (const badge of document.querySelectorAll('[data-plugin-badge]')) badge.hidden = !view.store.updates; }

  function showWhen() {
    const when = byId('macro-when').value;
    byId('macro-every-field').hidden = when !== 'every';
    byId('macro-at-field').hidden = when !== 'at';
    byId('macro-on-field').hidden = when !== 'on';
    const on = byId('macro-on').value;
    byId('macro-on-app-field').hidden = !/^app|^notified/.test(on);
    byId('macro-on-level-field').hidden = !/^battery/.test(on);
    byId('macro-on-text-field').hidden = on !== 'notified';
  }

  function edit(macro = {}) {
    editing = macro.id ?? null;
    byId('macro-name').value = macro.name ?? '';
    byId('macro-steps').value = (macro.steps ?? []).join('\n');
    byId('macro-repeat').value = macro.repeat ?? 1;
    byId('macro-when').value = macro.schedule?.every ? 'every' : macro.schedule?.at ? 'at' : macro.schedule?.on ? 'on' : '';
    const on = macro.schedule?.on ?? {};
    byId('macro-on').value = on.until ?? 'downloaded';
    byId('macro-on-app').value = on.window ?? '';
    byId('macro-on-level').value = on.level ?? 20;
    byId('macro-on-text').value = on.text ?? '';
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

  function trigger() {
    const until = byId('macro-on').value, app = byId('macro-on-app').value.trim(), text = byId('macro-on-text').value.trim();
    return { until, ...(/^app|^notified/.test(until) && app && { window: app }), ...(/^battery/.test(until) && { level: byId('macro-on-level').valueAsNumber }), ...(until === 'notified' && text && { text }) };
  }

  async function saveMacro() {
    const when = byId('macro-when').value;
    const schedule = when === 'every' ? { every: byId('macro-every').valueAsNumber } :
      when === 'at' ? { at: byId('macro-at').value, days: [...byId('macro-days').querySelectorAll('input:checked')].map(({ value }) => Number(value)) } : when === 'on' ? { on: trigger() } : null;
    // It will run by itself, so the user agrees to that once.
    if (when === 'on' && !window.confirm('Let this macro start by itself each time that happens, until you pause it? It can use the mouse and the keyboard then.')) return;
    const saved = await act('save-macro', { macro: {
      ...(editing && { id: editing }), name: byId('macro-name').value, repeat: byId('macro-repeat').valueAsNumber, schedule, enabled: true,
      steps: byId('macro-steps').value.split('\n').map((line) => line.trim()).filter(Boolean),
    } });
    if (saved) byId('macro-editor').hidden = true;
  }

  byId('macro-name').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); saveMacro(); } });
  // Only for the badge while the page is not open.
  const refresh = async () => { const next = await window.wormdive.call('plugins', { what: 'list' }).catch(() => null); if (next) { view = next; render(); } };
  window.wormdive.on('plugins-changed', refresh);
  byId('check-plugins').addEventListener('click', async () => { byId('store-note').textContent = 'Checking…'; if (await act('check') && !view.store.error) say(view.store.updates ? 'There are newer versions.' : 'Everything is up to date.'); });
  byId('clear-lessons').addEventListener('click', () => { if (window.confirm('Delete everything WormDive learned about your apps?')) act('clear-lessons'); });
  const addWord = async () => {
    if (!await act('save-word', { word: { say: byId('word-say').value, means: byId('word-means').value } })) return;
    byId('word-say').value = byId('word-means').value = '';
    byId('word-say').focus();
  };
  byId('add-word').addEventListener('click', addWord);
  // The page around it is one form, which Enter would send.
  for (const id of ['word-say', 'word-means']) byId(id).addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); addWord(); } });
  byId('macro-when').addEventListener('change', showWhen);
  byId('macro-on').addEventListener('change', showWhen);
  byId('new-macro').addEventListener('click', () => edit());
  byId('save-macro').addEventListener('click', saveMacro);
  byId('cancel-macro').addEventListener('click', () => { byId('macro-editor').hidden = true; });
  byId('import-plugin').addEventListener('click', () => act('import'));
  byId('import-skill').addEventListener('click', () => act('import-skill'));
  byId('import-skill-folder').addEventListener('click', () => act('import-skill-folder'));
  byId('open-plugin-folder').addEventListener('click', () => act('folder'));
  // Macros are a plugin of their own, which has to be there first.
  const canMacro = () => { const on = !!view.features?.includes('macros'); if (!on) say('Download and turn on the Macros plugin first.'); return on; };
  return { load: () => act('list'), edit, canMacro };
})();
