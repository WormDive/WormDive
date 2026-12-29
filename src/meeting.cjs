const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const { z } = require('zod');

const ID = /^\d{4}-\d{2}-\d{2}-\d{6}(?:-\d{1,3})?$/;
// The Markdown file is written again at most this often. The data file gets every line at once.
const SAVE_EVERY = 3000;
// A long speech is split here, so that the times beside it stay useful.
const LONG_TURN = 600;
const LONG_PAUSE = 20_000;
const ECHO = 3000;
// How much is translated at a time, and how long a running meeting collects lines before it asks again.
const BATCH = { lines: 40, letters: 4000 }, GATHER = 3000, AGAIN = 30_000;

const plain = (text) => text.toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const words = (text) => plain(text).split(' ').filter(Boolean);
const clean = (text, most) => String(text ?? '').replace(/\p{C}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, most).trim();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const placeholder = (name) => /^(?:You|Speaker \d+)$/.test(name);
const two = (number) => String(number).padStart(2, '0');

function clock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return (hours ? hours + ':' + two(minutes) : minutes) + ':' + two(seconds % 60);
}

function lengthText(ms) {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'under 1 min';
  return minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + ' h' + (minutes % 60 ? ' ' + minutes % 60 + ' min' : '');
}

// The speech engine drops clips without a voice in them. Noise that passes for a voice can still make a speech model write
// what often ended the videos it learned from. The first list is never said in a call. The second one is, so those
// words only count as invented when the sound does not fit them.
const INVENTED = [
  /^(?:thank you|thanks)(?: (?:so|very) much)? (?:all )?for (?:watching|viewing)(?: (?:this|the|my) video)?(?: (?:and )?(?:see you|ill see you|bye)\b.*)?$/,
  /^(?:please |and |dont forget to |like and |like comment and )*subscribe(?: to (?:my|our|the) channel)?(?: for more(?: videos)?)?$/,
  /^(?:sub ?titles?|captions?|captioning|transcri(?:bed|ption)|translat(?:ed|ion)) (?:by|provided by)\b.*$/,
  /^(?:www )?\S*amara ?org\S*$/,
];
const DOUBTFUL = /^(?:thank you(?: (?:so|very) much)?|thanks|you|bye(?: bye)?|the end)$/;

// What was really said, without notes such as "[BLANK_AUDIO]" or "(music)". Empty when nothing was.
function spoken(raw, seconds) {
  let text = clean(String(raw ?? '').replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]{1,40}\*|[♪♫]+/g, ' '), 6000);
  // A stuck model writes the same words over and over.
  text = text.replace(/(?<![\p{L}\p{N}])(\S+(?: \S+){0,9}?)(?: \1){5,}(?![\p{L}\p{N}])/giu, '$1');
  const said = plain(text);
  if (!said || INVENTED.some((pattern) => pattern.test(said))) return '';
  if (DOUBTFUL.test(said) && seconds > 4) return '';
  const count = said.split(' ').length;
  // Nobody speaks this fast.
  if (count >= 5 && seconds > 0 && count / seconds > 12) return '';
  return text;
}

function inCommon(a, b) {
  let row = new Uint16Array(b.length + 1);
  for (const word of a) {
    const next = new Uint16Array(b.length + 1);
    for (let i = 0; i < b.length; i++) next[i + 1] = word === b[i] ? row[i] + 1 : Math.max(row[i + 1], next[i]);
    row = next;
  }
  return row[b.length];
}

// How much of what the microphone heard is also, in the same order and close together, in the desktop sound.
function share(heard, played) {
  const size = Math.ceil(heard.length * 1.3);
  const step = Math.max(1, Math.floor(heard.length / 4));
  let best = 0;
  for (let start = 0; start === 0 || start + size < played.length + step; start += step)
    best = Math.max(best, inCommon(heard, played.slice(start, start + size)));
  return best / heard.length;
}

