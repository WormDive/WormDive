// Everyday work with windows, text, files, the mouse, and media, in the words people use for it.
// Each rule covers a kind of action for any app. What it cannot place goes to the AI.
const key = (...keys) => ({ do: 'press', keys });
const inField = (...keys) => ({ ...key(...keys), field: true });
const inFiles = (...keys) => ({ ...key(...keys), files: true });
const NUMBERS = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const ORDER = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];
const number = (text) => Math.min(50, Number(text) || NUMBERS[text] || 1);
const GOING = String.raw`(?:(?:go|jump|scroll|get|move|take me|bring me)\s+)(?:(?:all the way|back|up|down|right|straight)\s+)*`;
const TEXT = String.raw`(?:text|word|sentence|title|heading|selection|it|this|that|these|them|all of it|everything|those)`;
const STYLES = { bold: 'B', italic: 'I', italics: 'I', italicize: 'I', italicise: 'I', underline: 'U', underlined: 'U' };

// What is said, and the steps for it. The text is in small letters here, without the words around it.
const RULES = [
  // Windows
  [/^(?:minimi[sz]e|hide) (?:them )?all$/, () => key('LWin', 'M')],
  [/^(?:bring|get|put) (?:everything|(?:them )?all(?: of (?:it|them))?|all (?:the |my )?windows) back(?: up)?$|^(?:bring back|restore|un-?minimi[sz]e|show) (?:everything|all (?:of )?(?:the |my )?windows)$/, () => key('LWin', 'ShiftKey', 'M')],
  [/^(?:show|see) (?:me )?(?:all (?:of )?)?(?:the |my )?(?:open )?windows$|^(?:open )?task view$/, () => key('LWin', 'Tab')],
  [/^(?:go|switch|flip|jump) back$|^(?:go|switch|flip|jump) (?:back )?to (?:the |my )?(?:last|previous|other) (?:window|app)$/, (text) => /^go back$/.test(text) ? null : key('Menu', 'Tab')],
  [/^(?:(?:un-?)?maximi[sz]e|restore down) ?(?:it|this|that|(?:the|this|my) window)?$/, (text) => /^un|down/.test(text) ? { do: 'window', change: 'restore' } : null],
  [/^(?:(?:go|enter|toggle|exit|leave|end|stop|close|get out of|come out of)\s+)?full ?screen(?: mode)?$/, () => ({ do: 'window', change: 'full' })],
  [/^(?:put|snap|place|show|set|line) (?:them|these|those|both|both of them|the windows|my windows|both windows|the two windows)(?: up)? (?:side by side|next to each other)$/, () => ({ do: 'window', change: 'beside' })],
  // Selecting and editing. Only where text is written, so that nothing happens to files.
  [/^(?:select|highlight|mark) (?:it all|all of (?:it|this|that|them)|all(?: the)?(?: text)?|everything|the whole (?:thing|page|document|text))$/, () => key('ControlKey', 'A')],
  [/^copy (?:it all|all(?: of (?:it|this|that))?|everything|all the text|the whole thing)$/, () => [key('ControlKey', 'A'), key('ControlKey', 'C')]],
  [/^copy (?:the selection|the selected text|what i (?:have )?selected)$/, () => key('ControlKey', 'C')],
  [/^cut (?:it|that|this) out$/, () => key('ControlKey', 'X')],
  [/^paste (?:(?:it|that|this) )?(?:here|in|in here|right here|in there|there)$/, () => key('ControlKey', 'V')],
  [/^paste (?:(?:it|that|this) )?(?:without (?:the )?formatting|as plain text|as text)$/, () => key('ControlKey', 'ShiftKey', 'V')],
  [/^(?:delete|erase|clear|remove|get rid of) (?:everything|it all|all(?: of (?:it|this|that))?|all (?:of )?the text|the whole (?:thing|text))$/, () => [inField('ControlKey', 'A'), inField('Back')]],
  [/^(?:delete|erase|remove|get rid of|take out) (?:the |that )?last (?:(\w+) )?words?$/, (_, count) => (!count || number(count) > 1 || NUMBERS[count]) && { ...inField('ControlKey', 'Back'), ...(number(count) > 1 && { count: number(count) }) }],
  [/^(?:delete|erase|remove|clear|get rid of|take out) (?:the |that |this )?(?:last |current |whole )?line$/, () => [inField('End'), inField('ShiftKey', 'Home'), inField('Back')]],
  [/^(?:delete|erase|clear|remove) (?:the )?(?:selection|selected text|what i (?:have )?selected|what.s selected)$/, () => inField('Delete')],
  [/^(?:delete|erase|remove) (?:it|this|that)$/, () => ({ ...key('Delete'), field: true, selected: true })],
  [/^(?:scratch|strike) (?:that|it|this)$/, () => ({ do: 'undo' })],
  [/^(?:select|highlight) (?:the |that )?last word$/, () => inField('ControlKey', 'ShiftKey', 'Left')],
  [/^(?:select|highlight) (?:the |this |that )?(?:whole |current |last )?line$/, () => [inField('End'), inField('ShiftKey', 'Home')]],
  [new RegExp(String.raw`^(?:make|turn|set|put) (?:the )?${TEXT} (?:in |to |into )?(bold|italics?|underlined?)$|^(bold|italici[sz]e|underline) (?:the )?${TEXT}$`), (_, a, b) => inField('ControlKey', STYLES[a ?? b])],
  [/^(?:(?:add|make|start|insert|go to|put in) )?(?:a |the )?(?:new|next|another) line$|^(?:go|move) down (?:a|one) line$/, () => inField('ShiftKey', 'Return')],
  [/^(?:go|move) up (?:a|one) line$/, () => inField('Up')],
  [new RegExp('^' + GOING + String.raw`to (?:the )?(?:very )?(end|beginning|start|front) of (?:the |this )?line$`), (_, side) => inField(side === 'end' ? 'End' : 'Home')],
  [new RegExp('^' + GOING + String.raw`to (?:the )?(?:very )?(end|beginning|start)(?: of (?:it|this|the (?:text|document|page|file|doc|note)))?$`), (_, side) => key('ControlKey', side === 'end' ? 'End' : 'Home')],
  // Moving through a page
  [new RegExp('^' + GOING + String.raw`(?:to )?(?:the )?(?:very )?(top|bottom)(?: of (?:it|this|the) ?(?:text|document|page|file|doc|list|chat|note|window|screen)?)?$`), (_, side) => ({ do: 'scroll', to: side })],
  [/^scroll (?:all the way )?(up|down) (?:to|till|until) the (?:very )?(?:end|top|bottom|beginning|start)$|^scroll (?:all the way|completely) (up|down)$|^scroll (up|down) all the way$/, (_, a, b, c) => ({ do: 'scroll', to: (a ?? b ?? c) === 'up' ? 'top' : 'bottom' })],
  [/^(?:keep (?:scrolling|going down)|scroll)(?: (up|down))?(?: (?:some more|more|further|again|(?:a |one )(?:page|screen)))?$/, (_, way) => ({ do: 'scroll', amount: way === 'up' ? 6 : -6 })],
  [/^scroll (up|down) (?:just )?(?:a (?:bit|little|tiny bit|little bit|touch)|slightly|some)(?: more)?$/, (_, way) => ({ do: 'scroll', amount: way === 'up' ? 3 : -3 })],
  [/^scroll (up|down) (?:a lot|way more|a bunch|a ton)(?: more)?$/, (_, way) => ({ do: 'scroll', amount: way === 'up' ? 12 : -12 })],
  [/^scroll (?:over )?(?:to )?(?:the )?(left|right)(?: (?:some more|more|a (?:bit|little)|a little bit))?$/, (_, way) => ({ do: 'scroll', amount: 0, across: way === 'left' ? -6 : 6 })],
  // Keys said by name alone
  [/^(backspace|escape|page (?:up|down))(?: (?:(twice)|(\d{1,2}|two|three|four|five|six|seven|eight|nine|ten) times))?$/, (_, name, twice, times) => {
    const count = twice ? 2 : times ? number(times) : 1;
    return { ...key({ backspace: 'Back', escape: 'Escape', 'page up': 'PageUp', 'page down': 'PageDown' }[name]), ...(count > 1 && { count }) };
  }],
  // Documents, folders, and tabs
  [/^(?:(?:make|create|start|open|begin) )?(?:me )?(?:a |another )?(?:new|blank|fresh) (?:document|doc|file|window|note)$/, () => key('ControlKey', 'N')],
  [/^(?:show|open) (?:me )?the (?:open )?file (?:dialog|picker|window)$/, () => key('ControlKey', 'O')],
  [new RegExp(String.raw`^(?:go to |switch to |open |show (?:me )?|click )?(?:the |my )?(${ORDER.join('|')}) tab$|^(?:go to |switch to |open )?tab (?:number )?([1-8]|one|two|three|four|five|six|seven|eight)$`),
    (_, name, count) => key('ControlKey', 'D' + (name ? ORDER.indexOf(name) + 1 : number(count)))],
  [/^(?:reopen|bring back|restore) (?:that|the|my|this) tab$|^undo (?:closing|close) (?:the |that )?tab$/, () => key('ControlKey', 'ShiftKey', 'T')],
  [/^bookmark (?:it|this|that|this page|the page|this site)$/, () => key('ControlKey', 'D')],
  [/^go back (?:a|one) page$|^(?:go )?back to the (?:last|previous) page$/, () => key('Menu', 'Left')],
  [/^go forward (?:a|one) page$/, () => key('Menu', 'Right')],
  [/^make (?:the|this) page (bigger|larger|smaller)$/, (_, size) => key('ControlKey', size === 'smaller' ? 'OemMinus' : 'Oemplus')],
  // Sound and media
  [/^(?:shut|turn|switch|cut) (?:the |my |this )?(?:music|song|video|podcast|movie) off$|^(?:shut|turn|switch|cut) off (?:the |my |this )?(?:music|song|video|podcast|movie)$|^no more music$/, () => ({ do: 'pc', target: 'pause' })],
  [/^start (?:the |my |this )?(?:music|song|video|track|media|movie|podcast)$/, () => ({ do: 'pc', target: 'play' })],
  [/^(?:turn (?:it|that|this|the music|the volume|the sound)|(?:the )?volume|crank it) (up|down)(?: (?:(?:just )?(a (?:bit|little|little bit|tiny bit|touch)|slightly)|(a lot|way (?:up|down))))?(?: more)?$|^(?:a (?:bit|little) )?(louder|quieter)$/, (_, way, little, lot, word) =>
    ({ ...key((way ?? word) === 'up' || word === 'louder' ? 'VolumeUp' : 'VolumeDown'), count: lot ? 15 : little ? 2 : 5 })],
  // The mouse, wherever it is now
  [/^(?:(left|right|double|middle)[- ]?)?click(?: (?:right )?(?:here|there|where (?:my|the) (?:mouse|cursor|pointer) is))?$/, (_, kind) => ({ do: 'pointer', act: kind === 'right' || kind === 'double' ? kind : 'click' })],
  [/^(?:move|put|bring|nudge) (?:the |my )?(?:mouse|cursor|pointer) (?:over )?(?:(?:to|in|into|at) )?(?:the )?(middle|cent(?:er|re)|up|down|left|right)(?: (?:of (?:the|my) screen|(a (?:bit|little|little bit|tiny bit)|slightly)|(a lot|way over)))?$|^(?:move|nudge) (?:the |my )?(?:mouse|cursor|pointer) a (?:bit|little|little bit) (?:to the )?(left|right|up|down)$/, (_, way, little, lot, bit) =>
    ({ do: 'pointer', act: 'move', way: bit ?? (/^(?:up|down|left|right)$/.test(way) ? way : 'middle'), far: little || bit ? 40 : lot ? 400 : 150 })],
];

