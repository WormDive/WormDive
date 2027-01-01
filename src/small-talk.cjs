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

// What was said: 'talk', a 'question', something to 'make', a 'change' to the last work, or another 'task'. after: there is last work.
function kindOf(request, after = false) {
  const said = request.trim().replace(FILLER, ''), text = said.replace(ASKED, '');
  if (TO_IT.test(said)) return 'talk';
  // About the speaker, unless it is a wish or a verdict.
  const own = /^(?:i|we|my)\b/i.test(text) && !WISH.test(text) && !VERDICT.test(text);
  const told = TOLD.test(said) && !/\?\s*$/.test(said);
  if (WONDER.test(text)) return 'question';
  if (after && !own && DIFFERENT.test(text) && !/^(?:open|close|go|search|find|play|launch|start|show)\b/i.test(text)
    && (!QUESTION.test(text) || /^(?:(?:how|what) about|why)\b/i.test(text))) return 'change';
  if (!told && QUESTION.test(text)) return 'question';
  if (!told && STATEMENT.test(text) && !WISH.test(text)) return 'talk';
  return /\b(?:draw|paint|sketch|write|make|create|design|build|compose|plan)\b/i.test(text) ? 'make' : 'task';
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

// Whether words are the whole answer. Each sentence has to be a question or words to WormDive itself. One that wants something done is
// enough for no, wherever it stands, and so is a plain statement, because “it should be louder” is an order too.
const WANTS = /\b(?:(?:can|could|would|will) (?:you|we)|why don.?t (?:you|we)|(?:how|what) about|(?:want|need|like|love) you to|(?:do|did) me a (?:favou?r|solid)|let.?s|let us|go (?:ahead|on|back)|you (?:pick|choose|decide|should|need to|have to|gotta|can)|please|gonna need|should (?:we|you))\b/i;
const EMPTY = /^(?:(?:um+|uh+|hmm+|oh|so|like|well|okay|ok|hey|yeah|yes|yep|no|nope|nah|alright|all right|right|cool|nice|great|wow|perfect|awesome|haha|lol|and|but|then|really|sure)[\s,.!?]*)*$/i;
function onlyWords(request) {
  const parts = request.split(/(?<=[.!?…])\s+|\n+/).map((part) => part.trim().replace(/^(?:and|but|or)\s+/i, '')).filter((part) => part && !EMPTY.test(part));
  return !!parts.length && parts.every((part) => TO_IT.test(part.replace(FILLER, '')) && !/,\s*(?:and |then |so )?\w+/.test(part.replace(FILLER, '')) || kindOf(part, true) === 'question' && !WANTS.test(part));
}

module.exports = { nods, onlyWords, hello, kindOf, startWords, middleWords: (random) => pick(MIDDLE, random), endWords: (random) => pick(END, random), wanted, WAITS };
