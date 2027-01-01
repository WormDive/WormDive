// How people ask how their PC is, and what takes up its room. Each rule covers the whole sentence, see pc-words.cjs.
const MY = '(?:the |my |this )?';
const PC = '(?:computer|pc|laptop|machine|system|desktop computer)';
const pc = (target, more) => ({ do: 'pc', target, ...more });
const NOW = '(?: (?:right )?now| at the moment| currently)?';
const SEE = '(?:(?:tell|show) me |check |do you know |see )?';
const IS = '(?:.?s| is| are)';
const any = (...rules) => new RegExp('^(?:' + rules.join('|') + ')$');

const CARD = '(?:graphics? cards?|gpus?|video cards?|graphics (?:chip|processor|adapter))';
const HAVE = `(?:do i have|have i got|does ${MY}${PC} (?:have|use|run)|(?:is|are) (?:in|inside|on|installed on) ${MY}${PC}|am i (?:on|using|running)|is (?:this|installed)|i have|is ${MY}${PC} (?:on|using|running))`;
const WINDOWS = `(?:windows|${MY}${PC})`;
const DISK = '(?:(?:hard|solid state|main|system) )?(?:disks?|drives?|ssds?|hdds?|hard drives?)';
const PART = `(?:cpu|processor|${CARD}|${PC}|${DISK})`;
const FIT = '(?:healthy|ok|okay|fine|good|dying|failing|broken|going bad|in good (?:shape|health|condition)|in bad (?:shape|health|condition)|about to (?:die|fail)|worn(?: out)?)';

// The place that is meant: a folder that every PC has, a drive, or the whole PC
const HERE = `(?:the |my |this |all )?(?:(downloads?|documents|pictures|photos|videos|music|desktop)(?: folder)?|([a-z]) drive|(?:drive )?([a-z]):|drive ([a-z])|(?:whole |entire )?(?:${PC}|${DISK}|storage))`;
const COUNT = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const ROOM = '(?:(?:all|so much|most|the most|up) )*(?:of )?(?:the |my )?(?:(?:disk|storage|hard drive|hard disk|drive|free) )?(?:space|room|storage)';
const FILLS = '(?:us(?:es?|ing)|tak(?:es?|ing)|eat(?:s|ing)?|hog(?:s|ging)?|fill(?:s|ing)?|clog(?:s|ging)?|wast(?:es?|ing))(?: up)?';
const places = (...found) => { const [folder, ...drives] = found, drive = drives.find(Boolean); return folder ? { text: { download: 'downloads', photos: 'pictures' }[folder] ?? folder } : drive ? { text: drive + ':' } : {}; };
const use = (more) => pc('disk use', more);
const kindOf = (word = '') => /^files?$/.test(word) ? { act: 'files' } : /^(?:folders?|director(?:y|ies))$/.test(word) ? { act: 'folders' } : {};

