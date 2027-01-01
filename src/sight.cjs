const { around, onlyWords } = require('./small-talk.cjs');
const { likeness } = require('./word-sense.cjs');

// Whether a request can only be answered by looking. Names and text of a window say what it is about for a fraction of the
// time and cost, but not what something looks like. So a request is compared with some that need eyes and with some that
// sound alike but do not.
const LOOKS = [
  'what color is this', 'what is in this picture', 'who is in this photo', 'describe this image', 'what do you see on my screen', 'does this look good', 'which one looks better', 'is this picture blurry', 'what kind of animal is this',
  'what plant is that in the photo', 'what car is this', 'is this drawing good', 'rate my design', 'do these colors match', 'does this outfit look nice', 'is the layout balanced', 'make the drawing look more realistic',
  'add a tree to the painting', 'make the sky in the picture darker', 'crop the photo around the dog', 'remove the person from the picture', 'help me with this game', 'play this level for me', 'play this game for me', 'win the game on my screen', 'what is my next move in chess',
  'solve the puzzle on the screen', 'what does this chart show', 'read this graph', 'click the green icon', 'what shape is this', 'how many people are in the picture', 'how do I look', 'is my face visible on camera', 'what is happening in this video', 'look at this and tell me what it is', 'does this logo look professional',
  'welche farbe hat das auf dem bild', 'was ist auf dem foto zu sehen', 'sieht das gut aus', 'que se ve en esta foto', 'de que color es esto', 'que animal es este en la imagen', 'quelle couleur est sur la photo', 'que voit on sur cette image', 'est ce que ce logo est joli', 'di che colore e questa foto', 'cosa si vede in questa immagine', 'que cor e esta na foto',
];
const READS = [
  'what does this error mean', 'summarize this page', 'what does this say', 'explain this text', 'who sent this message', 'reply to this email', 'translate this', 'what is the price', 'click the save button', 'close this window', 'open the pictures folder', 'find a picture of a dog online', 'send him the photos',
  'make the title red', 'make this text bold', 'change the font', 'make it shorter', 'fix the spelling', 'fill in this form', 'look up the weather', 'see if I have new messages', 'look for a hotel', 'watch for a reply', 'tell me when it is done', 'take a screenshot', 'show me my files', 'play some music', 'play a video', 'open the game', 'start my game library',
  'draw a house', 'paint a picture of a cat', 'sketch a flower for me', 'make a picture of the sea', 'I see', 'that was better before', 'it was fine as it was', 'that looks like a lot', 'why does this not work', 'is this website safe', 'does this document mention a date', 'sort this list', 'turn this into a table', 'copy this', 'delete this line', 'go to the next page', 'scroll down', 'turn that off', 'what should I answer', 'is this review good', 'when does this close', 'explain this code', 'set the screen brightness',
  'was bedeutet dieser fehler', 'fasse diese seite zusammen', 'offne den ordner', 'was kostet das', 'que significa este error', 'resume esta pagina', 'responde a este correo', 'abre la carpeta de fotos', 'que veut dire cette erreur', 'resume cette page', 'ouvre le dossier des photos', 'quel est le prix', 'cosa significa questo errore', 'riassumi questa pagina',
];
// Questions about the world. They sound like a look at something, and a picture of the screen would only cost time.
const KNOWN = [
  'how are you today', 'how is it going', 'who made you', 'what is your name', 'what color is an orange', 'what color are bananas', 'what is the largest animal', 'what do lions eat', 'what is the slowest bird', 'how does an engine work', 'how do airplanes work',
  'what is gravity', 'what is osmosis', 'what is an atom', 'how do plants grow', 'what are the rules of chess', 'how do I get better at chess', 'what is a good strategy in poker', 'how do you win at tennis', 'how many people live in france', 'why is grass green', 'what is the biggest planet',
  'wie geht es dir', 'was ist schwerkraft', 'welche farbe hat eine banane', 'como estas', 'que es la gravedad', 'comment vas tu', 'quel est le plus grand animal', 'come stai', 'como voce esta',
];
const SHOWN = /\b(?:see|picture|image|photo|video|drawing|painting|chart|graph|logo|camera)\b/i;
const SURE = 0.42, APART = 0.11, EITHER = 0.17;

const known = new WeakMap();
const of = (sense, list) => {
  const all = known.get(sense) ?? new Map();
  known.set(sense, all);
  if (!all.has(list)) all.set(list, list.map((text) => sense.of(text)).filter(Boolean));
  return all.get(list);
};
const best = (sense, from, list) => Math.max(...of(sense, list).map((other) => likeness(from, other)));

// A slip in a word would leave only pieces without a meaning: "colr" is taken for "color".
const usual = [...new Set([...LOOKS, ...READS, ...KNOWN].join(' ').toLowerCase().match(/[a-z]{4,}/g))];
const letters = (word) => [...word].sort().join('');
function near(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let from = 0, end = 0;
  while (from < a.length && a[from] === b[from]) from++;
  while (end < Math.min(a.length, b.length) - from && a.at(-1 - end) === b.at(-1 - end)) end++;
  const left = a.slice(from, a.length - end), right = b.slice(from, b.length - end);
  return left.length < 2 && right.length < 2 || left.length === 2 && letters(left) === letters(right);
}
const mended = (text, sense) => text.toLowerCase().replace(/[a-z]{4,}/g, (word) => sense.names.has(word) ? word : usual.find((other) => near(word, other)) ?? word);

function scores(text, sense) {
  const from = sense?.of(mended(text, sense));
  return from ? { looks: best(sense, from, LOOKS), reads: best(sense, from, READS), known: best(sense, from, KNOWN) } : null;
}

function mustLook(text, sense) {
  const found = scores(text, sense);
  if (!found || found.looks < SURE || found.looks <= found.reads + APART) return false;
  // “What animal is that” points at something, and “what is the fastest animal” does not. If it is meant after all, the AI can still look.
  return found.known < found.looks - EITHER || around(text) || SHOWN.test(text) || !onlyWords(text);
}

module.exports = { mustLook, scores };
