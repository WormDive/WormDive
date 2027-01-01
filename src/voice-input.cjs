const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

const SAMPLE_RATE = 16000;
const MAX_SECONDS = 62;
const MAX_BYTES = SAMPLE_RATE * MAX_SECONDS * Float32Array.BYTES_PER_ELEMENT;

class VoiceDraft {
  constructor() {
    this.current = null;
  }

  // A new recording made during a task can replace its pending draft, but not an unrelated draft.
  publish(text, edited = false, follows = null) {
    if (this.current?.sending && this.current !== follows) throw new Error('Wait for the current voice request to start.');
    this.current = { id: randomUUID(), text: text.trim().slice(0, 6000), sending: false, edited };
  }

  claim(id, text) {
    const draft = this.current;
    if (!draft || draft.id !== id) throw new Error('This voice draft changed. Review the current draft and send again.');
    if (draft.sending) throw new Error('That voice request is already starting.');
    if (draft.text !== text) draft.edited = true;
    draft.text = text;
    draft.sending = true;
    return draft;
  }

  settle(draft, accepted) {
    if (!draft || draft !== this.current) return;
    if (accepted) this.current = null;
    else draft.sending = false;
  }

  discard(id) {
    if (!this.current || this.current.id !== id || this.current.sending) return;
    this.current = null;
  }
}

// One request is sent at a time. What is said meanwhile waits here in the order it was said, so that no words are lost and none go out twice.
class VoiceLine {
  // busy: whether a request is on its way right now, also a typed one. most: how long that may take.
  constructor(busy, { most = 30_000, every = 30 } = {}) { Object.assign(this, { busy, most, every, last: Promise.resolve() }); }

  // A place in the line. turn: resolves when it is its turn, with false when the request before takes too long. leave has to be called in any case.
  join() {
    const before = this.last;
    let leave;
    this.last = new Promise((resolve) => { leave = resolve; });
    return {
      turn: async () => {
        await before;
        for (const until = Date.now() + this.most; this.busy();) {
          if (Date.now() >= until) return false;
          await delay(this.every);
        }
        return true;
      },
      leave,
    };
  }
}

class VoiceInput extends EventEmitter {
  constructor(transcribe) {
    super();
    this.transcribe = transcribe;
    this.clip = null;
  }

  get phase() { return this.clip?.phase ?? 'idle'; }

  canRecord(owner) {
    return this.clip?.owner === owner && (this.phase === 'arming' || this.phase === 'recording');
  }

  begin(owner, follows = null) {
    if (this.clip) throw new Error('A voice clip is already open.');
    const clip = { owner, id: randomUUID(), phase: 'arming', abort: new AbortController(), follows };
    clip.timer = setTimeout(() => this.cancel(owner, clip.id), (MAX_SECONDS + 3) * 1000);
    this.clip = clip;
    this.emit('change');
    return clip.id;
  }

  matches(owner, id) {
    return !!this.clip && (owner === undefined || this.clip.owner === owner) &&
      (id === undefined || this.clip.id === id);
  }

  ready(owner, id) {
    if (typeof id !== 'string' || !this.matches(owner, id) || this.phase !== 'arming') return false;
    this.clip.phase = 'recording';
    this.emit('change');
    return true;
  }

  cancel(owner, id) {
    if (!this.matches(owner, id)) return;
    const clip = this.clip;
    this.clear(clip);
    clip.abort.abort();
  }

  clear(clip) {
    if (this.clip !== clip) return;
    clearTimeout(clip.timer);
    this.clip = null;
    this.emit('change');
  }

  // What was said until a pause, so the words are ready when the pause turns out to be the end.
  async hearPart(owner, id, audio) {
    if (typeof id !== 'string' || !this.matches(owner, id) || this.phase !== 'recording') return null;
    if (!(audio instanceof ArrayBuffer) || audio.byteLength > MAX_BYTES || audio.byteLength % 4 !== 0) throw new Error('Invalid local voice clip.');
    const clip = this.clip;
    // Only the newest pause counts. The words of an earlier one must never stand in for everything that was said.
    const turn = clip.part, mark = clip.newest = {};
    clip.part = (async () => {
      await turn;
      return clip.newest === mark ? this.transcribe(audio, clip.abort.signal) : null;
    })().catch(() => null);
    return clip.part;
  }

  async finish(owner, id, audio, same = false) {
    if (typeof id !== 'string' || !this.matches(owner, id)) return null;
    if (this.phase === 'arming') this.cancel(owner, id);
    if (this.phase !== 'recording') return null;
    const clip = this.clip;
    if (!(audio instanceof ArrayBuffer) || audio.byteLength > MAX_BYTES || audio.byteLength % 4 !== 0) {
      this.cancel(owner, id);
      throw new Error('Invalid local voice clip.');
    }
    if (audio.byteLength < SAMPLE_RATE * 4 * 0.28) {
      this.clear(clip);
      return '';
    }
    clearTimeout(clip.timer);
    clip.timer = setTimeout(() => this.cancel(owner, id), 45_000);
    clip.phase = 'transcribing';
    this.emit('change');
    try {
      const text = (same && await clip.part) || await this.transcribe(audio, clip.abort.signal);
      return this.clip === clip && !clip.abort.signal.aborted ? text.trim().slice(0, 4000) : null;
    } catch (error) {
      if (clip.abort.signal.aborted) return null;
      throw error;
    } finally {
      this.clear(clip);
    }
  }
}

module.exports = { VoiceInput, VoiceDraft, VoiceLine, SAMPLE_RATE, MAX_SECONDS };

