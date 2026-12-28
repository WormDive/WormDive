window.createWormDiveComposer = ({ form, input, getMode, onError }) => {
  const api = window.wormdive;
  const send = form.querySelector('button[type="submit"]');
  const discard = form.querySelector('[data-discard-draft]');
  let draft;
  let busy = false;

  function updateButtons() {
    send.disabled = busy || draft?.sending === true || !input.value.trim();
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
    const text = input.value.trim();
    if (!text || busy || draft?.sending) return;
    busy = true;
    updateButtons();
    const sentDraft = draft;
    try {
      const result = await api.call('prompt', { text, mode: getMode(), ...(sentDraft && { draftId: sentDraft.id }) });
      if (!result?.accepted) throw new Error('WormDive did not accept this request.');
      if (!sentDraft && input.value.trim() === text) input.value = '';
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
  return { render };
};
