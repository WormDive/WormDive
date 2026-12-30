// The eye in the bar: something on the screen is being watched. A click ends it.
(() => {
  const api = window.wormdive, button = document.getElementById('hud-watching');
  function show({ watching }) {
    const { diary, count } = watching ?? {};
    button.hidden = !diary && !count;
    if (button.hidden) return;
    const what = [count && 'watches for ' + (count === 1 ? 'something you asked for' : count + ' things you asked for'), diary && 'keeps the words on your screen in memory, for “what did I miss?”'].filter(Boolean).join(', and ');
    button.title = 'WormDive ' + what + '. Click to stop.';
    button.setAttribute('aria-label', 'Stop watching the screen');
  }
  button.addEventListener('click', () => api.call('watching', { what: 'stop' }).catch((error) => api.call('report', String(error.message ?? error)).catch(() => {})));
  api.on('state', show);
  api.call('state').then(show).catch(() => {});
})();
