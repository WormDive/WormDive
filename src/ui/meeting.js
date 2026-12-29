// The meeting window: what is being said now, or a meeting from before.
const api = window.wormdive;
const byId = (id) => document.getElementById(id);
const transcript = byId('transcript');
let live = null; // The meeting being transcribed, if any.
let shown = null; // The one on screen. The same object as "live" while that is shown.
let past = [];
let busy = '';
let told = null;
let following = true;
let renaming = null;
let startedAt = 0;
let lastWidth = 0;
let problem = '';
let ai = '';
let chosen = ''; // The language for the next meeting
let translating = false;

function make(tag, properties, ...children) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
}

function errorText(error) {
  return error.message.replace(/^Error invoking remote method 'wormdive': (?:Error: )?/, '');
}

function report(error) {
  byId('error').textContent = error ? errorText(error) : '';
  byId('error').hidden = !error;
}

// Gives undefined after a failure, which is then on screen.
async function ask(what, more) {
  try {
    const answer = await api.call('meeting', { what, ...more });
    // These run by themselves, and must not hide what went wrong before.
    if (what !== 'list' && what !== 'state') report(null);
    return answer;
  } catch (error) { report(error); }
}

function clock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const two = (number) => String(number).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return (hours ? hours + ':' + two(minutes) : minutes) + ':' + two(seconds % 60);
}

function lengthText(ms) {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'under 1 min';
  return minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + ' h' + (minutes % 60 ? ' ' + minutes % 60 + ' min' : '');
}

const dateText = (time) => new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const nameOf = (speaker) => speaker.name + (speaker.guess ? '?' : '');

function renderTop() {
  const state = busy || (live ? 'on' : 'off');
  byId('state').dataset.state = state;
  const text = { on: 'Listening', off: 'Not listening', starting: 'Starting…', stopping: 'Writing the last words…' }[state];
  if (byId('state-text').textContent !== text) byId('state-text').textContent = text;
  byId('elapsed').hidden = !live;
  byId('toggle').textContent = live ? 'Stop' : 'Start';
  byId('toggle').className = live ? 'danger' : 'primary';
  byId('toggle').setAttribute('aria-label', live ? 'Stop the meeting' : 'Start a meeting');
  byId('toggle').disabled = !!busy;
  document.title = live ? 'Listening, WormDive meeting' : 'WormDive meeting';
  tick();
}

function tick() {
  if (live) byId('elapsed').textContent = clock(Date.now() - startedAt);
}

function renderShown() {
  byId('empty').hidden = !!shown;
  byId('meeting').hidden = !shown;
  if (!shown) { renderLanguage(); return; }
  const title = byId('title');
  if (document.activeElement !== title) title.value = shown.title;
  byId('about').textContent = dateText(shown.started) + (shown.running ? '' : ', ' + lengthText(shown.length));
  byId('copy').disabled = byId('open-file').disabled = !shown.turns.length;
  byId('tell').hidden = !shown.running || told === shown.id;
  byId('elsewhere').hidden = !live || shown === live;
  byId('waiting').hidden = shown.turns.length > 0;
  renderLanguage();
  if (shown.problem !== problem) {
    problem = shown.problem;
    report(problem ? new Error(problem) : null);
  }
}

function renderLanguage() {
  const language = shown ? shown.language : chosen;
  if (document.activeElement !== byId('language')) byId('language').value = language;
  byId('language').disabled = translating;
  const text = !language ? '' : translating ? 'Translating…' : shown?.note || 'Lines in other languages go to ' + (ai || 'the AI you chose') + ' to be translated.';
  if (byId('translate-note').textContent !== text) byId('translate-note').textContent = text;
  byId('translate-note').hidden = !text;
}

function renderSpeakers() {
  const bar = byId('speakers');
  const focused = document.activeElement?.parentElement === bar ? document.activeElement.dataset.speaker : null;
  const signature = JSON.stringify([shown.id, shown.speakers]);
  if (bar.dataset.signature === signature) return false;
  bar.dataset.signature = signature;
  bar.replaceChildren(...shown.speakers.map((speaker) => {
    const button = make('button', { type: 'button', textContent: nameOf(speaker), title: speaker.guess ? 'WormDive is not sure of this name. Click to rename.' : 'Rename ' + speaker.name });
    button.dataset.speaker = speaker.id;
    button.dataset.tone = toneOf(speaker.id);
    button.setAttribute('aria-label', 'Rename ' + speaker.name + (speaker.guess ? ', not certain' : ''));
    if (speaker.id === focused) queueMicrotask(() => button.focus());
    return button;
  }));
  return true;
}

