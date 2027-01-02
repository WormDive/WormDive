const { z } = require('zod');
const { desktopTools } = require('./protocol.cjs');
const { ByHand } = require('./by-hand.cjs');
const { SECRET } = require('./memory.cjs');
const { MESSAGE, controlRisk } = require('./risk.cjs');
const { BROWSERS } = require('./watcher.cjs');
const { distance, keyLabel } = require('./match.cjs');

// The user shows a task once. What they did becomes short steps by name, without the detours, and what differs each time becomes a blank.
// The helper reports what happens as events, see native/Shown.cs, and showing.cjs collects them. Nothing here needs the AI, apart from a better name for a blank.
const STEP = desktopTools.run_plan.schema.shape.steps.element;
const MOST = 60, ROUNDS = 20;
const FIELDS = new Set(['field', 'document', 'dropdown']), LISTED = new Set(['item', 'option', 'tab']), PRESSED = new Set(['button', 'link', 'menu item']);
// These hold other things. A click on one that has no name only gives it the focus.
const EMPTY = new Set(['window', 'pane', 'group', 'title bar', 'text', 'document']);
// The parts of Windows that open apps. What counts is the app that came.
const SHELL = /^(?:explorer|searchhost|searchapp|searchui|startmenuexperiencehost|shellexperiencehost|shellhost)$/i;
const MODIFIERS = new Set(['ControlKey', 'ShiftKey', 'Menu', 'LWin']);

// Names of controls are in the language of the app.
const CANCEL = /^(?:cancel|abort|dismiss|never ?mind|abbrechen|annuler|cancelar|annulla|annuleren|anuluj|avbryt|annuller|peruuta|отмена|скасувати|iptal|キャンセル|取消|취소)$/i;
const BACK = /^(?:(?:go |navigate )?back|previous page|zurück|retour|précédent|atrás|volver|indietro|voltar|terug|wstecz|tillbaka|tilbage|tilbake|назад|geri|戻る|返回|后退|뒤로)(?:\s*[([].*)?$/i;
const CLOSE = /^(?:close(?: (?:tab|window|dialog))?|schließen|fermer|cerrar|chiudi|fechar|sluiten|zamknij|stäng|закрыть|kapat|閉じる|关闭|닫기)$/i;
const UNDO = /^(?:undo|rückgängig|deshacer|desfazer|ongedaan maken|cofnij|ångra|отменить|geri al|元に戻す|撤销)(?!\p{L})/iu;
const RISKS = [
  ['send', /^(?:senden|absenden|envoyer|enviar|invia|verzenden|versturen|wyślij|skicka|отправить|gönder|送信|发送|보내기|veröffentlichen|publier|publicar|pubblica|submit|share|reply all|forward)(?!\p{L})/iu],
  ['buy', /kaufen|bezahlen|bestellen|zahlungspflichtig|acheter|payer|commander|comprar|pagar|acquista|ordina|kopen|betalen|zapłać|купить|оплатить|satın al|購入|支付|购买|check ?out|^(?:place )?order\b|book now|confirm (?:booking|transfer)/iu],
  ['delete', /löschen|entfernen|supprimer|effacer|eliminar|borrar|excluir|apagar|verwijderen|usuń|ta bort|удалить|削除|删除|삭제|move to (?:the )?(?:trash|recycle bin|bin)|^(?:remove|trash|elimina)(?!\p{L})/iu],
];
const VERBS = { send: 'send or publish something', buy: 'pay or order something', delete: 'delete something', account: 'change an account or accept terms', part: 'sell, drop, or destroy something' };

const plain = (text) => String(text ?? '').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
const alike = (a, b) => plain(a).toLowerCase() === plain(b).toLowerCase();
const quote = (text) => '“' + text + '”';
const joined = (list, word = 'and') => list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + (list.length > 2 ? ',' : '') + ' ' + word + ' ' + list.at(-1);
const escape = (text) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
const cased = (text) => text.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());

// ---- What is never kept ----

// Windows marks password fields, but not every secret. The words of the field tell, because a code can look like any number.
const SECRET_FIELD = /pass(?:word|code|phrase|wort)|kennwort|mot de passe|contrase|senha|wachtwoord|hasło|lösenord|пароль|şifre|パスワード|密码|비밀번호|\b(?:pin|tan|otp|2fa|mfa|cvv|cvc|ssn|iban)\b|one[- ]?time|(?:verification|security|sms|auth\w*|access|recovery|backup|login|sign[- ]?in|confirmation|unlock) (?:code|key|token)|(?:card|account|social security|passport|routing) (?:number|no\b)|kartennummer|kontonummer|numéro de carte|api[- ]?key|\bsecret\b|\btoken\b|seed phrase/i;
// Around a field these words only count when a short code was typed, or the user name next to a password would be one too.
const CODE_PLACE = /\b(?:verif\w+|2[- ]?step|two[- ]?(?:step|factor)|authenticat\w+|one[- ]?time|passcode|pin|otp|code)\b|bestätigungscode|código|codice/i;
// A long run of mixed letters and digits is a key, not a word.
const KEYLIKE = /(?<![\w./\\-])(?=[\w+=-]*\d)(?=[\w+=-]*[a-z])(?=[\w+=-]*[A-Z])[\w+=-]{20,}(?![\w./\\])|\b(?:sk|pk|rk|ghp|gho|xox[abp]|glpat)[-_][\w-]{8,}|\bAKIA[A-Z0-9]{12,}|\b[a-f0-9]{32,}\b|-----BEGIN|\beyJ[\w-]{10,}\./;
const CARD = /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/, TOLD = /\b(?:pass(?:word|code|phrase)|pin|otp|(?:security|verification|login) code|cvv|(?:api|secret|private) key)\b\s*(?:is\b|was\b|[:=])\s*\S/i;
const SHORT_CODE = /^(?:[A-Z]{1,2}-)?\d(?:[ -]?\d){2,7}$/, CELL = /^[A-Z]{1,3}\d+$/;
const isSecret = (text) => typeof text === 'string' && (KEYLIKE.test(text) || CARD.test(text) || TOLD.test(text));

const labelOf = (control) => plain(control?.name || control?.hint || (FIELDS.has(control?.kind) ? (control.near?.find(({ side, name }) => name && side !== 'right' && side !== 'below') ?? control.near?.[0])?.name : control?.text)).slice(0, 200);
const DIGIT = /^(?:\d|zero|one|two|three|four|five|six|seven|eight|nine|null|eins|zwei|drei|vier|fünf|sechs|sieben|acht|neun)$/i;
const isDigit = ({ what, button = 'left', control, keys }) => what === 'keys' ? keys?.length === 1 && /^(?:D|NumPad)?\d$/.test(keys[0]) && !FIELDS.has(control?.kind) :
  what === 'click' && button === 'left' && !LISTED.has(control?.kind) && !control?.row && (DIGIT.test(labelOf(control)) || /^num(?:ber)?(?:pad)?_?\d/i.test(control?.id ?? ''));

// Whether a text that was typed is a secret. A plain number with a clear label, such as an amount, is none.
function secretText({ text, value, control, window }) {
  const label = labelOf(control), code = plain(text ?? value);
  if (isSecret(text) || isSecret(value) || SECRET_FIELD.test([control?.name, control?.hint, label].join(' '))) return true;
  if (!SHORT_CODE.test(code) || control?.row) return false;
  // Only a field of its own asks for a code. A cell or a page full of text does not.
  return control?.kind !== 'document' && !called(label) && !CELL.test(label) ||
    CODE_PLACE.test([label, window?.title, ...[...control?.near ?? [], ...control?.inside ?? []].map(({ name }) => name)].join(' ')) && !/amount|quantity|price|total|year|zip|postal|betrag|menge|preis/i.test(label);
}

// Private windows say so at the end of their title, or as the name of a new tab.
const PRIVATE = /inprivate|incognito|inkognito|incógnito|private browsing|private? (?:window|mode|tab)|privat(?:er|es)? (?:modus|fenster|tab)|navigation privée|navegación privada|navegação (?:privada|anônima)|navigazione (?:anonima|privata)|приватн\w*|инкогнито|シークレット|无痕|隐私浏览|시크릿/i;
function isPrivate({ app, title } = {}) {
  const parts = plain(title).split(/\s[-–—]\s|(?=\s[([])/);
  return BROWSERS.test(app ?? '') && (PRIVATE.test(parts.slice(1).slice(-2).join(' ')) || /^[[(]?(?:new |neuer |nouvel )?(?:inprivate|incognito|inkognito|private)[- ]?(?:tab|window|browsing)?[\])]?$/i.test(parts[0]));
}

// The events without what must never be kept or shown to an AI. It comes before everything else, so that nothing later can see it.
function guard(events) {
  const list = events.filter((event) => event && typeof event.what === 'string').sort((a, b) => a.n - b.n), hidden = new Set();
  for (const [i, { what, window, keys, control }] of list.entries()) {
    if (isPrivate(window)) hidden.add(window.id);
    // Ctrl+Shift+N or Ctrl+Shift+P in a browser, or the entry in its menu: the window that comes then is private, whatever its title says.
    const calls = BROWSERS.test(window?.app ?? '') && (what === 'keys' && /^ControlKey,ShiftKey,[NP]$/.test(keys.join()) || what === 'click' && control?.kind === 'menu item' && PRIVATE.test(labelOf(control)));
    if (calls && list[i + 1]?.what === 'window' && list[i + 1].opened) hidden.add(list[i + 1].window?.id);
  }
  const seen = list.filter((event) => !hidden.has(event.window?.id)), safe = [];
  for (let i = 0; i < seen.length; i++) {
    const event = seen[i], own = (at) => seen[at]?.window?.id === event.window?.id, bare = { n: event.n, window: event.window, what: 'secret' };
    let end = i, count = 0;
    // Digits pressed one after another on number buttons, or typed where no field is: a PIN.
    while (own(end) && isDigit(seen[end])) count += seen[end++].times ?? 1;
    if (count > 2) { safe.push({ ...bare, code: true, control: null }); i = end - 1; continue; }
    // One digit in each of several fields
    for (end = i, count = 0; own(end) && (seen[end].what === 'type' && /^\d$/.test(seen[end].text ?? '') || end > i && (seen[end].what === 'keys' && seen[end].keys.join() === 'Tab' || seen[end].what === 'click' && seen[end].control?.kind === 'field')); end++) count += seen[end].what === 'type';
    if (count > 2) { safe.push({ ...bare, code: true, control: null }); i = end - 1; continue; }
    safe.push(event.what === 'type' && secretText(event) ? { ...bare, control: event.control } : event);
  }
  return { events: safe, hidden: seen.length < list.length };
}

// ---- Days, as they are written in fields and as people say them ----

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTH = '(' + MONTHS.map((name) => name.slice(0, 3) + (name.length > 3 ? '(?:' + name.slice(3) + ')?' : '')).join('|') + '|Sept)(?![a-z])';
const monthOf = (name) => MONTHS.findIndex((month) => month.slice(0, 3).toLowerCase() === name.slice(0, 3).toLowerCase()) + 1;
const WRITTEN = [
  [/(?<![\d/.-])(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?![\d/-])/g, ([, y, sep, m, d]) => ({ y, m, d, format: ['YYYY', m.length > 1 ? 'MM' : 'M', d.length > 1 ? 'DD' : 'D'].join(sep) })],
  [/(?<![\d/.-])(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})(?![\d/-])/g, ([, a, sep, b, y], now) => {
    const long = (value, letter) => value.length > 1 ? letter + letter : letter, year = y.length > 2 ? y : '20' + y, end = y.length > 2 ? 'YYYY' : 'YY';
    const first = { y: year, m: a, d: b, format: [long(a, 'M'), long(b, 'D'), end].join(sep) }, second = { y: year, m: b, d: a, format: [long(a, 'D'), long(b, 'M'), end].join(sep) };
    if (sep === '.' || a > 12) return second;
    if (b > 12) return first;
    // 03/04 can be either. Somebody who types a day mostly means one that is near.
    const far = ({ y, m, d }) => Math.abs(new Date(y, m - 1, d) - now);
    return far(second) < far(first) ? second : first;
  }],
  [new RegExp(`\\b${MONTH}\\.? (\\d{1,2})(?:st|nd|rd|th)?(?:(,?) (\\d{4}))?\\b`, 'gi'), ([, m, d, comma, y], now) => ({ y: y ?? new Date(now).getFullYear(), m: monthOf(m), d, format: (m.length > 3 ? 'MMMM' : 'MMM') + ' D' + (y ? comma + ' YYYY' : '') })],
  [new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(\\.?) (?:of )?${MONTH}\\.?(?:(,?) (\\d{4}))?`, 'gi'), ([, d, dot, m, comma, y], now) => ({ y: y ?? new Date(now).getFullYear(), m: monthOf(m), d, format: 'D' + dot + ' ' + (m.length > 3 ? 'MMMM' : 'MMM') + (y ? comma + ' YYYY' : '') })],
];
const midnight = (time) => new Date(time).setHours(0, 0, 0, 0);
const daysApart = (a, b) => Math.round((midnight(a) - midnight(b)) / 86_400_000);
const later = (now, days) => { const day = new Date(now); return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days).getTime(); };

// Every day that is written out in a text: { from, to, time, format }.
function daysIn(text, now = Date.now()) {
  const found = [];
  for (const [pattern, read] of WRITTEN) for (const match of text.matchAll(pattern)) {
    const { y, m, d, format } = read(match, now), day = new Date(y, m - 1, d), from = match.index, to = from + match[0].length;
    if (day.getMonth() !== m - 1 || found.some((other) => from < other.to && to > other.from)) continue;
    found.push({ from, to, time: day.getTime(), format });
  }
  return found.sort((a, b) => a.from - b.from);
}

function writeDay(time, format) {
  const day = new Date(time), y = day.getFullYear(), m = day.getMonth(), d = day.getDate(), two = (value) => String(value).padStart(2, '0');
  return format.replace(/YYYY|YY|MMMM|MMM|MM|M|DD|D/g, (part) => ({ YYYY: y, YY: two(y % 100), MMMM: MONTHS[m], MMM: MONTHS[m].slice(0, 3), MM: two(m + 1), M: m + 1, DD: two(d), D: d })[part]);
}

const COUNTS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
// "tomorrow's date", "next Friday", "in two weeks", "the 5th", "May 3". Null when it is no day. format: how the field writes days.
function dayMeant(said, now = Date.now(), format = '') {
  const text = plain(said).toLowerCase().replace(/[’`]/g, "'").replace(/^(?:the )?(?:date|day) (?:of |for )?(?=\S)/, '').replace(/(?:'s)? date$/, '').replace(/'s$/, '').replace(/^(?:on|of) /, '');
  const near = { today: 0, tonight: 0, tomorrow: 1, tmrw: 1, yesterday: -1, 'the day after tomorrow': 2, 'day after tomorrow': 2, 'the day before yesterday': -2, 'next week': 7, 'last week': -7 }[text];
  if (near !== undefined) return later(now, near);
  let match = new RegExp(`^(?:in )?(\\d{1,3}|an?|${COUNTS.join('|')}) (day|week)s?(?: (from (?:now|today)|later|ago))?$`).exec(text);
  if (match && (match[3] || text.startsWith('in '))) {
    const count = Number(match[1]) || Math.max(1, COUNTS.indexOf(match[1]));
    return later(now, count * (match[2] === 'week' ? 7 : 1) * (match[3] === 'ago' ? -1 : 1));
  }
  match = new RegExp(`^(this |next |last |coming )?(${WEEKDAYS.join('|')})$`).exec(text);
  if (match) {
    const ahead = (WEEKDAYS.indexOf(match[2]) - new Date(now).getDay() + 7) % 7 || 7;
    return later(now, match[1] === 'last ' ? ahead - 7 || -7 : ahead);
  }
  const day = new Date(now), y = day.getFullYear(), m = day.getMonth();
  match = /^(?:the )?(\d{1,2})(?:st|nd|rd|th)$/.exec(text);
  if (match) {
    const here = new Date(y, m, match[1]);
    return here.getDate() !== Number(match[1]) ? null : (here < midnight(now) ? new Date(y, m + 1, match[1]) : here).getTime();
  }
  if (/^(?:the )?(?:end of|last day of) (?:the|this) month$/.test(text)) return new Date(y, m + 1, 0).getTime();
  // In the order of the field: in one that has the day first, 5/6 is the fifth of June.
  match = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2})?)?$/.exec(text);
  if (match) {
    const [a, b] = [Number(match[1]), Number(match[2])], dayFirst = a > 12 || b <= 12 && (/^D/.test(format) || !format && text.includes('.'));
    const made = new Date(match[3] ? Number(match[3].length > 2 ? match[3] : '20' + match[3]) : y, (dayFirst ? b : a) - 1, dayFirst ? a : b);
    return made.getMonth() === (dayFirst ? b : a) - 1 ? made.getTime() : null;
  }
  const [found] = daysIn(text, now);
  return found && !found.from && found.to >= text.length - 1 ? found.time : null;
}

