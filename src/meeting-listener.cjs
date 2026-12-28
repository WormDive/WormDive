const { setTimeout: delay } = require('node:timers/promises');
const { Talking } = require('./talking.cjs');
const { Speakers } = require('./speakers.cjs');

const WAIT = 10_000;

// Runs one meeting: turns what was heard into words, finds out who said it, and writes that down.
// look: the desktop helper's view of who talks. speech and prints: made for each meeting, since they take memory.
class MeetingListener {
  constructor({ meetings, look, speech, prints, listen, changed = () => {} }) {
    Object.assign(this, { meetings, look, speech, prints, listen, changed });
    this.now = null;
    this.ending = null;
  }

  get on() { return !!this.now; }

  async start() {
    if (this.now) return;
    const now = { talking: new Talking(), speech: this.speech(), prints: this.prints(), abort: new AbortController(), queue: Promise.resolve() };
    now.speakers = new Speakers({ embed: now.prints.installed ? now.prints.embed : null, onChange: (change) => this.renamed(change) });
    this.now = now;
    try {
      await this.meetings.start();
      await this.answer(now, true);
    } catch (error) {
      await this.stop();
      throw error;
    }
    this.watch(now);
    this.changed();
  }

  // Tells the page to listen or to stop, and waits until it has.
  answer(now, on) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => on ? reject(new Error('WormDive could not start listening. Try again.')) : resolve(), WAIT);
      now.settle = (error) => { clearTimeout(timer); if (error && on) reject(new Error(error)); else resolve(); };
      this.listen(on);
    });
  }

  ready(error) { this.now?.settle?.(error); }

  async watch(now) {
    while (this.now === now && !now.abort.signal.aborted) {
      // Without the app's window the voices still tell people apart.
      try { now.talking.add(await this.look(now.talking.request())); }
      catch { await delay(2000, undefined, { signal: now.abort.signal }).catch(() => {}); }
    }
  }

  hear({ source, audio, began, ended }) {
    const now = this.now;
    if (!now) return;
    now.queue = now.queue.then(async () => {
      const text = await now.speech.transcribe(audio.slice().buffer, now.abort.signal);
      if (!text) return;
      const speaker = source === 'microphone' ? undefined : await this.speaker(now, audio, began, ended);
      this.meetings.add({ source, speaker, text, began, ended });
    }).catch((error) => { if (!now.abort.signal.aborted && !now.failed) { now.failed = true; this.problem?.(error); } });
    return now.queue;
  }

  async speaker(now, audio, began, ended) {
    const [first, second] = now.talking.who(began, ended);
    // When two people are lit up about as long, the sound is not clearly from either.
    const name = first && (!second || first.share >= second.share * 1.5) ? first.name : undefined;
    const voice = await now.speakers.assign({ audio, name, began });
    return voice && { id: 'voice-' + voice.id, name: voice.name, sure: voice.sure };
  }

  // A name or a match found later corrects the earlier lines too.
  renamed({ id, name, joined }) {
    const meeting = this.meetings.current;
    if (!meeting) return;
    const has = (voice) => meeting.speakers.has(meeting.resolve('voice-' + voice));
    if (joined !== undefined && has(joined) && has(id)) meeting.merge('voice-' + joined, 'voice-' + id);
    if (name && has(id)) meeting.rename('voice-' + id, name, { fixed: false });
  }

  stop() {
    const now = this.now;
    if (!now) return Promise.resolve(null);
    // Two presses wait for the same end.
    return this.ending ??= (async () => {
      try {
        await this.answer(now, false);
        await now.queue;
        return await this.meetings.stop();
      } finally {
        this.now = this.ending = null;
        now.abort.abort();
        now.speech.close();
        now.prints.close();
        now.speakers.clear();
        this.changed();
      }
    })();
  }
}

module.exports = { MeetingListener };
