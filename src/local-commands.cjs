const { words, score, withoutOpening } = require('./match.cjs');
const { everyday } = require('./everyday.cjs');
const { textOf, pcWords, reminder, fact } = require('./pc-words.cjs');

// Names of the installed browsers, as soon as they are known.
let browsers = [];

// Turn a plain spoken command into plan steps without a model. The targets are whatever the person named:
// they are looked up among the real apps, windows, and controls when the step runs.
// Anything that needs judgement returns null and goes to the model.
// "Why don't you open Discord?" and "how about we open Discord?" are requests, whatever the question mark says.
const SUGGEST = String.raw`(?:why don.?t (?:you|we)|how about (?:you|we)|(?:can|could) we)`;
const ASKS = new RegExp(String.raw`^\W*(?:(?:can|could|would|will) you|${SUGGEST})\b`, 'i');
const POLITE = /^(?:(?:um+|uh+|oh|yeah|yes|yep|yo|so|like|well|alright|all right|please|now|then|and|also|okay|ok|hey|(?:can|could|would|will) you(?: maybe| possibly)?|why don.?t (?:you|we)|how about (?:you|we)|maybe|i want you to|i need you to|i.?d like you to|just|quickly|real quick)[\s,]+)+/i;
const TRAILING = /(?:[\s,]+(?:please|for me|(?:right )?now|thanks|thank you|(?:real|really) (?:quick|fast)|quickly|if you (?:can|could|would)|if (?:it|they)(?:.s| is|.re| are)(?: not|n.t)(?: already)? open(?: already| yet)?|would you|will you|um+|uh+))+$/i;
// "I want to open Discord" is a request. "I want to go to Rome" is not one for this PC.
const WISH = /^(?:i (?:want|need|would like) to|i.?d like to|i wanna|let.?s|(?:can|could) we)\s+(?:just\s+)?(?=(?:open|launch|pull up|bring up|close|minimi[sz]e|maximi[sz]e|scroll|search|undo)\b|go to (?:\S+(?:\.| dot )[a-z]{2,}\S*)$)/i;
// Speech recognition writes names with capitals, so these small words mean that a sentence goes on, not that an app is called so.
const SENTENCE = /(?:^|\s)(?:is|are|was|were|am|isn.t|aren.t|wasn.t|has|have|had|does|did|doesn.t|will|would|should|could|can|can.t|won.t)\b|\s(?:sounds?|looks?|feels?|seems?|takes?|makes?|keeps?|gets?|needs?|means?|sucks?|crash(?:es|ed)?|freezes|works|said|says|went|got)\b|[.?!;]\s/;
const ASIDE = /^(?:to|with|from|for|on|in|at|by|through|over|up|off|out|about|around|but|no|not|enough|more|me|us|him|her|your|his|their|our|bed|sleep|work|school|college|church|hell|heaven|jail)\b|\s(?:in|on|at|with|without|from|about|than|if|when|whenever|once|as soon as|following|every ?time|each time|the (?:moment|second|minute)|while|because|before|after|until|i|you|he|she|we|they|me|her|him|us|today|tonight|tomorrow|yesterday|someday|later|sometimes?|next (?:week|month|year)|every (?:day|time)|maybe|instead|anymore|automatically|by default|by itself)\b|(?:^|\s)(?:i|you|he|she|it|we|they|that|there)['’](?:s|m|re|ve|d|ll)\b/;
// “Go back to playing” names no app either.
const unnamed = (target) => SENTENCE.test(target) || ASIDE.test(target) || /^(?:playing|gaming)\b/i.test(target);
// All the ways to say where to go.
const GO = 'go (?:back |over |in)?to|navigate to|head (?:back |over )?to|jump (?:back |over )?to|hop (?:over to|onto|on|into)|take me (?:back )?to|bring me (?:back )?to|switch (?:back |over )?to|bring up|pull up';
const VERB = '(?:open|launch|start|run|' + GO + '|visit|focus|click|tap|press|hit|select|choose|type|write|enter|scroll|search|google|wait|close|exit|quit|minimi[sz]e|maximi[sz]e|restore|copy|paste|cut|undo|redo|save|refresh|reload|go back|go forward|set|turn|drag|move|zoom|mute|unmute|print|shut|step back|take (?:it|that) back|revert|don.?t save|do not save|discard|(?:right|double)[- ]?click|hide|snap|drag|highlight|rename|bold|italici[sz]e|underline|paste|delete the|center|split|hover|unmaximi[sz]e|unminimi[sz]e|bring back|lock (?:the|my|this)|restart (?:the|my|this)|empty the|dim|raise|lower the|lower my|increase the|decrease the|pause|resume|draw|make (?:it|this|that|a new)|put (?:it|this|that|the window))';
// Shortcuts that mean the same in nearly every Windows app.
const SHORTCUTS = [
  [/^copy(?: (?:it|that|this))?$/, ['ControlKey', 'C']], [/^paste(?: (?:it|that|this|here))?$/, ['ControlKey', 'V']], [/^cut(?: (?:it|that|this))?$/, ['ControlKey', 'X']],
  [/^select (?:all|everything)$/, ['ControlKey', 'A']],
  [/^(?:refresh|reload)(?: (?:it|this|the page|page))?$/, ['F5']],
  [/^(?:open )?(?:(?:a )?new|another) tab$/, ['ControlKey', 'T']], [/^close (?:the |this |that )?(?:current )?tab$/, ['ControlKey', 'W']],
  [/^(?:reopen|bring back|open) (?:the )?(?:last|closed|last closed) tab(?: again)?$/, ['ControlKey', 'ShiftKey', 'T']],
  [/^(?:go to (?:the )?|switch to (?:the )?)?next tab$/, ['ControlKey', 'Tab']], [/^(?:go to (?:the )?|switch to (?:the )?)?(?:previous|last) tab$/, ['ControlKey', 'ShiftKey', 'Tab']],
  [/^zoom in(?: (?:a bit|a little|more))?$/, ['ControlKey', 'Oemplus']], [/^zoom out(?: (?:a bit|a little|more))?$/, ['ControlKey', 'OemMinus']], [/^(?:reset|normal) zoom$|^zoom (?:back )?to normal$/, ['ControlKey', 'D0']],
  [/^print(?: (?:it|this|that|this page|the page))?$/, ['ControlKey', 'P']],
  [/^show (?:me )?(?:the |my )?desktop$/, ['LWin', 'D']], [/^switch (?:the )?windows?$/, ['Menu', 'Tab']],
  [/^(?:play |skip to )?(?:the )?next (?:song|track)$|^skip (?:this|the) (?:song|track)$/, ['MediaNextTrack']],
  [/^(?:play )?(?:the )?(?:previous|last) (?:song|track)$/, ['MediaPreviousTrack']], [/^go back$/, ['Menu', 'Left']], [/^go forward$/, ['Menu', 'Right']],
];
// What people say before the verb: "and then why don't you go ahead and open".
const LEAD = String.raw`(?:(?:please|just|also|now|so|like|maybe|um+|uh+|okay|ok|and|then|can you|could you|${SUGGEST}|i want you to|i need you to|go (?:ahead )?(?:and|an))[\s,]+)*`;
const SPLIT = new RegExp(String.raw`\s*(?:,\s*and then|,\s*then|,\s*and|,|\band then|\bthen|\band|(?<=[.!?]))\s+(?=${LEAD}${VERB}\b)`, 'i');
// Where one step can end when what follows is not understood.
const LOOSE = /\s*(?:[,.!?;]\s+(?:(?:and|then|but)\s+)*|\s(?:and then|then|and|but)\s+)/i;
const COMPOSE = /^(?:a|an|the|my|some|something|in|up|out|about|this|that|it|what|whatever)\b|\b(?:poem|essay|story|summary|summari[sz]e|paragraph|e-?mail|letter|message|reply|response|code|list of|about|answer)\b/i;
const VAGUE = /^(?:it|this|that|these|those|one|them|there|here|something|anything|everything|my|a|an|some|any|all|another|the (?:first|second|third|last|next|other|same|right|best|latest|newest))\b/i;
const KEYS = {
  ctrl: 'ControlKey', control: 'ControlKey', shift: 'ShiftKey', alt: 'Menu', windows: 'LWin', win: 'LWin',
  enter: 'Return', return: 'Return', escape: 'Escape', esc: 'Escape', tab: 'Tab', space: 'Space', spacebar: 'Space',
  backspace: 'Back', delete: 'Delete', insert: 'Insert', home: 'Home', end: 'End', up: 'Up', down: 'Down', left: 'Left', right: 'Right',
};
const MODIFIERS = new Set(['ControlKey', 'ShiftKey', 'Menu', 'LWin']);
const FIELD = /^(.+?)\s+(?:in|into|in to|on)\s+(?:the\s+)?(.+?)(?:\s+(?:box|field|bar|input|text ?box))$/i;

const COUNTS = { once: 1, twice: 2, one: 1, a: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const countOf = (text) => Math.min(50, Number(text) || COUNTS[text?.toLowerCase()] || 1);
const NUMBER = '(\\d{1,2}|a|one|two|three|four|five|six|seven|eight|nine|ten)';

// "Undo", "take that back", "go back two steps", "control Z": all the ways to say it.
function undoing(text) {
  // The whole last task, however long ago it was
  if (/^(?:undo|revert|reverse|take back|roll back) (?:everything|all of (?:it|that|this)|it all|the whole (?:thing|task|job)|(?:the |your )?(?:last|previous|whole) (?:task|job|request))(?: (?:that )?you(?: have|.ve)? (?:just )?(?:did|done|changed))?$|^(?:put|set|turn|change) everything back(?: (?:to )?(?:how|the way) (?:it|things) (?:was|were)(?: before)?)?$|^(?:take|roll) (?:everything|it all|the (?:whole|last) (?:thing|task)) back$/i.test(text)) return { do: 'undo', text: 'task' };
  let match = /^(undo|redo|revert)(?:\s+(?:it|that|this|what you (?:just )?did|(?:the |your |my )?last (?:thing|one|change|action|edit|picture|drawing)|the (?:picture|drawing)))?(?:\s+(?:in|on) (?:the )?(.{2,40}))?$/i.exec(text);
  if (match) return { do: match[1].toLowerCase() === 'redo' ? 'redo' : 'undo', ...(match[2] && { target: match[2] }) };
  if (/^(?:take (?:it|that|this) back|put it back(?: (?:how|the way) it was)?)$/i.test(text)) return { do: 'undo' };
  if (/^(?:press |hit |do )?(?:a )?(?:control|ctrl)[\s+-]*z$/i.test(text)) return { do: 'undo', amount: 1 };
  if ((match = new RegExp('^(undo|redo)(?: (?:it|that))? (?:(once|twice)|' + NUMBER + ' (?:times?|steps?|changes?)|(?:the )?last ' + NUMBER + '(?: (?:times?|things?|steps?|changes?))?)$', 'i').exec(text)))
    return { do: match[1].toLowerCase(), amount: countOf(match[2] ?? match[3] ?? match[4]) };
  if ((match = new RegExp('^(?:step back|(?:go|move) back|undo)(?: (?:(?:the )?last |just )?' + NUMBER + ')? steps?$|^step back$|^undo the last step$', 'i').exec(text))) return { do: 'undo', amount: countOf(match[1]) };
  return null;
}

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
  // Speech recognition ends every phrase with a period.
  return words(text).length <= 8 ? text.replace(/(?<!\.)\.$/, '') : text;
}

const GENERIC = /^(?:(?:the |this |that |my )?(?:link|file|folder|image|picture|photo|video|document|page|website|site|app|program|game|e-?mail|message|attachment|menu|music|full ?screen)|(?:page|line|row|column|cell|slide|chapter|step|level) (?:number )?[a-z]?\d+)$/i;

const OPEN = new RegExp(String.raw`^(open|launch|start|run|${GO}|visit|focus(?: on(?= [A-Z]))?)(?:\s+up)?\s+(.+)$`);

function clause(raw) {
  let text = raw.trim(), before;
  do { before = text; text = text.replace(POLITE, '').replace(GO_AND, '').replace(WISH, ''); } while (text !== before);
  let match;
  // "I need Discord open" and "get Discord up". A name is written with a capital.
  if ((match = /^(?:i (?:want|need)|get|have) (?:me )?(?:the |my )?([A-Z0-9][^,.?!]{1,40}?) (?:up|open|opened|running|up and running)$/.exec(text.replace(/[.!?]+$/, '').replace(TRAILING, '').replace(/^\S+/, (verb) => verb.toLowerCase())))) text = 'open ' + match[1];
  // Words for a picture are written with the text tool of the drawing app.
  const lettering = textOf(text);
  if (lettering === null) return null;
  if (lettering) return { do: 'pc', target: 'shape', ...lettering };
  text = text.replace(/^(?:put|insert|add|paste) ((?:the )?(?:today['’]?s |current )?(?:date|time))(?: in)?(?: here| there)?(?=[.!?]*$)/i, 'type $1').replace(/^(type (?:the )?(?:today['’]?s |current )?(?:date|time)) here(?=[.!?]*$)/i, '$1');
  if ((match = /^(?:type|enter|write)\s+(?:(?:in|down|out)\s+)?(.+)$/is.exec(text))) {
    if (/^enter\b/i.test(text) && keysOf(text)) return { do: 'press', keys: keysOf(text) };
    const field = FIELD.exec(match[1].replace(/[.!]$/, ''));
    // The question mark of "can you type hello?" is not part of the text.
    const said = field ? field[1] : match[1];
    if (/^(?:the )?(?:today['’]?s |current )?(?:date|time)$/i.test(said.replace(/[.!?]+$/, '')) && !field) return { do: 'type', text: /time/i.test(said) ? new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) };
    const value = dictated(ASKS.test(raw) && !/^(?:who|what|when|where|why|which|how|is|are|do|does|did|can|could|will|would)\b/i.test(said) ? said.replace(/\?$/, '') : said);
    if (COMPOSE.test(value) && !/^["“]/.test(match[1])) return null;
    // "Write" often means compose. Only a short phrase is clearly meant word for word.
    if (/^write\b/i.test(text) && words(value).length > 4 && !/^["“]/.test(match[1])) return null;
    return { do: 'type', text: value, ...(field && { target: field[2] }) };
  }
  text = text.replace(/[.!?]+$/, '').replace(/[\s,]+(?:um+|uh+)[\s,.]+/gi, ' ').replace(TRAILING, '');
  if ((match = /^save(?:\s+(?:it|this|that|(?:the|this|that|my) (?:file|document|doc|note|notes|work|changes|project)))?(?:\s+(?:as|under|with the name|and (?:call|name) it)\s+(.+))?$/i.exec(text))) {
    // "As a PDF" names a kind of file, not the file.
    if (/^an? /i.test(match[1])) return null;
    const name = match[1]?.replace(/^["“]|["”]$/g, '').replace(/\s+dot\s+/gi, '.').trim();
    return { do: 'save', ...(name && { target: name }) };
  }
  const back = undoing(text);
  if (back) return back.target && (VAGUE.test(back.target) || words(back.target).length > 4) ? null : back;
  if (/^(?:no[\s,]+)?(?:(?:don.?t|do not) save(?: (?:it|that|them|anything|the changes))?|discard(?: (?:it|them|that|(?:the |my )?changes))?|(?:close (?:it )?)?without saving)$/i.test(text)) return { do: 'unsaved', text: 'discard' };
  const machine = pcWords(text);
  if (machine) return machine;
  // Keys said without "press": "control C", "F5".
  if (/^(?:control|ctrl|alt)[\s+-]+\S/i.test(text) || /^f\d{1,2}$/i.test(text)) { const keys = keysOf(text); if (keys) return { do: 'press', keys }; }
  if (/^(?:press |hit )?(?:the )?print screen\b/i.test(text)) return null;
  if (/^(?:www\.|https?:)?\S+\.\S+$/i.test(text) && address(text)) return { do: 'open_site', target: address(text) };
  // Null means that it is about these things but needs the AI.
  const usual = everyday(text, { vague: (name) => VAGUE.test(name) || unnamed(name), words });
  if (usual !== undefined) return usual;
  const shortcut = SHORTCUTS.find(([phrase]) => phrase.test(text.toLowerCase()));
  if (shortcut) return { do: 'press', keys: shortcut[1] };
  // An address opens in a new tab by itself. Which page a plain name means is for the AI.
  if ((match = /^((?:open|go to)\s+.+?)\s+in\s+(?:a\s+|another\s+)?new tab$/i.exec(text))) {
    const page = clause(match[1]);
    return page?.do === 'open_site' ? page : null;
  }
  // A tab with a name is found by it. Closing one brings it forward first, so the right one goes.
  if ((match = /^(close|go to|switch to|show(?: me)?|open)\s+(?:the\s+|my\s+)?(.+?)\s+tab$/i.exec(text)) && !/^(?:(?:a|an|another|other|others|new|this|that|all|every|first|second|third|last|\w+ other)\b)/i.test(match[2])) {
    if (VAGUE.test(match[2]) || words(match[2]).length > 5) return null;
    const tab = { do: 'click', target: match[2], kind: 'tab' };
    return /^close$/i.test(match[1]) ? [tab, { do: 'press', keys: ['ControlKey', 'W'] }] : tab;
  }
  if ((match = /^(?:move|send|put|throw|stick|bring|drag|snap|shove)\s+(.+?)\s+(?:over\s+)?(?:to|on|onto)\s+(?:the\s+|my\s+)?((?:(?:far|upper|lower)\s+)?(?:left|right|main|primary|other|next|top|bottom)|second|third)\s+(?:display|monitor|screen)$/i.exec(text))) {
    const target = match[1].replace(/^the\s+/i, '').replace(/\s*\b(?:app|application|program|window)$/i, '');
    const named = target && !/^(?:it|this|that)$/i.test(target);
    if (named && (VAGUE.test(target) || words(target).length > 5)) return null;
    return { do: 'window', change: 'move', display: match[2].toLowerCase(), ...(named && { target }) };
  }
  if ((match = /^(?:turn (?:the |my )?(?:volume|sound) |(?:the )?volume )(up|down)(?:\s+(a bit|a little|a lot))?$|^turn (?:it|the music) (up|down)$|^(louder|quieter)$/i.exec(text))) {
    const up = /up|louder/i.test(match[1] ?? match[3] ?? match[4]);
    return { do: 'press', keys: [up ? 'VolumeUp' : 'VolumeDown'], count: /lot/i.test(match[2]) ? 15 : match[2] ? 2 : 5 };
  }
  // Closing can be said in many ways. Shutting down the PC is something else.
  let unsaved;
  const closing = /^(?:close|exit|quit|shut|end)\b(?:\s+(?:out of|out|down|off))?(?=\s|$)/i.exec(text);
  if (closing) {
    const rest = text.slice(closing[0].length).trim().replace(/[\s,]+(?:(?:and|but)\s+)?(?:without saving|(?:don.?t|do not) save|discard)(?:\s+(?:it|them|that|anything|(?:the |my )?changes))?$/i, () => { unsaved = 'discard'; return ''; });
    if (/^(?:shut|end)/i.test(text) && (!rest || /^(?:up|it|this|that)$/i.test(rest) && !/down/i.test(closing[0]) || /\b(?:computer|pc|laptop|machine|system|windows|call|meeting|door|light)s?\b/i.test(rest))) return null;
    // "Quit it" and "quit smoking" are about people.
    if (/^quit/i.test(text) && /^(?:it|this|that|[a-z]+ing\b.*)$/.test(rest)) return null;
    text = 'close ' + rest;
  }
  if ((match = /^(close|exit|quit|minimi[sz]e|maximi[sz]e|restore)(?:\s+(.+))?$/i.exec(text))) {
    const change = /^(?:close|exit|quit)$/i.test(match[1]) ? 'close' : match[1].toLowerCase().replace(/s(?=e$)/, 'z');
    const target = (match[2] ?? '').replace(/^the\s+/i, '').replace(/\s*\b(?:app|application|program|window)$/i, '');
    const more = unsaved && { unsaved };
    if (!target || /^(?:it|this|that)$/i.test(target)) return { do: 'window', change, ...more };
    if (VAGUE.test(target) || unnamed(target) || /\b(?:and|or|tabs?|all|except|mode)\b/i.test(target) || words(target).length > 5) return null;
    return { do: 'window', change, target, ...more };
  }
  if ((match = /^(?:set|turn|drag|move)\s+(?:the\s+)?(.+?)(?:\s+slider)?(?:\s+(?:up|down))?\s+to\s+(\d{1,3})\s*(?:%|percent)?$/i.exec(text)) && Number(match[2]) <= 100)
    return { do: 'set', target: match[1], amount: Number(match[2]) };
  if ((match = /^wait(?:\s+for)?\s+(\d+|a|one|two|three|five|ten)\s+seconds?$/i.exec(text)))
    return { do: 'wait', seconds: Math.min(30, Number(match[1]) || { a: 1, one: 1, two: 2, three: 3, five: 5, ten: 10 }[match[1].toLowerCase()]) || 1 };
  if ((match = /^scroll\s+(?:all the way\s+)?(?:down\s+|up\s+)?to\s+the\s+(top|bottom|end)$/i.exec(text)))
    return { do: 'scroll', to: match[1].toLowerCase() === 'top' ? 'top' : 'bottom' };
  if ((match = OPEN.exec(text.replace(/^\S+/, (verb) => verb.toLowerCase())))) {
    const verb = match[1].toLowerCase();
    const another = /^(?:another|a (?:new|second|fresh))\s+/i;
    const extra = another.test(match[2]);
    match = [match[0], match[2].replace(another, '')];
    // "The link" and "a new game" are things on the screen, not apps. "Page 5" is a place in one.
    if (GENERIC.test(match[1]) || verb === 'start' && /\bover$/i.test(match[1]) || /\b(?:as (?:an? )?admin(?:istrator)?|(?:minimi|maximi)[sz]ed)$/i.test(match[1])) return null;
    const site = address(match[1].replace(/^the\s+(?:website|site|page)\s+/i, ''));
    if (site) return { do: 'open_site', target: site };
    // "My DMs" and "my downloads" are names. "My latest invoice" has to be worked out.
    match[1] = match[1].replace(/^my\s+(?!(?:latest|newest|last|recent|first|next|other|old|new|best|favou?rite|own|current)\b)/i, '');
    const target = match[1].replace(/^the\s+/i, '').replace(/\b([b-df-hj-np-tv-z]{2,3})['’]s$/i, '$1s').replace(/\s+again$/, '').replace(/\s+(?:app|application|program|window)$/i, '');
    // People visit places and start doing things. "Can you run it" and "can you open PDFs" ask what is possible.
    if (verb === 'visit' || unnamed(target) || /^(?:start|run)$/.test(verb) && /^[a-z]+ing\b/.test(target)) return null;
    if (/\b(?:(?:can|could) (?:you|we)|why don.?t (?:you|we))\b/i.test(raw) && (verb === 'run' || /^(?:open|launch|start)$/.test(verb) && /(?:^|\s)(?:[A-Z]{2,5}s|(?:file|document|link|image|picture|photo|video|app|program|website|page)s)$/.test(target))) return null;
    if (VAGUE.test(match[1]) || VAGUE.test(target) || /\b(?:and|or|then)\b/i.test(target) || words(target).length > 5) return null;
    return { do: 'open_app', target, ...(extra ? { new: true } : !/^(?:open|launch|start|run)$/.test(verb) && { new: false }) };
  }
  if ((match = /^(?:(?<verb>google)(?! (?:chrome|maps|docs|drive|sheets|slides|translate|calendar|photos|earth|meet|play)\b)|search(?: on| in)? (?:the )?(?:web|internet|(?<site>google)(?! chrome\b)|online)(?: for)?)\s+(?<words>.+)$/i.exec(text)) ||
      (match = /^search for\s+(?<words>.+?)\s+(?:on|in|using) (?:the )?(?:web|internet|(?<site>google)|online)$/i.exec(text)) ||
      (match = /^search for\s+(?<words>.+?)\s+online$/i.exec(text))) {
    const { words: query, verb, site } = match.groups;
    // "Cats in Chrome" names the browser, or it is part of the search. That needs judgement.
    const last = /\s(?:in|on|using|with|through)\s+(?:my\s+|the\s+)?(.+)$/i.exec(query)?.[1].replace(/\s+browser$/i, '');
    // "Google was better before" is about Google.
    if (verb && (/^(?:it|this|that|them|these|those)$/i.test(query) || !/^(?:who|what|when|where|why|which|how)\b/i.test(query) && /(?:^|\s)(?:is|are|was|were|has|does|did)\b/.test(query))) return null;
    if (/ (?:and|then) (?:tell|find|give|show|summari|compare|pick)/i.test(query) || (last && browsers.some((name) => score(last, name) >= 80))) return null;
    return verb || site ? { do: 'open_site', target: 'https://www.google.com/search?q=' + encodeURIComponent(query) } : { do: 'search_web', target: query };
  }
  if ((match = /^(right|double)[- ]?click(?:\s+on)?\s+(?:the\s+)?(.+)$/i.exec(text))) {
    if (VAGUE.test(match[2]) || words(match[2]).length > 7) return null;
    return { do: 'click', target: match[2].replace(/^["“]|["”]$/g, ''), ...(/right/i.test(match[1]) ? { button: 'right' } : { count: 2 }) };
  }
  if ((match = new RegExp('^(?:press|hit)\\s+(.+?)\\s+(?:(twice)|' + NUMBER + '\\s+times)$', 'i').exec(text)) && keysOf(match[1])) return { do: 'press', keys: keysOf(match[1]), count: countOf(match[2] ?? match[3]) };
  if ((match = /^(?:press|hit)\s+(.+)$/i.exec(text)) && keysOf(match[1])) return { do: 'press', keys: keysOf(match[1]) };
  if ((match = /^(?:click|tap|press|hit|select|choose)(?:\s+on)?\s+(.+)$/i.exec(text))) {
    // Where it is only helps a person. The name has to fit exactly one thing anyway.
    match[1] = match[1].replace(/(?:\s+(?:up|down|over))?(?:\s+(?:at|in|on) the (?:very )?(?:(?:top|bottom|left|right|upper|lower|side|corner|hand)[\s-]*)+)?(?:\s+(?:up |over |down )?there)?$/i, '') || match[1];
    const named = /^(?:the\s+)?(.+?)(?:\s+(button|link|tab|checkbox|menu item))?$/i.exec(match[1]);
    if (VAGUE.test(match[1]) || !/^["“]/.test(named[1]) && (SENTENCE.test(named[1]) || /^me\b/.test(named[1])) || /\b(?:and|or|then|ones?)\b/i.test(named[1]) || !/^["“]/.test(named[1]) && /\s(?:when(?:ever)?|once|if|after|until|as soon as|every ?time|each time|the (?:moment|second|minute))\s/i.test(named[1]) || words(named[1]).length > 7) return null;
    return { do: 'click', target: named[1].replace(/^["“]|["”]$/g, ''), ...(named[2] && { kind: named[2].toLowerCase() }) };
  }
  if ((match = /^scroll\s+(up|down)(?:\s+(a bit|a little|a lot))?$/i.exec(text)))
    return { do: 'scroll', amount: (/lot/i.test(match[2]) ? 12 : match[2] ? 3 : 6) * (match[1].toLowerCase() === 'up' ? 1 : -1) };
  return null;
}

// The "and" of "go ahead and open it" does not join two steps. Speech recognition often hears "get an open".
const LEADING_GO = String.raw`^((?:(?:(?:can|could|would|will) you|${SUGGEST}|i (?:want|need) you to|please|just|now|let.?s)\s+)*)(?:go (?:ahead )?(?:and|an)|get (?:and|an)(?=\s+(?:uh+\s+|um+\s+)?${VERB}\b))\s+`;
const GO_AND = new RegExp(LEADING_GO, 'i');
const FILLER = /^(?:(?:um+|uh+|oh|yeah|yes|yep|yo|so|like|well|okay|ok|alright|all right|hey)[\s,.]+)+/i;

const EMPTY = /^\W*(?:(?:um+|uh+|and|then|so|like|okay|ok|yeah|please|thanks)\b\W*)*$/i;
const NOISE = /^(?:(?:um+|uh+|and|then|also|so|okay|ok|well|yeah|hey|hello|hi)[\s,.]+)+/i;
// People also call it by another name: "Skydive, open Paint". Only before something to do, so "Computer Management" stays a name.
const CALLED = new RegExp(String.raw`^(?:(?:hey|hi|hello|ok|okay|yo|um+|uh+|so)[\s,.]+)*(?:[a-z]{3,8}[\s-]?dive|computer|assistant|jarvis|alexa|siri|cortana|buddy|bro|dude|man)[\s,.:!]+(?=${LEAD}${VERB}\b)`, 'i');
// "Yo, what's up? Draw a heart." The words before the request are only friendly.
const SMALL_TALK = new RegExp(String.raw`^(?:(?:yo|hey|hi|hello|so|okay|ok|well|alright|man|bro|dude|buddy|computer|assistant|[a-z]{3,8}[\s-]?dive)[\s,.!?]+)*(?:what.?s (?:up|good|going on|new|happening)|how(?:.s| is) it going|how (?:are |)(?:you|ya)(?: doing)?|good (?:morning|afternoon|evening)|(?:nice|good) to (?:see|meet) you|long time no see|sup|wassup)(?: today)?(?:,? (?:man|bro|dude|buddy|my (?:man|friend)))?(?:[\s,]*[,.!?]+\s*|\s+(?=${LEAD}${VERB}\b))(?=\S)`, 'i');
const begin = (raw) => withoutOpening(String(raw).trim().replace(CALLED, '')).replace(SMALL_TALK, '').replace(CALLED, '').replace(/^(?:hello|hi|hey)[\s,.]+(?=(?:why|can|could|open|go)\b)/i, '').replace(FILLER, '').replace(GO_AND, '$1');

// "Open Discord and go to settings" means the settings in Discord, when there are any.
function inside(before, step, part) {
  if (['open_app', 'open_site'].includes(before?.do) && step.do === 'open_app' && step.new === false && /\b(?:go|head|jump|hop|take|bring)\b/i.test(part)) step.inside = true;
}

// Apps have these too, so after an app is named they are not about Windows.
const OF_AN_APP = new Set(['display', 'screens', 'print', 'settings', 'search', 'dark mode', 'light mode', 'brightness', 'cancel', 'speakers', 'microphone', 'input', 'play', 'pause', 'folder', 'music', 'files', 'mail', 'calendar']);

function parseCommand(raw) {
  let text = begin(raw);
  // What to be reminded of can hold any words, so it is never cut into steps.
  const plain = text.replace(POLITE, '').replace(/[.!?]+$/, '').replace(TRAILING, '');
  const kept = reminder(plain);
  if (kept !== undefined) return kept && [kept];
  const known = plain.length < 120 && fact(plain);
  if (known) return [known];
  // Two apps in one breath. "Command and Conquer" is one, so what is installed decides when it runs.
  const both = /^(?:open|launch|start) (?:up )?((?:[\w.+-]+ ){0,3}?[\w.+-]+(?:, (?:[\w.+-]+ ?){1,3})*,? and (?:[\w.+-]+ ?){1,3})$/i.exec(plain);
  if (both && !SPLIT.test(plain) && !both[1].split(/,? and |, /).some((name) => VAGUE.test(name) || unnamed(name) || GENERIC.test(name) || address(name))) return [{ do: 'open_app', target: both[1], several: true }];
  if (text.length > 400 || /\?\s*$/.test(text) && !ASKS.test(text.split(/[.!?]\s+/).at(-1).replace(NOISE, '').replace(FILLER, ''))) return null;
  const steps = [];
  const place = /^(?:please\s+)?in\s+(?:the\s+)?([^,]{2,50}),\s+/i.exec(text);
  if (place) {
    if (VAGUE.test(place[1])) return null;
    steps.push({ do: 'open_app', target: place[1].replace(/\s+(?:app|window)$/i, ''), new: false });
    text = text.slice(place[0].length);
  }
  const parts = text.split(SPLIT).filter((part) => part?.trim() && !EMPTY.test(part));
  // The question mark belongs to the whole sentence: "Can you select everything and copy it?"
  let asked = false, begins = true;
  for (const part of parts) {
    if (begins) asked = ASKS.test(part.replace(NOISE, ''));
    begins = /[.!?]\s*$/.test(part);
    if (/\?\s*$/.test(part) && !asked) return null;
    const found = clause(part);
    if (!found) return null;
    const step = Array.isArray(found) ? found[0] : found;
    // "Open Discord and go to sound settings" means those of Discord.
    if (step.target === 'shape') {
      // "Open Krita and draw a heart" and "in Krita, draw a heart" say where.
      const where = place?.[1] ?? steps.at(-1)?.target;
      if (steps.some((before) => before.do !== 'open_app') || where && step.app) return null;
      if (where) step.app = where;
    } else if (step.do === 'pc' && (place || steps.some((before) => ['open_app', 'open_site'].includes(before.do)) && OF_AN_APP.has(step.target))) return null;
    // Nothing can follow when the PC is locked or offline, and words after a search have no clear place.
    const last = steps.at(-1);
    if (last?.do === 'pc' && (['lock', 'sleep', 'restart', 'shutdown', 'signout'].includes(last.target) || last.target === 'wifi' && last.change === 'off' || last.target === 'search' && step.do === 'type')) return null;
    // "type rock and roll" could have been cut in two. Only a key press safely follows dictated words.
    inside(steps.at(-1), step, part);
    if (steps.at(-1)?.do === 'type' && !['press', 'save'].includes(step.do)) return null;
    // "Close it and save" is about the question the app asks when it closes.
    const closing = steps.at(-1)?.change === 'close' && steps.at(-1);
    if (closing && !closing.unsaved && (step.do === 'unsaved' || step.do === 'save' && !step.target)) closing.unsaved = step.do === 'save' ? 'save' : step.text;
    else steps.push(...[found].flat());
  }
  return steps.length && steps.length <= 8 ? steps : null;
}

// The app or site a sentence begins with. It can be opened before the sentence is finished.
function openingStep(raw) {
  const text = begin(raw);
  if (/\?(?:\s|$)/.test(text) && !ASKS.test(text) || /^(?:google|search)\b/i.test(text)) return null;
  // Whatever follows is still to come, so only the first few words matter here.
  const [first] = text.split(/\s*,\s*|[.!?]\s+|\s+(?:and|then)\b/i);
  // "Open Discord and it crashes" tells what happens.
  if (/^(?:[\s,.!]+(?:and|then)?\s*|\s+)(?:(?:it|that|they)\s+[a-z]+s\b|(?:is|are|was|should|would|does)\s)/i.test(text.slice(first.length))) return null;
  const step = first ? clause(first) : null;
  if (!['open_app', 'open_site'].includes(step?.do)) return null;
  return step;
}

// The steps a request begins with, as far as they are understood. They run while the AI works out the rest.
function leadingSteps(raw) {
  const first = openingStep(raw);
  if (!first) return [];
  const steps = [first];
  const rest = begin(raw);
  // "Open Discord. No wait, Slack." Only the first step is certain then.
  if (/\b(?:wait|actually|no|never ?mind|instead|unless|don.?t|do not|not)\b/i.test(rest.replace(new RegExp(SUGGEST, 'gi'), ''))) return steps;
  const parts = rest.split(LOOSE).filter((part) => part?.trim());
  for (const part of parts.slice(1, 6)) {
    if (EMPTY.test(part)) continue;
    const step = clause(part);
    // Going somewhere can be done early. Whatever changes something waits for the whole request.
    if (!['open_app', 'open_site'].includes(step?.do)) break;
    inside(steps.at(-1), step, part);
    steps.push(step);
  }
  return steps;
}

module.exports = { parseCommand, openingStep, leadingSteps, address, knowBrowsers: (names) => { browsers = names; } };
