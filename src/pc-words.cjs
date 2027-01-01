const { shapeOf, textOf, pictureWork } = require('./shapes.cjs');
const { fileWork } = require('./file-work.cjs');
const { programWords } = require('./program-words.cjs');
const { printerFact, printerWork } = require('./printers.cjs');
const { languageCode } = require('./translate.cjs');
const { showingWords } = require('./watch-words.cjs');
const { HEALTH, CLEAN } = require('./health-words.cjs');
const { mixerWords, mixerFact } = require('./mixer.cjs');
const { powerWords, powerFact, awakeTime } = require('./power.cjs');
const { NETWORK_FACTS, NETWORK_RULES, NETWORK_QUIET, NETWORK_ACTS } = require('./network-words.cjs');
const { installedWords } = require('./installed-words.cjs');
const { displayWork, displayFact } = require('./display-words.cjs');
const { SPAN, CLOCK, DAY, span, moment } = require('./when.cjs');
const { WORDS: STARTING } = require('./startup.cjs');
const { TELLS, CHANGED } = require('./openers.cjs');
const { reckon, digits } = require('./reckon.cjs');
const { textWork } = require('./text-work.cjs');

// Windows 11 has the notifications on another key.
const NEWER = Number(require('node:os').release().split('.')[2]) >= 22000;

// Requests about the PC itself that mean one thing only: its settings, its power, the time, reminders, and searches.
// Every rule covers the whole sentence. A word too many means that something else is wanted, and the AI gets it.
const MY = '(?:the |my |this )?';
const PC = '(?:computer|pc|laptop|machine|system|windows|desktop computer)';
const pc = (target, more) => ({ do: 'pc', target, ...more });
const TENS = { ten: 10, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, half: 50, 'a half': 50, 'a quarter': 25, 'a third': 33, 'three quarters': 75, 'half way': 50, halfway: 50, zero: 0, minimum: 0, min: 0, max: 100, maximum: 100, full: 100, 'a hundred': 100, 'one hundred': 100 };
const LEVEL = `(\\d{1,3}|${Object.keys(TENS).join('|')}) ?(?:%|percent)?`;
const level = (target, said) => { const amount = TENS[said] ?? Number(said); return amount <= 100 && pc(target, { amount }); };
const press = (...keys) => ({ do: 'press', keys });
// What is to be told later. How it is asked for is the same for all of them.
const TELL = '(?:(?:can|could|would) you )?(?:(?:tell|notify|warn|alert|ping|inform) me|let me know|say something|give me a (?:shout|sign|heads ?up)) (?:when(?:ever)?|once|as soon as|if|the moment)';
const later = (until, more) => pc('watch', { until, ...more });
const SETTING = { sound: 'sound', audio: 'sound', display: 'display', 'screen resolution': 'display', resolution: 'display', wallpaper: 'personalization-background', background: 'personalization-background', 'desktop background': 'personalization-background' };

// "What did that person say?" sure: only the sound can be meant. "What did he say?" can also be about a message.
const lasting = (length, unit) => length ? Math.max(3, Math.min(35, Math.round((length === 'half a' ? 0.5 : Number(length)) * (/^m/.test(unit) ? 60 : 1)))) : undefined;
const spokenWords = (sure) => (_, length, unit) => { const seconds = lasting(length || (unit && '1'), unit); return pc('heard', { sure, ...(seconds && { seconds }) }); };
const LAST = '(?: (?:in|for|during|over) the (?:last|past)(?: (\\d{1,3}|half a))? (seconds?|minutes?))?';
const HEARD = [
  [new RegExp(`^(?:please )?(?:start |keep )?(?:listen(?:ing)?|hear) to (?:what(?:.?s| is) (?:playing|said) on )?(?:(?:the|my) (?:sound|audio) (?:of|on|from) )?(?:this|the|my) (?:pc|computer|laptop)(?: from now on)?$`), () => pc('heard', { turn: true })],
  [new RegExp(`^(?:please )?(?:stop|do not|don.?t) (?:listen(?:ing)?|hear(?:ing)?) to (?:(?:the|my) (?:sound|audio) (?:of|on|from) )?(?:this|the|my) (?:pc|computer|laptop)(?: any ?more)?$`), () => pc('heard', { turn: false })],
  [new RegExp(`^(?:sorry |wait |hey )?(?:what (?:did|does|do|has|have|was|were) (?:(?:he|she|they|it|that|this) just (?:say|said|saying)|(?:that|this|the) (?:person|guy|man|woman|lady|girl|boy|kid|dude|speaker|narrator|host|teacher|streamer|voice|announcer|reporter|caller)s? (?:just )?(?:say|said|saying))|what (?:was|were|got|has been) (?:just |they just )?(?:said|being said))(?: just now| right now)?${LAST}$`), spokenWords(true)],
  [new RegExp(`^what (?:did|was|were) (?:he|she|they) (?:say|saying)${LAST}$`), (found, length, unit) => unit && spokenWords(true)(found, length, unit)],
  [new RegExp(`^(?:what (?:did|was|were) (?:he|she|they) (?:say|saying))(?: (just(?: now)?|again))?$`), (_, now) => pc('heard', { sure: /^just/.test(now) })],
];

// "What did he just say in English?", "translate the last 20 seconds", and "translate this call into Spanish". Without a language it is the user's own.
const INTO = '(?: (?:in|into|to) ([\\p{L} ]{3,30}))?';
const PEOPLE = '(?:he|she|they|it|(?:that|this|the) (?:person|guy|man|woman|lady|girl|boy|kid|speaker|narrator|host|teacher|streamer|voice|video))';
const into = (name, make) => { const to = name ? languageCode(name) : 'own'; return to && make(to); };
const TRANSLATED = [
  [new RegExp(`^(?:please |can you |could you )?translate (?:what (?:${PEOPLE} (?:just |has just |.?s just )?(?:said|was saying|were saying)|was (?:just )?said)|(?:the )?last (?:(\\d{1,3}|half a) )?(seconds?|minutes?)|the last (?:bit|part|sentence|thing (?:he|she|they) said))${INTO}$`, 'u'),
    (_, length, unit, name) => into(name, (translate) => { const seconds = lasting(length || (unit && '1'), unit); return pc('heard', { sure: true, translate, ...(seconds && { seconds }) }); })],
  [new RegExp(`^(?:please |can you |could you |start )*(?:translate|translating) (?:(?:this|the|my) (?:call|meeting|video|stream|movie|film|lecture|conversation|podcast|show)|(?:what|everything) (?:they|people|everyone|everybody) (?:say|says|are saying|is saying))${INTO}$`, 'u'), (_, name) => into(name, (to) => pc('translate', { to }))],
  [/^(?:please )?(?:stop|quit|don.?t) translat(?:e|ing)(?: (?:this|the|my) (?:call|meeting|video|stream|movie|film|lecture|conversation|podcast|show))?$/, () => pc('translate', { to: '' })],
  [/^(.{6,120}) (?:in|into|to) ([\p{L} ]{3,30})$/u, (_, question, name) => {
    const translate = languageCode(name), step = translate && match(HEARD, question);
    return step && step.turn === undefined && { ...step, sure: true, translate };
  }],
];