const HEALTH = [
  [any(`${SEE}(?:what|which) ${CARD} ${HAVE}`, `${SEE}what${IS} (?:the name of )?(?:my|the) ${CARD}`, `how much (?:vram|(?:video|graphics|gpu) (?:memory|ram)) (?:${HAVE}|is (?:free|used|left|in use))${NOW}`,
    `how (?:busy|loaded|full) is (?:my|the) ${CARD}${NOW}`, `is (?:my|the) ${CARD} (?:busy|maxed out|at 100 ?(?:%|percent)?)${NOW}`, `${SEE}(?:my |the )?${CARD} (?:usage|load|memory)`,
    `what${IS} (?:using|hogging|stressing|working) (?:up )?(?:all (?:of )?)?(?:my|the) ${CARD}${NOW}`, `(?:what|which) (?:apps?|programs?|games?) (?:use|uses|is using|are using) (?:the most )?(?:of )?(?:my |the )?${CARD}(?: the most)?${NOW}`), () => pc('graphics card')],
  [any(`${SEE}(?:what|which) (?:version|edition|build|kind) of windows ${HAVE}${NOW}`, `${SEE}(?:what|which) windows(?: version| edition| build)? ${HAVE}${NOW}`, `am i (?:on|running|using) windows (?:10|11|ten|eleven)(?: or (?:windows )?(?:10|11|ten|eleven))?`,
    `is (?:this|${MY}${PC})(?: on| running| using)? windows (?:10|11|ten|eleven)(?: or (?:windows )?(?:10|11|ten|eleven))?`, `${SEE}(?:what${IS} )?(?:my |the )?windows (?:version|edition|build)(?: number)?`), () => pc('windows version')],
  [any(`${SEE}when (?:was ${WINDOWS} (?:last |most recently )?updated(?: last)?|did ${WINDOWS} (?:last )?(?:update|get (?:an |its last )?updates?|install (?:an |its last )?updates?)(?: last)?|was (?:the |my )?(?:last|latest|most recent) windows update(?: installed)?|has ${WINDOWS} last (?:been )?updated)`,
    `how long (?:ago was ${WINDOWS} (?:last )?updated|since (?:the )?last windows update)`), () => pc('windows updates')],
  [any(`do i (?:still )?(?:need|have) to (?:restart|reboot) ${WINDOWS}(?: for (?:an |the )?updates?)?`, `does ${WINDOWS} (?:still )?(?:need|want) (?:a |to )?(?:be )?(?:restart|reboot)(?:ed)?(?: for (?:an |the )?updates?)?`,
    `is (?:there )?(?:a |any )?(?:restart|reboot) (?:still )?(?:pending|waiting|needed|required|due)(?: (?:for|on|by) .{0,12}(?:windows|updates?|${PC}))?`, `is (?:windows|an update|${MY}${PC}) (?:still )?waiting (?:for a|to) (?:restart|reboot)`), () => pc('windows updates', { text: 'restart' })],
  [any(`(?:is|are) (?:my|the|this) ${DISK} (?:still )?${FIT}${NOW}`, `how (?:healthy|worn(?: out)?|good) (?:is|are) (?:my|the|this) ${DISK}(?: still)?${NOW}`, `how(?:.?s| is| are) (?:my|the) ${DISK} doing`,
    `${SEE}(?:what${IS} )?(?:the )?(?:health|condition|wear)(?: status)? of (?:my|the|this) ${DISK}`, `${SEE}(?:what${IS} |how${IS} )?(?:my |the )?${DISK}(?:.?s)? (?:health|condition|wear)(?: status)?`), () => pc('disk health')],
  [any(`${SEE}how (?:hot|warm|cool) (?:is|are|does) (?:my|the|this) ${PART}(?: (?:get|getting|running))?${NOW}`, `${SEE}(?:what${IS} )?(?:the )?(?:current )?temp(?:erature)?s? (?:of|in|inside) (?:my|the|this) ${PART}${NOW}`,
    `${SEE}(?:what${IS} )?(?:my |the )?${PART}(?:.?s)? temp(?:erature)?s?${NOW}`, `(?:is|are) (?:my|the|this) ${PART} (?:getting |running )?(?:too |very |really )?(?:hot|warm|overheating|overheated)${NOW}`), () => pc('temperature')],
  [any(`how (?:worn(?: out)?|healthy|degraded) is (?:my|the) (?:${PC} )?battery${NOW}`, `${SEE}(?:what${IS} |how${IS} )?(?:my |the )?(?:${PC} )?battery(?:.?s)? (?:health|wear|condition)`, `${SEE}(?:what${IS} )?(?:the )?(?:health|condition|wear) of (?:my|the) (?:${PC} )?battery`,
    `is (?:my|the) (?:${PC} )?battery (?:still (?:good|ok|okay|fine|healthy)|healthy|worn(?: out)?|degraded|in good (?:shape|health|condition))`, `(?:do i|does (?:my|this) ${PC}) need a new battery`, `how much (?:capacity|of its capacity) (?:does my battery (?:still )?have(?: left)?|has my battery lost)`), () => pc('battery wear')],

  // What takes up the room. "Space" alone could be that of a page, so the disk, a place, or "my" has to be named.
  [new RegExp(`^${SEE}(what|which (?:files?|folders?|things)|what (?:files?|folders?|things|stuff))${IS}? ${FILLS} (${ROOM})(?: (?:on|in|of|from) ${HERE})?$`), (all, what, room, ...place) =>
    (/\b(?:disk|storage|drive|my)\b/.test(room) || / (?:on|in|of|from) \S/.test(all.slice(all.lastIndexOf(room) + room.length))) && use({ ...places(...place.slice(0, 4)), ...kindOf(what.split(' ')[1]) })],
  [new RegExp(`^${SEE}what(?:${IS}| has)? (?:fill(?:s|ing|ed)?|clog(?:s|ging|ged)?|us(?:es|ing)|tak(?:es|ing)|eat(?:s|ing)?)(?: up)? (?:all (?:of )?)?${HERE}(?: up)?$`), (all, ...place) => /\bmy\b|\bdrive\b|\bdisk\b|\bstorage\b|fill|clog/.test(all) && !new RegExp(`(?:my|the|this) ${PC}$`).test(all) && use(places(...place.slice(0, 4)))],
  [new RegExp(`^why${IS} ${HERE} (?:so |almost |nearly |always |already |getting |completely )*full(?: again)?${NOW}$`), (_, ...place) => use(places(...place.slice(0, 4)))],
  [new RegExp(`^${SEE}(?:find |list |get |what${IS} |which${IS} )?(?:me )?(the |my )?(?:(\\d{1,2}|${Object.keys(COUNT).join('|')}) )?(?:biggest|largest|heaviest) (?:(\\d{1,2}|${Object.keys(COUNT).join('|')}) )?(files?|folders?|things|files and folders|folders and files)(?: (?:on|in|of|from) ${HERE})?$`), (all, whose, a, b, kind, ...place) => {
    const count = a ?? b, amount = COUNT[count] ?? Number(count ?? (/^(?:file|folder)$/.test(kind) ? 1 : 0));
    return (whose === 'my ' || !all.endsWith(kind)) && amount <= 10 && use({ ...places(...place.slice(0, 4)), ...kindOf(kind), ...(amount && { amount }) });
  }],
  [new RegExp(`^${SEE}(?:what|which) (files?|folders?)${IS} (?:the )?(?:biggest|largest)(?: one)? (?:on|in|of) ${HERE}$`), (_, kind, ...place) => use({ ...places(...place.slice(0, 4)), ...kindOf(kind), ...(!kind.endsWith('s') && { amount: 1 }) })],
  [any(`where (?:did|has|is) all (?:of )?my (?:(?:disk|storage|drive|hard drive|free) )?(?:space|storage) (?:go|gone|going)(?: to)?`, `${SEE}(?:scan|analy[sz]e) my (?:disk|drive|hard drive|storage)(?: (?:space|usage))?`, `${SEE}how (?:is|are) my (?:disk|drive|storage) (?:space )?(?:used|being used|split up)`), () => use()],
  [any('(?:stop|quit|cancel) (?:counting|scanning|measuring|analy[sz]ing|adding up)(?: (?:my |the )?(?:disk|drive|storage|files|folders|space|disk space|files and folders|downloads))?', '(?:stop|cancel|end) (?:the )?(?:disk|drive|storage|folder) (?:scan|count|analysis)'), () => use({ act: 'stop' })],
];

// Nothing is deleted from here. Windows has a page that shows what can go.
const CLEAN = [
  [any(`(?:free(?: up)?|clear(?: up)?|reclaim|make|get)(?: me)? (?:some |more |a bit of |up )*(?:disk|storage|hard drive|hard disk|drive) (?:space|room)(?: on ${MY}(?:${PC}|${DISK}))?`, `clean(?: up| out)? (?:my|the|this) (?:${DISK}|[a-z] drive|storage)(?: up| out)?`, `(?:open|run|start|use) (?:the )?(?:windows )?(?:disk clean-?up|storage sense)(?: tool)?`), () => pc('settings', { text: 'storagesense' })],
];

module.exports = { HEALTH, CLEAN };
