// What people say about the network of this PC. Every rule covers the whole sentence, see pc-words.cjs.
const pc = (target, text) => ({ do: 'pc', target, ...(text && { text }) });
const WIFI = '(?:wi-?fi|wi fi|wireless|wlan)', OUR = '(?:(?:the|my|our|this) )?', NOW = '(?: (?:right now|now|at the moment|today|again|all of a sudden|suddenly))?';
const THIS = '(?:this |the |my )(?:pc|computer|laptop|machine)';
const NET = `(?:internet(?: connection)?|${WIFI}(?: connection)?|(?:network|online|web) connection|connection)`;
const NOT = '(?: not|n.?t)';
const BROKEN = `(?:${NOT}? ?(?:working|connecting|loading|responding)(?: properly| right)?|down|out|dead|broken|gone|off ?line|cutting out|acting up)`;
// Another network is one that the user has to choose. The rest are no names but go on with the sentence.
const NAME = '(?!(?:an?|new|another|different|other|others|any|some|someone.?s|that|this|these|his|her|their|your|every|all|which|what|in|on|at|when|if|once|so|from|because|after|before|for|with|without|and|or|to|via|through|using|settings?|menu|page|options?|list|panel|password|again|back|now|please|off|up)\\b)(?!(?:name|driver|adapter|router|card|channel|range|extender|speed|security|calling|direct|analy[sz]er|button|icon|symbol)s?$)(\\S.{0,50}?)';
const SECRET = '(?:,? (?:with|using|and|where) (?:the |its |this )?(?:pass ?word|pass ?code|pass ?phrase|pass ?key|key|pin|pw)\\b.*)?';
// "Get wifi analyzer" wants an app, "get me on the wifi Home" does not.
const GO = `(?:(?:(?:re-?)?connect|join|re-?join|switch|change|hop|jump)(?: me| ${THIS})?|(?:get|put|log|move) (?:me|${THIS}))`;
const HOST = '((?:[\\p{L}\\p{N}_-]+(?:\\.| dot ))+[\\p{L}\\p{N}-]{1,24}|(?:the |my )?(?:router|gateway|modem)|localhost)';
const MEASURE = '(?:(?:can you )?(?:check|test|measure|show|tell)(?: me)?|what(?:.?s| is)|how(?:.?s| is)|how (?:high|low|good|bad|fast|slow) is)';

const NETWORK_FACTS = [
  [new RegExp(`^(?:(?:show|list|find|see|scan|scan for|look for|check for|search for|give|tell)(?: me)?|what(?: are)?|which(?: are)?|are there)(?: (?:all|any|the|my|other|available|nearby|free|open|visible))* ${WIFI} (?:networks?|hotspots?|signals|connections)(?: (?:do you see|can you (?:see|find)|can i (?:see|use|join)|(?:are|is)(?: there)?))?(?: (?:available|visible|nearby|near(?: me| here| by)?|around(?: me| here)?|close by|here|out there|in (?:reach|range)))?${NOW}$`), () => pc('networks')],
  [new RegExp(`^(?:${MEASURE} ${OUR}${WIFI} (?:signal|reception)(?: strength)?|how strong is ${OUR}${WIFI}(?: signal)?|(?:what|which) ${WIFI}(?: network)? (?:am i|is ${THIS}) (?:on|using|connected to))${NOW}$`), () => pc('networks')],
  [new RegExp(`^(?:so |but )?(?:why (?:is|.s|.?s) ${OUR}${NET} (?:so )?${BROKEN}|why(?:.?s| is)${NOT} ${OUR}${NET} (?:working|connecting|loading)|why (?:is|does|do|did|wo|ca|can|will|has)${NOT} ${OUR}${NET} (?:work|working|connect|connecting|load)|why does ${OUR}${NET} (?:not work|keep (?:dropping|cutting out|disconnecting))|why did ${OUR}${NET} (?:stop(?: working)?|go (?:down|out)|drop|die))${NOW}$`), () => pc('internet')],
  [new RegExp(`^(?:why (?:(?:do|have) i (?:have )?(?:no|not have(?: any)?)|don.?t i have(?: any)?|is there no) (?:internet|${WIFI}|connection)(?: connection| access)?|why (?:am i|is ${THIS}) (?:off ?line|not (?:online|connected))|why can.?t (?:i|${THIS}) (?:get (?:online|on the internet|on the web|a connection)|(?:connect to|reach|access) the internet))${NOW}$`), () => pc('internet')],
  [new RegExp(`^(?:${OUR}${NET} (?:(?:is|.s) ${BROKEN}|(?:is|does|do|has|wo|will)${NOT} (?:work|working|connect|connecting|load)|(?:has )?(?:stopped(?: working)?|went (?:down|out)|died|dropped))|(?:i have|i.ve got|there is|there.?s|i got) no (?:internet|${WIFI}|connection)(?: connection| access)?|i (?:don.?t|do not) have (?:any )?(?:internet|${WIFI})(?: connection| access)?|i can.?t (?:get online|(?:connect to|reach|access|get on) the internet))${NOW}$`), () => pc('internet')],
  [new RegExp(`^(?:(?:check|test|diagnose|troubleshoot|look at|look into|inspect) ${OUR}${NET}|(?:run|do) an? (?:internet|network|connection) (?:check|test|diagnosis)|what(?:.?s| is) (?:wrong|the (?:problem|matter|issue)|going on|up) with ${OUR}${NET}|(?:is|.s) ${OUR}${NET} (?:working|down|out|up|okay|ok|alright|all right|broken|fine)|does ${OUR}${NET} work)${NOW}$`), () => pc('internet')],
  [new RegExp(`^(?:${MEASURE} ${OUR}(?:internet |network |connection |current )?(?:ping|latency)(?: (?:like|time|at))?|(?:run|do|give me) an? (?:ping|latency)(?: test| check)?|(?:ping|latency) (?:test|check)|ping (?:the )?(?:internet|web))${NOW}$`), () => pc('ping')],
  [new RegExp(`^(?:(?:do |run |send )?(?:a )?ping(?: to)?|${MEASURE} (?:the |my )?(?:ping|latency|connection) (?:to|for|of|with)) ${HOST}${NOW}$`, 'u'), (_, host) => pc('ping', host.replace(/ dot /g, '.'))],
];

