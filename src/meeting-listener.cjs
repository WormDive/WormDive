const { setTimeout: delay } = require('node:timers/promises');
const { Talking } = require('./talking.cjs');
const { Speakers } = require('./speakers.cjs');

const WAIT = 10_000;
// When it looks whether the meeting may be over, how long nobody has to talk for that, and how long after its window has closed.
const LOOK = 15_000, SILENT = 10 * 60_000, CLOSED = 20_000;

// Runs one meeting: turns what was heard into words, finds out who said it, and writes that down.
// look: the desktop helper's view of who talks. speech and prints: made for each meeting, since they take memory.
class MeetingListener {
  constructor({ meetings, look, speech, prints, listen, changed = () => {} }) {
    Object.assign(this, { meetings, look, speech, prints, listen, changed });
    this.now = null;
    this.ending = null;
  }

  // gone(window): whether it was closed. present: whether the user is there to answer. ask(why): whether the user wants to end it.
  watchEnd(end) { this.end = end; }

  get on() { return !!this.now; }

  async start() {
    if (this.now) return;
    const now = { talking: new Talking(), speech: this.speech(), prints: this.prints(), abort: new AbortController(), queue: Promise.resolve(), lines: [], windows: new Map(), asked: new Set(), spokeAt: Date.now() };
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
    if (this.end) {
      now.timer = setInterval(() => this.over(now).catch(() => {}), LOOK);
      now.timer.unref?.();
    }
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

  // Asks whether to end a meeting that seems to be over, once for each reason. It never ends by itself.
  async over(now, time = Date.now()) {
    if (this.now !== now || this.ending || now.asking) return;
    now.asking = true;
    try {
      const quiet = time - now.spokeAt;
      let why = '', reason = '';
      if (!now.asked.has('closed') && quiet > CLOSED) {
        // The window that was there for most of the talking is the one of the meeting.
        const [window] = [...now.windows].sort((a, b) => b[1] - a[1])[0] ?? [];
        if (window && await this.end.gone(window)) [reason, why] = ['closed', 'The window of your meeting has closed. Should I stop writing it down?'];
      }
      if (!why && !now.asked.has('silent') && quiet > SILENT) [reason, why] = ['silent', 'Nobody has talked for ' + Math.round(quiet / 60_000) + ' minutes. Is the meeting over? I can stop writing it down.'];
      // The question waits until somebody is there to see it.
      if (!why || !await this.end.present() || this.now !== now) return;
      now.asked.add(reason);
      if (await this.end.ask(why) && this.now === now) await this.stop();
    } finally { now.asking = false; }
  }

  // What the others said since then, from the lines that were finished in the last seconds.
  words(seconds, since = 0) {
    const from = Date.now() - seconds * 1000;
    return (this.now?.lines ?? []).filter(({ at, began }) => at >= from && began >= since).map(({ text }) => text).join(' ');
  }

  hear({ source, audio, began, ended }) {
    const now = this.now;
    if (!now) return;
    now.queue = now.queue.then(async () => {
      const text = await now.speech.transcribe(audio.slice().buffer, now.abort.signal);
      if (!text) return;
      now.spokeAt = Math.max(now.spokeAt, ended);
      if (source === 'desktop') {
        now.lines = [...now.lines.filter(({ at }) => at > Date.now() - 60_000), { text, began, at: Date.now() }];
        const { window } = now.talking;
        if (window) now.windows.set(window, (now.windows.get(window) ?? 0) + ended - began);
      }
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
    clearInterval(now.timer);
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
