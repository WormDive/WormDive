const { randomUUID } = require('node:crypto');
const { kindOf } = require('./small-talk.cjs');
const fs = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const { SIDE_TOOLS } = require('./protocol.cjs');
const { USE_WINDOW } = require('./behind.cjs');
const { TOOL: GOAL_TOOL } = require('./goals.cjs');

// Tasks next to the one on the screen. There is one mouse, so work that needs the screen waits in line. Files, web lookups,
// commands, and connections need none and run side by side.
const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const MOST = 8;
const BUSY = String.raw`(?:you|that|this|it)(?:.?re|.?s| are| is)? (?:still )?(?:do(?:ing)?|work(?:ing)?|busy|run(?:ning)?|at|on|going|draw(?:ing)?|writ(?:e|ing)|finish(?:ing)?)(?: (?:on )?(?:that|this|it))?`;
const BESIDE = new RegExp(String.raw`\b(?:(?:and |also )*(?:in the )?mean(?:while|time)|at the same time|in (?:the )?background|in parallel|on the side|separately|simultaneously|as (?:a|another) (?:separate|new|different|second) (?:task|job|thing)|(?:a|another) (?:separate|new|different|second|side) (?:task|job|thing)|unrelated(?: to (?:that|this))?|while ${BUSY})\b`, 'i');
const AFTER = new RegExp(String.raw`\b(?:(?:when|once|after|as soon as) (?:you|that|this|it)(?:.?re|.?s| are| is| have|.?ve)? (?:all |been )?(?:done|finished|ready|through|over|free|complete)(?! (?:\w+ing|(?:with )?(?:the|this|that|your|a) \p{L}+)\b)(?: with (?:that|this|it))?|after (?:that|this|it)(?! [\p{L}]+(?: [\p{L}]+)?,)|when you (?:finish|get a chance|have time)|afterwards?|next up)\b`, 'iu');
const AROUND = /^[\s,.:;-]*(?:(?:and|also|then|oh|please|hey|ok(?:ay)?|so|plus|can you|could you)[\s,.]+)*|[\s,.:;-]+$/gi;
// These words point at the work that is running.
const POINTS = /\b(?:it|its|them|they|same|there|above|below|underneath|another one|(?:the|this|that) (?:one|last|first|second|other))\b|\b(?:this|that|these|those)\b(?=\s*(?:$|[,.!?]|(?:to|in|on|with|and|from|as|by|for|into|instead|again)\b))/i;
const CORRECTS = /^\W*(?:no|nope|not|wait|stop|don.?t|do not|actually|instead|rather|i (?:meant|said)|only|just|but|oh|yes|yeah|ok|okay|good|great|nice|more|less|too)\b|\binstead\b/i;
const ABOUT_YOU = /\b(?:you|your|we|left|yet|done|long|going|here|screen|now|so far)\b/i;
// When or how something in the work at hand is to be done: "check the map before you move", "tell me when you see it"
const WITHIN = /\b(?:before|until|till|unless|if|when(?:ever)?|once|after|as soon as|(?:every|each) (?:time|\w+)) (?:you|it|they|there|the|that|this|an?|your|all)\b|\b(?:first|(?:every|each) (?:time|round|turn))\W*$/i;
// Only what is open now has a button to press, unless an app is named.
const CONTROLS = /^(?:please |just |you can |then )*(?:click|press|hit|tap|hold|push|pick|choose|select|restart|retry|try again|start (?:again|over))\b(?!.* (?:in|on) (?-i:\p{Lu}))/iu;
// "What does the timer say?" is about what is in view, and only the task on the screen sees it.
const IN_VIEW = /^(?:what|which|how|where|is|are|does|do)\b.*\bthe (?!(?:weather|news|time|date)\b)(?-i:\p{Ll})\p{L}+(?! of\b)/iu;
// Work that is complete in itself and needs no window
const APART = /^(?:please |can you |could you )?(?:look up|find out|search (?:for|the web)|google|check (?:my|the|if|whether|what)|convert|compress|zip|back ?up|download|e-?mail|send (?:an?|the|my)|summari[sz]e|translate|research|compare|tell me|remind me|count|list|rename|sort|organi[sz]e|write (?:me )?(?:a|an) (?:file|e-?mail|report|summary|note))\b/i;
const SCREEN = /\b(?:open|launch|click|press|type|scroll|drag|draw|paint|sketch|play|watch|windows?|screen|tab|button|browser|log ?in(?:to)?|sign ?in|on (?:the |that |this )?(?:web ?site|page)|(?:on|in) (?:youtube|google docs|discord|spotify|paint|word|excel|powerpoint|photoshop|notepad))\b/i;
const ON_WEB = /\b(?:(?:in|on|with|using|from) )?(?:(?:the|my|a|this|that|your|another|google|microsoft) )*(?:chrome|edge|browser|web ?sites?|pages?|tabs?|youtube|google docs)\b/gi;
const SEPARATE = ['do this in the meantime', 'take care of something else at the same time', 'here is another job for you', 'start a second task next to this one', 'while you are busy with that, do something else', 'handle this in the background'];
const CHANGES = ['change what you are doing', 'make it look different', 'add something to it', 'that is not what I meant', 'use another color', 'fix that part'];
const SMALL = new Set('about after also around been before between could does doing each every find from give have help into just know like look make more most much need only open other over please really should show some something task tell than that their them then there these they thing this those through time turn very want what when where which while will with would write your'.split(' '));

