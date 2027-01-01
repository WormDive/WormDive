// Requests about the displays of this PC: resolution, refresh rate, direction, the main one, which are in use, and HDR.
const SIZES = { '720p': [1280, 720], '900p': [1600, 900], '1080p': [1920, 1080], '1200p': [1920, 1200], '1440p': [2560, 1440], '1600p': [2560, 1600], '2160p': [3840, 2160], '2k': [2560, 1440], '4k': [3840, 2160], '5k': [5120, 2880], '8k': [7680, 4320] };
const SPOKEN = { 'ultra hd': '4k', uhd: '4k', 'four k': '4k', 'quad hd': '1440p', qhd: '1440p', wqhd: '1440p', 'full hd': '1080p', fhd: '1080p', 'ten eighty p': '1080p', 'ten eighty': '1080p', 'fourteen forty p': '1440p', 'fourteen forty': '1440p', 'seven twenty p': '720p' };
const RATES = { sixty: 60, 'seventy five': 75, 'one twenty': 120, 'one hundred twenty': 120, 'one forty four': 144, 'one sixty five': 165, 'two forty': 240 };

const WHERE = '(?:far |upper |lower )?(?:left|right)|main|primary|other|next|first|second|third|fourth|top|bottom|upper|lower|laptop|notebook|built-?in|internal|external|extra';
const THING = '(?:display|monitor|screen)';
const NAMED = new RegExp(`\\b(?:(?:the|my|this|that) )?(?:(${WHERE})(?: hand)?(?: side)? (?:display|monitor|screen|projector|tv)|${THING} (?:number )?([1-4]|one|two|three|four))\\b(?! (?:resolution|refresh))`);
const S = `(?:(?:my |the |this |that |these |those )?${THING}s?(?:.?s)?)`, WIDE = `(?:(?:my |the |this |these )?(?:${THING}s?|desktop|pc|computer|laptop)(?:.?s)?)`;
const ON = `(?: (?:on|of|for) ${WIDE})?`;
const SET = '(?:set|change|switch|put|turn|make|bring|get|drop|lower|raise|increase|bump|reduce|go|move|run|use|force|adjust|have|want|i want|i need|i.?d like)';
const SIZE = '(\\d{3,5}x\\d{3,5}|\\d{3,4}p|[2458]k)', HZ = '(\\d{2,3})(?:\\.\\d+)? ?hz', TO = '(?: (?:up|down|back|over))?(?: (?:to|at|in|into|with|as))?(?: be)?';
const RESOLUTION = `(?:my |the )?(?:(?:screen|display|monitor|desktop|windows|pc) )?resolution`, RATE = `(?:my |the )?(?:(?:screen|display|monitor) )?(?:refresh ?rate|refresh|hz|hz rate)`;
const MOST = '(?:the |its |my )?(?:(highest|maximum|max|biggest|fastest|best|most)|(native|recommended|normal|default|usual|right|correct|original)|(lowest|minimum|slowest|smallest))(?: possible| available)?(?: (?:one|resolution|setting|value|refresh ?rate|hz|it can do|it has))?';
const most = (high, own, low) => high ? 'most' : own ? 'own' : low && 'least';
const size = (text) => SIZES[text] ?? (/x/.test(text) ? text.split('x').map(Number) : null);
const pc = (act, more) => ({ do: 'pc', target: 'display', act, ...more });
const tell = (act) => ({ do: 'pc', target: 'screens', act });
const mode = (said, rate) => { const wanted = size(said); return wanted && pc('resolution', { size: wanted, ...(rate && { rate: Number(rate) }) }); };
const whole = (...parts) => new RegExp('^(?:' + parts.join('|') + ')$');

