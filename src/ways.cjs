const { compact } = require('./match.cjs');

// Some things can be done in several good ways that end differently: a picture drawn in Paint or made by an AI, or one of two accounts.
// The user is asked once, only with what is really there. The answer is kept next to the preferred apps, and a sentence changes it.
// A way: { id, label, asks?: the words on its button, names?: other names people use for it }
const NEVER_KEPT = /\b(?:send|delet\w*|remov\w*|eras\w*|buy|pay|purchas\w*|order|post|publish\w*|shar\w*|submit\w*|instal\w*|overwrit\w*|replac\w*|discard\w*|sav(?:e|ing)|sign|allow\w*|approv\w*|accept\w*|agree\w*|confirm\w*|yes|cancel)\b/i;
const NONE = 'Never mind';
const FOR = String.raw`(?: (?:for|to|when i|when you|whenever i) (?<work>[\w ]{3,40}?))?`, END = String.raw`(?: (?:from now on|every time|always|anymore|any more|please|instead|by default))*[.!]*$`;
const START = String.raw`^(?:(?:no|nope|okay|ok|actually|please|hey|and|well)[\s,]+)*(?:from now on,? |next time,? )?`;
const YES = [String.raw`(?:i (?:want|prefer|would like)(?: you)?(?: to)? |i.?d (?:like|rather|prefer)(?: you)?(?: to)? |let.?s )?(?:always |only |just )?(?:use|go with|stick (?:with|to)|take|do it (?:in|with)|make (?:it|them) (?:in|with)) (?<name>[\w .+-]{2,40}?)`, String.raw`i prefer (?<name>[\w .+-]{2,40}?)`].map((part) => new RegExp(START + part + FOR + END, 'i'));
const NO = [String.raw`(?:i )?(?:don.?t|do not|never|stop)(?: want(?: you)? to| ever)? (?:use|using|take|spend(?: money on)?) (?<name>[\w .+-]{2,40}?)`, String.raw`no more (?<name>[\w .+-]{2,40}?)`].map((part) => new RegExp(START + part + FOR + END, 'i'));
const ASK = new RegExp(START + String.raw`(?:always |just )?(?:ask|check with) me (?:again|first|every time|each time|which (?:one|way|app)[\w ]{0,30}|how)(?: (?:about|for|before|when)(?: you)?(?: make| making| do| doing)? (?<work>[\w ]{3,40}?))?` + END, 'i');

class Ways {
  // store: the kept answers by action, and save() to keep them.
  constructor({ store = { ways: {} } } = {}) { this.store = store; store.ways ??= {}; }

  of(action) { return this.store.ways[action] ??= {}; }

  keep(action, change) {
    const kept = Object.assign(this.of(action), change);
    for (const [name, value] of Object.entries(kept)) if (value === undefined || Array.isArray(value) && !value.length) delete kept[name];
    this.store.save?.();
  }

  // What the user has already decided, or the only way that is left. Null when it has to be asked.
  decided(action, ways) {
    const { use, avoid = [] } = this.of(action), left = ways.filter(({ id }) => !avoid.includes(id));
    return ways.find(({ id }) => id === use) ?? (left.length === 1 ? left[0] : ways.length === 1 ? ways[0] : null);
  }

  // ask(question, choices) gives the answer in words, or null. Gives a way, or null when the user wants none of them.
  async choose(action, ways, question, ask) {
    const known = this.decided(action, ways);
    if (known || !ways.length) return known;
    const { avoid = [] } = this.of(action), offered = ways.filter(({ id }) => !avoid.includes(id)).slice(0, 3), words = (way) => (way.asks ?? 'Use ' + way.label).slice(0, 40);
    const answer = await ask(question, [...offered.map(words), NONE]), way = offered.find((one) => words(one) === answer) ?? null;
    if (way) this.keep(action, { use: way.id });
    return way;
  }

  // Whether a sentence sounds like one that changes a choice, before anything is looked up for it.
  static talk(text) { return text.length <= 160 && [ASK, ...YES, ...NO].some((pattern) => pattern.test(text.trim())); }

  // The same for a question that the AI words itself, such as which account or folder. What sends, deletes, or costs is asked every time.
  known(action, question, choices) {
    if (NEVER_KEPT.test([question, ...choices].join(' '))) return null;
    const { use } = this.of('asked: ' + compact(action));
    return choices.find((choice) => compact(choice) === use) ?? null;
  }

  answered(action, question, choices, answer) {
    if (NEVER_KEPT.test([question, ...choices].join(' '))) return;
    // Only the newest hundred, so that the file stays small.
    const old = Object.keys(this.store.ways).filter((name) => name.startsWith('asked: '));
    for (const name of old.slice(0, Math.max(0, old.length - 99))) delete this.store.ways[name];
    this.keep('asked: ' + compact(action), { use: compact(answer) });
  }

  // "Use ChatGPT for pictures", "don't use my API key", "ask me again". last: the action the user was just asked about or that has just run.
  // actions: { name: { said: words for it, ways } }. Gives { action, use | avoid | ask }, or null when it is about something else.
  learn(text, actions, last) {
    if (text.length > 160) return null;
    const said = text.trim(), match = (patterns) => patterns.map((pattern) => pattern.exec(said)).find(Boolean);
    const again = ASK.exec(said), yes = !again && match(YES), no = !again && match(NO), found = again || no || yes;
    if (!found) return null;
    const { name = '', work } = found.groups, action = work ? Object.keys(actions).find((key) => actions[key].said.test(work)) : last;
    if (!action || !actions[action]) return null;
    if (again) { this.keep(action, { use: undefined, avoid: undefined }); return { action, ask: true }; }
    const wanted = compact(name.replace(/^(?:the|my|your) /i, '')), way = actions[action].ways.find(({ label, names = [] }) => [label, ...names].some((one) => compact(one) === wanted));
    if (!way) return null;
    const { use, avoid = [] } = this.of(action), rest = avoid.filter((id) => id !== way.id);
    this.keep(action, no ? { avoid: [...rest, way.id], ...(use === way.id && { use: undefined }) } : { use: way.id, avoid: rest });
    return { action, [no ? 'avoid' : 'use']: way.label };
  }
}

module.exports = { Ways, NONE };
