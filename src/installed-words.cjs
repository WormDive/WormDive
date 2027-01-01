// "What apps do I have installed", "uninstall Blender", "is Blender up to date". Every rule covers the whole sentence, and what is no name of an app is left to the AI.
const PC = '(?:my |this |the )?(?:computer|pc|laptop|machine|system|desktop computer)';
const HERE = `(?: (?:on|onto|in|for) ${PC})?`;
const APPS = '(?:apps?|programs?|applications?|software|games?)';
const SUFFIX = / (?:app|program|application|software)$/;
const PRESENT = '(?: (?:right )?now| at the moment)?';
const step = (target, act, text) => ({ do: 'pc', target, act, ...(text && { text }) });

// Words that point at something, and things that are no app although people install, update, or remove them as well.
const VAGUE = /^(?:it|this|that|these|those|them|one|some|something|everything|anything|nothing|an?|all|any|every|each|another|more|new|old|latest|last|next|other|both|me|us|him|her|you|your|our|his|their|whatever|which|what)\b/;
const THINGS = /\b(?:updates?|upgrades?|drivers?|plug-?ins?|extensions?|add-?ons?|mods?|skills?|packages?|dependenc(?:y|ies)|librar(?:y|ies)|fonts?|themes?|modules?|certificates?|patch(?:es)?|dlcs?|language packs?|requirements|firmware|bios|files?|folders?|documents?|pictures?|photos?|images?|videos?|music|songs?|downloads?|screenshots?|history|cookies|cache|virus(?:es)?|malware|adware|spyware|bloatware|junk|duplicates?|data|passwords?|accounts?|shortcuts?|icons?|status|profile|resume|cv|readme|changelog|website|page|list|table|calendar|lights?|cameras?|wormdive)\b|^(?:windows(?: ?1[01])?|apps|programs|games|software|applications|app|program|game)$|^(?:my |this |the )?(?:computer|pc|laptop|machine|system|phone|tv)$/;
// More than one app, a condition, a place, or a whole sentence.
const MORE = /[,;:?!"“”]|\b(?:and|or|then|but|with|without|from|in|on|to|when|once|if|after|before|because|unless|until|using|via|through|so|instead|again|is|are|was|were|not|i|my|that|who|today|tomorrow|tonight|later)\b/;

// The name of an app, or null. said: the sentence already says that it is an app.
function named(text, said) {
  let name = text.trim().replace(/^["“](.+)["”]$/, '$1'), sure = said;
  if (SUFFIX.test(name)) { name = name.replace(SUFFIX, ''); sure = true; }
  if (/^(?:the|my) /.test(name)) { if (!sure) return null; name = name.replace(/^(?:the|my) /, ''); }
  return !name || name.length > 60 || name.split(' ').length > 5 || VAGUE.test(name) || THINGS.test(name) || MORE.test(name) ? null : name;
}
// make: the step for a name, which is the first group that was found.
const about = (target, said) => (_, ...groups) => { const name = named(groups.find(Boolean) ?? '', said); return name && step(target, 'one', name); };

const RULES = [
  // Which there are
  [new RegExp(`^(?:what|which)(?: all)? ${APPS} (?:do i have(?: installed)?|have i (?:got )?installed|have i got|are installed|is installed|did i install)${HERE}${PRESENT}$|^(?:what|which) ${APPS} are (?:there )?on ${PC}$|^what(?:.?s| is) installed on ${PC}$`), () => step('installed', 'all')],
  [new RegExp(`^(?:show|list|tell|give|name)(?: me)? (?:a list of )?(?:all )?(?:of )?(?:my |the )?(?:installed ${APPS}|${APPS} (?:that are |i have |that i have )?installed|${APPS} i have)${HERE}$|^how many ${APPS} (?:do i have|are|have i got)(?: installed)?${HERE}$`), () => step('installed', 'all')],
  [new RegExp(`^(?:do i have|have i got|is there|did i install) (.+?) installed${HERE}$|^is (.+?) (?:already )?installed${HERE}$|^(?:what|which) version of (.+?) (?:do i have|is installed|is on ${PC}|have i got)(?: installed)?${HERE}$`), about('installed')],
  // How big they are
  [new RegExp(`^(?:what|which)(?: of my)? ${APPS} (?:is|are|takes?|uses?|needs?|eats?|has|have)(?: up)? (?:the )?(?:biggest|largest|heaviest|most (?:disk |storage |hard drive |drive )?(?:space|storage|room))${HERE}$|^what(?:.?s| is| are) (?:my |the )(?:biggest|largest) ${APPS}(?: (?:i have|installed))?${HERE}$`), () => step('app sizes', 'all')],
  [new RegExp(`^(?:(?:show|list|tell|give)(?: me)? )?(?:my |the )?(?:biggest|largest) (?:installed )?${APPS}(?: (?:i have|installed))?${HERE}$|^(?:show|list|sort)(?: me)? (?:my |the )?(?:installed )?${APPS} by size$|^how (?:big|large) are my ${APPS}$`), () => step('app sizes', 'all')],
  [new RegExp(`^how much (?:disk |storage |drive )?(?:space|storage|room) (?:does|is) (.+?) (?:take|takes|taking|use|using|need)(?: up)?${HERE}$`), about('app sizes')],
  [new RegExp(`^how (?:big|large) is (?:the |my )?(.+?) (?:app|program|application)${HERE}$|^how (?:big|large) is the (?:app|program|application) (.+)$`), about('app sizes', true)],
  // Whether there is something newer
  [new RegExp(`^(?:are|is) (?:all )?(?:of )?my (?:installed )?${APPS} (?:all )?up to date$|^do (?:any of )?my ${APPS} (?:need|have)(?: an| any)? (?:updates?|updating)$|^(?:what|which)(?: of my)? ${APPS} (?:need|needs|have|has|can get|are missing)(?: an| any)? updates?(?: available)?$|^(?:what|which)(?: of my)? ${APPS} (?:are|is) (?:outdated|out of date|not up to date)$`), () => step('updates', 'all')],
  [new RegExp(`^(?:check|look) (?:for (?:${APPS} updates|updates (?:for|of|to) (?:all )?(?:of )?my ${APPS})|(?:if|whether) my ${APPS} (?:are up to date|need updates|have updates)|my ${APPS} for updates)$|^are there (?:any )?(?:new )?(?:${APPS} updates|updates for my ${APPS})$`), () => step('updates', 'all')],
  [/^(?:check (?:if|whether) |see (?:if|whether) )?(?:is )?(.+?) (?:is )?(?:up to date|outdated|out of date|on the (?:latest|newest) version)$|^(?:is there|are there) (?:an?|any) (?:(?:new|newer) )?(?:version|updates?) (?:of|for|to) (.+)$|^does (.+?) (?:need|have) an update$|^(?:do i have|am i on) the (?:latest|newest|current) version of (.+)$|^check (?:for updates (?:for|of|to) (.+)|(.+) for updates)$/,
    (all, ...groups) => /^(?:is|check|see|are|does|do|am) /.test(all) && about('updates')(all, ...groups)],
  // Change them
  [new RegExp(`^(?:update|upgrade) (?:all )?(?:of )?(?:my |the )?(?:installed )?(?:apps|programs|applications|software|games)${HERE}$|^(?:update|upgrade) every (?:app|program)${HERE}$|^(?:bring|get) (?:all )?(?:of )?my (?:apps|programs|applications|software) up to date$|^install (?:all )?(?:the |my |any )?(?:app|program|software) updates$`), () => step('update', 'all')],
  [/^(?:update|upgrade) (.+?) to the (?:latest|newest|current|new) version$|^(?:bring|get) (.+?) up to date$|^(?:get|install|download)(?: me)? the (?:latest|newest|new) update (?:for|of) (.+)$/, about('update')],
  [/^(?:update|upgrade) the (?:app|program|application) (.+)$|^(?:update|upgrade) (?:the |my )?(.+?) (?:app|program|application)$/, about('update', true)],
  [new RegExp(`^(?:uninstall|deinstall|un-install) (?:the (?:app|program|application|game) )?(.+?)(?: (?:from|off|on) ${PC})?(?: (?:completely|entirely|for good|permanently))?$`), (all, name) => about('uninstall', / the (?:app|program|application|game) \S/.test(all))(all, name)],
  [new RegExp(`^(?:completely )?(?:remove|delete|get rid of|take|wipe) (?:the (?:app|program|application) )?(.+?) (?:from|off) ${PC}(?: (?:completely|entirely|for good|permanently))?$`), about('uninstall')],
  [/^(?:remove|delete) the (?:app|program|application) (.+)$|^(?:remove|delete) the (.+?) (?:app|program|application)$/, about('uninstall', true)],
  [new RegExp(`^(?:(?:download|get) and )?install (?:me )?(?:the (?:app|program|application|game) )?(.+?)${HERE}$`), (all, name) => about('install', / the (?:app|program|application|game) \S/.test(all))(all, name)],
  [new RegExp(`^(?:download|get)(?: me)? the (?:app|program|application) (.+?)${HERE}$|^(?:download|get)(?: me)? the (.+?) (?:app|program|application)${HERE}$`), about('install', true)],
];

function installedWords(text) {
  const small = text.toLowerCase().replace(/[’]/g, "'").replace(/[.!?]+$/, '').replace(/\s+/g, ' ').trim();
  for (const [pattern, make] of RULES) {
    const found = pattern.exec(small), made = found && make(...found);
    if (made) return made;
  }
  return undefined;
}

module.exports = { installedWords };