const wordsOf = (text) => new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((word) => !SMALL.has(word)).map((word) => word.slice(0, 5)));
const shared = (a, b) => { const other = wordsOf(b); return [...wordsOf(a)].filter((word) => other.has(word)).length; };
const without = (text, marker) => text.replace(marker, ' ').replace(AROUND, '').replace(/\s+/g, ' ').trim();
const short = (text) => { const line = text.split('\n').at(-1).trim(); return line.length > 60 ? line.slice(0, 57).trimEnd() + '…' : line; };

// What a request during a task is: a 'change' to it, a separate job 'beside' it or 'after' it, or 'ask' when it could be both.
// game: while a game is played, whether these words are about something outside of it. “Jump and hit at the same time” is a way to play, and no second job.
function placeOf(text, running, near = () => false, game = null) {
  if (game && !game.outside) return { where: 'change' };
  // "While you're at it" often goes on with the same work, so it decides nothing.
  const found = BESIDE.exec(text), during = found && !/\bat (?:it|this|that)$/i.test(found[0]), later = !found && AFTER.exec(text);
  const rest = found ? without(text, BESIDE) : later ? without(text, AFTER) : text.trim();
  if (rest.split(/\s+/).length < 2) return { where: 'change' };
  // "After that, save it" goes on with the same work.
  if (POINTS.test(rest)) return { where: 'change' };
  if (during) return { where: 'beside', text: rest };
  if (later) return { where: shared(rest, running) || CONTROLS.test(rest) ? 'change' : 'after', text: rest };
  if (CORRECTS.test(rest) || shared(rest, running) || WITHIN.test(rest) || IN_VIEW.test(rest) || rest.split(/\s+/).length < 4) return { where: 'change' };
  if (kindOf(rest) === 'question' && !ABOUT_YOU.test(rest) && !SCREEN.test(rest)) return { where: 'beside', text: rest };
  const apart = near(rest, SEPARATE), same = near(rest, CHANGES);
  if (apart && !same) return { where: 'beside', text: rest };
  // A question in the middle of a round would take longer than the job.
  return { where: APART.test(rest) && !same ? game ? 'beside' : 'ask' : 'change', text: rest };
}

// web: a browser is connected, so work on web pages needs no screen. Showing or playing something still does.
const usesScreen = (said, apps = [], web = false) => { const text = web ? said.replace(ON_WEB, ' ') : said; return SCREEN.test(text) || apps.some((name) => name.length > 2 && new RegExp(String.raw`\b(?:in|on|with|using|into|from) ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\b`, 'i').test(text)); };

