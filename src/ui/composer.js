window.createWormDiveComposer = ({ form, input, pictures, getMode, onError }) => {
  const api = window.wormdive;
  const send = form.querySelector('button[type="submit"]');
  const discard = form.querySelector('[data-discard-draft]');
  let draft;
  let busy = false;

  function updateButtons() {
    send.disabled = busy || draft?.sending === true || pictures.reading || !input.value.trim() && !pictures.count;
    input.readOnly = busy || draft?.sending === true;
    discard.hidden = !draft;
    discard.disabled = busy || draft?.sending === true;
  }

  function render(state) {
    const next = state.voiceDraft;
    if (next?.id !== draft?.id && (next || draft)) input.value = next?.text ?? '';
    else if (next && next.text !== draft?.text && input.value === draft?.text) input.value = next.text;
    draft = next;
    updateButtons();
  }

  async function submit() {
    // A picture alone asks what it shows.
    const text = input.value.trim() || (pictures.count ? 'What does this picture show?' : '');
    if (!text || busy || pictures.reading || draft?.sending) return;
    busy = true;
    updateButtons();
    const sentDraft = draft;
    try {
      const result = await api.call('prompt', { text, mode: getMode(), ...(pictures.count && { pictures: pictures.list }), ...(sentDraft && { draftId: sentDraft.id }) });
      if (!result?.accepted) throw new Error('WormDive did not accept this request.');
      if (!sentDraft && input.value.trim() === text) input.value = '';
      if (pictures.count) pictures.clear();
    } catch (error) {
      onError(error);
    } finally {
      busy = false;
      updateButtons();
    }
  }

  input.addEventListener('input', updateButtons);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });
  discard.addEventListener('click', () => {
    if (draft && !draft.sending) api.call('voice-discard', draft.id).catch(onError);
  });
  updateButtons();
  return { render, updateButtons };
};
