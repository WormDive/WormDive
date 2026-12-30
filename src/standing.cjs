// "Keep going until I tell you to stop": the user wants something to go on, and only the user ends it. This holds for what they
// say next about the same thing too, so nobody has to repeat it after every round.
const text = (raw) => String(raw ?? '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();

// It ends with a word of the user, so "until it is done" and "until ten" are none of these.
const MINE = String.raw`(?:until|till|unless|before) (?:i|we)(?:'m|'ve|'d|'ll| am| have| do| did)?(?: (?!(?:get|find|need|see|finish)\b)[\w']+){0,3}? ?(?:tell|told|say|said|ask|asked|stop|stopped|interrupt|cancel|call|want|shout|give|otherwise|enough|back|speak)\b`;
const ENDLESS = new RegExp([
  MINE,
  String.raw`\b(?:do not|don't|never|dont) (?:ever |just |you |you ever )*(?:stop|quit|pause|give up)\b(?=\W*$|[,.!?]| (?:until|till|unless|before|for (?:anything|nothing|any reason)|at all|ever|now|this time|again|playing|clicking|going|doing|hitting|trying))`,
  String.raw`\b(?:without (?:ever )?(?:stopping|pausing|a break|any breaks?)|non-?stop|endlessly|indefinitely|forever|over and over(?: again)?)\b`,
  String.raw`\bkeep (?:on )?(?:going|playing|clicking|doing|hitting|trying|at it)\b.*\b(?:the whole time|all (?:day|night)|for as long as|no matter what)\b`,
  String.raw`\b(?:i|we|nobody|no one) (?:did not|didn't|never|haven't|have not|don't|do not)? ?(?:tell|told|say|said|ask|asked|want|wanted) you (?:to|could|can|should) (?:stop|quit|pause)\b`,
  String.raw`\bwhen i (?:tell|say|ask)\b.*\bstop\b.*\bstop\b`, String.raw`\bwhy (?:do|did|are|have|would) you (?:keep |always |just )*(?:stop|stopping|stopped|quit|quitting)\b`,
].map((part) => '(?:' + part + ')').join('|'), 'i');
// To wait, or to leave something alone, until the user says so is no work that goes on. Neither is a wish to be told something later.
const WAITS = /\b(?:wait|hold (?:on|off)|stay|leave|pause|sleep|be quiet|mute|keep (?:it|this|that|them|quiet|the \w+) (?:open|on|off|closed|muted|there|here|safe)|(?:do not|don't|dont|never) (?!(?:ever |just |you )*(?:stop|quit|pause|give up)\b)[\w']+|let me know|tell me|remind me|not? \w+ing)\b[^.!?]*\b(?:until|till|unless|before)\b/i;
// The user's own word that it is over, or something that ends it anyway.
const OVER = /\b(?:stop|quit|enough|cancel|give (?:it )?up|leave it|forget (?:it|about it)|never ?mind|that'?ll do|you(?:'re| are) done|we(?:'re| are) done|close|exit|shut|take a break)\b/i;

const lasts = (raw) => { const said = text(raw); return ENDLESS.test(said) && !WAITS.test(said); };
const ends = (raw) => !lasts(raw) && OVER.test(text(raw)) && !/\b(?:don't|do not|dont|didn't|did not|never|not|why|without|when)\b[^.!?]*\b(?:stop|quit|enough|close|give up)/i.test(text(raw));

// What holds after these words: the new wish, nothing any more, or what held before.
const heldBy = (raw, before = null) => lasts(raw) ? { said: text(raw).slice(-300), at: Date.now() } : ends(raw) ? null : before;

const HOLDS = 15 * 60_000;
const still = (held) => held && Date.now() - held.at < HOLDS ? held : null;

const note = ({ said }, earlier) => (earlier ? 'Earlier the user said: “' + said + '”. If this request is about the same thing, that still holds: ' : 'The user wants this to go on until they say stop: ') +
  'choose a way that runs by itself without an end, such as react without seconds and with idleSeconds 0, or run_plan with repeat and no times. When a round or a game ends, start the next one yourself. Do not stop to report, and do not ask whether to go on.';
const AGAIN = 'You stopped, but the user has not said stop. Look at the current state and go on, in a way that runs by itself without an end. If it truly cannot go on, use no tool and say why in one sentence.';

module.exports = { lasts, ends, heldBy, still, note, AGAIN };