// "Record this call", "record my voice", "stop recording". The screen and other apps are not meant.
const THIS_PC = '(?:this|the|my) (?:pc|computer|laptop|desktop)';
const RECORD = [
  [new RegExp(`^(?:please )?(?:(?:start|begin) (?:a |the |an )?(?:new )?(?:(?:audio|sound|voice) )?recording(?: (?:now|this|audio|sound|(?:this|the) (?:call|meeting|conversation|lecture|stream|song|video|podcast|interview)))?|record (?:this|(?:this|the) (?:call|meeting|conversation|lecture|stream|song|podcast|interview)|audio|everything (?:they|we|people) say))$`), () => pc('record', { act: 'start' })],
  [new RegExp(`^(?:please )?(?:(?:start|begin) recording|record) (?:only |just )?(?:(?:the |my )?(?:sound|audio) (?:of|on|from) ${THIS_PC}|what ${THIS_PC} (?:plays|is playing)|(?:the |my )?(?:${PC}|desktop|system|speaker)(?:.?s)? (?:sound|audio))(?: only)?$`), () => pc('record', { act: 'start', source: 'pc' })],
  [/^(?:please )?(?:(?:(?:start|begin) recording|record) (?:only |just )?(?:my (?:voice|microphone|mic)|me)|(?:(?:start|begin) recording|record|take|make) (?:only |just )?a voice (?:memo|note|recording|message))(?: only)?$/, () => pc('record', { act: 'start', source: 'microphone' })],
  [/^(?:please )?(?:stop|end|finish|save) (?:(?:the|this|my) )?(?:(?:audio|sound|voice) )?recording(?: (?:now|this|(?:this|the) (?:call|meeting|conversation|lecture|stream|song|podcast|interview)))?$|^(?:please )?recording off$/, () => pc('record', { act: 'stop' })],
  [/^(?:open|show(?: me)?|where are) (?:my |the )?(?:(?:audio|sound|voice) )?recordings(?: folder)?$/, () => pc('record', { act: 'folder' })],
];

// “Let’s talk live.” Going live and live streams are something else, and so is the live chat of a website, so the talking has to be named.
const TALK = '(?:live|real[- ]?time) (?:talk(?:ing)?|conversation|chat with (?:me|you)|voice(?: (?:mode|chat|talk|conversation))?|speech|talk mode|conversation mode)|(?:talk|conversation|voice|speech) (?:live|in real[- ]?time)';
const LIVE = [
  [new RegExp(`^(?:please |can you |could you |let.?s )?(?:start|begin|turn on|switch on|enable|activate|open|switch to|go to|use|have|do|try) (?:a |the |your |our |to )?(?:${TALK})(?: mode)?(?: with me)?(?: now)?$|^(?:turn|switch) (?:the |your )?(?:${TALK})(?: mode)? on$|^(?:please |can we |could we |let.?s |i want to |i.?d like to |can i )(?:talk|speak|chat|converse)(?: (?:to|with) (?:you|each other|me))? (?:live|in real[- ]?time)(?: now)?$|^(?:talk|speak|chat) (?:to|with) me (?:live|in real[- ]?time)(?: now)?$`), () => pc('live', { change: 'on' })],
  [new RegExp(`^(?:please |can you |could you |let.?s )?(?:stop|end|finish|quit|leave|exit|close|turn off|switch off|disable|deactivate) (?:the |this |your |our )?(?:${TALK})(?: mode)?(?: now)?$|^(?:turn|switch) (?:the |your )?(?:${TALK})(?: mode)? off$|^(?:please |let.?s )?stop (?:talking|speaking|chatting)(?: (?:to|with) me)? (?:live|in real[- ]?time)$`), () => pc('live', { change: 'off' })],
];

// How much of what is over is meant, and whether only the sound or only the picture: "the last fifteen seconds", "the last 10", "the sound of the last minute".
const PAST_SPAN = new RegExp(String.raw`\b(?:the |my |these )?(?:last|past|previous|final) (${SPAN}|half minute|minute(?: and a half)?|\d{1,3}(?= *$|,))`);
function pastDetails(text) {
  let rest = text.toLowerCase().replace(/[’]/g, "'").replace(/[.!?]+$/, '').replace(/\b(\d+) ?s\b/g, '$1 seconds').replace(/\s+/g, ' ').trim();
  const found = PAST_SPAN.exec(rest), length = found?.[1], seconds = length && Math.round(/^\d+$/.test(length) ? Number(length) : (span(/^minute/.test(length) ? 'a ' + length : length.replace('half minute', 'half a minute')) ?? 0) / 1000);
  if (seconds) rest = rest.replace(found[0], 'the last moments');
  const silent = / (?:without|with no) (?:the |any )?(?:sound|audio)$/, alone = / (?:(?:of|as|in) (?:the |an |my )?(?:sound|audio)(?: (?:only|file|clip|recording))?|(?:only|just) (?:the )?(?:sound|audio)|(?:sound|audio) only)$|\b(?:only |just )?(?:the )?(?:sound|audio) (?:of|from|for|in) (?=the last|what)/;
  const without = silent.test(rest), sound = !without && alone.test(rest);
  rest = rest.replace(silent, '').replace(alone, '').replace(/\s+/g, ' ').trim();
  return { rest, more: { ...(seconds && { seconds }), ...(sound && { sound: true }), ...(without && { silent: true }) } };
}

// "Clip that", "save the last 20 seconds", "what just happened, record that". It is about what is over already, so "record this" is not one of them.
const PAST = "(?:(?:the |my )?(?:last|past|previous|final) (?:(?:few|couple of|couple) )?(?:seconds|minutes|moments?|bit|part)|what (?:just|has just|.?s just) (?:happened|played)|(?:the )?(?:thing|part) that just happened)";
const SCREEN = '(?: (?:of|on|from) (?:(?:my|the|this) )?(?:screen|display|monitor|game|desktop|gameplay|pc|computer))?';
const ASKED = '(?:please |hey |quick |quickly |now |yo |oh |wow |okay |ok |can you |could you |would you |just |only )*';
const KEEP = '(?:keep(?:ing)?|remember(?:ing)?|buffer(?:ing)?)';
const DIARY = '(?:(?:the |my |a |your )?(?:screen|desktop) (?:diary|memory|log|journal)|(?:the |a )?(?:diary|log|journal) of (?:my|the) screen)', DIARY_ALONE = '(?:' + DIARY + '|(?:the )?diary)';
const saveMoments = () => pc('moments', { act: 'save' });
const CLIPS = [
  [new RegExp(`^${ASKED}(?:clip (?:that|it)|record that)(?: (?:please|now|for me|one|moment|play|last (?:bit|part|moment|play)))?(?:,? ?(?:for |but |and )?(?:only |just )?the last moments)?$|^(?:please )?clip (?:this|this moment|this please)$|^${ASKED}(?:save|make|create|take|get|grab) (?:me )?(?:a|that|this|the) (?:video |screen |game )?clip(?: of (?:that|this|it|what just happened|my screen|the screen|the last moments))?$`), saveMoments],
  [new RegExp(`^${ASKED}(?:start |begin |turn on )?${KEEP} (?:always )?(?:my last moments|the last moments (?:from now on|all the time|in memory))(?: of (?:my |the )?screen)?(?: (?:in memory|from now on|all the time))?$|^(?:please )?(?:(?:start|begin|turn on) ${KEEP}|always ${KEEP}) the last moments(?: of (?:my |the )?screen)?(?: (?:in memory|from now on|all the time))?$`), () => pc('moments', { act: 'on' })],
  [/^(?:please )?(?:turn on|enable|switch on|start) (?:the )?(?:(?:screen |game )?clips|(?:screen |game )?clipping|clip mode|(?:instant )?replays?(?: buffer)?)$|^(?:please )?turn (?:the )?(?:clips|clipping|(?:instant )?replays?(?: buffer)?) on$/, () => pc('moments', { act: 'on' })],
  [new RegExp(`^(?:please )?(?:turn off|disable|switch off|stop) (?:the )?(?:(?:screen |game )?clips|(?:screen |game )?clipping|clip mode|(?:instant )?replays?(?: buffer)?)$|^(?:please )?turn (?:the )?(?:clips|clipping|(?:instant )?replays?(?: buffer)?) off$|^(?:please )?(?:stop|quit|do not|don.?t) (?:${KEEP}|captur(?:e|ing)) (?:(?:my |the )?last (?:moments|minute|seconds)(?: of (?:my |the )?screen)?|(?:my |the )?screen)(?: any ?more)?$`), () => pc('moments', { act: 'off' })],
  [new RegExp(`^${ASKED}(?:clip|record|save|keep|capture|grab|get)(?: me)?(?: only| just)?(?: (?:a )?(?:video|clip|recording) of)? ${PAST}${SCREEN}(?: (?:as|to|in) (?:a )?(?:video|clip|file))?(?: (?:please|for me|only))?$`), saveMoments],
  [/^(?:please )?(?:open|show(?: me)?|where are) (?:my |the |all (?:my |the )?)?(?:saved |screen |game |video )?clips(?: folder)?$/, () => pc('moments', { act: 'folder' })],
  [/^(?:please )?(?:open|show(?: me)?|play|watch) (?:my |the |that )(?:(?:last|latest|newest|most recent) )?(?:saved |screen |game |video )?clip(?: again)?$/, () => pc('moments', { act: 'play' })],
];
function clipWords(text) {
  const { rest, more } = pastDetails(text), step = match(CLIPS, rest);
  return step && (step.act === 'save' ? { ...step, ...more } : step.act === 'on' ? { ...step, ...(more.seconds && { seconds: more.seconds }) } : step);
}
// Other words for the same thing were understood as it. How much was meant still counts.
const pastOf = (steps, text) => steps?.map((step) => step.target === 'awake' && step.change === 'on' ? { ...step, ...awakeTime(text) } : step.target === 'moments' && ['save', 'on'].includes(step.act) ? { ...pastDetails(text).more, ...step } : step) ?? steps;