// Whoever says “in the background” wants to keep the screen, so apps are used in windows behind. Only what has to be seen or drawn cannot be done there.
const needsFront = (text) => /\b(?:draw|paint|sketch|play|watch|drag|show me|on (?:my|the) screen|in front)\b/i.test(text);

// Words about the tasks themselves: how many at once, what is running, and stopping one of them.
// playing: a game is the task on the screen. What is to stop in it is mostly one thing of it, and “what are you doing” is a remark about how it goes.
function parseTaskTalk(raw, tasks = [], { playing = false } = {}) {
  const text = raw.trim().replace(/[.!?]+$/, '').replace(/^(?:(?:hey|ok(?:ay)?|please|so|and|can you|could you|would you)[\s,]+)+/i, '').replace(/[\s,]+please$/i, '');
  const at = String.raw`(?: (?:at (?:a|the same|one) time|at once|in parallel|side by side|simultaneously|together))`;
  const many = new RegExp(String.raw`^(?:(?:you (?:can|may|should)|let yourself|i want you to|set|allow|run|do|handle|work on|limit|never|only|from now on|always|don.?t)\b[\w ,']*?)?(?:up to|at most|no more than|max(?:imum)?(?: of)?|only|more than|to|run|do|handle|allow|work on)? ?\b(\d{1,2}|${NUMBERS.slice(1).join('|')}) (?:ai |different |of your )?(?:tasks?|things?|jobs?|requests?)${at}$`, 'i').exec(text);
  if (many) { const count = Number(many[1]) || NUMBERS.indexOf(many[1].toLowerCase()); if (count) return { what: 'limit', count: Math.min(MOST, count) }; }
  if (!tasks.length) return null;
  if (/^(?:what|which|how many|show|list|anything|is anything|are there|are you still)\b.*\b(?:running|working on|doing|in progress|waiting|in line|queued?|going on|tasks|busy with|up to)\b(?: (?:right )?now| at the moment| for me)?$/i.test(text) && text.split(/\s+/).length < 11 && !(playing && tasks.every(({ state }) => state === 'screen'))) return { what: 'list' };
  if (/^(?:stop|cancel|end|quit|abort|kill|drop) (?:everything|(?:all|every)(?: of)?(?: (?:them|it|the|my|your|those|running))*(?: (?:tasks?|jobs?))?|(?:the|both|your) (?:tasks|jobs))$/i.test(text)) return { what: 'stop-all' };
  if (/^(?:go on|carry on|continue|start|do|go ahead|move on)(?: with| to)? (?:the )?(?:next|waiting|other|rest|others)(?: (?:one|task|job|tasks|ones))?$/i.test(text) && tasks.some(({ state }) => ['held', 'paused', 'asks'].includes(state))) return { what: 'go-on' };
  const [, said, named] = /^(?:stop|cancel|end|quit|abort|kill|drop|forget(?: about)?|remove|skip|never ?mind)(?: working on| doing)? (?:the |that |my )?(.+?)( (?:task|job|one|thing|request))?$/i.exec(text) ?? [];
  if (!said) return null;
  // “Stop hitting the red one” in a game names no task.
  const noun = playing && !/task|job|request/i.test(named ?? '') ? undefined : named;
  const place = { waiting: 'waiting', next: 'waiting', background: 'working' }[said.toLowerCase()];
  const found = place ? tasks.filter(({ state }) => (state === 'held' ? 'waiting' : state) === place).slice(0, 1)
    : tasks.map((task) => ({ task, hits: shared(said, task.text) })).filter(({ hits }) => hits && (noun || hits === wordsOf(said).size)).sort((a, b) => b.hits - a.hits)
      .filter(({ hits }, _, all) => hits === all[0].hits).map(({ task }) => task);
  // "Skip the round" and "drop the flag" are moves in the task on the screen, whatever words it began with.
  if (playing && !noun && found[0]?.state === 'screen' && shared(said, found[0].text) < wordsOf(found[0].text).size) return null;
  if (!noun && found[0]?.state === 'screen' && /^(?:end|kill|drop|forget|remove|skip)\b/i.test(text)) return null;
  // Without the word "task", the words must fit exactly one of them.
  return found.length && (noun || found.length === 1) ? { what: 'stop', tasks: found, sure: !!noun } : null;
}