// A speaker keeps the same color however the others change.
const tones = new Map();
function toneOf(id) {
  if (!tones.has(id)) tones.set(id, tones.size % 6);
  return tones.get(id);
}

function fill(row, turn, speaker) {
  const [head, text, other] = row.children;
  const [name, time] = head.children;
  const said = text.textContent;
  // Only what is new is added, so a screen reader does not read the whole turn again.
  if (said && turn.text.startsWith(said)) { if (turn.text.length > said.length) text.append(turn.text.slice(said.length)); }
  else text.textContent = turn.text;
  if (other.textContent !== (turn.translation ?? '')) other.textContent = turn.translation ?? '';
  label(name, turn.speaker, speaker);
  if (time.textContent !== clock(turn.at)) time.textContent = clock(turn.at);
}

function label(button, id, speaker) {
  const text = speaker ? nameOf(speaker) : 'Unknown';
  if (button.textContent !== text) button.textContent = text;
  button.dataset.speaker = id;
  button.dataset.tone = toneOf(id);
}

function newRow() {
  // The names above the transcript are there for the Tab key. Hundreds more of them would only be in the way.
  return make('article', { className: 'turn' },
    make('header', {}, make('button', { type: 'button', tabIndex: -1, title: 'Rename' }), make('time', {})), make('p', {}), make('p', { className: 'translation' }));
}

function renderTurns(from) {
  const people = new Map(shown.speakers.map((speaker) => [speaker.id, speaker]));
  if (renderSpeakers())
    for (const row of transcript.children) {
      const button = row.querySelector('button');
      label(button, button.dataset.speaker, people.get(button.dataset.speaker));
    }
  while (transcript.children.length > shown.turns.length) transcript.lastElementChild.remove();
  const fresh = document.createDocumentFragment();
  for (let i = from; i < shown.turns.length; i++) {
    const old = transcript.children[i];
    const row = old ?? newRow();
    fill(row, shown.turns[i], people.get(shown.turns[i].speaker));
    if (!old) fresh.append(row);
  }
  transcript.append(fresh);
  follow();
}

function follow() {
  if (following) transcript.scrollTop = transcript.scrollHeight;
  byId('newest').hidden = following;
}

function show(meeting) {
  shown = meeting;
  // The start of a past meeting, and the end of the current one.
  following = !!meeting && meeting === live;
  document.body.classList.remove('listing');
  byId('show-past').setAttribute('aria-expanded', false);
  renderShown();
  transcript.replaceChildren();
  if (meeting) {
    renderTurns(0);
    if (!following) { transcript.scrollTop = 0; byId('newest').hidden = true; }
  }
  renderPast();
}

function renderPast() {
  const list = byId('past-list');
  const focused = list.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  list.replaceChildren(...past.map((meeting) => {
    const about = meeting.running ? 'Listening now' : dateText(meeting.started) + ', ' + lengthText(meeting.length);
    const pick = make('button', { type: 'button', className: 'pick', title: meeting.speakers.join(', ') }, make('span', { textContent: meeting.title }), make('small', { textContent: about }));
    pick.dataset.key = 'pick ' + meeting.id;
    const row = make('li', { className: meeting.running ? 'live' : '' }, pick);
    if (meeting.id === shown?.id) { row.classList.add('current'); pick.setAttribute('aria-current', 'true'); }
    pick.addEventListener('click', () => pickMeeting(meeting));
    if (!meeting.running) {
      const remove = make('button', { type: 'button', className: 'delete', textContent: 'Delete' });
      remove.dataset.key = 'delete ' + meeting.id;
      remove.setAttribute('aria-label', 'Delete “' + meeting.title + '”, ' + dateText(meeting.started));
      remove.addEventListener('click', () => removeMeeting(meeting));
      row.append(remove);
    }
    return row;
  }));
  if (focused) [...list.querySelectorAll('button')].find((button) => button.dataset.key === focused)?.focus();
  byId('past-empty').hidden = past.length > 0;
}