const FACTS = [
  // Before “open Discord and Spotify”, which would open them now.
  ...STARTING,
  ...TELLS,
  ...RECORD,
  ...LIVE,
  ...TRANSLATED,
  ...HEARD,
  ...HEALTH,
  [/^(?:what(?:.?s| is) the (?:current )?time|what time is it|(?:tell|give) me (?:the time|what time it is)|do you (?:know what time it is|have the time))(?: (?:right )?now)?$/, () => pc('time')],
  [/^(?:what (?:month|year) is it|what(?:.?s| is) (?:the date|today.?s date|the date today|today)|what day (?:is it|is today|is it today|of the week is it)|what(?:.s| is) the day(?: today)?|(?:tell|give) me (?:the|today.?s) date)$/, () => pc('date')],
  [new RegExp(`^(?:how much battery (?:do i have|is left|have i got)(?: left)?|what(?:.s| is) (?:my |the )?battery(?: (?:level|percentage|at|life))?|(?:how(?:.s| is) )?${MY}battery(?: (?:level|doing))|is ${MY}(?:${PC} )?(?:charging|plugged in))$`), () => pc('battery')],
  [new RegExp(`^(?:how much (?:(?:free|disk|storage|hard drive) )*(?:space|storage) (?:do i have|is left|is free|have i got)(?: left)?(?: on ${MY}${PC})?)$`), () => pc('space')],
  [/^(?:what(?:.s| is) (?:on|in) my clipboard|(?:read|show)(?: me)? (?:my |the )?clipboard|what did i (?:just )?copy)$/, () => pc('clipboard')],
  [/^what (?:did|have) i (?:copy|copied) (?:before(?: that| this)?|earlier)$|^what (?:were|are) the last (?:few )?things i copied$/, () => pc('copies')],
  [/^(?:what(?:.?s| is)|what do i have) on (?:my |the )?(?:calendar|schedule|agenda)(?: for)?(?: (today|tomorrow|this week))?$|^(?:what|which) (?:meetings|appointments|events) do i have(?: (today|tomorrow|this week))?$|^do i have (?:any )?(?:meetings|appointments|events)(?: (today|tomorrow|this week))?$|^what(?:.?s| is) my (?:schedule|agenda)(?: (?:for )?(today|tomorrow|this week))?$/,
    (_, a, b, c, d) => pc('calendar', { text: (a ?? b ?? c ?? d ?? 'today').replace('this ', '') })],
  [/^(?:do i have|are there) (?:any )?(?:new|unread) (?:e-?mails?|mail)$|^(?:check|summari[sz]e) (?:my )?(?:new |unread |latest )?(?:e-?mails?|mail|inbox)$|^what(?:.?s| is) (?:new )?in my inbox$|^how many (?:new|unread) e-?mails do i have$/, () => pc('mail')],
  [/^(?:what|which) (?:timers?|alarms?|reminders?|timers and reminders) (?:do i have|are (?:set|on|running))(?: set)?$|^(?:list|show|read)(?: me)? (?:all )?(?:my |the )?(?:timers?|alarms?|reminders?)$|^how (?:much time|long) (?:is )?(?:left|remaining)?(?: ?(?:is left)?)(?: on (?:the |my )?timer)$/, () => pc('reminders')],
  [/^(?:what(?:.?s| is) (?:the|my) (?:current )?volume(?: (?:at|level|set to|now))?|how (?:loud|high) is (?:it|(?:the|my) volume)(?: set)?)$/, () => pc('volume')],
  [/^(?:am i|is my (?:mic|mike|microphone)|is the (?:mic|microphone)) (?:still |currently )?(?:muted|unmuted|on mute|on|off|live)(?: (?:right )?now)?$|^(?:can|could) (?:they|people|others|anyone|anybody) hear me(?: (?:right )?now)?$/, (said) => /^is /.test(said) && /\bmuted\b/.test(said) ? undefined : pc('mic state')],
  [/^what (?:song|track|music) is (?:this|playing|that)(?: (?:right )?now)?$|^what(?:.?s| is) (?:this song|playing(?: (?:right )?now)?|the name of (?:this|the) song)$/, () => pc('song')],
  [new RegExp(`^how much (?:ram|memory) (?:do i have|does ${MY}${PC} have|is free|is left)$`), () => pc('memory')],
  [new RegExp(`^(?:what|which) (?:cpu|processor) (?:do i have|does ${MY}${PC} have|is in ${MY}${PC})$`), () => pc('processor')],
  [new RegExp(`^what(?:.?s| is) ${MY}${PC}(?:.?s)? name$|^what(?:.?s| is) the name of ${MY}${PC}$`), () => pc('name')],
  [new RegExp(`^(?:what(?:.?s| is) (?:slowing (?:down )?${MY}${PC}(?: down)?|making ${MY}${PC} (?:so )?(?:slow|laggy|loud|hot)|(?:using|taking(?: up)?|eating(?: up)?|hogging) (?:all |so much |up )*(?:of )?${MY}(?:cpu|processor|ram|memory))|why is ${MY}${PC} (?:so |being )*(?:slow|laggy|loud|hot)(?: (?:right )?now)?|(?:what|which) (?:apps?|programs?) (?:use|uses|is using|are using) the most (?:cpu|processor|ram|memory))$`), () => pc('busy')],
  [new RegExp(`^(?:what(?:.?s| is) ${MY}(?:${PC}(?:.?s)? )?(?:local )?ip(?: address)?|am i (?:connected to (?:the |a )?(?:internet|network|wi-?fi)|on (?:wi-?fi|ethernet|cable))|is ${MY}${PC} (?:connected|online)(?: to (?:the |a )?(?:internet|network))?)$`), () => pc('network')],
  [new RegExp(`^(?:(?:what|which) (?:apps?|programs?) (?:start|starts|open|opens|run|runs|launch|launches) (?:with windows|(?:at|on) (?:startup|start|boot)|when ${MY}${PC} starts|automatically)|(?:show|list)(?: me)? (?:my |the )?(?:startup|autostart) (?:apps?|programs?))$`), () => pc('startup')],
  ...NETWORK_FACTS,
  [new RegExp(`^how long has ${MY}${PC} been (?:on|running|up)$`), () => pc('uptime')],
  [/^what are you (?:still )?(?:watching|waiting|looking out|keeping an eye on|monitoring)(?: for)?(?: (?:right now|now|at the moment))?$|^are you (?:still )?(?:watching|monitoring|looking out)(?: for)? (?:something|anything)(?: (?:right now|now|at the moment))?$/, () => pc('diary', { act: 'list' })],
];

