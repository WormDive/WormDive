// What WormDive keeps of the screen, on the Personal page, Memory.
(() => {
  const { call, on } = window.wormdive, byName = (name) => document.getElementById('diary-' + name), note = byName('note');
  const fields = { on: byName('on'), minutes: byName('minutes'), skip: byName('skip'), covered: byName('covered') };
  const act = (value) => call('watching', value).then((view) => { note.textContent = ''; show(view); }, (error) => { note.textContent = errorText(error); });
  function show({ diary, minutes, skip, covered, watches }) {
    fields.on.checked = diary;
    fields.covered.checked = covered;
    fields.minutes.value = minutes;
    // Not while the user is typing there.
    if (document.activeElement !== fields.skip) fields.skip.value = skip;
    watchCard.show(watches);
  }
  fields.on.addEventListener('change', () => act({ what: 'set', on: fields.on.checked }));
  fields.covered.addEventListener('change', () => act({ what: 'set', covered: fields.covered.checked }));
  fields.minutes.addEventListener('change', () => act({ what: 'set', minutes: Number(fields.minutes.value) }));
  fields.skip.addEventListener('change', () => act({ what: 'set', skip: fields.skip.value.trim() }));

  // What it watches for, below that.
  const watchCard = (() => {
    const byName = (name) => document.getElementById('watch-' + name), card = byName('card'), list = byName('list'), all = byName('stop-all'), note = byName('note');
    const rows = new Map(), MINUTE = 60_000;
    let timer;

    const add = (parent, tag, className) => { const element = document.createElement(tag); if (className) element.className = className; parent.append(element); return element; };
    // Only what is different is written, so that nothing moves or is read out again.
    const write = (element, text) => { if (element.textContent !== text) element.textContent = text; };
    const words = (value) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';

    function left(until) {
      const minutes = Math.ceil((until - Date.now()) / MINUTE), hours = Math.floor(minutes / 60);
      if (!Number.isFinite(until)) return '';
      if (minutes < 1) return 'ends now';
      return [hours && hours + ' h', minutes % 60 && minutes % 60 + ' min'].filter(Boolean).join(' ') + ' left';
    }
    // The time left is worked out here, at each full minute of one of them.
    function tick() {
      clearTimeout(timer);
      let next = Infinity;
      for (const { time, until } of rows.values()) {
        write(time, left(until));
        if (until > Date.now()) next = Math.min(next, (until - Date.now()) % MINUTE + 50);
      }
      if (next < Infinity) timer = setTimeout(tick, next);
    }

    async function stop(ids) {
      try {
        // One by one, because stopping without a name ends the diary too.
        let view;
        for (const id of ids) view = await call('watching', { what: 'stop', id });
        note.textContent = '';
        if (view) show(view.watches);
      } catch (error) { note.textContent = errorText(error); }
    }

    function create(id) {
      const item = add(list, 'li'), text = add(item, 'div'), button = add(item, 'button', 'plain remove');
      // Titles and requests may run from right to left. That must not turn around the words next to them.
      const say = add(add(text, 'p', 'watch-say'), 'bdi'), where = add(add(text, 'p', 'watch-where hint'), 'bdi');
      const facts = add(text, 'p', 'hint'), how = add(facts, 'span'), time = add(facts, 'span', 'watch-time');
      const then = add(text, 'p', 'hint'), when = add(then, 'span'), what = add(then, 'bdi'), lost = add(text, 'p', 'watch-lost hint');
      item.tabIndex = -1;
      button.type = 'button';
      button.textContent = 'Stop';
      // The second click of a double click would hit the one that moves up.
      button.addEventListener('click', (event) => { if (event.detail < 2) stop([id]); });
      return { item, button, say, where, how, time, then, when, what, lost };
    }

    function fill(row, watch) {
      const say = words(watch.say) || 'Something you asked for', where = words(watch.where), how = words(watch.how), then = words(watch.then), { asked, most } = watch.looks ?? {};
      row.until = watch.until;
      write(row.say, say);
      write(row.where, where);
      row.where.title = where;
      row.where.parentElement.hidden = !where;
      const facts = [how && how[0].toUpperCase() + how.slice(1), Number.isFinite(asked) && Number.isFinite(most) && asked + ' of ' + most + ' looks used', watch.macro ? 'until you pause it' : watch.again ? 'tells you every time' : 'tells you once'].filter(Boolean).join(' · ');
      write(row.how, facts[0].toUpperCase() + facts.slice(1) + (left(watch.until) && ' · '));
      write(row.when, watch.again ? 'Each time: ' : 'Then: ');
      write(row.what, then);
      row.then.hidden = !then;
      write(row.lost, 'WormDive can’t see it now. Bring the window back into view, and watching goes on.');
      row.lost.hidden = !watch.lost;
      row.button.setAttribute('aria-label', 'Stop watching for: ' + say);
    }

    function show(watches) {
      watches = Array.isArray(watches) ? watches.filter((watch) => watch?.id) : [];
      const focused = document.activeElement, order = [...rows.values()], at = order.findIndex(({ item }) => item.contains(focused)), onAll = focused === all;
      for (const [id, { item }] of rows) if (!watches.some((watch) => watch.id === id)) { item.remove(); rows.delete(id); }
      for (const watch of watches) {
        if (!rows.has(watch.id)) rows.set(watch.id, create(watch.id));
        fill(rows.get(watch.id), watch);
      }
      card.hidden = !watches.length;
      all.hidden = watches.length < 2;
      tick();
      // The keyboard stays near where it was, but never lands on a button that would do something else.
      if (at >= 0 && !order[at].item.isConnected || onAll && all.hidden) {
        const near = [...order.slice(Math.max(at, 0)), ...order.slice(0, Math.max(at, 0)).reverse()].find(({ item }) => item.isConnected);
        (near?.item ?? byName('before')).focus({ preventScroll: !near });
      }
    }

    all.addEventListener('click', () => stop([...rows.keys()]));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
    return { show };
  })();

  on('watching', show);
  act({ what: 'view' });
})();
