// Short things a person says around the work: when it starts, when it takes a while, and when it is done.
// They are spoken on this PC and are never part of the conversation the AI sees.
const START = {
  question: ['Let me check.', 'Hmm, let me see.', 'Good question, one sec.', 'Let me have a look.'],
  make: ['Okay, give me a moment.', 'Alright, let me put that together.', 'Sure, I’ll get started.', 'Okay, working on it.'],
  change: ['Okay, let me fix that.', 'Got it, let me try again.', 'Fair enough, one sec.', 'Alright, let me work on that.'],
  task: ['Okay, on it.', 'Sure, one sec.', 'Alright, let me do that.', 'Got it.', 'Okay, just a second.'],
};
const MIDDLE = ['Still working on it.', 'Okay, still going.', 'This one takes a bit, bear with me.', 'Hang on, I’m still on it.'];
const END = ['Done.', 'Okay, done.', 'All set.', 'Alright, done.', 'There we go.'];
const HELLO = ['Hey, how’s it going?', 'Hey, what’s up?', 'Hey, good to hear from you.', 'Hi there, I’m listening.', 'Hey, I’m all ears.'];
const AGAIN = ['Hey again.', 'Yeah, what’s up?', 'I’m here.', 'What’s next?', 'Go ahead, I’m listening.'];
// When something was silent this long, in seconds.
const WAITS = [15, 35, 60];

const last = new Map();
// Never the same words twice in a row.
function pick(list, random = Math.random) {
  const choices = list.filter((text) => text !== last.get(list));
  const text = choices[Math.floor(random() * choices.length)] ?? list[0];
  last.set(list, text);
  return text;
}

const FILLER = /^(?:(?:um+|uh+|hmm+|oh|so|like|well|okay|ok|hey|yeah|alright|all right|please|just|actually)[\s,.]+)+/i;
const ASKED = /^(?:(?:can|could|would|will) you|(?:why don.?t|how about) (?:you|we)(?! (?:like|love|know|have|want|think|feel|talk|answer|work|understand|hear|remember)\b)|i (?:want|need) you to)\s+(?:(?:please|maybe|just|like)\s+)*/i;
// An order that sounds like a remark: “You could just do a quick match”, “We’re gonna play something else”.
const TOLD = /^(?:you|we)(?:.re)? (?:could|can|should|might as well|need to|have to|got to|gotta|gonna|going to|better)(?: (?:just|also|maybe|now|please|then|probably))*(?! (?:like|love|know|have|want|think|feel|talk|understand|hear|be|see|imagine|say|tell|never|not|always|just|also|maybe|now|please|then|probably)\b) [a-z]/i;
// Words to WormDive itself: a greeting, thanks, how it is, what it likes, or a joke.
const TO_IT = new RegExp('^(?:' + [
  String.raw`(?:hi|hello|hey|bye|goodbye|thanks|thank you|good (?:morning|afternoon|evening|night)|nice to|what.?s up|never ?mind)\b`,
  String.raw`how(?:.s| is| are) (?:it going|life|things|everything|your|you\b(?! (?:going|supposed)))`,
  String.raw`(?:who|what|how old|where|why)? ?are you\b(?! (?:able|going) to)`,
  String.raw`(?:what |how |why |who )?(?:do|did|have|would) you (?:ever |really |even )?(?:like|love|hate|think|feel|want|prefer|remember|believe|dream|get|know(?! (?:if|who|what|when|where|which|why|how|the|any)\b))\b`,
  String.raw`(?:can|could|do|did) you (?:even |still )?(?:hear|understand|feel|talk|speak|sing|think)\b`,
  String.raw`(?:tell|give) me (?:a |an |another |some |something )(?:[a-z]+ )?(?:jokes?|story|stories|riddle|pun|funny|interesting|fun|nice|good|advice|fact)\b`,
].join('|') + ')', 'i');
const WONDER = /^(?:i(?:.m| am| was)? (?:just )?(?:wonder|wondering|curious)\b|(?:tell me|explain|look up|find out|remind me|let me know)\b)/i;
const QUESTION = /^(?:who|what|when|where|why|which|whose|how|is|are|am|does|did|was|were|has|should|isn.t|aren.t|doesn.t|do (?!it\b|that\b|this\b|the\b|an?\b|another\b|not\b|something\b)|(?:can|could|would|will|have) (?:i|we|he|she|it|they|there|the|people|someone|anyone)\b)\b/i;
const WISH = /^i(?:.d| would)? (?:(?:really|just|still|also) )*(?:want|need|like to|wanna)\b/i;
const VERDICT = /^i(?:.d| would)? (?:(?:really|just|still|do|don.?t|do not|didn.?t) )*(?:like|prefer|hate|think|meant|mean|said|asked)\b/i;
// A sentence about something, not an order.
const STATEMENT = /^(?:i|we|he|she|they|it|you|my|our|his|her|their|this|that|these|those|there|the|people|everyone|nobody|today|yesterday|tomorrow|sometimes|maybe|someone|wow|haha|lol|yes|no|nice|cool|great|good|right|true|same)(?:.(?:m|ve|d|ll|s|re))?\b/i;
// What people say about work they want different.
const DIFFERENT = /\b(?:too|more|less|better|worse|wrong|instead|again|still|should|shouldn.t|needs?|missing|enough|supposed|rather|change|fix|redo|remove|replace|rename|add|move|keep|use|try|(?:bigg|small|larg|long|short|loud|quiet|dark|light|bright|fast|slow|high|low|clean|clear|nic|simpl|thick|thin|wid|soft|warm)er)\b|\b(?:make|turn|put|get|do|like|did|have) (?:it|that|this|them|the)\b|^(?:how|what) about\b|^why (?:not|don.t you)\b|\b(?:it|that|this|the [\p{L} ]{2,30}?)(?:.s| is| are| looks?) (?:not|ugly|bad|off|boring|plain|rough|messy|weird|blurry|crooked)\b/iu;

