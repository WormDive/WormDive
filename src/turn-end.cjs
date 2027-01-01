const { parseCommand } = require('./local-commands.cjs');
const { parseSignal, parseAnswer, parseWake } = require('./wake-phrase.cjs');

// People stop to think in the middle of a request. How long a silence means the end depends on what was said so far.
// WHOLE: a sentence that is complete. Whatever follows it joins the task that has begun.
const AT_ONCE = 0.6, COMMAND = 0.8, WHOLE = 1.1, SENTENCE = 1.6, ANSWER = 2.2, DICTATED = 2.6, OPEN = 3.5;

const either = (...parts) => new RegExp('(?:' + parts.join('|') + ')$', 'i');
const WHO = '(?:i|you|he|she|it|we|they)', BE = '(?:is|are|was|were)', MODAL = '(?:do|does|did|can|could|would|will|should)';
// Small words before the sentence itself.
const LEAD = /^(?:(?:ok|okay|alright|well|so|and|but|then|now|also|hey|um+|uh+|like|actually|maybe|please|just|yeah)\b[\s,]*)+(?=\S)/i;
// Sounds and words that only say that the user is thinking.
const THINKING = new RegExp(String.raw`(?:^|[\s,.!?…-])(?:u+[hm]+|h+m+|e+r+m*)$|(?:^|[,.!?…]\s*|\b(?:so|and|okay|um+|uh+|hmm+) )(?:` + [
  String.raw`(?:let me|let.?s|i.?m|i have to|i need to) (?:think|see|thinking)(?: (?:about|for|of|on) .{1,12})?`, String.raw`hold that thought|bear with me|where was i|how (?:do|should|can) i (?:say|put) (?:this|that|it)`,
].join('|') + ')$', 'i');
// Only the start of a sentence, when nothing else was said.
const OPENER = new RegExp('^(?:' + [
  String.raw`(?:(?:ok|okay|yeah|yes|no|and|but|well|alright)[\s,]+)*(?:well|so|so yeah|actually|basically|anyways?|first|listen|look|you know what|what if|i (?:think|guess|mean|wish|hope|wonder|feel like|was (?:thinking|wondering)))`,
  // "Can you", "How do you", "Because it", "If you"
  String.raw`(?:(?:how|what|where|when|why|who|and|but|so)[\s,]+)*(?!do it$)` + MODAL + ' ' + WHO + '(?: please)?', String.raw`(?:(?:and|but|so|because|if|when|then|while|until) )+` + WHO,
  // "We should", "I think it could", "I don't"
  String.raw`(?:i think |maybe )?(?:` + WHO + String.raw`|that|this|(?:the|my) \w+) (?:(?:do|does|did|ca|wo|is|are|was|have|has|should|could|would)n.?t|can|could|would|will|should|might|must)`,
  // "If I click this", "Before you do that"
  String.raw`(?:if|once|whenever|after|before|unless|as soon as|when (?!` + BE + '|' + MODAL + String.raw`))\b(?: [^\s,]+){1,6}`,
  // A verb that still needs its object
  String.raw`(?:(?:can|could|would|will) you (?:please )?(?:send|click|search|close|play|delete|read)|(?:(?:can|could|would|will) you (?:please )?)?(?:open|launch|type|write|say|find|find me|show me|give me|tell me|look (?:up|for)|put|move|rename|change|draw|make|click on|add|ask|remind me|set|turn|turn (?:on|off)|create|which|how|where))`,
].join('|') + ')$', 'i');
// "Why were you", "Why is the automated", "How come it": what it is about is still missing. "Why is that" is whole.
const WHYS = new RegExp(String.raw`^(?:why|how come)(?: ` + BE + '| ' + MODAL + String.raw`|(?:(?: ` + BE + '| ' + MODAL + String.raw`)n.?t))? (?:` + WHO + String.raw`|(?:the|my|your|our|his|her|their|its) [\w'’-]+)$`, 'i');
// "Why don't you go make me", "I want you to go find", "so I want you": an order without what it is for.
const ORDERED = new RegExp(String.raw`\b(?:(?:why don.?t|how about|can|could|would|will) (?:you|we)|(?:want|need|like) you(?: to)?|go(?: ahead)?(?: and)?)(?: (?:please|just|maybe|then|also))*(?: go(?: ahead)?)?(?: and)? (?:make|find|get|grab|build|create|write|draw|open|show|give|bring|buy|play|put|pick|try and|try to)(?: me| us)?$|\b(?:i|we) (?:just |really |still )?(?:want|need) you(?: to)?$`, 'i');
// Words that need another one after them, whatever came before, also when a question mark was heard.
const DANGLING = either(String.raw`\b(?:and|or|but|because|cause|if|while|unless|until|the|an?|my|your|our|their|than|except|into|onto|between|gonna|wanna|every|the next|not only|[a-z]+['’](?:re|m|ll|ve))`,
  String.raw`\b(?:it|that|there|here|what|who|where|how|he|she|let|one)['’]s`, String.raw`\blet me`, String.raw`\bhow (?:many|much)`,
  // "Tell me what", "Open Discord and send"
  // "The title should be", but not "what it should be"
  String.raw`(?<!\b(?:what|how|where|who|than|as|way|like|everything)\b.*)\b(?:should|must|has to|needs to) (?:be|say|read)`,
  String.raw`\b(?:tell|ask|show|know|out)(?: (?:me|him|her|them|us))? (?:what|who|which|whether)|\bout how`, String.raw`\b(?:and|then) (?:send|open|type|write|tell|find|put|make|click|search)`);