const NEEDS_SCREEN = {
  name: 'needs_screen', description: 'Call this when the task cannot be done without seeing the screen, using an app or a website in its window, or the mouse and keyboard. The task then waits for its turn at the screen and goes on there. Finish what works without the screen first.',
  schema: { type: 'object', properties: { left: { type: 'string', description: 'What is left to do there, in one sentence' } }, required: ['left'], additionalProperties: false }, readOnly: true,
};

const JOB_NOTES = {
  name: 'job_notes', description: 'Keep notes for a long job: what is done, what comes next, and what you found out that you need later. They replace your earlier notes. The job can go on for hours, and after a break, a restart of the PC, or a full conversation you have only the request and these notes. So write them after each finished part of a job with many parts, and not for a short one.',
  schema: { type: 'object', properties: { notes: { type: 'string', maxLength: 6000 } }, required: ['notes'], additionalProperties: false },
};

// A job that belongs to a goal writes down once how far it is, and the goal gets what lasts longer than the job.
const { done, next, state, finished } = GOAL_TOOL.schema.properties;
const GOAL_NOTES = { ...JOB_NOTES, description: JOB_NOTES.description + ' The other fields go into the goal of the user: no passwords, numbers of accounts, or private content there.', schema: { ...JOB_NOTES.schema, properties: { ...JOB_NOTES.schema.properties, done, next, state, finished } } };

// Why a job cannot go on right now although nothing is wrong with it, and when it is worth another try. Null for a real failure.
const MINUTE = 60_000, LONGEST = 7 * 24 * 60 * MINUTE;
function pauseFor(error, times = 0, now = Date.now()) {
  const said = error?.message ?? '';
  if (/insufficient|credit balance|billing|payment required|spend limit/i.test(said)) return null;
  if (error?.limit === 'rate' || /usage limit|(?:hit|reached) your limit|(?:weekly|session|daily|hourly) limit|limit to reset|too many requests|\b429\b|rate limit|overloaded/i.test(said)) {
    const given = error.retryAt > now ? error.retryAt : 0;
    return { why: 'limit', until: Math.min(now + LONGEST, given || now + Math.min(60, 5 * 2 ** times) * MINUTE) };
  }
  if (/fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|network|socket hang up|no internet/i.test(said)) return { why: 'internet', until: now + Math.min(15, 2 ** times) * MINUTE };
  return null;
}
// The conversation with the AI is full. With its notes, a new one can go on.
const FULL = /context (?:length|window|size)|maximum context|(?:prompt|input|conversation) is too long|too many (?:input )?tokens/i;

