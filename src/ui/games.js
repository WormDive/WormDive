// The Games page in Settings: what WormDive can play, how to teach it, and what others shared.
const gamePage = (() => {
  const { call, on } = window.wormdive;
  const byId = (id) => document.getElementById(id);
  let view = null, shown = false, sharing = null, asking = false;

  const make = (tag, text = '', className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
  const button = (text, run, { name, plain, remove, off } = {}) => {
    const made = Object.assign(make('button', text, remove ? 'plain remove' : plain ? 'plain' : ''), { type: 'button', disabled: !!off });
    if (name) made.setAttribute('aria-label', text + ', ' + name);
    made.addEventListener('click', run);
    return made;
  };
  const time = (seconds) => seconds < 90 ? Math.round(seconds) + ' s' : Math.round(seconds / 60) + ' min';

  // Small gray pictures, one byte for each point.
  function picture({ picture: data, columns, rows }) {
    const canvas = Object.assign(document.createElement('canvas'), { width: columns, height: rows, className: 'game-picture' });
    const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0)), context = canvas.getContext('2d'), image = context.createImageData(columns, rows);
    bytes.forEach((value, i) => image.data.set([value, value, value, 255], i * 4));
    context.putImageData(image, 0, 0);
    return canvas;
  }

  // How long rounds last, over the time it practiced.
  function chart(history, name) {
    const SVG = 'http://www.w3.org/2000/svg', width = 560, height = 110, left = 34, bottom = 18;
    const part = (tag, attributes, text) => { const made = document.createElementNS(SVG, tag); for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, value); if (text) made.textContent = text; return made; };
    const last = Math.max(1, history.at(-1).at), most = Math.max(1, ...history.map(({ average }) => average));
    const x = (at) => left + at / last * (width - left - 8), y = (value) => height - bottom - value / most * (height - bottom - 12);
    const picture = part('svg', { viewBox: '0 0 ' + width + ' ' + height, class: 'game-chart', role: 'img', 'aria-label': name + ': rounds lasted ' + history[0].average + ' s at first and ' + history.at(-1).average + ' s at the end.' });
    for (const value of [0, most]) picture.append(part('line', { x1: left, x2: width - 8, y1: y(value), y2: y(value), class: 'grid' }), part('text', { x: left - 5, y: y(value) + 4, 'text-anchor': 'end' }, Math.round(value) + ' s'));
    picture.append(part('text', { x: left, y: height - 3 }, 'Start'), part('text', { x: width - 8, y: height - 3, 'text-anchor': 'end' }, time(last) + ' of practice'));
    picture.append(part('polyline', { points: history.map(({ at, average }) => x(at).toFixed(1) + ',' + y(average).toFixed(1)).join(' ') }));
    const dot = part('circle', { r: 4, visibility: 'hidden' }), about = make('p', 'Average length of the last rounds', 'hint');
    picture.append(dot);
    picture.addEventListener('pointermove', (event) => {
      const box = picture.getBoundingClientRect(), at = ((event.clientX - box.left) / box.width * width - left) / (width - left - 8) * last;
      const near = history.reduce((best, point) => Math.abs(point.at - at) < Math.abs(best.at - at) ? point : best);
      for (const [key, value] of [['cx', x(near.at)], ['cy', y(near.average)], ['visibility', 'visible']]) dot.setAttribute(key, value);
      about.textContent = 'After ' + time(near.at) + ': rounds of ' + near.average + ' s on average';
    });
    picture.addEventListener('pointerleave', () => { dot.setAttribute('visibility', 'hidden'); about.textContent = 'Average length of the last rounds'; });
    const all = make('div');
    all.append(picture, about);
    return all;
  }

  function describe(game) {
    const parts = [];
    if (game.score) parts.push('Rounds last about ' + game.score + ' s' + (game.random ? '. Random keys last ' + game.random + ' s' : ''));
    if (game.mastered) parts.push('In practice every round went on until the longest time WormDive tries, so more practice is not needed');
    else if (game.ready && !game.score) parts.push('Copies how you play. Practice makes it better');
    else if (!game.ready && game.stills.length > 1 && !game.end) parts.push('Click the picture that shows the end of a round');
    else if (!game.ready) parts.push('Has not learned anything yet');
    if (game.practiced) parts.push('Practiced ' + time(game.practiced));
    if (game.recorded) parts.push('Watched you for ' + time(game.recorded));
    return parts.join('. ') + '.';
  }

  // A shared game has no version number, so the day it was shared tells how new it is.
  const day = (made) => new Date(made + 'T00:00').toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
  function origin({ authors, made }) {
    const line = make('p', '', 'muted');
    line.append(authorLine(authors), made ? ', version of ' + day(made) : '');
    return line;
  }

  function progress(running) {
    const box = make('div', '', 'group'), now = running.progress, line = make('p', running.note);
    if (now?.seconds) line.textContent += ' ' + time(now.seconds) + ' so far.';
    if (now?.round && running.what === 'practice') line.textContent += ' Round ' + now.round + ', ' + time(now.left) + ' left.' + (now.best === null ? '' : ' Best version: ' + now.best + ' s.');
    line.setAttribute('role', 'status');
    box.append(line);
    if (now?.share !== undefined) box.append(Object.assign(document.createElement('progress'), { max: 1, value: now.share, ariaLabel: 'Learning' }));
    box.append(button('Stop', () => act({ what: 'stop' })));
    return box;
  }

  function choices(game) {
    const box = make('div', '', 'group'), row = make('div', '', 'game-pictures');
    box.append(make('p', game.end ? 'The end of a round can be changed. Click the picture that shows it.' : 'Which picture shows the end of a round?'));
    game.stills.forEach((still, index) => {
      const made = button('', () => act({ what: 'learn', id: game.id, still: index }));
      made.setAttribute('aria-label', 'Picture ' + (index + 1) + ', seen ' + still.times + (still.times === 1 ? ' time' : ' times'));
      made.append(picture(still), make('small', still.times + '×', 'muted'));
      row.append(made);
    });
    box.append(row, button('None of these', () => act({ what: 'learn', id: game.id, still: null }), { plain: true }));
    return box;
  }

  function card(game) {
    const box = make('article', '', 'card'), title = make('div'), busy = !!view.running, name = game.name;
    title.append(make('strong', name), make('span', ' ' + game.app, 'muted'));
    box.append(title, ...(game.from === 'shared' ? [origin(game)] : []), make('p', describe(game), 'muted'));
    if (view.running?.id === game.id) { box.append(progress(view.running)); if (game.history.length > 2) box.append(chart(game.history, name)); return box; }
    const row = make('div', '', 'account-actions game-actions');
    if (game.ready) row.append(button('Play', () => act({ what: 'play', id: game.id }), { name, off: busy }));
    if (view.trains && game.from !== 'shared') {
      row.append(button(game.recorded ? 'Watch me play more' : 'Watch me play', () => act({ what: 'record', id: game.id }), { name, off: busy }));
      if (game.canPractice) {
        const minutes = document.createElement('select');
        minutes.setAttribute('aria-label', 'How long to practice');
        for (const count of [2, 5, 15, 30, 60]) minutes.append(new Option(count + ' min', count, count === 5, count === 5));
        row.append(button('Practice', () => act({ what: 'practice', id: game.id, minutes: Number(minutes.value) }), { name, off: busy }), minutes);
      }
      if (game.score) row.append(button('Share', () => share(game.id), { name, plain: true, off: busy }));
    }
    if (game.versions.length) row.append(button('Use earlier version', () => act({ what: 'back', id: game.id }), { name, plain: true, off: busy }));
    if (game.recorded) row.append(button('Delete recording', () => window.confirm('Delete what WormDive recorded of “' + name + '”? What it learned stays.') && act({ what: 'forget', id: game.id }), { name, remove: true, off: busy }));
    row.append(button('Delete', () => window.confirm('Delete “' + name + '” and everything WormDive learned about it?') && act({ what: 'remove', id: game.id }), { name, remove: true, off: busy }));
    box.append(row);
    if (view.trains && game.stills.length && !busy) {
      if (!game.end) box.append(choices(game));
      else { const more = make('details'); more.append(make('summary', 'End of a round'), choices(game)); box.append(more); }
      if (game.end && !game.canPractice) box.append(make('p', 'WormDive did not see how a new round starts. Watch once more, and start the next round with a key or a click.', 'hint'));
    }
    if (game.history.length > 2) box.append(chart(game.history, name));
    if (sharing?.id === game.id) box.append(sharing.box);
    return box;
  }

  async function share(id) {
    const about = await act({ what: 'preview', id }, true);
    if (!about) return;
    const box = make('div', '', 'group'), list = make('ul');
    for (const line of ['Name: ' + about.name, 'App: ' + about.app, 'Day: ' + day(about.made), 'Length of a round: ' + about.score + ' s', 'Practice: ' + about.minutes + ' min', 'Keys: ' + about.moves.join(', '), ...(about.restart ? ['Starts the next round with: ' + about.restart] : []), 'The numbers of the trained net, ' + Math.round(about.size / 1000) + ' KB', about.end ? 'These pictures of how the game usually looks and of the end of a round:' : 'This picture of how the game usually looks:']) list.append(make('li', line));
    box.append(make('p', 'The file contains this and nothing else. Nothing is sent. You decide where the file goes. The page about trained games on GitHub explains how to add it for everyone.'), list);
    const [first] = about.authors, names = make('div', '', 'two-columns');
    const field = (text, value, most) => { const label = make('label', text), input = Object.assign(document.createElement('input'), { value, maxLength: most, spellcheck: false }); label.append(input); names.append(label); return input; };
    const name = field('Your name (optional)', first?.name ?? '', 60), github = field('Your GitHub name (optional)', first?.github ?? '', 39);
    const pictures = make('div', '', 'game-pictures'), row = make('div', '', 'account-actions');
    pictures.append(picture(about), ...(about.end ? [picture(about.end)] : []));
    box.append(pictures, names, make('p', 'These go into the file as its author, for everyone to see. The shared list only takes games with a name.', 'hint'));
    row.append(button('Save file', async () => { const account = github.value.trim().replace(/^@/, ''), person = name.value.trim() || account;
      if (await act({ what: 'share', id, by: person ? [{ name: person, ...(account && { github: account }) }] : [] }, true)) { sharing = null; render(); } }), button('Cancel', () => { sharing = null; render(); }, { plain: true }));
    box.append(row);
    sharing = { id, box };
    render();
  }

  function render() {
    byId('game-list').replaceChildren(...view.games.map(card));
    if (!view.games.length) byId('game-list').append(make('p', 'No games yet.', 'empty'));
    byId('teach-game').hidden = !view.trains;
    byId('game-plugin').hidden = view.trains;
    byId('add-game').disabled = !!view.running;
    byId('shared-games').replaceChildren(...view.shared.games.map((game) => {
      const box = make('article', '', 'card tab-head'), about = make('div');
      about.append(make('strong', game.name), make('span', ' ' + game.app, 'muted'), origin(game), make('p', 'Rounds last about ' + game.score + ' s. ' + Math.round(game.size / 1000) + ' KB', 'muted'));
      box.append(about, button('Download', () => act({ what: 'get', id: game.id }), { name: game.name }));
      return box;
    }));
    if (!view.shared.games.length) byId('shared-games').append(make('p', view.shared.error || 'Nothing here yet. You can be the first to share one.', view.shared.error ? 'muted' : 'empty'));
  }

  // raw: the answer is not the page itself.
  async function act(request, raw) {
    try {
      byId('game-note').textContent = '';
      const answer = await call('games', request);
      if (raw) return answer;
      view = answer;
      render();
      return true;
    } catch (error) {
      byId('game-note').textContent = errorText(error);
      if (!raw) refresh();
      return null;
    }
  }

  async function setups(request) {
    const list = await call('game-setups', request);
    byId('game-setups').hidden = !list.length;
    byId('setup-list').replaceChildren(...list.map(({ id, name, asked, result, when }) => {
      const row = make('div', '', 'tab-head'), about = make('p', name);
      about.append(make('small', ' ' + [asked && '“' + asked + '”', result, day(when)].filter(Boolean).join(', '), 'muted'));
      row.append(about, button('Remove', () => setups({ remove: true, id }), { name, remove: true }));
      return row;
    }));
  }
  byId('clear-setups').addEventListener('click', () => { if (window.confirm('Delete what worked in all games?')) setups({ remove: true }); });

  // Many changes can come in a row while it practices.
  async function refresh() {
    if (!shown || asking) return;
    asking = true;
    try { view = await call('games', { what: 'list' }); await setups(); if (!document.activeElement?.closest('#game-list select')) render(); } catch { /* The next change tries again. */ }
    setTimeout(() => { asking = false; }, 500);
  }

  async function windows() {
    const list = await act({ what: 'windows' }, true) ?? [], box = byId('game-window'), before = box.value;
    box.replaceChildren(...list.map(({ handle, title, app }) => new Option(title === app ? title : title + ' (' + app + ')', handle)));
    if (list.some(({ handle }) => handle === before)) box.value = before;
  }

  byId('game-window').addEventListener('mousedown', windows);
  byId('game-window').addEventListener('change', () => { if (!byId('game-name').value) byId('game-name').value = byId('game-window').selectedOptions[0]?.textContent.replace(/ \([^)]*\)$/, '').slice(0, 60) ?? ''; });
  byId('add-game').addEventListener('click', async () => {
    const handle = byId('game-window').value, name = byId('game-name').value.trim();
    if (!handle || !name) { byId('game-note').textContent = 'Choose the window of the game and give it a name.'; return; }
    if (await act({ what: 'add', handle, name }, true)) { byId('game-name').value = ''; act({ what: 'list' }); }
  });
  byId('get-game-training').addEventListener('click', () => { openTab('plugins'); openPart('store'); });
  byId('check-games').addEventListener('click', () => act({ what: 'check' }));
  on('games-changed', refresh);
  return { load: () => { shown = true; act({ what: 'list' }); setups().catch(() => {}); windows(); objectPage.load(); } };
})();