// What orders begin with, in any kind of work.
const VERB = /^(?:go|open|close|click|press|hit|tap|push|hold|drag|drop|scroll|type|write|read|send|reply|answer|post|call|join|leave|play|pause|resume|continue|stop|start|restart|begin|run|launch|quit|exit|end|finish|make|create|draw|paint|sketch|design|build|compose|generate|color|fill|crop|cut|copy|paste|select|highlight|mark|check|uncheck|find|search|look|google|show|hide|bring|pull|put|take|get|grab|give|move|resize|rotate|turn|switch|change|set|reset|edit|fix|redo|undo|repeat|add|remove|delete|clear|erase|replace|rename|save|download|upload|install|uninstall|update|share|stream|record|mute|unmute|minimi[sz]e|maximi[sz]e|lower|raise|increase|decrease|slow|speed|zoom|sort|filter|book|order|buy|schedule|cancel|use|try|keep|let|help|pick|choose|wait|watch|listen|remember|forget|translate|summari[sz]e|sum|count|compare|explain|tell|ask|log|sign|connect|disconnect|plug|print|scan|convert|merge|split|attach|insert|align|center|shorten|lengthen|include|skip|avoid|aim|shoot|follow|focus|test|do|don.?t|do not|never|always|be (?:careful|quick|more|less))\b(?!.?(?:s|ing|ed)\b)/i;
// “No,”, “perfect, now”, “and then”: what follows is what counts.
const BEFORE = /^(?:(?:no|nope|nah|yes|yep|yup|yeah|perfect|cool|nice|great|good job|good|awesome|right|sure|thanks|thank you|and|but|or|then|now|also|again|first|next|because|cause|i mean|i said|you know(?: what)?|never ?mind|um+|uh+|hmm+|oh|so|like|well|okay|ok|hey|alright|all right|please|just|actually|maybe|listen|look|remember(?! to\b)|dude|bro|man)[\s,.!?:;–—-]+)+/i;
// “What I want you to do is …”, “when it is done, …”: only the rest says what it is.
const AIMS = /^(?:(?:all )?what|(?:the|one) thing (?:that )?|all) ?(?:i|we)(?:.d| would|.m| am| was|.re| are)? (?:really |just |actually )?(?:want|need|like|mean|meant|after|(?:asking|looking|hoping|going) for)\b.{0,60}?\b(?:is|was)(?: (?:that|for you to|to|i (?:want|need) you to))?[\s,:]+/i;
const ONCE = /^(?:when(?:ever)?|once|if|as soon as|after|before|while|until|since|every time)\b[^?]{3,90}?,\s*/i;
// What is said to somebody at work about how it goes or should go: “you missed one”, “you also have to save it”, “it keeps closing”.
const AT_WORK = /^(?:you(?:.re| are| were|.ve| have)?|your|it|that|this|they|the [\p{L} ]{2,30}?|there(?:.s| is| are))\b.{0,25}?\b(?:keep|keeps|kept|miss(?:ed|ing)?|forgot|need|needs|have to|has to|got to|gotta|should|must|supposed|only|already|still|not|never|stuck|don.?t|didn.?t|doesn.?t|isn.?t|aren.?t|wasn.?t|can.?t|couldn.?t|won.?t|\w+ing|ended|stopped|closed|opened|finished|failed|broke|wrong|useless|in the way|(?:on|at|in|to) the (?:very |lower |upper )?(?:left|right|top|bottom|middle|corner|menu|screen))\b/iu;
const ORDER = /^(?:i(?:.d| would)?(?: really| just| still| also| actually)* (?:(?:want|wanted|need|needed) (?:you|it|that|this|them|the|a|an|my)|(?:like|love) (?:you to|(?:it|that|this|them|the [\p{L} ]+?) (?:to|in|on|as|with)))\b|(?:i|we) (?:wanna|want to|need to|would like to|gotta|have to|got to)\b|let.?s\b|let us\b|time to\b)/iu;
// Questions about what WormDive is doing or has done ask for a look at the work, and mostly for a repair.
const ABOUT_WORK = /\b(?:why|how come|what|where)(?:.s| is| are|.re| were| was)? (?:the (?:hell|heck) )?(?:(?:are|aren.?t|were|weren.?t) )?you(?:.re| are| were)? (?:even |still |just |not |always |constantly |actually |now )*(?!being\b|going to\b)\w{2,}ing\b|\b(?:why|how come)\b.{0,20}?\b(?:(?:did|didn.?t|do|don.?t|can.?t|couldn.?t|won.?t|aren.?t|haven.?t|have|were|weren.?t|are) you|you(?:.re| are)?(?: not| did| didn.?t| don.?t| keep| can.?t| only| just| still)?)\b(?! (?:like|love|hate|feel|think|called|named|free|made|so (?:nice|funny|smart)|an?)\b)|^what(?:.s| is) taking\b|^(?:what|why|how come)(?:.s| is| are| was)? (?:happening|happened|going on|(?:this|that|it|they|the \w+|those|these)\b.{0,30}\b(?:taking|not|doing|happening|wrong|stuck|slow|laggy|broken|missing|blank))\b/i;
const aboutWork = (text) => text.split(/(?<=[.!?…])\s+|\n+/).some((part) => ABOUT_WORK.test(part.trim().replace(BEFORE, '')));
const PRAISE = /^you(?:.re| are| were)? (?:(?:so|really|very|pretty|the|a|an|such|too) )*(?:good|great|best|funny|awesome|amazing|cool|smart|nice|sweet|cute|kind|goat|welcome|right|rock|legend|genius|star|friend|crazy)\b/i;
// “I think it is too slow”, “I don’t know why you stopped”: what follows is the remark.
const THINKS = /^i(?:.ve)? (?:just |also |still |really )*(?:think|guess|feel like|noticed|see|(?:don.?t|do not) (?:think|know why|understand why|get why|see why))(?: that)? (?=(?:you|it|this|that|they|the|these|those|your)\b)/i;
// A whole question without its first words, or the middle of a sentence: “is on top”
const PIECE = /^(?:is|are|was|were|has|does|did) (?:on|in|at|to|by|for|from|with|too|not|very|so|now|also|all|cooked|better|worse|the best|way|really|just)\b[^?]*$/i;