// What a task without the screen gets instead of the controller. It has its own session, and nothing here reaches the mouse,
// the screen, or the session of another task. Questions to the user go through the real one, one after another.
function deskOf(controller, task, { changed, needsScreen, behind, keep = () => {}, wait = delay }) {
  const desk = Object.create(controller), session = {
    source: task.source, title: short(task.text), request: task.text, mode: 'control', spoken: task.spoken, goal: task.goal, pictures: task.pictures, abort: new AbortController(), log: [], done: [], began: Date.now(), desk,
  };
  const never = () => { throw new Error('This task runs without the screen. Call needs_screen if it cannot go on without it.'); };
  return Object.assign(desk, {
    session, review: null, waiting: null, side: SIDE_TOOLS, plan: controller.plan?.meaning ? { meaning: controller.plan.meaning } : null, status: '', say: null,
    update() { task.status = desk.status; changed(); if (!(Date.now() - task.kept < 5000)) { task.kept = Date.now(); keep(); } },
    emit() {}, see() {}, start: never, end: never, stop: never, observe: async () => never(), waitForFollowUp: async () => {},
    thinks() { desk.status = 'Thinking'; desk.update(); },
    message(role, text, secret) { if (role === 'event') controller.message(role, text, secret); },
    async askReview(_session, reason, signal, options = {}) {
      desk.require(session, signal);
      if (controller.settings.approvals === 'never' && !options.must && !options.choices) return true;
      const stop = AbortSignal.any([session.abort.signal, ...(signal ? [signal] : [])]);
      let answer;
      // It waits for the answer however long that takes, and asks again when somebody is at the PC. Other jobs go on meanwhile.
      for (let times = 0; ; times++) {
        answer = await controller.question(session, 'For “' + session.title + '”: ' + reason, stop, { ...options, area: null, patient: true });
        if (answer !== 'later') break;
        task.asks = reason;
        desk.status = 'Waits for your answer';
        desk.update();
        const woken = new AbortController();
        task.wake = () => woken.abort();
        try {
          await wait(Math.min(60, 5 * 2 ** times) * MINUTE, undefined, { signal: AbortSignal.any([stop, woken.signal]) });
          while (await controller.native.request('idle', { any: true }).catch(() => 0) > MINUTE) await wait(15_000, undefined, { signal: AbortSignal.any([stop, woken.signal]) });
        } catch { stop.throwIfAborted(); } finally { task.wake = task.asks = null; }
      }
      desk.require(session, signal);
      return answer;
    },
    async runTool(own, name, raw, signal, ...more) {
      if (!SIDE_TOOLS.has(name)) never();
      const { target: _none, ...input } = raw ?? {};
      return Object.getPrototypeOf(controller).runTool.call(desk, own, name, name === 'confirm' ? input : raw, signal, ...more);
    },
    // The tools of plugins and memory, and the way to the screen
    withExit: (extra) => ({ ...extra, tools: [...(extra?.tools ?? []).filter((tool) => tool.name !== GOAL_TOOL.name || !tool.schema.properties.done), ...(behind ? [USE_WINDOW] : []), session.goal ? GOAL_NOTES : JOB_NOTES, NEEDS_SCREEN], run: async (name, args) => {
      if (name === JOB_NOTES.name) {
        task.notes = String(args.notes ?? '').slice(0, 6000);
        const { notes: _own, ...lasting } = args, { goal } = session;
        if (goal) task.goal = goal;
        keep();
        // The notes of the job are kept either way.
        if (goal && Object.values(lasting).some((value) => value !== null && value !== undefined)) try { await extra.run(GOAL_TOOL.name, { ...lasting, goal }); } catch (error) { return { text: JSON.stringify({ kept: true, goal: error.message }) }; }
        return { text: JSON.stringify({ kept: true }) };
      }
      if (behind && name === USE_WINDOW.name) {
        try {
          desk.status = 'Working in a window behind yours';
          desk.update();
          const { text, image } = await behind.use(session, args ?? {}, { ask: desk.askReview, always: controller.settings.approvals === 'always', signal: session.abort.signal, log: (what) => session.log.push(what), note: (item) => controller.takeBack?.note(session, item) });
          if (text.done && session.progress) {
            session.progress.effects.push('In “' + text.window + '”: ' + text.done.join(', ') + '.');
            session.progress.remaining = 48;
          }
          keep();
          return { text: JSON.stringify(text), image };
        } catch (error) {
          session.abort.signal.throwIfAborted();
          return { text: JSON.stringify({ error: error.message }), error: true };
        }
      }
      if (name !== NEEDS_SCREEN.name) return extra.run(name, args);
      needsScreen(String(args.left ?? '').slice(0, 400));
      return { text: { waiting: true } };
    } }),
  });
}