const TAKE = '(?:take|grab|get|make|snap|do)(?: me)? (?:a |another )?(?:quick |new |full )?', SHOT = '(?:screen ?shot|screen ?cap(?:ture)?|screen ?grab|print ?screen)';
const RULES = [
  ...CHANGED,
  [/^(?:close|kill|end|quit|force (?:close|quit)) (?:the |that |this )?(?:frozen|stuck|hung|hanging|unresponsive|crashed) (?:app|program|window|game)$|^(?:close|kill|end|quit|force (?:close|quit)) (?:the |whatever |what |the (?:app|program|window|game) )(?:that )?(?:is(?: not|n.?t) responding|is (?:frozen|stuck|hanging)|(?:froze|hangs))$|^(?:the |an |my )?(?:app|program|window|game) (?:is frozen|froze|is(?: not|n.?t) responding|is hanging)$/, () => pc('frozen')],
  // Said as they are meant: the keys for these only switch to the other state.
  [new RegExp(`^(un)?mute(?: (?:it|this|that|everything|${MY}(?:sound|volume|audio|speakers?|${PC})))?$|^(?:turn|switch) (?:the |my )?(?:sound|audio) (?:back )?(on|off)$|^(?:turn|switch) (?:back )?(on|off) (?:the |my )?(?:sound|audio)$|^(?:the )?sound (on|off)$`), (_, un, a, b, c) => pc('mute', { change: un || [a, b, c].includes('on') ? 'off' : 'on' })],
  [/^(un)?mute (?:my |the )?(?:mic|microphone)$|^(?:turn|switch) (on|off) (?:my |the )?(?:mic|microphone)$|^(?:turn|switch) (?:my |the )?(?:mic|microphone) (?:back )?(on|off)$/, (_, un, a, b) => pc('microphone', { change: un || (a ?? b) === 'on' ? 'on' : 'off' })],
  [/^(?:pause|stop)(?: the| my| this)? (?:music|songs?|video|track|media|movie|podcast|playback)$|^pause(?: (?:it|this|that))?$/, () => pc('pause')],
  [/^(?:play|resume|unpause|continue)(?: the| my| this)? (?:music|song|video|track|media|movie|podcast|playback)$|^(?:play|unpause)(?: (?:it|this|that))?$|^keep playing$|^play some music$/, () => pc('play')],
  [new RegExp(`^(?:set|turn|put|drop|lower|bring|raise|take|change) ${MY}(?:volume|sound) (?:up |down )?(?:to|at) ${LEVEL}$|^(?:the )?(?:volume|sound) (?:to |at )?${LEVEL}$|^${LEVEL} volume$`), (_, a, b, c) => level('volume', a ?? b ?? c)],
  [new RegExp(`^(?:turn|crank) (?:it|that|${MY}(?:music|volume|sound)) all the way (up|down)$|^(?:the )?volume all the way (up|down)$`), (_, a, b) => pc('volume', { amount: (a ?? b) === 'up' ? 100 : 0 })],
  [new RegExp(`^(raise|increase|lower|decrease|reduce) ${MY}(volume|sound|(?:screen )?brightness)(?: (a (?:bit|little|little bit)|slightly)| (a lot))?$`), (_, verb, what, little, lot) => {
    const up = /raise|increase/.test(verb);
    return /bright/.test(what) ? pc('brightness', { change: up ? 'up' : 'down', amount: little ? 10 : lot ? 40 : 20 }) : { ...press(up ? 'VolumeUp' : 'VolumeDown'), count: little ? 2 : lot ? 15 : 5 };
  }],
  [new RegExp(`^(?:please )?(?:(?:turn|switch) on|enable|activate|start|begin|keep|resume) ${DIARY}$|^${DIARY_ALONE} on$|^(?:please )?(?:turn|switch) (?:on ${DIARY_ALONE}|${DIARY_ALONE} (?:back )?on)$`), () => pc('diary', { act: 'on' })],
  [new RegExp(`^(?:please )?(?:(?:turn|switch) off|disable|deactivate|stop|end|delete|clear|forget|wipe|erase) ${DIARY}$|^${DIARY_ALONE} off$|^(?:please )?(?:(?:turn|switch) off ${DIARY_ALONE}|(?:turn|switch) ${DIARY_ALONE} off)$`), () => pc('diary', { act: 'off' })],
  [/^(?:please )?(?:you can )?(?:stop|quit) (?:watching|looking out|monitoring)(?: (?:for )?(?:it|that|this|everything|anything|the screen|my screen))?(?: (?:now|any ?more))?$/, () => pc('diary', { act: 'stop' })],
  [new RegExp(`^${TELL} (?:all )?${MY}downloads? (?:(?:is|are|has|have)(?: all)? (?:done|finished|complete|ready|completed|over|through)|finish(?:es)?|completes?)$`), () => pc('watch')],
  [new RegExp(`^${TELL} ${MY}battery (is|gets|goes|drops|falls|reaches|hits|has|charges|sinks)(?: charged| down| up)?(?: (to|at|under|below|less than|over|above|more than))?(?: about)? ${LEVEL}(?: (?:charged|full|left|or (less|lower|more|higher)))?$`), (_, verb, where, amount, or) => {
    const wanted = TENS[amount] ?? Number(amount), down = /under|below|less|lower/.test((where ?? '') + (or ?? '')) || /drops|falls|sinks/.test(verb), up = /over|above|more|higher/.test((where ?? '') + (or ?? '')) || verb === 'charges';
    // Many batteries stop a little below 100.
    return wanted > 0 && wanted <= 100 && later(wanted > 98 ? 'battery_over' : down ? 'battery_under' : up ? 'battery_over' : 'battery', { amount: Math.min(98, wanted) });
  }],
  [new RegExp(`^${TELL} ${MY}battery (?:is|gets|runs)(?: too| very| really)? (?:low|empty|almost empty)$`), () => later('battery_under', { amount: 20 })],
  [new RegExp(`^${TELL} ${MY}(?:${PC}|charger) is (plugged in|unplugged)$`), (_, how) => later(how === 'unplugged' ? 'unplugged' : 'plugged_in')],
  // Without the word app, “the shop opens” would be one. Installed apps are found by their name, see meaning.cjs.
  [new RegExp(`^${TELL} the (?:app|program) (\\S.{1,39}?) (starts|opens|closes|ends)$`), (_, text, how) => later(/^[so]/.test(how) ? 'app_starts' : 'app_ends', { text })],
  [/^paste (?:what|the (?:thing|text|one)) (?:i )?(?:had )?(?:copied )?before(?: (?:that|this|the last one|this one))?$|^paste (?:the |my )?previous (?:copy|clipboard(?: item)?|text)$|^paste (?:the )?(second|third|fourth|fifth)(?: to)? last (?:thing|text|copy)(?: (?:that )?i copied)?$/, (_, which) => pc('earlier', { amount: which ? ['second', 'third', 'fourth', 'fifth'].indexOf(which) + 1 : 1 })],
  // Folders and drives that every PC has
  [/^(?:open|show(?: me)?|go to|take me to|pull up|bring up) (?:the |my )?(downloads|documents|pictures|videos|screenshots)(?: folder)?$|^(?:open|show(?: me)?|go to) (?:the |my )?(music|desktop) folder$|^where are my (downloads|documents|pictures|videos|screenshots)$/, (_, a, b, c) => pc('folder', { text: a ?? b ?? c })],
  [/^(?:open|show(?: me)?|go to) (?:the |my )?(?:([a-z]) drive|drive ([a-z]))$/, (_, a, b) => pc('folder', { text: (a ?? b) + ':' })],
  // Parts of Windows with a key of their own
  [/^(?:(?:open|show|bring up|pull up)(?: me)? )?(?:the |my )?start menu$|^press (?:the )?windows(?: key| button)?$/, () => press('LWin')],
  [/^(?:open|show(?: me)?|bring up|pull up) (?:the |my )?(?:notifications|notification cent(?:er|re)|action cent(?:er|re))$/, () => press('LWin', NEWER ? 'N' : 'A')],
  [/^(?:open|show(?: me)?|bring up) (?:the )?emojis?(?: (?:picker|keyboard|menu|panel))?$/, () => press('LWin', 'OemPeriod')],
  [/^(?:open|show(?: me)?|bring up) (?:the |my )?clipboard history$/, () => press('LWin', 'V')],
  [/^open (?:the )?run (?:box|dialog|window|command)$/, () => press('LWin', 'R')],
  [/^(?:go to|take me to|back to|go back to|take me back to) (?:the |my )desktop$/, () => press('LWin', 'D')],
  [/^(?:make|create|open|add) (?:a |another )?(?:new )?virtual desktop$/, () => press('LWin', 'ControlKey', 'D')],
  [/^(?:go to |switch to )?(?:the )?(next|previous) (?:virtual )?desktop$/, (_, way) => press('LWin', 'ControlKey', way === 'next' ? 'Right' : 'Left')],
  // Only while a browser is in front
  [/^(?:open|start|make) (?:a |an |another )?(?:new )?(?:incognito|private|inprivate)(?: (?:window|tab|browser))?$/, () => ({ ...press('ControlKey', 'ShiftKey', 'N'), browser: true })],
  [/^(?:do a )?hard (?:refresh|reload)$/, () => ({ ...press('ControlKey', 'F5'), browser: true })],
  [/^(?:go to|click|select|focus) (?:on )?(?:the )?(?:address|url) bar$/, () => ({ ...press('ControlKey', 'L'), browser: true })],
  [/^copy (?:the |this )?(?:url|page address|web address|page link|link (?:to|of) this page)$/, () => [{ ...press('ControlKey', 'L'), browser: true }, press('ControlKey', 'C'), press('Escape')]],
  [/^(?:open|show(?: me)?) (?:my |the )?(?:browser |browsing |chrome |edge |firefox )?history$/, () => ({ ...press('ControlKey', 'H'), browser: true })],
  [/^zoom (?:to |at )?100 ?(?:%|percent)?$|^reset (?:the )?zoom$/, () => press('ControlKey', 'D0')],
  [/^go up (?:a|one) (?:folder|level)$|^go to the (?:parent folder|folder above)$/, () => ({ ...press('Menu', 'Up'), files: true })],
  // The whole screen at once, one window, or a part that the user marks in the tool of Windows
  [new RegExp(`^(?:${TAKE})?${SHOT} (?:of )?(?:all|both|every)(?: of)?(?: (?:the|my))? ?(?:screens?|monitors?|displays?)$`), () => pc('screenshot', { text: 'all' })],
  [new RegExp(`^(?:${TAKE})?${SHOT} (?:of )?(?:just |only )?(?:this|the|my)(?: (?:current|active|open|front))? (?:window|app|program|page|tab)(?: only)?$`), () => pc('screenshot', { text: 'window' })],
  [new RegExp(`^(?:${TAKE})?${SHOT}(?: (?:of )?(?:this|that|it|everything|(?:my|the|this)(?: (?:whole|entire|full))? (?:screen|monitor|display|desktop)))?(?: (?:right )?now)?$|^take a picture of (?:my|the|this) screen$`), () => pc('screenshot')],
  [new RegExp(`^(?:open |start |use )?(?:the )?snipping tool$|^snip(?: (?:this|it|that|(?:my|the) screen))?$|^(?:take |make )?(?:a )?snip$|^(?:${TAKE})?${SHOT} (?:of )?(?:(?:just |only )?(?:a )?part|an area|a (?:region|section|piece))(?: of (?:my|the|this) screen)?$`), () => press('LWin', 'ShiftKey', 'S')],
  [/^(?:go to |play )?the next song$|^skip (?:this|the|to the next) (?:song|track)$/, () => press('MediaNextTrack')],
  [/^go back (?:a|one) (?:song|track)$/, () => press('MediaPreviousTrack')],
  [/^change (?:the |my )?(sound|audio|display|screen resolution|resolution|wallpaper|(?:desktop )?background)(?: settings)?$/, (_, what) => pc('settings', { text: SETTING[what] })],
  ...CLEAN,
  [/^check for windows updates$/, () => pc('settings', { text: 'windowsupdate' })],

  [new RegExp(`^lock (?:${MY}(?:${PC}|screen)|it up)$`), () => pc('lock')],
  [new RegExp(`^(?:put ${MY}${PC} (?:to sleep|in sleep mode|into sleep mode)|sleep ${MY}${PC}|make ${MY}${PC} (?:go to )?sleep)$`), () => pc('sleep')],
  [new RegExp(`^(?:restart|reboot) (?:the |my |this )?${PC}$`), () => pc('restart')],
  [new RegExp(`^(?:shut ?down (?:the |my |this )?${PC}|shut (?:the |my |this )?${PC} (?:down|off)|(?:turn|power) off (?:the |my |this )?${PC}|(?:turn|power) (?:the |my |this )?${PC} off)$`), () => pc('shutdown')],
  [new RegExp(`^(?:sign|log) (?:me )?(?:out|off)(?: of (?:windows|(?:the |my |this )?${PC}))$`), () => pc('signout')],
  [/^(?:empty|clear(?: out)?) (?:the |my )?(?:recycle bin|recycling bin|trash(?: can| bin)?)$/, () => pc('empty')],
  // The look of Windows
  [new RegExp(`^(?:(?:turn on|enable|switch to|use|go to|activate|put (?:it|${MY}${PC}|windows) (?:in|on|into)) )(dark|light) (?:mode|theme)$|^turn (dark|light) mode on$`), (_, a, b) => pc((a ?? b) + ' mode')],
  [/^(?:turn off|disable) (dark|light) (?:mode|theme)$|^turn (dark|light) mode off$/, (_, a, b) => pc((a ?? b) === 'dark' ? 'light mode' : 'dark mode')],
  [new RegExp(`^(?:set|turn|put) ${MY}(?:screen )?brightness (?:up |down )?(?:to|at) ${LEVEL}$|^(?:screen )?brightness (?:to |at )?${LEVEL}$`), (_, a, b) => level('brightness', a ?? b)],
  [new RegExp(`^(?:turn (?:(up|down) ${MY}(?:screen )?brightness|${MY}(?:screen )?brightness (up|down))|(?:screen )?brightness (up|down)|(?:make|turn) ${MY}(?:screen|monitor|display) (?:up )?(brighter|darker|dimmer)|(dim|brighten) ${MY}(?:screen|monitor|display))(?: (a (?:bit|little|little bit)|slightly)| (a lot|way up|way down))?$`),
    (_, a, b, c, d, e, little, lot) => pc('brightness', { change: /up|brighter|brighten/.test(a ?? b ?? c ?? d ?? e) ? 'up' : 'down', amount: little ? 10 : lot ? 40 : 20 })],
  [new RegExp(`^(?:turn|put|set) ${MY}(?:screen )?brightness all the way (up|down)$|^(full|max|maximum) brightness$`), (_, way) => pc('brightness', { amount: way === 'down' ? 0 : 100 })],
  ...NETWORK_RULES,
  // Radios and speakers
  [new RegExp(`^(?:turn|switch) (on|off) ${MY}(wi-?fi|bluetooth)$|^(?:turn|switch) ${MY}(wi-?fi|bluetooth) (?:back )?(on|off)$|^(enable|disable) ${MY}(wi-?fi|bluetooth)$`), (_, a, b, c, d, e, f) =>
    pc((b ?? c ?? f).replace('-', '') === 'wifi' ? 'wifi' : 'bluetooth', { change: (a ?? d ?? (e === 'enable' ? 'on' : 'off')) })],
  [/^(?:switch|change|set) (?:the |my )?(?:sound|audio|speakers?|output|sound output|audio output) (?:over )?to (?:the |my )?(?!(?:\d|high|low|loud|quiet|max|min|full|half|mute|zero|off|on)\w*\b)(.{2,40})$|^play (?:the |my )?(?:sound|audio) (?:through|over) (?:the |my )?(.{2,40})$|^(?:switch|change) to (?:the |my )?(headphones?|headset|speakers?|earbuds?|airpods?)$|^use (?:the |my )?(headphones?|headset|speakers?|earbuds?|airpods?)$/,
    (_, a, b, c, d) => pc('speakers', { text: a ?? b ?? c ?? d })],
  [/^(?:clear|empty|wipe|erase) (?:the |my )?clipboard$/, () => pc('clear clipboard')],
  [/^(?:copy|grab) (?:the |this )?(?:whole|entire|full) (?:page|text|document|thing|article)$|^copy (?:everything|all of (?:it|this)|all the text)(?: on (?:the|this) page)?$/, () => [press('ControlKey', 'A'), press('ControlKey', 'C')]],
  [/^(?:skip|jump|go) (?:ahead |forward )?(two|three|four|five|[2-9]) (?:songs?|tracks?)(?: ahead| forward)?$/, (_, count) => ({ ...press('MediaNextTrack'), count: { two: 2, three: 3, four: 4, five: 5 }[count] ?? Number(count) })],
  [/^open (?:the |my )?(?:latest|last|newest|most recent) (pdf|picture|image|photo|video|document|song|zip)(?: file)? (?:that )?i (?:just |last )?(?:downloaded|got)$/, (_, kind) => pc('download', { text: kind })],
  [/^(?:open|show(?: me)?|pull up|bring up|let me see) (?:the |my )?(?:latest|last|newest|most recent) (screen ?shot|screen grab)(?: (?:that )?i took)?$/, () => pc('download', { text: 'screenshot' })],
  [/^(?:open (?:up )?|show me )?(?:youtube (?:and )?search (?:for )?|youtube and (?:search|look) for )(.{2,100})$/, (_, words) => ({ do: 'open_site', target: SITES.youtube + encodeURIComponent(words) })],
  [/^is (?!(?:it|this|that|the|my|a|an|he|she|there|anything|anyone|someone|everything|something)\b)([\w.+-]+(?: [\w.+-]+){0,2}) (?:still |currently )?running(?: (?:right )?now)?$/, (_, name) => pc('running', { text: name })],
  [/^(?:use|switch to|change to|go back to) (?:the |my )?(speakers?|headphones?|headset|ear ?buds|ear ?phones)(?: instead| again| now)?$/, (_, name) => pc('speakers', { text: name })],
  [/^open (?:the |my )?(?:latest|last|newest|most recent) download(?:ed file)?$|^open (?:the )?(?:last )?(?:file|thing) i (?:just |last )?downloaded(?: last)?$|^open what i (?:just |last )?downloaded$/, () => pc('download')],
  [/^(?:cancel|stop|delete|remove|clear|turn off) (?:(all)(?: (?:of )?(?:the|my))?|the|my|that|this) (timers?|alarms?|reminders?)$/, (_, all, kind) => pc('cancel', { text: kind.replace(/s$/, ''), ...((all || /s$/.test(kind)) && { every: true }) })],
];

