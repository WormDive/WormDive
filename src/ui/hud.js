const api = window.wormdive;
const byId = (id) => document.getElementById(id);
const promptBox = byId('hud-prompt');
const form = byId('hud-composer');
const head = document.querySelector('.hud-head');
let state;
let pendingMode;
const pictures = window.createWormDivePictures({ form, input: promptBox, onChange: () => composer.updateButtons(), onError: showError });
const composer = window.createWormDiveComposer({
  form, input: promptBox, pictures, onError: showError,
  getMode: () => state?.session?.mode ?? pendingMode ?? state?.modeChoice ?? 'guide',
});

function render(value) {
  const wasComposing = state?.composing;
  state = value;
  // A question about something on the screen has its own card next to it.
  const placed = !!state.review?.placed, request = placed ? null : state.review ?? state.waiting;
  const active = !!state.session || state.voicePhase !== 'idle' || !!request;
  const expanded = !!request || state.composing || state.followUp || state.microphone || state.handsFree;
  composer.render(state);
  byId('bubble').classList.toggle('expanded', expanded);
  byId('bubble').classList.toggle('live', active);
  byId('hud-request').hidden = !request;
  showCommand(byId('hud-command'), request && state.review, (open) => call('show-command', open));
  if (request) showAnswers(byId('hud-answers'), request, answer);
  byId('hud-request-text').classList.toggle('whole', !!state.review?.message);
  if (request) byId('hud-request-text').textContent = state.review ? request.reason :
    'Another program wants to ' + (request.mode === 'guide' ? 'see your screen' : 'control your desktop') + ' for “' + request.title + '”.';
  // At rest the input box is part of the bubble itself. It gets its own row once there is a task or a reply.
  const inline = !request && !state.composing && !state.followUp;
  if (inline !== head.contains(form)) {
    if (inline) head.insertBefore(form, head.querySelector('.bubble-controls'));
    else byId('bubble').append(form);
  }
  head.classList.toggle('resting', inline);
  // A question can also be answered in words.
  const answers = !!state.review && state.composing;
  form.hidden = !(inline || state.composing || state.followUp) || !!request && !answers;
  form.classList.toggle('compact', !state.composing);
  promptBox.placeholder = answers ? 'Or say it in your own words…' : state.session ? 'Add to or change this task…' : { arming: 'Opening the microphone…', recording: 'Listening…', transcribing: 'Writing that down…' }[state.voicePhase] ??
    (state.showingReply ? 'What next?' : 'Ask WormDive…');
  byId('hud-pause').hidden = !state.session || !!request;
  const paused = !!state.session?.paused, [pause, play] = byId('hud-pause').children;
  byId('hud-pause').title = paused ? 'Continue' : 'Pause';
  byId('hud-pause').setAttribute('aria-label', byId('hud-pause').title);
  pause.toggleAttribute('hidden', paused);
  play.toggleAttribute('hidden', !paused);
  const others = state.tasks?.length ?? 0, count = byId('hud-tasks');
  count.hidden = !others;
  count.textContent = '+' + others;
  count.title = (others === 1 ? '1 more task: ' : others + ' more tasks: ') + (state.tasks ?? []).map(({ title }) => title).join(', ');
  count.setAttribute('aria-label', count.title + '. Open WormDive.');
  byId('hud-stop').hidden = !state.session && !others && state.voicePhase !== 'transcribing' && !request;
  byId('hide').hidden = active || !!state.showing && !state.showing.ended;
  const open = byId('open');
  open.querySelector('.badge').hidden = !state.updateReady;
  open.title = state.updateReady ? 'Open WormDive. A new version is ready.' : 'Open WormDive';
  open.setAttribute('aria-label', open.title);
  byId('hud-submit-error').textContent = state.error || '';
  byId('hud-submit-error').hidden = !state.error || !state.composing;
  if (state.modeChoice === pendingMode) pendingMode = undefined;
  const mode = state.session?.mode ?? pendingMode ?? state.modeChoice ?? 'guide';
  byId('hud-guide').setAttribute('aria-pressed', mode === 'guide');
  byId('hud-control').setAttribute('aria-pressed', mode === 'control');
  byId('hud-guide').disabled = byId('hud-control').disabled = !!state.session;
  if (state.composing && !wasComposing) requestAnimationFrame(() => promptBox.focus());
}

function showError(error) {
  // Shown in the reply bubble, or under the text box while it is open.
  api.call('report', error.message.replace(/^Error invoking remote method 'wormdive': (?:Error: )?/, '').slice(0, 1000)).catch(() => {});
}

function call(action, args) {
  api.call(action, args).catch(showError);
}

function answer(approved, choice) {
  const request = state?.review ?? state?.waiting;
  if (request) call(state.review ? 'review' : 'session', { id: request.id, approved, ...(choice && { choice }) });
}

function selectMode(mode) {
  pendingMode = mode;
  if (state) render(state);
  api.voiceMode(mode);
}

// Holding the logo moves the bar. The mouse is followed outside of this page, because the bar moves under it.
const handle = byId('hud-move');
handle.addEventListener('pointerdown', (event) => {
  if (event.button || !event.isPrimary) return;
  event.preventDefault();
  handle.setPointerCapture(event.pointerId);
  handle.classList.add('held');
  call('drag-bar', true);
});
// Also when the press ends in another way than by letting go of it.
handle.addEventListener('lostpointercapture', () => {
  handle.classList.remove('held');
  call('drag-bar', false);
});
byId('open').addEventListener('click', () => call('show'));
byId('hud-tasks').addEventListener('click', () => call('show'));
byId('hide').addEventListener('click', () => call('hide-bubble'));
byId('hud-pause').addEventListener('click', () => call('pause'));
byId('hud-stop').addEventListener('click', () => call('stop'));
byId('hud-guide').addEventListener('click', () => selectMode('guide'));
byId('hud-control').addEventListener('click', () => selectMode('control'));
// The bubble does not take focus until the user reaches for the input box.
promptBox.addEventListener('pointerdown', (event) => {
  if (state?.composing) return;
  event.preventDefault();
  call('compose');
});
promptBox.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') call('close-compose');
});
// Clicking elsewhere puts an empty input box away. Written text stays until it is sent or closed.
window.addEventListener('blur', () => {
  if (state?.composing && !promptBox.value.trim() && !pictures.count && !pictures.reading) call('close-compose');
});
// An example from the window. What was typed already stays.
api.on('fill', (text) => {
  if (promptBox.value.trim() || promptBox.readOnly) return;
  promptBox.value = text;
  promptBox.dispatchEvent(new Event('input'));
});
api.on('state', render);
window.addEventListener('voice-error', (event) => showError(new Error(event.detail)));
api.call('state').then((value) => { if (!state) render(value); }).catch(showError);