// These need one too, but a sentence or a question can also end in them.
const LOOSE = either(String.raw`\b(?:so|then|when|his|her|to|with|without|of|by|for|from|at|about|as|like|has|i|i.?m|i.?ll|we.?re|he.?s|want|need|just|also|maybe|really|very|some|any|named|called|saying|says)`,
  String.raw`\b` + BE, String.raw`\b(?:is|say|said|know|think|sure|means|him|her|them|one|thing|(?:tell|ask|text|message|remind|let) \S+(?: know)?) that`,
  String.raw`\bmake (?:it|them|this|that|\w+ \w+) (?:more|less|a (?:little|bit)(?: more| less)?)`, String.raw`\b(?:put|move|drag|drop|place) .*\b(?:in|on|under|over|inside|near|next to)`);
// It says that words, or a message, are about to come.
const WRITTEN = '(?:message|text|note|e-?mail|reply|dm|comment|post|letter)';
const ANNOUNCED = new RegExp('(?:' + [
  String.raw`\b(?:say|type|write|put|ask|(?:tell|ask|text|message|send|show|give) (?:him|her|them|it|\p{Lu}[\p{L}'’-]*))`,
  String.raw`\b(?:send|write|leave|give|type|post|draft)\b[^.!?]*\b(?:an?|another|this|the following) ` + WRITTEN,
  // "Send a message to Dan on Discord"
  String.raw`\b(?:send|write|leave|post|draft) (?:an?|another) (?:\p{L}+ )?` + WRITTEN + String.raw` to(?: (?!(?:saying|that|about|telling|asking|and)\b)[\p{L}'’-]+){1,4}`,
  String.raw`\b(?:want|need|like|going|have|got) (?:you |him |her |them )?to(?: \p{L}+)?`,
].join('|') + ')$', 'u');

// "What is", "Which folder is", "How does": a question, not "What I want is".
const ASKS = new RegExp(String.raw`^(?:what|who|where|which|whose|how|why|when)(?:['’](?:s|re)\b| (?:(?!(?:i|you|he|she|it|we|they|the|my|this|that)\b)\S+ ){0,3}?(?:` + BE + '|am|' + MODAL + String.raw`|have|has)\b)`, 'i');
// "Find out how tall Everest is", "the one I was talking about": the last word belongs to something said before.
const REFERS = /^(?!(?:the|my|our|one)\b.*\b(?:why|who|where|when|what)\b)\S.*?\s(?:what|who|where|which|whose|how|why|when|whatever|wherever|(?:the|every|any)\s?\w+ (?=(?:i|you|he|she|it|we|they)\b))(?!.*\b(?:and|then|or|but)\b)/i;
const ENDINGS = [
  // "Tell me who he is", "Yes it is", but not "What I want is" or "Tell me what is"
  new RegExp(String.raw`^(?!what\b).*\b(?:what|who|where|which|whose|how|why|when|whatever)\b(?! (?:i|we) (?:really )?(?:want|need|mean)\b)(?: \S+)+ ` + BE + '$', 'i'),
  // "What is this for", "Who are you talking to", "What is the weather like"
  new RegExp(String.raw`\b(?:(?:it|this|that|these|those|he|she|they|you)(?:['’](?:s|re))?|(?!(?:going|trying|having|planning|wanting|needing) to$)\w+ing|\w+[^e\W]ed|come|go|look|work|talk|speak|listen|wait|belong|be) (?:to|with|for|from|at|about|like|of|by)$|\b(?:who|where)\b.* (?:from|for)$|\b(?:what|how)\b.*\b(?:is|are|was|were|does|do|did|will)\b.* like$`, 'i'),
  new RegExp(String.raw`\b` + WHO + String.raw`(?: really| just)? (?:want|need|like|says)$`, 'i'), /\b(?:called|named|saying)$/i,
];
const COMPLETE = [
  /\b(?:think|hope|guess|say|said|told \w+|love \w+|believe|do|why) so$/i, /\bnot (?:really|just)$/i, /\bam i$|\b(?:so|neither) (?:do|am|can) i$/i,
  /^(?:yes|no|yeah|nope|of course|sure|i know)\b[\s,]*(?:it|he|she|they|we|you|that|this|there) (?:is|are|was|were)$/i,
  /\S if (?:you|we|i|they) (?:want|need|have)(?: to)?$/i, /\ball (?:i|you|we|he|she|they)(?: really)? (?:want|need)$/i,
  /^(?:(?:do|did|does|would) \w+ )(?:want|need) (?:any|some)$/i,
];

