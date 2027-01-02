const { distance } = require('./match.cjs');
const { parseCommand } = require('./local-commands.cjs');
const { needsName } = require('./pc-words.cjs');

// Speech recognition spells the made-up name several ways.
const NAME = String.raw`(?:worm|warm|wyrm|werm|wurm|orm)[\s-]?(?:dive|dives|dived|dyve|drive|dove)\b`;
const START = new RegExp(String.raw`^(?:\W*(?:hey|hi|ok|okay|yo|um|uh|so)\b)*\W*` + NAME, 'i');
// Also right after another sentence, when there was hardly a pause between them.
const CALLED = new RegExp(String.raw`(?:\b(?:hey|ok|okay)\W+|[.!?]\s+)` + NAME, 'i');
const CALL = /^(?:\W*(?:hey|hi|ok|okay|yo|um|uh|so)\b)*\W*|\b(?:hey|ok|okay)\W+/gi;
const DEFAULT_NAME = 'WormDive';
// "WormDive is on top" talks about it, for example in a message that is dictated. "WormDive, is it open?" talks to it.
const HELPER = /^(?:(?<plain>is|was|has|does|did)|(?:will|would|can|could|should|might|must))(?:n.?t)?(?!\p{L})|^(?:won.?t|can.?t)\b/iu;
const SUBJECT = /^(?:you|u|i|we|he|she|they|it|that|this|there|these|those|then|the|my|your|his|her|our|their|any(?:one|body|thing)|some(?:one|body|thing)|every(?:one|body|thing)|today|tomorrow)\b/i;
// "WormDive is the best", "WormDive did it": what follows is not who the question is about.
const NO_SUBJECT = /^(?:it|that|this|there|these|those|everything|anything|something)\W*$|^(?:the|my|your|his|her|our|their) (?:(?:very )?(?:best|worst|only|same|first|most|favou?rite|\w{3,}est)\b|\S+\W*$)/i;
const DOES_IT = /^(?:it|that|this) (?:all|better|best|well|for|again|every|with|faster|right|too)\b/i;
// What is said of a thing, never asked of it.
const TELLS = /^(?:works?|worked|sucks|rocks|wins|looks|needs|keeps|seems|feels|sounds|makes|helps|gets|lets|wants|crashe[sd]|stopped|broke|froze|failed|used to|(?:just|also|always|never|still|really|actually) (?!(?:press|focus|discuss|pass|dismiss|guess|process)\b)\w+(?:s|ed))\b/i;
function isAbout(rest) {
  if (/^['’]s\b/i.test(rest)) return true;
  if (!/^\s/.test(rest)) return false;
  const said = rest.trim();
  if (/^(?:or|vs\.?|versus)(?!\p{L})/iu.test(said)) return true;
  if (/^and\b/i.test(said)) return !/^and,? (?:then|also|please|now|what|who|where|when|why|how|can you|could you|would you|will you)\b/i.test(said) && !CHANGE.test(said);
  if (TELLS.test(said)) return true;
  const helper = HELPER.exec(said);
  if (!helper || /^[^.!?]*\?/.test(said)) return false;
  const next = said.slice(helper[0].length).trim();
  // "WormDive did Dan reply"
  if (/^\p{Lu}\p{L}+ \p{L}/u.test(next)) return false;
  if (!SUBJECT.test(next)) return true;
  const { plain } = helper.groups;
  return !!plain && (NO_SUBJECT.test(next) || (!/^(?:is|was)$/i.test(plain) && DOES_IT.test(next)));
}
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
// People mix up names. One like ours, or a plain word for a helper, is meant for WormDive. Another assistant can really be in the room.
const OTHERS = /^(?:(?:um+|uh+|so)[\s,.]+)*(?:(hey|hi|ok|okay|yo)[\s,.]+)?(?:([a-z]{3,8}[\s-]?dive|computer|assistant)|(alexa|siri|cortana|jarvis|google|bixby|gemini|grok|deep ?seek|meta(?: ai)?|copilot|chat ?gpt|claude))\b([\s,.:!?]+)(.+)$/is;
function otherName(raw) {
  const match = OTHERS.exec(raw.trim());
  if (!match) return null;
  const [, greeting, ours, , gap, text] = match;
  // "Computer science is hard" and "Google was better" only mention it.
  if (!greeting && !/[,.:!?]/.test(gap) || isAbout(' ' + text) || !/[\p{L}\p{N}]/u.test(text)) return null;
  return { text: text.trim(), sure: !!ours, stop: STOP.test(text.trim()) };
}

const STOP = /^(?:please\s+)?(?:stop|cancel|abort|never ?mind|quit it)(?:\s+(?:it|that|this|now|everything|the task|please))*\W*$/i;

// Speech without the name is ignored, unless the name was just said on its own.
function parseWake(raw, awake = false, name = DEFAULT_NAME) {
  const text = raw.trim();
  const end = calledBy(text, name), match = end >= 0 && (/^\W*(?:hey|hi|ok|okay|yo)\b/i.test(text) || !isAbout(text.slice(end)));
  if (!match && !awake) return { kind: 'ignore' };
  const command = (match ? text.slice(end) : text).replace(/^[\s,.:;!?–—-]+/, '').trim();
  if (!/[\p{L}\p{N}]/u.test(command)) return { kind: match ? 'wake' : 'ignore' };
  return STOP.test(command) ? { kind: 'stop' } : { kind: 'command', text: command };
}

// Said on their own, these act at once and never go to the AI. "Wait, click the other one" is a change instead.
const LEAD = '^(?:(?:ok|okay|alright|all right|right|so|hey|no|yes|yeah|please|just|um|uh|oh|actually)[\\s,.]+)*';
const TAIL = '(?:[\\s,.]+(?:please|now|then|for me|there|real quick|for now|a bit|a little|a second|a sec|a minute|a moment|okay|ok|thanks))*\\W*$';
const phrase = (words) => new RegExp(LEAD + '(?:' + words + ')' + TAIL, 'i');
const SIGNALS = [
  ['pause', phrase('hold on|hold up|hang on|wait|wait up|wait for me|pause|pause (?:it|that|this|the task)|(?:one|just a|a) (?:second|sec|moment|minute)|(?:give|gimme) me (?:a|one) (?:second|sec|moment|minute)|not yet|hold it|freeze|stop for')],
  ['resume', phrase('continue|resume|un-?pause|carry on|keep going|go on|go ahead|proceed|i.?m (?:ready|done|back|good|finished)(?:[\\s,.]+(?:now[\\s,.]+)?(?:you can )?(?:continue|go on|go ahead|keep going|carry on|resume))?|you can (?:continue|go on|keep going|carry on|resume|proceed)|(?:(?:go|get) )?back to (?:it|work|what you were doing)|pick (?:it|that) back up|pick up where you left off|(?:continue|resume|keep|go on) (?:drawing|typing|writing|working|painting)')],
  ['quiet', phrase('be quiet|quiet|shush|shh+|hush|stop talking|stop speaking|shut up|mute(?: yourself)?|silence')],
  ['repeat', phrase('(?:say|repeat) that(?: again)?|repeat(?: it)?|what did you say|come again|say it again')],
  ['slower', phrase('slow down|slower|go slower|not so fast|too fast')],
  ['faster', phrase('speed up|faster|go faster|hurry(?: up)?|too slow')],
];
// Other ways to say it. They count only while a task is paused, where nothing else is as likely to be meant.
const GOES_ON = ['continue', 'keep going', 'carry on', 'back to it', 'go on with the drawing', 'go on with it', 'finish what you were doing', 'you can finish it now', 'pick it back up', 'go back to what you were doing'];
const ENDS = ['stop drawing', 'stop doing that', 'do not continue', 'do not go on', 'leave it like that', 'that is enough', 'you are done', 'I am going out', 'I am leaving now'];
const parseSignal = (text) => SIGNALS.find(([, words]) => words.test(text.trim()))?.[0] ?? null;

// During a task and just after it, a change can be spoken without the name. Ordinary talk in the room is still ignored.
const CHANGE = new RegExp('^(?:(?:ok|okay|yes|yeah|no|nope|actually|wait|hold on|and|also|now|then|next|instead|please|can you|could you|would you)[\\s,.]+)*' +
  '(?:open|close|quit|minimi[sz]e|maximi[sz]e|refresh|reload|wait|launch|start|go|navigate|visit|switch|bring|click|tap|press|hit|select|choose|type|write|enter|scroll|search|google|look up|find|show|move|drag|put|add|remove|delete|change|make|set|turn|use|try|do(?! (?:you|we|they|i)\\b)|undo|redo|save|copy|paste|cut|send|reply|play|pause|skip|mute|zoom|resize|rename|download|upload|print|draw|highlight|circle|explain|read|tell me|translate|summari[sz]e|fill|check|uncheck|increase|decrease|continue|keep going|finish|repeat)\\b', 'i');

// What people say about something that was just made: "You can do better", "Needs a touch-up", "Polish it", "The edges are rough".
// Nobody can list the words for that, so a short remark counts by its form, unless it is plainly about something else.
const FILLER = /^(?:(?:ok|okay|yes|yeah|no|nope|nah|eh|well|hey|hmm+|um+|uh+|oh|so|and|but|come on|actually|honestly|really|seriously|almost|close|please|maybe|just|i (?:think|feel like|guess|know|mean)|kind of|kinda|sort of)\b[\s,.!?]*)+/i;
// Thanks, praise, and letting it be.
const PRAISE = new RegExp([
  String.raw`^(?:thanks?|thank you|hello|hi|bye|good(?: job| morning| night| work)?|great|nice|perfect|awesome|wow|cool|sweet|excellent|beautiful|welcome)\b(?!.*\b(?:but|could|should|not|except|though)\b)`,
  String.raw`\b(?:love|loved|got|forget|leave|told|see|said|heard|guess|believe|know) (?:it|that|this|you)\W*$`,
  String.raw`^(?:it|that|this|they|looks?|it.s|that.s)\b(?:.s)?(?: \w+)? (?:really |so |pretty |very |much )?(?:great|good|nice|perfect|awesome|amazing|beautiful|fine|fun|cool|lovely|funny)\b(?!.*\b(?:but|enough|except|though)\b)(?<!n.t \w+)(?<!not \w+)`,
].join('|'), 'i');
// Plainly about something else: times, places, and where people are going.
const AWAY = new RegExp([
  String.raw`\b(?:today|tonight|tomorrow|yesterday|o.clock|this (?:morning|evening|afternoon|week|weekend)|later|at (?:home|school|work)|dinner|lunch|breakfast|weather)\b`,
  String.raw`^i(?:.m| am) (?:going|coming|done|leaving|on my way|hungry|tired)\b`, String.raw`^let.?s go\b|^let me know\b|\b(?:raining|snowing)\b`,
].join('|'), 'i');
// The form of a correction: "No, I meant the other one", "Wrong chat", "Not him", "You misheard me".
const CORRECTION = new RegExp([
  String.raw`^(?:(?:no|nope|nah|wait|hold on|stop|actually|sorry|oh|hey)\b[\s,.!]*)+.*\b(?:meant|wrong|the other|instead|the one|different)\b`,
  String.raw`^(?:\w+[\s,.!]+){0,2}i (?:meant|did(?:n.?t| not) (?:say|ask|mean)|told you to|asked (?:you|for)|wanted you)\b`,
  String.raw`\b(?:the|that.s a|it.s a|^)\s*wrong (?:\w+)|\byou (?:misheard|misunderstood)\b|^(?:\w+[\s,.!]+){0,2}(?:(?:that|this|it)(?:.s| is) )?not (?:that|this|him|her|them|the) ?`,
].join('|'), 'i');
const ELSEWHERE = new RegExp([
  PRAISE.source, AWAY.source,
  // Other people, and what the speaker does or has.
  String.raw`\b(?:he|she|(?<!can |could |should )we|us|our|my(?! favou?rite)|mine|his|her|him|mom|dad|mum|honey|babe|guys|everyone|somebody|someone)\b(?!.s (?:improve|try|fix|make))`,
  String.raw`^i(?:.m| am|.ll| will|.ve| have)? (?!.*\b(?:it|that|this|better|more|expected|happy|impressed|want|like)\b)`,
  String.raw`\bi (?:need|have|got) to\b`,
  // Questions to a person, and words to someone in the room.
  String.raw`^(?:are|do|did|have|does|will|where|who|when) (?!you (?:sure|certain)\b|(?:it|that|this|better|again|more|another|a|the)\b)`,
  String.raw`^(?:what|how) (?:time|are|was|were|do (?!you mean)|did (?!you (?:make|do|draw|write|leave|change|find|get)))`,
  String.raw`^is (?:that|this|it) your\b(?!.*\bbest\b)|^the \w+ (?:is|are) (?!missing|overlapping|touching|showing)\w+ing\W*$`,
  String.raw`^(?:you.re|you are) (?:welcome|right|late|funny)\b|^you (?:want|know|hungry|okay|ok)\b|^can you (?:hear|see) me\b`,
].join('|'), 'i');
const THING = String.raw`(?:it|that|this|these|those|them|one)\b`;
const REMARK = new RegExp('^(?:' + [
  // About the result, or about who made it.
  THING + String.raw`|(?:it|that|this|they|there|you)(?:.s|.re|.d|.ve)?\b|your \w+`, String.raw`something(?:.s| is| looks| feels| seems)\b`,
  // A part of it: "The left side is uneven".
  String.raw`(?:the|its)(?: \w+){1,3}(?:.s| is| are| isn.t| aren.t| looks?| feels?| seems?| could| should| needs?| doesn.t| don.t)\b(?! (?:here|there|at|in|on|coming|going|ready|over)\b)(?:[\s,]+\S+){1,6}\W*$`,
  // Without a subject: "Needs shading", "Looks unfinished", "Could use more".
  String.raw`(?:needs?|looks?|feels?|seems?|could|should|would|missing|lacks?|not|is that|is this|is it|(?:can|could|let).?s? (?:we|us|it|you|that)?)\b`,
  // Something to do with it: "Polish it", "Clean up the lines", "Take another pass".
  String.raw`(?:\w+ing |\w+ )?\w+(?: (?:up|out|down|off|on|into|for|with|to))? (?:` + THING + String.raw`|(?:the|some|another|a) \w+)`,
  String.raw`(?:another|one more|once more|do|go|step|up|turn|give|take|keep|work)\b`,
  String.raw`i\b.*\b(?:hoping|it|that|this|better|more|expected|happy|impressed|like the|liked|get|meant|[a-z]{3,}er)\b`,
  // A question about it.
  String.raw`(?:why|what|how|which|are you (?:sure|certain))\b`,
  // One or two words alone: "Higher quality", "Too plain", "Bit rough".
  String.raw`(?:an? |some )?(?:(?:few|much|way|lot|bit|little|even|far|slightly|with|too|very|more|less|better|worse|bad|ugly|boring|meh|lazy|sloppy|rough|messy|plain|wrong)\b|[a-z]{3,}(?:er|ier)\b(?! (?:is|was|are|has)\b))`,
].join('|') + ')', 'i');
// brief: also a few words of any form, such as "Next song" or "Full screen".
function isRemark(text, brief) {
  const words = text.split(/\s+/).length;
  if (words > 16) return false;
  if (/^\W*(?:meh|seriously|really|is that (?:it|all)|that.s it)\W*(?:that.s it\W*)?\?*$/i.test(text) && /meh|\?/i.test(text)) return true;
  const plain = text.replace(FILLER, '');
  if (ELSEWHERE.test(plain)) return false;
  return REMARK.test(plain) || (brief && words <= 4 && plain.split(/\s+/).length > 1 && !/^i\b/i.test(plain));
}

// Sounds, and words that say nothing alone.
const SOUNDS = /\b(?:u+[hm]+|h+m+|m+(?:h+m+)?|e+r+m*|a+h+|o+h+|e+h+|huh|ok|okay|alright|so|well|and|but|like|you know|i mean)\b/gi;
const words = (text) => (text.match(/[\p{L}\p{N}]+/gu) ?? []).length;
const ASKED = /\?|^(?:who|what|when|where|why|which|how|is|are|was|do|does|did|can|could|would|will|should|have|has)\b/i;
// Whether WormDive is there at all. Nobody asks that and then wants silence.
const CONTACT = /\b(?:can|do|did) you (?:still )?hear (?:me|that|what i)\b|\bare you (?:still )?(?:there|listening|awake|on|working)\b|^(?:is this|is it|you) (?:thing )?(?:on|working|there|listening)\W*$/i;
const GREETING = /^\W*(?:hello|hi|hey|good (?:morning|afternoon|evening))(?: there| again)?\W*$/i;

const corrects = (text) => text.trim().split(/\s+/).length <= 40 && CORRECTION.test(text.trim());

// Whether words say that what was just done is wrong, or are to take it back. tone: see toneOf in remarks.cjs. “No, now open Discord” only asks for the next thing.
const LEADS = String.raw`(?:no|nope|nah|okay|ok|alright|yes|yeah|thanks|thank you|good|great|cool)\b[\s,.!]*`, NEXT = new RegExp('^\\W*(?:' + LEADS + String.raw`)*(?:(?:and|so|then|but)[\s,]+)*(?:now|next|then|also|after that)\b`, 'i');
const DENIES = /^\W*(?:no\b(?! problem)|nope|wrong|undo (?:that|it)|take (?:that|it) back|not (?:that|like that)|that.?s (?:not|wrong)|i (?:meant|said))/i;
const judgesLast = (text, tone = '') => !(NEXT.test(text) && !/\b(?:instead|rather|meant|wrong|undo|not|didn.?t|other one)\b/i.test(text)) && (tone === 'wrong' || DENIES.test(text));

// after: a task is running ("during") or has just ended ("done"), so a remark is about that.
// unsure: nobody can tell from the words alone, so the AI decides from what it was doing. free: no name is wanted at all.
function parseFollowUp(raw, name, after = '', free = false) {
  const named = parseWake(raw, false, name);
  if (named.kind !== 'ignore') return named;
  const text = raw.trim();
  if (STOP.test(text)) return { kind: 'stop' };
  // "Not that one. Stop." during a task.
  if (after === 'during' && STOP.test(text.split(/[.!?]+\s+/).at(-1))) return { kind: 'stop' };
  // Whatever this PC can do without the AI is a request, not talk in the room.
  const steps = text.split(/\s+/).length <= 40 ? parseCommand(text) : null;
  // What needs the name does not become a request by another rule either.
  if (needsName(steps)) return free ? { kind: 'command', text, unsure: true } : { kind: 'ignore' };
  if (steps) return { kind: 'command', text };
  if (CHANGE.test(text) && text.split(/\s+/).length <= 40) return { kind: 'command', text };
  if (!after && !free) return { kind: 'ignore' };
  if (corrects(text)) return { kind: 'command', text };
  if (after && isRemark(text, after === 'done')) return { kind: 'command', text };
  const plain = text.replace(FILLER, '');
  // "Thanks, now open Discord": the request comes after the kind words.
  const [, kind, rest] = /^([^,.!;]+)[,.!;]+\s+(.+)$/s.exec(plain) ?? [];
  if (rest && PRAISE.test(kind)) {
    const next = parseFollowUp(rest, name, '', free);
    if (next.kind !== 'ignore') return next.kind === 'command' ? { ...next, text } : next;
  }
  if (free) {
    if (CONTACT.test(plain)) return { kind: 'command', text };
    const left = words(text.replace(SOUNDS, ' '));
    if (!left) return { kind: 'ignore' };
    // One word can be a greeting, a question, or the answer to one.
    if (GREETING.test(text) || ASKED.test(plain || text) || parseAnswer(text) !== null) return { kind: 'command', text, unsure: true };
    // "Restart" and "jump" are whole requests while something runs.
    const single = after === 'during' && /^\W*\p{L}{4,}\W*$/u.test(text);
    return PRAISE.test(plain) || left < 2 && !single ? { kind: 'ignore' } : { kind: 'command', text, unsure: true };
  }
  const other = PRAISE.test(plain) || CONTACT.test(plain) || AWAY.test(plain);
  return other || words(text) < 2 ? { kind: 'ignore' } : { kind: 'command', text, unsure: true };
}

// "Okay" and "sure" on their own are often meant for somebody else in the room, so they count only when typed into the box of the question.
const AGREE = "yes|yeah|yep|yup|ya|allow|approved?|go ahead|go for it|do it|do that|run it|confirm|of course|absolutely|definitely|for sure|sounds good|that['’]?s (?:fine|ok|okay|good)|please do|you (?:can|may)|i (?:allow|approve) (?:it|that)|by all means";
const answers = (words) => new RegExp('^(?:' + words + ')(?:[\\s,.!]+(?:it|please|that|now|then|thanks|and|' + words + '))*\\W*$', 'i');
const YES = answers(AGREE), FINE = answers(AGREE + '|ok|okay|sure|sure thing|fine|alright|all right|cool|why not|k');
const NO = /^(?:no|nope|nah|no way|no thanks?(?: you)?|deny|decline|don.?t|do not|cancel|stop|never ?mind|not now|no need|i.?d rather not|skip (?:it|that)|leave (?:it|that))(?:[\s,.!]+(?:it|do|run|allow|that|this|please|thanks|don.?t|cancel|stop|decline|never ?mind|not now|no need|no|leave|skip))*\W*$/i;
const parseAnswer = (text, typed = false) => (typed ? FINE : YES).test(text.trim()) ? true : NO.test(text.trim()) ? false : null;

const KEEPS = /^(?:(?:yes|yeah|yep|ok|okay|sure|please|no)[\s,.!]+)*(?:(?:i(?:.?ll| will| want to|.?d like to) |let.?s |you can )?(?:keep|leave)(?: (?:it|that|this))?(?: (?:like (?:that|this)|as it is|so|that way|this way|please))*|(?:it|that|this)(?:.?s| is| looks) (?:good|great|fine|perfect|better|ok|okay|nice)|looks (?:good|great|fine|better|right)|perfect|(?:much )?better)[\s.!]*$/i;
const REVERTS = /^(?:(?:no|nope|nah|oh|please|ok|okay)[\s,.!]+)*(?:(?:go|put it|change it|turn it|switch it|switch|take it|bring it) back(?: (?:to (?:how|what|the way) it was|again|please))*|undo(?: (?:it|that|this))?|revert(?: (?:it|that|this))?|(?:don.?t|do not) (?:keep|leave)(?: (?:it|that|this))?(?: like (?:that|this))?|as it was|(?:it|that|this)(?:.?s| is| looks) (?:bad|worse|wrong|awful|terrible))[\s.!]*$/i;

// The answer to a question with buttons, in the user's words. Null when it is something else.
function parseChoice(raw, choices) {
  const plain = (text) => text.toLowerCase().replace(/[’']/g, '').replace(/\bdo not\b/g, 'dont').replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\b(?:please|just|yes|yeah|okay|ok|it|them|that|the|my|changes|file)\b/g, ' ').replace(/\s+/g, ' ').trim();
  // Short answers such as “yes” or “okay” can be choices themselves.
  const bare = (text) => text.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\b(?:please|just)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const literal = choices.find((choice) => bare(choice) === bare(raw));
  if (literal) return literal;
  // A change that goes back by itself. "Leave it" keeps it here.
  if (choices[0] === 'Keep it') {
    if (KEEPS.test(raw.trim())) return choices[0];
    return REVERTS.test(raw.trim()) || parseAnswer(raw) === false ? choices[1] : parseAnswer(raw) ? choices[0] : null;
  }
  const said = plain(raw).replace(/^(?:no|nope) (?=.)/, '');
  if (!said) return null;
  return choices.find((choice) => plain(choice) === said) ??
    (/^(?:close |quit |exit )?(?:without saving|dont save|discard|throw away)(?: close)?$/.test(said) ? choices.find((choice) => plain(choice) === 'dont save') : undefined) ??
    (/^(?:cancel|never ?mind|stop|keep open|leave open|dont close|go back)$/.test(said) ? choices.find((choice) => /^(?:cancel|dont send)$/.test(plain(choice))) : undefined) ??
    (/^(?:no|nope|not yet|wait)$/.test(said) ? choices.find((choice) => plain(choice) === 'dont send') : undefined) ??
    (/^(?:send|go ahead(?: and)? send|send (?:now|message|this))$/.test(said) ? choices.find((choice) => plain(choice) === 'send') : undefined) ?? loosely(raw, choices);
}

// "Let's go with Paint", "the second one", "you pick": people do not repeat a button word for word. This is only for a choice
// between ways. Where the answer sends, deletes, or allows something, it has to be clear.
const FINAL = /\b(?:send|save|delete|remove|discard|allow|decline|yes|no|buy|pay|replace|overwrite|close|quit)\b/i, NONE = /^(?:never ?mind|none|neither|cancel|leave it)\b/i;
const SMALL = new Set('a an the to with in on by for of and or it its that this one my your me i you please just use using do make go lets let us as from at up is be want would like can could yeah yes okay ok app new'.split(' '));
function loosely(raw, choices) {
  if (choices.some((choice) => FINAL.test(choice))) return null;
  const parts = (text) => text.toLowerCase().replace(/[’']/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];
  const said = parts(raw), text = said.join(' '), none = choices.find((choice) => NONE.test(choice)), ways = choices.filter((choice) => choice !== none);
  if (!said.length || said.length > 14) return null;
  if (/^(?:(?:no|nah|oh|actually|um+|uh+) )*(?:never ?mind|forget (?:it|that|about it)|none(?: of (?:them|those|these|the above))?|neither(?: of (?:them|those|these))?|dont bother|leave it|skip it)(?: (?:please|thanks|then))?$/.test(text)) return none ?? null;
  if (!/\bdont (?:care|mind)\b/.test(text) && /\b(?:not|dont|except|anything but|instead of|rather than|what is|whats the|why|which|how)\b/.test(text)) return null;
  const own = ways.map((way) => parts(way).filter((word) => !SMALL.has(word) && ways.filter((other) => parts(other).includes(word)).length === 1));
  const named = ways.filter((_, index) => own[index].some((word) => said.includes(word)));
  if (named.length) return named.length === 1 ? named[0] : null;
  const place = /\b(?:(first)|(second)|(third)|(fourth)|(last|latter)|(former))\b|\b(?:number|option|choice) (?:(1|one)|(2|two)|(3|three)|(4|four))\b/.exec(text)?.slice(1).findIndex(Boolean) ?? -1;
  if (place >= 0) return ways[place === 4 ? ways.length - 1 : place === 5 ? 0 : place > 5 ? place - 6 : place] ?? null;
  return /\b(?:you (?:pick|choose|decide)|your (?:choice|call|pick)|up to you|whatever|whichever|either|surprise me|(?:doesnt|dont) (?:matter|care|mind)|any(?: of them| one)?|whats best|best one)\b/.test(text) ? ways[0] : null;
}

module.exports = { otherName, corrects, judgesLast, parseChoice, parseSignal, GOES_ON, ENDS, parseWake, parseFollowUp, parseAnswer };