// Every rule covers the whole sentence, after the display it names was replaced by "my screen".
const CHANGES = [
  [whole(`${SET} (?:${RESOLUTION}${ON}|${WIDE})${TO} ${SIZE}(?: resolution)?(?:,? (?:at|and|with) ${HZ})?${ON}`), (_, said, rate) => mode(said, rate)],
  [whole(`(?:${SET}${TO} )?(?:a |the )?(?:resolution(?: of)? ${SIZE}|${SIZE}(?: screen| display)? resolution)(?: (?:at|and|with) ${HZ})?${ON}`), (_, a, b, rate) => mode(a ?? b, rate)],
  [whole(`(?:${SET}${TO} )?${SIZE} (?:at |and |with )?${HZ}${ON}`), (_, said, rate) => mode(said, rate)],
  [whole(`${SET} ${RESOLUTION}${ON}${TO} ${MOST}`, `(?:use|switch to|go to|go back to|set|pick|choose) (?:the )?(?:(highest|maximum|max|biggest|best)|(native|recommended|normal|default|usual|right|correct|original)|(lowest|minimum|smallest)) (?:possible |available )?(?:screen |display )?resolution${ON}`),
    (_, a, b, c, d, e, f) => pc('resolution', { size: most(a ?? d, b ?? e, c ?? f) })],
  [whole(`(raise|increase|bump up|turn up|up|lower|decrease|reduce|drop|turn down) ${RESOLUTION}${ON}(?: a (?:bit|little|notch|step))?`, `(?:make|set|turn) ${RESOLUTION}${ON} (?:a (?:bit|little) )?(higher|bigger|lower|smaller|up|down)`), (_, a, b) => pc('resolution', { size: /raise|increase|up|higher|bigger/.test(a ?? b) ? 'up' : 'down' })],
  [whole(`${SET} (?:${RATE}${ON}|${WIDE})${TO} ${HZ}(?: refresh ?rate)?${ON}`, `${SET} ${RATE}${ON}${TO} (\\d{2,3})`, `(?:(?:set|switch|change|go|use|run)${TO} )${HZ}(?: refresh ?rate| mode)?${ON}`, `${HZ} refresh ?rate${ON}`), (_, a, b, c, d) => pc('rate', { rate: Number(a ?? b ?? c ?? d) })],
  [whole(`${SET} ${RATE}${ON}${TO} ${MOST}`, `(?:use|switch to|go to|set|pick|choose) (?:the )?(?:(highest|maximum|max|fastest|best)|(native|recommended|normal|default)|(lowest|minimum|slowest)) (?:possible |available )?(?:screen |display )?(?:refresh ?rate|hz)${ON}`, `(max out) ${RATE}${ON}`),
    (_, a, b, c, d, e, f, g) => pc('rate', { rate: most(a ?? d ?? g ?? b ?? e, null, c ?? f) })],
  // "Turn my screen off" is about its power, and "turn it up" is not about its direction.
  [whole(`(?:rotate|turn|flip|spin|tilt) ${S}(?: (?:back|over))?(?: (?:to|to be|into|in))?(?: (?:a )?(portrait|landscape|vertical(?:ly)?|horizontal(?:ly)?|upright|normal|back|upside down|sideways|around|the right way(?: up| round)?))(?: (?:mode|orientation|position))?`,
    `(?:set|put|switch|change|make|use) (?:(?:${S}|(?:my |the )?(?:${THING} )?orientation)${ON})(?: (?:to|to be|in|into|back to))?(?: (?:a )?(portrait|landscape|vertical|horizontal|upright|upside down|sideways|the right way(?: up| round)?))(?: (?:mode|orientation|position))?(?: again)?`,
    `(?:use|switch to|go to|go back to) (portrait|landscape|vertical|horizontal) (?:(?:mode |orientation )(?:on|for) ${S}|(?:screen )?orientation|${THING})`,
    `(?:rotate|turn|flip) (?:back )?${S} (back)(?: to normal)?`), (_, a, b, c, d) => pc('turn', { way: way(a ?? b ?? c ?? d) })],
  [whole(`(?:rotate|turn|spin|flip) ${S}(?: by)?(?: (90|180|270|ninety) ?(?:degrees?|°))?(?: (?:to the |to )?(left|right|clockwise|counter-?clockwise|anti-?clockwise))?`, `(?:rotate|turn|spin) ${S} (?:to the |to )?(left|right|clockwise|counter-?clockwise|anti-?clockwise) (?:by )?(90|180|270|ninety) ?(?:degrees?|°)`), (found, a, b, c, d) => {
    const degrees = a ?? d, side = b ?? c;
    // "Turn my screen" is no whole wish. "Rotate my screen" is.
    if (!degrees && !side && !/^rotate/.test(found)) return undefined;
    if (!degrees && !side) return pc('turn', { way: 'side' });
    const quarters = degrees === '180' ? 2 : degrees === '270' ? 3 : 1;
    return pc('turn', { by: !side || side === 'right' || side === 'clockwise' ? quarters : 4 - quarters });
  }],
  [whole(`${S} is (?:upside down|sideways|turned|rotated|flipped)(?: again)?(?:,? (?:and )?(?:please )?(?:fix (?:it|that|this)|turn it (?:back|around)|help))?`, `fix ${S} (?:it is |that is )?(?:upside down|sideways)`), () => pc('turn', { way: 'landscape' })],
  [whole(`(?:extend|expand|stretch|spread) (?:${WIDE})(?: (?:to|onto|on|across|over|between) (?:${S}|(?:both|all|two|all my|all the|my two|the two|my other|the other) ?(?:${THING}s?)?))?`, `(?:use|switch to|go to|turn on|go back to) extend(?:ed)?(?: (?:mode|display|desktop|screens?))?`, `extend mode`,
    `(?:use|turn on|enable) (?:both|all|two|all (?:my|the|of my)|both (?:my|the|of my)) (?:${THING}s)`, `(?:stop|quit|end) (?:duplicating|mirroring|cloning) ${S}`), () => pc('extend')],
  [whole(`(?:duplicate|mirror|clone) (?:${WIDE})(?: (?:to|onto|on|across|over) (?:${S}|(?:both|all|the other) ?(?:${THING}s?)?))?`, `(?:use|switch to|go to|turn on) (?:duplicated?|mirror(?:ed|ing)?|clone)(?: (?:mode|display|desktop|screens?))`, `(?:duplicate|mirror) mode`,
    `(?:show|put|have) the same (?:thing|picture|image|screen) on (?:both|all|all my|both my) (?:${THING}s)`), (found, ..._) => /^mirror (?:my |the |this )?(?:display|monitor|screen|pc|computer|laptop|desktop)$/.test(found) ? undefined : pc('duplicate')],
];
const LONE = [
  [whole(`(?:use|show (?:everything|it all|windows|the desktop) on|keep|leave|turn on|run) (?:only|just) ${S}(?: on)?`, `(?:only|just) (?:use|show (?:everything|windows|the desktop) on|keep|turn on) ${S}`, `(?:use|show (?:everything|windows|the desktop)) (?:only |just )?(?:on )?${S} only`, `${S} only`), (_, display) => pc('only', { display })],
  [whole(`(?:turn off|switch off|disable|deactivate|disconnect|stop using|don.?t use|do not use) ${S}`, `(?:turn|switch) ${S} off`), (_, display) => pc('off', { display })],
  [whole(`(?:turn|switch) (?:back )?on ${S}`, `(?:turn|switch) ${S} (?:back )?on`, `(?:enable|activate|reconnect) ${S}(?: again)?`, `(?:use|show things on) ${S} (?:too|also|again|as well)`), () => pc('extend')],
];
const MAIN = [
  new RegExp(`^(?:make|set|use|mark|have) (.+?) (?:as |to |be |to be )?(?:my |the )?(?:new )?(?:main|primary)(?: (?:${THING}|one))?$`),
  new RegExp(`^(?:make|change|set|switch|move) (?:my |the )?(?:main|primary) ${THING} (?:over )?(?:to )?(?:be )?(.+)$`),
];
const FACTS = [
  [whole(`what(?:.?s| is) ${RESOLUTION}${ON}(?: (?:set to|at))?`, `what(?:.?s| is) the (?:size|resolution) of ${S}(?: in pixels)?`, `(?:what|which) (?:screen |display )?resolution (?:is ${WIDE}(?: (?:set to|at|running(?: at)?|using|on))?|am i (?:using|running|on)|do i (?:have|use)|does ${WIDE} (?:have|use))`, `how many pixels (?:does ${S} have|is ${S})`, `(?:tell|show) me ${RESOLUTION}${ON}`), () => tell('resolution')],
  [whole(`what(?:.?s| is) ${RATE}${ON}(?: (?:set to|at))?`, `(?:what|which) (?:refresh ?rate|hz) (?:is ${S}(?: (?:set to|at|running(?: at)?|using|on))?|am i (?:using|running|on)|do i (?:have|use)|does ${S} (?:have|use|run at))`, `how many hz (?:is ${S}(?: (?:set to|at|running(?: at)?))?|does ${S} (?:have|run at|do)|do i have)`, `is ${S} (?:really |actually )?(?:running at|set to|at|on) \\d{2,3} ?hz`, `(?:tell|show) me ${RATE}${ON}`), () => tell('rate')],
  [whole(`(?:what|which) (?:screen |display )?(?:resolutions?|refresh ?rates?|modes) (?:can ${S} (?:do|show|handle|use)|does ${S} (?:support|offer|have)|are (?:available|possible|there)|can i (?:use|choose|pick|set))${ON}`), (found) => tell(/refresh/.test(found) ? 'rates' : 'sizes')],
  [whole(`how many (?:${THING}s) (?:do i have|are (?:there|connected|plugged in)|have i got)(?: (?:connected|plugged in|on))?`, `(?:what|which) (?:${THING}s) (?:do i have|are (?:connected|plugged in|on))(?: connected)?`, `(?:list|tell me about|describe) (?:my |the |all my )(?:${THING}s)`), () => tell('all')],
  [/^(?:what|which) (?:display|monitor|screen|one) is (?:my |the )?(?:main|primary)(?: (?:one|display|monitor|screen))?$/, () => tell('main')],
  [whole(`is hdr (?:turned |switched )?(?:on|off|active|enabled|working|available)${ON}`, `(?:does|can) ${S} (?:support|have|do|show) hdr`, `is ${S} (?:in |running in |an? )?hdr(?: mode| capable| ready)?`, `do i have hdr(?: on)?`), () => tell('hdr')],
];

