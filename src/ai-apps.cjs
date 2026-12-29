const { providers } = require('./providers.cjs');

// "Ask Grok what it thinks": another AI is to answer, in its own app. Which AIs there are comes from the list of companies, and
// which apps are here from this PC, so a new one needs nothing here.
const compact = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
// AIs that people have as an app but that have no entry in the list of companies. word: the name is also an ordinary word.
// The app of Cursor has been called Grok Build since November 2026. It is for code, unlike Grok.
const MORE = [{ name: 'Cursor', also: ['Grok Build'], word: true }, { name: 'Perplexity', also: [] }, { name: 'Copilot', also: ['Microsoft Copilot'] }];
const AIS = [...[...new Map(Object.values(providers).filter(({ base, client }) => base || client)
  .map(({ label, also = [] }) => [label.replace(/ API$/, ''), also])).entries()].map(([name, also]) => ({ name, also })), ...MORE];
// "The cursor" is the one of the mouse, and so is one that has keys, a size, or a place to go.
const WORD = [/\b(?:the|my|a|this|that|your|mouse|text)\s+$/i, /^\s*(?:keys?|pointer|size|speed|colou?r|position|theme|style|(?:to )?(?:move|jump|blink|hover|go|point)|to the|in the|on the|at the|over|up|down|left|right)\b/i];

