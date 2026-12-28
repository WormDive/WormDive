const { distance } = require('./match.cjs');

// Whisper spells the made-up name several ways.
const NAME = String.raw`(?:worm|warm|wyrm|werm|wurm|orm)[\s-]?(?:dive|dives|dived|dyve|drive|dove)\b`;
const START = new RegExp(String.raw`^(?:\W*(?:hey|hi|ok|okay|yo|um|uh|so)\b)*\W*` + NAME, 'i');
const CALLED = new RegExp(String.raw`\b(?:hey|ok|okay)\W+` + NAME, 'i');
const CALL = /^(?:\W*(?:hey|hi|ok|okay|yo|um|uh|so)\b)*\W*|\b(?:hey|ok|okay)\W+/gi;
const DEFAULT_NAME = 'WormDive';
const letters = (text) => text.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '');

// Where the user's own activation term ends in the text, allowing for a small mishearing of a longer term.
function calledBy(text, name) {
  if (letters(name) === letters(DEFAULT_NAME)) {
    const match = START.exec(text) ?? CALLED.exec(text);
    return match ? match.index + match[0].length : -1;
  }
  const wanted = letters(name), slack = wanted.length < 5 ? 0 : wanted.length < 8 ? 1 : 2;
  const count = name.trim().split(/\s+/).length;
  for (const call of text.matchAll(CALL)) {
    const from = call.index + call[0].length;
    const spoken = [...text.slice(from).matchAll(/[\p{L}\p{N}'’-]+/gu)].slice(0, count + 1);
    let best = null;
    for (let i = 0; i < spoken.length; i++) {
      const end = spoken[i].index + spoken[i][0].length;
      const off = distance(letters(text.slice(from, from + end)), wanted);
      if (off <= slack && (!best || off < best.off)) best = { off, end: from + end };
    }
    if (best) return best.end;
  }
  return -1;
}
const STOP = /^(?:please\s+)?(?:stop|cancel|abort|never ?mind|quit it)(?:\s+(?:it|that|this|now|everything|the task|please))*\W*$/i;

// Speech without the name is ignored, unless the name was just said on its own.
function parseWake(raw, awake = false, name = DEFAULT_NAME) {
  const text = raw.trim();
  const end = calledBy(text, name), match = end >= 0;
  if (!match && !awake) return { kind: 'ignore' };
  const command = (match ? text.slice(end) : text).replace(/^[\s,.:;!?–—-]+/, '').trim();
  if (!/[\p{L}\p{N}]/u.test(command)) return { kind: match ? 'wake' : 'ignore' };
  return STOP.test(command) ? { kind: 'stop' } : { kind: 'command', text: command };
}

// Said on their own, these act at once and never go to the AI. "Wait, click the other one" is a change instead.
const LEAD = '^(?:(?:ok|okay|hey|no|yes|yeah|please|just|um|uh|oh|actually)[\\s,.]+)*';
const TAIL = '(?:[\\s,.]+(?:please|now|then|for me|there|real quick|for now|a bit|a little|a second|a sec|a minute|a moment|okay|ok|thanks))*\\W*$';
const phrase = (words) => new RegExp(LEAD + '(?:' + words + ')' + TAIL, 'i');
const SIGNALS = [
  ['pause', phrase('hold on|hold up|hang on|wait|wait up|wait for me|pause|pause (?:it|that|this|the task)|(?:one|just a|a) (?:second|sec|moment|minute)|(?:give|gimme) me (?:a|one) (?:second|sec|moment|minute)|not yet|hold it|freeze|stop for')],
  ['resume', phrase('continue|resume|un-?pause|carry on|keep going|go on|go ahead|proceed|i.?m (?:ready|done|back)|you can (?:continue|go on|keep going)|pick up where you left off')],
  ['quiet', phrase('be quiet|quiet|shush|shh+|hush|stop talking|stop speaking|shut up|mute(?: yourself)?|silence')],
  ['repeat', phrase('(?:say|repeat) that(?: again)?|repeat(?: it)?|what did you say|come again|say it again')],
  ['slower', phrase('slow down|slower|go slower|not so fast|too fast')],
  ['faster', phrase('speed up|faster|go faster|hurry(?: up)?|too slow')],
];
const parseSignal = (text) => SIGNALS.find(([, words]) => words.test(text.trim()))?.[0] ?? null;

// During a task and just after it, a change can be spoken without the name. Ordinary talk in the room is still ignored.
const CHANGE = new RegExp('^(?:(?:ok|okay|yes|yeah|no|nope|actually|wait|hold on|and|also|now|then|next|instead|please|can you|could you|would you)[\\s,.]+)*' +
  '(?:open|close|quit|minimi[sz]e|maximi[sz]e|refresh|reload|wait|launch|start|go|navigate|visit|switch|bring|click|tap|press|hit|select|choose|type|write|enter|scroll|search|google|look up|find|show|move|drag|put|add|remove|delete|change|make|set|turn|use|try|do|undo|redo|save|copy|paste|cut|send|reply|play|pause|skip|mute|zoom|resize|rename|download|upload|print|draw|highlight|circle|explain|read|tell me|translate|summari[sz]e|fill|check|uncheck|increase|decrease|continue|keep going|finish|repeat)\\b', 'i');

function parseFollowUp(raw, name) {
  const named = parseWake(raw, false, name);
  if (named.kind !== 'ignore') return named;
  const text = raw.trim();
  if (STOP.test(text)) return { kind: 'stop' };
  return CHANGE.test(text) && text.split(/\s+/).length <= 40 ? { kind: 'command', text } : { kind: 'ignore' };
}

const YES = /^(?:yes|yeah|yep|allow|approve|go ahead|do it|confirm)(?:[\s,.]+(?:it|please|that|allow|approve|go ahead|do it|confirm))*\W*$/i;
const NO = /^(?:no|nope|deny|decline|don.?t|do not|cancel|stop)(?:[\s,.]+(?:it|do|allow|that|please|don.?t|cancel|stop|decline))*\W*$/i;
const parseAnswer = (text) => YES.test(text) ? true : NO.test(text) ? false : null;

module.exports = { parseSignal, parseWake, parseFollowUp, parseAnswer };