// Speakers play the others, and the microphone hears them again. A short answer such as "Yes" is often really said
// by two people, so it only counts as an echo when both began at the same moment.
function isEcho(mic, desktop) {
  const heard = words(mic.text);
  const near = desktop.filter((piece) => piece.began <= mic.ended + ECHO && piece.ended >= mic.began - ECHO);
  if (heard.length < 4) return near.some((piece) => Math.abs(piece.began - mic.began) < 700 && plain(piece.text) === heard.join(' '));
  if (!near.length) return false;
  const alike = share(heard, near.flatMap((piece) => words(piece.text)));
  if (alike >= 0.9) return true;
  const together = near.reduce((sum, piece) => sum + Math.max(0, Math.min(piece.ended, mic.ended) - Math.max(piece.began, mic.began)), 0);
  return alike >= 0.75 && together >= (mic.ended - mic.began) / 2;
}

// One meeting, running or saved. "id.jsonl" has one JSON object per thing that happened, only ever added to, so a
// crash cannot damage it and names can change later. "id.md" is made from it, for reading.
class Meeting extends EventEmitter {
  constructor(folder, { id, title, started }) {
    super();
    Object.assign(this, { folder, id, title, started, ended: null, problem: '', revision: 0, language: '', note: '' });
    // For each language, what the lines are in it. null means that a line needs no translation.
    this.translations = new Map();
    this.file = path.join(folder, id + '.md');
    this.data = path.join(folder, id + '.jsonl');
    this.pieces = [];
    this.turns = [];
    this.speakers = new Map();
    this.merged = new Map();
    this.doubts = new Map();
    this.next = 1;
    this.unsaved = '';
    this.queue = Promise.resolve();
  }