class SideTasks {
  // work(desk, task, signal): does one task with the AI and returns the answer. show(task): starts one on the screen.
  // free(): whether the screen can take one now. busy(): whether the AI works on the screen. limit(): AI tasks at once.
  constructor({ controller, work, show, free, busy, limit, changed = () => {}, report = () => {}, behind = null, file = null, wait = delay }) {
    Object.assign(this, { controller, work, show, free, busy, limit, changed, report, behind, file, wait });
    this.tasks = [];
    this.held = false;
  }

  view() { return this.tasks.map((task) => ({ id: task.id, title: short(task.text), state: this.stateOf(task), screen: task.screen, status: task.status ?? '' })); }

  // Jobs are kept in a file on this PC, so that they go on after a restart. Pictures are not, and neither is one that still has them.
  keep() {
    if (!this.file) return;
    const jobs = this.tasks.filter(({ pictures }) => !pictures?.length).map(({ id, text, spoken, source, screen, done, notes, left, until, desk, goal }) => ({ id, text, spoken, source, screen, goal, done: [...desk?.session.progress?.effects ?? done].slice(-60), notes, left, until }));
    try {
      fs.writeFileSync(this.file + '.new', JSON.stringify(jobs), { mode: 0o600 });
      fs.renameSync(this.file + '.new', this.file);
    } catch (error) { this.problem ??= error; }
  }