// Something else that merely has the name in it, and requests in which the name belongs to what is written or looked up.
const THING = /^['’]?s?\s*(?:api|code|key|plan|account|subscription|extension|website|folder|file|window|tab|icon|settings|app (?:store|page)|plus|pro|support|ads?|quest|team|stock)\b/i;
// "Claude Dupont" is a person.
const PERSON = /^ (?!I\b)\p{Lu}\p{Ll}+/u;
const OTHER = /^\W*(?:(?:please|can you|could you|hey|ok|okay)[\s,]+)*(?:message|text|e-?mail|type|write down|note|remind|remember|search|google|look up|play|open|close|launch|start|install|uninstall|download|minimi[sz]e|maximi[sz]e|switch)\b(?!.*\b(?:and|then)\b)/i;
const SITE = /\b(?:web ?site|web page|browser|online|on the web|\w+\.(?:com|ai))\b/i;
// Another name of an AI can be a band or a company, so it counts only where something is asked.
const PLAIN = /\b(?:ask|asking|consult|tell)\s+(?:(?:my|the|both|either|also)\s+)*$/i;
const JOINED = '(?:\\s*(?:,|and|or|&|plus)\\s*)+';

// The words between the start of the sentence and the name say whether it is asked, or only mentioned.
const ASKED = [
  /\b(?:ask|asking|consult|query|prompt|tell|try|using|via)\s+(?:(?:my|the|both|either|also)\s+)*$/i,
  /\buse\s+(?:(?:my|the|both)\s+)*$/i,
  /\b(?:give|send|hand|pass|run|forward|paste|put|show|delegate|assign|leave|feed|throw|bring|pose|ask)\b.*\b(?:to|by|past|into|through|for)\s+(?:my |the )?$/i,
  /\b(?:check|make|write|draft|create|generate|work|talk|chat|brainstorm|solve|translate|summari[sz]e|compare|do|get|double.?check|verify|discuss)\b.*\b(?:with|from|by|between)\s+(?:my |the |both )?$/i,
  /\b(?:talk|speak|chat|write|turn)\s+to\s+(?:my |the |both )?$/i,
  /\b(?:want|need|like|love)\b.*\b(?:from|by)\s+(?:my |the )?$/i,
  /\b(?:between|compare)\s+(?:my |the )?$/i,
];
// "Have Claude write it", but not "I have Claude".
const LETS = /(?<!\b(?:i|we|they|you|he|she|who|don.t|do not)\s+(?:already\s+|also\s+)?)\b(?:have|get|let|make|want|need|like)\s+(?:my |the |both )?$/i;
const WORKS = /^\s+(?:to\s+)?(?!(?:installed|open|already|on|in|running|and|or|is|was|for|here|too)\b)[a-z]{2,}/i;
const THINKS = /^(?:['’]s?\s+(?:opinion|take|view|answer|thoughts?|idea|version|advice|feedback|help)|\s+(?:thinks?|says?|would say|knows?|can (?:help|do|solve|figure)|comes? up with|suggests?|recommends?|makes? of))\b/i;

// One letter that was heard or typed wrong. The first one has to be right, and a short word is too easily another one.
function near(said, name) {
  if (said.length < 5 || name.length < 4 || Math.abs(said.length - name.length) > 1) return false;
  let from = 0, end = 0;
  const least = Math.min(said.length, name.length);
  while (from < least && said[from] === name[from]) from++;
  while (end < least - from && said.at(-1 - end) === name.at(-1 - end)) end++;
  return from > 0 && said.length - from - end <= 1 && name.length - from - end <= 1;
}

const called = (said) => (AIS.find(({ name, also }) => [name, ...also].some((one) => compact(one) === said)) ?? AIS.find(({ name }) => near(said, compact(name))))?.name;

// Where the names are said: [{ name, from, to }]. A name can be heard as two words, such as "deep seek".
function mentions(text) {
  const words = [...text.matchAll(/[\p{L}\p{N}]+/gu)], found = [];
  for (let i = 0; i < words.length; i++) {
    for (const count of [3, 2, 1]) {
      const part = words.slice(i, i + count);
      if (part.length < count) continue;
      const from = part[0].index, to = part.at(-1).index + part.at(-1)[0].length;
      if (/[.,;:!?'’\n]/.test(text.slice(from, to))) continue;
      const said = compact(text.slice(from, to)), name = called(said);
      if (!name) continue;
      found.push({ name, from, to, word: said === compact(name) && MORE.some((ai) => ai.name === name && ai.word),
        plain: !near(said, compact(name)) && said !== compact(name) && !MORE.some((ai) => ai.name === name) });
      i += count - 1;
      break;
    }
  }
  return found;
}

// The app of an AI among the installed ones: its own name, or else the shortest that begins with it, such as "Grok Bot".
function appOf(name, installed) {
  const names = [name, ...AIS.find((ai) => ai.name === name)?.also ?? []];
  const same = names.map((one) => installed.find((app) => compact(app) === compact(one))).find(Boolean);
  return same ?? installed.filter((app) => names.some((one) => app.toLowerCase().startsWith(one.toLowerCase() + ' ')) && !/\b(?:uninstall|manual|help|readme|website|settings|code|harness|cli|build|quest|horizon)\b/i.test(app)).sort((a, b) => a.length - b.length)[0] ?? null;
}

// Which AIs are to do or answer something: { asked: [{ name, app }], site }, or null. app is null when it is not on this PC.
function askedAi(raw, installed = []) {
  const text = raw.replace(/“[^”]*”|"[^"]*"/g, (part) => ' '.repeat(part.length));
  if (OTHER.test(text)) return null;
  const said = mentions(text), own = /\b(?:ask|consult)\s+(?:(?:my|the)\s+)?(.{4,60})/i.exec(text)?.[1];
  // An app of a company that is not in the list counts only right after "ask".
  const extra = own && !said.length ? installed.find((app) => compact(app).length > 3 && own.toLowerCase().startsWith(app.toLowerCase()) && !/^[\p{L}\p{N}]/u.test(own.slice(app.length))) : null;
  if (extra) return { asked: [{ name: extra, app: extra }], site: false };
  const asked = [], add = (name) => { if (!asked.some((one) => one.name === name)) asked.push({ name, app: appOf(name, installed) }); };
  let before = null;
  for (const one of said) {
    const ahead = text.slice(0, one.from).split(/[.!?\n]\s+/).at(-1), after = text.slice(one.to);
    const linked = before && new RegExp('^' + JOINED + '$', 'i').test(text.slice(before.to, one.from).replace(/\b(?:my|the)\b/gi, ''));
    before = null;
    if (one.word && (WORD[0].test(ahead) || WORD[1].test(after))) continue;
    if (THING.test(after) || PERSON.test(after) || one.plain && !linked && !PLAIN.test(ahead) && !THINKS.test(after)) continue;
    if (!linked && !ASKED.some((words) => words.test(ahead)) && !(LETS.test(ahead) && WORKS.test(after)) && !(THINKS.test(after) && !/\b(?:do|does|did) you\b/i.test(ahead))) {
      // In "have Claude and Grok write it", what they are to do follows the last name.
      let last = one, rest;
      while ((rest = new RegExp('^' + JOINED, 'i').exec(text.slice(last.to)))) {
        const next = said.find(({ from }) => from === last.to + rest[0].length);
        if (!next) break;
        last = next;
      }
      if (last === one || !LETS.test(ahead) || !WORKS.test(text.slice(last.to))) continue;
    }
    before = one;
    add(one.name);
  }
  if (!asked.length) {
    const [, name] = /\bwhat (?:does|do|would|did) (.+?) (?:think|say|make of|suggest|recommend|answer)\b/i.exec(text) ?? [];
    const one = name && mentions(name)[0];
    if (!one) return null;
    add(one.name);
  }
  return { asked, site: SITE.test(text) };
}

// The other AI apps on this PC, for when the one that was named is not.
const aiApps = (installed) => AIS.map(({ name }) => ({ name, app: appOf(name, installed) })).filter(({ app }) => app);

const HOW = ' Start a new conversation there unless the user means one that is open. Send the request so that it stands alone, wait until the answer has stopped growing, read all of it, and tell the user what it says. Do not answer in its place. If it wants a sign-in or a payment, stop and say so.';
const quote = (name) => '“' + name + '”';

// What the AI that leads is told, or an answer when nothing is left to do. ask(question, choices) returns the choice or nothing.
async function sendToAi(text, installed, ask) {
  const wanted = askedAi(text, installed);
  if (!wanted) return null;
  const { asked, site } = wanted, here = asked.filter(({ app }) => app), missing = asked.filter(({ app }) => !app).map(({ name }) => name);
  if (site) return { note: 'The user wants ' + asked.map(({ name }) => name).join(' and ') + ' to do or answer this, on its website.' + HOW };
  if (here.length) return { note: 'The user wants another AI to do or answer this, in its app on this PC: ' + here.map(({ name, app }) => name === app ? quote(app) : quote(app) + ' (' + name + ')').join(' and ') + '. Open it with open_app.' + HOW +
    (missing.length ? ' ' + missing.join(' and ') + ' has no app on this PC. Go on without it, do not look for it, and say so at the end.' : '') };
  const [other] = aiApps(installed), who = missing.join(' and ');
  const answer = await ask('There is no app for ' + who + ' on this PC. What should I do?', ['Use the website', ...(other ? ['Ask ' + other.app] : []), 'Never mind']);
  if (answer === 'Use the website') return { note: 'The user wants ' + who + ' to do or answer this, on its website, because there is no app for it on this PC.' + HOW };
  if (other && answer === 'Ask ' + other.app) return { note: 'The user agreed to let ' + other.name + ' do or answer this instead of ' + who + ', in its app ' + quote(other.app) + '. Open it with open_app.' + HOW };
  return { answer: 'Okay, I’ll leave it.' };
}

module.exports = { askedAi, sendToAi, aiApps };
