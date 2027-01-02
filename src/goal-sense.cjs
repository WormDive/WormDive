const { theSense, meant } = require('./nearest.cjs');
const { likeness } = require('./word-sense.cjs');
const { distance } = require('./match.cjs');

// What somebody means about the things they are in the middle of. Two questions, and neither is a list of sentences: which of the goals do the words
// name, and does the rest of the sentence sound like going on with something or like a request of its own? For the second one the name is taken
// out, so “the crowns” and “my taxes” are asked about in the same way.
const SELF = 'the project';
const GOES_ON = ['continue with the project', 'let us work on the project tonight', 'time for the project', 'get back to the project', 'I have some time for the project', 'how about the project', 'do some more of the project', 'let us finish the project', 'ready for the project', 'the project again', 'I need to get the project done', 'I feel like doing the project', 'we should really deal with the project', 'back at it with the project', 'let us do the project', 'okay the project now', 'want to do the project', 'I still have to do the project', 'let us go on with the rest of the project', 'I have to get through the project', 'spend the evening on the project', 'help me with the project again'];
const ASKS = ['where are we with the project', 'what is left of the project', 'how far are we with the project', 'what is the state of the project', 'what about the project', 'did we ever finish the project', 'what was next in the project', 'how is the project going', 'is the project done yet', 'what is up with the project', 'what else do we have to do for the project', 'the project, where was I', 'how does the project look', 'is the project close to being done', 'so about the project'];
// The name is in these too, and they still are about something else.
const APART = ['open the project folder', 'show me the project', 'print the project', 'send the project to a friend', 'what is a project', 'how much does the project cost', 'what does the project mean', 'how do you spell project', 'find a new project near me', 'play the project', 'take a project', 'delete the project', 'rename the file to project', 'move the file to the project', 'search for projects', 'who was the first project', 'is the project folder empty', 'write a message about the project', 'translate this to project', 'close the project', 'make the text project', 'where can I buy a project', 'how old is the project', 'set a project', 'read the project to me', 'tell me about projects',
  'what is the project rate', 'copy the project', 'build a project with three columns', 'find the message from the project', 'order a project', 'what is the project called', 'how long is a project usually', 'when is the project', 'show me projects in another country', 'what do projects eat', 'clean the project', 'open my project', 'check my projects', 'the mouse to the left', 'open the browser', 'turn the volume down', 'what time is it', 'how is the weather', 'close this window', 'take a screenshot', 'look up something on the web', 'write an email', 'put this file on the desktop', 'open the project again', 'print the project again', 'send the project again', 'next project', 'the project back', 'what did the project say', 'is there another project here', 'go to the next project', 'zoom in on the project', 'play the project again'];

const fold = (text) => String(text).normalize('NFKD').replace(/\p{Mn}/gu, '').toLowerCase();
const split = (text) => [...String(text).matchAll(/[\p{L}\p{N}]+(?:['’]\p{L}+)?/gu)].map(({ 0: word, index }) => ({ word: fold(word).replace(/['’]\p{L}+$/u, ''), from: index, to: index + word.length }));
// Words that name nothing, in the languages that are used most
const SMALL = new Set(('a an the this that these those my our your his her its their some any all more most much many few little bit other another new old one two three first last next to of in on at by for from with about into onto out up down off over through between and or but so as if then than it i you we they he she me us him them be is are was were been am do does did done have has had can could will would should shall must may might not no yes ok okay please just now still again back here there where what when how why who which let lets get got go gone going come make made take put keep thing things stuff time way day today tonight tomorrow '
  + 'der die das den dem des ein eine einen einem einer und oder mit bei von vom zu zum zur in im an am auf aus für ist sind war wir ich du es was wie wo wer noch mal nicht alles mein meine unser unsere lass uns '
  + 'el la los las lo un una unos unas y o con de del en para por que es son mi mis su al se me nos como donde todo le les des du et ou avec dans pour sur ce cette est sont mon ma mes notre on je tu il elle nous qui au aux il gli i e di da con per che mio mia o os as um uma e com do da no na').split(' ').map(fold));
const stemOf = (word) => word.length > 4 ? word.replace(/(?:ing|ern|en|ed|es|er|s|e|n)$/, '').replace(/([^aeiou])\1$/, '$1') : word.length === 4 ? word.replace(/[es]$/, '') : word;
// How a word sounds, for what speech recognition got wrong: “foe toes” and “photos”.
const soundOf = (word) => word.replace(/ph/g, 'f').replace(/[ck]+|q/g, 'k').replace(/[sz]+/g, 's').replace(/d(?=t)|t(?=d)/g, '').replace(/[aeiouyhw]/g, '').replace(/(.)\1+/g, '$1');