const NETWORK_RULES = [
  [new RegExp(`^(?:clear|flush|purge|empty|reset|wipe|delete|clean(?: out| up)?) (?:out )?(?:(?:the|my|this pc.?s|windows|local) )*dns(?: (?:resolver )?cache| entries)$|^(?:clear|flush|purge) (?:(?:the|my) )?dns$|^(?:run )?ipconfig ?/ ?flush ?dns$`), () => pc('clear dns')],
  [new RegExp(`^(?:disconnect|drop|leave|exit|get off|log off|kick me off|take (?:me|${THIS}) off)(?: me| ${THIS})?(?: from| off)? ${OUR}(?:current )?${WIFI}(?: network| connection)?${NOW}$|^disconnect(?: me| ${THIS})? from ${OUR}${WIFI}$|^disconnect ${OUR}${WIFI}$`), () => pc('leave wifi')],
  [new RegExp(`^(?:(?:re-?)?connect|join|re-?join|hook|hop|jump|get|put|go)(?: me| ${THIS})?(?: up)?(?: back)?(?: to| on| onto| on to)? (?:(?:the|my|our|usual|normal|known|home) )*${WIFI}(?: network)?(?: back)?(?: again)?$`), (said) => /^(?:get|put|go) (?!.*\bon)|^hook (?!.* to)/.test(said) ? undefined : pc('join wifi', /\bhome wi/.test(said) ? 'home' : '')],
  [new RegExp(`^${GO}(?: over| back)?(?: to| on| onto| on to| in to| into)? ${OUR}${WIFI}(?: network)?,? (?:(?:called|named|to) )?${NAME}${SECRET}$`), (_, name) => pc('join wifi', name)],
  [new RegExp(`^${GO}(?: over| back)?(?: to| on| onto| on to| in to| into)? ${OUR}${NAME} (?:${WIFI}|hot ?spot)(?: network)?${SECRET}$`), (_, name) => /\b(?:bluetooth|printer|phone|camera|tv|speakers?|other|another|and|then)\b|^(?:me|us|it|him|them|off)\b/.test(name) ? undefined : pc('join wifi', name)],
];

// They only tell something, so they work at any time and next to a running task.
const NETWORK_QUIET = ['networks', 'internet', 'ping', 'clear dns'];
const NETWORK_ACTS = [...NETWORK_QUIET, 'join wifi', 'leave wifi'];

module.exports = { NETWORK_FACTS, NETWORK_RULES, NETWORK_QUIET, NETWORK_ACTS };
