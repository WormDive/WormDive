const { spoken } = require('./meeting.cjs');
const { languageName } = require('./translate.cjs');

const RATE = 16000, LONGEST = 35, USUAL = 15, WAIT = 3000;

// The newest part of the sound, cut where it is quietest near the wanted length, so that it does not begin inside a word.
function newest(audio, seconds) {
  const wanted = seconds * RATE, step = RATE / 20;
  if (audio.length <= wanted + 2 * RATE) return audio;
  const middle = audio.length - wanted;
  let best = middle, least = Infinity;
  for (let at = Math.max(0, middle - 4 * RATE); at < middle + 2 * RATE && at + step <= audio.length; at += step) {
    let sum = 0;
    for (let i = at; i < at + step; i++) sum += audio[i] ** 2;
    if (sum < least) { least = sum; best = at; }
  }
  return audio.subarray(Math.round(best));
}

// No twentieth of a second is louder than -70 dB. Speech that is quieter than that is not understood anyway.
function silent(audio) {
  const step = RATE / 20;
  for (let at = 0; at < audio.length; at += step) {
    let sum = 0;
    const end = Math.min(audio.length, at + step);
    for (let i = at; i < end; i++) sum += audio[i] ** 2;
    if (sum / (end - at) > 1e-7) return false;
  }
  return true;
}

// Answers what was just said on this PC. The page keeps the sound, and it is turned into words only when somebody asks.
// ask: tells the page to hand over the sound for this number.
class Hearing {
  // transcribe: gives { text, sure, known }. translate: gives a line in another language, or null when it already was. own: the user's language.
  constructor({ on, kept = on, turn, ask, transcribe, translate, own = () => 'en' }) { Object.assign(this, { isOn: on, kept, turn, ask, transcribe, translate, own, unclear: false, next: 0, waiting: new Map() }); }

  get on() { return this.isOn(); }

  // From the page
  got(id, audio) {
    this.waiting.get(id)?.(audio);
    this.waiting.delete(id);
  }

  // The kept sound as it is, 16,000 samples a second.
  async sound() {
    if (!this.kept()) throw new Error('WormDive is not listening to the sound of this PC. The user can say “listen to this PC” to change that.');
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error('The sound of this PC could not be read.')); }, WAIT);
      this.waiting.set(id, (value) => { clearTimeout(timer); resolve(value); });
      this.ask(id);
    });
  }

  // only: nothing that is longer ago
  async words(seconds = USUAL, only = false) {
    const audio = await this.sound();
    this.unclear = false;
    const listen = async (part) => {
      if (part.length < RATE / 4 || only && silent(part)) return '';
      const { text, sure, known } = await this.transcribe(part.slice().buffer);
      this.unclear = !sure && !known;
      return spoken(sure ? text : known || text, part.length / RATE);
    };
    const part = newest(audio, Math.min(seconds, LONGEST));
    // The last words can be a little longer ago than usual.
    return await listen(part) || (!only && part.length < audio.length ? listen(audio) : '');
  }

  // sure: the user surely means the sound. Otherwise it can also be about a message or a person, which the AI has to find out.
  // translate: a language, or "own" for the user's.
  async answer({ seconds, turn, sure, translate }) {
    if (turn !== undefined) {
      this.turn(turn);
      return turn ? 'Okay, from now on I keep the last half minute of this PC’s sound. Ask me “what did they just say?” any time.' : 'Okay, I stopped listening to this PC.';
    }
    if (!this.on) {
      if (sure && this.kept()) return 'I only listen for the word you are waiting for now. Say “listen to this PC”, and you can ask me what was said from then on.';
      if (sure) return 'I was not listening to this PC. Say “listen to this PC”, and I keep the last half minute from then on.';
      throw new Error('The user may mean something on the screen or in this conversation. If it was said out loud, WormDive did not hear it, and “listen to this PC” turns that on.');
    }
    const words = await this.words(seconds);
    // What the included model makes of an unknown language is not worth reading.
    if (this.unclear) return 'Somebody talked, but I could not make it out. It may be a language that I do not know yet. You can add more languages under Plugins, Languages.';
    if (words && translate) {
      const to = translate === 'own' ? this.own() : translate, name = languageName(to);
      try {
        const line = await this.translate(words, to);
        return line === null ? 'That was already in ' + name + ': “' + words + '”' : 'In ' + name + ': “' + line + '”';
      } catch (error) { return 'I heard: “' + words + '” I could not translate it. ' + error.message; }
    }
    if (words) return 'I heard: “' + words + '”';
    if (sure) return 'I heard nobody talk on this PC in the last half minute.';
    throw new Error('Nobody talked on this PC in the last half minute, so the user probably means something on the screen or in this conversation.');
  }
}

module.exports = { Hearing, newest, RATE };
