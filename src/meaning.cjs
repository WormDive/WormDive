const { readFileSync, writeFileSync, renameSync, mkdirSync } = require('node:fs');
const path = require('node:path');
const { WordSense, likeness } = require('./word-sense.cjs');
const { SECRET } = require('./memory.cjs');
const { words, score } = require('./match.cjs');
const { nods } = require('./small-talk.cjs');

// Understands what somebody wants to get done, whatever words they use for it. A small classifier compares the meaning of a
// request with the things WormDive can do by itself. When it is not sure, the AI decides, and what the AI did is remembered.
const HASHED = 2048, SIZE = 256 + HASHED, NONE = 0;
const SURE = 0.8, CAREFUL = 0.93;
// How close a request has to be to one that the AI has worked out before.
const KNOWN = 0.9, MOST = 400;
// Words are only kept for a deed that they at least hint at.
const HINT = 0.002;
// How close two names have to be to mean the same, and how much closer than the next one.
const LIKE = 0.55, APART = 0.2;
const REPEATS = 90_000;
// Where a longer request goes on with something else. A part alone is less certain than the whole.
const PARTED = /[.!?;:,\n]+\s*|\s(?:and|then|so|but|because)\s/i, IN_PART = 0.3;
// A second request, a condition, a number, somebody's exact words, or the end of all work need more than one known action.
const MORE = /\b(?:and then|then|unless|until|whenever|as soon as|except|instead of|but (?:not|don.?t|leave|keep)|(?:power|shut|turn)(?:ing)? (?:it |this |everything )?(?:off|down) (?:in|at|later|after|when|tonight)|power(?:ing)? (?:off|down)|restart|reboot|shutdown|log ?(?:off|out))\b|["“”\d]|\n|^(?:please\s+)?(?:do not|don.?t|never)\b/i;
// Something that is to happen only later is not to be done now: "lock the PC when nobody uses it".
const LATER = new RegExp([
  '(?<=\\S\\s)(?:wh?en(?:ever)?|once(?! more)|(?:as )?soon as|if|after|until|till|by the time|at the end of|at the point|on completion)\\b(?! this one)',
  '^(?:if|once|after|wh?enever|in case|in the event|at the end of|by the time|following|on completion)\\b(?! more)',
  '\\b(?:every ?time|each time|next time|the (?:moment|second|minute) (?!half))\\b',
  '^wh?en\\b(?!.s\\b| (?:is|are|was|were|did|do|does|will|can)\\b)',
  '\\b(?:let|finish|wait) .*\\b(?:and|then)\\b',
].join('|'), 'i');
// The same for a request to be told later, where “as soon as” is no second request.
const SECOND = /\b(?:and|then|or|unless|until|till|except|but|every|each|after that)\b|["“”\d]|\n|^(?:please\s+)?(?:do not|don.?t|never)\b/i;
// "Remember to look at the timer" is advice for the work that goes on, not a wish to see the timers.
const ADVICE = /^(?:(?:always|also|and) )?(?:remember|(?:don.?t|do not|never) forget|keep in mind|keep an eye|watch out|look out|be careful|mind)\b/i;
// "Make the title in this window bold" is about something inside the window and not about the window. The same goes for "close the panel on the left".
const INSIDE = /\b(?:the|my|this|that|these|those|all|every|each|its|some|an?)\s+(?!(?:whole |entire )?(?:window|app|program|application)\b)(?:[\p{L}\p{N}'-]+\s+){1,5}?(?:in|inside|within|on|at the (?:top|bottom|side) of)\s+(?:this|that|the|my)\s+(?:[\p{L}'-]+\s+)?(?:window|app|program|application|page|tab|document|screen)\b/iu;
const A_PART = /^(?:can you |could you |would you |i want you to )?(?:close|open|delete|remove|click|press|select|choose|use|read|rename|copy)\b.*\bon the (?:left|right)\b/i;
// The deeds that move, size, or close a window.
const OF_WINDOW = /\b(?:window|the app|\{app\})/i;
// Somebody who asks how something is does not want it changed, and somebody who wants something done is not helped by being told about it.
const QUESTION = /^(?:am i|is|are|was|were|did|does|what|which|when (?:is|are|was|were|do|does|did|will)|where|who|how (?:much|many|long|old|far))\b/i, TELLING = /^(?:what|which|when|why|is|do|does|how|did)\b/i, FETCH = /^(?:(?:get|take|bring) me (?:to|into|back)|go to|open|put|type|write|insert|paste|add)\b/i;
// A day, a place, a number, or an older one needs more than the plain deed.
const NARROWER = {
  'what is the date': /\b(?:tomorrow|yesterday|next|last|until|till|ago|from|week|in|on|put|type|write|insert|here)\b/i, 'what time is it': /\b(?:in|at|until|till|for|put|type|write|insert|here)\b/i,
  'take a screenshot': /\b(?:last|latest|previous|recent|old|open|find|taken|took)\b/i,
  'next song': /\b(?:two|three|four|five|\d+)\b/i, 'previous song': /\b(?:two|three|four|five|\d+)\b/i,
  'turn the volume down': /\b(?:quarter|third|half|percent|\d+)\b|%/i, 'turn the volume up': /\b(?:quarter|third|half|percent|\d+)\b|%/i,
  'open sound settings': /^(?:use|switch|change)\b.*\b(?:speakers?|headphones|headset|earbuds|instead)\b/i,
};
const LEAD = /^(?:(?:um+|uh+|oh|hey|hi|okay|ok|so|well|yo|yeah|alright|all right|please|just|now|like|man|bro|dude)[\s,.!]+)+/i;
const TAIL = /(?:[\s,]+(?:please|thanks|thank you|for me|bro|man|dude))+$/i;

const plain = (text) => String(text).normalize('NFKC').replace(/[’‘]/g, "'").replace(LEAD, '').replace(/[.!?\s]+$/, '').replace(TAIL, '').replace(/\s+/g, ' ').trim();

function hash(text) {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  return (value >>> 0) % HASHED;
}

// The meaning as a whole, and which words stand next to each other: "turn it down" is not "turn down it all".
function features(sense, text) {
  const list = text.toLowerCase().replace(/'/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];
  const pairs = [...new Set([...list, ...list.slice(1).map((word, i) => list[i] + ' ' + word)].map(hash))];
  return { of: sense.of(text) ?? new Float32Array(256), pairs, weight: 0.5 / Math.sqrt(pairs.length || 1) };
}

// How likely each deed is meant, by the trained numbers. The first one is "something else".
function likely({ of, pairs, weight }, numbers, starts, sizes) {
  const found = new Float64Array(starts.length);
  for (let deed = 0; deed < starts.length; deed++) {
    let sum = 0;
    const at = deed * SIZE;
    for (let i = 0; i < 256; i++) sum += numbers[at + i] * of[i] * 3;
    for (const pair of pairs) sum += numbers[at + 256 + pair] * weight;
    found[deed] = sum * (sizes?.[deed] ?? 1) + starts[deed];
  }
  const most = Math.max(...found);
  let total = 0;
  for (let i = 0; i < found.length; i++) total += found[i] = Math.exp(found[i] - most);
  return found.map((value) => value / total);
}

class Meaning {
  // folder: the word list and the trained numbers. file: what was learned on this PC.
  constructor(folder, file) {
    this.sense = new WordSense(folder);
    const { deeds, starts, sizes } = JSON.parse(readFileSync(path.join(folder, 'deeds.json'), 'utf8'));
    const data = readFileSync(path.join(folder, 'deeds.bin'));
    if (data.length !== (deeds.length + 1) * SIZE || starts.length !== deeds.length + 1) throw new Error('The trained numbers do not belong to these deeds.');
    Object.assign(this, { deeds, starts, sizes, file, numbers: new Int8Array(data.buffer, data.byteOffset, data.length), last: null });
    this.items = this.read();
    // The same for the kinds of work that need tools of their own. Without these numbers only key words decide about that.
    try {
      const { kinds, starts, sizes } = JSON.parse(readFileSync(path.join(folder, 'groups.json'), 'utf8')), data = readFileSync(path.join(folder, 'groups.bin'));
      if (data.length === (kinds.length + 1) * SIZE && starts.length === kinds.length + 1) this.groups = { kinds, starts, sizes, numbers: new Int8Array(data.buffer, data.byteOffset, data.length) };
    } catch { /* An older folder has none. */ }
  }

  // How likely a request needs each kind of work, such as { web: 0.9, games: 0.01 }. Null when that cannot be told.
  // In a long one a single part often says it: “I have a day off, so book us a table, somewhere near”.
  groupsOf(raw) {
    const text = plain(raw), { groups } = this;
    if (!groups || !text || !this.sense.of(text)) return null;
    const chances = (part) => likely(features(this.sense, part), groups.numbers, groups.starts, groups.sizes);
    const parts = text.split(PARTED).map((part) => plain(part)).filter((part) => words(part).length > 2).slice(0, 12), whole = chances(text), each = parts.length > 1 ? parts.map(chances) : [];
    return Object.fromEntries(groups.kinds.map((kind, i) => [kind, Math.max(whole[i + 1], ...each.map((part) => part[i + 1] * IN_PART))]));
  }

  read() {
    try {
      const items = JSON.parse(readFileSync(this.file, 'utf8'));
      return Array.isArray(items) ? items.filter((item) => typeof item?.say === 'string' && item.say.length <= 200 && (item.deed === null || this.deeds.some((deed) => deed.do === item.deed))).slice(-MOST).map((item) => this.known(item)) : [];
    } catch { return []; }
  }

  known({ say, deed, not }) { return { say, deed, ...(typeof not === 'string' && { not }), of: this.sense.of(say) }; }

  // not: what the words were wrongly taken for. Something else can still be learned for them.
  keep(say, deed, not) {
    if (SECRET.test(say)) return false;
    this.items = [...this.items.filter((item) => item.say !== say), this.known({ say, deed, not })].filter(({ of }) => of).slice(-MOST);
    this.write();
    return true;
  }

  write() {
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(this.file + '.tmp', JSON.stringify(this.items.map(({ say, deed, not }) => ({ say, deed, ...(not && { not }) })), null, 1), { mode: 0o600 });
    renameSync(this.file + '.tmp', this.file);
  }

  list() { return this.items.map(({ say, deed }) => ({ say, name: say, means: deed ? deed.replace('{app}', 'the app') : '' })); }
  drop(say) { this.items = this.items.filter((item) => item.say !== say); this.write(); }

  forget() { this.items = []; this.last = null; this.write(); }

  // The request without the name of an app in it, once for each app that could be meant.
  readings(text, apps) {
    const list = [...text.matchAll(/[\p{L}\p{N}+.#-]+/gu)], found = [{ text }];
    for (let size = Math.min(4, list.length - 1); size > 0; size--) for (let from = 0; from + size <= list.length; from++) {
      const start = list[from].index, end = list[from + size - 1].index + list[from + size - 1][0].length, name = text.slice(start, end);
      if (found.some((other) => other.app && start >= other.start && end <= other.end) || words(name).join('').length < 3) continue;
      if (apps.some((app) => score(name, app) >= 82)) found.push({ text: text.slice(0, start).replace(/\bthe $/i, '') + 'the app' + text.slice(end), app: name, start, end });
    }
    return found;
  }

  // { say, deed }: a plain request that means the same, or null when it is not certain.
  understand(raw, apps = []) {
    const text = plain(raw);
    // Only some deeds wait for something by themselves. Nothing else that is to happen later is done at once.
    const later = LATER.test(text);
    // "All right" is no word for the right side.
    if (!text || nods(raw) || ADVICE.test(text) || (later ? SECOND : MORE).test(text) || words(text).length > 18) return null;
    let best = null;
    const readings = this.readings(text, apps);
    for (const reading of readings) {
      const found = features(this.sense, reading.text), learned = this.nearest(found.of, !!reading.app);
      if (learned && learned.deed === null) return null;
      const chances = learned ? null : likely(found, this.numbers, this.starts, this.sizes);
      let top = NONE;
      if (chances) for (let i = 1; i < chances.length; i++) if (!!this.deeds[i - 1].app === !!reading.app && chances[i] > chances[top]) top = i;
      const deed = learned ? this.deeds.find((item) => item.do === learned.deed) : this.deeds[top - 1], chance = learned ? 1 : chances[top];
      // A download in an app of its own is none of the browser.
      if (deed && (!!deed.later !== later || later && !deed.app && readings.length > 1)) continue;
      if (deed && !learned && (QUESTION.test(text) && !TELLING.test(deed.do) || FETCH.test(text) && TELLING.test(deed.do) || NARROWER[deed.do]?.test(text))) continue;
      if (deed && !learned && OF_WINDOW.test(deed.do) && (INSIDE.test(reading.text) || A_PART.test(reading.text))) continue;
      if (deed && chance >= (deed.care ? CAREFUL : SURE) && !(best?.chance >= chance)) best = { deed, chance, app: reading.app };
    }
    if (!best) return null;
    // "A bit more" and "that was too much" are about what was just done.
    const before = Date.now() < this.last?.until ? this.last.deed : null;
    const deed = best.deed.do === 'again' ? before?.repeats && before : best.deed.do === 'less' ? this.deeds.find((item) => item.do === before?.back) : best.deed;
    return deed ? { say: deed.do.replace('{app}', best.app ?? ''), deed: deed.do, from: text } : null;
  }

  // Whether a text is about the same kind of thing as one of these.
  near(text, examples) {
    const of = words(text).length > 30 ? null : this.sense.of(plain(text));
    return !!of && examples.some((example) => likeness(of, this.sense.of(example)) >= LIKE);
  }

  // Whether it is about the same as one of these, and more than about any of the others.
  nearer(text, examples, others) {
    const of = words(text).length > 30 ? null : this.sense.of(plain(text)), best = (list) => Math.max(...list.map((example) => likeness(of, this.sense.of(example))));
    if (!of) return false;
    const near = best(examples);
    return near >= LIKE && near > best(others);
  }

  // The one name that means the same as what was said, or null when none or more than one could.
  alike(said, names) {
    const of = this.sense.of(plain(said));
    if (!of || words(said).length > 5) return null;
    const found = names.map((name) => ({ name, near: name.length > 60 ? 0 : likeness(of, this.sense.of(name) ?? of.map(() => 0)) })).sort((a, b) => b.near - a.near);
    return found[0]?.near >= LIKE && !(found[1]?.near > found[0].near - APART) ? found[0].name : null;
  }

  nearest(of, app) {
    let best = null, most = KNOWN;
    if (of) for (const item of this.items) {
      if (item.deed !== null && !!this.deeds.find((deed) => deed.do === item.deed).app !== app) continue;
      const near = likeness(of, item.of);
      if (near >= most) [best, most] = [item, near];
    }
    return best;
  }

  // Which deed was done last, also when plain words asked for it.
  did(steps, parse) {
    const deed = this.deedOf(steps, parse);
    this.last = deed && { deed, until: Date.now() + REPEATS };
  }

  deedOf(steps, parse) {
    if (!steps?.length || steps.length > 2) return null;
    const kind = (list) => JSON.stringify(list?.map((step) => [step.do, step.keys, step.do === 'open_app' ? !!step.new === step.new && step.new : step.target, step.change ?? Math.sign(step.amount ?? 0), step.to, step.translate, step.act, step.source, step.until,
      // “Spotify off” is not the whole list, and the browser is not the app for pictures.
      ['startup', 'opener', 'default app'].includes(step.target) && step.text,
      // A named network or website is more than the plain deed.
      ['join wifi', 'ping'].includes(step.target) && !!step.text]));
    this.kinds ??= this.deeds.filter((deed) => !['again', 'less'].includes(deed.do)).map((deed) => ({ deed, kind: kind(parse(deed.do.replace('{app}', 'Blender'))) }));
    const own = kind(steps);
    return this.kinds.find((entry) => entry.kind === own)?.deed ?? null;
  }

  // "Yes, go ahead" and "that one" say nothing by themselves, whatever the AI did after them.
  speaksOf(text, deed) { return likely(features(this.sense, text), this.numbers, this.starts, this.sizes)[this.deeds.indexOf(deed) + 1] >= HINT; }

  // The AI has done something that WormDive can do by itself. The next time these words are enough, unless the user said that this was wrong.
  learn(raw, steps, parse) {
    const text = plain(raw), deed = this.deedOf(steps, parse);
    if (!deed || !text || MORE.test(text) || LATER.test(text) || words(text).length < 2 || words(text).length > 18) return null;
    const refused = (say) => this.items.some((item) => item.say === say && item.deed === null && (!item.not || item.not === deed.do));
    if (refused(text)) return null;
    if (!deed.app) return this.speaksOf(text, deed) && this.keep(text, deed.do) ? deed.do : null;
    // What Windows itself does for an app has its name in the text.
    const reading = this.readings(text, [steps[0].do === 'pc' ? steps[0].text ?? '' : steps[0].target]).find(({ app }) => app);
    return reading && !refused(reading.text) && this.speaksOf(reading.text, deed) && this.keep(reading.text, deed.do) ? deed.do : null;
  }

  // The user said that this was not meant. From now on the AI decides about such words.
  wrong(text) { const had = this.items.find((item) => item.say === text); this.keep(text, null, had?.deed ?? had?.not); }
}

module.exports = { Meaning, LATER, features, likely, plain, SIZE };
