// What people say about the programs and services that run on this PC. Every rule covers the whole sentence.
// A name that turns out to be no program or service here fails when it is looked up, and then the AI gets the request.
const PC = '(?:computer|pc|laptop|machine|system|windows|desktop computer)';
const HERE = `(?: (?:on|in) (?:the |my |this )?(?:${PC}|background))`;
const NOW = '(?: (?:right now|now|at the moment|currently))';
const KIND = '(?:app|program|application|process|task|software)';
const KINDS = '(?:apps?|programs?|applications?|process(?:es)?|tasks?|software)';
const pc = (target, more) => ({ do: 'pc', target, ...more });

// The name of a program, or nothing when it is some other thing: "the game", "it", "my essay", "in ten minutes".
const ODD = new RegExp(`^(?:(?:the|it|this|that|these|those|them|one|a|an|my|your|our|his|her|their|some|any|all|every|everything|something|anything|nothing|in|at|on|after|before|when|if|later|tonight|tomorrow|again|from|over|with|to|as|not|what|whatever|whoever|who|early|${KINDS}|${PC})\\b|${KIND}$)`, 'i');
function named(said, several = false) {
  let name = said.trim(), sure = false;
  name = name.replace(new RegExp(`^(?:the |my )?(?:background |running )?${KIND} (?:called |named )?(?=\\S)`, 'i'), () => { sure = true; return ''; });
  name = name.replace(new RegExp(` ${KIND}$`, 'i'), () => { sure = true; return ''; });
  // "The game" and "the server" are things. "The Discord app" is a program.
  if (/^(?:the|my) /i.test(name)) { if (!sure) return undefined; name = name.replace(/^(?:the|my) /i, ''); }
  name = name.replace(/^["“']|["”']$/g, '').replace(/\.exe$/i, '');
  return !name || ODD.test(name) || name.split(' ').length > (several ? 10 : 5) || !several && /,|\b(?:and|or|then|but)\b/i.test(name) ? undefined : name;
}
const about = (target, more) => (_, ...names) => { const said = names.find((name) => typeof name === 'string'), text = said && named(said); return text && pc(target, { text, ...more }); };
// "Except Chrome and Discord"
const others = (...said) => { const name = said.slice(1).find((text) => typeof text === 'string'), except = name && named(name.replace(/,? and (?:the |my )?|, (?:the |my )?/gi, ' and '), true); return except && { do: 'window', change: 'close', every: true, except }; };

const LEVELS = { high: 'high', highest: 'high', top: 'high', max: 'high', maximum: 'high', 'above normal': 'above normal', normal: 'normal', default: 'normal', standard: 'normal', 'below normal': 'below normal', low: 'low', lowest: 'low', min: 'low', minimum: 'low', realtime: 'high', 'real time': 'high', 'real-time': 'high' };
const WAYS = { higher: 'up', more: 'up', less: 'down', lower: 'down', raise: 'up', increase: 'up', boost: 'up', 'bump up': 'up', bump: 'up', up: 'up', lift: 'up', decrease: 'down', reduce: 'down', drop: 'down', cut: 'down' };
const LEVEL = '(' + Object.keys(LEVELS).sort((a, b) => b.length - a.length).join('|') + '|higher|lower|more|less)';
const RAISE = '(raise|increase|boost|bump up|bump|up|lift|lower|decrease|reduce|drop|cut)';
const OF_PC = '(?:cpu |processor |process |windows )?';
const priority = (word, name) => { const said = word.toLowerCase(), text = name && named(name); return text && pc('priority', { text, ...(LEVELS[said] ? { level: LEVELS[said] } : { change: WAYS[said] }) }); };

const BAR = '(?:the |my )?(?:windows )?(?:taskbar|task bar|start bar)', EXPLORER = '(?:the )?(?:windows explorer|file explorer|explorer|windows shell)(?:\\.exe| process)?';
const AGAIN = '(?:re-?open|restart|re-?launch|reboot|re-?start|open|start|launch|run)';

const PROGRAM_WORDS = [
  [new RegExp(`^(?:(?:what|which) ${KINDS} (?:are|is|do i have) (?:currently |still )?(?:running|open|active)(?:${HERE}|${NOW})*|what(?:.?s| is| all is| do i have) (?:currently |still )?(?:running|open)(?:${HERE}${NOW}?|${NOW}${HERE}?)|(?:show|list|tell)(?: me)? (?:all )?(?:of )?(?:the |my )?(?:running|open|active) (?:background )?${KINDS}(?:${HERE}|${NOW})*|(?:show|list)(?: me)? (?:all )?(?:of )?(?:the |my )?${KINDS} (?:that are |which are )?(?:running|open)(?:${HERE}|${NOW})*|(?:show|list|what are)(?: me)? (?:all )?(?:the |my )?background ${KINDS})$`, 'i'), () => pc('programs')],
  [new RegExp(`^(?:is|(?:check|see|look|tell me) (?:if|whether)) (?:the )?(?:windows )?(?:(.{2,40}?) service(?: is)?|service (.{2,40}?)(?: is)?) (?:still |currently |actually )?(?:running|runs|on|active|started|up|stopped|working)(?:${HERE}|${NOW})*$|^(?:what(?:.?s| is)|(?:show|tell)(?: me)?) the (?:status|state) of (?:the )?(?:windows )?(?:(.{2,40}?) service|service (.{2,40}?))$`, 'i'), about('service')],
  [new RegExp(`^(?:is|(?:check|see|look|tell me) (?:if|whether)) ((?:the )?${KIND} .{2,40}?|(?:the )?.{2,40}? ${KIND}|.{2,40}?\\.exe)(?: is)? (?:still |currently |actually |already )?(?:running|open|active|on|up)(?:${HERE}|${NOW})*$|^(?:is|(?:check|see|look|tell me) (?:if|whether)) (.{2,40}?)(?: is)? (?:still |currently |actually |already )?(?:running|open|active)${NOW}?${HERE}${NOW}?$`, 'i'), about('running')],
  [new RegExp(`^(?:end|kill|stop|terminate|quit|close|force (?:quit|close|stop|end)|shut down|get rid of) (?:the )?(?:background |running )?(?:(?:process|task) (?:called |named |of )?(.{2,40}?)|(.{2,40}?) (?:process|task)(?:es|s)?|(?:background (?:program|app|process|task)) (?:called |named )?(.{2,40}?)|(.{2,40}?) (?:(?:that.?s |that is |which is )?(?:still )?(?:running )?in the background|(?:running )?in the background))$|^(?:end|kill|terminate) (\\S{2,40}\\.exe)$`, 'i'), about('end program')],
  [new RegExp(`^(?:restart|reset|re-?launch|reload|reboot|revive|re-?start) (?:${BAR}|${EXPLORER})$|^(?:un-?freeze|un-?stick|fix) ${BAR}$|^${BAR} (?:is |has |keeps? |just )*(?:frozen|stuck|hung|hanging|unresponsive|not responding|froze|hangs|locked up|crashed|dead|freezing|not reacting|not working|stopped (?:working|responding))(?: up)?(?: again| now)?$|^${BAR} (?:does not|doesn.?t|will not|won.?t) (?:respond|react|work|do anything)(?: any ?more| again)?$`, 'i'), () => pc('taskbar')],
  [new RegExp(`^(?:restart|re-?launch|re-?open|reboot|re-?start) (.{2,50})$`, 'i'), about('relaunch')],
  [new RegExp(`^(?:close|quit|exit|kill|end|stop|shut down|turn off) (.{2,40}?),? and (?:then )?(?:(?:${AGAIN}) (?:it|that)(?: (?:back )?(?:up|again))*|(?:re-?open|restart|re-?launch)(?: again)?|(?:back )?(?:open|start)(?: (?:back )?up)? again)$|^(?:turn|switch) (.{2,40}?) off and (?:then )?(?:back )?on(?: again)?$`, 'i'), about('relaunch')],
  [new RegExp(`^${RAISE} (?:the )?${OF_PC}priority (?:of|for) (.{2,40})$`, 'i'), (_, way, name) => priority(way, name)],
  [new RegExp(`^${RAISE} (?:the (?=\\S+ priority$))?(.{2,40}?)(?:'?s)? ${OF_PC}priority$`, 'i'), (_, way, name) => priority(way, name)],
  [new RegExp(`^(?:give|set|put|make|change|run|keep|turn) (.{2,40}?)(?:'s)? (?:${OF_PC}priority )?(?:(?:back|to|at|on|in|with|as|a|an|the) )*${LEVEL} ${OF_PC}priority$`, 'i'), (_, name, said) => priority(said, name)],
  [new RegExp(`^(?:set|put|change|turn|make) (?:(?:the )?${OF_PC}priority (?:of|for) (.{2,40}?)|(.{2,40}?)(?:'s| its)? ${OF_PC}priority) (?:(?:to|at|on|back to) )?${LEVEL}$`, 'i'), (_, a, b, said) => priority(said, a ?? b)],
  [/^(?:close|quit|exit|shut) (?:down )?(?:everything(?: else)?|all(?: of)?(?: (?:the|my|other|open))* (?:apps|programs|windows|applications))(?:,? (?:and|but) (?:just |only )?(?:leave|keep)|,? (?:apart|aside) from|,? except(?: for)?|,? but(?: not)?|,? other than|,? besides|,? without|,? that (?:is not|isn.?t|are not|aren.?t)) (.{2,80}?)(?: (?:open|running|alone|on|up|there))?$|^(?:only (?:leave|keep)|(?:leave|keep) (?:only|just|nothing but)) (.{2,80}?) (?:open|running)$/i, others],
];

// Asked before a sentence is cut into steps: “close Spotify and open it again” is one.
function programWords(text) {
  const plain = text.replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();
  for (const [pattern, make] of PROGRAM_WORDS) {
    const found = pattern.exec(plain), made = found && make(...found);
    if (made) return made;
  }
  return undefined;
}

module.exports = { programWords, LEVELS };
