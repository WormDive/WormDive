// Plain changes to the selected text that follow fixed rules: its letters, its lines, and how much of it there is. Nothing here needs to know what
// the text says. Whatever does, such as making it shorter or friendlier, is for the AI.
const segments = (text, granularity) => [...new Intl.Segmenter(undefined, { granularity }).segment(text)];
const SMALL = new Set('a an and as at but by for from in into nor of on onto or over so the to up via with yet'.split(' '));
const byLine = (work) => (text) => {
  const end = /\r\n/.test(text) ? '\r\n' : /\r/.test(text) ? '\r' : '\n', last = /(?:\r\n|\r|\n)$/.test(text);
  return work((last ? text.replace(/(?:\r\n|\r|\n)$/, '') : text).split(/\r\n|\r|\n/)).join(end) + (last ? end : '');
};
const first = (word) => word.charAt(0).toLocaleUpperCase() + word.slice(1);
const CHANGES = {
  upper: [(text) => text.toLocaleUpperCase(), 'put it in capitals'],
  lower: [(text) => text.toLocaleLowerCase(), 'put it in small letters'],
  first: [(text) => text.replace(/\p{L}/u, (letter) => letter.toLocaleUpperCase()), 'began it with a capital'],
  title: [(text) => { let begins = true; return text.replace(/[\p{L}\p{M}\p{N}'’]+|[.!?:\n]/gu, (word) => { if (/^[.!?:\n]$/.test(word)) { begins = true; return word; } const small = !begins && SMALL.has(word.toLowerCase()); begins = false; return small ? word.toLowerCase() : first(word); }); }, 'put it in title case'],
  sentence: [(text) => { let begins = true; return text.toLocaleLowerCase().replace(/\p{L}|[.!?\n]/gu, (sign) => { if (/[.!?\n]/.test(sign)) { begins = true; return sign; } if (!begins) return sign; begins = false; return sign.toLocaleUpperCase(); }).replace(/\bi\b(?=['’\s.,!?]|$)/g, 'I'); }, 'put it in sentence case'],
  sort: [byLine((lines) => [...lines].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))), 'sorted the lines'],
  'sort back': [byLine((lines) => [...lines].sort((a, b) => b.localeCompare(a, undefined, { numeric: true, sensitivity: 'base' }))), 'sorted the lines backwards'],
  reverse: [byLine((lines) => [...lines].reverse()), 'turned the order of the lines around'],
  empty: [byLine((lines) => lines.filter((line) => line.trim())), 'removed the empty lines'],
  double: [byLine((lines) => [...new Set(lines)]), 'removed the lines that were there twice'],
  join: [(text) => text.trim().split(/\s*(?:\r\n|\r|\n)\s*/).filter(Boolean).join(' '), 'put it on one line'],
  spaces: [byLine((lines) => lines.map((line) => line.replace(/(\S)[ \t]{2,}/g, '$1 ').trimEnd())), 'removed the extra spaces'],
  quotes: [(text) => { const [, before, inside, after] = /^(\s*)([^]*?)(\s*)$/.exec(text); return before + '"' + inside + '"' + after; }, 'put it in quotes'],
  brackets: [(text) => { const [, before, inside, after] = /^(\s*)([^]*?)(\s*)$/.exec(text); return before + '(' + inside + ')' + after; }, 'put it in brackets'],
  numbers: [byLine((lines) => { let count = 0; return lines.map((line) => line.trim() ? ++count + '. ' + line.trimStart() : line); }), 'numbered the lines'],
  bullets: [byLine((lines) => lines.map((line) => line.trim() ? '• ' + line.trimStart() : line)), 'put a bullet before each line'],
};

const IT = '(?:it|this|that|these|those|(?:the |this |that |my )?(?:selected |highlighted )?(?:text|selection|words?|sentences?|paragraphs?|lines?|title|heading|list|part)|what i(?:.ve)? (?:selected|highlighted)|the selection)';
const LINES = '(?:(?:these|those|the|this|my)(?: selected)? )?(?:lines|list)';
const RULES = [
  [`(?:make|put|turn|change|convert|set) ${IT} (?:in |into |to |in to )?(?:all )?(?:caps|capitals|capital letters|upper ?case)`, 'upper'],
  [`(?:make|put|turn|change|convert|set) ${IT} (?:in |into |to |in to )?(?:all )?(?:lower ?case|small letters)`, 'lower'],
  [`(?:upper ?case|all caps) ${IT}`, 'upper'], [`lower ?case ${IT}`, 'lower'], [`capitali[sz]e ${IT}`, 'first'], [`capitali[sz]e the first letter(?: of ${IT})?`, 'first'], [`capitali[sz]e the first letter of (?:every|each) word(?: (?:in|of) ${IT})?|make (?:every|each) word (?:start|begin) with a capital(?: letter)?`, 'title'], [`capitali[sz]e (?:every|each) word(?: (?:in|of) ${IT})?`, 'title'],
  [`(?:make|put|turn|change|convert|set) ${IT} (?:in |into |to |in to )?title case`, 'title'], [`(?:make|put|turn|change|convert|set) ${IT} (?:in |into |to |in to )?sentence case`, 'sentence'],
  [`(?:sort|alphabeti[sz]e|order) (?:${LINES}|${IT})(?: alphabetically| in alphabetical order| by (?:name|alphabet)| a to z| from a to z)?`, 'sort'],
  [`(?:put|arrange) (?:${LINES}|${IT}) in(?:to)? alphabetical order`, 'sort'], [`sort (?:${LINES}|${IT}) (?:backwards|in reverse(?: order)?|descending|(?:from )?z to a)`, 'sort back'],
  [`(?:reverse|flip) (?:the order of )?${LINES}`, 'reverse'],
  [`(?:remove|delete|get rid of|take out|strip) (?:all )?(?:the |any )?(?:empty|blank) lines(?: (?:in|from) ${IT})?`, 'empty'],
  [`(?:remove|delete|get rid of|take out) (?:all )?(?:the |any )?(?:duplicate|double|repeated) lines(?: (?:in|from) ${IT})?`, 'double'],
  [`(?:remove|delete|get rid of|take out) (?:all )?(?:the |any )?(?:extra|double|unneeded) spaces(?: (?:in|from) ${IT})?`, 'spaces'],
  [`(?:remove|delete|get rid of|take out) (?:all )?(?:the )?line breaks(?: (?:in|from) ${IT})?|(?:join|merge) ${LINES}|(?:put|make) ${IT} (?:all )?(?:on(?:to)?|into) one line`, 'join'],
  [`(?:put|wrap) ${IT} in (?:double )?(?:quotes|quotation marks)|put (?:quotes|quotation marks) around ${IT}`, 'quotes'],
  [`(?:put|wrap) ${IT} in (?:brackets|parentheses)|put (?:brackets|parentheses) around ${IT}`, 'brackets'],
  [`number ${LINES}|(?:make|turn) ${IT} (?:into )?a numbered list`, 'numbers'], [`(?:make|turn) ${IT} (?:into )?a (?:bullet(?:ed)?(?: point)?|bullet points) list|(?:make|turn) ${IT} into bullet points|put bullets (?:before|in front of) ${LINES}`, 'bullets'],
  [`count (?:the |all (?:the )?)?(words|characters|letters|lines|sentences)(?: (?:in|of) ${IT})?|how many (words|characters|letters|lines|sentences) (?:are (?:there )?|is |does |do )?(?:in )?${IT}(?: have| has)?|(?:what(?:.s| is) )?(?:the )?(word|character|letter|line) count(?: (?:of|for|in) ${IT})?`, 'count'],
].map(([words, change]) => ({ words: new RegExp('^(?:' + words + ')$', 'i'), change }));

// { change, what } for a request, or null.
function textWork(text) {
  for (const { words, change } of RULES) {
    const match = words.exec(text);
    if (match) return { change, ...(change === 'count' && { what: (match[1] ?? match[2] ?? match[3]).toLowerCase().replace(/s?$/, 's') }) };
  }
  return null;
}

function counted(text, what) {
  const words = segments(text, 'word').filter(({ isWordLike }) => isWordLike).length, signs = segments(text.replace(/\r\n|\r|\n/g, ''), 'grapheme');
  const some = (count, name) => count.toLocaleString('en-US') + ' ' + (count === 1 ? name.replace(/s$/, '') : name);
  if (what === 'characters') return some(signs.length, 'characters') + ', or ' + signs.filter(({ segment }) => segment.trim()).length.toLocaleString('en-US') + ' without spaces.';
  return some({ words, letters: signs.filter(({ segment }) => /\p{L}/u.test(segment)).length, lines: text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/).length, sentences: segments(text, 'sentence').filter(({ segment }) => /[\p{L}\p{N}]/u.test(segment)).length }[what], what) + '.';
}

const changed = (text, change) => CHANGES[change][0](text);
module.exports = { textWork, changed, counted, told: (change) => CHANGES[change][1] };