function way(said) {
  if (/portrait|vertical|sideways/.test(said)) return 'portrait';
  return /upside|around/.test(said) ? 'over' : 'landscape';
}

function plain(raw) {
  let text = raw.toLowerCase().replace(/[’]/g, "'").replace(/\bhertz\b|\bherz\b/g, 'hz').replace(/\b(\d),(\d{3})\b/g, '$1$2').replace(/(\d)\s*(?:×|x|by|times)\s*(\d)/g, '$1x$2').replace(/(\d)\s+(hz|k|p)\b/g, '$1$2');
  for (const [said, meant] of Object.entries(SPOKEN)) text = text.replace(new RegExp(`\\b${said}\\b`, 'g'), meant);
  for (const [said, meant] of Object.entries(RATES)) text = text.replace(new RegExp(`\\b${said} ?(?=hz\\b)`, 'g'), meant);
  return text.replace(/\bmonitors? resolution\b/g, 'monitor resolution').replace(/\s+/g, ' ').trim();
}

const run = (rules, text, ...more) => { for (const [pattern, make] of rules) { const found = pattern.exec(text), made = found && make(...found, ...more); if (made) return made; } return undefined; };

function displayFact(raw) {
  if (raw.length > 120) return undefined;
  const text = plain(raw), named = NAMED.exec(text), own = run(FACTS, text);
  if (own || !named) return own;
  const made = run(FACTS, text.replace(named[0], 'my screen'));
  return made && { ...made, display: named[1] ?? named[2] };
}