// ---- From events to steps ----

const idOf = ({ window, control }) => !control ? window?.id + '|none' : [window?.id, control.id, control.kind, control.name || labelOf(control), ...(control.id || control.name ? [control.row?.number ?? ''] : [control.x, control.y])].join('|');
// A counter in the title or a mark for unsaved work does not make it another page.
const pageOf = (window) => window ? window.id + '|' + plain(window.title).replace(/^(?:[*•●]\s*|\(\d+\+?\)\s*)+|[*•●]/g, '') : '';
const isMessage = (control) => FIELDS.has(control?.kind) && MESSAGE.test(control.name + ' ' + (control.hint ?? ''));
const chatOf = (control) => [control?.name, control?.hint].map((text) => /^(?:message|reply to|write to|chat with|send (?:a )?message to)\s+(?:to\s+)?[@#]?(\S.*)$/i.exec(plain(text))?.[1].replace(/[\s.…]+$/, '')).find(Boolean);
const dialogOf = ({ control } = {}) => control?.inside?.find(({ kind, name }) => /^(?:window|dialog|alert)/i.test(kind) && name)?.name;
const groupOf = (control) => { const group = control?.inside?.[0]; return group ? group.kind + '|' + (group.name || control.x) : ''; };
const inShell = (window) => SHELL.test(window?.app ?? '') && (!/^explorer$/i.test(window.app) || /^(?:|Program Manager)$/.test(plain(window.title)));

// What the control was pressed for, in case it cannot be taken back.
function riskOf(name, kind = 'button') {
  if (!['button', 'link', 'menu item', 'option', 'checkbox', 'image', 'custom'].includes(kind) || name.length > 60) return undefined;
  return controlRisk({ name, kind: 'button' })?.kind ?? (['option', 'checkbox'].includes(kind) ? undefined : RISKS.find(([, words]) => words.test(name))?.[0]);
}

function sending({ step, event }) {
  const person = chatOf(event.control);
  return { do: 'send', text: step.text, ...(person ? { person: person.slice(0, 100) } : step.target && { target: step.target }) };
}
// How far a slider is, from 0 to 100. Null when it does not say.
function slide({ min = 0, max = 100 }, after) {
  const value = Number(after?.value);
  return after?.value !== undefined && Number.isFinite(value) && max > min ? Math.round((value - min) * 100 / (max - min)) : null;
}

// One pass over what happened. Mistakes are taken out as soon as the user takes them back.
// An item: step, event, window, page, id. looks: it only opened or showed something. focus: it only gave a field the focus.
function clean(list) {
  const kept = [], gaps = [], undone = [];
  const fresh = new Map(); // windows that came during the task, with the item before them
  let left = 0, copied = false;
  const last = () => kept.at(-1), cut = (from) => { left++; return kept.splice(from); }, gap = (why) => { if (!gaps.includes(why)) gaps.push(why); };
  const nextAct = (i) => list.slice(i + 1).find(({ what }) => !['window', 'end', 'scroll'].includes(what));
  // Where the user was after this, before they did anything else.
  const after = (i) => { let found = null; for (let j = i + 1; list[j]?.what === 'window'; j++) found = list[j]; return found; };
  const put = (i, step, more) => {
    const event = list[i];
    // Going from field to field needs no keys, because each of them is found by its name.
    if (step.target) while (last()?.tab) kept.pop();
    kept.push({ step, event, window: event.window, page: pageOf(event.window), id: idOf(event), risk: null, looks: false, ...more });
  };
  // The last thing that changed something in this window
  const takeBack = (window) => {
    const at = kept.findLastIndex((item) => !item.looks && !item.tab && item.window?.id === window?.id && item.step.do !== 'save');
    if (at < 0) return false;
    undone.push(...kept.splice(at, 1));
    left++;
    return true;
  };
  // Esc or Cancel: what was opened for it, and everything done in there, never counted.
  const leave = (event, escape) => {
    const own = event.window?.id, app = event.window?.app, dialog = dialogOf(event), opener = fresh.get(own);
    let from = kept.length;
    if (opener !== undefined && kept.some((item) => item.window?.id !== own)) {
      while (from > 0 && kept[from - 1].window?.id === own) from--;
      if (from > 0 && kept[from - 1] === opener) from--;
    } else if (dialog) {
      while (from > 0 && dialogOf(kept[from - 1].event) === dialog && kept[from - 1].window?.id === own) from--;
      const before = kept[from - 1];
      if (before?.window?.id === own && (before.looks || before.event.control?.kind === 'button')) from--;
    } else if (escape) {
      while (from > 0 && kept[from - 1].event.control?.kind === 'menu item' && kept[from - 1].window?.app === app) from--;
      const before = kept[from - 1];
      if (before?.window?.app === app && before.step.do === 'click' && (before.event.after?.open === true || before.step.button === 'right' || before.event.control?.kind === 'dropdown' || from < kept.length)) from--;
    }
    if (from === kept.length) return false;
    cut(from);
    return true;
  };
  // Back on a page where the user was before: what led away from it was a wrong turn, as long as nothing was changed on the way.
  const turnBack = (i) => {
    const now = after(i), from = now ? kept.findLastIndex((item) => item.page === pageOf(now.window)) : -1;
    if (from < 0 || pageOf(now.window) === pageOf(list[i].window) || !kept.slice(from).every(({ looks }) => looks)) return false;
    cut(from);
    return true;
  };
  // Closing what was only looked at leaves nothing behind. False when the window stays open.
  const closes = (i) => {
    const now = after(i), own = list[i].window?.id, opener = fresh.get(own);
    if (!now?.closed) return false;
    let from = kept.findIndex((item) => item.window?.id === own);
    if (opener === undefined || from >= 0 && !kept.slice(from).every((item) => item.looks && item.window?.id === own)) { put(i, { do: 'window', change: 'close' }); return true; }
    if (from < 0) from = kept.length;
    if (from > 0 && kept[from - 1] === opener && opener.looks) from--;
    if (from < kept.length) cut(from);
    return true;
  };

  const types = (event, i) => {
    const { control, value } = event, name = labelOf(control), at = idOf(event), pasted = event.pasted || last()?.paste;
    // What was copied a moment ago is copied again the next time.
    if (pasted && copied) { if (!last()?.paste) put(i, { do: 'press', keys: ['ControlKey', 'V'] }, { paste: true }); return; }
    if (last()?.paste) kept.pop();
    while (last()?.tab) kept.pop();
    let replace = false;
    if (last()?.all && last().id === at) { kept.pop(); replace = true; }
    if (last()?.focus && last().id === at) { replace ||= last().event.times > 1; kept.pop(); }
    let text = event.text ?? (event.composed ? value : null);
    // Nobody knows what it was. It can be a secret, so the user enters it the next time, or says what goes there.
    if (typeof text !== 'string' || !text) {
      if (last()?.step.do === 'yours' && last().id === at) return;
      if (name) put(i, { do: 'click', target: name }, { focus: true, looks: true });
      put(i, { do: 'yours', ...(name && { target: name }) }, { unread: true });
      return;
    }
    if (value && control?.kind !== 'document') {
      if (value === text) replace ||= control?.kind === 'field' && !isMessage(control);
      // An app that completes a name shows more than was typed, and an earlier text can stand before it.
      else if (!value.toLowerCase().startsWith(text.toLowerCase()) && !value.endsWith(text)) { text = value; replace = true; }
    }
    // The same field again: only what stood there in the end counts. Enter in a large text is a new line.
    const earlier = kept.findLastIndex((item) => item.step.do === 'type' && item.id === at), between = earlier < 0 ? [] : kept.slice(earlier + 1);
    if (earlier >= 0 && between.length && between.every(({ line }) => line)) {
      text = kept[earlier].step.text + '\n'.repeat(between.reduce((sum, { line }) => sum + line, 0)) + text;
      replace = kept[earlier].step.replace;
      kept.splice(earlier);
    } else if (earlier >= 0 && control?.kind !== 'document' && between.every(({ step, looks, tab }) => looks || tab || ['type', 'turn', 'choose', 'set'].includes(step.do))) {
      if (value === undefined && !replace && !between.length) text = kept[earlier].step.text + text; else left++;
      kept.splice(earlier, 1);
    }
    if (text.length > 4000) { gap('a very long text'); text = text.slice(0, 4000); }
    put(i, { do: 'type', ...(name && control.kind !== 'document' && { target: name }), text, ...(replace && { replace: true }) }, { entry: control });
  };

  const presses = (event, i) => {
    const { keys, window, control } = event, times = Math.max(1, event.times ?? 1), key = keys.at(-1), shift = keys.includes('ShiftKey'), held = keys.slice(0, -1).filter((one) => one !== 'ShiftKey').join('+');
    const before = last(), typed = before?.step.do === 'type' && before.id === idOf(event), browser = BROWSERS.test(window?.app ?? '');
    if (keys.every((one) => MODIFIERS.has(one)) || held === 'Menu' && key === 'Tab') return undefined;
    if (held === 'ControlKey' && key === 'Z' && !shift) {
      let count = times;
      while (count && takeBack(window)) count--;
      return count ? put(i, { do: 'press', keys, ...(count > 1 && { count }) }) : undefined;
    }
    if (held === 'ControlKey' && (key === 'Y' || key === 'Z') && undone.length) { for (let n = 0; n < times && undone.length; n++) { kept.push(undone.pop()); left--; } return undefined; }
    if (key === 'Escape' && !held && leave(event, true) || held === 'Menu' && key === 'Left' && turnBack(i)) return undefined;
    if ((held === 'Menu' && key === 'F4' || held === 'ControlKey' && ['W', 'F4'].includes(key)) && closes(i)) return undefined;
    if (held === 'ControlKey' && key === 'S' && !shift) return put(i, { do: 'save' });
    if (held === 'ControlKey' && ['C', 'X'].includes(key)) copied = true;
    if (key === 'Return' && !held && typed) {
      const next = nextAct(i), more = next?.what === 'type' && idOf(next) === idOf(event);
      if (shift || control?.kind === 'document' && more && !isMessage(control)) return put(i, { do: 'press', keys }, { line: times });
      if (isMessage(control)) { before.step = sending(before); before.risk = 'send'; return undefined; }
      // An address or a search at the top of a browser
      if (browser && !control?.inside?.some(({ kind }) => kind === 'document')) {
        const { text } = before.step, site = /^(?:https?:\/\/)?(?:(?:[\w-]+\.)+[a-z]{2,}|localhost)(?::\d+)?(?:[/?#]\S*)?$/i.test(text);
        if (site || /address|search|url|google|bing|duckduckgo|adress|suche|dirección|indirizzo|barre/i.test(control?.name + ' ' + control?.hint)) {
          before.step = { do: site ? 'open_site' : 'search_web', target: text.slice(0, 500) };
          before.looks = true;
          // The keys for a new tab or for the address line belong to it.
          while (kept.at(-2)?.tabKey) kept.splice(-2, 1);
          return undefined;
        }
      }
    }
    const own = control && !FIELDS.has(control.kind), risk = key === 'Delete' && !FIELDS.has(control?.kind) ? 'delete' : held === 'ControlKey' && key === 'Return' ? 'send' : own && !held && ['Return', 'Space'].includes(key) ? riskOf(labelOf(control), control.kind) : null;
    return put(i, { do: 'press', keys, ...(times > 1 && { count: times }) }, {
      risk, tab: key === 'Tab' && !held, all: held === 'ControlKey' && key === 'A', paste: held === 'ControlKey' && key === 'V', looks: ['PageDown', 'PageUp'].includes(key),
      tabKey: browser && (held === 'ControlKey' && ['T', 'L', 'K'].includes(key) || held === 'Menu' && key === 'D' || key === 'F6'),
    });
  };

  const drags = (event, i) => {
    const { window, place } = event, from = event.from?.control, to = event.to?.control, name = labelOf(from), goal = labelOf(to), level = from?.kind === 'slider' ? slide(from, event.after) : null;
    if (name && level !== null) return put(i, { do: 'set', target: name, amount: level });
    // The scroll bar, and the title bar of a window
    if (/scroll|thumb|title bar/i.test(from?.kind ?? '')) return undefined;
    if (from && to && ['field', 'document', 'text'].includes(from.kind) && idOf({ window, control: from }) === idOf({ window, control: to })) {
      const next = nextAct(i);
      return next?.what === 'keys' && /^(?:ControlKey[CXBIU]|Delete|Back)$/.test(next.keys.join('')) || next?.what === 'type' && !next.value ? gap('selecting a part of a text with the mouse') : undefined;
    }
    if (event.held?.length) return gap('dragging with a key held down');
    if (name && goal && name !== goal && event.button !== 'right') return put(i, { do: 'drag', target: name, onto: goal }, { entry: from });
    if (!place?.window || place.toX === undefined) return gap('dragging something without a name');
    return put(i, { do: 'hand', action: 'drag', x: place.x, y: place.y, toX: place.toX, toY: place.toY, window: place.window, button: event.button ?? 'left' });
  };

  const clicks = (event, i) => {
    const { button = 'left', times = 1, held = [], window, control } = event, name = plain(control?.name).slice(0, 200), label = labelOf(control), kind = control?.kind, main = button === 'left', pressed = PRESSED.has(kind), before = last();
    if (button === 'back' || main && pressed && BACK.test(name)) return turnBack(i) ? undefined : put(i, button === 'back' ? { do: 'press', keys: ['Menu', 'Left'] } : { do: 'click', target: name }, { looks: true });
    if (button === 'forward') return put(i, { do: 'press', keys: ['Menu', 'Right'] }, { looks: true });
    if (main && pressed && (UNDO.test(name) && takeBack(window) || CANCEL.test(name) && leave(event) || CLOSE.test(name) && closes(i)) || /title bar|scroll|thumb/i.test(kind ?? '')) return undefined;
    if (held.some((key) => key !== 'ShiftKey') || held.length && !['field', 'document'].includes(kind)) return gap('clicking with ' + keyLabel(held) + ' held down');
    // A switch is set to what it became, so that it ends up the same wherever it stood.
    if (main && name && !LISTED.has(kind) && event.sure !== false && typeof control.on === 'boolean' && typeof event.after?.on === 'boolean' && event.after.on !== control.on) {
      const earlier = kept.findLastIndex((item) => item.step.do === 'turn' && item.id === idOf(event)), was = earlier < 0 ? control.on : kept[earlier].was;
      if (earlier >= 0) kept.splice(earlier, 1);
      if (earlier >= 0 || event.after.on === was) left++;
      return event.after.on === was ? undefined : put(i, { do: 'turn', target: name, text: event.after.on ? 'on' : 'off' }, { was, risk: riskOf(name, kind) });
    }
    const level = kind === 'slider' ? slide(control, event.after) : null;
    if (label && level !== null) return put(i, { do: 'set', target: label, amount: level });
    // An entry of a list that was opened just before
    if (main && name && before?.event.control?.kind === 'dropdown' && before.step.do === 'click' && ['option', 'item', 'text', 'menu item'].includes(kind)) {
      kept.pop();
      const { target } = before.step, again = kept.findLastIndex((item) => item.step.do === 'choose' && item.step.target === target && item.window?.id === before.window?.id);
      if (again >= 0 && kept.slice(again + 1).every(({ step, looks, tab }) => looks || tab || ['type', 'turn', 'choose'].includes(step.do))) { kept.splice(again, 1); left++; }
      return put(i, { do: 'choose', target, text: name }, { entry: before.event.control });
    }
    if (main && ['field', 'document'].includes(kind)) return put(i, { do: 'click', ...(label && kind === 'field' && { target: label }), ...(times === 2 && { count: 2 }) }, { focus: true, looks: true });
    if (!label || EMPTY.has(kind) && !name && !control.text) {
      const { place } = event;
      if (!place?.look || !place.window) return EMPTY.has(kind) ? undefined : gap('a click on something without a name');
      // What is pressed right after a message was written mostly sends it.
      return put(i, { do: 'hand', action: 'click', x: place.x, y: place.y, window: place.window, look: place.look, button, count: Math.min(2, times) }, { risk: before?.step.do === 'type' && isMessage(before.event.control) ? 'send' : null });
    }
    const risk = main ? riskOf(label, kind) : null, list = groupOf(control);
    if (risk === 'send' && before?.step.do === 'type' && before.window?.id === window?.id && isMessage(before.event.control)) { before.step = sending(before); before.risk = 'send'; return undefined; }
    // First one entry and then another one of the same list: only the last one was meant.
    if (main && LISTED.has(kind) && list && before?.step.do === 'click' && !before.step.button && !(before.event.times > 1) && before.event.control?.kind === kind && groupOf(before.event.control) === list && before.window?.id === window?.id && before.event.after?.open === undefined) { kept.pop(); if (before.step.target !== label) left++; }
    if (button === 'middle') return put(i, { do: 'hand', action: 'click', target: label, button, count: 1 }, { looks: true, entry: control });
    const near = control.row?.name && !alike(control.row.name, label) ? plain(control.row.name).slice(0, 200) : '';
    return put(i, { do: 'click', target: label, ...(near && { near }), ...(pressed && { kind }), ...(button === 'right' && { button }), ...(times > 1 && { count: 2 }) },
      { risk, entry: control, looks: !risk && (button === 'right' || ['link', 'item', 'tab', 'menu item', 'dropdown'].includes(kind) || event.after?.open === true) });
  };

  for (const [i, event] of list.entries()) {
    const { what, window, control } = event;
    if (what === 'window') {
      if (event.blind) gap('what you did in an app that runs as administrator');
      if (event.opened && !fresh.has(window?.id)) fresh.set(window?.id, list[i - 1]?.what === 'window' ? fresh.get(list[i - 1].window?.id) ?? null : last() ?? null);
    } else if (what === 'secret') {
      if (last()?.paste) kept.pop();
      if (last()?.step.do === 'yours' && last().id === idOf(event)) continue;
      const name = labelOf(control);
      if (last()?.focus && last().id === idOf(event)) kept.pop();
      // The click is where the user has to type.
      if (name) put(i, { do: 'click', target: name }, { focus: true, looks: true });
      put(i, { do: 'yours', ...(name ? { target: name } : event.code && { target: 'code' }) });
    } else if (inShell(window)) {
      // Something on the desktop itself, such as a document, and no way to an app
      if (what === 'click' && event.times > 1 && /^Program Manager$/.test(plain(window.title)) && control?.name) {
        put(i, { do: 'press', keys: ['LWin', 'D'] }, { shell: true });
        put(i, { do: 'click', target: plain(control.name).slice(0, 200), count: 2 }, { shell: true, entry: control });
      }
    } else if (window?.guarded && what === 'click') gap('what you clicked in an app that hides its window');
    else if (what === 'type') types(event, i);
    else if (what === 'keys') presses(event, i);
    else if (what === 'drag') drags(event, i);
    else if (what === 'click') clicks(event, i);
  }
  const steps = kept.filter((item, at) => {
    const next = kept[at + 1];
    if (item.tab) return !!next;
    // What only gave something the focus, when nothing was done with it
    return !item.focus || !!item.step.target && next?.window?.id === item.window?.id && ['press', 'yours'].includes(next?.step.do);
  }).filter(({ step }) => {
    // The name of a control can be a secret too, such as a card in a list.
    const bad = ['target', 'near', 'onto', 'text', 'person'].some((field) => isSecret(step[field]));
    if (bad) gap('a step with something that looks secret');
    return !bad;
  });
  return { kept: steps, fresh, left, gaps };
}

// Brings each app to the front where the user went to it, unless the step before opened it.
function withApps({ kept, fresh }) {
  const items = [];
  let app = null, shell = false;
  for (const item of kept) {
    const now = item.window?.app, key = now?.toLowerCase();
    if (item.shell) { items.push(item); shell = true; continue; }
    if (key && key !== app) {
      const came = shell || fresh.get(item.window.id) && fresh.get(item.window.id) === items.at(-1);
      if (!came && !['open_site', 'search_web'].includes(item.step.do)) items.push({ step: { do: 'open_app', target: now, new: false }, window: item.window, opens: true });
      app = key;
    }
    shell = false;
    items.push(item);
  }
  return items;
}

// The same few steps done for one row after another: one round of them is enough. { from, size, count } or null.
function roundsIn(items) {
  const shapes = items.map(({ step, event }) => {
    const control = event?.control, varies = ['open_site', 'search_web', 'send'].includes(step.do) || control?.row && !step.near || LISTED.has(control?.kind);
    return [step.do, step.keys?.join(), step.action, varies ? groupOf(control) : CELL.test(step.target) ? 'cell' : step.target].join('|');
  });
  let best = null;
  for (let size = 2; size <= items.length / 2; size++) for (let from = 0; from + size * 2 <= items.length; from++) {
    const one = items.slice(from, from + size), same = (n) => from + size * (n + 1) <= items.length && one.every((_, i) => shapes[from + i] === shapes[from + size * n + i]);
    let count = 1;
    while (same(count)) count++;
    if (count < 2 || !one.some(({ step }) => ['type', 'send', 'choose'].includes(step.do)) || one.every(({ step }, i) => JSON.stringify(step) === JSON.stringify(items[from + size + i].step))) continue;
    if (!best || count * size > best.count * best.size) best = { from, size, count };
  }
  return best;
}

// ---- What differs each time ----

const PERSON = /\b(?:to|cc|bcc|who|name|person|people|customer|client|contact|recipient|patient|student|guest|employee|colleague|friend|member|attendees?|invite\w*|author|owner|kunde|empfänger|an|destinataire|nom|cliente|nombre|nome|destinatario)\b/i;
const FILE_LABEL = /\bfile ?names?\b|^save as$|dateiname|nom du fichier|nombre de archivo|nome (?:do |del )?file/i;
const NUMBER = /^[^\p{L}\d]{0,3}\d[\d\s.,'’]*(?:\s*(?:%|[^\p{L}\d\s]|[A-Za-z]{1,7}))?$/u;
const GENERIC = /^(?:|edit|text|field|input|text ?(?:box|area|field|input|editor)|type here|value|items?|list|list ?view|items view|document|untitled|content|body|editor|enter|search|cell|formula bar|grid|table|data ?grid|rich ?text.*|[a-z]{1,3}\d+|\W+|\d+)$/i;
const SAYS = { person: ['person', 'name'], name: ['name'], date: ['date', 'day'], number: ['number', 'amount'], email: ['email', 'e-mail', 'email address', 'address'], link: ['link', 'address', 'url'], file: ['file', 'file name', 'filename', 'document'], text: ['text', 'message', 'words'] };

// "E-mail address *" is the e-mail address.
function called(label) {
  const words = plain(label).replace(/\([^)]*\)|[*:…]|\.{3}/g, ' ').replace(/^(?:(?:please|enter|type|add|write|choose|select|pick|insert|your|the|an?) )+/i, '').replace(/[^\p{L}\p{N}' -]+/gu, ' ').trim().toLowerCase().split(/\s+/);
  const name = words.slice(0, 3).join(' ').replace(/ (?:of|for|to|the|a|an|and|or|in|on)$/, '');
  return words.length > 5 || name.length > 30 || GENERIC.test(name) ? '' : name;
}
const single = (name) => name === 'people' ? 'person' : name.replace(/ies$/, 'y').replace(/(?<![su])s$/, '');

function kindOf(value, label, { free, person }) {
  if (person) return 'person';
  if (/^\S+@\S+\.\S+$/.test(value)) return 'email';
  if (/^(?:https?:\/\/|www\.)\S+$/i.test(value)) return 'link';
  if (/^[^\\/:*?"<>|\n]{1,120}\.(?=\w*[a-z])\w{2,5}$/i.test(value) || FILE_LABEL.test(label)) return 'file';
  if (!free && NUMBER.test(value)) return 'number';
  if (free || value.length > 60 || /\n/.test(value)) return 'text';
  return PERSON.test(label) ? 'person' : 'name';
}
function unused(taken, name) {
  let own = name;
  for (let n = 2; taken.has(own); n++) own = name + ' ' + n;
  taken.add(own);
  return own;
}

// Which words of which steps can be different the next time. Every blank keeps what the user showed, for when they say nothing about it.
function blanksOf(items, now) {
  const blanks = [], holes = [], found = [];
  const add = (index, field, label, more) => { if (plain(items[index].step[field])) found.push({ index, field, label, value: items[index].step[field], ...more }); };
  for (const [index, { step, event, entry, unread }] of items.entries()) {
    const label = labelOf(event?.control), list = entry?.inside?.[0] ?? {};
    if (unread) found.push({ index, field: 'text', label, value: '', unread });
    if (step.do === 'type') add(index, 'text', label, { free: entry?.kind === 'document' });
    if (step.do === 'send') { add(index, 'text', 'message', { free: true }); add(index, 'person', 'person', { person: true }); }
    if (step.do === 'choose') add(index, 'text', step.target);
    if (step.do === 'search_web') add(index, 'target', 'search words');
    if (step.near) add(index, 'near', single(called(list.name)) || 'row');
    // An entry of a list is mostly what the task was about. One of a menu costs nothing when nobody changes it.
    if (['click', 'drag'].includes(step.do) && entry && !step.near && (entry.row || entry.kind === 'item' && !/tree/i.test(list.kind ?? ''))) add(index, 'target', single(called(list.name)), { listed: true });
  }
  const make = ({ label, person, free, listed, index }, value, kind) => {
    const known = value ? blanks.find((blank) => alike(blank.was, value)) : null, own = person || free && label === 'message' ? label : called(label);
    if (!known) return blanks.push({ kind, label: own, was: value, app: items[index].window?.app, ...(listed && { listed }) }) - 1;
    // The field that it was typed in names it better than the list it was chosen from.
    if (person) known.kind = 'person';
    if (!listed && known.listed) { known.label = own || known.label; if (!person && known.kind === 'name') known.kind = kind; delete known.listed; }
    known.label ||= own;
    return blanks.indexOf(known);
  };
  const dated = (entry, { from, to, time, format }) => {
    const at = make(entry, entry.value.slice(from, to), 'date'), away = daysApart(time, now);
    Object.assign(blanks[at], { kind: 'date', format, ...(Math.abs(away) < 2 && { days: away }) });
    return at;
  };
  const inside = new Map();
  for (const entry of found) {
    const { index: step, field, value } = entry, days = daysIn(value, now), whole = days[0] && !days[0].from && days[0].to === value.length, hole = { step, field };
    hole.blank = whole ? dated(entry, days[0]) : make(entry, value, entry.unread ? 'name' : kindOf(value, entry.label, entry));
    if (days.length && !whole) inside.set(hole, days.map((day) => ({ from: day.from, to: day.to, blank: dated({ index: step, label: 'date', value }, day) })));
    holes.push(hole);
  }
  // "Hi Anna, here is the report" says Anna as well.
  for (const hole of holes) {
    const text = items[hole.step].step[hole.field] ?? '', spots = inside.get(hole) ?? [];
    if (blanks[hole.blank].kind === 'date' || !text) continue;
    for (const [at, { was, kind }] of [...blanks.entries()].sort((a, b) => b[1].was.length - a[1].was.length)) {
      if (at === hole.blank || ['text', 'number', 'date'].includes(kind) || was.length < 3 || was.length >= text.length) continue;
      // Anna Smith is greeted by the first name only.
      const first = kind === 'person' && /^\p{Lu}\p{Ll}{2,} \p{Lu}/u.test(was) ? was.split(' ')[0] : '';
      for (const words of [was, first].filter(Boolean)) for (const match of text.matchAll(new RegExp('(?<![\\p{L}\\p{N}])' + escape(words) + '(?![\\p{L}\\p{N}])', 'gu'))) {
        const from = match.index, to = from + words.length;
        if (!spots.some((spot) => from < spot.to && to > spot.from)) spots.push({ from, to, blank: at, ...(words !== was && { part: 'first' }) });
      }
    }
    if (!spots.length) continue;
    hole.parts = [];
    let at = 0;
    for (const { from, to, ...part } of spots.sort((a, b) => a.from - b.from)) { if (from > at) hole.parts.push(text.slice(at, from)); hole.parts.push(part); at = to; }
    if (at < text.length) hole.parts.push(text.slice(at));
  }
  // Every blank needs a name of its own that can be said.
  const taken = new Set();
  for (const blank of blanks) { blank.unclear = !blank.label; blank.name = unused(taken, blank.label || blank.kind); }
  return { blanks, holes };
}

// Everything that can be learned from one showing.
function understand(events, { now = Date.now() } = {}) {
  const safe = guard(events), cleaned = clean(safe.events), { left, gaps } = cleaned;
  let items = withApps(cleaned);
  const rounds = roundsIn(items);
  if (rounds) items.splice(rounds.from + rounds.size, rounds.size * (rounds.count - 1));
  if (items.length > MOST) { gaps.push('everything after step ' + MOST); items = items.slice(0, MOST); }
  return {
    steps: items.map(({ step }) => step), ...blanksOf(items, now), gaps, left, hidden: safe.hidden, rounds, asks: items.flatMap(({ risk }, step) => risk ? [{ step, kind: risk }] : []),
    // A page that was open already has no address here.
    page: !!items[0]?.opens && BROWSERS.test(items[0].window.app), apps: [...new Set(items.map(({ window }) => window?.app).filter((app) => app && !SHELL.test(app)))],
  };
}

// ---- In words ----

const APPS = { msedge: 'Edge', winword: 'Word', powerpnt: 'PowerPoint', explorer: 'File Explorer' };
// One plain sentence for a step, with every word of it that would be kept.
function stepLine(step, unread, days) {
  const { target, text, near } = step, on = target ? quote(target) : '', day = (words) => days.reduce((line, [was, name]) => line.replace(quote(was), () => quote(was) + ' (' + name + ')'), words);
  return cased({
    open_app: () => 'open ' + (APPS[target.toLowerCase()] ?? cased(target)), open_site: () => 'open the page ' + target, search_web: () => 'search the web for ' + on,
    click: () => (step.button === 'right' ? 'right-click ' : step.count === 2 ? 'double-click ' : 'click ') + on + (near ? ' at ' + quote(near) : ''),
    turn: () => 'turn ' + on + ' ' + text, choose: () => 'choose ' + quote(text) + ' in ' + on, type: () => day('type ' + quote(text) + (on && ' in ' + on)), send: () => day('send ' + quote(text) + (step.person ? ' to ' + quote(step.person) : '')) + '. I ask first',
    press: () => 'press ' + keyLabel(step.keys) + (step.count ? ' ' + step.count + ' times' : ''), drag: () => 'drag ' + on + ' onto ' + quote(step.onto), set: () => 'set ' + on + ' to ' + step.amount + '%', save: () => 'save', window: () => step.change + ' the window',
    yours: () => unread ? 'wait for you to enter what I could not read' + (on && ' in ' + on) + ', unless you say what goes there' : 'wait for you to enter ' + (target === 'code' ? 'the code' : on || 'the secret part') + '. It is not kept',
    hand: () => step.action === 'drag' ? 'drag at the same place as now' : 'click ' + (on || 'the same place as now, known by a small picture of it'),
  }[step.do]?.() ?? step.do) + '.';
}
function linesOf({ steps, blanks, holes, asks }) {
  const days = blanks.filter(({ days }) => days !== undefined).map(({ was, days }) => [was, ['yesterday', 'today', 'tomorrow'][days + 1]]);
  return steps.map((step, at) => stepLine(step, holes.some((hole) => hole.step === at) && step.do === 'yours', days) + (step.do !== 'send' && asks.some((one) => one.step === at) ? ' I ask first.' : ''));
}

// What else there is to know before it is kept. It is read aloud, so it names no words that were typed.
function remarks({ steps, blanks, holes, asks, gaps, left, rounds, page, hidden }) {
  const named = blanks.filter(({ listed }) => !listed || blanks.length < 5).map(({ name }) => 'the ' + name), risky = [...new Set(asks.map(({ kind }) => kind))], yours = (unread) => steps.some((step, at) => step.do === 'yours' && holes.some((hole) => hole.step === at) === unread);
  return [
    rounds && 'You did it ' + rounds.count + ' times, so I keep one round, and you can name several at once.',
    left && 'I left out ' + (left === 1 ? 'one detour or mistake.' : left + ' detours or mistakes.'),
    named.length && 'This can change each time: ' + joined([...named.slice(0, 6), ...(named.length > 6 ? [(named.length - 6) + ' more'] : [])]) + '.',
    yours(false) && 'What looked secret is not kept, so you enter it yourself each time.',
    yours(true) && 'I could not read everything you typed. You enter that, or tell me what goes there.',
    risky.length && 'I still ask before I ' + joined(risky.map((kind) => VERBS[kind]), 'or') + '.',
    page && 'It starts on a page that was open already, so have that page open.',
    hidden && 'I left out private windows.',
    gaps.length && 'I could not learn ' + joined(gaps) + ', so your AI has to help there.',
  ].filter(Boolean).join(' ');
}

// ---- Kept as a recipe ----

const short = z.string().min(1).max(60), index = z.number().int().min(0), part = z.strictObject({ blank: index, part: z.literal('first').optional() });
const WATCHED = z.strictObject({
  name: short, call: z.array(z.union([short, index])).min(1).max(20),
  // was: what the user showed. Empty when it could not be read.
  blanks: z.array(z.strictObject({ name: short, kind: z.enum(Object.keys(SAYS)), was: z.string().max(4000), format: z.string().max(20).optional(), days: z.number().int().min(-1).max(1).optional(), steady: z.boolean().optional() })).max(MOST * 3),
  holes: z.array(z.strictObject({ step: index, field: z.enum(['text', 'person', 'target', 'near']), blank: index, parts: z.array(z.union([z.string().max(4000), part])).max(200).optional() })).max(MOST * 3),
  asks: z.array(z.strictObject({ step: index, kind: z.enum(Object.keys(VERBS)) })).max(MOST),
  rounds: z.strictObject({ from: index, size: z.number().int().min(1), count: z.number().int().min(2) }).nullable(),
});
// The user enters something themselves, and the steps go on after that.
const YOURS = z.strictObject({ do: z.literal('yours'), target: z.string().min(1).max(200).optional() });
const checkStep = (step) => step.do === 'yours' ? YOURS.parse(step) : step.do === 'hand' ? ByHand.check(step) : STEP.parse(step);

// Whether what was read from the file is still a task of this kind.
function checkWatched({ steps, watched, slots, fills }) {
  try {
    const { call, blanks, holes, asks, rounds } = WATCHED.parse(watched);
    steps.forEach(checkStep);
    return steps.length > 0 && steps.length <= MOST && !slots.length && !fills.length && call.every((one) => typeof one === 'string' || blanks[one]) && asks.every(({ step }) => steps[step]) && (!rounds || rounds.from + rounds.size <= steps.length) &&
      holes.every(({ step, field, blank, parts = [] }) => (typeof steps[step]?.[field] === 'string' || steps[step]?.do === 'yours') && blanks[blank] && parts.every((one) => typeof one === 'string' || blanks[one.blank]));
  } catch { return false; }
}

const wordList = (text) => [...String(text).matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)].map((match) => ({ word: match[0].normalize('NFKC').toLowerCase().replace(/['’]/g, ''), from: match.index, to: match.index + match[0].length }));
const LOOSE = new Set(['a', 'an', 'the', 'my', 'our', 'me', 'please', 'up']);

// The words that start it. What the user names after one of the blanks stays a blank: "invoice for Anna".
function callOf(name, blanks) {
  const list = wordList(name).filter(({ word }) => !LOOSE.has(word)).map(({ word }) => word), call = [];
  const known = blanks.map(({ was, kind, steady }, at) => ({ at, words: kind === 'text' || steady ? [] : wordList(was).map(({ word }) => word) })).filter(({ words }) => words.length && words.length <= 5).sort((a, b) => b.words.length - a.words.length);
  for (let i = 0; i < list.length;) {
    const blank = known.find(({ words }) => words.every((word, j) => list[i + j] === word));
    call.push(blank ? blank.at : list[i]);
    i += blank ? blank.words.length : 1;
  }
  return call.some((one) => typeof one === 'string') ? call : list;
}

function entryFor(name, plan) {
  const blanks = plan.blanks.map(({ name, kind, was, format, days, steady }) => ({ name, kind, was, ...(format && { format }), ...(days !== undefined && { days }), ...(steady && { steady }) })), call = callOf(name, blanks);
  return { shown: true, say: call.filter((one) => typeof one === 'string'), steps: plan.steps, fills: [], slots: [], ready: !plan.gaps.length, watched: { name, call, blanks, holes: plan.holes, asks: plan.asks, rounds: plan.rounds } };
}

// Shown twice: what was the same both times does not change, and what differed does.
function compared(old, plan) {
  const shape = ({ steps, holes }) => JSON.stringify(steps.map((step, at) => { const { look, x, y, ...rest } = step; for (const hole of holes) if (hole.step === at) rest[hole.field] = ''; return rest; }));
  if (!old || old.watched.blanks.length !== plan.blanks.length || shape({ steps: old.steps, holes: old.watched.holes }) !== shape(plan)) return plan;
  return { ...plan, blanks: plan.blanks.map((blank, at) => { const before = old.watched.blanks[at]; return { ...blank, name: before.name, unclear: false, ...(blank.was && blank.days === undefined && alike(before.was, blank.was) && { steady: true }) }; }) };
}

// ---- "Do that again for Anna with tomorrow's date" ----

const ASKING = /^(?:(?:ok(?:ay)?|hey|hi|please|now|so|and|then|alright|all right|yes|great|perfect|cool)[\s,.!]+|(?:can|could|would|will) you (?:please )?|i (?:want|need) you to |i.?d like you to |let.?s |go ahead and )+/i;
const RUN = /^(?:do|run|repeat|redo|replay|perform|start|execute|launch|carry out|go through|go ahead with|play back|use)\s+(?:(?:my|the|that|a|another)\s+)?/i;
const NOUN = /^\s*(?:task|thing|steps?|routine|recipe|job)\b/i;
const NOT_A_VALUE = /^(?:it|this|that|these|those|him|her|them|his|hers|their|me|you|us|everyone|everybody|all|each|someone|somebody|something|anything|the same|the other|another|other|one|last|next|previous|here|there|then|what|who|which)\b|\?|\b(?:unless|until|whenever|because|if)\b/i;
const PLACES = 'for|with|to|on|in|at|using|saying|that says|from|dated|by';
const SWAPS = /^(?:replace|change|swap)\b/i;

// The names that a blank goes by, as long as no other one has them too.
function namesOf(blanks) {
  const names = blanks.map(({ name }, at) => ({ at, name: name.toLowerCase() }));
  for (const [at, { kind }] of blanks.entries()) for (const name of SAYS[kind])
    if (!names.some((other) => other.name === name) && blanks.filter((other) => SAYS[other.kind].includes(name)).length === 1) names.push({ at, name });
  return names.sort((a, b) => b.name.length - a.name.length);
}

// A value as the field wants it, or null when it cannot be one.
function fitting(blank, said, sure, now) {
  const { kind, was } = blank;
  let own = kind === 'text' ? String(said).trim() : plain(said).replace(/[.,;:!]+$/, '');
  if (!own || own.length > 4000 || isSecret(own)) return null;
  if (kind === 'date') { const day = dayMeant(own, now, blank.format); return day === null ? null : writeDay(day, blank.format); }
  if (kind !== 'text' && (!sure && NOT_A_VALUE.test(own) || own.split(' ').length > 8) || kind === 'number' && !NUMBER.test(own) || kind === 'email' && !/@/.test(own)) return null;
  // "5 hours" in a field that only held a number
  if (kind === 'number' && /^[\d.,]+$/.test(was)) own = /\d[\d.,]*/.exec(own)[0];
  // Spoken names come in small letters.
  if (['person', 'name'].includes(kind) && /^\p{Lu}/u.test(was) && own === own.toLowerCase()) own = own.replace(/(?<![\p{L}\p{N}'’])\p{Ll}/gu, (letter) => letter.toUpperCase());
  if (kind === 'text' && /^\p{Lu}/u.test(was)) own = cased(own);
  // The ending of a file is rarely said.
  return kind === 'file' && !/\.\w{2,5}$/.test(own) ? own + (/\.\w{2,5}$/.exec(was)?.[0] ?? '') : own;
}

// What the words after the name say about the blanks: a Map of blank => values. Null when any word is left that nobody understands.
function wishes(rest, blanks, now, given = new Map()) {
  const values = new Map(given), quotes = [], names = namesOf(blanks), open = (...kinds) => blanks.flatMap(({ kind, steady, was }, at) => (kinds.includes(kind) || !was) && !steady && !values.has(at) ? [at] : []);
  const back = (words) => words.replace(/\u0001(\d+)\u0001/g, (_, at) => quotes[at]);
  const set = (at, words, more) => {
    const own = at === undefined || values.has(at) && !more ? null : fitting(blanks[at], back(words), /\u0001/.test(words), now);
    if (own === null) return -1;
    values.set(at, more ? [...values.get(at), own] : [own]);
    return at;
  };
  // The only one there is. With two of a kind it is not clear.
  const only = (list) => list.length === 1 ? list[0] : undefined;
  const named = (words) => {
    for (const { at, name } of names) {
      const own = escape(name).replace(/ /g, '\\s+');
      const found = new RegExp(`^(?:(?:the|a|an|my|set|make|change|use)\\s+)*${own}(?:\\s+(?:is|as|to|set to|being|should be|says?|saying|of|changed to|called|named)|\\s*[:=])?\\s+(\\S[\\s\\S]*)$`, 'i').exec(words) ?? new RegExp(`^(\\S[\\s\\S]*?)\\s+as (?:the |my )?${own}$`, 'i').exec(words);
      if (found) return { at, value: found[1] };
    }
    return null;
  };
  // One thing that was said, such as "Anna", "tomorrow's date", or "the amount 75". The blank it went to, or -1.
  const take = (words) => {
    const turned = SWAPS.test(words) && /^\w+ (\S[\s\S]*?) (?:with|to|by|for) (\S[\s\S]*)$/i.exec(words), swap = turned ? [words, turned[2], turned[1]] : /^(\S[\s\S]*?)\s+(?:instead of|rather than|not)\s+(\S[\s\S]*)$/i.exec(words);
    if (swap) {
      const old = back(swap[2]), by = names.find(({ name }) => alike(old.replace(/^(?:the|my) /i, ''), name)), at = blanks.findIndex(({ was }) => was && alike(was, old));
      return set(by?.at ?? (at >= 0 ? at : dayMeant(old, now) !== null ? only(open('date')) : undefined), swap[1]);
    }
    const own = named(words), value = back(words);
    if (own) return set(own.at, own.value);
    const kind = dayMeant(value, now) !== null && blanks.some(({ kind }) => kind === 'date') ? 'date' : /@\S+\.\S/.test(value) ? 'email' : /^(?:https?:\/\/|www\.)/i.test(value) ? 'link' : NUMBER.test(value) ? 'number' : /\.\w{2,4}$/.test(value) && open('file').length ? 'file' : null;
    if (kind) return set(only(open(kind)), words);
    // A plain name is the person, or else the only name there is.
    const people = open('person').filter((at) => blanks[at].was), all = open('name', 'file', 'person');
    return set(only(people.length ? people : all.length ? all : blanks.length === 1 ? open('text', 'link') : []), words);
  };
  let text = rest.replace(/["“”]([^"“”]+)["“”]/g, (_, inside) => '\u0001' + (quotes.push(inside) - 1) + '\u0001').replace(/^[\s,.!:;-]+|[\s.!]+$/g, '');
  const TAIL = /(?:^|[\s,]+)(?:please|thanks|thank you|again|now|this time|once more)$/i, HEAD = /^(?:but|and|this time|now|only|just|again|once more|one more time)(?:[\s,]+|$)/i;
  while (TAIL.test(text)) text = text.replace(TAIL, '');
  while (HEAD.test(text)) text = text.replace(HEAD, '');
  for (let first = true; text; first = false) {
    const lead = new RegExp(`^(?:(?:and|but|also|then|,)[\\s,]*)*(?:(${PLACES})\\s+)?`, 'i').exec(text), word = lead[1]?.toLowerCase();
    let body = text.slice(lead[0].length);
    const own = named(body), free = word === 'saying' || word === 'that says' ? only(open('text')) : own && blanks[own.at].kind === 'text' ? own.at : undefined;
    // A message goes on to the end, whatever is in it.
    if (free !== undefined) return set(free, own?.at === free ? own.value : body) < 0 ? null : values;
    // Words that follow without "for" or "with" can make it another request.
    if (!body || first && !word && !own && !SWAPS.test(body) && !/\s(?:instead of|rather than)\s/i.test(body)) return null;
    const skip = own && body.endsWith(own.value) ? body.length - own.value.length : 0, end = (SWAPS.test(body) ? /,|\s+(?:and|but)\s/i : new RegExp(`[,;]|\\s+(?=(?:and|but|${PLACES})\\s)`, 'i')).exec(body.slice(skip)), cutAt = end ? end.index + skip : body.length;
    text = body.slice(cutAt).trim();
    body = body.slice(0, cutAt).trim();
    const at = take(body);
    if (at < 0) return null;
    // "For Anna, Ben, and Carla": once for each of them.
    for (let more; (more = new RegExp(`^(?:,\\s*(?:and\\s+)?|and\\s+)(?!(?:${PLACES}|and|but|also|then|the)\\s)([^,]+?)(?=\\s*,|\\s+(?:and|but|${PLACES})\\s|$)`, 'i').exec(text));) {
      const value = back(more[1]), day = dayMeant(value, now) !== null;
      if (named(more[1]) || blanks[at].kind === 'text' || day !== (blanks[at].kind === 'date') || /\sinstead of\s/i.test(value) || !day && NUMBER.test(value) !== (blanks[at].kind === 'number')) break;
      if (set(at, more[1], true) < 0) return null;
      text = text.slice(more[0].length).trim();
    }
  }
  return values;
}

// What a blank is when nobody says anything about it. A day that was today is today again.
const usual = ({ was, days, format }, now) => days !== undefined ? writeDay(later(now, days), format) : was;

// The steps with everything filled in. values: blank => list, and several values mean several rounds. Null when it is not clear.
function filled({ steps, watched: { blanks, holes, asks, rounds } }, values, now) {
  const lists = [...values.values()].filter((list) => list.length > 1), count = lists[0]?.length ?? 1;
  if (lists.some((list) => list.length !== count) || count > ROUNDS) return null;
  // Two amounts for one person are not two rounds.
  if (count > 1 && ![...values].some(([at, list]) => list.length > 1 && blanks[at].kind !== 'number')) return null;
  const round = (n) => {
    const given = (at) => { const list = values.get(at); return list?.[Math.min(n, list.length - 1)]; }, own = (at) => given(at) ?? usual(blanks[at], now), done = steps.map((step) => ({ ...step }));
    for (const { step, field, blank, parts } of holes) {
      const value = given(blank) ?? (parts ? parts.map((one) => typeof one === 'string' ? one : one.part === 'first' ? own(one.blank).split(' ')[0] : own(one.blank)).join('') : own(blank));
      // What could not be read is entered by the user, unless they say what goes there.
      if (done[step].do !== 'yours') done[step][field] = value;
      else if (value) done[step] = { do: 'type', ...(done[step].target && { target: done[step].target, replace: true }), text: value };
    }
    done.forEach(checkStep);
    // These steps ask first, also when the app itself would not.
    for (const { step, kind } of asks) done[step].ask = VERBS[kind];
    return done;
  };
  try {
    if (count < 2) return round(0);
    // What comes before and after the repeated part is done once. Without one, everything but the opening is repeated.
    const from = rounds?.from ?? (steps[0].do === 'open_app' ? 1 : 0), to = rounds ? from + rounds.size : steps.length, all = Array.from({ length: count }, (_, n) => round(n));
    return [...all[0].slice(0, from), ...all.flatMap((one) => one.slice(from, to)), ...all.at(-1).slice(to)];
  } catch { return null; }
}

// Where the name of a task ends in what was said, with what was said for the blanks in it. Null when it is another name.
function calledIn(call, list, said) {
  const taken = new Map();
  let at = 0;
  for (const [i, one] of call.entries()) {
    while (at < list.length && LOOSE.has(list[at].word)) at++;
    if (at >= list.length) return null;
    if (typeof one === 'string') {
      const { word } = list[at++];
      // Speech recognition and fingers miss a letter now and then.
      if (word !== one && !(one.length > 4 && word[0] === one[0] && Math.abs(word.length - one.length) < 2 && distance(word, one) === 1)) return null;
      continue;
    }
    const next = call[i + 1], from = at;
    while (at < list.length && at - from < 5 && (typeof next === 'string' ? list[at].word !== next : !(at > from && /^(?:with|for|to|on|using|saying|and|but|from|dated|at|instead)$/.test(list[at].word)))) at++;
    if (at === from) return null;
    taken.set(one, said.slice(list[from].from, list[at - 1].to));
  }
  return { at, taken };
}

const made = (item, rest, now, taken = new Map()) => {
  const { blanks } = item.watched, given = new Map();
  for (const [at, words] of taken) { const own = fitting(blanks[at], words, false, now); if (own === null) return null; given.set(at, [own]); }
  const values = wishes(rest, blanks, now, given), steps = values && filled(item, values, now);
  return steps && { id: item.id, steps, names: [] };
};
const usable = ({ ready, score }) => ready && score.fails < 2;

// The steps for a request that says the name of a task that was shown, or null when it is not certain.
function match(items, request, now = Date.now()) {
  const said = plain(request).replace(ASKING, '').replace(/[’`]/g, "'"), found = [];
  if (!said || said.length > 1500 || /^(?:don't|do not|never|stop|why|what|how|when|where|who|is|did|was)\b/i.test(said)) return null;
  const run = RUN.exec(said)?.[0].length;
  for (const item of items) if (item.watched && usable(item)) for (const begin of run ? [run, 0] : [0]) {
    const text = said.slice(begin), list = wordList(text), { call } = item.watched, hit = (begin || call.length > 1) && calledIn(call, list, text);
    // One short word alone can mean anything, so that needs a "do" before it.
    const steps = hit && made(item, text.slice(list[hit.at - 1].to).replace(NOUN, ''), now, hit.taken);
    if (steps) { found.push({ steps, size: call.length }); break; }
  }
  found.sort((a, b) => b.size - a.size);
  return found.length && found[1]?.size !== found[0].size ? found[0].steps : null;
}

// For the AI, when it has to do the task itself: what is filled in stands in braces.
function outline({ steps, watched: { name, blanks, holes } }) {
  const list = steps.map((step) => ({ ...step })), brace = (at) => blanks[at].steady ? blanks[at].was : '{' + blanks[at].name + '}';
  for (const { step, field, blank, parts } of holes) if (list[step].do !== 'yours') list[step][field] = parts ? parts.map((one) => typeof one === 'string' ? one : brace(one.blank)).join('') : brace(blank);
  return quote(name) + ': ' + JSON.stringify(list.flatMap((step) => step.do === 'yours' ? [] : step.do !== 'hand' ? [step] : step.action === 'click' && step.target ? [{ do: 'click', target: step.target }] : []));
}

// What showing.cjs needs: reads what was shown, keeps it under a name, and does it again with other words.
class WatchMe {
  // place: (event) => where something without a name is, see placeFor. ai: (question) => answer, used once at most and only after the user has seen the steps.
  // means: whether a request already does something else.
  constructor({ skills, recipes, place, ai, means = () => false, now = Date.now }) {
    Object.assign(this, { skills: skills ?? recipes.skills, place, ai, means, now, plans: new WeakMap() });
  }

  // A place without a name is looked at right away, before the next click changes it. Never in a window that hides itself.
  see(event) {
    const { window } = event, from = event.control ?? event.from?.control, bare = event.what === 'click' ? !labelOf(from) && !EMPTY.has(from?.kind) : event.what === 'drag' && !(labelOf(from) && labelOf(event.to?.control));
    if (!bare || !this.place || event.place || window?.guarded || inShell(window) || isPrivate(window)) return null;
    return Promise.resolve(this.place(event)).then((place) => { if (place) event.place = place; }, () => {});
  }

  // What would be kept, for the user to look at. Keeps nothing. hidden: windows were left out before.
  read(events, { hidden = false } = {}) {
    const plan = understand(events, { now: this.now() });
    if (!plan.steps.some((step) => step.do !== 'open_app')) return null;
    plan.hidden ||= hidden;
    this.plans.set(events, plan);
    return { steps: plan.steps.length, lines: linesOf(plan), values: plan.blanks.map(({ name, was }) => ({ name, text: was })), missed: remarks(plan) };
  }

  // Only what read has shown before is kept.
  async keep(events, words) {
    const shown = this.plans.get(events), name = plain(words).replace(/^["“']+|["”'.!]+$/g, '').replace(/^(?:the|my) (?=\S)/i, ''), { skills } = this;
    if (!shown) throw new Error('These steps were not shown to you yet.');
    if (!wordList(name).length || name.length > 60) throw new Error('A few words are best for a name, such as “weekly report”.');
    if (SECRET.test(name) || isSecret(name)) throw new Error('I don’t keep passwords or numbers like that. Choose another name.');
    if (this.means(name)) throw new Error('“' + name + '” already means something else to me. Choose another name.');
    const call = callOf(name, shown.blanks).join(' '), old = skills.list('recipe').find(({ watched }) => watched && (alike(watched.name, name) || watched.call.join(' ') === call)), plan = compared(old, shown);
    if (plan === shown) await this.nameBlanks(plan);
    const entry = entryFor(name, plan);
    if (!checkWatched(entry)) throw new Error('These steps cannot be kept. Say “watch me” to show them again.');
    const item = old ? skills.improve(old, entry) : skills.add('recipe', entry);
    await skills.save();
    return { id: item.id, name, steps: item.steps.length, ready: item.ready };
  }

  // Better names for blanks whose field has none. Only the kinds and labels go to the AI, never what was typed. The field of a chat has the name of a person in it, so that stays here too.
  async nameBlanks({ steps, blanks, holes, apps }) {
    const unclear = blanks.filter(({ unclear }) => unclear);
    // One blank without a label is clear enough by its kind.
    if (!this.ai || unclear.length < 2) return;
    try {
      const lines = steps.map((step, at) => step.do + holes.filter((hole) => hole.step === at).map(({ blank }) => ' [blank ' + blank + ', a ' + blanks[blank].kind + (blanks[blank].label ? ' called ' + blanks[blank].label : '') + ']').join('') + (['type', 'choose', 'turn', 'set'].includes(step.do) && step.target && !MESSAGE.test(step.target) ? ' in ' + quote(step.target) : ''));
      const answer = await this.ai({ system: 'You name the blanks of a computer task. Answer only with JSON: an object from the number of each blank to a plain English name of one or two words in small letters, such as {"0":"customer","2":"due date"}.', text: 'Apps: ' + apps.join(', ') + '\nSteps:\n' + lines.join('\n') + '\nName the blanks ' + unclear.map((blank) => blanks.indexOf(blank)).join(', ') + '.' });
      const names = JSON.parse(/\{[\s\S]*\}/.exec(String(answer?.text ?? answer))[0]), taken = new Set(blanks.filter(({ unclear }) => !unclear).map(({ name }) => name));
      for (const blank of unclear) {
        const name = plain(names[blanks.indexOf(blank)]).toLowerCase();
        blank.name = unused(taken, /^\p{L}[\p{L}\p{N} '-]{1,24}$/u.test(name) && name.split(' ').length < 4 ? name : blank.kind);
      }
    } catch { /* The plain names do as well. */ }
  }

  find(id) { return this.skills.list('recipe').find((item) => item.id === id && item.watched); }

  // What can be different, with what it is when nobody says anything about it.
  values(id) { return (this.find(id)?.watched.blanks ?? []).filter(({ steady }) => !steady).map((blank) => ({ name: blank.name, text: usual(blank, this.now()) })); }

  // texts: a new one for each of values(id).
  again(id, texts) {
    const item = this.find(id), before = this.values(id), now = this.now(), values = new Map();
    if (!item || !usable(item) || texts.length !== before.length) return null;
    const open = item.watched.blanks.flatMap(({ steady }, at) => steady ? [] : [at]);
    for (const [i, text] of texts.entries()) {
      if (text === before[i].text) continue;
      const own = fitting(item.watched.blanks[open[i]], text, true, now);
      if (own === null) return null;
      values.set(open[i], [own]);
    }
    const steps = filled(item, values, now);
    return steps && { id, steps, names: [] };
  }

  // The same with what the user said after "do it again with", such as "Anna with tomorrow's date" or "Anna, Ben, and Carla".
  asked(id, words) {
    const item = this.find(id);
    return item && usable(item) ? made(item, words ? 'with ' + words : '', this.now()) : null;
  }

  note(id) {
    const item = this.find(id);
    return item ? 'The user showed WormDive this task before. Its steps for run_plan, with what changes in braces. Fill that in from the request, ask for what is missing, and trust what the app shows now:\n' + outline(item).slice(0, 4000) : '';
  }
}

// Where something without a name is: its part of the window and a small picture of it, as by-hand.cjs keeps them.
const placeFor = (native, displays) => async (event) => {
  const from = event.from ?? event, { x, y } = from, own = displays().find(({ bounds }) => x >= bounds.x && y >= bounds.y && x < bounds.x + bounds.width && y < bounds.y + bounds.height);
  const area = (await native.request('findWindows', { query: '' })).find(({ handle }) => String(handle) === String(event.window?.id))?.area;
  if (!own || !area?.width) return null;
  const round = (value) => Math.round(value * 10_000) / 10_000, share = (point) => ({ x: round((point.x - area.x) / area.width), y: round((point.y - area.y) / area.height) }), { bounds } = own, window = { width: area.width, height: area.height };
  if (event.what === 'drag') { const end = share(event.to); return { ...share(from), toX: end.x, toY: end.y, window }; }
  const look = await native.request('look', { display: own.id, x: Math.round((x - bounds.x) * 1000 / (bounds.width - 1)), y: Math.round((y - bounds.y) * 1000 / (bounds.height - 1)) });
  return look && { ...share(from), window, look };
};

module.exports = { WatchMe, match, outline, checkStep, checkWatched, placeFor, guard, daysIn, dayMeant, writeDay };
