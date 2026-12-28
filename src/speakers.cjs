const { Worker } = require('node:worker_threads');
const { existsSync } = require('node:fs');
const { join } = require('node:path');

const SAMPLE_RATE = 16000;
const TINY = 0.5; // Seconds. Too little sound for a voice print.
const SHORT = 1.5; // Too little to say that someone new is talking.
const LONG = 3; // Enough to trust a print that is close to a known voice, but not the same.
// How alike two voice prints are, from -1 to 1. Each model has its own scale, so these can be replaced.
const LIMITS = { same: 0.5, different: 0.35, margin: 0.08, merge: 0.7 };
const MAX_WEIGHT = 20; // A voice keeps following slow changes, however long the meeting.
const MAX_PRINTS = 4;
const MAX_VOICES = 40; // Music and noise must not add people forever.
const FADE = 0.95; // Old hints count less, so a changed name is learned.

function unit(vector) {
  if (!vector?.length) return null;
  const length = Math.hypot(...vector);
  return Number.isFinite(length) && length > 0 ? Float32Array.from(vector, (value) => value / length) : null;
}

function alike(a, b) {
  if (a.length !== b.length) return -1;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

const likeness = (voice, print) => Math.max(-1, ...voice.prints.map((known) => alike(known.vector, print)));
const clean = (name) => String(name ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, 80).trim();
const key = (name) => name?.toLowerCase();
const lead = (voice) => [...voice.votes].sort((a, b) => b[1] - a[1])[0]?.[0];
const names = (voice) => [voice.given, voice.learned].filter(Boolean).map(key);

function blend(print, vector, weight) {
  const total = print.weight + weight;
  print.vector = unit(print.vector.map((value, i) => (value * print.weight + vector[i] * weight) / total)) ?? print.vector;
  print.weight = Math.min(MAX_WEIGHT, total);
}

// Says which voice each utterance of one meeting belongs to.
// Voice prints are private: they stay in private fields, in memory, and clear() ends them. Never save or log them.
class Speakers {
  #voices = new Map();
  #joined = new Map();
  #queue = Promise.resolve();
  #meeting = 0;
  #nextId = 0;
  #nextNumber = 0;

  // embed(audio) gives a voice print, or null. Without it, only the hints are used.
  // onChange({ id, name, joined }) reports a new name for earlier lines. `joined` is an id that is now part of `id`.
  constructor({ embed = null, limits = {}, onChange = null } = {}) {
    this.embed = embed;
    this.limits = { ...LIMITS, ...limits };
    this.onChange = onChange;
  }

  // `began` is in milliseconds. Resolves to null when the meeting was cleared meanwhile.
  assign({ audio, name, began = Date.now() }) {
    const meeting = this.#meeting;
    // One at a time and in order, because each answer depends on the voices before it.
    const result = this.#queue.then(async () => {
      if (meeting !== this.#meeting) return null;
      const seconds = (audio?.length ?? 0) / SAMPLE_RATE;
      let print = null;
      if (this.embed && seconds >= TINY) {
        try { print = unit(await this.embed(audio)); } catch { /* The hints still work. */ }
      }
      if (meeting !== this.#meeting) return null;
      const hint = clean(name);
      const { voice, sure } = print ? this.#byVoice(print, hint, seconds) : this.#byHint(hint);
      voice.heard = Math.max(voice.heard, began);
      const kept = this.#settle(voice);
      return { id: kept.id, name: this.#label(kept), sure };
    });
    this.#queue = result.catch(() => {});
    return result;
  }

  // A name from the user always wins over hints. The name of another voice joins the two. No name goes back to the learned one.
  rename(id, name) {
    const voice = this.#find(id);
    if (!voice) throw new Error('That speaker is not in this meeting.');
    const before = this.#label(voice);
    voice.given = clean(name) || null;
    const twin = voice.given && [...this.#voices.values()].find((other) => other !== voice && key(this.#label(other)) === key(voice.given));
    if (twin) return this.#join(voice, twin, voice.given);
    if (this.#label(voice) !== before) this.#tell(voice);
    return { id: voice.id, name: this.#label(voice) };
  }

  // Joined ids still work, so earlier lines can always look up the current speaker.
  get(id) {
    const voice = this.#find(id);
    return voice ? { id: voice.id, name: this.#label(voice) } : null;
  }

  list() { return [...this.#voices.values()].map((voice) => ({ id: voice.id, name: this.#label(voice) })); }

  // Ends the meeting and wipes its voice prints.
  clear() {
    this.#meeting++;
    for (const { prints } of this.#voices.values()) for (const { vector } of prints) vector.fill(0);
    this.#voices.clear();
    this.#joined.clear();
    this.#nextId = this.#nextNumber = 0;
  }

  #byVoice(print, hint, seconds) {
    const { same, different, margin } = this.limits;
    const ranked = [...this.#voices.values()].filter((voice) => voice.prints.length)
      .map((voice) => ({ voice, score: likeness(voice, print) })).sort((a, b) => b.score - a.score);
    const [best, second] = ranked;
    const score = best?.score ?? -1;
    const hinted = hint && ranked.find(({ voice }) => voice === this.#known(hint));

    if (seconds < SHORT) return score >= same ? { voice: best.voice, sure: hinted === best } : this.#byHint(hint);
    if (score >= same) {
      if (score - (second?.score ?? -1) >= margin) {
        this.#learn(best.voice, print);
        this.#vote(best.voice, hint);
        return { voice: best.voice, sure: true };
      }
      // Two voices fit. The hint may choose, but it proves nothing about the name then.
      const chosen = hinted && score - hinted.score < margin ? hinted : best;
      return { voice: chosen.voice, sure: chosen === hinted };
    }
    if (score >= different && (hinted === best || seconds < LONG)) return { voice: best.voice, sure: false };
    if (this.#voices.size >= MAX_VOICES) return { voice: best?.voice ?? this.#latest(), sure: false };
    // Earlier sound that had no print or name most likely came from this person.
    const voice = [...this.#voices.values()].find((other) => !other.prints.length && !names(other).length) ?? this.#add();
    voice.prints.push({ vector: print, weight: 1 });
    this.#vote(voice, hint);
    return { voice, sure: score < different };
  }

  #byHint(hint) {
    let voice = hint && this.#known(hint);
    if (hint && !voice && this.#voices.size < MAX_VOICES) {
      voice = this.#add();
      voice.learned = hint;
    }
    // A voice with a print could have been checked, and was not.
    if (voice) return { voice, sure: !voice.prints.length };
    return { voice: this.#latest() ?? this.#add(), sure: false };
  }

  #known(hint) {
    const all = [...this.#voices.values()];
    const votes = (voice) => voice.votes.get(hint) ?? 0;
    return all.find((voice) => names(voice).includes(key(hint)))
      ?? all.filter(votes).sort((a, b) => votes(b) - votes(a))[0];
  }

  #latest() { return [...this.#voices.values()].reduce((last, voice) => !last || voice.heard >= last.heard ? voice : last, null); }

  #add() {
    const voice = { id: ++this.#nextId, given: null, learned: null, number: 0, prints: [], votes: new Map(), heard: -Infinity };
    this.#voices.set(voice.id, voice);
    return voice;
  }

  #find(id) {
    while (this.#joined.has(id)) id = this.#joined.get(id);
    return this.#voices.get(id);
  }

  #label(voice) { return voice.given ?? voice.learned ?? 'Speaker ' + (voice.number ||= ++this.#nextNumber); }

  #tell(voice, joined) { this.onChange?.({ id: voice.id, name: this.#label(voice), ...(joined && { joined }) }); }

  #learn(voice, vector) {
    const print = voice.prints.reduce((best, other) => alike(other.vector, vector) > alike(best.vector, vector) ? other : best);
    blend(print, vector, 1);
  }

  #vote(voice, hint) {
    if (!hint) return;
    for (const [name, votes] of voice.votes) voice.votes.set(name, votes * FADE);
    voice.votes.set(hint, (voice.votes.get(hint) ?? 0) + 1);
    this.#name(voice);
  }

  // A name needs two hints and a clear lead, so one wrong hint neither gives nor takes a name.
  #name(voice) {
    const [first, second] = [...voice.votes].sort((a, b) => b[1] - a[1]);
    if (!first || first[1] < 1.5 || first[1] < 1.8 * (second?.[1] ?? 0) || first[0] === voice.learned) return;
    const before = this.#label(voice);
    voice.learned = first[0];
    if (this.#label(voice) !== before) this.#tell(voice);
  }

  // One person can start as two voices, for example after a poor first recording. Joins them once that is clear.
  #settle(voice) {
    for (const other of [...this.#voices.values()]) {
      if (other === voice) continue;
      const mine = names(voice);
      const theirs = names(other);
      const shared = mine.some((name) => theirs.includes(name));
      // Two names mean two people, however alike they sound. Hints count here before the names are learned.
      const [hint, otherHint] = [lead(voice), lead(other)];
      if (!shared && (mine.length && theirs.length || hint && otherHint && hint !== otherHint)) continue;
      const empty = !voice.prints.length || !other.prints.length;
      const score = empty ? -1 : Math.max(...other.prints.map(({ vector }) => likeness(voice, vector)));
      if (shared ? empty || score >= this.limits.different : score >= this.limits.merge) {
        this.#join(voice, other);
        voice = this.#find(voice.id);
      }
    }
    return voice;
  }

  #join(a, b, name) {
    const [kept, gone] = a.id < b.id ? [a, b] : [b, a];
    kept.given = name ?? kept.given ?? gone.given;
    kept.learned ??= gone.learned;
    kept.number = Math.min(kept.number || Infinity, gone.number || Infinity);
    if (kept.number === Infinity) kept.number = 0;
    kept.heard = Math.max(kept.heard, gone.heard);
    for (const [hint, votes] of gone.votes) kept.votes.set(hint, (kept.votes.get(hint) ?? 0) + votes);
    for (const print of gone.prints) {
      const near = kept.prints.find(({ vector }) => alike(vector, print.vector) >= this.limits.same);
      if (near) blend(near, print.vector, print.weight);
      else kept.prints.push(print);
    }
    kept.prints = kept.prints.sort((x, y) => y.weight - x.weight).slice(0, MAX_PRINTS);
    this.#voices.delete(gone.id);
    this.#joined.set(gone.id, kept.id);
    this.#tell(kept, gone.id);
    return { id: kept.id, name: this.#label(kept) };
  }
}

// Makes voice prints with the model, apart from speech recognition, so neither waits for the other.
class VoicePrints {
  constructor(model) {
    this.model = model;
    this.pending = new Map();
    this.nextId = 0;
    this.embed = this.embed.bind(this);
  }

  get installed() { return existsSync(this.model); }

  prepare() {
    if (this.worker || this.broken || !this.installed) return this.worker;
    const worker = new Worker(join(__dirname, 'speakers-worker.cjs'), { workerData: { model: this.model } });
    this.worker = worker;
    worker.on('message', ({ id, error, print }) => {
      const waiting = this.pending.get(id);
      this.pending.delete(id);
      if (error) waiting?.reject(new Error(error));
      else waiting?.resolve(print);
    });
    const lost = () => {
      if (this.worker !== worker) return;
      // A model that cannot load would fail again for every utterance.
      this.broken = true;
      this.close();
    };
    worker.on('error', lost);
    worker.on('exit', lost);
    return worker;
  }

  // The audio is copied, because the caller also needs it for the words.
  embed(audio) {
    const worker = this.prepare();
    if (!worker) return Promise.resolve(null);
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ id, audio, rate: SAMPLE_RATE });
    });
  }

  close() {
    const worker = this.worker;
    this.worker = null;
    for (const { reject } of this.pending.values()) reject(new Error('Voice recognition stopped.'));
    this.pending.clear();
    worker?.terminate().catch(() => {});
  }
}

module.exports = { Speakers, VoicePrints };