async function loadPast() {
  const list = await ask('list');
  if (list) { past = list; renderPast(); }
}

async function pickMeeting({ id }) {
  if (id === live?.id) { show(live); return; }
  const meeting = await ask('read', { id });
  if (meeting) show(meeting);
}

async function removeMeeting(meeting) {
  if (!window.confirm('Delete “' + meeting.title + '” of ' + dateText(meeting.started) + '? This cannot be undone.')) return;
  const list = await ask('delete', { id: meeting.id });
  if (!list) return;
  past = list;
  if (shown?.id === meeting.id) {
    const listing = document.body.classList.contains('listing');
    show(live);
    document.body.classList.toggle('listing', listing);
    byId('show-past').setAttribute('aria-expanded', listing);
  } else renderPast();
  (byId('past-list').querySelector('button') ?? byId('toggle')).focus();
}

// A whole meeting, from an answer or from the first update of a new one.
function setLive(meeting) {
  const wasShown = !shown || shown === live;
  live = meeting;
  if (live) startedAt = Date.now() - live.length;
  if (wasShown || live) show(live);
  renderTop();
}

async function refresh() {
  const meeting = await ask('state');
  if (meeting === undefined) return;
  if (live && meeting?.id === live.id) {
    // Something was missed. Keep the reader where they are.
    const isShown = shown === live;
    if (meeting.revision < live.revision) return;
    live = meeting;
    if (isShown) { shown = live; renderShown(); renderTurns(0); }
  } else if (meeting || live) setLive(meeting);
}

function update(change) {
  if (change.id !== live?.id) {
    if (!change.running) return;
    // A new meeting. Its first update has everything, unless this window opened later.
    if (change.from === 0) { setLive(change); loadPast(); } else refresh();
    return;
  }
  if (change.revision <= live.revision) return;
  if (change.revision !== live.revision + 1) { refresh(); return; }
  const { from, turns, ...rest } = change;
  Object.assign(live, rest, { turns: [...live.turns.slice(0, from), ...turns] });
  if (shown === live) { renderShown(); renderTurns(from); }
  if (!live.running) finished(live);
}

// It can be stopped from the bar too, so this does not wait for the answer to the button.
function finished(meeting) {
  if (live !== meeting) return;
  live = null;
  if (!meeting.turns.length) {
    if (shown === meeting) show(null);
    byId('note').textContent = 'Nothing was said, so nothing was saved.';
  } else if (shown === meeting) renderShown();
  renderTop();
  loadPast();
}

byId('toggle').addEventListener('click', async () => {
  const stopping = !!live;
  busy = stopping ? 'stopping' : 'starting';
  renderTop();
  const meeting = await ask(stopping ? 'stop' : 'start');
  busy = '';
  if (stopping) { if (meeting !== undefined && live) finished(live); }
  else if (meeting && meeting.id !== live?.id) { setLive(meeting); loadPast(); }
  renderTop();
});

byId('language').addEventListener('change', async () => {
  const to = byId('language').value, id = shown?.id;
  translating = !!to && !!shown && !shown.running;
  byId('language').blur();
  if (shown) shown.language = to; else chosen = to;
  renderLanguage();
  const meeting = await ask('translate', { ...(id && { id }), to });
  translating = false;
  // The current one gets its changes as updates.
  if (meeting && meeting.id === shown?.id) changed(meeting);
  if (meeting !== undefined) chosen = to;
  else if (id && shown?.id === id) { const now = await api.call('meeting', { what: 'read', id }).catch(() => null); if (now && shown?.id === id) shown.language = now.language; }
  else if (!id) chosen = '';
  renderLanguage();
});

byId('copy').addEventListener('click', async () => {
  if (await ask('copy', { id: shown.id }) === undefined) return;
  const button = byId('copy');
  button.textContent = 'Copied';
  byId('note').textContent = 'Copied';
  setTimeout(() => { button.textContent = 'Copy'; byId('note').textContent = ''; }, 1600);
});
byId('open-file').addEventListener('click', () => ask('open', { id: shown.id }));
byId('told').addEventListener('click', () => { told = shown.id; renderShown(); transcript.focus(); });
byId('back').addEventListener('click', () => show(live));
byId('show-past').addEventListener('click', () => {
  const open = document.body.classList.toggle('listing');
  byId('show-past').setAttribute('aria-expanded', open);
  if (!open) follow();
});

