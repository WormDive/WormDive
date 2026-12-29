const { compact } = require('./match.cjs');
const { MESSAGE } = require('./risk.cjs');

const FIELDS = new Set(['field', 'document', 'dropdown']);
// "Send", "Send Message", "Send (Ctrl-Enter)", but not "Send a gift".
const SEND = /^send(?: (?:message|now|reply|comment|e-?mail|mail))?(?:\s*[^\p{L}\s].*)?$/iu;
const FAILED = /\b(?:not (?:been )?(?:sent|delivered)|(?:failed|unable) to (?:send|deliver)|could(?:n.t| not) (?:be )?(?:sen[dt]|deliver(?:ed)?)|(?:message|sending) failed)\b/gi;
const DONE = /\b(?:message|e-?mail|mail|reply|comment) (?:was |has been )?(?:sent|posted)\b/gi;
const CHOICES = ['Send', 'Don’t send'];

// Editors keep marks without a width in an empty line.
const plain = (text) => String(text ?? '').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
const times = (text, part) => part ? text.split(part).length - 1 : 0;
const shorter = (text, most = 600) => text.length > most ? text.slice(0, most) + '…' : text;

// Whose chat the field belongs to, when it says so: "Message @Dan", "Reply to Dan".
function chatOf(field) {
  return [field?.name, field?.hint].map((text) => /^(?:message|reply to|write to|chat with|send (?:a )?message to)\s+(?:to\s+)?[@#]?(\S.*)$/i.exec(plain(text))?.[1].replace(/[\s.…]+$/, '')).find(Boolean) ?? null;
}

// Writes a message, shows its exact words, sends it, and looks whether it is there. plan: the DesktopPlan that carries out the step.
async function sendMessage(plan, session, step, signal) {
  const { native, settings } = plan.controller, { text: wanted, person } = step;
  const written = () => native.request('written').then((text) => typeof text === 'string' ? text : null, () => null);
  // A page that can only be read is a document too.
  const writable = async (field) => FIELDS.has(field?.kind) && (field.kind !== 'document' || await written() !== null);
  // Words from an earlier try, or the first part of them when it was interrupted.
  const mine = (text) => plan.draft && plain(plan.draft).startsWith(plain(text));
  let frame = await plan.ready(session), field = await native.request('focused').catch(() => null);
  const ready = await writable(field);
  if (step.target || !ready || !MESSAGE.test(field.name + ' ' + (field.hint ?? ''))) {
    let seen, control;
    if (step.target) ({ control, seen } = await plan.find(session, step.target, { fields: true }, signal));
    else {
      seen = await plan.controls();
      const found = seen.controls.filter(({ kind, hidden, elsewhere, name }) => FIELDS.has(kind) && !hidden && !elsewhere && MESSAGE.test(name));
      if (found.length === 1) [control] = found;
      else if (!ready) throw new Error('No field for a message is in view. Open the chat first, or name the field with target.');
    }
    if (control) {
      await plan.press(session, seen, { type: 'click', ...plan.at(control, seen.bounds), count: 1, named: true, control }, signal);
      await plan.pause(session, signal, 150);
      field = { ...control, ...await native.request('focused').catch(() => null) };
      frame = await plan.ready(session);
    }
  }
  const place = field?.name || frame.title, chat = chatOf(field), known = person && compact(frame.title + ' ' + (field?.name ?? '') + ' ' + (field?.hint ?? '')).includes(compact(person));
  if (person && chat && !known) throw new Error('This is the chat with “' + chat.slice(0, 60) + '”, not with “' + person + '”. Nothing was typed. Open the right chat, or give the name that is shown here if it is the same one.');

  const key = (keys, settle) => plan.press(session, frame, { type: 'press', keys }, signal, settle);
  const write = async (replace) => {
    if (replace) await key(['ControlKey', 'A']);
    plan.draft = wanted;
    // Enter would send the first line on its own.
    for (const [index, line] of wanted.replace(/\r\n?/g, '\n').trim().split('\n').entries()) {
      if (index) await key(['ShiftKey', 'Return'], 40);
      if (line) await plan.press(session, frame, { type: 'type', text: line }, signal);
    }
  };
  const before = await written();
  if (plain(before) && !mine(before) && plain(before) !== plain(wanted) && !step.replace) throw new Error('There is already something else in this field: “' + shorter(plain(before), 200) + '”. Nothing was typed. Ask the user whether to replace it.');
  // How often the words are in the window, apart from the field they are typed in.
  const look = async (own) => {
    const { text = '', controls = [] } = await plan.controls(true).catch(() => ({}));
    const all = text + '\n' + controls.filter(({ kind }) => !FIELDS.has(kind)).map(({ name }) => name).join('\n'), words = compact(wanted);
    return { seen: words ? Math.max(0, times(compact(all), words) - times(compact(own ?? ''), words)) : 0, failed: all.match(FAILED)?.length ?? 0, done: all.match(DONE)?.length ?? 0 };
  };
  const old = await look(before);
  // An attempt before a pause can have left a part of it. It is this step's own, so it goes.
  if (plain(before) !== plain(wanted)) await write(!!plain(before));
  await plan.pause(session, signal, 120);
  let now = await written();
  if (now !== null && compact(now) !== compact(wanted)) {
    await write(true);
    await plan.pause(session, signal, 200);
    now = await written();
    if (now !== null && compact(now) !== compact(wanted)) throw new Error('The field shows “' + shorter(plain(now), 200) + '” instead of the message. It was not sent.');
  }

  // The user can still change the words in the field while the question is open. What is shown is always what is sent.
  for (let shown = null; shown !== plain(now ?? wanted);) {
    shown = plain(now ?? wanted);
    const exact = String(now ?? wanted).replace(/[\u200B\u2060\uFEFF]/g, '').replace(/\r\n?/g, '\n').trim();
    const doubt = person && !known;
    if (settings.approvals === 'never' && session.source !== 'MCP client' && !doubt) {
      plan.controller.status = 'Sending “' + shorter(shown, 160) + '”';
      plan.controller.update();
      await plan.pause(session, signal, 1200);
    } else {
      const area = field?.width > 0 ? { x: field.x, y: field.y, width: field.width, height: field.height } : null;
      const answer = await plan.controller.askReview(session, (doubt ? 'I can’t tell whether this is ' + person + '’s chat. ' : '') + 'Send this' + (known ? ' to ' + person : ' in “' + place.slice(0, 60) + '”') + '? “' + shorter(exact, 8000) + '”',
        signal, { area, choices: CHOICES, message: true });
      plan.controller.require(session, signal);
      if (answer !== CHOICES[0]) throw Object.assign(new Error('The user did not want to send it. It is still in the field and was not sent. Ask what to change, and do not send it as it is.'), { declined: true });
      await plan.pause(session, signal, 250);
    }
    frame = await plan.ready(session);
    now = await written();
  }

  const words = compact(now ?? wanted), left = (text) => text !== null && !!words && compact(text).includes(words);
  // The words were approved just now, so the button or key for it does not ask again.
  const approval = { reason: 'Send this message', until: Date.now() + 10_000 };
  const { controls, bounds } = await plan.controls();
  const buttons = controls.filter(({ kind, name, hidden, elsewhere }) => kind === 'button' && !hidden && !elsewhere && SEND.test(name));
  session.approval = approval;
  const granted = session.granted;
  session.granted = true;
  plan.sending = true;
  try {
    if (buttons.length === 1) await plan.press(session, { ...frame, bounds }, { type: 'click', ...plan.at(buttons[0], bounds), count: 1, named: true, control: buttons[0] }, signal);
    else await key(['Return']);
  } finally {
    session.granted = granted;
    session.approval = null;
  }
  for (const until = Date.now() + 6000; ;) {
    await plan.pause(session, signal, 300);
    const rest = await written(), there = await look(rest);
    if (there.failed > old.failed) throw new Error('The app says that the message could not be sent. Tell the user. Do not send it again on your own.');
    if (!left(rest) && (there.seen > old.seen || there.done > old.done)) { plan.draft = null; return { done: 'sent the message' + (person ? ' to ' + person : '') + ', and it is there now' }; }
    if (Date.now() < until) continue;
    if (left(rest)) throw new Error('The message is still in the field, so it was not sent. Look at the screen for what is in the way.');
    plan.draft = null;
    return { unsure: true, done: 'sent the message' + (person ? ' to ' + person : '') + ', but it could not be found in the window. Look for it before you tell the user that it arrived, and do not send it again' };
  }
}

module.exports = { sendMessage, chatOf };
