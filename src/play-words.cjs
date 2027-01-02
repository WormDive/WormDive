const { closenessOf, meant, theSense } = require('./nearest.cjs');
const { parseSignal, parseAnswer } = require('./wake-phrase.cjs');
const { nods } = require('./small-talk.cjs');

// What a person says while a game is played. Most of it is for the AI. What has to happen at once, or must not be kept, is told here, on this PC.
const flat = (text) => String(text ?? '').normalize('NFKD').replace(/\p{Mn}/gu, '').replace(/[’‘`´]/g, "'").toLowerCase();
const setOf = (words) => new Set(words.split(/\s+/));

// Swearing and names that somebody is called. They say how it feels, and nothing about the game.
const ANGER = setOf(`shit shitty bullshit fuck fucking fucked fuckin freaking frickin damn dammit goddamn hell crap crappy ass asshole bitch bastard idiot idiotic stupid dumb dumbass moron moronic trash garbage useless pathetic terrible horrible awful
  suck sucks sucked worst noob loser clown wtf omg ugh argh scheisse mist verdammt idiota mierda joder putain merde`);
// What says nothing by itself around the words that count.
const SMALL = setOf(`a an the and so well like oh ah uh um uhm hmm hey yo hi ok okay alright right now then just already really actually seriously literally please thanks thank can could would will you your i i'm im me my we us said say saying mean meant told tell
  telling want need gonna gotta have has to do be for at of with in no nope nah yes yeah yep yup god gosh jesus man bro dude guys buddy mate worm dive wormdive here there man's go immediately instantly today completely entirely bitte jetzt sofort doch mal por favor ya ahora maintenant tout de suite si'il vous plait it's that's is should think guess real need must better am was or else love sake whoa woah ey oi aw argh done over moment second sec minute bit while time think`);
const STOP = setOf('stop stopp stahp halt quit cease abort cancel enough stoppen aufhoren genug basta detente para pare arrete arretez alto ferma fermati fermo стоп хватит やめて 止めて 停 停止');
// Everything that goes on, and not one thing in it.
const WHOLE = setOf(`it that this everything anything all whole thing things game games gaming play playing task session work working doing what whatever you're are trying going practice practicing training controlling control using pressing typing clicking
  touching button buttons key keys keyboard mouse controls inputs input spiel spielen alles juego jugar todo jeu jouer`);
const POINTING = setOf('it that this');
// Ending a round can also be something to do in the game.
// Somebody or something else is to stop.
const OTHERS = setOf("he she it they him her them who it's he's she's they're the make makes made let lets try trying tries wait full non short bus pit door");
const ROUND = setOf('match round level run fight battle game');
// A new sentence begins here, also where speech has no comma.
const SUBJECT = setOf("you you're youre i i'm im he he's she she's they they're we we're it's its this that's thats there there's");
const NOT = setOf("don't dont do-not never not didn't doesn't won't isn't without until till unless before when whenever if once why how who what's which nicht nie no-pares");
const LATER = /\b(?:when|whenever|once|after|before|until|till|unless|if|as soon as|next time|in (?:a|one|two|three|five|ten|\d+) \w+|at the end)\b/;
// Other ways to say it. sure: nothing else is meant by it.
const SURE = [
  /^(?:that'?s|that is|that(?:'ll| will| should) be|this is|that was|it'?s|i(?:'ve| have)? (?:had|seen)|okay|ok)? ?(?:(?:quite|more than|about|really) )?enough(?: of (?:that|this|it))?(?: (?:for (?:now|today|me)|now|already|playing|gaming))*$/,
  /^(?:we|i|you)(?:'re|'m| are| am|re)? (?:all |so )?(?:done|finished|through)(?: (?:here|now|playing|gaming|for (?:now|today)|with (?:this|that|it|the game|this game)))+$/, /^(?:we|you)(?:'re| are|re) (?:all |so )?(?:done|finished|through)$/, /^that(?:'s| is) it(?: for (?:now|today))?$/,
  /^(?:(?:we|i|you)(?:'ve| have|ve)? )?(?:had|seen|played|done|gamed) (?:(?:quite|more than|about|really|long|way more than) )?enough(?: (?:for (?:now|today|one day)|now|already|games?|rounds?|playing|gaming))*$/,
  /^(?:knock|cut) it (?:off|out)$/, /^(?:quit|stop) (?:it|that|this)$/, /^(?:quit|stop|drop) (?:everything|whatever you(?:'re| are) doing|what you(?:'re| are) doing)$/, /^shut (?:it|this|that|everything|yourself) (?:off|down)$/, /^(?:turn|switch) (?:everything|yourself) off$/,
  /^(?:let'?s )?call it (?:quits|a (?:day|night))$/, /^(?:keep |get |take )?(?:your )?(?:hands|paws|fingers) off(?: (?:of )?(?:the|my) (?:keys|keyboard|mouse|controls|pc|computer))?$/, /^(?:get|stay) off (?:the|my) (?:keys|keyboard|mouse|controls|pc|computer)$/,
  /^(?:let go|take your hands off)(?: of)? (?:the|my) (?:keys|keyboard|mouse|controls|pc|computer)$/, /^(?:let me|i(?:'ll| will| want to| wanna)) (?:take over|take it from here|take control|play (?:it )?(?:(?:by )?myself|on my own|now)|have (?:the |my )?(?:controls?|keyboard|mouse|pc|computer)(?: back)?(?: for .+)?)(?: (?:now|myself|from here))*$/, /^(?:i (?:want|need)|can i (?:have|get)) (?:the |my )(?:controls?|keyboard|mouse|pc|computer) back$/, /^give me (?:back )?(?:the |my )?(?:controls?|keyboard|mouse|pc|computer)(?: back)?$/,
  /^(?:i )?(?:do not|don't) (?:play|do|touch|press|move|click) (?:anything|any more|anymore|it anymore|another)(?: (?:anymore|any more|else|thing))*$/, /^no more(?: (?:playing|gaming|of (?:this|that)|games))?$/, /^(?:hor|horen sie) (?:\w+ )?auf(?: damit)?$/, /^lass (?:es|das)(?: sein)?$/, /^ca suffit$/, /^(?:quit|stop) (?:playing|gaming)$/, /^ya basta$/,
];
// Also a thing in the game: a torch to turn off, a stone to drop, a trade to cancel. “Turn it down” is the loudness, and never the end.
const MAYBE = [/^(?:turn|switch) (?:it|this|that) off$/, /^(?:drop|cancel|abort) (?:it|that|this)$/, /^never ?mind(?: (?:it|that|then|all that))?$/, /^forget (?:it|that|about it)$/, /^(?:stop|quit) (?:doing|moving|pressing|hitting|clicking|acting|going)(?: (?:that|this|it|so|around|like that|anything))*$/, /^(?:end|quit|leave|exit|close|finish) (?:the |this |that )?(?:game|match|round|it|this|that|session|playing)(?: now)?$/,
  /^let (?:it )?go$/, /^(?:let'?s )?leave it(?: (?:alone|be|there|like that|at that))?$/, /^(?:my turn|i(?:'m| am) (?:leaving|going|off|out)(?: of here)?|i (?:have|need|got|gotta|should) (?:to )?(?:go|leave|head out|run|get going))(?: now)?$/, /^give (?:it )?(?:a rest|up)$/, /^(?:finish|wrap|pack)(?: (?:it|this|things))? (?:up|in)(?: here)?$/, /^that(?:'ll| will) do(?: it)?(?: for now)?$/];
const ENDS = ['stop playing', 'stop the game now', 'that is enough, stop', 'I do not want you to play anymore', 'quit playing this game', 'turn that off and give me my computer back', 'let me play it myself', 'I want to take over', 'we are done playing', 'put the controller down', 'end it here, no more', 'leave my keyboard alone', 'pack it in for today', 'you do not have to play anymore', 'I want my mouse back'];
const GOES_ON = ['stop attacking so early', 'stop running off the edge', 'stop using that attack', 'do not jump so much', 'keep playing', 'play better', 'play the next round', 'stay away from the edge', 'attack him now', 'you keep dying', 'do not stop', 'start the game', 'use the other weapon', 'let him come to you', 'move closer', 'play it safe', 'back off a bit', 'leave him alone', 'play more aggressive', 'play another round', 'go back to the start', 'let me see the map', 'I want you to win', 'end him quickly', 'put the shield up', 'keep the distance'];
const CLOSE = 1.02, BY = 0.08;

const tokensOf = (clause) => clause.match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? [];
const empty = (word) => SMALL.has(word) || ANGER.has(word) || /^(?:u+[hm]+|h?m+|o+h+|a+h+|ha(?:ha)+|lol)$/.test(word);
const bare = (words) => { let from = 0, to = words.length; while (from < to && empty(words[from])) from++; while (to > from && empty(words[to - 1])) to--; return words.slice(from, to); };

// One part of what was said: 'stop', 'maybe', 'other' for words that say something else, or '' for none.
function partOf(clause) {
  const words = tokensOf(clause), plain = words.join(' ');
  if (!words.length || words.every(empty)) return SURE.some((one) => one.test(plain)) ? 'stop' : MAYBE.some((one) => one.test(plain)) ? 'maybe' : '';
  const whole = bare(words).join(' '), lead = plain.replace(/^(?:(?:ok|okay|alright|all right|right|so|well|hey|no|yes|yeah|oh|um|uh|please|just|now|and|man|bro|dude|god|i said|i mean|seriously|actually|like|can you|could you|would you|will you|you can|you should|you need to|you have to|i want you to|i need you to|i told you to|you should|i (?:think|guess|feel like)|(?:it'?s )?time to|worm ?dive) )+/, '').replace(/(?: (?:please|now|man|bro|dude|already|okay|ok|thanks|right now|immediately))+$/, '');
  const at = words.findIndex((word) => STOP.has(word)), before = words.slice(0, Math.max(0, at));
  if (words.some((word) => NOT.has(word)) && at >= 0 && before.some((word) => NOT.has(word))) return 'other';
  if (at >= 0 && LATER.test(plain)) return 'other';
  for (const one of [plain, lead, whole]) { if (SURE.some((way) => way.test(one))) return 'stop'; }
  for (const one of [plain, lead, whole]) { if (MAYBE.some((way) => way.test(one))) return 'maybe'; }
  if (at < 0) return 'other';
  // “Whoa stop”: one more word before it changes nothing, unless it says who or what is to stop.
  if (!before.every(empty)) return at === words.length - 1 && !before.some((word) => OTHERS.has(word)) && before.filter((word) => !empty(word)).length < 3 ? 'maybe' : 'other';
  // “Stop going there” is about a place.
  if (/\b(?:going|moving|walking|running) (?:there|here|in|up|down|back)\b/.test(words.slice(at + 1).join(' '))) return 'other';
  let rest = words.slice(at + 1).filter((word) => !STOP.has(word));
  const next = rest.findIndex((word, i) => SUBJECT.has(word) && !(word === 'this' && WHOLE.has(rest[i + 1]) || i > 0 && /^(?:what|whatever|all|everything)$/.test(rest[i - 1])));
  // “Stop you keep falling”: two sentences.
  if (next === 0 && rest.slice(1).some((word) => !empty(word) && !WHOLE.has(word))) return 'maybe';
  if (next > 0 && !rest.slice(next).every((word) => empty(word) || WHOLE.has(word))) return rest.slice(0, next).every((word) => empty(word) || WHOLE.has(word)) ? 'maybe' : 'other';
  rest = rest.filter((word) => !empty(word));
  if (rest.every((word) => WHOLE.has(word))) return rest.length && rest.every((word) => /^(?:doing|that|it|this|going|pressing|trying|using)$/.test(word)) && !rest.every((word) => POINTING.has(word)) ? 'maybe' : 'stop';
  return rest.every((word) => WHOLE.has(word) || ROUND.has(word)) ? 'maybe' : 'other';
}

// Whether words during a game are to end it: 'stop', 'maybe' when it can also be about one thing in the game, or null. What only names a thing that is not
// to be done, such as “stop attacking”, is null.
function stopsPlay(said) {
  const text = flat(said).trim();
  if (!text || parseSignal(text) === 'pause' || tokensOf(text).length > 60) return null;
  const parts = text.replace(/\b(?:worm|warm)[\s-]?dive\b/g, ' ').split(/[.,!?;:…—–\n]+|\s(?:but|because|cause|and then|and|then)\s/).map((part) => part.trim()).filter(Boolean), kinds = parts.map(partOf), others = kinds.includes('other');
  const last = kinds.findLast(Boolean), at = kinds.lastIndexOf('stop');
  if (at >= 0) {
    if (!others) return 'stop';
    // “Not that one. Stop.” “Jump more. Stop that.” can be about what was said before it.
    return last === 'stop' && !tokensOf(parts[at]).some((word) => POINTING.has(word)) ? 'stop' : 'maybe';
  }
  if (kinds.includes('maybe') && (!others || last === 'maybe' || kinds[0] === 'maybe')) return 'maybe';
  if (!theSense() || tokensOf(text).length > 14 || /\b(?:when|once|after|if|until|before)\b/.test(text)) return null;
  const near = (list) => Math.max(...list.map((one) => closenessOf(meant(text), meant(one)))), ends = near(ENDS);
  return ends >= CLOSE && ends > near(GOES_ON) + BY ? 'maybe' : null;
}

// Words that only say how somebody feels.
const vents = (said) => { const words = tokensOf(flat(said)); return words.some((word) => ANGER.has(word)) && words.filter((word) => !empty(word) && !/^(?:what|was|were|are|such|so|this|that|it|hate|how|why|did|absolute|total|complete|piece|being)$/.test(word)).length === 0; };

// One word can be a whole order in a game: “block”, “left”. What people say to themselves is none.
const IDLE = setOf('what who why how where when really seriously huh sorry hello hi hey bye lol haha wow nice good great cool awesome perfect thanks yes no maybe mom dad honey babe exactly true same well anyway whatever bless cheers');
const oneOrder = (said) => { const words = tokensOf(flat(said)); return words.length === 1 && words[0].length > 1 && !empty(words[0]) && !IDLE.has(words[0]) && !/^\d+$/.test(words[0]) && !nods(said) && parseAnswer(said) === null; };

// What somebody says about a key that is not to be pressed. “Do not forget to press it” is no such word.
const DENIES = /\b(?:do not|don'?t|dont|never|no more|stop|quit|avoid|without|shouldn'?t|should not|must ?n[o']t|can'?t|hands off|(?:stay|lay|keep) off|leave|nicht|nie|niemals|kein\w*|nunca|no (?:uses?|pulses?|presiones)|jamais|n'?(?:utilise|appuie)|pas)\b/, WRONGLY = /\b(?:you|it|he)(?:'re| are|'s| is)? (?:keep|keeps|always|constantly|still|only) (?:on )?(?:press|hit|us|spamm?|push|click|tap|hold)\w*\b|\bwhy (?:do|are|did) you (?:\w+ )?(?:press|hit|us|spamm?|push|click|tap|hold)\w*\b/;
const TWICE = /\b(?:(?:do not|don'?t|never|dont) (?:ever )?(?:forget|hesitate|be afraid|stop|quit|worry)|(?:can'?t|never) (?:\w+ )?enough)\b(?: to)?/i, LESS = /\b(?:so|that|too|as) (?:much|often|many|early|late|fast|soon)\b|\ball the time\b|\bevery time\b/;
const ONLY_IF = /\b(?:when|while|if|unless|until|till|before|after|during|near|close to|except|once|as long as|wenn|bevor|cuando|si|quand)\b/, IS_NOT = /\b(?:is|are|was|does)(?:n'?t| not| no)\b(?! (?:good|allowed|safe|useful|helpful|help|work|worth))/;
const AGAIN = /\b(?:again|(?:is|are|it'?s) (?:\w+ )?(?:fine|ok|okay|good|allowed|safe|back)(?: (?:now|again|to use))?|you (?:can|may|could|should) (?:\w+ )?(?:use|press|hit|try)|(?:start|try) (?:using|pressing|hitting)|allowed to|wieder|de nuevo|otra vez|a nouveau)\b/;
const clausesOf = (said) => String(said ?? '').replace(/[’‘]/g, "'").split(/[.,;!?\n]+\s*|\s(?:but|instead|rather|because|cause|und dann|aber|pero|mais)\s|\s(?:and|then)\s(?=(?:use|press|hit|try|then|just)\b)/i).filter((part) => part?.trim());

// What a remark says about keys and moves, clause by clause: 'never', 'again' for what may be used once more, 'unclear' for what is wrong or not to be done only
// at times, and '' for an ordinary explanation.
function about(clause) {
  const all = flat(clause), when = ONLY_IF.exec(all), limited = !!when, text = when?.index > 3 ? all.slice(0, when.index) : all;
  if (TWICE.test(text)) return '';
  const denied = DENIES.test(text), wrongly = WRONGLY.test(text);
  if (denied || wrongly) return limited || LESS.test(text) || !wrongly && IS_NOT.test(text) && !/\b(?:press|use|hit|touch|click|tap)/.test(text) ? 'unclear' : 'never';
  if (IS_NOT.test(text) || /^\W*(?:no\W+)?not\b|\bnot\b(?! only)/.test(text)) return 'unclear';
  return AGAIN.test(text) ? 'again' : '';
}

module.exports = { stopsPlay, vents, oneOrder, ANGER, flat, tokensOf, clausesOf, about, TWICE };