const SIDE = String.raw`((?:top|bottom|upper|lower)(?:[\s-]+(?:left|right))?|left|right|middle|cent(?:er|re))`;
const place = (side) => side.toLowerCase().replace('upper', 'top').replace('lower', 'bottom').replace(/[\s-]+/g, ' ').replace(/^(?:middle|centre)$/, 'center');
const PRONOUN = /^(?:it|this|that)$/i;

function everyday(text, { vague, words }) {
  const small = text.toLowerCase().replace(/\s+/g, ' ');
  for (const [pattern, make] of RULES) {
    const match = pattern.exec(small);
    const made = match && make(...match);
    if (made) return made;
  }

  // The window that is meant: {} for the one in front, a name, or null when it is not a window.
  const window = (said) => {
    const name = said.trim().replace(/^(?:the|my)\s+/i, '').replace(/^(?:current|whole|entire)\s+/i, '').replace(/\s+(?:app|application|program|window)$/i, '');
    if (/^(?:it|this|that|window|app|this window|thing)$/i.test(name)) return {};
    return !name || vague(name) || words(name).length > 5 || /\b(?:and|or|tab|tabs|all|except|mouse|cursor|pointer|text|volume|slider|picture|image|photo|word|title|myself|yourself|taskbar|icons?|extensions?|files?|folders?|notifications?|mode|(?:tool|bookmarks? |menu |scroll ?)bar)\b/i.test(name) ? null : { target: name };
  };
  const change = (said, what) => { const which = window(said); return which && { do: 'window', change: what, ...which }; };
  let match;
  if (/^(?:select|highlight|click)\s+(?:on\s+)?(?:the\s+)?(?:words?|sentence|paragraph|text)\b/.test(small)) return null;

  // All of them, or all of one app, or all but one.
  if ((match = /^(close|exit|quit|minimi[sz]e|hide)\s+(?:down\s+|out of\s+)?(?:everything(?<else> else)?|every (?:window|app|program)|all(?: of)?(?: (?:the|my|these|those|open))*(?<others> other)?(?:\s+(?<app>.+?))?\s*(?:windows?|apps?|programs?))(?:\s+(?:except|but|other than|besides)(?: for)?\s+(?<but>.+))?$/i.exec(text))) {
    const { app, but } = match.groups, only = match.groups.else || match.groups.others;
    // “Except Chrome and Discord”
    const keeps = but?.split(/\s*,\s*(?:and\s+)?|\s+and\s+/i).filter(Boolean).map(window), kept = keeps?.every((one) => one && (one.target || keeps.length === 1)) && (keeps.length > 1 ? { target: keeps.map(({ target }) => target).join(' and ') } : keeps[0]), meant = app && window(app);
    if (but && !kept || app && !meant?.target) return null;
    const what = /^(?:close|exit|quit)$/i.test(match[1]) ? 'close' : 'minimize';
    if (what === 'minimize' && !app && !but && !only) return key('LWin', 'M');
    return { do: 'window', change: what, every: true, ...(app && { target: meant.target }), ...((but || only) && { except: kept?.target ?? '' }) };
  }
  if ((match = /^(?:hide|put away|tuck away)\s+(.+)$/i.exec(text) ?? /^put\s+(.+?)\s+away$/i.exec(text) ?? /^(?:get|move)\s+(.+?)\s+out of (?:the|my) way$/i.exec(text))) return change(match[1], 'minimize');
  if ((match = /^un-?maximi[sz]e\s+(.+)$/i.exec(text))) return change(match[1], 'restore');
  if ((match = /^(?:bring|get|pull)\s+(.+?)\s+back(?:\s+up)?$/i.exec(text) ?? /^(?:bring back|un-?minimi[sz]e|unhide)\s+(.+)$/i.exec(text))) {
    const which = window(match[1]);
    return which && (which.target ? { do: 'open_app', target: which.target, new: false } : { do: 'window', change: 'back' });
  }
  if ((match = /^(?:make|put|set|blow|turn|expand|open)\s+(.+?)\s+(?:up\s+)?(?:to\s+|in\s+|into\s+|go\s+)?(?:the\s+)?(full[\s-]?screen|full[\s-]?size)(?:\s+mode)?$/i.exec(text))) return change(match[1], /size/i.test(match[2]) ? 'maximize' : 'full');
  if ((match = /^(?:make|resize)\s+(.*?)\s*\bwindow\s+(?:(?:a (?:bit|little|lot)|slightly|much)\s+)?(?:to be\s+)?(bigger|larger|wider|smaller|narrower)$/i.exec(text))) return change(match[1] + ' window', /small|narrow/i.test(match[2]) ? 'smaller' : 'bigger');
  if ((match = /^(?:bigger|smaller) window$/i.exec(text))) return { do: 'window', change: small.split(' ')[0] };
  if ((match = /^cent(?:er|re)\s+(.+)$/i.exec(text)) && !PRONOUN.test(match[1])) return change(match[1], 'center');
  if ((match = /^(?:move|nudge|shift|scoot)\s+(.*?\bwindow)\s+(?:over\s+)?(?:to the\s+)?(left|right|up|down)\s+(?:(?:just\s+)?a (?:bit|little|little bit|lot|tiny bit)|slightly|some)(?:\s+more)?$/i.exec(text))) return change(match[1], 'shift ' + match[2].toLowerCase());
  // Two apps next to each other
  if ((match = /^(?:put|place|snap|move|set)\s+(.+?)\s+(?:right )?(?:next to|beside|alongside)\s+(.+)$/i.exec(text)) && !PRONOUN.test(match[1]) && !PRONOUN.test(match[2])) {
    const [left, right] = [change(match[1], 'left'), change(match[2], 'right')];
    return left && right && [left, right];
  }
  if ((match = /^(?:put|snap|place|show|open|have)\s+(.+?)\s+(?:and|next to|beside|with)\s+(.+?)\s+side by side$/i.exec(text) ?? /^split (?:the |my )?screen (?:with|between|for)\s+(.+?)\s+(?:and|with)\s+(.+)$/i.exec(text) ??
      /^(?:put|snap|place|move)\s+(.+?)\s+on (?:the\s+)?left(?: side)?,?\s+and\s+(.+?)\s+on (?:the\s+)?right(?: side)?$/i.exec(text))) {
    const [left, right] = [change(match[1], 'left'), change(match[2], 'right')];
    return left && right && [left, right];
  }
  if ((match = new RegExp(String.raw`^(put|move|snap|drag|throw|stick|slide|dock|place|shove|have)\s+(.+?)\s+(?:over\s+)?(?:to|on|onto|in|into|at|against)\s+(?:(?:the|my)\s+)?(?:far\s+)?${SIDE}((?:[\s-]+(?:hand\s+)?(?:side|half|corner|edge|part))?(?:\s+of\s+(?:(?:the|my)\s+)?(?:screen|display|monitor|desktop))?)$`, 'i').exec(text))) {
    // "Move it to the left" can be about a picture or a word. "Move it to the left side" is not.
    if (PRONOUN.test(match[2]) && !match[4] && !/^(?:snap|dock)$/i.test(match[1]) && !(/^put$/i.test(match[1]) && /^(?:left|right)$/i.test(match[3]))) return null;
    return change(match[2], place(match[3]));
  }

  // "Snap this left". Only a window can be snapped, so nothing else is meant.
  if ((match = /^(?:snap|dock)\s+(.+?)\s+(?:to\s+)?(?:the\s+)?(left|right)$/i.exec(text) ?? /^(?:put|move)\s+(.*?\bwindow)\s+(left|right)$/i.exec(text))) return change(match[1], match[2].toLowerCase());

  // One thing dropped onto another. Another display is not a thing.
  if (/\b(?:display|monitor|screen)$/i.test(text)) return undefined;
  const thing = (said) => {
    const name = said.trim().replace(/^(?:the|my)\s+/i, '').replace(/\s+(?:file|folder|icon)$/i, '').replace(/^["“]|["”]$/g, '');
    return !name || vague(name) || /^(?:file|folder|icon|picture|image|window)s?$/i.test(name) || words(name).length > 7 ? null : name;
  };
  if ((match = /^drag(?: and drop)?\s+(.+?)\s+(?:over\s+)?(?:to|into|onto|on|in|on top of)\s+(.+)$/i.exec(text) ?? /^(?:move|put|drop)\s+(.+?)\s+(?:into|in|to)\s+(.+?\s+folder)$/i.exec(text) ?? /^(?:move|drop)\s+(.+?)\s+(?:into|onto)\s+(.+)$/i.exec(text))) {
    const [target, onto] = [thing(match[1]), thing(match[2])];
    return target && onto && { do: 'drag', target, onto };
  }
  if ((match = /^(?:move|put)\s+(.+?)\s+(?:to|in|into)\s+(.+)$/i.exec(text)) && !/^(?:my |the )?(?:mouse|cursor|pointer)\b/i.test(match[1])) {
    const [target, onto] = [thing(match[1]), thing(match[2])];
    return target && onto ? { do: 'drag', target, onto, files: true } : undefined;
  }
  if ((match = /^hover (?:over|on)\s+(?:the\s+)?(.+)$/i.exec(text)) && !vague(match[1])) return { do: 'pointer', act: 'move', target: match[1] };
  if ((match = /^(copy|cut)\s+(?:it|this|that)\s+(?:in|into|to|over to)\s+(.+)$/i.exec(text) ?? /^(paste)\s+(?:(?:it|this|that)\s+)?(?:in|into|to)\s+(.+)$/i.exec(text)) && !/\b(?:box|field|bar|chat|cell|here|there|clipboard)\b/i.test(match[2])) {
    const which = window(match[2]);
    return which?.target ? [...(/^paste$/i.test(match[1]) ? [] : [key('ControlKey', /^cut$/i.test(match[1]) ? 'X' : 'C')]), { do: 'open_app', target: which.target, new: false }, key('ControlKey', 'V')] : null;
  }

  // Files and folders, only in the file manager of Windows
  if ((match = /^(?:make|create|add)?\s*(?:me\s+)?(?:a\s+|another\s+)?(new\s+)?folder(?:\s+(?:here|in here))?(?:\s+(?:and\s+)?(?:called|named|call it|name it)\s+(.+))?$/i.exec(text)) && (match[1] || match[2] || /^(?:make|create|add)\b/i.test(text))) {
    // Where it is to be belongs to no name.
    if (/\s(?:on|in|inside|under) (?:my|the)\s/i.test(match[2] ?? '') && !/^["“]/.test(match[2])) return null;
    return [inFiles('ControlKey', 'ShiftKey', 'N'), ...(match[2] ? [{ do: 'type', text: match[2].replace(/^["“]|["”]$/g, ''), joined: true }, key('Return')] : [])];
  }
  if ((match = /^rename\s+(.+?)\s+(?:to|as)\s+(.+)$/i.exec(text))) {
    const selected = /^(?:it|this|that|(?:this|that|the) (?:file|folder|one))$/i.test(match[1]), target = !selected && thing(match[1]);
    return selected || target ? [...(target ? [{ do: 'click', target, files: true }] : []), inFiles('F2'), { do: 'type', text: match[2].replace(/^["“]|["”]$/g, '').replace(/\s+dot\s+/gi, '.'), joined: true }, key('Return')] : null;
  }
  // Words in the page or document
  if ((match = /^(?:find|search(?: for)?|look for|look up)\s+(?:the words?\s+)?(.+?)\s+(?:on|in) (?:this|the) (?:page|document|doc|file|text|note|notes)$/i.exec(text) ?? /^search (?:this|the) (?:page|document|doc|file|text) for\s+(?:the words?\s+)?(.+)$/i.exec(text) ?? /^find the words?\s+(.+)$/i.exec(text)) && !vague(match[1]) && words(match[1]).length < 7)
    return [key('ControlKey', 'F'), { do: 'type', text: match[1].replace(/^["“]|["”]$/g, ''), joined: true }, key('Return')];
  return undefined;
}

module.exports = { everyday };
