const { words, score } = require('./match.cjs');

// Names of the installed browsers, as soon as they are known.
let browsers = [];

// Turn a plain spoken command into plan steps without a model. The targets are whatever the person named:
// they are looked up among the real apps, windows, and controls when the step runs.
// Anything that needs judgement returns null and goes to the model.
const POLITE = /^(?:(?:um|uh|so|like|well|alright|all right|please|now|then|and|also|okay|ok|hey|can you|could you|would you|will you|i want you to|i need you to|go ahead and|just)[\s,]+)+/i;
const TRAILING = /[\s,]+(?:please|for me|now|thanks|thank you)$/i;
const VERB = '(?:open|launch|start|run|go to|navigate to|visit|switch to|bring up|focus|click|tap|press|hit|select|choose|type|write|enter|scroll|search|google|wait|close|exit|quit|minimi[sz]e|maximi[sz]e|restore|copy|paste|cut|undo|redo|save|refresh|reload|go back|go forward|set|turn|drag|move)';
// Shortcuts that mean the same in nearly every Windows app.
const SHORTCUTS = [
  [/^copy(?: (?:it|that|this))?$/, ['ControlKey', 'C']], [/^paste(?: (?:it|that|this|here))?$/, ['ControlKey', 'V']], [/^cut(?: (?:it|that|this))?$/, ['ControlKey', 'X']],
  [/^undo(?: (?:it|that|this))?$/, ['ControlKey', 'Z']], [/^redo(?: (?:it|that|this))?$/, ['ControlKey', 'Y']], [/^select (?:all|everything)$/, ['ControlKey', 'A']],
  [/^(?:refresh|reload)(?: (?:it|this|the page|page))?$/, ['F5']],
  [/^(?:open )?(?:a )?new tab$/, ['ControlKey', 'T']], [/^go back$/, ['Menu', 'Left']], [/^go forward$/, ['Menu', 'Right']],
];
const SPLIT = new RegExp(String.raw`\s*(?:,\s*and then|,\s*then|,\s*and|,|\band then|\bthen|\band)\s+(?=(?:please\s+)?${VERB}\b)`, 'i');
const COMPOSE = /^(?:a|an|the|my|some|something|in|up|out|about|this|that|it|what|whatever)\b|\b(?:poem|essay|story|summary|summari[sz]e|paragraph|e-?mail|letter|message|reply|response|code|list of|about|answer)\b/i;
const VAGUE = /^(?:it|this|that|these|those|one|them|there|here|something|anything|everything|my|a|an|some|any|all|another|the (?:first|second|third|last|next|other|same|right|best|latest|newest))\b/i;
const KEYS = {
  ctrl: 'ControlKey', control: 'ControlKey', shift: 'ShiftKey', alt: 'Menu', windows: 'LWin', win: 'LWin',
  enter: 'Return', return: 'Return', escape: 'Escape', esc: 'Escape', tab: 'Tab', space: 'Space', spacebar: 'Space',
  backspace: 'Back', delete: 'Delete', insert: 'Insert', home: 'Home', end: 'End', up: 'Up', down: 'Down', left: 'Left', right: 'Right',
};
const MODIFIERS = new Set(['ControlKey', 'ShiftKey', 'Menu', 'LWin']);
const FIELD = /^(.+?)\s+(?:in|into|in to|on)\s+(?:the\s+)?(.+?)(?:\s+(?:box|field|bar|input|text ?box))$/i;

