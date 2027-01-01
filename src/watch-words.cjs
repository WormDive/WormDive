// What the user says around showing a task: "watch me", "done", "forget it", and "do it again with Bob".
// To begin takes a whole sentence that can mean nothing else. To end is short, so it counts only while WormDive watches.
const clean = (text) => String(text).normalize('NFKC').replace(/[’‘]/g, "'").replace(/["“”]/g, '').replace(/\s+/g, ' ').trim();
const LEAD = /^(?:(?:um+|uh+|oh|hey|hi|ok|okay|so|well|yo|yeah|yes|yep|alright|all right|right|please|just|now|and|then|like|actually|(?:can|could|would|will) you(?: please)?|i (?:want|need|would like|'d like) you to|i'd like you to)[\s,.!]+)+/i;
const TAIL = /(?:[\s,]+(?:please|thanks|thank you|okay|ok|now|for me|(?:for )?(?:a (?:second|sec|moment|minute|bit)|once|first)|real quick|quickly|carefully|closely|then|will you|would you|(?:so|and) (?:that )?you (?:can )?(?:learn(?: it| this)?|know(?: how)?|can do it(?: too| yourself| next time| later)?|remember(?: it)?)|and (?:learn|remember|memorize)(?: (?:it|this|how|from (?:it|me)))?))+$/i;
const tidy = (text) => {
  let said = clean(text).replace(/[.!?\s]+$/, ''), before;
  do { before = said; said = said.replace(LEAD, '').replace(TAIL, '').replace(/[.!?,\s]+$/, ''); } while (said !== before);
  return said;
};

// What the task is called, from "how to send the report", "how I send it", and "me sending it". Words that name nothing give ''.
const EMPTY = /^(?:(?:do|doing|handle|make|work|works|use|go|goes|is|it's|i|you|we|it|this|that|these|those|one|something|some things?|stuff|things?|a|an|the|my|new|little|small|simple|quick|task|tasks|job|process|routine|workflow|steps?|trick|what|how|to|done|here|there|thing|once|again|myself|yourself|next time|from now on|in the future|every time|all the time|usually|always|normally|like|way|supposed|be|want|need|i'd)(?:\s+|$))+$/i;
function nameOf(text) {
  let name = clean(text ?? '').replace(/^(?:how (?:to|i|you|we|i'd)|to|while i(?:'m| am)?|as i(?:'m| am)?|when i|me|myself|i|you) /i, '').replace(/^(?:(?:usually|always|normally|like to|want (?:you )?to|need (?:you )?to|have to|am|'m) )+/i, '').replace(/[.!?,\s]+$/, '');
  return !name || EMPTY.test(name + ' ') || name.length > 120 ? '' : name;
}
// Games are learned in another way, by playing. What is watched for, told, or judged later is a job for the watcher or the AI.
const OTHER = /^(?:.*\s)?(?:play|playing|practi[cs]e|practi[cs]ing)\b(?! (?:the |my |some |a )?(?:\w+ )?(?:music|songs?|playlists?|videos?|podcasts?|tracks?|albums?|radio))|\b(?:tell me|let me know|warn|alert|remind|notify|correct me|for mistakes|if (?:i|it|they|he|she|you)|whether|until|unless|sleep|dance|sing|on (?:tv|twitch|youtube|stage|camera|zoom)|from (?:the )?(?:window|door))\b/i;
const begin = (rest) => {
  if (rest && OTHER.test(rest)) return null;
  const name = nameOf(rest);
  return { act: 'start', ...(name && { name }) };
};
// "Open Word" and "sending the report" both name a task. "Me and my friends" and "this object" do not.
const DEED = String.raw`(?:how (?:to|i|you|we) .+|(?:do|handle|use|make|set|put|go|send|write|fill|file|create|open|close|save|move|copy|sort|rename|export|import|upload|download|print|book|order|enter|add|remove|change|edit|post|publish|check|clean|convert|log|sign|run|start|build|prepare|update|archive|attach|format|merge|reply|answer|submit|search|find|play|record|pay|scan|share|schedule|turn|type|wrap|finish|complete|process|work)\b.*|\w+ing\b.*)`;
const THIS = String.raw`(?:this|it|these|those|that)(?: (?:task|process|routine|workflow|job|procedure|stuff|thing|steps|trick|one))?`;
const TASK = String.raw`(?:(?:a|an|one|another|my|the|some)(?: new| little| small| simple| quick)? )(?:task|process|routine|workflow|job|procedure|steps|trick|way|thing)`;
const WATCH = String.raw`(?:watch|observe|look at|pay attention to|keep an eye on|follow|study|see)`;
const SHOW = String.raw`(?:show|teach|walk)`;
const named = (_, rest) => begin(rest);
const STARTS = [
  // "Watch me", "watch what I do", "watch how I do the invoices", "watch me send the report"
  [new RegExp(String.raw`^(?:start |begin )?${WATCH.replace('|see', '')}(?:ing)? (?:me|what i(?:'m| am)? do(?:ing)?|my (?:steps|clicks|actions|hands|mouse|screen and learn))(?: (?:while|as) i (?:do|show you) (?:it|this|that))?(?: (?:here|work))?$`, 'i'), () => begin('')],
  [new RegExp(String.raw`^(?:start )?${WATCH}(?:ing)? (?:me )?(how (?:i|to|you|we) .+)$`, 'i'), named],
  [new RegExp(String.raw`^(?:start )?${WATCH.replace('|see', '')}(?:ing)? me (?:while|as) i(?:'m| am)? (.+)$`, 'i'), named],
  [new RegExp(String.raw`^(?:start )?watch(?:ing)? me (${DEED})$`, 'i'), named],
  [/^(?:watch|look|observe) (?:this )?and (?:learn|remember|memorize)(?: (?:this|it|how))?$|^(?:watch|look|observe) and (?:repeat|copy)(?: (?:it|this|me|after me))?$|^follow along(?: with me)?$|^(?:start|begin) (?:learning|watching)(?: (?:from )?(?:me|this|now|what i do))?$|^pay attention$/i, () => begin('')],
  // "Learn this", "learn how I do it", "learn to do the invoices by watching me"
  [new RegExp(String.raw`^(?:learn|memorize|remember|pick up|study|copy|record|capture|note down|write down) (?:${THIS.replace('|it|', '|it|')}|${TASK}|(?:what|the way) i(?:'m| am)? (?:about to )?do(?:ing)?(?: (?:it|this|now|next|here))?|my (?:steps|clicks|actions|workflow|moves))(?: (?:from|by watching|by looking at) me)?$`, 'i'), (said) => /^(?:remember|copy|record|capture|write down|note down|pick up|study|memorize) (?:this|it|that|these|those)(?: (?:one|stuff|thing))?$/i.test(said) || /^(?:learn) (?:that|those|these)$/i.test(said) ? null : begin('')],
  [new RegExp(String.raw`^(?:learn|memorize|remember) (how i(?:'m| am)? (?!like\b|love\b|want\b|feel\b|felt\b|look\b|met\b|am\b|was\b|hate\b|prefer\b).+)$`, 'i'), named],
  [new RegExp(String.raw`^learn (?:(?:how )?to )?(.+?) (?:from|by (?:watching|copying|observing|following|looking at)) (?:me|what i do)(?: do (?:it|this))?$`, 'i'), named],
  [/^(?:i(?:'ll| will)|let me) (?:do|go through) (?:it|this) (?:once|first|one time)(?: (?:and|so) (?:then )?you (?:watch|learn|can (?:learn|watch|copy it)))?$/i, (said) => /watch|learn|copy/i.test(said) ? begin('') : null],
  [/^(?:start |begin |create |make )?(?:recording |record )?(?:a )?(?:new )?macro recording$|^(?:start |begin )?record(?:ing)? (?:a |the |this |my )?(?:new )?(?:macro|workflow|routine|task|steps|clicks|actions)$/i, () => begin('')],
  // "Let me show you how", "I'll teach you how to file an invoice", "I want to show you something"
  [new RegExp(String.raw`^(?:(?:let me|i(?:'ll| will| can| should|'m going to| am going to|'m gonna| am gonna)|i(?:'d| would) like to|i (?:want|need|wanna|have)(?: to)?|lemme|can i|may i|let's have me) ${SHOW} you|time to ${SHOW} you|i(?:'m| am) ${SHOW}ing you|here(?:'s| is)|this is)(?: (?:through )?(${DEED}|${THIS}|${TASK}|something(?: new)?|what (?:to do|i do|i mean|i want)|the (?:steps|way|ropes)|how|how it(?:'s| is) done))?$`, 'i'), (said, rest) => {
    // "This is how I do it" alone is said in many talks. Together with "watch me" it counts.
    if (/^(?:here|this)\b/i.test(said)) return /^how\b/i.test(rest ?? '') ? { ...begin(rest), weak: true } : null;
    if (/^i (?:have|need) /i.test(said) && !rest || /^(?:it|that)$/i.test(rest ?? '') && /^i can/i.test(said)) return null;
    return begin(/^how(?: it(?:'s| is) done)?$/i.test(rest ?? '') ? '' : rest);
  }],
];

function starts(text) {
  const whole = tidy(text);
  // "Look at me" is said for other reasons.
  if (!whole || whole.length > 200 || /^(?:look at|follow|study|pay attention to|keep an eye on) me$/i.test(whole)) return null;
  const one = (part) => { for (const [pattern, make] of STARTS) { const found = pattern.exec(part), made = found && make(...found); if (made) return made; } return null; };
  const sole = one(whole) ?? one(clean(text).replace(LEAD, '').replace(/[.!?\s]+$/, ''));
  if (sole) return sole.weak ? null : sole;
  // "Watch me, this is how I send the report." Every part has to be about it.
  const parts = whole.split(/[.!?;:]+\s+|,\s+|\s+(?:and|while|because|cause|as) (?=(?:i(?:'ll| will)|let me|learn|watch|this is)\b)/i).map(tidy).filter(Boolean), found = parts.map(one);
  if (parts.length < 2 || parts.length > 4 || found.includes(null) || found.every(({ weak }) => weak)) return null;
  const name = found.find((part) => part.name)?.name;
  return { act: 'start', ...(name && { name }) };
}

// Only while WormDive watches, or right after that.
const whole = (words) => new RegExp('^(?:' + words + ')$', 'i');
const DROP = whole(String.raw`never ?mind(?: (?:it|that|this))?|cancel(?: (?:it|that|this))?|forget (?:it|that|this|about (?:it|that)|what (?:you (?:just )?saw|i (?:just )?(?:did|showed you)))|(?:throw|toss) (?:it|that|this|everything) (?:away|out)|(?:scrap|scratch|discard|delete|erase|trash|dump) (?:it|that|this|everything|all of (?:it|that))|(?:don't|do not) (?:learn|save|keep|remember) (?:it|that|this|any of (?:it|that))|i(?:'ve| have)? (?:messed|screwed) (?:it |that )?up|(?:that|it|this) (?:was|is|went)(?: all)? wrong|abort|i changed my mind|forget i (?:did|showed you) (?:it|that|anything)|stop (?:and|but) (?:don't (?:save|learn|keep)(?: it| that)?|forget (?:it|that)|throw it away)`);
const OVER = whole(String.raw`(?:let(?:'s| us| me)|i(?:'ll| will)|we(?:'ll| will))? ?(?:start|begin|do (?:it|that|this)|try(?: (?:it|that|this))?|show (?:it to )?you)(?: (?:all|once))? (?:over(?: again)?|again|from (?:the )?(?:start|beginning|scratch|the top)|anew|afresh)|(?:over )?again from (?:the )?(?:start|beginning|top)|over again|from the top|redo it|one more time|take two`);
const DONE = whole([
  String.raw`(?:i(?:'m| am)|we(?:'re| are)|it(?:'s| is)|that(?:'s| is)|all)? ?(?:all )?(?:done|finished|complete|over|through)(?: (?:with (?:it|this|that|the task)|showing you|here))?`,
  String.raw`(?:and )?(?:that|this|it)(?:'s| is| was| should be| would be| will be) ?(?:it|all|everything|the (?:whole thing|end|last (?:step|one|part|bit))|all (?:there is|of it|you need)(?: to (?:it|know))?|about it)(?: for (?:this|that|the) (?:one|task))?`,
  String.raw`(?:did you |do you |have you |you )?(?:see|understand|understood|(?:got|get|gotten|catch|see|saw|learn|learned|learnt|understand|understood|follow|remember|know|have) (?:it|that|this|all (?:of )?(?:that|it)|how(?: (?:it works|to do it|i did (?:it|that)|it(?:'s| is) done))?|the idea|everything))(?: all)?(?: now| yet)?`,
  String.raw`(?:you can |please )?(?:stop|quit|end)(?: (?:now|here|there|it))?(?: (?:watching|learning|recording|looking|observing))?(?: (?:me|it|this|that|now|my screen|here))*`,
  String.raw`the end|end of (?:the )?(?:task|lesson|demo|demonstration)|(?:now )?you know (?:how(?: to do it)?|it)|there you (?:go|have it)|(?:and )?voil[aà]|ta-?da+|finish(?: up)?|end (?:the |this )?(?:task|lesson|demo|recording)`,
  String.raw`(?:keep|learn|remember) (?:it|that|this|those steps|the steps|what you (?:saw|have))|save (?:the|this|those|these) (?:steps|task|lesson)|(?:your|now it's your) turn|you try(?: it)?|now you(?: (?:do|try) it)?`,
].join('|'));
const HOW = /^(?:(?:and|so) )?(?:(?:that|this|it)(?:'s| is| was)|now you know) (how (?:to|i|you|we|it(?:'s| is)) ?.*)$/i;
const CALLED = /^(?:(?:i'm |i am )?(?:done|finished)[\s,.]+|(?:and )?(?:that's it|that's all)[\s,.]+)?(?:(?:you can |let's |please )?(?:call|name|save|label|remember|title) (?:it|that|this|this task|the task|this one)(?: as)?|(?:its|the|it's) name is|it(?:'s| is) called|i(?:'ll| will)? call (?:it|this|that)) (.+)$/i;
const SHUT = whole(String.raw`(?:don't|do not|stop) look(?:ing)?(?: (?:now|at this|for a (?:second|moment|minute)))?|look away|close your eyes|(?:this|the next|that) (?:part|bit|thing|one) is (?:private|secret|not part of it)|ignore (?:this|the next)(?: (?:part|bit|one|step))?|(?:this|that) (?:isn't|is not|doesn't|does not) (?:part of it|count|belong)|pause(?: (?:it|that|this|watching|the (?:lesson|recording)))?|hold on|hang on|wait|one (?:second|sec|moment|minute)|(?:give me )?a (?:second|sec|moment|minute)`);
const OPEN = whole(String.raw`(?:you can |ok )?(?:look|watch)(?: (?:again|now|back))+|open your eyes|(?:continue|resume|go on|carry on|keep going|keep watching|go ahead|un-?pause)(?: (?:watching|now|it))?|i(?:'m| am) back|back to it|where were we`);

function during(text) {
  const plain = clean(text).replace(/[.!?\s]+$/, ''), said = tidy(text) || plain;
  const any = (pattern) => pattern.test(said) || pattern.test(plain);
  const called = CALLED.exec(said);
  if (called) { const name = nameOf(called[1]); return name && !/^(?:a|one) (?:day|night|draw|loss|win)$/i.test(name) ? { act: 'done', name } : null; }
  if (any(DROP)) return { act: 'drop' };
  if (any(OVER)) return { act: 'over' };
  if (any(SHUT)) return { act: 'shut' };
  if (any(OPEN)) return { act: 'open' };
  const how = HOW.exec(said);
  if (how) { const name = nameOf(how[1].replace(/^how it(?:'s| is) ?/i, '')); return { act: 'done', ...(name && { name }) }; }
  if (any(DONE)) return { act: 'done' };
  // "Okay, that's it, you got it?" Each part says so by itself.
  const parts = said.split(/[.!?,;]+\s+|\s+(?:and|so) (?=(?:that|you|i|now|did)\b)/i).map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > 4) return null;
  const found = parts.map((part) => during(part)).filter((one, i) => one || tidy(parts[i]));
  if (!found.length || found.some((one) => !one || one.act !== found[0].act)) return null;
  return found.find(({ name }) => name) ?? found[0];
}

// "Do it again with Bob", "same for March", "your turn, but with 500". Without naming what was shown, it counts only right after that.
const SHOWN = String.raw`(?:(?:what|everything) i (?:just |have |'ve )*(?:showed|shown|taught|did)(?: (?:to )?you)?|(?:it|that|this) (?:the way|like|as|how|just like|exactly like|exactly as) i (?:just |have )*(?:showed|shown|taught|did)(?: (?:it )?(?:to )?you)?|(?:the|that|my) (?:task|thing|steps) (?:that )?i (?:just |have )*(?:showed|shown|taught) you)`;
const WITH = String.raw`(?:[\s,]+(?:(?:and|but|only|just|except|this time|instead)[\s,]+)*(?:with|for|using|use|on|to|as)(?: the)?(?: (?:name|value|number|text|date|amount))? (.+?))?(?: (?:this time|instead|now|next))?`;
const MORE = [
  [new RegExp(`^(?:do|repeat|redo|run|try|copy) ${SHOWN}(?: again| once more)?${WITH}$`, 'i'), true],
  [new RegExp(String.raw`^(?:do|repeat|redo|run|try) (?:it|that|this|them|the same(?: thing| task| steps)?|those steps|the steps)(?: (?:all )?(?:again|once more|one more time|over))?${WITH}$`, 'i')],
  [new RegExp(String.raw`^(?:the )?(?:same|again|once more|one more time|repeat|another one|another)(?: (?:thing|again|one|task|steps))?${WITH}$`, 'i')],
  [new RegExp(String.raw`^(?:(?:it's |now it's )?your turn|now you(?: (?:do|try) (?:it|that))?|you (?:do|try) (?:it|that)?|try it(?: yourself)?|show me(?: (?:that )?you (?:got|can do|learned) it)?)${WITH}$`, 'i')],
];
function again(text, recent) {
  const said = tidy(text);
  if (said.length > 400) return null;
  for (const [pattern, sure] of MORE) {
    const found = pattern.exec(said);
    if (found && (sure || recent)) return { act: 'again', with: found[1]?.replace(/ (?:this time|instead|now|next)$/i, '') ?? '' };
  }
  return null;
}

// Which new text goes where. values: what was written or chosen when the task was shown. Gives the whole new list, or null when it is not certain.
const KINDS = [
  ['mail', /^\S+@\S+\.\S+$/], ['address', /^(?:https?:\/\/|www\.)\S+$|^\S+\.(?:com|org|net|io|de)\b\S*$/i], ['amount', /^[$€£]?\s?\d[\d.,]*\s?(?:[$€£%]|dollars?|euros?|percent|pounds?)?$/i],
  ['date', /^(?:\d{1,4}[-/.]\d{1,2}(?:[-/.]\d{1,4})?|(?:mon|tues|wednes|thurs|fri|satur|sun)day|today|tomorrow|yesterday|(?:january|february|march|april|may|june|july|august|september|october|november|december)(?: \d{1,4}(?:st|nd|rd|th)?)?(?:,? \d{4})?)$/i], ['file', /^[^\\/]+\.[a-z\d]{2,5}$/i],
];
const kind = (text) => KINDS.find(([, pattern]) => pattern.test(text.trim()))?.[0] ?? 'words';
const small = (text) => clean(text).toLowerCase().replace(/[^\p{L}\p{N}@.]+/gu, ' ').trim();
function fill(text, values) {
  const list = values.map((value) => typeof value === 'string' ? { text: value } : value), next = list.map((value) => value.text), plain = clean(text ?? '').replace(/[.!?\s]+$/, '');
  if (!plain) return next;
  if (/\b(?:it|this|that|these|those|him|her|them|next|last|another|other|newest|latest|everyone|everybody|all|each|every|same)\b/i.test(plain) && !/\binstead of\b/i.test(plain)) return null;
  const set = new Set();
  const put = (index, value) => { if (index < 0 || set.has(index) || !value.trim()) return false; set.add(index); next[index] = value.trim(); return true; };
  const only = (test) => { const found = list.flatMap((value, i) => !set.has(i) && test(value) ? [i] : []); return found.length === 1 ? found[0] : -1; };
  let parts = plain.split(/\s*[,;]\s*(?:and\s+)?|\s+and\s+(?:with\s+|for\s+)?/i).filter(Boolean);
  // "Salt and pepper" can be one value. With one blank there is nothing to divide.
  if (list.length === 1 && !/\binstead of\b/i.test(plain)) parts = [plain];
  if (parts.length > list.length) return null;
  const open = [];
  for (const part of parts) {
    const change = /^(.+?) instead of (.+)$/i.exec(part), back = !change && /^(?:change |make )?(?:the )?(.+?) (?:to|is|as|=|being) (.+)$/i.exec(part);
    if (change) { if (!put(only(({ text: old }) => small(old) === small(change[2])), change[1])) return null; continue; }
    const named = (word) => only(({ name, text: old }) => name && small(name) === small(word) || small(old) === small(word));
    if (back && named(back[1]) >= 0) { put(named(back[1]), back[2]); continue; }
    const label = list.find(({ name }, i) => name && !set.has(i) && small(part).startsWith(small(name) + ' '));
    if (label) { put(list.indexOf(label), part.slice(label.name.length)); continue; }
    open.push(part);
  }
  for (const part of open) {
    const left = list.filter((_, i) => !set.has(i)), at = left.length === 1 && open.length === 1 ? list.indexOf(left[0]) : only(({ text: old }) => kind(old) === kind(part));
    // "Bob and Carl" for a name and a title: nobody can tell which is which.
    if (at < 0 || open.filter((other) => kind(other) === kind(part)).length > 1) return null;
    put(at, part);
  }
  return next;
}

const LIST = /^(?:what|which)(?: (?:tasks?|things?|steps))? (?:have|did) (?:i|you) (?:(?:already|ever) )?(?:shown?|taught|teach|learn(?:ed|t)?)(?: (?:you|from me|by watching(?: me)?|from watching me))(?: (?:so far|before|already|to do))?$|^(?:list|show me|tell me)(?: all)? (?:the |my )?(?:tasks?|things) (?:that )?(?:i(?:'ve| have)? (?:showed|shown|taught) you|you(?:'ve| have)? learned from me)$/i;
const FORGET = /^(?:forget|unlearn|delete|remove|erase) (?:(?:the )?(?:task|steps|lesson)(?: (?:for|called|named|to|about))? (.+?)(?: (?:that )?i (?:showed|taught) you)?|(how (?:to|i) .+)|(?:everything|all(?: the)?(?: tasks| things)?|what) (?:that )?i(?:'ve| have)? (?:ever )?(?:showed|shown|taught) you(?: (?:about|for|on) (.+))?)$/i;

// What counts at any time. Begins only from the user's own words, see main.cjs.
function showingWords(text) {
  const start = starts(text);
  if (start) return { do: 'pc', target: 'showing', ...start };
  const said = tidy(text);
  if (LIST.test(said)) return { do: 'pc', target: 'showing', act: 'list' };
  const found = FORGET.exec(said);
  // "Delete the task Send report" can be one in a list of things to do, so it has to say that it was learned, or how.
  if (!found || found[1] && !/\b(?:showed|taught)\b|^(?:forget|unlearn)\b/i.test(said)) return undefined;
  const name = nameOf(found[1] ?? found[2] ?? found[3]);
  return found[2] && !name ? undefined : { do: 'pc', target: 'unlearn', text: name };
}

module.exports = { showingWords, during, again, fill, nameOf, tidy };
