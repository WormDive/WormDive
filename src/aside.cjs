const { parseSignal, parseFollowUp } = require('./wake-phrase.cjs');
const { dictates } = require('./turn-end.cjs');

// "Not you", "that wasn't for you", "I was talking to my brother": the words just before were for somebody else.
// Only what says so by its whole form counts. Anything less certain goes on to the AI, which is told that it can be so.
const SOFT = String.raw`(?:(?:even|really|actually|just|only|still|exactly|obviously|clearly|honestly|literally|currently|now) )*`;
const SPEAK = '(?:talk|speak|chat|say|ask|tell|yell|shout|call|refer|address|respond|reply|answer|mean)';
const SPEAKING = '(?:talking|speaking|chatting|saying|asking|telling|yelling|shouting|calling|referring|addressing|responding|replying|answering|meaning)';
const WORDS = '(?: (?:that|this|it|anything|any of (?:that|this|it)))?';
const AT = '(?: (?:to|with|at|for|toward|towards))?';
const YOU = String.raw`(?:you|u|the (?:computer|pc|ai|assistant|bot))(?: (?:right now|now|just now|at all|anymore|any more|there|again|though|either))*`;
const NOT = String.raw`(?:not|never|(?:\w+)n.?t)`;
const WHAT = String.raw`(?:that|this|it|those|these|(?:all|none|any|some|most) of (?:that|this|it)|(?:nothing|what|everything|the things?) (?:i|we)(?: just)? said|(?:my|the|that|this) (?:last )?(?:words?|sentence|question|comment|remark|part|bit|one|thing))`;
const FOR = '(?:(?:meant|intended|directed|aimed|addressed|said|supposed to be) )?(?:for|to|at)';
const whole = (...forms) => new RegExp('^(?:' + forms.join('|') + ')$', 'i');
const NOT_YOU = whole(
  `${NOT} you(?: guys)?`, `${NOT} (?:for|to|at|with|talking to) ${YOU}`, `${NOT} ${SOFT}${FOR} ${YOU}`,
  `(?:(?:i|we|he|she|they)(?:.?m|.?re|.?s| am| are| is| was| were|.?ve been| have been)? )?${SOFT}${NOT} ${SOFT}(?:been )?${SPEAKING}${WORDS}${AT} ${YOU}`,
  `(?:i|we) ${SOFT}(?:${NOT}|did not|do not|have not) ${SOFT}(?:${SPEAK}|said|meant|asked)${WORDS}${AT} ${YOU}`,
  `${WHAT}(?:.?s| is| was| were| are)? ${SOFT}${NOT} ${SOFT}${FOR} ${YOU}`,
  `(?:none|nothing)(?: of (?:that|this|it)| (?:i|we)(?: just)? said)? (?:is|was) ${SOFT}${FOR} ${YOU}`,
  `(?:nobody|no one|no-one)(?:.?s| is| was)? ${SOFT}(?:${SPEAKING}|asked|told)${WORDS}${AT} ${YOU}`,
  `you(?:.?re| are| were|.?ve)? ${SOFT}${NOT} (?:the one|who|supposed to (?:hear|answer|react|respond)|meant)\\b.{0,40}`,
  '(?:ignore|disregard|forget|never ?mind|do not listen to|don.?t listen to|pay no attention to|skip) (?:(?:what(?:ever)?|everything|anything|all) (?:i|we)(?:.?m|.?re|.?ve| was| were)?(?: just)? (?:said|say|saying|told \\w+)|me|us)(?: just now)?',
);
// Who else it was. "The merchant" can be somebody in the game, so only the user's own people and names count.
const OTHER = String.raw`(?!(?:you|u)\b)(?:(?:my|our|a|some) \p{L}+(?: \p{L}+)?|(?:some|any)(?:one|body)(?: else)?|him|her|them|myself|\p{L}+)`;
const SOMEONE = new RegExp('^(?:' + [
  `(?:i|we)(?:.?m|.?re| am| are| was| were|.?ve been) ${SOFT}(?:talking|speaking|chatting) (?:to|with) ${OTHER}(?: (?:right now|now|here|over here|on the phone))?`,
  `${WHAT} (?:is|was) ${SOFT}(?:(?:meant|intended) )?for (?:some(?:one|body) else|my \\p{L}+)`,
  '(?:i|we)(?:.?m|.?re| am| are| was) (?:just )?(?:on|in) (?:the|a) (?:phone|call|meeting)(?: (?:right now|now))?',
].join('|') + ')$', 'iu');
const SMALL = /^(?:(?:um+|uh+|oh|ah|oops|whoops|no(?!.one\b)|nope|nah|hey|wait|sorry|my bad|excuse me|yeah|yes|okay|ok|well|so|and|but|because|like|dude|man|bro|buddy|please|thanks|i said|(?:you can |just )*ignore (?:that|it|this)|disregard (?:that|it|this)|forget (?:that|it|about it)|never ?mind(?: that| it)?|wrong person)\b[\s,]*)+/i;
const LAST = /[\s,]+(?:sorry|dude|man|bro|buddy|please|thanks|okay|ok|though)$/i;

// Null, or { rest }: what is left for WormDive after it, such as "continue".
function aside(raw, name = 'WormDive') {
  const text = String(raw).trim();
  if (text.split(/\s+/).length > 40 || dictates(text)) return null;
  const sentences = text.split(/(?<=[.!?;…])\s+/).map((sentence) => sentence.split(/\s*[,.!?;…]+\s*/).filter(Boolean));
  const bare = (part) => part.replace(/[’‘]/g, "'").replace(new RegExp(String.raw`\b(?:worm ?dive|${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\b`, 'gi'), 'you').replace(SMALL, '').replace(LAST, '').trim();
  // A word to the task itself, such as "continue" or "stop"
  const order = (part) => !!part && (!!parseSignal(part) || parseFollowUp(part, name).kind === 'stop');
  let found = false, other = false;
  const left = [];
  for (const parts of sentences) {
    const plain = parts.map(bare), own = plain.some((part) => NOT_YOU.test(part)), someone = !own && plain.some((part) => SOMEONE.test(part));
    if (!own && !someone) { if (plain.some(Boolean)) left.push(parts.join(', ')); continue; }
    found ||= own;
    other ||= someone;
    // What else is in that sentence says who was meant, unless it is a word to the task: "Not you, continue."
    const asked = plain.filter(order);
    // "I'm talking to Dan, open his profile" is a request.
    if (someone && plain.some((part) => part && !SOMEONE.test(part) && !order(part))) return null;
    if (asked.length) left.push(asked.join(', '));
  }
  return found || other && left.every(order) ? { rest: left.join('. ') } : null;
}

module.exports = { aside };