function address(text) {
  const joined = text.trim().replace(/\s+dot\s+/gi, '.').replace(/\s+slash\s+/gi, '/').replace(/[.?!]+$/, '');
  if (/\s/.test(joined)) return null;
  const match = /^(?:https?:\/\/)?(?:[\w-]+\.)+([a-z]{2,24})(?::\d+)?(?:[/?#]\S*)?$/i.exec(joined);
  // A file name such as notes.txt looks like an address too.
  if (!match || /^(?:txt|docx?|xlsx?|pptx?|pdf|png|jpe?g|gif|mp[34]|wav|zip|exe|js|cjs|ts|py|cs|json|csv|html?|css|lua)$/i.test(match[1])) return null;
  return /^https?:/i.test(joined) ? joined : 'https://' + joined;
}

function keysOf(text) {
  const parts = text.toLowerCase().replace(/\b(?:the|key|button|keys)\b/g, ' ').replace(/\bpage (up|down)\b/g, 'page$1')
    .replace(/\b(up|down|left|right) arrow\b|\barrow (up|down|left|right)\b/g, '$1$2').split(/[\s+-]+|\bplus\b/).filter(Boolean);
  if (!parts.length || parts.length > 4) return null;
  const keys = parts.map((part) => KEYS[part] ?? { pageup: 'PageUp', pagedown: 'PageDown' }[part] ??
    (/^f(?:[1-9]|1\d|2[0-4])$/.test(part) ? part.toUpperCase() : /^[a-z]$/.test(part) ? part.toUpperCase() : /^\d$/.test(part) ? 'D' + part : null));
  if (keys.includes(null) || new Set(keys).size !== keys.length) return null;
  const main = keys.filter((key) => !MODIFIERS.has(key));
  if (main.length !== 1 || keys.at(-1) !== main[0]) return null;
  return keys.length === 1 && /^[A-Z]$/.test(keys[0]) ? null : keys;
}

function dictated(text) {
  const quoted = /^["“](.+)["”]\.?$/s.exec(text);
  if (quoted) return quoted[1];
  // Whisper ends every phrase with a period.
  return words(text).length <= 8 ? text.replace(/(?<!\.)\.$/, '') : text;
}

function clause(raw, last) {
  let text = raw.trim().replace(POLITE, '');
  let match;
  if ((match = /^(?:type|enter|write)\s+(?:(?:in|down|out)\s+)?(.+)$/is.exec(text))) {
    if (/^enter\b/i.test(text) && keysOf(text)) return { do: 'press', keys: keysOf(text) };
    const field = FIELD.exec(match[1].replace(/[.!]$/, ''));
    const value = dictated(field ? field[1] : match[1]);
    if (COMPOSE.test(value) && !/^["“]/.test(match[1])) return null;
    // "Write" often means compose. Only a short phrase is clearly meant word for word.
    if (/^write\b/i.test(text) && words(value).length > 4 && !/^["“]/.test(match[1])) return null;
    return { do: 'type', text: value, ...(field && { target: field[2] }) };
  }
  text = text.replace(/[.!?]+$/, '');
  if (last) text = text.replace(TRAILING, '');
  if ((match = /^save(?:\s+(?:it|this|that|the (?:file|document|note|notes)))?(?:\s+(?:as|under|with the name|and (?:call|name) it)\s+(.+))?$/i.exec(text))) {
    const name = match[1]?.replace(/^["“]|["”]$/g, '').replace(/\s+dot\s+/gi, '.').trim();
    return { do: 'save', ...(name && { target: name }) };
  }
  const shortcut = SHORTCUTS.find(([phrase]) => phrase.test(text.toLowerCase()));
  if (shortcut) return { do: 'press', keys: shortcut[1] };
  if ((match = /^(?:move|send|put)\s+(.+?)\s+(?:to|on|onto)\s+(?:the\s+|my\s+)?((?:(?:far|upper|lower)\s+)?(?:left|right|main|primary|other|next|top|bottom)|second|third)\s+(?:display|monitor|screen)$/i.exec(text))) {
    const target = match[1].replace(/^the\s+/i, '').replace(/\s*\b(?:app|application|program|window)$/i, '');
    const named = target && !/^(?:it|this|that)$/i.test(target);
    if (named && (VAGUE.test(target) || words(target).length > 5)) return null;
    return { do: 'window', change: 'move', display: match[2].toLowerCase(), ...(named && { target }) };
  }
  if ((match = /^(close|exit|quit|minimi[sz]e|maximi[sz]e|restore)(?:\s+(.+))?$/i.exec(text))) {
    const change = /^(?:close|exit|quit)$/i.test(match[1]) ? 'close' : match[1].toLowerCase().replace(/s(?=e$)/, 'z');
    const target = (match[2] ?? '').replace(/^the\s+/i, '').replace(/\s*\b(?:app|application|program|window)$/i, '');
    if (!target || /^(?:it|this|that)$/i.test(target)) return { do: 'window', change };
    if (VAGUE.test(target) || /\b(?:and|or|tab|all|except)\b/i.test(target) || words(target).length > 5) return null;
    return { do: 'window', change, target };
  }
  if ((match = /^(?:set|turn|drag|move)\s+(?:the\s+)?(.+?)(?:\s+slider)?(?:\s+(?:up|down))?\s+to\s+(\d{1,3})\s*(?:%|percent)?$/i.exec(text)) && Number(match[2]) <= 100)
    return { do: 'set', target: match[1], amount: Number(match[2]) };
  if ((match = /^wait(?:\s+for)?\s+(\d+|a|one|two|three|five|ten)\s+seconds?$/i.exec(text)))
    return { do: 'wait', seconds: Math.min(30, Number(match[1]) || { a: 1, one: 1, two: 2, three: 3, five: 5, ten: 10 }[match[1].toLowerCase()]) || 1 };
  if ((match = /^scroll\s+(?:all the way\s+)?(?:down\s+|up\s+)?to\s+the\s+(top|bottom|end)$/i.exec(text)))
    return { do: 'scroll', to: match[1].toLowerCase() === 'top' ? 'top' : 'bottom' };
  if ((match = /^(open|launch|start|run|go to|navigate to|visit|switch to|bring up|focus)(?:\s+up)?\s+(.+)$/i.exec(text))) {
    const verb = match[1].toLowerCase();
    const another = /^(?:another|a (?:new|second|fresh))\s+/i;
    const extra = another.test(match[2]);
    match = [match[0], match[2].replace(another, '')];
    const site = address(match[1].replace(/^the\s+(?:website|site|page)\s+/i, ''));
    if (site) return { do: 'open_site', target: site };
    const target = match[1].replace(/^the\s+/i, '').replace(/\s+(?:app|application|program|window)$/i, '');
    if (VAGUE.test(match[1]) || VAGUE.test(target) || /\b(?:and|or|then)\b/i.test(target) || words(target).length > 5) return null;
    return { do: 'open_app', target, ...(extra ? { new: true } : !/^(?:open|launch|start|run)$/.test(verb) && { new: false }) };
  }
  if ((match = /^(?:(?<verb>google)(?! chrome\b)|search(?: on| in)? (?:the )?(?:web|internet|(?<site>google)(?! chrome\b)|online)(?: for)?)\s+(?<words>.+)$/i.exec(text)) ||
      (match = /^search for\s+(?<words>.+?)\s+(?:on|in|using) (?:the )?(?:web|internet|(?<site>google)|online)$/i.exec(text)) ||
      (match = /^search for\s+(?<words>.+?)\s+online$/i.exec(text))) {
    const { words: query, verb, site } = match.groups;
    // "Cats in Chrome" names the browser, or it is part of the search. That needs judgement.
    const last = /\s(?:in|on|using|with|through)\s+(?:my\s+|the\s+)?(.+)$/i.exec(query)?.[1].replace(/\s+browser$/i, '');
    if (/ (?:and|then) (?:tell|find|give|show|summari|compare|pick)/i.test(query) || (last && browsers.some((name) => score(last, name) >= 80))) return null;
    return verb || site ? { do: 'open_site', target: 'https://www.google.com/search?q=' + encodeURIComponent(query) } : { do: 'search_web', target: query };
  }
  if ((match = /^(?:press|hit)\s+(.+)$/i.exec(text)) && keysOf(match[1])) return { do: 'press', keys: keysOf(match[1]) };
  if ((match = /^(?:click|tap|press|hit|select|choose)(?:\s+on)?\s+(.+)$/i.exec(text))) {
    const named = /^(?:the\s+)?(.+?)(?:\s+(button|link|tab|checkbox|menu item))?$/i.exec(match[1]);
    if (VAGUE.test(match[1]) || /\b(?:and|or|then|ones?)\b/i.test(named[1]) || words(named[1]).length > 7) return null;
    return { do: 'click', target: named[1].replace(/^["“]|["”]$/g, ''), ...(named[2] && { kind: named[2].toLowerCase() }) };
  }
  if ((match = /^scroll\s+(up|down)(?:\s+(a bit|a little|a lot))?$/i.exec(text)))
    return { do: 'scroll', amount: (/lot/i.test(match[2]) ? 12 : match[2] ? 3 : 6) * (match[1].toLowerCase() === 'up' ? 1 : -1) };
  return null;
}

const FILLER = /^(?:(?:um+|uh+|so|like|well|okay|ok|alright|all right|hey)[\s,.]+)+/i;

function parseCommand(raw) {
  let text = String(raw).trim().replace(FILLER, '');
  if (text.length > 400 || /\?\s*$/.test(text) && !/^(?:can|could|would|will) you\b/i.test(text)) return null;
  const steps = [];
  const place = /^(?:please\s+)?in\s+(?:the\s+)?([^,]{2,50}),\s+/i.exec(text);
  if (place) {
    if (VAGUE.test(place[1])) return null;
    steps.push({ do: 'open_app', target: place[1].replace(/\s+(?:app|window)$/i, ''), new: false });
    text = text.slice(place[0].length);
  }
  const parts = text.split(SPLIT).filter((part) => part?.trim());
  for (const [index, part] of parts.entries()) {
    const step = clause(part, index === parts.length - 1);
    if (!step) return null;
    // "type rock and roll" could have been cut in two. Only a key press safely follows dictated words.
    if (steps.at(-1)?.do === 'type' && !['press', 'save'].includes(step.do)) return null;
    steps.push(step);
  }
  return steps.length && steps.length <= 8 ? steps : null;
}

// The app or site a sentence begins with. It can be opened before the sentence is finished.
function openingStep(raw) {
  const text = String(raw).trim().replace(FILLER, '');
  if (/\?\s*$/.test(text) || /^(?:google|search)\b/i.test(text)) return null;
  // Whatever follows is still to come, so only the first few words matter here.
  const [first] = text.split(/\s*,\s*|\s+(?:and|then)\b/i);
  const step = first ? clause(first, true) : null;
  if (!['open_app', 'open_site'].includes(step?.do)) return null;
  return step;
}

module.exports = { parseCommand, openingStep, address, knowBrowsers: (names) => { browsers = names; } };
