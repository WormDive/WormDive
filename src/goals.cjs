const fs = require('node:fs');
const path = require('node:path');
const { SECRET } = require('./memory.cjs');
const { gameOf } = require('./game-setups.cjs');
const { wordsOf } = require('./lessons.cjs');
const { named, soundsLike, SMALL, split } = require('./goal-sense.cjs');
const { LATER } = require('./meaning.cjs');
const { keepsOut } = require('./screen-maps.cjs');

// What takes several sittings or days: a quest, moving house, a tax return, sorting photos. A job (side-tasks.cjs) is one piece of work that
// goes on until it is done. A goal outlives all of them: it only notes how far somebody is. It starts nothing and never takes the mouse.
const MOST = { goals: 40, done: 40, failed: 8 }, SHOWN = { done: 8, failed: 3 };
const DAY = 86_400_000, MINUTE = 60_000;
// After this long without a word somebody is asked about it, and later it is no longer brought up by itself. Only the user deletes one that is open.
const ASK = 21 * DAY, FADES = 60 * DAY, KEPT_DONE = 30 * DAY, TALKED = 10 * MINUTE;

// Passwords in the languages that memory.cjs does not know, and what belongs to one person alone: addresses, numbers of accounts, links with what stands after the site.
const PRIVATE = /\b(?:passwort|kennwort|geheimzahl|contrase(?:ñ|n)a|mot de passe|parola|senha|wachtwoord|passcode|(?:login|log-in|sign-in|one-time|verification) code|cvc)\b/i;
const DATE = /^(?:(?:19|20)\d\d[-./ ]\d{1,2}[-./ ]\d{1,2}|\d{1,2}[-./ ]\d{1,2}[-./ ](?:19|20)\d\d|(?:19|20)\d\d ?[-/] ?(?:19|20)\d\d)$/;
const NUMBER = /(?<![\p{L}\p{N}])(?:[A-Z]{2}\d{2}(?: ?[A-Z\d]{2,4}){3,8}|\+?\(?\d(?:[ ()./-]{0,2}\d){6,})(?![\p{L}\p{N}])/gu;
const NAMED_NUMBER = /\b((?:account|customer|card|iban|policy|passport|licen[cs]e|member(?:ship)?|insurance|tax|social security|reference|konto|kunden|steuer|cuenta|cliente)[\p{L}-]*(?: (?:number|nummer|id|no\.?|nr\.?|n[uú]mero))?(?: is|:| =|#)? ?#?)(?=[\p{L}-]*\d)(?!(?:19|20)\d\d(?!\d))[\p{L}\d-]{4,}/giu;
const flat = (text) => typeof text === 'string' || typeof text === 'number' ? String(text).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ').trim() : '';
const atWord = (text, most) => text.length <= most ? text : text.slice(0, most - 1).replace(/\s+\S*$/, '') + '…';

// A text without what nobody should find in a file. A part with a password goes as a whole, because the secret can stand before or after the word.
function safe(raw, most) {
  const text = flat(raw).replace(/\bhttps?:\/\/(?:www\.)?([^\s/?#]+)\S*/gi, '$1').replace(/\S+@\S+\.\S+/g, '…')
    .replace(NUMBER, (found) => DATE.test(found.trim()) ? found : '…').replace(NAMED_NUMBER, '$1…');
  const kept = text.split(/(?<=[.!?;,])\s+/).filter((part) => !SECRET.test(part) && !PRIVATE.test(part)).join(' ');
  return atWord(/[\p{L}\p{N}]/u.test(kept) ? kept.trim() : '', most);
}
const plain = (text) => flat(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const listOf = (value) => Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
const timeOf = (value, other) => Number.isFinite(value) && value > 0 ? value : other;

// Where it was. In a browser that is the page, for a game also its name. What the user hides from WormDive does not come here: the caller leaves it out.
function placeOf(front) {
  if (!front || keepsOut(front)) return null;
  const app = safe(front?.app, 60).replace(/\.exe$/i, ''), key = app ? gameOf({ app: front.app, title: safe(front.title, 200) }) : '';
  if (!key) return null;
  let site = '';
  try { site = new URL(front.url).hostname.replace(/^www\./, ''); } catch { /* No address is known. */ }
  return { app, key, ...(key.includes('/') && { page: atWord(key.slice(key.indexOf('/') + 1), 80) }), ...(site && { site }), ...(safe(front.game, 80) && { game: safe(front.game, 80) }) };
}
const placeText = (where) => !where ? '' : where.game ? where.game : where.page || where.site ? [where.page && '“' + where.page + '”', where.site].filter(Boolean).join(' on ') + ' in ' + where.app : where.app;

// Only what leaves no doubt is a pattern. Everything else is decided by what it means, in goal-sense.cjs.
const ASKED = /^(?:(?:hey|hi|ok(?:ay)?|so|well|alright|all right|now|please|and|um+|uh+|yes|yeah|let'?s|let us|can (?:you|we)|could (?:you|we)|would you|will you|shall we|i(?:'d| would) like to|i (?:want|need|wanna)(?: you)? to|help me(?: to)?|time to|it'?s time to|you can|just|bitte|lass uns|por favor|vamos a)[\s,.!]+)+/i;
const GOES = /^(?:continue|resume|carry on|go on|keep going|keep (?:working|playing)|pick (?:\S+ ){0,4}(?:back )?up|weiter|weitermachen|fortsetzen|contin[uú]a\S*|sigue|seguimos|sigamos|retoma\S*|continuons|reprenons|continuiamo|riprendiamo)(?![\p{L}])|\bwhere (?:we|i) (?:left|stopped)\b/iu;
const LEFT = /\bwhere (?:were|did|was|are) (?:we|i|you)\b(?! (?:born|from|going|now\b))(?:.*\b(?:leave|left|stop\w*)(?: off)?\b)?|\b(?:what|how much|which (?:\p{L}+ )?)(?:'?s| is| are|)(?: there)?(?: still)? (?:left|missing|remaining|open)\b(?! of (?:this|that|it|him|her|me)\b)(?! (?:arm|side|hand|window|tab|door))|\bwhat (?:do|did|does|have) (?:i|we|you) (?:still )?(?:have|need|has)(?: left)?(?: still)? to do\b|\bhow (?:far|close) (?:are|am|is|did) (?:we|i|you)\b|\bwhat(?:'s| is| comes| was) (?:the )?next(?: step)?\b|\b(?:is|are) (?:there )?(?:anything|something|much|things)(?: still)? (?:left|missing|open|to do)\b|\bare (?:we|you) (?:there|done|finished|through)(?: yet)?(?= with)|\bwo (?:waren|sind) wir\b|\bwas fehlt\b|\b(?:qu[eé] (?:nos |me )?(?:falta|queda)|d[oó]nde (?:lo dejamos|nos quedamos|est[aá]bamos))\b|\bo[uù] en [eé]tions[- ]nous\b/iu;
// The word model knows English. These say the same in other languages, and nothing else.
const ELSEWHERE = /(?<!\p{L})(?:weiter(?:machen|arbeiten|spielen|lernen)?|wie weit|wie steht(?:['’]?s| es)|noch (?:zu tun|offen|übrig)|fehlt noch|zurück zu[rm]?|seguir|seguimos|sigamos|sigo|continuar|continuamos|me falta|nos falta|nos queda|me queda|cómo va(?:mos)?|retom\p{L}+|on reprend|reprend\p{L}+|continu(?:er|ons)|où en (?:est|sommes|suis)\S*|il (?:me |nous )?reste|riprend\p{L}+|continuiamo|a che punto|ci manca|mi manca|continuamos|falta fazer|verder)(?!\p{L})/iu;
const ASKS_ELSEWHERE = /^(?:(?:und|y|et|e) )?(?:wie|was|wo|wann|qu[eé]|c[oó]mo|cu[aá]nto|d[oó]nde|o[uù]|quoi|combien|il (?:me |nous )?reste|come|cosa|dove|a che)(?!\p{L})/iu;
const LISTS = /^(?:(?:what|which)(?: are| is|'s)?|show(?: me)?|list|tell me|do i have|have i)\b.{0,24}\b(?:goals?|(?:unfinished|open|ongoing|long[- ]term|started) (?:things|projects?|work|business|goals?)|projects? (?:are )?(?:still )?(?:open|going|unfinished)|on the go)\b[^,]{0,24}$/i;
// “Unfinished work in Jira” and “which projects are open” are about another list, unless somebody says that it is theirs.
const OTHER_LIST = /\b(?:in|on|at|from|of) (?!(?:the go|my (?:list|plate)|our (?:list|plate)|wormdive|total|general|all)\b)\S|^(?!.*\b(?:my|our|i|we|you|goals?|unfinished|ongoing|long[- ]term|started|on the go)\b).*\bprojects?\b/i;
const ENDED = /^(?:(?:i|we)(?:'ve|'m|'re| have| am| are)?(?: now| just| finally| already)*\s+(?:(?:all )?(?:done|finished|through) (?:with )?|finished |completed |wrapped up )(.+)|(.+?) (?:is|are|has been|have been)(?: now| finally| all| completely| already)* (?:done|finished|complete|completed|over|wrapped up))$/i;
const DROPS = /^(?:(?:please|just)\s+)?(?:forget(?: about)?|drop|delete|remove|give up(?: on)?|abandon|scrap|cancel|stop (?:tracking|keeping track of)|never ?mind)\s+(?:(?:the|my|our|that|this)\s+)?(?:(goal|project)\b(?: (?:about|of|to|with|for|called|named))?\s*)?(.+?)(\s+(?:goal|project))?$/i;
const QUESTION = /^(?:what|where|when|how|which|who|did|do|does|have|has|is|are|was|were|any|remind|tell)\b/i;
// About a thing of this moment: a video, the battery, the page before.
const MOMENT = /\b(?:video|song|music|track|movie|film|episode|podcast|download|upload|playback|recording|battery|storage|disk|drive space|space|memory|ram|(?:last|previous|first|next) (?:page|tab|window|slide|song|track)|calendar|inbox|volume|desktop|home ?page)\b/i;

// “Is there room before the move” is about something else, and the goal only says when.
const CONDITION = /\b(?:before|until|till|when|once|if|after|while) (?:\S+ )?the project\b/i;

// How clearly a goal has to be named, and how much more a sentence has to sound like going on than like a request of its own. What is less sure than
// that is only mentioned to the AI, unless it clearly is something else. Tuned on the first set of test/fixtures/goal-sayings.cjs.
const NAMED = 0.79, HEARD = 0.5, SURE = 0.05, HERE = 0, APART = -0.12, RIVAL = 0.1;

// What takes more than one sitting, so that the AI gets the tool to note it.
const SITTINGS = /\b(?:over the (?:next|coming) (?:few |couple of |\w+ )?(?:days?|weeks?|months?|evenings?|weekends?|sessions?)|(?:take|takes|taking|need|needs) (?:us |me |a |several |many |some |a few |a couple of )*(?:days|weeks|months|sessions|sittings|evenings|while)|(?:bit by bit|little by little|step by step over|in stages|in several sessions|(?:many|\w+) years of|a (?:bit|little|few|couple)(?: of \w+)? (?:every|each|a|per) (?:day|evening|night|week|weekend))|long[- ]term|keep track of|(?:track|note|remember|save) (?:my|our|the|how far) (?:progress|goal|we|i)|(?:do|finish) the rest (?:tomorrow|later|another day|next time)|(?:continue|go on) (?:this |it )?(?:tomorrow|another day|next time)|my goal is|nach und nach|in den nächsten (?:tagen|wochen)|poco a poco|petit à petit)\b/i;
const LONG_LIKE = ['help me move to a new apartment', 'do my tax return with me', 'sort all the photos of the last ten years', 'plan our wedding', 'finish the whole story of this game', 'let us complete this long quest', 'help me write my thesis', 'renovate the kitchen', 'organize my entire music collection', 'help me find a new job', 'learn Spanish with me', 'get every achievement', 'apply for citizenship', 'clean up my whole computer over time', 'build a big castle in the game', 'write a novel together', 'relocate to another country', 'digitize old family videos', 'restore the whole village in this game', 'prepare for the final exam', 'get my driving licence', 'do all the side quests', 'scan and file all my old documents', 'catalog my books', 'plan a long trip', 'get ready for the audit', 'set up my new business', 'do my bookkeeping for the whole year', 'build up my farm in this game', 'write my family history', 'level up my character', 'train for a marathon', 'study for an exam', 'build a website for my business', 'apply for a visa', 'archive a box of paper letters', 'finish my online course', 'restore an old car'];
const SHORT_LIKE = ['open the browser', 'rename this file', 'write an email to my boss', 'turn the volume down', 'what is a tax return', 'play some music', 'show me my photos', 'find the newest photo', 'translate this sentence', 'play one round', 'what time is it', 'start the game', 'search for a recipe', 'make the text bigger', 'explain this to me', 'close everything', 'send a picture to my sister', 'write a short poem', 'send him the photo', 'move this window to the left', 'sort this list', 'turn on dark mode', 'mute my microphone', 'delete this file', 'what is the capital of this country', 'beat this level', 'read this page to me', 'compare these two', 'convert this video', 'book a table for tonight', 'add a meeting for tomorrow', 'scan this page', 'how do I get a driving licence', 'print this document'];

const TOOL = {
  name: 'keep_goal', now: true, readOnly: true,
  description: 'Keep how far the user is with something that takes several sittings or days, so that it can go on later. Leave goal out for a new one. Write what you saw to be true, after each bigger part and when you stop. No passwords, numbers of accounts, or private content.',
  schema: { type: 'object', properties: {
    goal: { type: 'integer', description: 'Its number' }, what: { type: 'string', description: 'The goal in the words of the user' }, done: { type: 'array', items: { type: 'string' }, description: 'Steps that are newly done' }, next: { type: 'string', description: 'The next step' },
    proof: { type: 'string', description: 'What will show that all of it is done' }, state: { type: 'string', description: 'How things stand now' },
    failed: { type: 'object', properties: { step: { type: 'string' }, why: { type: 'string' } }, required: ['step', 'why'], additionalProperties: false },
    finished: { type: 'string', description: 'Only when all of it is done: what you saw that proves it' },
  }, additionalProperties: false },
};

// When it is not certain that a request is about a goal, the AI can read the notes, and that is all it has to know at first.
const LOOK = { name: TOOL.name, now: true, readOnly: true, description: 'Read the notes of a goal.', schema: { type: 'object', properties: { goal: { type: 'integer' } }, required: ['goal'] } };

const stepsOf = (list, most) => listOf(list).map((one) => ({ text: safe(one?.text, 160), at: timeOf(one?.at, 0) })).filter(({ text }) => text).slice(-most);
function readGoal(raw, now) {
  const text = safe(raw?.text, 200);
  if (!Number.isInteger(raw?.id) || raw.id < 1 || !text) return null;
  const where = raw.where && typeof raw.where.key === 'string' && typeof raw.where.app === 'string' ? Object.fromEntries(['app', 'key', 'page', 'site', 'game'].filter((name) => typeof raw.where[name] === 'string').map((name) => [name, raw.where[name].slice(0, 300)])) : null;
  return { id: raw.id, text, done: stepsOf(raw.done, MOST.done), left: Number.isInteger(raw.left) && raw.left > 0 ? raw.left : 0, next: safe(raw.next, 200), proof: safe(raw.proof, 200), state: safe(raw.state, 300), where,
    failed: listOf(raw.failed).map((one) => ({ step: safe(one?.step, 160), why: safe(one?.why, 200), at: timeOf(one?.at, 0) })).filter(({ step }) => step).slice(-MOST.failed),
    byUser: listOf(raw.byUser).filter((one) => ['text', 'proof'].includes(one)), added: timeOf(raw.added, now), seen: timeOf(raw.seen, now), asked: timeOf(raw.asked, 0), ended: timeOf(raw.ended, 0) };
}

// With a step that is done once more, only the newer one counts.
const addedTo = (list, step, most) => [...list.filter(({ text }) => plain(text) !== plain(step.text)), step].slice(-most);
// What a goal can be called by. Its steps say less than its name, because many other things happen in the same places.
const partsOf = (goal) => [{ text: goal.text + ' ' + (goal.where?.game ?? ''), worth: 1 }, { text: goal.next, worth: 0.75 }, { text: [goal.where?.page, goal.where?.site, ...goal.done.slice(-8).map(({ text }) => text)].filter(Boolean).join(' '), worth: 0.6 }];

class Goals {
  // on: whether the user wants goals to be kept. now: the time.
  constructor(file, { on = () => true, now = Date.now } = {}) {
    Object.assign(this, { file, on, now, items: [], talked: null });
    let source = null;
    try { source = fs.readFileSync(file, 'utf8'); } catch { /* Nothing was kept yet. */ }
    if (source === null) return;
    try {
      const saved = JSON.parse(source), ids = new Set();
      if (!Array.isArray(saved)) throw new Error('No list');
      this.items = saved.map((one) => readGoal(one, now())).filter((goal) => goal && !ids.has(goal.id) && ids.add(goal.id));
    } catch {
      // What somebody worked on for weeks is not written over because the file is damaged.
      try { fs.renameSync(file, file + '.damaged'); } catch { /* Then it stays where it is until the next change. */ }
    }
  }

  save() {
    // Only what is done goes by itself.
    this.items = this.items.filter(({ ended }) => !ended || this.now() - ended < KEPT_DONE);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.items, null, 1), { mode: 0o600 });
    fs.renameSync(this.file + '.tmp', this.file);
  }

  get open() { return this.on() ? this.items.filter(({ ended }) => !ended).sort((a, b) => b.seen - a.seen) : []; }
  get(id) { const goal = this.items.find((one) => one.id === id); if (!goal) throw new Error('There is no goal under that number.'); return goal; }

  // The same goal under nearly the same words, so that it is not kept twice.
  same(text) {
    const words = wordsOf(text);
    return this.open.find((goal) => plain(goal.text) === plain(text) || words.size > 0 && words.symmetricDifference(wordsOf(goal.text)).size === 0) ?? null;
  }

  // What the AI noted with keep_goal. front: { app, title, url, game } of the window it was in, or null when that is none of our business.
  note(given, front = null) {
    if (!this.on()) throw new Error('The user does not want goals to be kept.');
    const now = this.now(), what = safe(given?.what, 200), had = given?.goal === undefined ? what && this.same(what) : this.get(given.goal);
    if (!had && !what) throw new Error(flat(given?.what) ? 'WormDive does not keep passwords, codes, keys, or numbers of accounts. Say the goal without them.' : 'Say what the goal is.');
    if (!had && this.open.length >= MOST.goals) throw new Error('There are ' + MOST.goals + ' open goals. Ask the user which one can go. They are under Personal, Memory.');
    const goal = had || { id: Math.max(0, ...this.items.map(({ id }) => id)) + 1, text: what, done: [], left: 0, next: '', proof: '', state: '', where: null, failed: [], byUser: [], added: now, seen: now, asked: 0, ended: 0 };
    // Only asked for. Nobody worked on it for that.
    if (had && Object.keys(given).every((name) => name === 'goal')) return had;
    const proved = safe(given.finished, 200);
    if (given.finished !== undefined && !proved) throw new Error('Say what you saw that proves that it is done.' + (goal.proof ? ' It counts as done when: ' + goal.proof : ''));
    if (had && what && !goal.byUser.includes('text') && given.goal !== undefined) goal.text = what;
    const proof = safe(given.proof, 200);
    if (proof && !goal.byUser.includes('proof')) goal.proof = proof;
    const done = listOf(given.done).slice(0, 20).map((one) => safe(one, 160)).filter(Boolean);
    for (const text of done) {
      const count = goal.done.length;
      goal.done = addedTo(goal.done, { text, at: now }, MOST.done);
      if (count === MOST.done && goal.done.length === count) goal.left++;
      // What works now is no longer a warning, and it does not come next again.
      goal.failed = goal.failed.filter(({ step }) => plain(step) !== plain(text));
      if (plain(goal.next) === plain(text)) goal.next = '';
    }
    for (const name of ['next', 'state']) if (given[name] !== undefined) goal[name] = safe(given[name], name === 'state' ? 300 : 200);
    const step = safe(given.failed?.step, 160);
    if (step) goal.failed = [...goal.failed.filter((one) => plain(one.step) !== plain(step)), { step, why: safe(given.failed.why, 200), at: now }].slice(-MOST.failed);
    goal.where = placeOf(front) ?? goal.where;
    Object.assign(goal, { seen: now, asked: 0, ended: proved ? now : 0, ...(proved && { state: proved, next: '' }) });
    if (!had) this.items.push(goal);
    this.talked = { id: goal.id, at: now };
    this.save();
    return goal;
  }

  // Somebody worked on it, whether or not the AI noted something.
  touch(id) {
    const goal = this.items.find((one) => one.id === id);
    if (goal && !goal.ended) { Object.assign(goal, { seen: this.now(), asked: 0 }); this.save(); }
  }

  // The goals that words name, the clearest first: [{ goal, score, text }], where text is the sentence without the name.
  named(words, parts = partsOf) { return this.open.map((goal) => ({ goal, ...named(words, parts(goal)) })).filter(({ score }) => score >= HEARD).sort((a, b) => b.score - a.score); }

  // What somebody wants with a goal, or null when the words are about something else.
  // { how: 'continue' | 'tell' | 'done' | 'drop', goal } or { how, several }, { how: 'list' }, and { how: 'hint', goal } when it is not certain. A hint takes nothing
  // over: the request goes its usual way, and the AI hears in a few words that there is such a goal. 'continue' is the only one that asks for work.
  // front: the window in front. busy: something runs or waits that “continue” is about. talking: a chat is going on, and “where were we” is about that.
  pick(raw, { front = null, busy = false, talking = false } = {}) {
    const whole = flat(raw).replace(/[’‘]/g, '\''), text = whole.replace(ASKED, '').replace(/[.!?\s]+$/, '').replace(/[\s,]+(?:please|thanks|thank you|bitte|por favor)$/i, '');
    const all = this.open;
    if (!all.length || !text || text.length > 200) return null;
    if (LISTS.test(text) && !OTHER_LIST.test(text)) return { how: 'list' };
    const result = (how, goals) => !goals.length ? null : goals.length === 1 ? { how, goal: goals[0] } : { how, several: goals.slice(0, 4) };
    const ended = ENDED.exec(text), dropped = DROPS.exec(text), called = (goal) => [{ text: goal.text, worth: 1 }];
    // “Tell me when the move is done” is no news that it is.
    if (ended && !(ended[2] && (QUESTION.test(ended[2]) || /\b(?:when|once|if|until|till|before|after|as soon as|whether|that)\b/i.test(ended[2])))) return result('done', this.clearest(this.named(ended[1] ?? ended[2], called).filter(({ score }) => score >= NAMED)));
    // “Delete my photos” is a deed of its own, and only the word goal or project makes it one about what is kept.
    if (dropped) return dropped[1] || dropped[3] ? result('drop', this.clearest(this.named(dropped[2], called))) : null;
    const found = this.named(text), [best] = found, goes = GOES.test(text), left = LEFT.test(text);
    if (MOMENT.test(text) && !(best?.score >= 1)) return null;
    const key = front && placeOf(front)?.key, here = key ? all.filter(({ where }) => where?.key === key) : [];
    if (best) {
      const sounds = soundsLike(best.text), foreign = ELSEWHERE.test(text), more = sounds ? Math.max(sounds.on, sounds.asks) - sounds.apart : 0;
      // With the only goal there is in front of somebody, less is enough.
      const enough = all.length === 1 && here.length === 1 ? HERE : SURE;
      if (best.score >= NAMED && !best.order && !LATER.test(text) && !CONDITION.test(best.text) && (goes || left || foreign || sounds && more >= enough)) {
        const asks = left || (foreign ? ASKS_ELSEWHERE.test(text) : QUESTION.test(whole) && !/^how about\b/i.test(whole) || !goes && (/\?$/.test(whole) && !/^(?:can|could|would|will|shall|how about|want|wanna)\b/i.test(whole) || !!sounds && sounds.asks > sounds.on + 0.08));
        return result(asks ? 'tell' : 'continue', this.clearest(found));
      }
      return sounds && more < APART && !goes && !left || this.now() - best.goal.seen >= FADES ? null : { how: 'hint', goal: best.goal };
    }
    // Nothing is named. Then nothing else may be either: “continue the article about bees” is for the AI.
    const rest = split(text.replace(GOES, ' ').replace(LEFT, ' ')).filter(({ word }) => word.length > 2 && !SMALL.has(word) && !/^(?:work(?:ing)?|doing|playing|quest|project|task|goal|left|off|stopped?|yesterday|continue|going|far|finish(?:ed)?|weiter)$/.test(word));
    if (busy || rest.length || !goes && !left) return null;
    const how = left && !/\bwhere (?:we|i) (?:left|stopped)\b/i.test(text) ? 'tell' : 'continue';
    // What was just talked about, what belongs to the window in front, or the only one there is.
    const recent = this.talked && this.now() - this.talked.at < TALKED ? all.find(({ id }) => id === this.talked.id) : null;
    if (recent) return { how, goal: recent };
    if (talking) return null;
    // One bare word can be about a song or a video as well, so the mouse does not start to move for it.
    if (!here.length && /^\p{L}+(?: (?:on|going))?$/u.test(text)) return null;
    return result(how, here.length ? here : all.filter(({ seen }) => this.now() - seen < FADES));
  }

  // One, or those that are named about as clearly.
  clearest(found) { return found.filter(({ score }) => score >= found[0].score - RIVAL).map(({ goal }) => goal); }

  // For the AI, with the request that is about this goal. It says what was true the last time, and never what is true now.
  forAi(goal, { brief = false } = {}) {
    const day = (at) => new Date(at).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }), place = placeText(goal.where);
    if (brief) return 'Maybe about goal ' + goal.id + ', “' + atWord(goal.text, 60) + '”. Its notes: keep_goal with goal ' + goal.id + '.';
    const done = goal.done.slice(-SHOWN.done).map(({ text }) => text), before = goal.done.length + goal.left - done.length;
    return ['Goal ' + goal.id + ' of the user: “' + goal.text + '”.',
      done.length && 'Done' + (before ? ' (and ' + before + ' before)' : '') + ': ' + done.join('; ') + '.', goal.next && 'Next: ' + goal.next + '.',
      goal.failed.length && 'Did not work: ' + goal.failed.slice(-SHOWN.failed).map(({ step, why }) => step + (why ? ' (' + why + ')' : '')).join('; ') + '.',
      goal.proof && 'It is done when: ' + goal.proof + '.', 'Noted on ' + day(goal.seen) + (place && ', in ' + place) + (goal.state ? ': ' + goal.state : '') + '.',
      'These notes can be out of date, and the user may have gone on alone. Look at the app first, go by what it shows, and correct these notes.'].filter(Boolean).join(' ').replace(/([.!?…])\./g, '$1');
  }

  // For the user. Nothing was looked at for it, and it says so.
  words(goal) {
    const days = Math.floor((this.now() - goal.seen) / DAY), when = days < 1 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago', last = goal.done.at(-1)?.text;
    this.talked = { id: goal.id, at: this.now() };
    return ['“' + goal.text + '”, last worked on ' + when + '.', last && 'Done last: ' + last + '.', goal.next ? 'Next: ' + goal.next + '.' : !goal.state && !last ? 'I have no steps noted yet.' : '', goal.state && 'It stood like this: ' + goal.state + '.',
      'Say “go on”, and I check how it looks now and continue.'].filter(Boolean).join(' ').replace(/([.!?…])\./g, '$1');
  }

  summary() {
    const all = this.open;
    return all.length ? 'You have ' + (all.length === 1 ? 'one open goal: ' : all.length + ' open goals: ') + all.slice(0, 6).map(({ text, next }) => '“' + text + '”' + (next ? ', next: ' + next : '')).join('; ') + (all.length > 6 ? '; and ' + (all.length - 6) + ' more' : '') + '.' : 'You have no open goals.';
  }

  // One that nobody has spoken of for a while, for offers.cjs. No answer leaves it as it is. may: whether it can be offered now, by its key.
  due(may = () => true) {
    const now = this.now(), goal = this.open.filter(({ seen, asked }) => now - seen >= ASK && !asked).filter(({ id }) => may('goal ' + id)).at(-1);
    return goal ? { kind: 'goal', key: 'goal ' + goal.id, goal: goal.id, words: 'You last worked on “' + goal.text + '” ' + Math.floor((now - goal.seen) / DAY) + ' days ago. Should I keep it?', choices: ['Keep it', 'It is done', 'Delete it'] } : null;
  }
  answered(id, answer) {
    const goal = this.items.find((one) => one.id === id);
    if (!goal) return;
    if (answer === 'Delete it') return this.remove(id);
    if (answer === 'It is done') return this.finish(id);
    goal.asked = this.now();
    if (answer === 'Keep it') Object.assign(goal, { seen: this.now(), asked: 0 });
    this.save();
  }

  // What the user changes in the window. Their words are not changed by the AI afterwards.
  change(id, fields) {
    const goal = this.get(id);
    for (const [name, most] of [['text', 200], ['next', 200], ['proof', 200]]) {
      if (fields[name] === undefined) continue;
      const text = safe(fields[name], most);
      if (!text && (name === 'text' || flat(fields[name]))) throw new Error(flat(fields[name]) ? 'WormDive does not keep passwords, codes, keys, or numbers of accounts.' : 'A goal needs a name.');
      goal[name] = text;
      if (name !== 'next') goal.byUser = text ? [...new Set([...goal.byUser, name])] : goal.byUser.filter((one) => one !== name);
    }
    goal.seen = this.now();
    this.save();
    return goal;
  }

  finish(id) { Object.assign(this.get(id), { ended: this.now(), next: '' }); this.save(); }
  reopen(id) { Object.assign(this.get(id), { ended: 0, seen: this.now(), asked: 0 }); this.save(); }
  remove(id) { const goal = this.get(id); this.items = this.items.filter((one) => one !== goal); this.save(); return goal; }
  removeStep(id, part, index) { if (['done', 'failed'].includes(part)) { this.get(id)[part].splice(index, 1); this.save(); } }
  clear() { this.items = []; this.talked = null; this.save(); }

  // For the page: open ones first, the newest at the top.
  list() {
    const now = this.now();
    return [...this.items].sort((a, b) => !!a.ended - !!b.ended || b.seen - a.seen).map(({ id, text, done, left, next, proof, state, where, failed, seen, ended }) => ({ id, text, done: done.map((one) => one.text), before: left, next, proof, state, where: placeText(where), failed: failed.map(({ step, why }) => ({ step, why })), seen, finished: !!ended, rests: !ended && now - seen >= FADES }));
  }
}

// Whether a request is about something that takes more than one sitting. near: see nearer in meaning.cjs.
const takesLong = (text, nearer = () => false) => SITTINGS.test(text) || nearer(flat(text).split('\n').at(-1), LONG_LIKE, SHORT_LIKE);

module.exports = { Goals, takesLong, safe, TOOL, LOOK };
