const api = window.wormdive;
const byId = (id) => document.getElementById(id);
const errorBox = byId('error');
const form = byId('preferences-form');
const displaySelect = byId('display');
const messages = byId('messages');
let state, preferences, displaySignature;
const bindingFields = { 'bind-talk': 'talk', 'bind-hands-free': 'handsFree', 'bind-bubble': 'bubble', 'bind-clip': 'clip' };
const switches = {
  'auto-send': 'autoSend', 'follow-ups': 'followUps', 'speak-replies': 'speakReplies', 'speak-typed': 'speakTyped', 'need-name': 'needName', 'listen-at-start': 'listenAtStart', 'push-to-talk': 'pushToTalk',
  'local-first': 'localFirst', 'quick-model': 'quickModel', 'web-search': 'webSearch', 'save-history': 'saveHistory', 'use-memory': 'useMemory', 'keep-goals': 'keepGoals', 'use-recipes': 'useRecipes', 'use-commands': 'useCommands', 'learn-games': 'learnGames', 'coach-games': 'coachGames', 'check-updates': 'checkUpdates', 'speaks-up': 'speaksUp', 'sound-notices': 'soundNotices', nods: 'nods', 'recent-sound': 'recentSound', 'screen-glow': 'screenGlow', 'cursor-glow': 'cursorGlow', 'cursor-trail': 'cursorTrail',
};
let openedTab = 'overview';
// Whether something on the pages was changed and not saved yet.
let changed = false;

let savedPersonality = '';

function errorText(error) {
  return error.message.replace(/^Error invoking remote method 'wormdive': (?:Error: )?/, '');
}

function report(error) {
  errorBox.textContent = error ? errorText(error) : '';
  errorBox.hidden = !error;
}

async function call(action, value) {
  try {
    return await api.call(action, value);
  } catch (error) {
    report(error);
  }
}

// The bar can be dragged while this window is open.
let barPosition;
function showBarPosition(position) {
  barPosition = position;
  byId('bubble-position').querySelector('[value=dragged]').hidden = position !== 'dragged';
  byId('bubble-position').value = position;
}

function render(next) {
  state = next;
  if (preferences && next.barPosition && next.barPosition !== barPosition) showBarPosition(next.barPosition);
  document.body.classList.toggle('active', !!next.session);
  byId('sharing').textContent = next.session
    ? next.session.mode === 'guide' ? 'Sharing for guidance' : 'Sharing with desktop control'
    : next.preview ? 'Preview on this PC only' : 'Your screen is not shared';
  renderSideTasks(next.tasks);
  // It can also be changed by speaking.
  if (preferences && next.tasksAtOnce !== preferences.tasksAtOnce) { preferences.tasksAtOnce = next.tasksAtOnce; byId('tasks-at-once').value = next.tasksAtOnce; }
  byId('stop').hidden = !next.session && !next.tasks.length && next.voicePhase === 'idle' && !next.waiting;
  byId('clear').hidden = !next.marks.length;
  byId('preview-off').hidden = !next.preview;
  displaySelect.disabled = !!next.session || !!next.waiting || !next.displays.length;
  const signature = JSON.stringify(next.displays);
  if (displaySignature !== signature) {
    displaySignature = signature;
    displaySelect.replaceChildren(...next.displays.map((display, index) => new Option(
      'Display ' + (index + 1) + (next.displays.length > 1 ? ' · ' + display.position : ''), display.id,
    )));
  }
  displaySelect.value = next.display ?? '';
  if (!next.preview && !next.session) {
    byId('frame').hidden = true;
    byId('frame').removeAttribute('src');
    byId('empty-preview').hidden = false;
  }
  byId('preview').hidden = !!next.preview || !!next.session;
  const watching = !!next.preview || !!next.session;
  byId('preview-label').textContent = watching ? 'Waiting for the desktop…' : '';
  byId('preview-label').hidden = !watching;
  document.querySelector('.workspace').classList.toggle('watching', watching);
  if (next.error) report(new Error(next.error));
  else report();
  // The first time these are all messages, and later only what is new: how many leave at the beginning, and which are added.
  if (next.messages) {
    const { drop, add } = Array.isArray(next.messages) ? { drop: null, add: next.messages } : next.messages;
    if (drop === null) messages.querySelectorAll('.entry').forEach((row) => row.remove());
    else for (const row of [...messages.querySelectorAll('.entry')].slice(0, drop)) row.remove();
    if (add.length) messages.querySelectorAll(':scope > :not(.entry)').forEach((row) => row.remove());
    messages.append(...add.map(({ role, text }) => {
      const row = document.createElement('div');
      row.className = 'entry ' + role;
      if (role !== 'event') {
        const label = document.createElement('b');
        label.textContent = role === 'user' ? 'You' : 'WormDive';
        row.append(label);
      }
      row.append(text);
      return row;
    }));
    messages.scrollTop = messages.scrollHeight;
  }
  const request = next.review ?? next.waiting;
  byId('pending').hidden = !request;
  showCommand(byId('pending-command'), next.review);
  if (request) {
    showAnswers(byId('answers'), request, answer);
    byId('pending-text').textContent = next.review ? request.reason :
      'Another program wants to ' + (request.mode === 'guide' ? 'see your screen' : 'control your desktop') + ' for “' + request.title + '”.';
  }
}

