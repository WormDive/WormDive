const api = window.wormdive;
const byId = (id) => document.getElementById(id);
const bubble = byId('reply');

api.on('state', (state) => {
  // The first load also receives the full app state, which has no bubble text.
  if (typeof state.text !== 'string') return;
  if (bubble.dataset.spot !== state.spot) bubble.dataset.spot = state.spot;
  bubble.classList.toggle('error', state.error);
  byId('text').textContent = state.text;
  byId('status').textContent = state.status;
  byId('dismiss').hidden = state.working;
  bubble.style.setProperty('--reply-ink', state.color ?? '');
  bubble.style.setProperty('--reply-back', state.background ?? '');
  // Measure the text, not the window it is currently squeezed into.
  api.call('reply-size', bubble.scrollHeight + 2);
});
byId('dismiss').addEventListener('click', () => api.call('dismiss-reply'));