// One sentence. sure: whether it has the form of an order.
function partOf(raw, after) {
  const plain = raw.trim(), no = after && /^(?:no|nope|nah|not)\b[\s,.]*\S/i.test(plain), rest = plain.replace(BEFORE, '') || plain;
  const aimed = rest.replace(AIMS, '').replace(after ? THINKS : /^$/, ''), timed = aimed.replace(ONCE, ''), text = aimed !== rest || timed !== aimed && !/\?\s*$/.test(plain) ? timed.replace(BEFORE, '') : aimed;
  const works = /\b(?:draw|paint|sketch|write|make|create|design|build|compose|plan)\b/i.test(text) ? 'make' : 'task';
  if ((TO_IT.test(text) || TO_IT.test(plain)) && !aboutWork(plain)) return { kind: 'talk' };
  const bare = text.replace(ASKED, ''), asked = bare !== text, asks = /\?\s*$/.test(plain);
  const differs = after && DIFFERENT.test(bare) && !/^(?:open|close|go|search|find|play|launch|start|show)\b/i.test(bare);
  if (WONDER.test(bare)) return { kind: 'question', sure: asked };
  if (asked || !asks && TOLD.test(text) || ORDER.test(text) || VERB.test(text)) return { kind: differs ? 'change' : works, sure: true };
  if (differs && !/^(?:i|we|my)\b/i.test(text) && (!QUESTION.test(text) || /^(?:(?:how|what) about|why)\b/i.test(text)) || differs && VERDICT.test(text)) return { kind: 'change' };
  if (aimed !== rest && !THINKS.test(rest) || text !== aimed && !QUESTION.test(text)) return { kind: after && STATEMENT.test(text) ? 'change' : works, sure: true };
  if (after && /^i (?:just |only |actually )?(?:meant|said|asked)\b/i.test(text)) return { kind: 'change' };
  if (PIECE.test(text)) return { kind: works };
  // A remark with a question mark wants to know something, or wants something done.
  if (QUESTION.test(text) || asks && !no) return { kind: 'question', vague: !QUESTION.test(text) };
  if (after && (AT_WORK.test(text) || /^you\b/i.test(text) && !PRAISE.test(text)) || no) return { kind: 'change' };
  return { kind: STATEMENT.test(text) ? 'talk' : works, loose: !STATEMENT.test(text) };
}