  // After a start of WormDive. What needs the mouse waits for a word, the rest goes on. Returns what was there.
  restore() {
    let saved = [];
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* None, or not readable. Then there is nothing to go on with. */ }
    const jobs = (Array.isArray(saved) ? saved : []).filter((job) => typeof job?.id === 'string' && typeof job.text === 'string' && job.text.trim() && !this.tasks.some(({ id }) => id === job.id)).slice(0, 20)
      .map(({ id, text, spoken, source, screen, done, notes, left, until, goal }) => ({ id, text, ...(Number.isInteger(goal) && { goal }), spoken: !!spoken, source: String(source ?? ''), screen: !!screen, done: Array.isArray(done) ? done.filter((one) => typeof one === 'string') : [], notes: typeof notes === 'string' ? notes : '', left, until: Number(until) || 0, resumed: true }));
    this.tasks.push(...jobs);
    if (jobs.some(({ screen }) => screen)) this.held = true;
    this.next();
    return jobs;
  }

  stateOf(task) { return task.asks ? 'asks' : !task.desk && task.until > Date.now() ? 'paused' : task.desk ? 'working' : task.screen && this.held ? 'held' : 'waiting'; }

  list() { return this.tasks.map((task) => Object.assign(task, { state: this.stateOf(task) })); }

  // One that waits for an answer does not hold up the others.
  get working() { return this.tasks.filter(({ desk, asks }) => desk && !asks).length; }

  // screen: it needs the mouse, or it was asked to come after what is running.
  add({ text, spoken = false, source = '', pictures, screen = false, done = [], goal }) {
    if (this.tasks.length >= 20) throw new Error('20 tasks are waiting already. Wait until some are done, or stop some.');
    const task = { id: randomUUID(), text, spoken, source, pictures, screen, done, ...(goal && { goal }) };
    this.tasks.push(task);
    this.keep();
    if (screen && !this.controller.session) this.held = false;
    this.next();
    return task;
  }

  next() {
    clearTimeout(this.timer);
    for (const task of this.tasks) if (!task.screen && !task.desk && !(task.until > Date.now()) && this.working + (this.busy() ? 1 : 0) < Math.max(this.limit(), 1)) this.begin(task);
    const paused = this.tasks.filter(({ desk, until }) => !desk && until > Date.now());
    clearTimeout(this.later);
    if (paused.length) this.later = setTimeout(() => this.next(), Math.min(30 * MINUTE, Math.max(50, Math.min(...paused.map(({ until }) => until)) - Date.now() + 20))).unref?.();
    const waiting = !this.held && this.tasks.find(({ screen }) => screen);
    if (waiting && this.free()) {
      this.remove(waiting);
      this.keep();
      this.show(waiting);
    } else if (waiting) this.timer = setTimeout(() => this.next(), 700);
    this.changed();
  }

  async begin(task) {
    let left = null;
    const desk = task.desk = deskOf(this.controller, task, { changed: this.changed, behind: this.behind, keep: () => this.keep(), wait: this.wait, needsScreen: (what) => { left = what; desk.session.abort.abort(new Error('It needs the screen.')); } });
    const { session } = desk, { signal } = session.abort;
    let answer = '', error = null, rest = null;
    try { answer = await this.work(desk, task, signal); } catch (problem) { error = problem; }
    if (left !== null) {
      Object.assign(task, { desk: null, screen: true, status: '', left, done: [...task.done, ...session.progress?.effects ?? []] });
      this.report(task, session, { moved: true });
    } else if (error && !task.stopped && (rest = FULL.test(error.message) && (session.progress?.effects.length ?? 0) > task.done.length ? { until: 0 } : pauseFor(error, task.pauses))) {
      // Nothing is wrong with the job. It goes on from here when it can.
      const moved = (session.progress?.effects.length ?? 0) > task.done.length;
      Object.assign(task, { desk: null, status: '', done: [...session.progress?.effects ?? task.done], until: rest.until, pauses: moved ? 0 : (task.pauses ?? 0) + 1, resumed: true });
      // Once is enough. After that it only tries again.
      if (rest.why && !task.toldPause) { task.toldPause = true; this.report(task, session, { paused: rest }); }
      session.abort.abort();
    } else {
      this.remove(task);
      if (!task.stopped) this.report(task, session, error ? { error } : { answer });
      session.abort.abort();
    }
    this.keep();
    this.next();
  }

  remove(task) { this.tasks = this.tasks.filter((other) => other !== task); }

  stop(tasks) {
    for (const task of [...tasks]) {
      task.stopped = true;
      this.remove(task);
      task.desk?.session.abort.abort(new Error('Stopped.'));
    }
    this.keep();
    if (!this.tasks.some(({ screen }) => screen)) this.held = false;
    this.next();
  }

  stopAll() { this.stop(this.tasks); }

  // WormDive ends, and the jobs do not. They go on after the next start.
  close() {
    this.keep();
    this.file = null;
    clearTimeout(this.later);
    this.stopAll();
  }

  // After the user stopped the task on the screen, the mouse does not start moving again by itself.
  hold() { if (this.tasks.some(({ screen }) => screen)) this.held = true; this.changed(); return this.held; }

  goOn(id) {
    this.held = false;
    for (const task of this.tasks) { if (!id || task.id === id) { task.until = 0; task.wake?.(); } }
    const first = id && this.tasks.find((task) => task.id === id);
    if (first) this.tasks = [first, ...this.tasks.filter((task) => task !== first)];
    this.next();
  }

  // What is running, in words
  said() {
    const names = (list) => list.map(({ text }) => '“' + short(text) + '”').join(', ');
    const { session } = this.controller, all = this.list(), working = all.filter(({ state }) => state === 'working'), asks = all.filter(({ state }) => state === 'asks'), paused = all.filter(({ state }) => state === 'paused'), waiting = all.filter(({ state }) => ['waiting', 'held'].includes(state));
    return [session && 'On the screen: ' + names([{ text: session.request ?? session.title }]) + '.', working.length && 'Next to it: ' + names(working) + '.', asks.length && 'Waiting for your answer: ' + asks.map(({ text, asks: what }) => '“' + short(text) + '”: ' + what).join(' ') , paused.length && 'Going on later by themselves: ' + names(paused) + '.', waiting.length && 'Waiting: ' + names(waiting) + '.'].filter(Boolean).join(' ').replace(/^Next to it/, 'Running') || 'Nothing is running.';
  }
}

module.exports = { pauseFor, needsFront, SideTasks, placeOf, parseTaskTalk, usesScreen, short, MOST };