// Pages of Windows Settings, by the names people use for them.
const PAGES = { bluetooth: 'bluetooth', display: 'display', screen: 'display', monitor: 'display', sound: 'sound', audio: 'sound', volume: 'apps-volume', wifi: 'network-wifi', 'wi-fi': 'network-wifi', network: 'network', internet: 'network', vpn: 'network-vpn',
  mouse: 'mousetouchpad', touchpad: 'devices-touchpad', keyboard: 'typing', printer: 'printers', power: 'powersleep', sleep: 'powersleep', battery: 'batterysaver', storage: 'storagesense', notification: 'notifications', update: 'windowsupdate', 'windows update': 'windowsupdate',
  background: 'personalization-background', wallpaper: 'personalization-background', 'lock screen': 'lockscreen', taskbar: 'taskbar', theme: 'themes', color: 'colors', font: 'fonts', 'default app': 'defaultapps', app: 'appsfeatures', startup: 'startupapps', 'startup app': 'startupapps',
  microphone: 'privacy-microphone', camera: 'privacy-webcam', location: 'privacy-location', privacy: 'privacy', language: 'regionlanguage', region: 'regionformatting', 'date and time': 'dateandtime', time: 'dateandtime', 'night light': 'nightlight', accessibility: 'easeofaccess', game: 'gaming-gamebar', 'game mode': 'gaming-gamemode' };

