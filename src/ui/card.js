const api = window.wormdive;
const card = document.querySelector('.ask');
let shown;

function answer(approved, choice) {
  api.call('review', { id: shown.id, approved, ...(choice && { choice }) }).catch(() => {});
}

api.on('state', (question) => {
  // The first load also receives the full app state, which has no question.
  if (typeof question.reason !== 'string') return;
  shown = question;
  card.dataset.side = question.side;
  card.style.setProperty('--at', question.at + 'px');
  card.querySelector('p').textContent = question.reason;
  window.showAnswers(card.querySelector('.buttons'), question, answer);
  api.call('card-size', card.offsetHeight + 16);
});
