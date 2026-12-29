// The buttons of a question. They are made once for each question, so that an update does not take one away under the mouse.
window.showAnswers = (box, { id, choices }, answer) => {
  if (box.dataset.question === id) return;
  box.dataset.question = id;
  // A second click of the same double click, or one meant for the app under a card that has just appeared, is not an answer.
  const since = performance.now();
  const button = (text, kind, act) => {
    const made = Object.assign(document.createElement('button'), { type: 'button', textContent: text });
    if (kind === 'allow') made.className = 'primary';
    if (kind) made.dataset.answer = kind;
    made.addEventListener('click', () => { if (performance.now() - since > 450) act(); });
    return made;
  };
  box.replaceChildren(...(choices ? choices.map((choice) => button(choice, null, () => answer(true, choice))) :
    [button('Decline', 'decline', () => answer(false)), button('Allow', 'allow', () => answer(true))]));
};