// Sites that people name when they search, with the address their own search box uses.
const SITES = { youtube: 'https://www.youtube.com/results?search_query=', wikipedia: 'https://en.wikipedia.org/w/index.php?search=', reddit: 'https://www.reddit.com/search/?q=', amazon: 'https://www.amazon.com/s?k=', ebay: 'https://www.ebay.com/sch/i.html?_nkw=',
  google: 'https://www.google.com/search?q=', bing: 'https://www.bing.com/search?q=', duckduckgo: 'https://duckduckgo.com/?q=', github: 'https://github.com/search?q=', 'google maps': 'https://www.google.com/maps/search/', 'google images': 'https://www.google.com/search?udm=2&q=', twitch: 'https://www.twitch.tv/search?term=' };
const NAMED = Object.keys(SITES).sort((a, b) => b.length - a.length).join('|');
// Words that ask for a choice, an answer, or something of the user's own. Opening a page of results would not be enough.
const JUDGE = /\b(?:best|better|cheap(?:est)?|good|great|top|nice|compare|versus|vs|which|what|who|why|how|when|where|should|under|less than|more than|between|and (?:tell|show|give|find|open|send|save|write|make|buy|order|add|click|play|pick|see|check|then)|then|for me to|me|my|our|this|that|these|it|him|her|them|if|instead)\b|\$/i;
// Things that are on the PC or in an app, not on the web.
const OWN = /\b(?:files?|folders?|documents?|docs?|pictures?|photos?|e-?mails?|messages?|chats?|spreadsheets?|downloads?|notes?|contacts?|settings?|apps?|tabs?|windows?|channels?|servers?|friends?|playlists?|songs?|error|bugs?|virus(?:es)?|invoices?|meetings?|recycle bin|function|class|variable|yesterday|today.?s|bookmarks?|history|order)\b|\.[a-z]{2,4}$/i;

