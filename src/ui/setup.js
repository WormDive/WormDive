// Takes somebody through connecting an AI, one step at a time. Each step rings the place it is about.
(() => {
  const { call: ask, on } = window.wormdive;
  const byId = (id) => document.getElementById(id);
  const card = byId('setup'), buttons = byId('setup-buttons');
  let step = '', free = false, turn = 0;

  // The place the step is about, in the same yellow that marks things on the screen.
  function ring(...ids) {
    for (const old of document.querySelectorAll('.ringed')) old.classList.remove('ringed');
    for (const id of ids) byId(id).classList.add('ringed');
    if (ids.length) byId(ids[0]).scrollIntoView({ block: 'nearest' });
  }

  const button = (text, act, first) => {
    const made = Object.assign(document.createElement('button'), { type: 'button', textContent: text, className: first ? 'primary' : '' });
    made.addEventListener('click', act);
    return made;
  };
  const provider = () => byId('provider').value, client = () => preferences.profiles[provider()].client;

  async function show(next, quiet) {
    const mine = ++turn;
    step = next;
    card.hidden = false;
    byId('setup-open').hidden = true;
    const { title, text, button: label, go } = await ask('setup', { what: 'step', step, provider: provider(), free, quiet: !!quiet });
    if (mine !== turn) return;
    byId('setup-title').textContent = title;
    byId('setup-text').textContent = text;
    const own = label ? [button(label, () => act(go), true)] : [];
    buttons.replaceChildren(...step === 'choose' ? choices() : own, ...step === 'choose' || step === 'done' ? [] : [button('Choose another way', () => show('choose'))]);
    ring(...{ company: ['family'], key: ['key'], test: ['test-provider'], failed: ['settings-result', 'test-provider'] }[step] ?? []);
    if (step === 'key') byId('key').focus();
    if (step !== 'key' && step !== 'company') card.scrollIntoView({ block: 'nearest' });
  }

  function pick(id) {
    byId('family').value = preferences.profiles[id].family;
    byId('family').dispatchEvent(new Event('change'));
    byId('provider').value = id;
    byId('provider').dispatchEvent(new Event('change'));
    setChanged(true);
  }

  const choices = () => [
    ['A Claude plan', () => begin('claude')], ['A ChatGPT plan', () => begin('codex')],
    ['An API key', () => { free = false; show('company'); }], ['None of these. Show me a free one', () => { free = true; pick('google'); show('key'); }],
  ].map(([text, act]) => button(text, act));

  // With a program of the user, such as Claude Code
  async function begin(id) {
    free = false;
    pick(id);
    await show('look', true);
    const state = await ask('setup', { what: 'look', provider: id });
    if (step === 'look') follow(state);
  }

  async function follow(state) {
    if (state !== 'ready') return show(state);
    await show('ready');
    modelsAt = 0;
    await loadModels();
    finish(await save(true));
  }
  const finish = (well) => show(well ? 'done' : 'failed');

  async function act(what) {
    try {
      await ask('setup', { what, provider: provider() });
      if (what === 'sign-in') show('waiting');
    } catch (error) { byId('setup-text').textContent = errorText(error); }
  }

  function close() {
    turn++;
    step = '';
    card.hidden = true;
    byId('setup-open').hidden = false;
    ring();
    ask('setup', { what: 'stop' });
  }

  byId('setup-open').addEventListener('click', () => show('choose'));
  byId('setup-close').addEventListener('click', close);
  const chosen = () => { if (step === 'company' || step === 'key' && !free) client() ? begin(provider()) : provider() === 'compatible' ? close() : show('key'); };
  // Somebody who chooses by hand meanwhile goes on from there.
  byId('family').addEventListener('change', (event) => { if (event.isTrusted) chosen(); });
  byId('provider').addEventListener('change', (event) => { if (event.isTrusted) chosen(); });
  byId('key').addEventListener('change', () => { if (step === 'key' && byId('key').value.trim()) show('test'); });
  document.addEventListener('tested', ({ detail }) => { if (['key', 'test', 'failed'].includes(step)) finish(detail); });
  // Opens the page that was asked for and marks the place on it for a while.
  let marked;
  async function go({ tab, part, id }) {
    await openTab(tab);
    if (part) openPart(part);
    if (step) return;
    const box = id && byId(id), place = box ? box.closest('label') ?? box : null;
    if (!place?.checkVisibility()) return;
    clearTimeout(marked);
    for (const old of document.querySelectorAll('.ringed')) old.classList.remove('ringed');
    place.classList.add('ringed');
    place.scrollIntoView({ block: 'center' });
    marked = setTimeout(() => place.classList.remove('ringed'), 12_000);
  }

  on('setup', async ({ provider: id, state, start, go: place }) => {
    if (place) return go(place);
    // Nothing was installed for a long time: look again instead of asking for a sign-in.
    if (!start) return void (step && provider() === id && (state === 'late' && step === 'missing' ? begin(id) : follow(state)));
    await openTab('ai');
    openPart('ai');
    if (id) begin(id); else show('choose');
  });
  // The first time, it is there without being asked for.
  window.offerSetup = () => { if (!step && !preferences.ready && card.dataset.offered !== 'true') { card.dataset.offered = 'true'; show('choose'); } };
})();