byId('title').addEventListener('change', async () => {
  const meeting = await ask('title', { id: shown.id, title: byId('title').value });
  if (meeting) { changed(meeting); loadPast(); }
});
byId('title').addEventListener('keydown', (event) => {
  if (event.key === 'Escape') byId('title').value = shown.title;
  if (event.key === 'Enter' || event.key === 'Escape') byId('title').blur();
});

// What a change to a past meeting gives back. The current one gets its changes as updates.
function changed(meeting) {
  if (meeting.running || meeting.id !== shown?.id || shown === live) return;
  shown = meeting;
  renderShown();
  renderTurns(0);
}

function openRename(event) {
  const id = event.target.closest('button')?.dataset.speaker;
  const speaker = shown?.speakers.find((one) => one.id === id);
  if (!speaker) return;
  renaming = { meeting: shown.id, speaker };
  byId('rename-heading').textContent = 'Rename ' + speaker.name;
  byId('name').value = speaker.name;
  const others = shown.speakers.filter((one) => one !== speaker);
  byId('same').replaceChildren(...[{ id: '', name: 'Nobody else' }, ...others].map((one) => make('option', { value: one.id, textContent: one.name })));
  byId('same-label').hidden = !others.length;
  byId('name').disabled = false;
  renameError('');
  byId('rename').showModal();
  byId('name').select();
}

function renameError(text) {
  byId('rename-error').textContent = text;
  byId('rename-error').hidden = !text;
}

byId('speakers').addEventListener('click', openRename);
transcript.addEventListener('click', openRename);
byId('same').addEventListener('change', () => { byId('name').disabled = !!byId('same').value; });
byId('cancel').addEventListener('click', () => byId('rename').close());
byId('rename-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const { meeting: id, speaker } = renaming;
  const name = byId('name').value.replace(/\s+/g, ' ').trim();
  let into = byId('same').value;
  if (!into) {
    if (!name) { renameError('Type a name.'); return; }
    const twin = shown.speakers.find((one) => one.id !== speaker.id && one.name.toLowerCase() === name.toLowerCase());
    if (twin && window.confirm('There is already a speaker named ' + twin.name + '. Are they the same person? OK joins the two.')) into = twin.id;
  }
  try {
    const meeting = await api.call('meeting', into ? { what: 'merge', id, speaker: speaker.id, into } : { what: 'rename', id, speaker: speaker.id, name });
    byId('rename').close();
    changed(meeting);
    loadPast();
  } catch (error) { renameError(errorText(error)); }
});

transcript.addEventListener('scroll', () => {
  // A narrower window wraps the lines again and moves them. Only the user stops the following.
  if (transcript.clientWidth !== lastWidth) return;
  following = shown === live && transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 40;
  byId('newest').hidden = following || shown !== live;
});
byId('newest').addEventListener('click', () => { following = true; follow(); transcript.focus(); });
new ResizeObserver(() => {
  lastWidth = transcript.clientWidth;
  if (shown && following) follow();
}).observe(transcript);

api.on('meeting', update);
// The last lines can still be on their way when a meeting ends.
api.on('meeting-translated', async (id) => {
  if (translating || shown?.id !== id || shown.running) return;
  const meeting = await api.call('meeting', { what: 'read', id }).catch(() => null);
  if (meeting && shown?.id === id) changed(meeting);
});
const askLanguages = () => api.call('meeting-languages').then(({ languages, own, chosen: last, ai: name }) => {
  // The user's own language comes first.
  const option = ([code, text]) => make('option', { value: code, textContent: text });
  if (byId('language').options.length < 2) byId('language').append(...languages.filter(([code]) => code === own).map(option), ...languages.filter(([code]) => code !== own).map(option));
  ai = name;
  chosen = last;
  renderLanguage();
}).catch(report);
// The AI can be another one the next time this window is used.
askLanguages();
window.addEventListener('focus', askLanguages);
setInterval(tick, 500);
renderTop();
refresh().then(loadPast);