// "Search for tacos". Where it belongs is decided by what is in front when it runs.
function search(text) {
  const named = new RegExp(String.raw`^(?:search|look)(?: on| in)? (${NAMED}) for (.+)$`, 'i').exec(text) ?? null;
  const last = !named && (new RegExp(String.raw`^(?:search(?: for)?|find|look for|look up) (.+?) on (${NAMED})$`, 'i').exec(text) ?? null);
  const [site, words] = named ? [named[1], named[2]] : last ? [last[2], last[1]] : [null, /^search for (.+)$/i.exec(text)?.[1]];
  if (!words || /[.,;]\s*(?:no|wait|actually|sorry|i mean)\b|\b(?:no wait|never ?mind)\b/i.test(words) || /\bonline$/i.test(words) || JUDGE.test(words) || words.split(/\s+/).length > 7) return undefined;
  if (site) return { do: 'open_site', target: SITES[site.toLowerCase()] + encodeURIComponent(words) };
  return OWN.test(words) || /\s(?:in|on|at|with|using|from)\s/i.test(words) ? undefined : pc('search', { text: words });
}

// Arithmetic with plain numbers. Anything with words in it is for the AI.
function sum(text) {
  const whole = digits(text.toLowerCase()), said = whole.replace(/^(?:what(?:.s| is)|how much is|calculate|work out)\s+/, '');
  if (said === whole && !/^[\d(]/.test(said)) return undefined;
  const plain = said.replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/(\d+(?:\.\d+)?)\s*(?:%|percent) of\s*(\d+(?:\.\d+)?)/g, '(($1/100)*$2)').replace(/\bhalf of\s*(\d+(?:\.\d+)?)/g, '(0.5*$1)')
    .replace(/\bdivided by\b|\bover\b|÷/g, '/').replace(/\b(?:multiplied by|times)\b|×|(?<=\d)\s*x\s*(?=\d)/g, '*').replace(/\bplus\b/g, '+').replace(/\bminus\b/g, '-').replace(/\bsquared\b/g, '^2').replace(/\s+/g, '');
  if (!/^[\d.+\-*/()^]+$/.test(plain) || !/\d[)]?[+\-*/^]/.test(plain) || plain.length > 80) return undefined;
  // Phone numbers, and a blood pressure
  if (/^\(?\d{3}\)?[\s-]+\d{3}[\s-]+\d{4}$/.test(said) || said === whole && /\bover\b/.test(said)) return undefined;
  // 9-11 and 24/7 are names or dates.
  if (said === whole && !/\s/.test(text.trim()) || /^\d+(?:[-/]\d+)+$/.test(said) || /^\d{1,2} ?\/ ?\d{1,2} ?\/ ?\d{2,4}$/.test(said)) return undefined;
  return pc('sum', { text: plain });
}

const REMIND = String.raw`(?:remind me|give me a reminder|set (?:me )?a reminder)`;
// Another condition, or a rhythm, needs more than a clock.
const MORE = /\b(?:every|each|daily|weekly|monthly|unless|until|whenever|when|once|after|before|if|except|again|and (?:then|again)|also)\b/i;
// Dates, rhythms, corrections, and second requests that the rules for a time do not cover
const BEYOND = new RegExp(String.raw`\b(?:january|february|april|june|july|august|september|october|november|december|(?:on|in|of) (?:march|may)|weekdays?|weekends?|(?:mon|tues|wednes|thurs|fri|satur|sun)days|next (?:week|month|year|${'mon|tues|wednes|thurs|fri|satur|sun'.split('|').map((day) => day + 'day').join('|')})|(?:week|day|month)s? (?:from|after)|\d{1,2}(?:st|nd|rd|th)|on the \w+|no wait|actually|never ?mind|make (?:it|that)|scratch that|then|timer|alarm)\b|\b(?:and|or|from|next)$|^\d{1,2} to\b|[.!?;]\s`, 'i');
const WHEN = String.raw`(?:in ${SPAN}|(?:${DAY},? )?at ${CLOCK}(?:,? ${DAY})?)`;

function time(said, now, early) {
  const text = said.trim().replace(/,/g, '');
  const after = new RegExp(`^(?:in |for )?(${SPAN})$`, 'i').exec(text);
  if (after) { const length = span(after[1].replace(/\s+/g, ' ')); return length && { when: now + length, length }; }
  const point = new RegExp(`^(?:(${DAY}) )?(?:at |for )?(${CLOCK})(?: (${DAY}))?$`, 'i').exec(text);
  if (!point || point[1] && point[3]) return null;
  const when = moment(point[2], point[1] ?? point[3], now, early);
  return when && { when };
}

// null: it is about a reminder, but only the AI can tell when. undefined: it is about something else.
function reminder(text, now = Date.now()) {
  const said = text.trim().replace(/[.!?]+$/, '');
  let match = new RegExp(`^(?:(set|start|make|create|give me|put on) (?:me )?(?:a |an |the |another )?)?(?:timer|countdown)(?: (?:for|of))? (${SPAN})(?: (?:for|called|named) (?:the |my )?(.{2,60}))?$`, 'i').exec(said) ??
    new RegExp(`^(?:(set|start|make|create|give me|put on) (?:me )?(?:a |an |another )?)?(${SPAN}) (?:timer|countdown)(?: (?:for|called|named) (?:the |my )?(.{2,60}))?$`, 'i').exec(said);
  if (match) {
    // "Make a 5 minute timer for my website" is work on a website.
    const [, verb = '', length, about = ''] = match, found = time(length, now);
    return found && !(about && /make|create/i.test(verb)) && !MORE.test(about) && !BEYOND.test(about) && !/\bin\b/i.test(about) ? pc('remind', { ...found, kind: 'timer', text: about }) : null;
  }
  match = new RegExp(`^(?:(?:set|make|create|start) (?:me )?(?:a |an |the |another |my )?(?:alarm|wake-?up call)(?: for)?|wake me(?: up)?|alarm(?: for)?) ((?:in |at |for )?.+)$`, 'i').exec(said);
  if (match) {
    const found = time(match[1], now, true);
    return found ? pc('remind', { ...found, kind: 'alarm', text: '' }) : null;
  }
  if (!new RegExp(`^${REMIND}\\b`, 'i').test(said)) return undefined;
  match = new RegExp(`^${REMIND},? (${WHEN}),? (to|about|that) (.+)$`, 'i').exec(said) ?? null;
  const [when, words] = match ? [match[1], match[3]] : (() => { const back = new RegExp(`^${REMIND} to (.+?),? (${WHEN})$`, 'i').exec(said); return back ? [back[2], back[1]] : []; })();
  // "To be at the dentist at 4" names when that is, not when to say so.
  if (!words || MORE.test(words) || BEYOND.test(words) || !match && /^be\b/i.test(words) || new RegExp(String.raw`\b(?:at ${CLOCK}|in ${SPAN}|tomorrow|tonight)$`, 'i').test(words)) return null;
  const found = time(when, now);
  return found ? pc('remind', { ...found, kind: 'reminder', text: words.trim().slice(0, 300), ...(match && !/^to$/i.test(match[2]) && { join: match[2].toLowerCase() }) }) : null;
}