// How much two words are the same one: 1 for the same, less for one that was misheard or means something like it.
const ALIKE = 0.5;
function same(a, b) {
  if (a === b || stemOf(a) === stemOf(b)) return 1;
  if (Math.min(a.length, b.length) > 3 && (a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) < 4) return 0.9;
  if (Math.min(a.length, b.length) > 4 && a[0] === b[0] && distance(a, b) <= (Math.max(a.length, b.length) > 7 ? 2 : 1)) return 0.85;
  if (Math.min(a.length, b.length) > 5 && soundOf(a).length > 2 && soundOf(a) === soundOf(b)) return 0.8;
  if (!theSense() || a.length < 3 || b.length < 3) return 0;
  const [one, other] = [a, b].map((word) => meant(word)), near = one.of && other.of ? likeness(one.of, other.of) : 0;
  return near >= ALIKE ? Math.min(0.85, near) : 0;
}
// A rare word says more about a goal than a common one.
const weightOf = (word) => theSense() ? Math.min(1.5, Math.max(0.3, meant(word).words.reduce((sum, { size }) => sum + size, 0))) : 1;

// { score, text }: how clearly a sentence names a goal, from 0 to about 1, and the sentence with the name taken out. parts: [{ text, worth }], the goal itself, its next step, and so on.
function named(said, parts) {
  const all = split(said), goal = parts.flatMap(({ text, worth }) => split(text).filter(({ word }) => word.length > 1 && !SMALL.has(word)).map(({ word }) => ({ word, worth }))), hits = new Map();
  for (let i = 0; i < all.length; i++) for (const size of [1, 2]) {
    const run = all.slice(i, i + size), word = run.map((one) => one.word).join('');
    if (run.length < size || run.some((one) => SMALL.has(one.word)) || word.length < 3) continue;
    for (const one of goal) {
      // Two words count as one only when they are the same one in pieces.
      const near = size === 1 ? same(word, one.word) : one.word.length > 4 && (stemOf(word) === stemOf(one.word) || soundOf(word).length > 2 && soundOf(word) === soundOf(one.word)) ? 0.8 : 0, value = near * one.worth;
      if (value > (hits.get(i)?.value ?? 0)) hits.set(i, { value, size, word: one.word });
    }
  }
  if (!hits.size) return { score: 0, text: said };
  const values = [...hits.values()].sort((a, b) => b.value - a.value);
  let left = '', at = 0;
  for (const [i, { size }] of [...hits].sort(([a], [b]) => a - b)) {
    if (all[i].from < at) continue;
    left += said.slice(at, all[i].from) + SELF;
    at = all[i + size - 1].to;
  }
  // “Move back” is an order, and only by chance a word of the goal. A name at the start stands alone, or with a comma.
  const order = hits.size === 1 && hits.has(0) && all.length > 1 && !/s$/.test(all[0].word) && !/^\s*[^\s\p{L}\p{N}]/u.test(said.slice(all[0].to)) && !/^(?:again|time|stuff)$/.test(all[1].word);
  const text = (left + said.slice(at)).replace(/\b(?:the|my|our|a|an|this|that|these|those|them|some)\s+(?=the project)/gi, '').replace(/the project(?:(?:\s+(?:of|for|about|by|in|the|and))*\s+the project)+/gi, SELF);
  return { order, score: values[0].value + 0.15 * values.slice(1).filter(({ word }) => word !== values[0].word).reduce((sum, { value }) => sum + value, 0), text };
}

const mean = (list, count) => list.sort((a, b) => b - a).slice(0, count).reduce((sum, one) => sum + one, 0) / count;
const close = (text, examples) => { const { of } = meant(text.toLowerCase()); return of ? mean(examples.map((one) => likeness(of, meant(one.toLowerCase()).of)), 3) : 0; };
// { on, asks, apart }: how much a sentence without its name sounds like each of them. Null without the word model.
const soundsLike = (text) => theSense() ? { on: close(text, GOES_ON), asks: close(text, ASKS), apart: close(text, APART) } : null;

module.exports = { named, soundsLike, SMALL, split, fold };