const SENTENCES = /(?<=[.!?…])\s+|\n+|,\s+(?:so|then|now)\s+|,?\s+(?:(?:and|so|then|but|because)\s+)*(?=(?:i (?:want|need) you to|why don.?t (?:you|we)|let.?s|what i (?:want|need))\b)|(?:,|\s(?:and|so|then|but))\s+(?=(?:can|could|would|will) you\b)/i;

// What was said: 'talk', a 'question', something to 'make', a 'change' to the last work, or another 'task'. after: there is last work.
function kindOf(request, after = false) {
  const parts = request.trim().split(SENTENCES).filter((part) => /[\p{L}\p{N}]/u.test(part)), full = parts.filter((part) => !EMPTY.test(part));
  const found = (full.length ? full : parts.length ? parts : [request]).map((part) => partOf(part, after));
  // One order is enough, wherever it stands. What could be either is taken as an order.
  const order = found.find(({ sure }) => sure);
  if (order) return order.kind;
  for (const kind of ['change', 'question']) if (found.some((one) => one.kind === kind)) return kind;
  return found.at(-1)?.loose ? found.at(-1).kind : found.some(({ kind, loose }) => kind === 'talk' && !loose) ? 'talk' : found.at(-1)?.kind ?? 'task';
}

// Nothing is said before the answer to a chat: any of these words would sound like work.
function startWords(request, after = false, random) {
  const kind = kindOf(request, after);
  return kind === 'talk' ? '' : pick(START[kind], random);
}

// When hands-free is turned on. recent: it was on a short while ago, so a whole hello would be too much.
function hello({ name = '', wishes = '', recent = false, hour = new Date().getHours() } = {}, random = Math.random) {
  // The user's own words win: "Greet me with ahoy, captain".
  const own = /^\s*[-*]\s+greet me (?:with|by saying|saying)[\s,:]+["“]?(.{1,150}?)["”]?\s*$/im.exec(wishes)?.[1];
  if (own && !/^(?:an?|my|the|some|something|nothing|silence)\b/i.test(own)) return own;
  if (/\b(?:don.?t|do not|never|stop) (?:greet|say hello|say hi)/i.test(wishes)) return '';
  const day = hour < 5 ? 'Hey, up late?' : hour < 12 ? 'Good morning.' : hour < 18 ? 'Good afternoon.' : 'Good evening.';
  const text = recent ? pick(AGAIN, random) : random() < 0.3 ? day + ' I’m all ears.' : pick(HELLO, random);
  return name ? text.replace(/^(Hey again|Hey|Hi there|Good \w+|I’m here)/, '$1 ' + name) : text;
}

// "No small talk" or "be brief" in the user's own notes turns it off.
const wanted = (wishes = '') => !/\b(?:no|without|skip|stop|don.?t|less|avoid)\b[^.\n]{0,25}\b(?:small ?talk|fillers?|chit.?chat|chatter)\b|\b(?:be|keep it|talk) (?:very )?(?:brief|terse|short|quiet)\b/i.test(wishes);