// Tasks that run next to the one on the screen, or wait for it
let sideSignature = '';
function renderSideTasks(tasks) {
  if (sideSignature === JSON.stringify(tasks)) return;
  sideSignature = JSON.stringify(tasks);
  const list = byId('side-tasks'), focused = list.contains(document.activeElement) && document.activeElement.dataset.key;
  list.hidden = !tasks.length;
  list.replaceChildren(...tasks.map(({ id, title, state, screen, status }) => {
    const row = document.createElement('li'), about = document.createElement('span'), small = document.createElement('small');
    small.textContent = state === 'working' ? status || 'Working' : state === 'asks' ? 'Waits for your answer' : state === 'paused' ? 'Goes on later by itself' : state === 'held' ? 'Waits for you to start it' : screen ? 'Waits for the screen' : 'Waits for another task to end';
    about.append(title, small);
    row.append(about, ...[...(['held', 'paused', 'asks'].includes(state) ? [[state === 'asks' ? 'Ask me' : 'Start', 'start']] : []), [state === 'working' ? 'Stop' : 'Remove', 'stop']].map(([label, what]) => {
      const button = Object.assign(document.createElement('button'), { type: 'button', className: 'plain', textContent: label });
      button.dataset.key = id + what;
      button.setAttribute('aria-label', label + ' “' + title + '”');
      button.addEventListener('click', () => window.wormdive.call('side-task', { id, what }).catch(report));
      return button;
    }));
    return row;
  }));
  if (focused) list.querySelector('[data-key="' + focused + '"]')?.focus();
}

