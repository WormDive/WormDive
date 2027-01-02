// The goals that take days: how far each of them is, with a way to change, finish, and delete them.
const goalPage = (() => {
  const { call } = window.wormdive;
  const byId = (id) => document.getElementById(id);
  const make = (tag, text = '', className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
  const button = (text, name, run, className = '') => {
    const made = Object.assign(make('button', text, className), { type: 'button' });
    made.setAttribute('aria-label', text + ', ' + name);
    made.addEventListener('click', run);
    return made;
  };
  const day = (time) => new Date(time).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });

  function field(goal, name, label, hint) {
    const row = make('label', label + ' '), input = Object.assign(document.createElement('input'), { value: goal[name], maxLength: 200, placeholder: hint });
    input.dataset.field = name;
    input.setAttribute('aria-label', label + ', ' + goal.text);
    const save = async () => {
      const wanted = input.value;
      if (wanted === goal[name]) return;
      try {
        const now = (await call('goals', { what: 'change', id: goal.id, [name]: wanted })).find(({ id }) => id === goal.id);
        goal[name] = now[name];
        // Only this field changes, so that a click on a button right after typing still meets it.
        if (input.value === wanted) input.value = now[name];
        if (name === 'text') input.closest('details').querySelector('summary').textContent = now.text;
        byId('goals-note').textContent = 'Saved.';
      } catch (error) { byId('goals-note').textContent = errorText(error); }
    };
    input.addEventListener('change', save);
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      // Enter would save the settings and close them.
      event.preventDefault();
      save();
    });
    row.append(input);
    return row;
  }

  function steps(goal, part, heading, entries) {
    if (!entries.length) return [];
    const list = make('ul', '', 'memory');
    list.setAttribute('aria-label', heading + ', ' + goal.text);
    list.append(...entries.map((text, index) => {
      const row = document.createElement('li');
      row.append(make('span', text), button('Remove', text, () => act({ what: 'remove-step', id: goal.id, part, index }), 'plain remove'));
      return row;
    }));
    return [make('h4', heading), list];
  }

  function entry(goal) {
    const { id, text, done, before, state, where, failed, seen, finished, rests } = goal;
    const box = make('details', '', 'group'), head = make('div', '', 'tab-head'), actions = make('div', '', 'account-actions');
    box.dataset.id = id;
    box.append(make('summary', text + (finished ? ' (done)' : rests ? ' (resting)' : '')));
    actions.append(finished ? button('Open again', text, () => act({ what: 'reopen', id }), 'plain') : button('It is done', text, () => act({ what: 'finish', id }), 'plain'),
      button('Delete', text, () => { if (window.confirm('Delete what WormDive keeps about “' + text + '”?')) act({ what: 'remove', id }); }, 'plain remove'));
    head.append(make('p', 'Last worked on ' + day(seen) + (where ? ', in ' + where : ''), 'muted'), actions);
    box.append(head);
    if (state) box.append(make('p', 'How it stood: ' + state));
    if (!finished) box.append(field(goal, 'text', 'Goal', ''), field(goal, 'next', 'Next step', 'Not known yet'), field(goal, 'proof', 'It is done when', 'Not known yet'));
    box.append(...steps(goal, 'done', before ? 'Done, and ' + before + ' before' : 'Done', done), ...steps(goal, 'failed', 'Did not work', failed.map(({ step, why }) => step + (why ? ': ' + why : ''))));
    return box;
  }

  function render(goals) {
    const list = byId('goal-list'), active = list.contains(document.activeElement) ? document.activeElement : null;
    // What was open stays open, and the keyboard stays where it was.
    const open = new Set([...list.children].filter((one) => one.open).map(({ dataset }) => dataset.id)), at = active?.closest('details').dataset.id, name = active?.dataset.field;
    list.replaceChildren(...goals.map((goal) => Object.assign(entry(goal), { open: open.has(String(goal.id)) })));
    if (active) {
      const box = [...list.children].find(({ dataset }) => dataset.id === at);
      (box?.querySelector(name ? '[data-field="' + name + '"]' : 'summary') ?? byId('goals-title')).focus();
    }
    byId('goals-empty').hidden = goals.length > 0;
    byId('clear-goals').disabled = !goals.length;
  }

  async function act(request) {
    try {
      render(await call('goals', request));
      byId('goals-note').textContent = '';
    } catch (error) { byId('goals-note').textContent = errorText(error); }
  }

  byId('clear-goals').addEventListener('click', async () => {
    if (!window.confirm('Delete all goals and how far you are with them?')) return;
    await act({ what: 'clear' });
    byId('goals-title').focus();
  });
  return { load: () => act({ what: 'list' }) };
})();
