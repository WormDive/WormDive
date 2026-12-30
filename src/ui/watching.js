// The eye in the bar: something on the screen is being watched. A click ends it.
(() => {
  const api = window.wormdive, button = document.getElementById('hud-watching'), SHOWN = 3, LONGEST = 80;
  const short = (text) => { const letters = [...String(text).replace(/\s+/g, ' ').trim()]; return letters.length > LONGEST ? letters.slice(0, LONGEST).join('').trimEnd() + '…' : letters.join(''); };
  function show({ watching }) {
    const { diary, count, says } = watching ?? {};
    button.hidden = !diary && !count;
    if (button.hidden) return;
    const lines = [], known = Array.isArray(says) ? says.map(short).filter(Boolean) : [];
    if (count && known.length) {
      lines.push('Watching for:', ...known.slice(0, SHOWN).map((say) => '• ' + say));
      if (count > Math.min(known.length, SHOWN)) lines.push('and ' + (count - Math.min(known.length, SHOWN)) + ' more');
    } else if (count) lines.push('Watching for ' + (count === 1 ? 'something you asked for.' : count + ' things you asked for.'));
    if (diary) lines.push('Keeps the words on your screen in memory, for “what did I miss?”.');
    lines.push(count > 1 || count && diary ? 'Click to stop all of it.' : 'Click to stop.');
    const title = lines.join('\n');
    // Setting it again would close an open tooltip.
    if (button.title !== title) button.title = title;
    button.setAttribute('aria-label', 'Stop watching the screen');
  }
  button.addEventListener('click', () => api.call('watching', { what: 'stop' }).catch((error) => api.call('report', String(error.message ?? error)).catch(() => {})));
  api.on('state', show);
  api.call('state').then(show).catch(() => {});
})();
