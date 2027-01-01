// The steps WormDive can repeat without the AI, with how well each of them works.
const recipePage = (() => {
  const { call } = window.wormdive;
  const byId = (id) => document.getElementById(id);

  function state({ ready, tries, wins, fails, ms, shown }) {
    if (shown) return 'shown by you, ' + state({ ready, tries, wins, fails, ms });
    if (fails >= 2) return 'stopped working, so the AI does it the next time';
    if (!ready) return 'waits until the same steps worked twice';
    if (!tries) return 'not used yet';
    return 'worked ' + wins + ' of ' + tries + (tries === 1 ? ' time' : ' times') + (ms ? ', about ' + (ms / 1000).toFixed(1) + ' s' : '');
  }

  const inWords = (step) => step.startsWith('{') ? Object.entries(JSON.parse(step)).map(([key, value]) => key === 'do' ? String(value).replace(/_/g, ' ') : typeof value === 'string' ? '“' + value + '”' : Array.isArray(value) ? value.join('+') : '').filter(Boolean).join(' ') : step.replace(/_/g, ' ');
  const setback = ({ app, tried, worked, wrong, place }) => ({
    name: tried.map(inWords).join(', ') + (app ? ' in ' + app : ''),
    about: wrong ? ' was not what you wanted' : ' did not work. ' + (worked.length ? 'Instead: ' + worked.map(inWords).join(', ') : place ? 'A click on the place in the picture did' : 'Nothing else was found yet'),
  });

  function render(all) {
    const items = all.filter((item) => !item.setback), failed = all.filter((item) => item.setback);
    byId('setback-list').replaceChildren(...failed.map((item) => {
      const { name, about } = setback(item), row = document.createElement('li'), text = document.createElement('span');
      text.append(name, Object.assign(document.createElement('small'), { className: 'muted', textContent: about }));
      const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'plain remove', textContent: 'Remove' });
      remove.setAttribute('aria-label', 'Remove “' + name + '”');
      remove.addEventListener('click', () => act({ what: 'remove-setback', id: item.id }));
      row.append(text, remove);
      return row;
    }));
    byId('setbacks').hidden = !failed.length;
    byId('recipe-list').replaceChildren(...items.map((item) => {
      const row = document.createElement('li'), about = document.createElement('span');
      about.append(item.name, Object.assign(document.createElement('small'), { className: 'muted', textContent: item.say ? item.means ? ' means “' + item.means + '”' : ' goes to the AI' : ' ' + item.steps + (item.steps === 1 ? ' step, ' : ' steps, ') + state(item) }));
      const button = (label, what) => {
        const made = Object.assign(document.createElement('button'), { type: 'button', className: what === 'remove' ? 'plain remove' : 'plain', textContent: label });
        made.setAttribute('aria-label', label + ' “' + item.name + '”');
        made.addEventListener('click', () => act(item.say ? { what, say: item.say } : { what, id: item.id }));
        return made;
      };
      row.append(about, ...(item.earlier ? [button('Use earlier steps', 'back')] : []), button('Remove', 'remove'));
      return row;
    }));
    byId('recipe-empty').hidden = items.length > 0;
    byId('clear-recipes').disabled = !all.length;
  }

  async function act(request) {
    try {
      render(await call('recipes', request));
      byId('recipe-note').textContent = '';
    } catch (error) { byId('recipe-note').textContent = errorText(error); }
  }

  byId('clear-recipes').addEventListener('click', () => {
    if (window.confirm('Delete all steps and wordings that WormDive has learned?')) act({ what: 'clear' });
  });
  byId('show-task').addEventListener('click', async () => {
    try { await call('showing', { what: 'start' }); byId('recipe-note').textContent = ''; }
    catch (error) { byId('recipe-note').textContent = errorText(error); }
  });
  return { load: () => act({ what: 'list' }) };
})();