function renderPrefs(next, editingProvider = next.provider) {
  preferences = next;
  setChanged(false);
  if (byId('ask-keys')) byId('ask-keys').textContent = ' (' + keyBoxes.text(next.shortcut) + ')';
  const selector = byId('provider');
  byId('family').replaceChildren(...new Set(Object.values(next.profiles).map(({ family }) => family)).values().map((name) => new Option(name)));
  byId('family').value = next.profiles[editingProvider].family;
  renderMethods();
  selector.value = editingProvider;
  byId('backup').replaceChildren(new Option('Nothing, stop and tell me', ''), ...Object.entries(next.profiles).map(([id, profile]) => new Option(profile.family + ': ' + profile.method, id)));
  byId('backup').value = next.backup;
  const group = next.profiles[next.provider];
  const active = group.accounts.find(({ id }) => id === group.active);
  byId('model-label').textContent = !next.ready ? 'No AI chosen yet' : [group.label, active.model, active.effort && effortNames[active.effort].replace(/ \(.*/, '') + ' reasoning', active.tier && 'Fast mode'].filter(Boolean).join(' · ');
  byId('speed').value = next.speed;
  byId('tasks-at-once').value = next.tasksAtOnce;
  keyBoxes.show(byId('shortcut'), next.shortcut);
  for (const [id, name] of Object.entries(bindingFields)) keyBoxes.show(byId(id), next.bindings[name]);
  byId('wake-word').value = next.wakeWord;
  byId('wake-word').disabled = !next.needName;
  showBarPosition(next.bubblePosition);
  byId('glow-color').value = next.glowColor;
  byId('glow-strength').value = next.glowStrength;
  byId('reply-voice').replaceChildren(...next.voices.map((name) => new Option(name[0].toUpperCase() + name.slice(1), name)));
  byId('reply-voice').value = next.replyVoice;
  audioPage.show(next);
  byId('personality').value = savedPersonality = next.personality;
  document.querySelector('input[name=approvals][value=' + next.approvals + ']').checked = true;
  for (const [id, name] of Object.entries(switches)) byId(id).checked = !!next[name];
  byId('quick-model-note').textContent = next.quickModelNote;
  renderAccounts();
}

// Each company can offer more than one way to connect, such as a plan and an API key.
function renderMethods() {
  const ways = Object.entries(preferences.profiles).filter(([, { family }]) => family === byId('family').value);
  byId('provider').replaceChildren(...ways.map(([id, { method }]) => new Option(method, id)));
  // Prefer a way that is already set up.
  byId('provider').value = (ways.find(([, { accounts }]) => accounts.some(({ savedKey, environmentKey }) => savedKey || environmentKey)) ?? ways[0])[0];
}

const OTHER = '\0other';
const effortNames = {
  '': 'Automatic', none: 'None (fastest)', minimal: 'Minimal', low: 'Low (uses less)', medium: 'Medium',
  high: 'High (uses more)', xhigh: 'Extra high', max: 'Maximum (uses most)',
};
let models = [];
let modelRequest = 0, modelsAt = 0;
// A model picked on the Compare page, until the account's own list is there.
let wanted;
let servers;

// AI servers on this PC are found by themselves. Any other one is entered by its address.
async function findServers() {
  servers = await api.call('servers').catch(() => []);
  const base = byId('base').value.trim() || servers[0]?.base || '';
  byId('base').value = base;
  byId('server').replaceChildren(...servers.map(({ name, base }) => new Option(name + ' on this PC', base)), new Option('Another address…', OTHER));
  byId('server').value = servers.some((server) => server.base === base) ? base : OTHER;
  byId('base-field').hidden = byId('server').value !== OTHER;
}
const chosenModel = () => byId('model').value === OTHER ? byId('other-model').value.trim() : byId('model').value;

function renderModels(selected) {
  const listed = [];
  for (const label of [...CATEGORIES, undefined]) {
    const group = models.filter(({ category }) => category === label).map(({ id, name }) => new Option(name, id));
    if (!group.length) continue;
    if (!label) { listed.push(...group); continue; }
    const section = Object.assign(document.createElement('optgroup'), { label });
    section.append(...group);
    listed.push(section);
  }
  const free = models.filter((model) => model.free);
  const good = models.filter(({ category }) => category === 'Best value').sort((a, b) => a.rating - b.rating);
  const middle = good[Math.floor(good.length / 2)];
  if (selected && !models.some(({ id }) => id === selected)) listed.unshift(new Option(selected, selected));
  byId('model').replaceChildren(...listed, new Option(models.length || byId('model-note').dataset.failed ? 'Another model…' : 'Shown once connected', OTHER));
  byId('model').value = selected || (free.find(({ images }) => images) ?? free[0] ?? middle ?? models.find(({ images }) => images !== false))?.id || OTHER;
  // With nothing loaded yet, wait for the list instead of asking for an ID.
  byId('other-model-field').hidden = byId('model').value !== OTHER || !byId('model-note').dataset.failed;
}

// Only for a model that offers it. Until the list is there, what was saved stays as it is.
function renderFast(on, saved = '') {
  const fast = models.find(({ id }) => id === chosenModel())?.fast, tier = fast?.id ?? (models.length ? '' : saved);
  byId('fast').value = tier;
  byId('fast').checked = !!tier && on;
  byId('fast-field').hidden = !tier;
  byId('fast-field').title = fast?.about ?? '';
}

function renderEfforts(selected) {
  const levels = models.find(({ id }) => id === chosenModel())?.efforts ?? ['low', 'medium', 'high', 'xhigh'];
  const shown = ['', ...levels];
  if (selected && !shown.includes(selected) && !models.length) shown.push(selected);
  byId('effort').replaceChildren(...shown.map((level) => new Option(effortNames[level], level)));
  byId('effort').value = shown.includes(selected) ? selected : '';
  byId('effort').disabled = !levels.length;
  const model = models.find(({ id }) => id === chosenModel());
  byId('model-about').textContent = [
    model?.rating && 'Rating ' + model.rating + '.', model?.price && priceText(model) + '.',
  ].filter(Boolean).join(' ') + (model?.images === false ? ' This model cannot see the screen. It can use apps and web pages by the names of their controls, but not games, drawings, or pictures.' : '');
}

// From the Compare page.
function chooseModel(company, id) {
  if (byId('family').value !== company) {
    byId('family').value = company;
    byId('family').dispatchEvent(new Event('change'));
  }
  wanted = id;
  setChanged(true);
  openPart('ai');
  loadModels();
}

// Ask the provider which models this account has. Runs when a page with settings opens and when the account, key, or address changes.
async function loadModels() {
  const turn = ++modelRequest;
  modelsAt = Date.now();
  const provider = byId('provider').value;
  const group = preferences.profiles[provider];
  const account = group.accounts.find(({ id }) => id === byId('account').value);
  if (provider === 'compatible' && !servers) {
    byId('model-note').textContent = 'Looking for AI servers on this PC…';
    await findServers();
    if (turn !== modelRequest) return;
  }
  const model = wanted ?? (chosenModel() || account?.model || group.model);
  const effort = byId('effort').value, fast = byId('fast').checked;
  const note = byId('model-note');
  const key = byId('key').value.trim(), base = byId('base').value.trim();
  delete note.dataset.failed;
  if (group.client) { /* Its models come from the program itself. */ }
  else if (provider === 'compatible' ? !base : !group.openList && !key && !account?.savedKey && !account?.environmentKey) {
    note.textContent = provider === 'compatible' ? 'No AI server is running on this PC. Start one, such as Ollama or LM Studio, and open this page again, or enter an address.' : 'Enter your API key and its models appear here.';
    return;
  }
  note.textContent = group.client ? 'Looking for it on this PC…' : 'Finding your models…';
  try {
    const { models: found, note: about } = await api.call('models', { provider, accountId: account?.id ?? null, key, base });
    if (turn !== modelRequest) return;
    models = found;
    const keyless = !group.client && provider !== 'compatible' && !key && !account?.savedKey && !account?.environmentKey;
    note.textContent = found.length ? keyless ? 'Add an API key above to use these. Free models need one too, but cost nothing.' : about : 'The provider listed no models. Choose “Another model…” and enter its ID.';
    if (!found.length) note.dataset.failed = 'true';
  } catch (error) {
    if (turn !== modelRequest) return;
    note.dataset.failed = 'true';
    note.textContent = (group.client ? '' : 'Could not load the model list. ') + errorText(error);
  }
  // The account may list it under its dated name.
  renderModels(models.find(({ id }) => wanted && id.startsWith(wanted) && !/[a-z]/i.test(id.slice(wanted.length)))?.id ?? model);
  wanted = undefined;
  renderEfforts(effort);
  renderFast(fast, byId('fast').value);
}

function renderAccounts() {
  const provider = byId('provider').value;
  const group = preferences.profiles[provider];
  const picker = byId('account');
  picker.replaceChildren(...group.accounts.map(({ id, name }) => new Option(
    name + (id === group.active ? ' · Active' : ''), id,
  )));
  picker.value = group.active;
  byId('fallback-enabled').checked = group.fallbackEnabled;
  renderAccount();
}

function renderAccount() {
  const provider = byId('provider').value;
  const group = preferences.profiles[provider];
  const id = byId('account').value;
  const account = group.accounts.find((entry) => entry.id === id);
  byId('account-name').value = account?.name ?? '';
  byId('priority').value = account?.priority ?? Math.min(1000, Math.max(...group.accounts.map((entry) => entry.priority)) + 10);
  byId('include-fallback').checked = account?.fallback ?? true;
  // A client keeps its own account and key, so there is nothing to fill in here.
  for (const id of ['account-field', 'account-actions', 'name-field', 'key-field', 'remove-key-field', 'fallback-field']) byId(id).hidden = !!group.client;
  byId('client-field').hidden = !group.client;
  // The one in use is signed in already.
  byId('open-client').textContent = provider === preferences.provider && preferences.ready ? 'Sign in to another account' : 'Open it to sign in';
  byId('accounts').hidden = !!group.client;
  byId('remove-key-field').hidden = !account?.savedKey;
  for (const option of byId('backup').options) option.disabled = option.value === provider;
  if (byId('backup').value === provider) byId('backup').value = '';
  byId('fallback-order').hidden = !!group.client || !byId('fallback-enabled').checked;
  byId('add-account').disabled = !account || group.accounts.length >= 20;
  byId('remove-account').disabled = !account;
  servers = undefined;
  byId('server-field').hidden = provider !== 'compatible';
  byId('base-field').hidden = true;
  byId('base').required = provider === 'compatible';
  byId('base').value = account?.base ?? group.base;
  models = [];
  delete byId('model-note').dataset.failed;
  byId('other-model').value = '';
  renderModels(account?.model ?? group.model);
  renderEfforts(account?.effort ?? '');
  renderFast(!!account?.tier, account?.tier);
  byId('key').value = '';
  byId('key').placeholder = account?.savedKey ? 'Saved key available' : account?.environmentKey ? 'Key available from environment' : 'Enter API key';
  byId('remove-key').checked = false;
  byId('remove-key').disabled = !account?.savedKey;
  if (openedTab !== 'overview') loadModels(); else modelsAt = 0;
}

function addAccount() {
  const picker = byId('account');
  if (!Array.from(picker.options).some(({ value }) => value === '')) picker.add(new Option('New account', ''));
  picker.value = '';
  renderAccount();
  byId('account-name').focus();
  setChanged(true);
}

async function removeAccount() {
  const provider = byId('provider').value;
  const id = byId('account').value;
  const account = preferences.profiles[provider].accounts.find((entry) => entry.id === id);
  if (!account || !window.confirm('Remove “' + account.name + '” and its saved key from WormDive?')) return;
  const result = byId('settings-result');
  try {
    renderPrefs(await api.call('remove-account', { provider, id }), provider);
    result.textContent = 'Account removed.';
  } catch (error) {
    result.textContent = errorText(error);
  }
}

function setChanged(value) {
  changed = value;
  showSaveBar();
}

function showSaveBar() {
  const testable = openedTab === 'ai' && !byId('part-ai').hidden;
  byId('test-provider').hidden = !testable;
  byId('save-settings').hidden = byId('discard-settings').hidden = !changed;
  byId('save-bar').hidden = !changed && !testable && !byId('settings-result').textContent;
}

// One of the pages within a tab, such as the comparison of models.
function openPart(name) {
  const part = byId('part-' + name);
  for (const other of part.parentElement.querySelectorAll(':scope > .part')) other.hidden = other !== part;
  for (const button of part.parentElement.querySelectorAll('[data-part]')) button.setAttribute('aria-pressed', button.dataset.part === name);
  document.querySelector('.preferences-body').scrollTop = 0;
  if (part.id !== 'part-sound' && part.id !== 'part-speaking') audioPage.stop();
  loadPage();
  showSaveBar();
}

function loadPage() {
  const shown = (name) => !byId('part-' + name).hidden;
  if (openedTab === 'history') { if (shown('visual')) visualPage.load(); else showHistory(); }
  if (openedTab === 'ai' && shown('compare')) comparePage.load();
  if (openedTab === 'plugins') pluginPage.load();
  if (openedTab === 'personal') { memoryPage.load(); goalPage.load(); recipePage.load(); pluginPage.load(); }
  if (openedTab === 'connections') connectionPage.load();
  if (openedTab === 'games') gamePage.load();
  if (openedTab === 'about') { updatePage.load(); developerPage.load(); }
}

async function openTab(name) {
  openedTab = name;
  for (const tab of document.querySelectorAll('[data-tab]')) {
    const open = tab.dataset.tab === name;
    tab.setAttribute('aria-selected', open);
    tab.tabIndex = open ? 0 : -1;
    byId('tab-' + tab.dataset.tab).hidden = !open;
  }
  form.hidden = name === 'overview';
  byId('settings-result').textContent = '';
  document.querySelector('.preferences-body').scrollTop = 0;
  if (name !== 'voice') audioPage.stop();
  showSaveBar();
  loadPage();
  await refreshSettings();
  if (name === 'ai') offerSetup();
}

// Settings can also change by voice. What was changed here and is not saved yet stays.
async function refreshSettings() {
  if (openedTab === 'overview') return;
  if (!changed) {
    const next = await call('settings');
    if (next && !changed && JSON.stringify(next) !== JSON.stringify(preferences)) renderPrefs(next);
  }
  if (!modelsAt || (openedTab === 'ai' && (!models.length || Date.now() - modelsAt > 300_000))) loadModels();
}

byId('open-personality-file').addEventListener('click', () => call('open-personality'));

let savedNote;
async function save(test) {
  // A box that needs attention may be on another page.
  const wrong = [...form.elements].find((field) => field.willValidate && !field.checkValidity() && !field.closest('#macro-editor'));
  if (wrong) {
    openTab(wrong.closest('.tab').id.slice(4));
    if (wrong.closest('.part')) openPart(wrong.closest('.part').id.slice(5));
    wrong.reportValidity();
    return;
  }
  let well = false;
  const provider = byId('provider').value;
  const result = byId('settings-result');
  const testButton = byId('test-provider');
  testButton.disabled = true;
  result.textContent = test ? 'Testing the model…' : 'Saving…';
  showSaveBar();
  try {
    const next = await api.call('save', {
      provider, backup: byId('backup').value, accountId: byId('account').value || null, accountName: byId('account-name').value,
      priority: byId('priority').valueAsNumber, includeInFallback: byId('include-fallback').checked,
      fallbackEnabled: byId('fallback-enabled').checked,
      model: chosenModel(), ...(models.some(({ id }) => id === chosenModel()) && { blind: models.find(({ id }) => id === chosenModel()).images === false }), effort: byId('effort').value, tier: byId('fast').checked ? byId('fast').value : '', base: byId('base').value, key: byId('key').value,
      removeKey: byId('remove-key').checked, speed: byId('speed').value, tasksAtOnce: Number(byId('tasks-at-once').value), shortcut: keyBoxes.read(byId('shortcut')),
      // Unchanged text is left out, so it cannot undo what was changed by voice or in the file meanwhile.
      ...(byId('personality').value !== savedPersonality && { personality: byId('personality').value }), approvals: document.querySelector('input[name=approvals]:checked').value, ...Object.fromEntries(Object.entries(switches).map(([id, name]) => [name, byId(id).checked])),
      glowColor: byId('glow-color').value, glowStrength: byId('glow-strength').value, bubblePosition: byId('bubble-position').value, replyVoice: byId('reply-voice').value, ...audioPage.chosen, wakeWord: byId('wake-word').value,
      bindings: Object.fromEntries(Object.entries(bindingFields).map(([id, name]) => [name, keyBoxes.read(byId(id))])),
    });
    renderPrefs(next);
    result.textContent = test ? await api.call('test', provider) : 'Saved.';
    well = true;
  } catch (error) {
    result.textContent = errorText(error);
  } finally {
    testButton.disabled = false;
    showSaveBar();
    clearTimeout(savedNote);
    if (result.textContent === 'Saved.') savedNote = setTimeout(() => { if (result.textContent === 'Saved.') { result.textContent = ''; showSaveBar(); } }, 2500);
  }
  return well;
}

function answer(approved, choice) {
  const request = state.review ?? state.waiting;
  if (request) call(state.review ? 'review' : 'session', { id: request.id, approved, ...(choice && { choice }) });
}

// Where the tokens of a task went. The provider counts only whole calls, so the parts are estimates.
function spentText({ calls, spent: { input, output, cached, pictures, tools = 0, instructions = 0, request = 0, tier } }) {
  const count = (value) => Math.round(value).toLocaleString('en-US'), every = (tools + instructions + request) * calls;
  return count(input + output) + ' tokens: ' + count(input) + ' read by the AI' + (cached ? ' (' + count(cached) + ' of them repeated, which usually costs less)' : '') + ' and ' + count(output) + ' written by it. ' +
    'Each call carries about ' + count(tools) + ' for tools, ' + count(instructions) + ' for instructions, and ' + count(request) + ' for your request.' +
    (input - every > 500 ? ' About ' + count(input - every) + ' were earlier steps and what was on the screen' + (pictures ? ', with ' + pictures + (pictures === 1 ? ' picture' : ' pictures') : '') + '.' : '') +
    (tier ? ' Fast mode was on, which uses up the plan sooner.' : '');
}

function dayName(time) {
  const day = new Date(time), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : day.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', ...(day.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}

let historyEntries = [];
async function showHistory() {
  const entries = await call('history');
  if (!entries) return;
  historyEntries = entries;
  renderHistory();
}

function renderHistory() {
  const words = byId('history-find').value.toLowerCase().split(/\s+/).filter(Boolean);
  const entries = historyEntries.filter(({ request, result = '', steps = [] }) => words.every((word) => (request + ' ' + result + ' ' + steps.join(' ')).toLowerCase().includes(word)));
  const line = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
  let day;
  byId('history-list').replaceChildren(...entries.flatMap((entry) => {
    const row = document.createElement('details');
    row.className = 'history-entry';
    const title = line('summary', entry.request);
    title.append(line('small', [new Date(entry.time).toLocaleTimeString([], { timeStyle: 'short' }), entry.status, entry.seconds + ' s',
      !entry.calls ? 'no AI used' : 'used AI ' + (entry.calls === 1 ? 'once' : entry.calls + ' times')].join(' · ')));
    row.append(title);
    if (entry.steps?.length) row.append(line('p', 'Did: ' + entry.steps.join(', ') + '.'));
    if (entry.result) row.append(line('p', entry.result));
    if (entry.spent) row.append(line('p', spentText(entry)));
    const keep = Object.assign(line('button', 'Save as macro'), { type: 'button' });
    keep.addEventListener('click', async () => {
      await openTab('plugins');
      openPart('store');
      await pluginPage.load();
      if (!pluginPage.canMacro()) return;
      openPart('macros');
      pluginPage.edit({ name: entry.request.slice(0, 60), steps: entry.request.split('\n').filter(Boolean) });
    });
    row.append(keep);
    const before = day;
    day = dayName(entry.time);
    return day === before ? [row] : [Object.assign(line('h3', day), { className: 'day' }), row];
  }));
  if (!entries.length) byId('history-list').append(Object.assign(line('p', words.length ? 'No task has these words.' : 'Finished tasks will be listed here.'), { className: 'empty' }));
  byId('clear-history').disabled = !historyEntries.length;
}

byId('history-find').addEventListener('input', renderHistory);
byId('clear-history').addEventListener('click', async () => {
  if (!window.confirm('Delete the task history and the map of mouse and keyboard from this PC?')) return;
  await call('clear-history');
  showHistory();
});
for (const tab of document.querySelectorAll('[data-tab]')) tab.addEventListener('click', () => openTab(tab.dataset.tab));
document.querySelector('.tabs').addEventListener('keydown', (event) => {
  const tabs = [...document.querySelectorAll('[data-tab]')], at = tabs.indexOf(document.activeElement);
  const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
  if (at < 0 || next === undefined) return;
  event.preventDefault();
  const tab = tabs[(next + tabs.length) % tabs.length];
  tab.focus();
  openTab(tab.dataset.tab);
});
for (const button of document.querySelectorAll('[data-part]')) button.addEventListener('click', () => openPart(button.dataset.part));
// These boxes belong to something that is kept at once, or only choose what is shown.
const NOT_SAVED = '#part-compare, #part-visual, #part-recording, #tab-plugins, #tab-games, #dictionary, #history-find, #memory-text, #goal-list, #tab-connections';
for (const event of ['input', 'change']) form.addEventListener(event, ({ target }) => { if (!target.closest(NOT_SAVED)) setChanged(true); });
new MutationObserver(showSaveBar).observe(byId('settings-result'), { childList: true, characterData: true, subtree: true });
byId('discard-settings').addEventListener('click', () => { byId('settings-result').textContent = ''; renderPrefs(preferences); });
// The longer explanations open to the side with room, and close like a menu.
for (const help of document.querySelectorAll('.help')) help.addEventListener('toggle', () => help.classList.toggle('right', help.getBoundingClientRect().left < 370));
document.addEventListener('click', ({ target }) => { for (const help of document.querySelectorAll('.help[open]')) if (!help.contains(target)) help.open = false; });
document.addEventListener('keydown', ({ key }) => { if (key === 'Escape') for (const help of document.querySelectorAll('.help[open]')) { help.open = false; help.firstElementChild.focus(); } });
for (const example of document.querySelectorAll('[data-example]')) example.addEventListener('click', () => call('compose', example.textContent));
window.addEventListener('focus', refreshSettings);
form.addEventListener('submit', (event) => { event.preventDefault(); save(false); });
byId('test-provider').addEventListener('click', async () => { const well = await save(true); document.dispatchEvent(new CustomEvent('tested', { detail: !!well })); });
byId('copy-mcp').addEventListener('click', async () => {
  try {
    await api.call('mcp');
    byId('settings-result').textContent = 'MCP settings copied.';
  } catch (error) { byId('settings-result').textContent = errorText(error); }
});
byId('family').addEventListener('change', () => { renderMethods(); renderAccounts(); });
byId('provider').addEventListener('change', renderAccounts);
byId('account').addEventListener('change', renderAccount);
byId('model').addEventListener('change', () => {
  byId('other-model-field').hidden = byId('model').value !== OTHER;
  if (byId('model').value === OTHER) byId('other-model').focus();
  renderEfforts(byId('effort').value);
  renderFast(byId('fast').checked);
});
byId('open-client').addEventListener('click', async () => {
  await call('open-client', { provider: byId('provider').value, base: byId('base').value });
  byId('model-note').textContent = 'Sign in in the browser. Then choose “Save and test”.';
});
byId('choose-client').addEventListener('click', async () => {
  const file = await call('choose-client');
  if (!file) return;
  byId('base').value = file;
  setChanged(true);
  loadModels();
});
byId('key').addEventListener('change', loadModels);
byId('base').addEventListener('change', loadModels);
byId('server').addEventListener('change', () => {
  const other = byId('server').value === OTHER;
  byId('base-field').hidden = !other;
  byId('base').value = other ? '' : byId('server').value;
  if (other) byId('base').focus(); else loadModels();
});
byId('add-account').addEventListener('click', addAccount);
byId('remove-account').addEventListener('click', removeAccount);
byId('fallback-enabled').addEventListener('change', () => {
  byId('fallback-order').hidden = !byId('fallback-enabled').checked;
});
byId('preview').addEventListener('click', () => call('preview', true));
byId('preview-off').addEventListener('click', () => call('preview', false));
byId('stop').addEventListener('click', () => call('stop'));
byId('clear').addEventListener('click', () => call('clear'));
displaySelect.addEventListener('change', () => call('display', displaySelect.value));
api.on('state', render);
api.on('frame', (data) => {
  if (!state?.preview && !state?.session) return;
  const frame = byId('frame');
  frame.src = 'data:image/jpeg;base64,' + data;
  frame.hidden = false;
  byId('empty-preview').hidden = true;
});
byId('need-name').addEventListener('change', () => { byId('wake-word').disabled = !byId('need-name').checked; });
call('settings').then((value) => { if (value) renderPrefs(value); });
call('state').then((value) => { if (value && !state) render(value); });