// The step for a request about the displays of this PC, or undefined when it is about something else.
function displayWork(raw) {
  if (raw.length > 120) return undefined;
  const text = plain(raw), said = (step) => step && { ...step, text: raw.trim() };
  if (/^(?:pc|computer) screen only$/.test(text)) return said(pc('only', { display: 'pc' }));
  // "Make it the main one" can be about anything.
  if (!/^(?:make|set|use|mark|have) (?:it|this|that) (?:as |to |be |to be )?(?:my |the )?(?:new )?(?:main|primary)(?: one)?$/.test(text)) for (const pattern of MAIN) {
    const found = pattern.exec(text)?.[1].replace(/^(?:the one |the |my |this |that )?(?:on the )?/, '').replace(new RegExp(`^${THING} (?=.)|(?:^| )(?:${THING}|one)$`, 'g'), '').replace(/^number /, '');
    const name = found === undefined ? null : /^(?:this|that|it|)$/.test(found) ? 'this' : new RegExp(`^(?:${WHERE}|[1-4]|one|two|three|four)$`).test(found) ? found : null;
    if (name) return said(pc('main', { display: name }));
  }
  if (/^(?:turn on|turn off|enable|disable|switch on|switch off|activate) hdr(?: mode)?(?: (?:on|for) .{0,12}(?:display|monitor|screen))?$|^turn hdr (?:on|off)$/.test(text)) return { do: 'pc', target: 'settings', text: 'display' };
  const named = NAMED.exec(text), general = named ? text.replace(named[0], 'my screen') : text;
  const made = run(CHANGES, general);
  if (made) return said({ ...made, ...(named && !['extend', 'duplicate'].includes(made.act) && { display: named[1] ?? named[2] }) });
  return named ? said(run(LONE, general, named[1] ?? named[2])) : undefined;
}

// What an AI puts in the few fields it has: "1920x1080 at 144 Hz", "portrait", "extend", with the display in a field of its own.
function displayText(text, display) {
  const words = plain(text), more = display && { display };
  const found = displayWork(words) ?? displayWork('set my screen to ' + words) ?? displayWork('set the resolution to ' + words) ?? displayWork('set the refresh rate to ' + words) ?? (/^(?:extend|duplicate)$/.test(words) ? pc(words) : undefined);
  if (found?.target === 'display') return { ...found, ...more };
  if (/^(?:main|primary)(?: display)?$/.test(words)) return pc('main', { display: display ?? 'this' });
  return /^(?:only|off)$/.test(words) && display ? pc(words, more) : undefined;
}

module.exports = { displayWork, displayFact, displayText };