const match = (rules, text) => {
  const small = text.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();
  for (const [pattern, make] of rules) {
    const found = pattern.exec(small);
    const made = found && make(...found);
    if (made) return made;
  }
  return undefined;
};

// A question that this PC knows the answer to.
const fact = (text) => { const plain = text.trim().replace(/[.!?]+$/, ''); const app = installedWords(plain); return showingWords(text) ?? clipWords(plain) ?? match(FACTS, plain) ?? programWords(plain) ?? mixerFact(plain) ?? powerFact(plain) ?? displayFact(plain) ?? printerFact(plain) ?? (['installed', 'app sizes', 'updates'].includes(app?.target) ? app : undefined) ?? sum(plain) ?? (reckon(plain) ? pc('answer', { text: plain }) : undefined); };

// "Play Thriller by Michael Jackson". Without "by", "song", or the name of a player it could be a game or something of the user's.
const NOT_NAMED = /^(?:some|any|something|anything|it|this|that|these|those|one|another|more)\b|\b(?:my|best|good|favou?rite|new(?:est)?|latest|like|similar|next|last|again|random|top|or|then|game|and (?:then|turn|open|make|set))\b/i;
function music(text) {
  const match = /^(?:play|put on) (?:(?:the |a )?(song|track|album|playlist|artist|music video|video) )?(?:called |named )?(.{2,80}?)(?: on (youtube|spotify))?$/i.exec(text);
  if (!match) return undefined;
  const [, kind, words, on] = match, by = /\S by (?!(?:my|your|him|her|it|the)(?:self)?\b|ear\b|heart\b|accident\b|mistake\b|default\b)\S/i.test(words);
  if (!kind && !by && !on || NOT_NAMED.test(words) || /\b(?:on|in|with|from) (?:the |my )?(?:\w+ )?(?:tv|phone|speakers?|chrome|discord|spotify|youtube|vlc)$/i.test(words) || words.split(/\s+/).length > 12) return undefined;
  return pc('music', { text: words.replace(/^["“]|["”]$/g, ''), ...((on || /video/i.test(kind ?? '')) && { app: on?.toLowerCase() ?? 'youtube' }) });
}

function pcWords(text) {
  const files = fileWork(text), shape = shapeOf(text);
  if (shape) return pc('shape', shape);
  const picture = pictureWork(text);
  if (picture) return pc('picture', picture);
  const work = files ? null : textWork(text);
  const found = files ? pc('files', { work: files }) : work ? pc('text', work) : fact(text) ?? printerWork(text) ?? displayWork(text) ?? match(RULES, text) ?? mixerWords(text) ?? powerWords(text) ?? installedWords(text) ?? music(text) ?? search(text);
  if (found) return found;
  const page = /^(?:open|show(?: me)?|go to|bring up|pull up) (?:the |my )?(.+?)s? settings$/i.exec(text) ?? /^(?:open|show(?: me)?|go to) settings for (?:the |my )?(.+?)s?$/i.exec(text);
  const name = page?.[1].toLowerCase().replace(/^windows (?!update)/, '');
  return name && Object.hasOwn(PAGES, name) ? pc('settings', { text: PAGES[name] }) : undefined;
}

// What an AI may ask for by the same names.
const ACTS = ['screenshot', 'clip', 'screens', 'display', 'installed', 'app sizes', 'updates', 'install', 'uninstall', 'update', 'busy', 'disk use', 'graphics card', 'windows version', 'windows updates', 'disk health', 'temperature', 'battery wear', 'programs', 'running', 'service', 'end program', 'relaunch', 'close others', 'priority', 'taskbar', 'frozen', 'network', 'printers', 'print queue', 'printer problem', 'default printer', 'cancel prints', 'print', ...NETWORK_ACTS, 'startup', 'opener', 'default app', 'lock', 'sleep', 'restart', 'shutdown', 'signout', 'empty', 'dark mode', 'light mode', 'brightness', 'wifi', 'bluetooth', 'speakers', 'battery', 'space', 'reminders', 'cancel', 'remind', 'volume', 'mute', 'app sound', 'microphone', 'input', 'power', 'play', 'pause', 'song', 'folder', 'files', 'watch', 'music', 'calendar', 'mail'];
// These only tell something or keep a note. They touch no window, so they work at any time and next to a running task.
const QUIET = new Set(['time', 'date', 'sum', 'answer', 'mic state', 'clear clipboard', 'battery', 'space', 'clipboard', 'remind', 'reminders', 'cancel', 'song', 'memory', 'processor', 'busy', 'programs', 'running', 'service', 'disk use', 'graphics card', 'windows version', 'windows updates', 'disk health', 'temperature', 'battery wear', 'screens', 'installed', 'network', 'printers', 'print queue', 'printer problem', ...NETWORK_QUIET, 'startup', 'opener', 'name', 'uptime', 'copies', 'watch', 'calendar', 'mail', 'heard', 'translate', 'record', 'moments', 'diary', 'showing', 'screenshot', 'live', 'mixer', 'microphones', 'power plan', 'awake']);
const quiet = (steps) => !!steps?.length && steps.every((step) => step.do === 'pc' && QUIET.has(step.target));

// A game or another app can have a timer, an alarm, or a recording too. "The timer" is ours only when one is set here, or when the words
// say whose it is. kinds: what is set here. The others: whether WormDive records or watches something now.
const WHOSE = /\b(?:my|mine|do i|i have|have i|i set|all|reminders?)\b|^(?!.*\bthe (?:timers|alarms)\b).*\b(?:timers|alarms)\b/i;
const elsewhere = (steps, text, { kinds = [], recording = false, watching = false } = {}) => !!steps?.some((step) => step.do === 'pc' && (
  ['reminders', 'cancel'].includes(step.target) ? /\b(?:timer|alarm|countdown|clock)/i.test(text) && !WHOSE.test(text) && !kinds.includes(/\balarm/i.test(text) ? 'alarm' : 'timer')
    : step.target === 'record' ? step.act === 'stop' && !recording
      : step.target === 'diary' && ['list', 'stop'].includes(step.act) && !watching));

// People ask each other these, and nobody wants the PC to go off because of a word in the room. They need the name.
const NAMED_ONLY = new Set([...[...QUIET].filter((target) => !['remind', 'cancel', 'watch', 'screenshot'].includes(target)), 'lock', 'sleep', 'restart', 'shutdown', 'signout', 'empty', 'wifi', 'bluetooth', 'display', 'join wifi', 'leave wifi', 'app sizes', 'updates', 'install', 'uninstall', 'update']);
const needsName = (steps) => !!steps?.some((step) => step.do === 'pc' && NAMED_ONLY.has(step.target));

// What is on the clipboard can be a password, so no AI gets to read it.
const secret = (steps) => !!steps?.some(({ target }) => target === 'clipboard' || target === 'copies');

module.exports = { pastOf, textOf, secret, needsName, pcWords, reminder, fact, quiet, elsewhere, WHOSE, ACTS };