  static async create(folder, { title, started = Date.now() } = {}) {
    await fs.mkdir(folder, { recursive: true });
    const date = new Date(started);
    const base = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate()), [date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join('')].join('-');
    for (let copy = 1; copy < 1000; copy++) {
      const about = { id: base + (copy > 1 ? '-' + copy : ''), title: clean(title, 120) || 'Meeting', started };
      try { await fs.writeFile(path.join(folder, about.id + '.jsonl'), JSON.stringify({ meeting: about }) + '\n', { flag: 'wx', mode: 0o600 }); }
      catch (error) { if (error.code === 'EEXIST') continue; throw error; }
      return new Meeting(folder, about);
    }
    throw new Error('The meeting could not be created.');
  }

  static async load(folder, id) {
    let source;
    try { source = await fs.readFile(path.join(folder, id + '.jsonl'), 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') throw new Error('That meeting no longer exists.'); throw error; }
    const events = source.split('\n').flatMap((line) => {
      // A crash can leave half a line.
      try { const event = line && JSON.parse(line); return event ? [event] : []; } catch { return []; }
    });
    const about = events.find((event) => event.meeting)?.meeting;
    if (!about || !Number.isFinite(about.started)) throw new Error('The data of that meeting is damaged.');
    const meeting = new Meeting(folder, { id, title: clean(about.title, 120) || 'Meeting', started: about.started });
    const pieces = new Map();
    for (const { piece, drop, speaker, merge, title, end, language, translated } of events) {
      if (piece) pieces.set(piece.n, piece);
      if (drop) pieces.delete(drop);
      if (speaker) meeting.speakers.set(speaker.id, speaker);
      if (merge) meeting.merged.set(merge[0], merge[1]);
      if (title) meeting.title = title;
      if (end) meeting.ended = end.at;
      if (language !== undefined) meeting.language = language;
      if (translated) meeting.keepTranslation(translated.to, translated.lines);
    }
    meeting.pieces = [...pieces.values()].sort((a, b) => a.began - b.began || a.n - b.n);
    for (const piece of meeting.pieces) {
      piece.speaker = meeting.resolve(piece.speaker);
      meeting.next = Math.max(meeting.next, piece.n + 1);
    }
    meeting.rebuild(0);
    if (!source.endsWith('\n')) meeting.unsaved = '\n';
    if (!events.at(-1).end) {
      meeting.ended ??= meeting.lastWord();
      if (meeting.pieces.length) await meeting.save();
    }
    return meeting;
  }

  get running() { return this.ended === null; }
  get length() { return Math.max(0, (this.ended ?? Date.now()) - this.started); }
  lastWord() { return this.pieces.reduce((last, piece) => Math.max(last, piece.ended), this.started); }

  resolve(id) {
    while (this.merged.has(id)) id = this.merged.get(id);
    return id;
  }

  // "began" and "ended" are times in milliseconds, as Date.now() gives them, on one clock for both sources.
  // Gives the number of the line, or null when there was nothing to write down.
  add({ source, speaker, text, began, ended }) {
    if (!this.running) throw new Error('This meeting has ended.');
    if (!Number.isFinite(began)) began = Date.now();
    if (!Number.isFinite(ended) || ended < began) ended = began;
    const said = spoken(text, (ended - began) / 1000);
    if (!said || this.repeats(source, said, began)) return null;
    const mic = source === 'microphone';
    const piece = { n: this.next, source: mic ? 'microphone' : 'desktop', speaker: '', began, ended, text: said };
    const nearby = [];
    for (let i = this.pieces.length - 1; i >= 0 && this.pieces[i].began > began - 60_000; i--) nearby.unshift(this.pieces[i]);
    if (mic && isEcho(piece, nearby.filter((other) => other.source === 'desktop'))) return null;

    let from = this.turns.length;
    if (!mic) {
      // The microphone can be done first.
      const played = [...nearby.filter((other) => other.source === 'desktop'), piece].sort((a, b) => a.began - b.began);
      for (const other of nearby) {
        if (other.source !== 'microphone' || other.began > ended + ECHO || other.ended < began - ECHO || !isEcho(other, played)) continue;
        const at = this.pieces.indexOf(other);
        this.pieces.splice(at, 1);
        this.write({ drop: other.n });
        from = Math.min(from, this.rebuild(at));
      }
    }
    this.next++;
    piece.speaker = this.meet(speaker, mic);
    let at = this.pieces.length;
    while (at > 0 && this.pieces[at - 1].began > began) at--;
    this.pieces.splice(at, 0, piece);
    this.write({ piece });
    this.changed(Math.min(from, this.rebuild(at)));
    return piece.n;
  }

  // One or two of these are normal. A row of them, with nothing else from that side, is noise.
  repeats(source, text, began) {
    const said = plain(text);
    const last = this.doubts.get(source);
    if (!DOUBTFUL.test(said)) { this.doubts.delete(source); return false; }
    const count = last?.said === said && Math.abs(began - last.began) < 120_000 ? last.count + 1 : 1;
    this.doubts.set(source, { said, began, count });
    return count > 2;
  }

  meet(speaker, mic) {
    const given = clean(speaker?.id, 100) || (mic ? 'you' : 'unknown');
    const id = this.resolve(given);
    const name = clean(speaker?.name, 60);
    const known = this.speakers.get(id);
    if (!known) this.setSpeaker({ id, name: name || (mic ? 'You' : this.freeName()), sure: !!name && !!speaker.sure });
    // A name the user chose stays. A guess gives way to a certain name, and never the other way round.
    else if (name && name !== known.name && !known.fixed && !placeholder(name) &&
      (!known.sure || (speaker.sure && given === id))) this.setSpeaker({ id, name, sure: !!speaker.sure });
    else if (name && name === known.name && speaker.sure && !known.sure) this.setSpeaker({ ...known, sure: true });
    return id;
  }

  freeName() {
    const taken = new Set([...this.speakers.values()].map(({ name }) => name));
    let number = 1;
    while (taken.has('Speaker ' + number)) number++;
    return 'Speaker ' + number;
  }

  setSpeaker(speaker) {
    this.speakers.set(speaker.id, speaker);
    this.write({ speaker });
  }

  find(id) {
    const speaker = this.speakers.get(this.resolve(String(id)));
    if (!speaker) throw new Error('That speaker is not in this meeting.');
    return speaker;
  }

  // Lines only point to their speaker, so every earlier line follows. "sure: false" and "fixed: false" are for
  // names WormDive worked out by itself.
  rename(id, raw, { sure = true, fixed = true } = {}) {
    const name = clean(raw, 60);
    if (!name) throw new Error('Type a name.');
    const speaker = this.find(id);
    if (!fixed && speaker.fixed) return;
    this.setSpeaker({ id: speaker.id, name, sure, ...(fixed && { fixed }) });
    this.changed(this.turns.length);
  }

  // Two voices were one person. Whatever is still added under the first one goes to the second.
  merge(id, into) {
    const from = this.find(id);
    const to = this.find(into);
    if (from === to) return;
    this.merged.set(from.id, to.id);
    this.speakers.delete(from.id);
    for (const piece of this.pieces) if (piece.speaker === from.id) piece.speaker = to.id;
    this.write({ merge: [from.id, to.id] });
    this.changed(this.rebuild(0));
  }

  retitle(raw) {
    this.title = clean(raw, 120) || 'Meeting';
    this.write({ title: this.title });
    this.changed(this.turns.length);
  }

  // Joins what one speaker said in a row, from the turn that line belongs to. Gives the first turn that can differ.
  rebuild(index) {
    let from = this.turns.length;
    while (from > 0 && this.turns[from - 1].first >= index) from--;
    from = Math.max(0, from - 1);
    const first = this.turns[from]?.first ?? 0;
    this.turns.length = from;
    let turn = null;
    for (let i = first; i < this.pieces.length; i++) {
      const piece = this.pieces[i];
      if (turn && turn.speaker === piece.speaker && turn.text.length < LONG_TURN && piece.began - turn.ended < LONG_PAUSE) {
        turn.text += ' ' + piece.text;
        turn.ended = Math.max(turn.ended, piece.ended);
      } else {
        turn = { first: i, at: Math.max(0, piece.began - this.started), speaker: piece.speaker, text: piece.text, ended: piece.ended };
        this.turns.push(turn);
      }
    }
    return from;
  }

  // An empty language turns it off.
  translateTo(language) {
    if (language === this.language) return;
    this.language = language;
    this.note = '';
    this.write({ language });
    this.changed(0);
  }

  keepTranslation(to, lines) {
    const known = this.translations.get(to) ?? this.translations.set(to, new Map()).get(to);
    for (const [n, text] of Object.entries(lines)) known.set(Number(n), text);
  }

  // The next lines without a translation, oldest first, as { n, text }.
  untranslated() {
    const known = this.translations.get(this.language), found = [];
    let letters = 0;
    if (this.language) for (const { n, text } of this.pieces) {
      if (known?.has(n)) continue;
      letters += text.length;
      if (found.length && (letters > BATCH.letters || found.length === BATCH.lines)) break;
      found.push({ n, text });
    }
    return found;
  }

  translated(to, lines) {
    this.keepTranslation(to, lines);
    this.write({ translated: { to, lines } });
    this.note = '';
    const first = this.pieces.findIndex(({ n }) => n in lines);
    this.changed(first < 0 ? this.turns.length : Math.max(0, this.turns.findLastIndex((turn) => turn.first <= first)));
  }

  tell(note) {
    if (note === this.note) return;
    this.note = note;
    this.changed(this.turns.length);
  }

  // What a turn says in the chosen language, or nothing when all of it already is.
  inLanguage(index) {
    const known = this.translations.get(this.language);
    if (!known) return '';
    const parts = this.pieces.slice(this.turns[index].first, this.turns[index + 1]?.first);
    return parts.some(({ n }) => known.get(n)) ? parts.map(({ n, text }) => known.get(n) ?? (known.has(n) ? text : '…')).join(' ') : '';
  }

  // Only those who said something, in the order they first spoke.
  present() {
    return [...new Set(this.pieces.map((piece) => piece.speaker))].map((id) => {
      const { name, sure } = this.speakers.get(id) ?? { name: 'Unknown', sure: false };
      return { id, name, guess: !sure && !placeholder(name) };
    });
  }

  view(from = 0) {
    return {
      id: this.id, title: this.title, started: this.started, length: this.length, running: this.running,
      revision: this.revision, problem: this.problem, speakers: this.present(), language: this.language, note: this.note,
      from, turns: this.turns.slice(from).map(({ at, speaker, text }, i) => { const translation = this.inLanguage(from + i); return { at, speaker, text, ...(translation && { translation }) }; }),
    };
  }

  summary() {
    return { id: this.id, title: this.title, started: this.started, length: this.length, running: this.running, speakers: this.present().map(({ name }) => name).slice(0, 30) };
  }

  changed(from) {
    this.revision++;
    this.emit('change', this.view(from));
    if (this.running) this.timer ??= setTimeout(() => { this.timer = null; this.writeText(); }, SAVE_EVERY).unref();
  }

  serial(work) {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }

  write(event) {
    this.unsaved += JSON.stringify(event) + '\n';
    if (this.running) this.flush().catch(() => {});
  }

  report(problem) {
    if (this.problem === problem) return;
    this.problem = problem;
    this.revision++;
    this.emit('change', this.view(this.turns.length));
  }

  flush() {
    return this.serial(async () => {
      const part = this.unsaved;
      if (!part) return;
      try { await fs.appendFile(this.data, part, { mode: 0o600 }); }
      catch (error) {
        // Part of it may be in the file already. It is read by number, so writing it twice does no harm.
        if (!this.unsaved.startsWith('\n')) this.unsaved = '\n' + this.unsaved;
        this.report('The meeting is not being saved: ' + error.message);
        throw error;
      }
      this.unsaved = this.unsaved.slice(part.length);
      this.report('');
    });
  }

  writeText() {
    return this.serial(async () => {
      const temporary = this.file + '.tmp';
      try {
        await fs.writeFile(temporary, this.markdown(), { mode: 0o600 });
        await fs.rename(temporary, this.file);
        return true;
      } catch {
        // Another app can hold the file for a moment. The data file has everything, and the next turn tries again.
        await fs.rm(temporary, { force: true }).catch(() => {});
        return false;
      }
    });
  }

  // For a meeting that has ended. The summary comes last, so that listing need not read the rest.
  async save() {
    this.write({ end: { at: this.ended, ...this.summary() } });
    await this.flush();
    for (let turn = 0; turn < 4; turn++) {
      if (await this.writeText()) return;
      await wait(150);
    }
  }

  async end(at = Date.now()) {
    if (!this.running) return;
    clearTimeout(this.timer);
    this.ended = Math.max(at, this.lastWord());
    this.changed(this.turns.length);
    if (this.pieces.length) await this.save();
    else await this.remove();
  }

  remove() {
    return this.serial(async () => {
      await fs.rm(this.file, { force: true });
      await fs.rm(this.data, { force: true });
    });
  }

  markdown() {
    const safe = (text) => text.replace(/[\\`*_[\]<]/g, '\\$&');
    const names = new Map(this.present().map(({ id, name }) => [id, name]));
    return [
      '# ' + safe(this.title), '',
      '- Date: ' + new Date(this.started).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' }),
      '- Length: ' + lengthText(this.length),
      '- Speakers: ' + ([...names.values()].map(safe).join(', ') || 'none yet'), '',
      ...this.turns.flatMap(({ at, speaker, text }, i) => { const other = this.inLanguage(i); return ['**' + safe(names.get(speaker)) + '** ' + clock(at) + '  ' + safe(text), '', ...(other ? ['> ' + safe(other), ''] : [])]; }),
    ].join('\n');
  }

  plainText() {
    const names = new Map(this.present().map(({ id, name }) => [id, name]));
    return [
      this.title + ', ' + new Date(this.started).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' }), '',
      ...this.turns.map(({ at, speaker, text }, i) => { const other = this.inLanguage(i); return names.get(speaker) + ' ' + clock(at) + '  ' + text + (other && '\n    ' + other); }),
    ].join('\n') + '\n';
  }
}

const id = z.string().regex(ID, 'That is not a meeting.');
const speaker = z.string().min(1).max(100);
const Request = z.discriminatedUnion('what', [
  ...['state', 'start', 'stop', 'list'].map((what) => z.strictObject({ what: z.literal(what) })),
  ...['read', 'copy', 'open', 'delete'].map((what) => z.strictObject({ what: z.literal(what), id })),
  z.strictObject({ what: z.literal('rename'), id, speaker, name: z.string().max(200) }),
  z.strictObject({ what: z.literal('merge'), id, speaker, into: speaker }),
  z.strictObject({ what: z.literal('title'), id, title: z.string().max(400) }),
  z.strictObject({ what: z.literal('translate'), id: id.optional(), to: z.string().max(12) }),
]);

// All meetings in one folder, and the one that is running. "update" is emitted with what the window needs to know.
class Meetings extends EventEmitter {
  // translate: turns lines into another language, as { lines, to } to a list. language: the one for new meetings.
  constructor(folder, { translate, language = () => '' } = {}) {
    super();
    Object.assign(this, { folder, translate, language, current: null, translating: new Map() });
    this.queue = Promise.resolve();
  }

  serial(work) {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }

  start(about) {
    return this.serial(async () => {
      if (this.current) throw new Error('A meeting is already being transcribed.');
      const meeting = await Meeting.create(this.folder, about);
      meeting.on('change', (update) => this.emit('update', update));
      this.current = meeting;
      meeting.translateTo(this.language());
      this.emit('update', meeting.view());
      return meeting;
    });
  }

  add(line) {
    const n = this.current?.add(line) ?? null;
    if (n !== null && this.current.language) this.catchUp(this.current.id).catch(() => {});
    return n;
  }

  // Translates every line of a meeting that has none yet, and what is added meanwhile.
  catchUp(name) {
    const running = this.translating.get(name);
    if (running) return running;
    const work = (async () => {
      for (;;) {
        const { language, lines, live } = await this.with(name, (meeting) => ({ language: meeting.language, lines: meeting.untranslated(), live: meeting.running }));
        if (!lines.length) return;
        try {
          const found = await this.translate(lines.map(({ text }) => text), language);
          await this.with(name, (meeting) => { meeting.translated(language, Object.fromEntries(lines.map(({ n }, i) => [n, found[i] ?? null]))); }, true);
          // People go on talking. A few lines together cost less than one by one.
          if (live) await wait(GATHER);
        } catch (error) {
          if (!live) throw error;
          await this.with(name, (meeting) => { meeting.tell('Not translated: ' + error.message); });
          await wait(AGAIN);
          if (this.current?.id !== name) return;
        }
      }
    })().finally(() => { this.translating.delete(name); this.emit('translated', name); });
    this.translating.set(name, work);
    return work;
  }

  async translateTo(name, to) {
    await this.with(name, (meeting) => { meeting.translateTo(to); }, true);
    if (to && this.current?.id === name) this.catchUp(name).catch(() => {});
    else if (to) await this.catchUp(name);
    return this.read(name);
  }

  // Call this once the last clips have been transcribed. What comes later is not written down.
  stop() {
    return this.serial(async () => {
      const meeting = this.current;
      if (!meeting) return null;
      try { await meeting.end(); } finally { this.current = null; }
      return meeting.view();
    });
  }

  check(value) {
    if (typeof value !== 'string' || !ID.test(value)) throw new Error('That is not a meeting.');
    return value;
  }

  async list() {
    let files;
    try { files = await fs.readdir(this.folder); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const ids = files.filter((file) => file.endsWith('.jsonl')).map((file) => file.slice(0, -6)).filter((name) => ID.test(name));
    const found = [];
    for (const name of ids) {
      if (this.current?.id === name) {
        // One that ended without a word is about to go.
        if (this.current.running || this.current.pieces.length) found.push(this.current.summary());
        continue;
      }
      try {
        const summary = await this.summaryOf(name);
        if (summary) found.push(summary);
      } catch { /* One damaged file must not hide the others. */ }
    }
    return found.sort((a, b) => b.started - a.started || b.id.localeCompare(a.id));
  }

  async summaryOf(name) {
    const file = await fs.open(path.join(this.folder, name + '.jsonl'));
    let tail;
    try {
      const { size } = await file.stat();
      const part = Buffer.alloc(Math.min(size, 16_384));
      await file.read(part, 0, part.length, size - part.length);
      tail = part.toString('utf8');
    } finally { await file.close(); }
    try {
      const { end } = JSON.parse(tail.trimEnd().split('\n').at(-1));
      if (end) return { id: name, title: String(end.title), started: Number(end.started), length: Number(end.length), running: false, speakers: end.speakers.map(String) };
    } catch { /* WormDive closed before this meeting ended. */ }
    return this.serial(async () => {
      if (this.current?.id === name) return this.current.summary();
      const meeting = await Meeting.load(this.folder, name);
      if (meeting.pieces.length) return meeting.summary();
      await meeting.remove();
      return null;
    });
  }

  // Runs "work" on a meeting and keeps what it changed.
  with(value, work, save = false) {
    const name = this.check(value);
    return this.serial(async () => {
      if (this.current?.id === name) { const result = await work(this.current); return result ?? this.current.view(); }
      const meeting = await Meeting.load(this.folder, name);
      const result = await work(meeting);
      if (save) await meeting.save();
      return result ?? meeting.view();
    });
  }

  read(name) { return this.with(name, () => {}); }
  rename(name, speakerId, to) { return this.with(name, (meeting) => { meeting.rename(speakerId, to); }, true); }
  merge(name, speakerId, into) { return this.with(name, (meeting) => { meeting.merge(speakerId, into); }, true); }
  retitle(name, title) { return this.with(name, (meeting) => { meeting.retitle(title); }, true); }

  // "md" or "txt". Gives a file name to suggest and the text.
  export(name, format = 'md') {
    return this.with(name, (meeting) => ({
      name: (meeting.title.replace(/[<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').slice(0, 80).replace(/[. ]+$/, '').trim() || 'Meeting') + ' ' + meeting.id + (format === 'txt' ? '.txt' : '.md'),
      text: format === 'txt' ? meeting.plainText() : meeting.markdown(),
    }));
  }

  // The path of the Markdown file, up to date and there even if it was deleted by hand.
  path(name) {
    return this.with(name, async (meeting) => {
      const missing = await fs.access(meeting.file).then(() => false, () => true);
      if ((meeting.running || missing) && !await meeting.writeText() && missing) throw new Error('The meeting file could not be written.');
      return meeting.file;
    });
  }

  remove(value) {
    const name = this.check(value);
    return this.serial(async () => {
      if (this.current?.id === name) throw new Error('Stop the meeting before you delete it.');
      for (const end of ['.md', '.md.tmp', '.jsonl']) await fs.rm(path.join(this.folder, name + end), { force: true });
    });
  }

  // Everything the meeting window can ask for. "start" and "stop" turn the sound capture on and off and call
  // start() and stop() here. "copy" gets text and "open" gets a path.
  async handle(value, { start, stop, copy, open, translate }) {
    const request = Request.parse(value);
    switch (request.what) {
      case 'state': return this.current?.view() ?? null;
      case 'start': await start(); return this.current?.view() ?? null;
      case 'stop': return await stop() ?? null;
      case 'list': return this.list();
      case 'read': return this.read(request.id);
      case 'rename': return this.rename(request.id, request.speaker, request.name);
      case 'merge': return this.merge(request.id, request.speaker, request.into);
      case 'title': return this.retitle(request.id, request.title);
      // Without a meeting it is only kept for the next one.
      case 'translate': await translate(request); return request.id ? this.translateTo(request.id, request.to) : null;
      case 'copy': await copy((await this.export(request.id, 'txt')).text); return null;
      case 'open': await open(await this.path(request.id)); return null;
      case 'delete': await this.remove(request.id); return this.list();
    }
  }
}

module.exports = { Meeting, Meetings, spoken, clock };