// Words that only say that something was heard or is fine, in any combination: "All right.", "Oh okay, cool." They ask for nothing.
// "Yes" is not among them, because it answers something, and neither are thanks and praise, which deserve an answer.
const NOD = String.raw`(?:okay|okey|ok|okie|oki|o\.?k\.?|k|kay|al(?:l |l)?right(?:y|ie)?|a'?ight|right(?: on| then)?|cool|nice|great|good|very good|perfect|awesome|sweet|neat|excellent|fantastic|wonderful|lovely|fine|gotcha|got (?:it|you|ya)|i (?:see|got (?:it|you)|understand|hear you)|understood|noted|fair(?: enough)?|makes sense|that makes sense|that(?:'s| is| was)? (?:works|fine|good|great|okay|ok|cool|all right|alright|perfect)|works for me|no (?:worries|problem|prob)|all good|we(?:'re| are) good|sounds (?:good|great|fine)|(?:t?here|here) (?:we|you|it) (?:go|goes|are)|wow|huh|hm+|mhm+|ah+|oh+|aha|interesting|whatever|bet|word|good to know|very (?:nice|cool)|nice one|good one)`;
const SMALL = String.raw`(?:um+|uh+|oh|ah|so|well|yeah|then|now|man|bro|dude|buddy|really|just|and)`;
const NODS = new RegExp('^(?:' + SMALL + String.raw`[\s,.!]+)*` + NOD + String.raw`(?:[\s,.!]+(?:` + NOD + '|' + SMALL + String.raw`))*[\s,.!…]*$`, 'i');
const nods = (text) => NODS.test(String(text).trim().replace(/[’‘]/g, "'"));

// A question that may be about what this person has or sees here: “is my Wi-Fi on”, “how big is that folder”. Only a look can answer it,
// so it must not lose the tools for that. Too often is fine, because then it only costs a little.
const AROUND = /\b(?:my|mine|our|ours|this|these|that|those|here|there|it|its|they|them|he|she|his|her|now|right now|today|tonight|tomorrow|yesterday|next|latest|open|running|playing|online|unread|installed|tabs?|windows?|apps?|files?|folders?|screens?|pc|computer|laptop|e-?mails?|messages?|downloads?|calendar|battery|disk|wi-?fi)\b/i;
const around = (request) => AROUND.test(request);

// Whether words are the whole answer. Each sentence has to be a question or words to WormDive itself. One that wants something done is
// enough for no, wherever it stands, and so is a plain statement, because “it should be louder” is an order too.
const WANTS = /\b(?:(?:can|could|would|will) (?:you|we)|why don.?t (?:you|we)|(?:how|what) about|(?:want|need|like|love) you to|(?:do|did) me a (?:favou?r|solid)|let.?s|let us|go (?:ahead|on|back)|you (?:pick|choose|decide|should|need to|have to|gotta|can|could)|(?:are|aren.?t) you able to|please|gonna need|should (?:we|you))\b/i;
const EMPTY = /^(?:(?:um+|uh+|hmm+|oh|so|like|well|okay|ok|hey|yeah|yes|yep|no|nope|nah|alright|all right|right|cool|nice|great|wow|perfect|awesome|haha|lol|and|but|then|really|sure)[\s,.!?]*)*$/i;
function onlyWords(request) {
  const parts = request.split(/(?<=[.!?…])\s+|\n+/).map((part) => part.trim().replace(/^(?:and|but|or)\s+/i, '')).filter((part) => part && !EMPTY.test(part));
  return !!parts.length && parts.every((part) => TO_IT.test(part.replace(FILLER, '')) && !aboutWork(part) && !/,\s*(?:and |then |so )?\w+/.test(part.replace(FILLER, '')) || kindOf(part, true) === 'question' && !partOf(part, true).vague && !WANTS.test(part) && !aboutWork(part));
}

// Whether words are the answer and nothing on the screen matters. A remark that is not about the speaker may be about the work, and a
// plain yes or no answers what WormDive asked about it.
function chats(request) {
  const kind = kindOf(request, true), text = request.trim().replace(BEFORE, '');
  if (aboutWork(request) || /^(?:yes|yep|yeah|no|nope|nah)\W*$/i.test(request.trim())) return false;
  return kind === 'question' || kind === 'talk' && (TO_IT.test(text) || TO_IT.test(request.trim()) || /^(?:i|my|we|they|he|she|our|his|her|people|everyone|today|yesterday|it (?:rained|snowed|was)|wow|haha|lol)\b/i.test(text) || nods(request));
}

module.exports = { nods, chats, onlyWords, around, hello, kindOf, startWords, middleWords: (random) => pick(MIDDLE, random), endWords: (random) => pick(END, random), wanted, WAITS };