// Words for somebody else are already being said: "Tell Dan I am late", "a message saying hi". They often go on after a pause.
const DICTATES = new RegExp('^(?:' + [
  String.raw`(?:.*?\b(?:to|and|please|then|you|just|gonna|go ahead and) )?(?:tell|text|message|dm|email|e-mail|ask) (?!(?:me|us|it|you|a|an|the|this|that|about|for|to)\b)(?:him|her|them|everyone|my \p{L}+|(?-i:\p{Lu})[\p{L}'’-]*) \S.*`,
  String.raw`.*\b(?:send|write|leave|post|reply|answer|text|message|give|draft)\b.*?\b(?:saying|that says|telling (?:him|her|them)|and (?:say|tell (?:him|her|them)))\b \S.*`,
].join('|') + ')$', 'iu');
const dictates = (text) => String(text ?? '').split(/[.!?…]+\s+/).some((sentence) => DICTATES.test(sentence.trim().replace(LEAD, '')));

// "I wanna say", "Send Dan a message", "what I want you to send him is that": the words of the message itself are still missing.
const WRITES = /^(?:(?:what )?(?:i|i.?d|i.?m) (?:just |really )?(?:want|wanna|need|like|would like|going|gonna)\b|(?:can|could|will|would) you\b|(?:go|open)\b.*\band\b|(?:please )?(?:send|text|message|tell|ask|reply|write|dm|e-?mail|post|leave)\b)/i;
function lacksWords(raw) {
  const text = String(raw ?? '').trim();
  if (!text || /\?["”’]?$/.test(text)) return false;
  const last = text.replace(/[\s.!…"”’]+$/, '').split(/[.!?…]+\s+/).at(-1).replace(LEAD, '');
  if (!WRITES.test(last) || !/\b(?:say|send|tell|ask|text|message|reply|write|dm|e-?mail|post|note|comment|letter)\b/i.test(last)) return false;
  // "Send it", "tell me what", "say so", and "nothing to say" are not about a message to come.
  if (/\b(?:tell|show|ask|send|text|message|give) me\b|\b(?:send|post|say|write|text) (?:it|this|these|those|so|something)$|\b(?:what|how|nothing|anything|something|when) to \w+$/i.test(last)) return false;
  return /\b(?:say|says|saying|send|tell|ask|text|message|reply|write)(?: (?:him|her|them|(?-i:\p{Lu})[\p{L}'’-]*))?(?: (?:is|was))?(?: that)?$/iu.test(last) || ANNOUNCED.test(last[0].toLowerCase() + last.slice(1)) && new RegExp(WRITTEN + '\\b', 'i').test(last);
}

function unfinished(sentence) {
  if (THINKING.test(sentence) || OPENER.test(sentence) || DANGLING.test(sentence)) return true;
  const plain = sentence.replace(LEAD, '');
  if (OPENER.test(plain) || WHYS.test(plain) || ORDERED.test(plain)) return true;
  if (!LOOSE.test(plain) || COMPLETE.some((form) => form.test(plain))) return false;
  const asks = ASKS.test(plain);
  if (asks && /\b(?:is|was) that$/i.test(plain)) return false;
  return !((asks || REFERS.test(plain)) && ENDINGS.some((form, i) => (i || !asks) && form.test(plain)));
}

// Seconds of silence after which the user is taken to be done. asked: WormDive has just asked something, so any words can be the answer.
function pauseFor(raw, asked = false) {
  const text = String(raw ?? '').trim();
  if (!text) return COMMAND;
  // "Don't" is an answer, but also how a sentence starts.
  if (/^(?:please )?(?:don.?t|do not)\W*$/i.test(text)) return SENTENCE;
  if (parseSignal(text) || parseAnswer(text) !== null || parseWake(text, true).kind === 'stop') return AT_ONCE;
  if (/(?:\.\.\.|…|[,:;–—-])["”’]?$/.test(text)) return OPEN;
  let plain = text.replace(/[\s.!?"”’]+$/, '');
  if (!plain) return COMMAND;
  // "You know" at the end says nothing, so what came before it counts. "Tell me what you know" is something else.
  plain = plain.replace(/(?<!\b(?:do|did|as|if|what|that|all|how|who|everything|let))[\s,]+(?:you know(?: what i mean)?|i mean|so,? yeah)$/i, '');
  const question = /\?["”’]?$/.test(text), sentence = plain.split(/[.!?…]+\s+/).at(-1);
  if (question ? ORDERED.test(sentence) || DANGLING.test(sentence) || THINKING.test(sentence) : unfinished(sentence)) return OPEN;
  const steps = parseCommand(text);
  // Words to type can always go on.
  if (steps) return steps.at(-1).do === 'type' ? SENTENCE : COMMAND;
  if (!question && !COMPLETE.some((form) => form.test(sentence)) && ANNOUNCED.test(plain[0].toLowerCase() + plain.slice(1))) return OPEN;
  if (dictates(text)) return DICTATED;
  if (asked) return ANSWER;
  return /[.!?]["”’]?$/.test(text) && sentence.split(/\s+/).length >= 4 ? WHOLE : SENTENCE;
}

module.exports = { pauseFor, dictates, lacksWords };
