const { stepsFrom } = require('./action-steps.cjs');
const { actionsIn, kitOf, completed, followed, FOLLOWED, saidOfKeys } = require('./play-plan.cjs');
const { whenOf, rotation, hintsFrom } = require('./game-notes.cjs');
const { allowed, sortedKeys, withoutForbidden, unwanted, walksFreely, NO_RUNNER, STOPS } = require('./play-keys.cjs');
const { inWindow, onDisplay } = require('./play-places.cjs');
const { PickUps, wishOf } = require('./play-loot.cjs');
const { NameTags, namesIn } = require('./name-tags.cjs');
const { besidesGame } = require('./providers.cjs');
const { GameSetups, gameOf } = require('./game-setups.cjs');
const { helpsWhen, windowsKey } = require('./screen-keys.cjs');
const { alike, combinesNothing, COMBINE, Playing, beside, inputsOf, playSummary, trouble, changeOf, sameColor, unknownNames, wayOf, FIRST_LOOK, NOTE } = require('./playing.cjs');
const { EventEmitter } = require('node:events');
const { randomInt, randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { whatItSays, restartIn, startsAgain, beginsWith, refused } = require('./round-words.cjs');
const { fitted, plainly } = require('./tidy-input.cjs');
const { linesOf } = require('./game-words.cjs');
const { KEYS } = require('./trainer.cjs');
const { moves: isMoving, paused, wordsIn } = require('./restarts.cjs');
const { desktopTools, isButton, gameKey } = require('./protocol.cjs');
const { hideKeys } = require('./commands.cjs');
const { blend, figure, flatten, inside, outside, rows, shade, colorControl, colorFields, letterGroups, box, hexOf } = require('./drawing.cjs');
const { OwnTools, visible: visibleControls } = require('./own-tools.cjs');
const { at, DesktopPlan, placeDisplays, chooseDisplay, sameBounds } = require('./desktop-plan.cjs');
const { controlRisk, keyRisk, covers, losesWork, forGood, askedFor, agrees, questionRisk } = require('./risk.cjs');
const { OneOk, aboutPress, moneyOf, onlyPrice, placeRisk, realMoney } = require('./one-ok.cjs');
const { phrasesOf } = require('./look-over.cjs');
const { together } = require('./picture-words.cjs');
const { compact, keyLabel, rank, score } = require('./match.cjs');
const { ChatMemory } = require('./chat-memory.cjs');
const { ByHand } = require('./by-hand.cjs');
const { checked, reasons, sorted, colorFor, scaleOf, toolsIn, findCanvas, findPalette } = require('./picture-fix.cjs');
const { Reach } = require('./reach.cjs');
const { Perception } = require('./perception.cjs');

// Names for looks, windows, and marks. The AI writes them out with every input, so they are short. The number never comes twice,
// and the two characters after it make a mistyped one fail instead of meaning another. The letter keeps them from passing for numbers.
let named = randomInt(36 ** 3);
const shortId = (letter) => letter + (++named).toString(36) + randomInt(36 ** 2).toString(36).padStart(2, '0');

function inputStep({ action, ...fields }, index) {
  const missing = { click: ['x', 'y'], scroll: ['x', 'y'], type: ['text'], press: ['keys'] }[action]
    .filter((name) => fields[name] === undefined);
  if (missing.length) throw new Error('Step ' + (index + 1) + ' (' + action + ') needs ' + missing.join(' and ') + '. No step was performed.');
  return { ...fields, type: action, ...(action === 'scroll' && { vertical: fields.vertical ?? 0, horizontal: fields.horizontal ?? 0 }) };
}

// The picture that the AI had. One message to the helper has room for about two million characters.
const pictureOf = ({ data }) => typeof data === 'string' && data.length < 1_500_000 ? { picture: data } : {};

function checkRules(rules) {
  for (const [index, rule] of rules.entries()) {
    const problem = rule.when.startsWith('color') && !rule.color && (rule.colorX === undefined || rule.colorY === undefined) ? 'needs color, or colorX and colorY' :
      rule.when.startsWith('image') && [rule.imageX, rule.imageY, rule.imageToX, rule.imageToY].includes(undefined) ? 'needs imageX, imageY, imageToX, and imageToY' :
      rule.when.startsWith('object') && !rule.object ? 'needs object' :
      ['press', 'hold'].includes(rule.do) && !rule.keys ? 'needs keys' :
        rule.keys?.some((key) => ['LWin', 'Menu', 'Delete'].includes(key)) ? 'cannot use the Windows, Alt, or Delete key' :
          (rule.atX === undefined) !== (rule.atY === undefined) ? 'needs both atX and atY' : null;
    if (problem) throw new Error('Rule ' + (index + 1) + ' ' + problem + '. Nothing was performed.');
  }
}

// Turn the model's few points into the full line the mouse follows.
function strokePath({ points, smooth, closed }) {
  if (!smooth || points.length < 3) return closed ? [...points, points[0]] : points;
  const at = (i) => closed ? points[(i + points.length) % points.length] : points[Math.max(0, Math.min(points.length - 1, i))];
  const path = [];
  for (let i = 0; i < points.length - (closed ? 0 : 1); i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const parts = Math.max(2, Math.min(24, Math.ceil(Math.hypot(c.x - b.x, c.y - b.y) / 8)));
    for (let part = 0; part < parts; part++) {
      const t = part / parts;
      const curve = (axis) => Math.max(0, Math.min(1000, 0.5 * (2 * b[axis] + (c[axis] - a[axis]) * t +
        (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis]) * t * t + (3 * b[axis] - a[axis] - 3 * c[axis] + d[axis]) * t ** 3)));
      path.push({ x: curve('x'), y: curve('y') });
    }
  }
  return [...path, closed ? path[0] : points.at(-1)];
}

// The picture to draw: a new one, or the refused one with its corrections.
function sketched(session, { fix, ...input }) {
  // Later shapes of the same picture lie on the same scale and use the same tools.
  const { open, color, ...base } = session.canvas ?? {};
  // Corrections of shapes that were left out while the rest was drawn are new shapes of the same picture.
  if (!input.shapes && !session.sketch && fix?.some(({ as }) => as)) { input.shapes = fix.flatMap(({ as }) => as ?? []); fix = undefined; }
  const kept = input.shapes ? base : session.sketch;
  const picture = { ...kept, ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) };
  if (!picture.shapes) throw new Error('Give shapes. No refused picture is kept.');
  if (fix) {
    const changes = new Map(fix.map(({ shape, as }) => [shape, as]));
    for (const number of changes.keys()) if (number > picture.shapes.length) throw new Error('There are only ' + picture.shapes.length + ' shapes.');
    picture.shapes = picture.shapes.flatMap((shape, index) => changes.has(index + 1) ? changes.get(index + 1) ?? [] : shape);
    if (!picture.shapes.length) throw new Error('No shape is left.');
  }
  // The color of the part before stays too.
  if (open && color && !picture.shapes[0].color) picture.shapes = [{ ...picture.shapes[0], color }, ...picture.shapes.slice(1)];
  return picture;
}

// What nothing but a game says, what is also on slides, in films, and in courses, what every program with a menu can say, and what the menu bar of an ordinary app says
const fitsLine = (words) => new RegExp('^(?:' + words + ')$');
const OF_GAMES = fitsLine(String.raw`(?:start |play |continue |load |save |quit |exit |leave )(?:the )?game|new (?:game|run)|single ?player|multi ?player|(?:\d|one|two) players?|(?:story|arcade|survival|endless|training|practice|versus) mode|free ?play|quick ?(?:play|match)|find (?:a )?match|(?:select|choose|pick) (?:a |your |an? )?(?:\w+ )?(?:character|fighter|hero|class|stage|level|map|mode|difficulty|car|team|weapon)|neues spiel|einzelspieler|mehrspieler|nuev[ao] (?:partida|juego)|un jugador|multijugador|nouvelle partie|multijoueur`);
const OFTEN_OF_GAMES = fitsLine(String.raw`campaign|versus|vs\.? \w+|co-?op|training|practice|ranked|solo|how to play|high ?scores?.*|game over|you (?:died|win|won|lose|lost)|level \d+|wave \d+|round \d+`);
// A title screen often has nothing else. Other programs say it to go on, and not to begin.
const BEGINS = fitsLine(String.raw`(?:press|tap|hit|click|push) (?:any|start|enter|space|a)\b(?!.*\b(?:continue|exit|close|quit|reboot|restart|boot|cancel|install|return)\b).*|(?:select|choose|pick) (?:a |your )?(?:character|fighter|hero|stage)`);
const IN_GAMES_TOO = [String.raw`play|start|continue|resume|spielen|jugar|jouer|fortsetzen|continuar|continuer`, String.raw`options?|settings|optionen|einstellungen|opciones|ajustes|parametres`, String.raw`controls|key bindings|steuerung|controles|commandes`, String.raw`quit|exit|quit to (?:desktop|menu)|beenden|salir|quitter`,
  String.raw`credits|creditos`, String.raw`tutorial`, String.raw`leaderboards?|achievements|ranking`, String.raw`score:? ?[\d.,]*`, String.raw`lives:? ?\d*`, String.raw`hp:? ?[\d/ ]*`, String.raw`ammo:? ?[\d/ ]*`, String.raw`time:? ?[\d:.]*`, String.raw`restart|retry|respawn`, String.raw`inventory|characters?|missions?|quests?|loadout|skins?|lobby`].map(fitsLine);
const OF_APPS = fitsLine('file|edit|view|tools|window|help|datei|bearbeiten|ansicht|hilfe|archivo|editar|ver|ayuda|fichier|edition|affichage|aide|library|playlists?|subtitles?|open file.*');
// One sign alone can be on a slide or in a film, so it takes several, and they are a good part of what is there.
function showsGame(lines) {
  const said = [...new Set(lines.map(({ text }) => String(text ?? '').normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/\s+/g, ' ')).filter(Boolean))], count = (one) => said.filter((text) => one.test(text)).length;
  if (count(OF_APPS) > 1) return false;
  const begins = count(BEGINS), own = count(OF_GAMES) + said.filter((text) => BEGINS.test(text) && !OF_GAMES.test(text)).length, often = count(OFTEN_OF_GAMES), too = IN_GAMES_TOO.filter((one) => count(one)).length;
  if (own > 1 || own && often + too || begins && said.length < 5) return true;
  return often + too > 2 && (often > 0 || count(IN_GAMES_TOO[0]) > 0) && (often + too) * 4 >= said.length;
}
// Which window it is, with what it shows. A player and a browser show one thing after another. Numbers in a title only count something.
const shownIn = ({ foreground, process: id, title }) => [foreground, id, String(title ?? '').toLowerCase().replace(/[\d.,:%()]+/g, ' ').replace(/\s+/g, ' ').trim()].join();
// A yes is looked at again after a while, because a film can look like a game for a moment. A no sooner, because a game shows its menu only after it has loaded.
const STAYS_GAME = 180_000, LOOK_AGAIN = 20_000, LOOK_LATER = 1500;

// What plays cannot take over what was asked for.
class NewPlay extends Error {}
// What a page of a game is called that shows its keys
const KEY_PAGE = /\b(?:controls?|controller|key ?(?:bind(?:ing)?s?|board|map(?:ping)?|config(?:uration)?|s)|input|steuerung|tasten(?:belegung)?|controles|teclas|commandes|touches|comandi)\b/i;
const NO_NUMBERS = 'The other numbers are not followed, because the user has turned learning from games off or this window is no game.';
// Said once for each game before keys are pressed that nobody knows. A minute of looking saves the user from explaining it all.
const LEARN_FIRST = 'Nobody knows yet what the keys of this game do, so nothing was begun. Learn that first, without asking the user: open its page with the controls, mostly under Options or Settings or in the pause menu, with run_plan. WormDive reads and keeps it. If there is none, search the web for the controls and how to play it well, also for how skilled players combine the keys. Then call play with every key and what it does, those combinations as sequences in actions, such as “down+C” or “C C X”, the goal, and the rules. If neither helps, call play again as it was, and the keys are tried out.';
// What native/Skills.cs says when somebody made the window larger or smaller
const OTHER_SIZE = 'the window has another size now';
// How long a round has to go on before each look for a bar of an old setup, in milliseconds
const BAR_LOOKS = [1500, 5000, 15_000];
const NO_GAME_KEY = ['LWin', 'Menu', 'Delete'];
const keyFor = (name) => gameKey.safeParse(name).data ?? null;
const COVERED = /Another window covers that place/;
// How long reading the words under a click may take, in milliseconds.
const READS = 600;
// For everything in the window, which only a purchase in a game or a step of a job waits for.
const LOOKS = 2500;
// Such a word can stand on a button that costs money.
const UNCLEAR = /^(?:get|unlock|claim|order|offer|deal|pack|bundle|holen|freischalten|obtener|desbloquear|obtenir|débloquer|ottieni|sblocca|获取|解锁|入手)(?: (?:it|now|this|offer|deal|pack|bundle))?$/iu;
// A price in real money on a button is a purchase, whatever else it says.
// game: a button that shows nothing but a price, such as “40 gold”, buys too.
const priced = (name, game) => name && name.length < 80 && (realMoney(name) || game && onlyPrice(name)) ? { kind: 'buy', text: 'pay or order', name } : null;
// For how long words that were read count for the same picture
const SAME_WORDS = 1500;
// What begins a round, as an input. A place is meant in the inside of the window, where it is now. Null when it is not on the display.
function inputFor({ keys, click }, { area: outer, inside = outer }, { bounds }) {
  if (keys) return { type: 'press', keys };
  const x = Math.round((inside.x + click.x * inside.width / 1000 - bounds.x) * 1000 / (bounds.width - 1)), y = Math.round((inside.y + click.y * inside.height / 1000 - bounds.y) * 1000 / (bounds.height - 1));
  // named: only when nothing else lies there. followed: it was looked at a moment ago, and not in the picture of the AI.
  return x >= 0 && x <= 1000 && y >= 0 && y <= 1000 ? { type: 'click', button: 'left', count: 1, x, y, named: true, followed: true } : null;
}
// The hand of the user is seen in the whole window with its frame, and words are read in its inside.
const withinInside = ({ x, y }, { area, inside = area }) => ({ x: Math.round((area.x + x * area.width / 1000 - inside.x) * 1000 / inside.width), y: Math.round((area.y + y * area.height / 1000 - inside.y) * 1000 / inside.height) });
const placesOf = (lines) => lines.map(({ text, box }) => ({ text, ...(box && { x: box.x * 1000, y: box.y * 1000, width: box.width * 1000, height: box.height * 1000 }) }));
const gaugesOf = (gauges = []) => gauges.map((one) => ({ ...one, better: { more: 1, less: -1 }[one.better] ?? 0 }));

// With one of these, playing is about music or a video.
const OF_MEDIA = /\b(?:music|songs?|tunes?|beats?|videos?|tracks?|albums?|playlists?|media|movies?|films?|podcasts?|radio|audio\w*|playback|episodes?|series|shows?|clips?|streams?|artists?|band)\b/i;

class Controller extends EventEmitter {
  constructor(native, settings) {
    super();
    this.native = native;
    this.settings = settings;
    this.generation = 0;
    this.stops = 0;
    this.markings = [];
    this.messages = [];
    this.chat = new ChatMemory();
    this.byHand = new ByHand(native, () => this.display);
    this.displays = [];
    this.session = null;
    this.questions = [];
    this.preview = false;
    this.perception = new Perception();
    this.captureNumber = 0;
    this.voicePhase = 'idle';
    this.error = '';
    this.status = 'Ready';
    this.plan = new DesktopPlan(this);
    native.on('stop', () => this.emergencyStop('Stopped with Escape.'));
    native.on('fatal', ({ text }) => this.unavailable(text));
    native.on('unavailable', (error) => this.unavailable(error.message));
    native.on('restored', () => this.emit('problem', 'The Windows desktop helper stopped and was started again.'));
  }

  snapshot() {
    const { session, review, waiting } = this;
    return {
      displays: this.displays, display: this.display, preview: this.preview,
      voicePhase: this.voicePhase, microphone: this.voicePhase === 'arming' || this.voicePhase === 'recording',
      session: session && { paused: !!session.paused, source: session.source, mode: session.mode, title: session.title },
      review: review && { id: review.id, reason: review.reason, choices: review.choices, message: !!(review.message || review.long), long: !!review.long, detail: review.detail, placed: !!review.area },
      waiting: waiting && { id: waiting.id, source: waiting.source, title: waiting.title, mode: waiting.mode },
      tasks: this.sideTasks?.view() ?? [],
      status: this.status, error: this.error, messages: this.messages, marks: this.markings,
      lastCapture: this.latest?.started,
    };
  }

  update() { this.emit('state', this.snapshot()); }

  // secret: shown to the user, but never part of what an AI gets to read.
  message(role, text, secret) {
    if (!text) return;
    this.messages = [...this.messages.slice(-79), { role, text, ...(secret && { secret }) }];
    this.chat.add({ role, text, at: Date.now(), secret });
    this.update();
  }

  reportError(text) {
    this.error = text;
    if (text) this.emit('problem', text);
    this.update();
  }

  unavailable(text) {
    this.emergencyStop();
    this.preview = false;
    this.reportError(text);
  }

  async refreshDisplays() {
    const displays = placeDisplays(await this.native.request('displays'));
    const current = () => this.displays.find(({ id }) => id === this.display);
    const before = current();
    this.displays = displays;
    const now = current();
    if (!now) {
      const next = displays.find(({ primary }) => primary) ?? displays[0];
      // A running task goes on with its window, which Windows moves to a remaining display.
      if (this.display && (!this.session || !next)) this.stop('Display changed.');
      this.display = next?.id;
      this.latest = null;
      this.lastPoint = null;
      if (this.session) {
        const { session } = this;
        this.layoutChanged(session);
        this.clearMarks();
        const state = await this.native.request('state', { display: this.display }).catch(() => null);
        if (this.session === session && state?.foreground === session.focusedWindow) await this.followDisplay(session, state.display);
      }
    } else if (before && !sameBounds(before.bounds, now.bounds)) {
      this.latest = null;
      if (this.session) this.layoutChanged(this.session);
    }
    this.update();
    return this.displays;
  }

  // Positions from the old layout are wrong now. An input that is still running stops.
  layoutChanged(session) {
    session.layoutAt = Date.now();
    session.observeAfter = Date.now();
    session.frame = null;
    if (!session.acting && !this.playing(session) && !(session.realtime && session.mode === 'control')) return;
    session.generation = ++this.generation;
    this.native.arm(session.generation, session.mode === 'control', true);
  }

  // What reacts to the screen beside the AI right now, or null.
  playing(session) { return session?.playing && !session.playing.result ? session.playing : null; }

  // Independent local tasks can reserve the foreground's time without pretending to be a goal-driven game.
  reserveRealtime(session) {
    if (!session || this.session !== session) return () => {};
    session.realtime = (session.realtime ?? 0) + 1;
    let released = false;
    return () => { if (!released) { released = true; session.realtime = Math.max(0, session.realtime - 1); } };
  }

  // The task goes on under its new number. What runs beside it stays, and rests during a pause.
  rearm(session, asked = false) {
    this.native.arm(session.generation, session.mode === 'control', true, asked, { keep: !!this.playing(session), resting: !!(session.paused || session.held) });
  }

  // It is not clear whether the user wants the game to end. Its keys are let go until the AI knows, and for a minute at most.
  letGo(session, most = 60_000) {
    if (!this.playing(session) || this.session !== session) return;
    session.held = true;
    this.rearm(session);
    clearTimeout(session.holding);
    session.holding = setTimeout(() => this.goesOn(session), most);
    session.holding.unref?.();
  }

  goesOn(session) {
    if (!session?.held) return;
    clearTimeout(session.holding);
    session.held = false;
    if (this.session === session) this.rearm(session, true);
  }

  layoutChangedDuring(began) { return (this.session?.layoutAt ?? 0) >= began; }

  // Look at and work on the display that holds the window of the task.
  async followDisplay(session, id) {
    if (!session || !id || id === this.display) return false;
    if (!this.displays.some((display) => display.id === id)) await this.refreshDisplays();
    this.require(session);
    if (id === this.display || !this.displays.some((display) => display.id === id)) return false;
    this.display = id;
    this.latest = null;
    this.lastPoint = null;
    session.frame = null;
    session.observeAfter = Date.now();
    this.clearMarks();
    return true;
  }

  selectDisplay(id) {
    if (this.session || this.waiting) throw new Error('Stop the session before switching displays.');
    if (!this.displays.some((display) => display.id === id)) throw new Error('Display unavailable.');
    this.display = id;
    this.latest = null;
    this.markings = [];
    this.emit('marks');
    this.update();
  }

  setPreview(value) {
    this.preview = value;
    if (!value && !this.session) this.latest = null;
    this.update();
    if (value) {
      this.capture();
      this.pump();
    }
  }

  setVoicePhase(phase) {
    this.voicePhase = phase;
    this.update();
  }

  start(source, title, mode, beforeObserve) {
    if (!this.display) throw new Error('Choose a desktop display first.');
    if (this.session) throw new Error('A WormDive session is already running.');
    if (this.waiting) throw new Error('Respond to the pending session request first.');
    const session = { source, title, mode, beforeObserve, generation: ++this.generation, abort: new AbortController(), log: [], done: [], began: Date.now() };
    this.session = session;
    this.error = '';
    this.status = mode === 'guide' ? 'Sharing for guidance' : 'Sharing with desktop control';
    this.markings = [];
    this.emit('marks');
    this.native.arm(session.generation, mode === 'control', true, true);
    this.message('event', mode === 'guide' ? 'Screen sharing started' : 'Desktop control started');
    if (!beforeObserve) this.pump();
    return session;
  }

  end(session, status, preserveMarks) {
    if (session !== this.session) return;
    this.native.arm(++this.generation, false);
    this.session = null;
    if (session) session.abort.abort();
    if (this.review?.session === session) this.answerReview(this.review.id, false);
    if (!this.preview) this.latest = null;
    if (!preserveMarks) this.clearMarks();
    // The glow belongs to the task, so it goes even when marks stay.
    else this.emit('marks');
    this.status = status;
    this.update();
    if (session) this.emit('ended', session, status);
  }

  stop(status = 'Stopped') {
    // Requests that were still waiting for their turn are dropped too.
    this.stops++;
    if (this.waiting) this.answerSession(this.waiting.id, false);
    this.end(this.session, status, false);
  }

  emergencyStop(status) {
    this.emit('mute');
    this.stop(status);
  }

  requestedSession(source, title, mode, signal) {
    if (this.session || this.waiting) throw new Error('WormDive is already handling a session.');
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => this.answerSession(id, false), 55_000);
      signal?.addEventListener('abort', () => this.answerSession(id, false), { once: true });
      this.waiting = { id, source, title, mode, resolve, reject, timeout };
      this.update();
      this.emit('attention');
      if (signal?.aborted) this.answerSession(id, false);
    });
  }

  answerSession(id, approved) {
    const request = this.waiting;
    if (request?.id !== id) return;
    this.waiting = null;
    clearTimeout(request.timeout);
    if (approved) {
      try { request.resolve(this.start(request.source, request.title, request.mode)); }
      catch (error) { request.reject(error); }
    } else {
      request.reject(new Error('Desktop session declined or expired.'));
    }
    this.update();
  }

  // area is where the thing in question is on the screen. choices are answers other than yes and no.
  // Between two actions the AI decides what is next. The status must not still name the last action then.
  thinks(session) {
    if (this.session !== session || session.paused || session.acting) return;
    this.status = 'Thinking';
    this.update();
  }

  // With full access only questions marked with must, and choices, are still asked. Other programs never have full access.
  // message: the question shows words that are about to be sent, so what is said meanwhile can be a change to them.
  askReview(session, reason, signal, options = {}) {
    // A task without the screen asks through its own desk.
    if (session?.desk) return session.desk.askReview(session, reason, signal, options);
    const { choices, must } = options;
    this.require(session);
    if (this.settings.approvals === 'never' && !must && !choices && session.source !== 'MCP client') return Promise.resolve(true);
    return this.question(session, reason, signal, options);
  }

  // Shows one question at a time. Those of other tasks wait until it is answered.
  question(session, reason, signal, options = {}) {
    const { area, choices, message, long, detail } = options;
    if (this.review?.session === session) throw new Error('Another approval is still pending.');
    if (this.review) return new Promise((resolve, reject) => this.questions.push(() => {
      if (signal?.aborted || session.abort.signal.aborted) return resolve(choices ? null : false);
      try { this.question(session, reason, signal, options).then(resolve, reject); } catch (error) { reject(error); }
    }));
    const id = randomUUID();
    return new Promise((resolve) => {
      // Work in the background asks again later. Nobody has said no only because nobody was there.
      const timeout = setTimeout(() => this.answerReview(id, options.patient ? 'later' : false), 55_000);
      signal?.addEventListener('abort', () => this.answerReview(id, false), { once: true });
      this.review = { id, session, reason, asked: Date.now(), resolve, timeout, choices, message, long, detail, area: area?.width > 0 && area.height > 0 ? area : null };
      this.emit('marks');
      this.update();
      this.emit('attention');
      if (signal?.aborted) this.answerReview(id, false);
    });
  }

  answerReview(id, approved, choice) {
    const review = this.review;
    if (review?.id !== id) return;
    if (approved === true && review.choices && !review.choices.includes(choice)) throw new Error('Choose one of the answers.');
    this.review = null;
    clearTimeout(review.timeout);
    if (approved === true && this.session) this.rearm(this.session, true);
    review.resolve(approved === 'later' ? approved : review.choices ? (approved ? choice : null) : approved);
    while (!this.review && this.questions.length) this.questions.shift()();
    this.emit('marks');
    this.update();
  }

  // Takes one picture. When nothing on the screen has changed, Windows only says so, and the last one stays.
  async capture() {
    const { display, session } = this, had = this.latest?.display === display && this.latest.data ? this.latest : null;
    try {
      const started = Date.now(), number = ++this.captureNumber;
      const { data, ...result } = await this.native.request('capture', { display, maxWidth: 2400, pixels: 1600 * 900, ...(had?.stamp && { known: had.stamp }) });
      if (display !== this.display || session !== this.session || !(this.preview || session)) return;
      // Another look may have ended first.
      if (this.latest?.display === display && this.latest.number > number) return;
      // A cached picture only belongs to the stamp that was requested. A focus change during the read is not evidence.
      if (result.foregroundChanged || !data && (!had?.data || !had.stamp || result.stamp !== had.stamp)) return;
      if (!had || had.session !== session) this.perception.reset();
      this.perception.sampled(!!data, Date.now() - started);
      this.latest = { ...result, data: data ?? had.data, display, started, number, session };
      if (data) this.emit('frame', data);
    } catch (error) {
      // The display may have been unplugged or changed while it was read.
      const before = this.displays;
      const layout = (displays) => JSON.stringify(displays.map(({ id, bounds }) => [id, bounds]));
      const changed = display !== this.display || await this.refreshDisplays().then(
        (now) => !!now.length && (display !== this.display || layout(now) !== layout(before)), () => false);
      if (!changed && !error.restarted && session === this.session && (session || this.preview)) {
        this.preview = false;
        this.stop('Screen capture ended');
        this.reportError(error.message);
      }
    }
  }

  // Shows the person the screen, and only while they can see it. A task takes its own picture when it looks.
  async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.display && (this.session || this.preview) && (this.watched ? this.watched() : this.preview)) {
        await this.capture();
        // A full picture of the screen ten times a second would take time from a game.
        await delay(this.perception.delay(!!(this.playing(this.session) || this.session?.realtime)));
      }
    } finally {
      this.pumping = false;
    }
  }

  require(session, signal) {
    signal?.throwIfAborted();
    if (!session || this.session !== session) throw new Error('Start an approved desktop session first.');
    session.abort.signal.throwIfAborted();
  }

  async observe(session, signal) {
    const play = session?.playing, result = await this.look(session, signal);
    if (!play) return result;
    const { text, recent } = await play.seen();
    // Its end is told once.
    if (text?.over && session.playing === play) session.playing = null;
    return text ? { ...result, text: { ...result.text, playing: text }, ...(recent && { recent }) } : result;
  }

  async look(session, signal) {
    this.require(session, signal);
    if (session.acting) throw new Error('Wait for the current input to finish.');
    if (session.beforeObserve) {
      const beforeObserve = session.beforeObserve;
      session.beforeObserve = null;
      await beforeObserve();
      this.require(session, signal);
      session.observeAfter = Date.now();
      this.pump();
    }
    const known = (this.setups?.items.length || this.notes) && session.mode === 'control' && !this.playing(session) ? this.native.request('state', { display: this.display }).catch(() => null) : null;
    this.see(session);
    // Only a picture from after this call counts, because an older one can show the time before an input.
    const asked = Date.now(), before = this.captureNumber, until = asked + 5000;
    for (;;) {
      await this.capture();
      this.require(session, signal);
      if (this.latest?.session === session && this.latest.number > before && this.latest.started >= Math.max(asked, session.observeAfter ?? 0)) break;
      if (Date.now() >= until) throw new Error('A fresh desktop frame was unavailable.');
      await delay(10, undefined, { signal: session.abort.signal });
    }
    if (session.acting) throw new Error('Wait for the current input to finish, then observe again.');
    const { data, width, height, foreground, bounds, active } = this.latest;
    const frameId = shortId('f');
    session.lastFrame = session.frame = { foreground, bounds, id: frameId, time: this.latest.started, data };
    // Said once for each window.
    const plain = await known, front = this.gameFront(session, plain), here = front?.foreground === foreground, game = here ? this.gameKey(front) : '', played = here && !session.toldSetups?.has(game) ? this.setupsTold(plain, front) : null;
    // The notes again only when something was added to them.
    const about = here ? this.notes?.told(front) : null, games = here && !about && front === plain ? this.notes?.namesIn(plain) : null, notes = about ?? (games?.length ? { gamesKnownHere: games, next: 'Give game with play to get what is known about one of them.' } : null);
    const fresh = notes && JSON.stringify(notes) !== session.toldNotes?.get(foreground) ? notes : null;
    if (fresh) (session.toldNotes ??= new Map()).set(foreground, JSON.stringify(notes));
    if (played) (session.toldSetups ??= new Set()).add(game);
    // Only when this request needs a screen whose way is known, and not twice.
    const way = session.mode === 'control' && !this.playing(session) && this.plan.screens?.hint(session, foreground), knownWay = way && way !== session.toldWay ? session.toldWay = way : '';
    return {
      text: {
        ...(knownWay && { knownWay }),
        ...(played && { playedBefore: played }), ...(fresh && { knownAboutGame: fresh }),
        frameId, width, height, mode: session.mode,
        ...(session.focusedWindow ? { targetWindowFocused: foreground === session.focusedWindow } : {}),
        ...(this.displays.length > 1 && { displays: this.displays.map(({ id, position, bounds: { width, height } }) => ({
          id, position, size: width + 'x' + height, ...(id === this.display && { shown: true }), ...(id === active && { activeWindow: true }),
        })) }),
      },
      image: data,
    };
  }

  // Hold here while the person uses the PC, so a model call is not spent on each blocked attempt.
  // firm: only typing, clicking, and dragging count, for work that does not need the mouse.
  async waitForUser(session, signal, limit = 45_000, quiet = 1200, firm = false) {
    const until = Date.now() + limit;
    try {
      while (Date.now() < until) {
        this.require(session, signal);
        const idle = await this.native.request('idle', firm ? { firm } : undefined);
        if (typeof idle !== 'number' || idle >= quiet) return;
        this.rest(session, true);
        await delay(Math.max(100, quiet - idle), undefined, { signal: session.abort.signal });
      }
    } finally { this.rest(session, false); }
  }

  // While the AI thinks, people go on using their PC. When their window lies over the one of the task, WormDive waits for
  // a quiet moment and brings that one back. A window that came by itself stays, because the AI has to see it.
  async returnTo(session, frame, signal) {
    const now = await this.native.request('state', { display: this.display });
    if (!now?.foreground || now.foreground === frame.foreground) return;
    const idle = await this.native.request('idle');
    if (typeof idle !== 'number' || idle > Date.now() - frame.time + 500) return;
    const window = (await this.plan.allWindows()).find(({ handle }) => handle === frame.foreground);
    if (!window || window.process === now.process) return;
    this.status = 'Waiting for a moment to go on';
    this.update();
    await this.waitForUser(session, signal, 45_000, 2000);
    if ((await this.native.request('state', { display: this.display })).foreground === frame.foreground) return;
    await this.focusWindow(session, window, signal);
    await delay(250, undefined, { signal: session.abort.signal });
    this.require(session, signal);
  }

  // Does the steps of a plan again, as often as wanted or until the user stops it. A round that fails ends it.
  async again(session, steps, { times, everySeconds = 0, until, while: during }, first, signal) {
    let round = 1, result = first, began = Date.now();
    // The PC looks by itself whether it is done, so the AI is not asked in each round.
    const over = async () => until && await this.plan.shows(session, until, signal) ? '“' + until + '”' + ' is in view' : during && !await this.plan.shows(session, during, signal) ? '“' + during + '”' + ' is no longer in view' : null;
    let done = null;
    const said = session.log?.length, ends = AbortSignal.any([session.abort.signal, ...(signal ? [signal] : [])]);
    // Hundreds of rounds are no steps to learn.
    session.byHand = true;
    while (result.performed && !result.stopped && !(round >= times) && !(done = await over())) {
      await delay(Math.max(10, began + everySeconds * 1000 - Date.now()), undefined, { signal: ends });
      await this.waitForFollowUp(session, signal);
      began = Date.now();
      this.status = 'Round ' + (round + 1) + (times ? ' of ' + times : '');
      this.update();
      result = await this.plan.run(session, steps.map((step) => ({ ...step })), signal);
      if (!result.stopped) round++;
      if (session.log) session.log.splice(said, Infinity, 'did it ' + round + ' times');
      session.done?.splice(steps.length);
    }
    return { ...result, performed: result.performed || round > 1, rounds: round, ...(done && { ended: done }), ...(result.stopped && { stopped: 'Round ' + (round + (first.stopped ? 0 : 1)) + ': ' + result.stopped }) };
  }

  // Whether the person has the mouse and keyboard back for a moment.
  rest(session, resting) {
    if (!!session.resting === resting) return;
    session.resting = resting;
    this.emit('marks');
  }

  // From here on this task has looked at the screen, which the person should be able to see.
  see(session) {
    if (session.seen) return;
    session.seen = true;
    this.emit('marks');
  }

  // While the person writes a follow-up or holds keys to talk, any input would go wrong. Looking may go on while they talk.
  async waitForFollowUp(session, signal, { limit = 45_000, looking = false } = {}) {
    const busy = () => !!this.userBusy?.(looking);
    if (!session.paused && !busy()) return;
    const status = session.paused ? session.doing : this.status;
    this.status = session.paused ? 'Paused. Say “continue” when ready' : 'Waiting for you';
    this.update();
    // A pause the user asked for lasts until they end it.
    for (const until = Date.now() + limit; session.paused || (busy() && Date.now() < until);) {
      this.require(session, signal);
      await delay(120, undefined, { signal: session.abort.signal });
    }
    this.require(session, signal);
    this.status = status;
    this.update();
  }

  // "Hold on": let go of the mouse and keyboard at once, even in the middle of a word.
  pauseTask() {
    const { session } = this;
    if (!session || session.paused) return false;
    session.paused = true;
    session.pausedAt = Date.now();
    session.doing = this.status;
    session.generation = ++this.generation;
    session.frame = null;
    this.rearm(session);
    this.status = 'Paused. Say “continue” when ready';
    this.emit('marks');
    this.update();
    return true;
  }

  resumeTask() {
    if (!this.session?.paused) return false;
    this.session.paused = false;
    this.rearm(this.session, true);
    this.emit('marks');
    this.status = this.session.doing;
    this.update();
    return true;
  }

  pausedDuring(began) { return (this.session?.pausedAt ?? 0) >= began; }

  // The look that is meant when the AI names none: the one it got last. Who clicks or draws by position has to say on which picture.
  meantFrame({ frame }, name, given) {
    const recent = frame && Date.now() - frame.time <= 180_000, places = (value) => !!value && typeof value === 'object' && Object.entries(value).some(([key, part]) => /^(?:x|\w*X)$/.test(key) && part !== undefined || places(part));
    return recent && (['play', 'walk', 'react', 'turn_view'].includes(name) || !places(given)) ? frame.id : null;
  }

  validateFrame(session, id) {
    if (!session.frame || session.frame.id !== id || Date.now() - session.frame.time > 180_000) {
      throw new Error('The frame is stale. Call observe again.');
    }
    return session.frame;
  }

  // The picture before the last input still counts for one place that looks exactly as it did, in the same window at the same place.
  async frameToAct(session, name, { frameId, x, y }) {
    const { frame, lastFrame: last } = session;
    if (!frame && ['click', 'scroll', 'move'].includes(name) && last?.id === frameId && pictureOf(last).picture && Date.now() - last.time <= 180_000) {
      const now = await this.native.request('state', { display: this.display }).catch(() => null);
      if (now?.foreground && !now.own && now.here !== false && now.foreground === last.foreground && sameBounds(now.bounds, last.bounds) &&
        await this.native.request('samePlace', { display: this.display, x, y, ...pictureOf(last) }).catch(() => false) === true) return last;
    }
    return this.validateFrame(session, frameId);
  }

  // To play, the last look stays good after an input, while the same window is in front: colors come from the picture that the AI had. Only
  // the button that begins the round has to look as it did. Without any position, no look is needed at all in a window that this task has worked in.
  async frameToPlay(session, { frameId, ...input }) {
    const { frame, lastFrame: last } = session;
    // The frame id is optional for play. An omitted id means the last look, not an unknown picture.
    frameId ??= frame?.id ?? last?.id;
    const recent = (one) => !!one && one.id === frameId && Date.now() - one.time <= 180_000;
    if (recent(frame)) return frame;
    const now = await this.native.request('state', { display: this.display }).catch(() => null), { first } = input;
    if (now?.foreground && !now.own && now.here !== false) {
      if (recent(last) && now.foreground === last.foreground && sameBounds(now.bounds, last.bounds) &&
        (!first || await this.native.request('samePlace', { display: this.display, x: first.x, y: first.y, ...pictureOf(last) }).catch(() => false))) return last;
      const places = (value) => value && typeof value === 'object' && Object.entries(value).some(([name, part]) => /^(?:x|\w+X)$/.test(name) && part !== undefined || places(part));
      if (!places(input) && [last?.foreground, session.focusedWindow].includes(now.foreground)) return { id: frameId, foreground: now.foreground, bounds: now.bounds, time: Date.now() };
    }
    return this.validateFrame(session, frameId);
  }

  // Whether a request is likely to be about a game, although nobody says so: one that was played before is named, one was played a moment ago,
  // or one is in front, also one that was never played. opens: it begins with opening something.
  // quick: says only what is known already, without looking.
  async gameInMind(request, { opens = false, quick = false } = {}) {
    if (this.openGame?.is && this.openGame.text === request && Date.now() - this.openGame.at < 120_000) return true;
    if ([this.setups, this.notes].some((known) => known?.items && GameSetups.prototype.named.call(known, request))) return true;
    if (opens || /\b(?:files?|folders?|documents?|notepad|spreadsheets?)\b|\b(?:run|write|execute|edit|fix|debug)\b.*\b(?:scripts?|commands?|code)\b/i.test(request)) return false;
    const front = await this.behindOwn();
    if (!front) return false;
    // What was just played counts only where it was played. Other apps and other pages are other work.
    return Date.now() - (this.playedAt ?? -Infinity) < 600_000 && this.playedIn === this.gameKey(front) || this.knowsGame(front) || await this.newGame(front, quick);
  }

  // The window in front. While the user types to WormDive, it is the one behind it.
  async behindOwn() {
    let front = await this.native.request('state', { display: this.display }).catch(() => null);
    if (front?.own) front = await this.native.request('peek', { text: false }).then((behind) => behind?.window && !behind.own ? { ...behind, foreground: String(behind.window) } : null, () => null);
    return front?.app ? front : null;
  }

  // Whether the window in front was found out to be a game, without another look.
  seemsGame(front) { return !!this.gameSeen?.is && this.gameSeen.window === shownIn(front); }
  knowsGame(front) {
    const known = !!(this.setups?.of(front).length || this.notes?.of(front) || this.learning?.knows(front));
    // So that a click does not have to ask again. In a browser the next page is something else.
    if (known && front.foreground && !this.plan.isWeb(front)) this.knownWindow = front.foreground;
    return known;
  }

  // Looks at the window in front while the user still talks or types, so that no request has to wait for it.
  async lookAhead() {
    const front = this.session ? null : await this.behindOwn();
    await Promise.all([front && !this.knowsGame(front) && this.newGame(front), this.session ? null : this.plan.readGames()]);
  }

  // “Play this”, “keep playing”, or “continue” without a word for music or a video: whether a game that is open behind the other windows can be meant, so that
  // the AI decides. Music stays music when it was used last: from here, or because its player is in front of the game. Without an open game nothing waits.
  async openGameMeant(text) {
    const last = this.openGame;
    if (last?.text === text && Date.now() - last.at < 5000) return last.is;
    const [game] = await this.plan.gamesOpen();
    if (!game) { this.openGame = null; return false; }
    const { mediaAt = -Infinity } = this.plan.pc ?? {}, here = Date.now() - mediaAt < 600_000 && !(this.playedAt > mediaAt);
    const is = !here && !await this.playerInFront(game);
    this.openGame = { text, is, name: game.title, at: Date.now() };
    return is;
  }

  // Whether something that plays music or a video lies in front of a window. False as well when nobody can tell soon.
  async playerInFront(game) {
    const front = await this.behindOwn(), { apps } = await this.native.request('machine', { act: 'mixer', own: process.pid }).catch(() => null) ?? {};
    if (!front || String(front.foreground) === game.handle || !apps?.some(({ own, game: plays, windows }) => !own && !plays && !windows)) return false;
    const media = await Promise.race([this.plan.pc?.media?.().catch(() => null), delay(1500, null, { ref: false })]), all = await this.plan.allWindows().catch(() => []);
    const holds = (window, { app, title }) => this.plan.isWeb(window) ? title.length > 2 && compact(window.title).includes(compact(title.slice(0, 40))) : compact(app).includes(compact(window.app));
    const end = all.findIndex(({ handle }) => handle === game.handle), before = all.slice(0, end < 0 ? 0 : end).filter(({ minimized }) => !minimized);
    return !!media?.some((one) => holds(front, one) || one.playing && before.some((window) => holds(window, one)));
  }

  // Whether words that this PC could carry out by itself are about the game in front, so that the AI decides. “Start it up” is no wish to scroll, and
  // “open the door” names no app. “Close it” can be the bag that is open, and closing the whole game for that would be bad. guessed: nobody said it in plain words, it is only close to that. What is clearly about the PC is known without a look.
  // Everything else goes by what is known already, because these words are mostly for ordinary apps, and nothing there may wait for a look.
  async meantForGame(text, steps, { guessed = false } = {}) {
    if (!steps?.length) return false;
    const { meaning, installed } = this.plan, named = (name) => !!installed?.some((app) => score(name, app.name) >= 80);
    const music = ({ do: kind, target }) => kind === 'pc' && ['play', 'pause', 'song', 'music'].includes(target);
    const ofPc = (step) => step.do === 'pc' ? !music(step) : step.do === 'press' ? step.keys.every((key) => /^(?:Volume|Media)/.test(key)) || /\b(?:press|hit|tap|push|hold)\b/i.test(text)
      : step.do === 'open_app' ? named(step.target) || !/\b(?:the|that|this|a|an|my|our|your|his|her|their)\b/i.test(text) : step.do === 'window' ? step.target ? named(step.target) : step.change !== 'close' || !/\b(?:it|this|that)\W*$/i.test(text) : ['open_site', 'search_web'].includes(step.do);
    if (!guessed && steps.every(ofPc) || besidesGame(text, meaning?.sense, meaning?.groupsOf?.(text) ?? null)) return false;
    return await this.gameInMind(text, { quick: true }) || steps.every(({ do: kind, target }) => kind === 'pc' && target === 'play') && !OF_MEDIA.test(text) && this.openGameMeant(text);
  }

  // Whether the window in front is a game that WormDive knows nothing about. Windows keeps a list of games, whatever shop they are from, but tools to make
  // games and other apps get onto it too. They describe their buttons, and a game draws everything itself. One that is missing in the list shows the
  // words of a game. quick: says what was found out before, and looks a little later, when what was asked for is done.
  async newGame(front, quick) {
    const { foreground, process: id, app } = front, window = shownIn(front), place = [foreground, id].join(), web = this.plan.isWeb({ app }), last = this.gameSeen;
    if (last && (last.window === window && Date.now() - last.time < (last.is ? STAYS_GAME : LOOK_AGAIN) || last.plain && (web ? last.window === window : last.place === place))) return last.is;
    if (quick) {
      if (!web && !this.looksLater) this.looksLater = delay(LOOK_LATER, undefined, { ref: false }).then(() => { this.looksLater = null; return this.lookAhead(); }).catch(() => {});
      return false;
    }
    const listed = async () => {
      if (web) return false;
      const { apps } = await this.native.request('machine', { act: 'mixer', own: process.pid });
      return apps.some((one) => one.front && one.game && one.file.replace(/\.exe$/i, '').toLowerCase() === app.toLowerCase());
    };
    const look = async () => {
      const known = listed().catch(() => false), seen = await this.plan.controls(false, false).catch(() => null);
      if (!seen || seen.foreground !== foreground) return { is: !seen && await known, plain: false };
      const describes = seen.controls.filter(({ name, hidden }) => name && !hidden).length > 6;
      // In a page or a frame that describes itself, a game can still be drawn in the middle.
      if (await known) return { is: !describes, plain: describes };
      const picture = await this.plan.picture(seen).catch(() => null);
      return { is: showsGame(picture?.words ?? []), plain: !picture && describes };
    };
    // Whoever asks meanwhile gets the same look.
    if (this.looking?.window !== window) {
      const looking = this.looking = { window };
      looking.done = look().catch(() => ({ is: false, plain: false })).then(({ is, plain }) => {
        this.gameSeen = { window, place, is, plain, time: Date.now() };
        if (this.looking === looking) this.looking = null;
        return is;
      });
      looking.until = delay(900, false, { ref: false });
    }
    // The request does not wait long for this. What comes later counts for the next one.
    return Promise.race([this.looking.done, this.looking.until]);
  }

  // What is at a position, as the app describes it.
  async under(action, { bounds }) {
    const restorePath = this.clearPath?.(action, bounds);
    try {
      return await this.native.request('elementAt', {
        x: Math.round(bounds.x + (bounds.width - 1) * action.x / 1000), y: Math.round(bounds.y + (bounds.height - 1) * action.y / 1000),
      });
    } finally { restorePath?.(); }
  }

  // A position read from a picture can be off. When the model says what it wants to click, that decides.
  async aim({ name, ...action }, frame) {
    if (action.type !== 'click') return { action };
    const control = await this.under(action, frame).catch(() => undefined);
    if (!name || score(name, control?.name) >= 60) return { action, control };
    const seen = await this.plan.controls(false, false).catch(() => null);
    if (seen?.foreground !== frame.foreground) return { action, control };
    const { bounds } = frame;
    const near = rank(name, seen.controls.filter((item) => !item.hidden && item.kind !== 'document')).map((entry) => {
      const place = at(entry.item, bounds);
      return { ...entry, place, away: Math.hypot((place.x - action.x) * bounds.width, (place.y - action.y) * bounds.height) / 1000 };
    });
    // The best name counts, and among equal ones the nearest. A loose match has to be close by.
    const [best] = near.filter((entry) => entry.score === near[0].score).sort((a, b) => a.away - b.away);
    if (!best || best.score < 72 || (best.score < 84 && best.away > bounds.height / 5)) return { action, control };
    return { action: { ...action, ...best.place }, control: best.item, moved: true };
  }

  // What is pressed in an app that draws its own buttons and describes none of them. said: what the AI calls it, which counts at once. The screen is
  // read only where nobody said what is there, and for a “Yes”, whose question stands near it. It takes as long as a small picture needs.
  // In a game the name can be wrong and the click can cost money, so what stands there is read as well. flowing: not for a click that is part of a play.
  async drawnRisk(session, frame, action, said, flowing = false) {
    const named = said && controlRisk({ kind: 'button', name: said }) || null, yes = said && agrees(said), game = this.inGameWindow(session, frame.foreground), vague = game && !!said && UNCLEAR.test(said.trim()), compare = game && !!said && !flowing;
    // With full access nobody is asked about it anyway, other than about real money in a game.
    if (named && (!compare || named.kind === 'buy') || said && !yes && !vague && !compare || this.settings.approvals === 'never' && session.source !== 'MCP client' && !game && !session.job) return named;
    const { bounds } = frame, x = bounds.x + (bounds.width - 1) * action.x / 1000, y = bounds.y + (bounds.height - 1) * action.y / 1000;
    const lines = await this.wordsAround(session, frame, { x, y }, yes ? { across: 0.3, up: 0.4, down: game ? 0.15 : 0.05 } : vague ? { across: 0.1, up: 0.12, down: 0.05 } : compare ? { across: 0.1, up: 0.05, down: 0.05 } : { across: 0.1, up: 0.03, down: 0.05 }, yes && game ? LOOKS : READS);
    // In a game nobody would know what was clicked there.
    if (!lines) return named ?? (game && !said ? { kind: 'unread' } : null);
    const on = lines.filter((line) => x >= line.x - line.height && x <= line.x + line.width + line.height && y >= line.y - line.height * 0.6 && y <= line.y + line.height * 1.6), found = on.map(({ text }) => controlRisk({ kind: 'button', name: text }) ?? (game ? priced(text, true) : null)).filter(Boolean), { kind, deed, until } = session.agreed ?? {};
    // The user agreed to just that a moment ago, and this only confirms it.
    const confirmed = (risk) => until > Date.now() && kind === risk.kind && deed === risk.deed;
    if (yes) {
      const text = lines.toSorted((a, b) => a.y - b.y).map((line) => line.text).join(' '), asks = questionRisk(text, said), pays = game && lines.find((line) => realMoney(line.text));
      // The last screen of a purchase often asks nothing and only shows what it costs.
      const risk = asks?.kind === 'buy' || !pays ? asks : { kind: 'buy', text: 'pay or order', name: '“' + said.slice(0, 40) + '” beside “' + pays.text.slice(0, 60) + '”' };
      const again = !!risk && confirmed(risk);
      return again && !game && !session.job ? null : risk ? { ...risk, again } : compare ? found[0] ?? null : null;
    }
    if (game && said) {
      const buys = found.find((risk) => risk.kind === 'buy');
      if (buys) return buys;
      // Such a word can have its price above it.
      const height = ({ height: own }) => Math.max(own, 10), beside = ({ x: left, y: top, width, height: own, ...line }) => Math.abs(top + own / 2 - y) < height({ height: own }) ? Math.max(left - x, x - left - width) < own * 8 : Math.abs(top + own / 2 - y) < own * 4 && Math.max(left - x, x - left - width) < own * 2;
      const near = lines.filter((line) => vague || beside(line)), price = near.find(({ text }) => realMoney(text));
      if (price && (vague || compare)) return { kind: 'buy', text: 'pay or order', name: '“' + said.slice(0, 40) + '” beside “' + price.text.slice(0, 60) + '”' };
      // A button for buying that stands beside an “Equip” is another one, but only if “Equip” is really there.
      const fits = on.some(({ text }) => score(said, text) >= 60), other = compare && !fits && !named && near.map(({ text }) => controlRisk({ kind: 'button', name: text })).find((risk) => risk?.kind === 'buy');
      return named ?? found[0] ?? (other || null);
    }
    return found[0] ?? null;
  }

  // The words around a point of a window, in pixels of the screen, or null when nothing can be read. What was read a moment ago counts while nothing
  // was pressed since then. bounds: of the display, and the sizes are shares of it.
  async wordsAround(session, { foreground: window, bounds }, { x, y }, { across, up, down }, limit = READS) {
    const left = Math.round(x - bounds.width * across), top = Math.round(y - bounds.height * up), width = Math.round(bounds.width * across * 2), height = Math.round(bounds.height * (up + down)), last = this.plan.lastWords;
    if (last?.window === window && Date.now() - last.time < SAME_WORDS && !(session.putAt >= last.time))
      return last.words.filter((line) => line.x < left + width && line.x + line.width > left && line.y < top + height && line.y + line.height > top);
    const seen = await Promise.race([this.native.request('view', { window, read: 'all', keep: null, send: null, places: true, screen: { x: left, y: top, width, height } }).catch(() => null), delay(limit, null, { ref: false })]);
    return seen?.ocr === false || !Array.isArray(seen?.words) ? null : seen.words;
  }

  // Whether a thing is dragged to where it is sold, traded, or thrown away in a game.
  async droppedRisk(session, frame, { toX, toY }) {
    const { bounds } = frame, point = { x: bounds.x + (bounds.width - 1) * toX / 1000, y: bounds.y + (bounds.height - 1) * toY / 1000 };
    return placeRisk(await this.wordsAround(session, frame, point, { across: 0.15, up: 0.35, down: 0.05 }) ?? [], point);
  }

  // Whether this window is known to be a game, without a look.
  inGameWindow(session, window) {
    return this.playing(session)?.window === window || session.gameWindow === window || this.knownWindow === window || !!this.gameSeen?.is && this.gameSeen.place.split(',')[0] === String(window);
  }

  // The same for a purchase, where a look is worth its time. A browser shows games and shops in one window, so there the page decides.
  async buysInGame(session, window) {
    const sure = this.inGameWindow(session, window), front = await this.native.request('state', { display: this.display }).catch(() => null);
    if (!front?.app || front.own || front.foreground !== window) return sure;
    if (!this.plan.isWeb(front)) return sure || this.knowsGame(front) || await this.newGame(front).catch(() => false);
    return !!this.playing(session) || this.knowsGame(front) || this.playedIn === this.gameKey(front) && Date.now() - (this.playedAt ?? -Infinity) < 600_000 || this.gameSeen?.is === true && this.gameSeen.window === shownIn(front);
  }

  // Everything that stands in the window before a step of a job or a purchase in a game, with the button itself: what it says, and the question over it.
  async seenAt(frame, action, { control, risk, focused }) {
    const { bounds } = frame, point = action.x === undefined ? focused?.width > 0 ? { x: focused.x + focused.width / 2, y: focused.y + focused.height / 2 } : null : { x: bounds.x + (bounds.width - 1) * action.x / 1000, y: bounds.y + (bounds.height - 1) * action.y / 1000 };
    const question = /under “(.+)”$/u.exec(risk?.name ?? '')?.[1] ?? '', item = control ?? focused, told = item?.name && item.kind !== 'document' && !item.read;
    const wait = (work) => Promise.race([work.catch(() => null), delay(LOOKS, null, { ref: false })]);
    if (told) {
      const seen = await wait(this.plan.controls(false, false)), list = seen?.foreground === frame.foreground ? [...seen.controls ?? [], ...seen.rest ?? []].filter((one) => !one.hidden && one.kind !== 'document' && one.name) : [];
      return { point, question, bounds, label: question ? '' : item.name, phrases: list.map(({ name, value, x, y, width, height }) => ({ name: value && value !== name ? name + ': ' + value : name, x, y, width, height })), on: list.filter(({ on, kind }) => on === true && kind !== 'button') };
    }
    const seen = await wait(this.native.request('view', { window: frame.foreground, read: 'all', keep: null, send: null, places: true })), words = Array.isArray(seen?.words) ? seen.words : [], phrases = phrasesOf(words);
    // A short price such as “$5” is mostly signs, which is usually nothing. When only one way of reading has seen the sign of real money, that counts.
    for (const { text, x, y, width, height } of words) if (/\d/.test(text)) {
      const mine = phrases.find((one) => together(one, { x, y, width, height }));
      if (!mine) phrases.push({ name: text, x, y, width, height }); else if (realMoney(text) && !realMoney(mine.name)) mine.name = text;
    }
    const label = point && phrases.find((one) => point.x >= one.x - one.height && point.x <= one.x + one.width + one.height && point.y >= one.y - one.height * 0.6 && point.y <= one.y + one.height * 1.6)?.name;
    return { point, question, bounds, label: question ? '' : label ?? '', phrases, on: [] };
  }

  // The job the user has agreed to, as long as it is about the same words of the user and the same window.
  jobIn(session, window) {
    if (session.job?.over({ window, request: session.request })) session.job = null;
    return session.job ?? null;
  }

  // One question for a whole job, and none when the words of the user say all of it and no single step would be asked about.
  async agreeOn(session, { reason, job: wanted }, signal) {
    const front = await this.behindOwn(), window = front?.foreground;
    if (!window) throw new Error('The window of this job is not in front.');
    const old = this.jobIn(session, window), { looked } = session, table = looked?.window?.foreground === window ? looked.entries.filter(({ name }) => name).map(({ name, marks }) => ({ name, marks: [...marks] })) : [];
    const job = new OneOk(wanted, { window, request: session.request, table }), before = session.jobBefore?.request === String(session.request ?? '') ? session.jobBefore : old, other = session.source === 'MCP client', full = this.settings.approvals === 'never' && !other;
    const game = this.inGameWindow(session, window) || (full || job.does.includes('buy')) && await this.buysInGame(session, window);
    this.require(session, signal);
    // With full access there are no questions outside of games, so there is nothing to agree to either.
    if (full && !game) return { approved: true };
    const wider = !!before && job.wider(before);
    const must = wider || job.marked || !job.known, free = !before && !must && !other && this.settings.approvals !== 'always' && job.plainly(session.request);
    const approved = free || await this.askReview(session, job.question(), signal, { must, long: true });
    this.require(session, signal);
    // Money that the user did not name was asked about just now.
    job.settled = approved;
    session.job = approved ? job : null;
    // The next one for the same words is measured by this one, so that it cannot grow bit by bit without a question.
    if (approved) session.jobBefore = job;
    session.approval = null;
    return approved ? { approved, note: 'Do it one thing at a time: select or open it, then press. WormDive stops before anything that is different.' } : { approved };
  }

  // Ask before a risky press, whatever the model did or did not say. One approval covers one press.
  // action.said: the words of the AI for what it clicks at a place, also none. Without that field somebody has looked already.
  // action.starts: it begins a round or what a play does, which is a part of the play and no click on a menu.
  async guard(session, frame, { said, starts, ...action }, signal) {
    let risk = null, control = action.control, focused = null;
    const each = this.settings.approvals === 'always' && !session.granted && action.type !== 'move';
    const job = this.jobIn(session, frame.foreground), before = session.passed;
    session.passed = null;
    try {
      if (action.type === 'click' && (action.button ?? 'left') === 'left') {
        // Null means that it was asked already and has no name.
        if (control === undefined) control = await this.under(action, frame);
        // What answers a question about unsaved work can be called anything, such as “No”.
        risk = action.control?.discards ? { kind: 'delete', text: 'throw away unsaved work', name: control.name } : controlRisk(control?.icon && !control.name ? { kind: 'button', name: control.icon } : control);
        // The name of a whole page is none of a button.
        const inGame = this.inGameWindow(session, frame.foreground), drawn = !control?.name || control.kind === 'document', flowing = !!starts || !!this.playing(session);
        if (!risk && said !== undefined && drawn) risk = await this.drawnRisk(session, frame, action, said || control?.icon || '', flowing);
        // A word such as “Yes” or “Get” that was found in the picture of a game says as little as one from the AI.
        else if (!risk && !drawn && inGame && !flowing && (control.read || agrees(control.name) || UNCLEAR.test(control.name.trim()))) risk = await this.drawnRisk(session, frame, action, control.name);
        if (!risk && inGame) risk = priced(control?.kind === 'document' ? said : control?.name || said);
      } else if (action.type === 'drag' && !this.playing(session) && this.inGameWindow(session, frame.foreground)) {
        risk = await this.droppedRisk(session, frame, action);
      } else if (action.type === 'press' && action.keys.some((key) => ['Return', 'Space', 'Delete'].includes(key))) {
        risk = keyRisk(action.keys, focused = await this.native.request('focused'));
        // In a game, Enter can say yes to a purchase that only stands in the picture.
        if (!risk && said !== undefined && action.keys.length === 1 && action.keys[0] === 'Return' && !focused?.name && !this.playing(session) && this.inGameWindow(session, frame.foreground)) {
          const look = await Promise.race([this.native.request('view', { window: frame.foreground, read: 'some', keep: null, send: null, places: true }), delay(READS, null, { ref: false })]);
          const asks = questionRisk((look?.words ?? []).toSorted((a, b) => a.y - b.y).map(({ text }) => text).join(' '), 'Enter'), { kind, deed, until } = session.agreed ?? {};
          risk = asks && { ...asks, again: until > Date.now() && kind === asks.kind && deed === asks.deed };
        }
      } else if (action.type === 'type' && /[\r\n]/.test(action.text)) {
        risk = keyRisk(['Return'], focused = await this.native.request('focused'));
      }
    } catch { /* Some apps do not describe their controls. The model's own approval rule still applies. */ }
    this.require(session, signal);
    if (risk?.kind === 'unread' && (starts || this.playing(session))) risk = null;
    if (risk?.kind === 'unread') throw new Error('Nothing was clicked, because this place has no name and WormDive could not read what is there. Look at it, and give what it says or shows as name.');
    const full = this.settings.approvals === 'never' && session.source !== 'MCP client', mine = !!risk && !!job?.covers(risk) && !each;
    // Real money in a game is asked about whatever the setting is. Without full access every purchase is asked about anyway.
    const game = risk?.kind === 'buy' && (full || mine || risk.again || !!session.approval ? await this.buysInGame(session, frame.foreground) : this.inGameWindow(session, frame.foreground));
    const seen = mine || game ? await this.seenAt(frame, action, { control, risk, focused }) : null;
    this.require(session, signal);
    let money = null, step = null, differs = '';
    if (game) {
      const near = aboutPress({ ...seen, known: job?.things.map(({ name }) => name) }).texts;
      money = moneyOf({ near: [...near, seen.label, seen.question], all: seen.phrases.map(({ name }) => name), said: [said, control?.name, risk.name].filter(Boolean).join(' | ') });
      // The user has said which money it is, and nothing here speaks against it.
      if (money === 'unclear' && mine && job.settled) money = 'own';
    }
    const agreed = () => { session.agreed = { kind: risk.kind, deed: risk.deed, real: money === 'real' || money === 'unclear', until: Date.now() + 20_000 }; if (step) job.took(risk, step); };
    if (risk) {
      const given = session.approval, paid = money === 'real' || money === 'unclear';
      session.approval = null;
      // The step right before was the same press, and it was looked at then.
      if (mine && before && before.until > Date.now() && before.x === action.x && before.y === action.y) return true;
      if (mine) {
        const found = job.check(risk, seen);
        step = found.step;
        differs = found.why ?? '';
      }
      if (given && given.until > Date.now() && covers(given.reason, risk) && (money !== 'real' || realMoney(given.reason))) { agreed(); return true; }
      if (risk.again && !mine && !each && (!paid || session.agreed?.real)) return true;
      // Orders outside of a game are asked about one by one, and so is everything that costs real money.
      if (mine && !differs && !paid && (risk.kind !== 'buy' || game)) { agreed(); return true; }
      // Selling or dropping things is asked once for a task, and never when the user has asked for just that.
      if (!mine && risk.kind === 'part' && !each && (askedFor(session.source === 'MCP client' ? '' : session.request, risk) || session.gives?.has(risk.deed + (risk.all ? ' all' : '')))) { agreed(); return true; }
    }
    if (!risk && !each) return true;
    const words = risk?.kind === 'send' && this.settings.approvals !== 'never' ? await this.native.request('written').catch(() => null) : null;
    const { bounds } = frame;
    const spot = action.x === undefined ? null : { x: bounds.x + bounds.width * action.x / 1000 - 22, y: bounds.y + bounds.height * action.y / 1000 - 22, width: 44, height: 44 };
    const item = action.x === undefined ? focused : control;
    // A whole page says nothing about the place.
    const area = item?.width > 0 && item.width * item.height < bounds.width * bounds.height / 4 ? item : spot;
    const name = control?.name ? '“' + control.name.slice(0, 60) + '”' : 'here';
    const reason = (differs ? 'This is different from what you agreed to: ' + differs + '. ' : '') + ({ real: 'This may cost real money. ', unclear: 'I can’t tell whether this costs real money. ' }[money] ?? '') + (risk ? (action.type === 'drag' ? 'This will drag something onto ' : 'This will press ') + (risk.name.includes('“') ? risk.name : '“' + risk.name + '”') + ', which may ' + risk.text + (typeof words === 'string' && words.trim() ? ' “' + words.trim().slice(0, 600) + '”' : '') + '. ' + (forGood(risk) ? 'This cannot be undone. ' : '') + 'Allow it?' : {
      click: (action.button === 'right' ? 'Right-click ' : action.count > 1 ? 'Double-click ' : 'Click ') + name, drag: 'Drag this', draw: 'Draw here', scroll: 'Scroll here',
      type: 'Type “' + (action.text ?? '').slice(0, 60) + ((action.text ?? '').length > 60 ? '…' : '') + '”', press: 'Press ' + keyLabel(action.keys ?? []),
    }[action.type] + '?');
    // Unsaved work is never thrown away without the user's word.
    const must = !!risk && (!!action.control?.discards || losesWork(risk.name) || money === 'real' || money === 'unclear' || !!differs && full);
    const asked = must || each || this.settings.approvals !== 'never' || session.source === 'MCP client';
    const approved = await this.askReview(session, reason, signal, { area, must });
    this.require(session, signal);
    if (approved && each && session.once) session.granted = true;
    if (approved && risk) agreed();
    // A no is no reason to go on with the rest without a question.
    if (!approved && mine) session.job = null;
    if (approved && risk?.kind === 'part' && !mine) { session.gives ??= new Set(); session.gives.add(risk.deed); if (risk.all) session.gives.add(risk.deed + ' all'); }
    if (approved && asked) await delay(200, undefined, { signal: session.abort.signal });
    return approved;
  }

  // Most apps need a moment to react before the next input.
  async input(session, frame, { control, said, starts, ...action }, signal, settle = 130) {
    const generation = session.generation;
    if (!await this.guard(session, frame, { control, said, starts, ...action }, signal)) return false;
    // It went on while it was being checked what it is, or while the user was asked.
    if (action.drift) {
      const { from, ...place } = action.drift, now = await this.whereNow(frame, from);
      if (now?.lost) throw new Error('Nothing was clicked, because the thing at this place has moved away. Look again. If it keeps moving, use a react rule that clicks it.');
      action = { ...action, ...(now ? { x: now.x, y: now.y, drift: now.drift } : { drift: place }) };
      if (!action.drift) delete action.drift;
      this.require(session, signal);
    }
    session.putAt = Date.now();
    if (action.x !== undefined) {
      this.lastPoint = { x: action.x, y: action.y };
      this.update();
    }
    // While it plays on, the picture that the AI had may be old. A named control is found again wherever it is.
    if (this.playing(session) && action.type === 'click' && !control?.name && !action.followed && !await this.native.request('samePlace', { display: this.display, x: action.x, y: action.y, ...pictureOf(frame) }).catch(() => true))
      throw new Error('Nothing was clicked, because this place has changed since your picture. If the thing keeps moving, use a react rule that clicks it.');
    if (this.learning?.opening && !this.playing(session)) await this.followed(frame, action).catch(() => {});
    this.plan.screens?.press(frame, action, control);
    const restorePath = this.clearPath?.(action, frame.bounds);
    const ended = this.activity?.begin({ action, bounds: frame.bounds, control, app: frame.app, task: session.request });
    let worked = false;
    try {
      this.unseen = await this.native.request('action', {
        display: this.display, bounds: frame.bounds, foreground: frame.foreground,
        generation, speed: this.settings.speed,
        protectedWindows: this.protectedWindows?.() ?? [], action,
      }) === 'unsure';
      worked = true;
    } finally {
      ended?.(worked);
      restorePath?.();
    }
    this.takeBack?.input(session, frame, { ...action, control });
    if (action.type === 'click' && (startsAgain(control?.name) || startsAgain(said))) session.again = { foreground: frame.foreground, time: Date.now(), x: action.x, y: action.y };
    await delay(settle, undefined, { signal: session.abort.signal });
    this.require(session, signal);
    return true;
  }

  // Where the thing is by now that was at this place of an older picture. Null when it is still there, or when nobody can tell.
  async whereNow(frame, { x, y }) {
    const picture = pictureOf(frame);
    if (!picture.picture) return null;
    const now = await this.native.request('track', { display: this.display, x, y, ...picture }).catch(() => null);
    if (now?.lost) return { lost: true };
    if (typeof now?.x !== 'number') return null;
    return { x: Math.round(now.x * 10) / 10, y: Math.round(now.y * 10) / 10, ...((now.across || now.down) && { drift: { across: now.across, down: now.down, at: now.at } }) };
  }

  // A click on something that has moved since the AI saw it, as when a page is still loading. It goes where the thing is now.
  // When it is nowhere near, the place counts as before: a button that looks different under the mouse is still that button.
  async followedTo(session, frame, action) {
    if (action.type !== 'click' || action.named) return action;
    const now = await this.whereNow(frame, action);
    if (!now || now.lost) return action;
    return { ...action, x: now.x, y: now.y, followed: true, ...(now.drift && { drift: { ...now.drift, from: { x: action.x, y: action.y } } }) };
  }

  // What the app has shown since the last time that is not there any more, so that no look at the screen can find it.
  async cameAndWent(session) {
    const since = session.noticedAt ?? session.began;
    session.noticedAt = Date.now();
    if (session.secret) return [];
    const seen = await this.native.request('noticed').catch(() => null);
    return [...new Set((seen?.messages ?? []).filter(({ ago, gone }) => gone && ago <= Date.now() - since).map(({ text }) => text))].slice(-3);
  }

  // Whether the app has answered the last input with a message, even one that is gone again.
  async saidSomething(session) {
    const seen = await this.native.request('noticed').catch(() => null);
    return !!session.putAt && (seen?.messages ?? []).some(({ ago }) => ago <= Date.now() - session.putAt);
  }

  // After a round that nobody knew how to follow, what the AI does shows how the next one begins.
  async followed(frame, { type, keys, x, y, count = 1 }) {
    const { handle, area: outer, inside: area = outer } = this.learning.opening.window, { bounds } = frame;
    if (type === 'press' && keys?.length === 1) return this.learning.acted(frame.foreground, { keys });
    if (type !== 'click' || count > 1) return;
    const place = { x: Math.round((x * (bounds.width - 1) / 1000 + bounds.x - area.x) * 1000 / area.width), y: Math.round((y * (bounds.height - 1) / 1000 + bounds.y - area.y) * 1000 / area.height) };
    if (handle === frame.foreground && place.x >= 0 && place.x <= 1000 && place.y >= 0 && place.y <= 1000) await this.learning.acted(handle, { click: place });
  }

  // The AI can only guess how long something takes, and often says too much. So this ends as soon as the screen is ready.
  async waitUntilReady(session, signal, limit) {
    const began = Date.now(), over = new AbortController(), stop = AbortSignal.any([over.signal, session.abort.signal, ...(signal ? [signal] : [])]);
    const rest = () => delay(Math.max(0, limit - (Date.now() - began)), undefined, { signal: stop });
    try {
      // A game never stands still. There it is about how the playing goes, and that can end earlier.
      if (this.playing(session)) await Promise.race([session.playing.done, rest()].filter(Boolean));
      else await Promise.race([this.native.request('ready', { limit, quiet: Math.max(700, Math.min(1500, limit / 5)) }).catch(rest), rest()]);
      stop.throwIfAborted();
    } finally { over.abort(); }
    this.require(session, signal);
  }

  // Before the AI gets its next picture: the window in front has answered to the input and stands still, or the time is up.
  // It has to rest longer than between two steps, because a dialog can come a moment after the button has moved.
  async answered(session, signal) {
    // A game never stands still, so there is nothing to wait for.
    if (this.playing(session)) return;
    const { putIn } = session, limit = putIn ? 450 : 320, began = Date.now();
    session.putIn = false;
    await this.native.request('calm', { limit, quiet: 180, ...(!putIn && { again: true }) })
      .catch(() => delay(Math.max(0, limit - (Date.now() - began)), undefined, { signal: session.abort.signal }));
    this.require(session, signal);
  }

  // For a wait that was too short. Looking again and again costs a call each time, and the watcher costs none.
  laterHint(session) { return this.watcher && session?.source !== 'MCP client' ? ' If it may take longer, do not wait or look again: call watch_for with until appears and these words, put what is still to be done into then, and end the task.' : ''; }

  async gameIn(session, handle, signal) {
    if (!this.objects) throw new Error('Recognizing objects is unavailable.');
    const found = await this.objects.allow(handle);
    this.require(session, signal);
    return found;
  }

  // Positions as the AI knows them, from 0 to 1000 across the display.
  placed(things, bounds) {
    const across = (x) => Math.max(0, Math.min(1000, Math.round((x - bounds.x) * 1000 / (bounds.width - 1)))), down = (y) => Math.max(0, Math.min(1000, Math.round((y - bounds.y) * 1000 / (bounds.height - 1))));
    return things.map(({ name, x, y, left, top, right, bottom }) => ({ name, x: across(x), y: down(y), box: [across(left), down(top), across(right), down(bottom)] }));
  }

  async learnObject(session, { frameId, name, boxes = [], wrong = [] }, signal) {
    const frame = this.validateFrame(session, frameId), { bounds } = frame;
    if (!boxes.length && !wrong.length) throw new Error('Mark at least one with boxes, or a mistake with wrong.');
    const { window, game } = await this.gameIn(session, frame.foreground, signal), { area } = window;
    this.status = 'Learning what “' + name + '” looks like';
    this.update();
    const inside = ({ x, y, toX, toY }) => {
      const across = (value) => Math.max(0, Math.min(1, (bounds.x + value * (bounds.width - 1) / 1000 - area.x) / area.width)), down = (value) => Math.max(0, Math.min(1, (bounds.y + value * (bounds.height - 1) / 1000 - area.y) / area.height));
      const box = { left: across(Math.min(x, toX)), top: down(Math.min(y, toY)), right: across(Math.max(x, toX)), bottom: down(Math.max(y, toY)) };
      if (box.right - box.left < 0.002 || box.bottom - box.top < 0.002) throw new Error('A box is too small or outside of the game.');
      return box;
    };
    const part = { left: (area.x - bounds.x) / bounds.width, top: (area.y - bounds.y) / bounds.height, right: (area.x + area.width - bounds.x) / bounds.width, bottom: (area.y + area.height - bounds.y) / bounds.height };
    const learned = await this.objects.learn(game, { name, image: Buffer.from(frame.data, 'base64'), area: part, boxes: boxes.map(inside), wrong: wrong.map(inside) });
    this.require(session, signal);
    session.byHand = true;
    session.log?.push('learned what “' + learned + '” looks like');
    return { learned, ...await this.findObjects(session, [learned], signal) };
  }

  async findObjects(session, names, signal) {
    session.byHand = true;
    // The next input needs a frame, but not its picture.
    const { text: { frameId } } = await this.observe(session, signal), frame = session.frame;
    const { window, game } = await this.gameIn(session, frame.foreground, signal);
    const { things } = await this.objects.find(game, this.objects.named(game, names), this.sightOf(session, frame, window), this.visible(window.area, frame.bounds));
    this.require(session, signal);
    return { frameId, objects: this.placed(things, frame.bounds) };
  }

  sightOf(session, frame, window) { return { display: this.display, foreground: frame.foreground, generation: session.generation, window: window.area }; }

  // The part of an area that is on the display.
  visible(area, bounds) {
    const x = Math.max(area.x, bounds.x), y = Math.max(area.y, bounds.y);
    return { x, y, width: Math.min(area.x + area.width, bounds.x + bounds.width) - x, height: Math.min(area.y + area.height, bounds.y + bounds.height) - y };
  }

  // Looks for objects again and again while "react" runs, and hands on where they are.
  async watchObjects(session, frame, rules, signal) {
    const { window, game } = await this.gameIn(session, frame.foreground, signal), names = this.objects.named(game, rules.map(({ object }) => object));
    rules.forEach((rule, i) => { rule.object = names[i]; });
    const { bounds } = frame, sides = (low, high) => rules.flatMap((rule) => [rule[low], rule[high]]), xs = sides('x', 'toX'), ys = sides('y', 'toY');
    const left = bounds.x + Math.min(...xs) * bounds.width / 1000, top = bounds.y + Math.min(...ys) * bounds.height / 1000;
    const wanted = { x: Math.floor(left), y: Math.floor(top), width: Math.ceil(bounds.x + Math.max(...xs) * bounds.width / 1000 - left), height: Math.ceil(bounds.y + Math.max(...ys) * bounds.height / 1000 - top) };
    const area = this.visible(wanted, this.visible(window.area, bounds)), look = () => this.sightOf(session, frame, window), only = [...new Set(names)];
    if (area.width < 14 || area.height < 14) throw new Error('The area to search is outside of the game.');
    // The first look loads everything, so it must not cost time of the game.
    await this.objects.find(game, only, look(), area);
    this.require(session, signal);
    const seen = Object.fromEntries(only.map((name) => [name, 0]));
    let on = true, looks = 0, problem = null;
    const began = Date.now(), done = (async () => {
      while (on) {
        let now;
        const from = Date.now();
        try { now = await this.objects.find(game, only, look(), area); }
        catch (error) {
          // The user has the PC for a moment, or the task goes on under a new number.
          if (!on || !this.playing(session)) throw error;
          await delay(150);
          continue;
        }
        if (!on) break;
        await this.native.request('seen', now);
        looks++;
        // The game needs the graphics card too.
        await delay(Math.max(4, Math.min(60, (Date.now() - from) * 0.4)));
        for (const name of only) if (now.things.some((thing) => thing.name === name)) seen[name]++;
      }
    })().catch((error) => { problem = error.message; });
    return async () => {
      on = false;
      const seconds = (Date.now() - began) / 1000;
      await done;
      return { looksPerSecond: Math.round(looks / seconds), seenPercent: Object.fromEntries(only.map((name) => [name, Math.round(seen[name] / Math.max(1, looks) * 100)])), ...(problem && looks === 0 && { problem }) };
    };
  }

  async react(session, frame, { first, rules, seconds, idleSeconds, limit }, signal) {
    const going = this.playing(session);
    for (const { do: kind, keys } of rules) if ((kind === 'press' || kind === 'hold') && !keys.some(isButton)) {
      if (!await this.guard(session, frame, { type: 'press', keys }, signal)) return { performed: false, declined: true, reason: 'User declined. Do not retry the same action.' };
    }
    if (first) {
      const { action, control } = await this.aim({ type: 'click', button: 'left', count: 1, ...first }, frame);
      if (!await this.input(session, frame, { ...action, control, said: first.name ?? '', starts: true }, signal, 0)) return { performed: false, declined: true, reason: 'User declined. Do not retry the same action.' };
    }
    const known = rules.filter(({ when }) => when.startsWith('object')), finish = known.length ? await this.watchObjects(session, frame, known, signal) : null;
    const fields = {
      display: this.display, bounds: frame.bounds, foreground: frame.foreground, generation: session.generation,
      protectedWindows: this.protectedWindows?.() ?? [], duration: (seconds ?? 0) * 1000, idle: (idleSeconds ?? (seconds ? 0 : 20)) * 1000, limit: limit ?? 0,
      // What the screen no longer shows is taken from the picture that the AI had.
      ...pictureOf(frame),
      rules: rules.map((rule) => ({ tolerance: 40, share: 2, holdMs: 60, cooldownMs: 250, ...rule })),
    };
    // The helper has one player for the keys and the mouse, so a goal and rules cannot run together. It ends only when the rules are ready.
    let instead = {};
    if (going?.goal) {
      await going.stop('other rules took over');
      session.playing = null;
      instead = { endedPlay: 'These rules took the place of what play had begun, so that has ended. To go on with it, call play again. What a key does can be given to play in actions, and then both go together.' };
    }
    const count = ({ reactions, seconds: time }) => session.log?.push('reacted ' + reactions.reduce((sum, count) => sum + count, 0) + ' times in ' + (time ?? 0) + ' s');
    if (going && !going.goal && this.playing(session)) {
      let before;
      try { before = await this.native.request('tune', fields); }
      catch (error) { await finish?.(); throw error; }
      const old = going.finish;
      going.finish = finish;
      going.allow(rules);
      const sight = await old?.();
      this.require(session, signal);
      return { performed: true, changed: 'The new rules hold now, without a break.', before: { ...before, ...sight } };
    }
    if (!beside({ seconds })) {
      let sight;
      const result = await this.native.request('react', fields).finally(async () => { sight = await finish?.(); });
      this.require(session, signal);
      count(result);
      return { performed: true, ...result, ...sight, ...instead };
    }
    const play = session.playing = new Playing({ native: this.native, allowed: new Set(inputsOf(rules)), run: this.native.request('react', { ...fields, beside: true }), window: frame.foreground,
      words: async () => (await this.native.request('view', { window: frame.foreground, read: 'some', keep: null, send: null })).text });
    play.finish = finish;
    play.done.then((result) => { if (this.session === session) { count(result); this.update(); } });
    // What is wrong from the start, or over at once, is said right away.
    const over = await play.wait(FIRST_LOOK, session.abort.signal);
    this.require(session, signal);
    if (!over) return { performed: true, playing: true, ...instead, note: NOTE };
    session.playing = null;
    if (!over.checksPerSecond) throw new Error(over.ended);
    return { performed: true, ...over, ...instead };
  }

  // One window can show one game after another: a page in a browser, or a program that runs many games.
  gameKey(front) { return front.foreground + '|' + gameOf(front); }

  // Some programs run many games under one name. Which one it is, somebody has said in this task.
  gameFront(session, front) {
    const name = front && session.gameNames?.get(this.gameKey(front));
    return name ? { ...front, app: String(front.app ?? '').replace(/\.exe$/i, '') + '/' + name, title: name } : front;
  }

  // What the notes know about the keys can show that a saved way to play is wrong. Where many games run under one name, nobody knows which one a setup is for.
  checkSetups(plain, front, note = this.notes?.of?.(front)) {
    if (note && !(front === plain && this.notes?.namesIn?.(plain).length)) this.setups?.check?.(front, note.controls);
  }

  setupsTold(plain, front) { this.checkSetups(plain, front); return this.setups?.told(front) ?? null; }

  // What is known about the game in a window, before it is played: its notes, what worked there, and the keys that it shows.
  async gameKnown(session, handle, named, signal) {
    const plain = await this.native.request('state', { display: this.display }).catch(() => null);
    if (!plain || plain.foreground !== handle) return { front: null, place: null };
    const place = this.gameKey(plain), before = session.gameNames?.get(place);
    if (named && named.toLowerCase() !== before?.toLowerCase()) {
      (session.gameNames ??= new Map()).set(place, named);
      // What was noted in this task before anybody said the name belongs to this game. After another name it belongs to that one.
      if (!before && session.noted?.has(place)) this.notes?.moveTo(plain, this.gameFront(session, plain));
    }
    const front = this.gameFront(session, plain), game = this.gameKey(front);
    // Read once. Keys that are always on the screen do not change, and reading takes a moment.
    if (this.notes && !session.hinted?.has(game)) {
      (session.hinted ??= new Set()).add(game);
      const view = await this.native.request('view', { window: handle, read: 'all', keep: null, send: null, places: true }).catch(() => undefined), lines = linesOf(view);
      this.require(session, signal);
      this.plan.screens?.saw(plain, view?.words);
      if (Array.isArray(lines) && lines.length) this.notes.hints(front, placesOf(lines));
    }
    const note = this.notes?.of(front) ?? null, plan = note ? rotation(note) : null, several = front === plain && !!this.notes?.namesIn(plain).length;
    this.checkSetups(plain, front, note);
    return { front, place, note, latest: several ? null : this.setups?.of(front)[0]?.play ?? null, how: note?.how, move: plan?.keys, abilities: plan?.abilities, never: note?.never };
  }

  // Whether play would press keys without anybody knowing what they do. What only aims, collects, or dodges needs no more than what is given, and
  // keys that worked before are known. Only once for each game in a task, because some games show their keys nowhere.
  unlearned(session, { goal }, { front, note, latest }, before) {
    if (before || latest?.actions || !this.notes || !front || goal.runs || session.learnedFirst?.has(this.gameKey(front))) return false;
    const blind = goal.actions?.length || goal.abilities?.length && !goal.abilities.some(({ does }) => does), bare = goal.how === 'keys' && !goal.actions && !goal.abilities && !goal.avoid?.length && goal.fire && goal.fire !== 'none';
    // That a key was seen to hit does not say what the game has.
    if (!blind && !bare || note?.controls.some(({ does, when, from }) => does && when !== 'menu' && from !== 'seen')) return false;
    (session.learnedFirst ??= new Set()).add(this.gameKey(front));
    return true;
  }

  // A page with the keys of the game was opened. Often it is closed again before the AI looks, so it is read here at once.
  // Other apps have pages with their keys too, and what is noted there would make a game of them. So the window has to be one, or the keys on the page do what only a game needs.
  async sawKeys(session, label) {
    if (!this.notes || !KEY_PAGE.test(label ?? '')) return;
    const plain = await this.native.request('state', { display: this.display }).catch(() => null);
    if (!plain?.app || plain.own) return;
    const front = this.gameFront(session, plain), known = session.hinted?.has(this.gameKey(front)) || this.knowsGame(front);
    if (!known && !session.kinds?.includes('games')) return;
    const game = known || await this.newGame(plain);
    if (!game && this.gameSeen?.plain && this.gameSeen.window === shownIn(plain)) return;
    await delay(350, undefined, { signal: session.abort.signal }).catch(() => {});
    const view = await this.native.request('view', { window: plain.foreground, read: 'all', keep: null, send: null, places: true }).catch(() => undefined), lines = linesOf(view);
    this.plan.screens?.saw(plain, view?.words);
    if (!Array.isArray(lines) || !lines.length) return;
    const places = placesOf(lines), told = game ? [] : hintsFrom(places).filter(({ does }) => does), fights = told.filter(({ does }) => helpsWhen(does) || /^jump\b(?! to\b)/i.test(does)).length;
    if (game || fights > 1 && fights * 3 >= told.length) this.notes.hints(front, places);
  }

  // What the AI says about a game is kept for the next time.
  noteGame(session, front, { how, keys, health, gauges, about }, told = []) {
    if (!this.notes || !front) return;
    try {
      this.notes.learn(front, { ...(how && { how }), ...(keys && { move: keys }), ...(told.length && { controls: told }), ...(about && { rules: about.split(/(?<=[.!?])\s+/) }),
        ...((health || gauges?.length) && { bars: [...(health ? [{ what: 'own health', ...health, better: 'more' }] : []), ...(gauges ?? []).map((one) => ({ what: 'bar', ...one }))] }) });
      (session.noted ??= new Set()).add(this.gameKey(front));
    } catch (error) { this.emit('problem', error.message); }
  }

  // What the keys were seen to do while it plays. The plain attack has no name of its own there, so it gets that of its key.
  noteKeys(front, play, list) {
    if (!this.notes?.saw || !front || !Array.isArray(list)) return;
    const { fire, fireWith } = play.setup ?? {}, attack = fire && fire !== 'none' ? fireWith ?? 'LeftMouse' : null;
    try { this.notes.saw(front, list.map((one) => one?.keys === '(attack)' ? { ...one, keys: attack } : one), play.began + ' ' + play.roundId); } catch (error) { this.emit('problem', error.message); }
  }

  // The AI says once what to go for. From then on native/Skills.cs plays, and the AI is asked again only when it ends or goes wrong.
  async playFor(session, frame, { asBefore, ...given }, signal) {
    if (asBefore === undefined) return this.playNow(session, frame, given, signal);
    const before = this.setups?.get(asBefore);
    if (!before) throw new Error('Nothing is known under that number. Say what to go for. Nothing was performed.');
    // What is given now counts more than what worked then.
    return this.playNow(session, frame, { ...before.play, ...given }, signal, before);
  }

  // Carries out a whole way through a level that the AI saw in one picture. native/Route.cs turns, walks, and notices when it is stuck.
  async walk(session, frame, { how, keys, steps }, signal) {
    const going = this.playing(session), known = await this.gameKnown(session, frame.foreground, undefined, signal);
    how ??= going?.setup?.how === 'keys' || steps.every(({ toX, toY, turn }) => toX === undefined && toY === undefined && !turn) && (known.how ?? known.latest?.how) === 'keys' ? 'keys' : 'camera';
    const { quick, reload: _, ...moves } = { left: ['A'], right: ['D'], up: ['W'], down: ['S'], ...known.move, ...known.note?.move, ...keys };
    const ways = { ...moves, jump: keys?.jump ?? known.note?.move?.jump ?? quick ?? ['Space'] };
    // What does not fit together is left out, instead of refusing the whole way.
    const way = steps.map(({ toX, toY, turn, go, until, ...step }) => {
      const place = how === 'camera' && toX !== undefined && toY !== undefined, going = (go ?? (turn !== undefined && !place ? [] : ['forward'])).filter((side) => ways[{ forward: 'up', back: 'down' }[side] ?? side]?.length);
      return { ...step, go: going, ...(place ? { toX, toY } : how === 'camera' && turn !== undefined ? { turn } : {}), ...(until && going.length && (until !== 'near' || place) && { until }) };
    });
    const used = [...Object.values(ways), ...steps.map(({ press }) => press ?? [])].filter((list) => list.length);
    if (used.flat().some((key) => NO_GAME_KEY.includes(key))) throw new Error('A game cannot use the Windows, Alt, or Delete key here. Nothing was performed.');
    for (const list of used) if (!list.some(isButton) && !await this.guard(session, frame, { type: 'press', keys: list }, signal)) return { performed: false, declined: true, reason: 'User declined. Do not retry the same action.' };
    if (going) { await going.stop('it walks now'); session.playing = null; }
    this.playedAt = Date.now(); this.playedIn = known.place; session.gameWindow = frame.foreground;
    if (keys && Object.keys(keys).length) this.noteGame(session, known.front, { keys });
    const view = session.view?.window === frame.foreground ? session.view.view : this.setups?.of(known.front ?? {})[0]?.view;
    const result = await this.native.request('walk', { display: this.display, bounds: frame.bounds, foreground: frame.foreground, generation: session.generation, protectedWindows: this.protectedWindows?.() ?? [], ...pictureOf(frame),
      how, keys: ways, ...(view && { view }), steps: way, duration: steps.reduce((sum, { ms }) => sum + ms + 8000, 0) });
    this.require(session, signal);
    if (result.view) session.view = { window: frame.foreground, view: result.view };
    const { view: _view, ...told } = result, stuck = told.steps?.findIndex((step) => step.stuck) ?? -1, lost = told.steps?.some((step) => step.lost);
    session.log?.push('walked ' + (told.steps?.filter(({ done }) => done).length ?? 0) + ' of ' + steps.length + ' parts of a way');
    return { performed: !!told.steps?.length, ...told, ...(stuck >= 0 ? { next: 'It got stuck at step ' + (stuck + 1) + ', also after a jump and a step aside. Look where it stands and choose another way.' } : lost && { next: 'A place to go to was lost from view, so it kept its direction. Give it again from this picture.' }) };
  }

  // What the user says while a game is played is often about the game: what a key does, or what matters. It is kept for that game.
  async heard(session, text) {
    // What is said between two rounds, in a menu, or on the way is about the game too.
    const window = this.playing(session)?.window ?? (Date.now() - (this.playedAt ?? -Infinity) < 600_000 ? session.gameWindow : null);
    const wish = window && wishOf(text);
    if (wish) { session.loot = wish; this.playing(session)?.loot?.wants(wish); }
    if (!window || !this.notes) return;
    const play = this.playing(session), { front, place } = await this.gameKnown(session, window).catch(() => ({}));
    // The same window can show something else by now, such as another page of the browser.
    if (!front || !play && this.playedIn && place !== this.playedIn) return;
    const { meaning } = this.plan ?? {}, keys = saidOfKeys(text, keyFor);
    this.notes.heard(front, text, keys, !besidesGame(text, meaning?.sense, meaning?.groupsOf?.(text) ?? null));
    const { told, move } = actionsIn([keys.rest], keyFor), known = told.filter(({ does }) => does);
    if (known.length || move) this.notes.learn(front, { ...(known.length && { controls: known }), ...(move && { move }) }, 'user');
    if (!play?.setup || this.playing(session) !== play) return;
    // A key that the user does not want is let go at once, and not only when the AI has thought about it.
    await this.takeOut(play, this.notes.of(front)?.never);
  }

  // Takes the keys that the user does not want out of a play that runs: they come up at once, this round goes on without them, and so does every next one.
  async takeOut(play, never) {
    const { setup, request, learner } = play, left = new Set();
    play.never = never;
    if (learner) learner.never = never;
    if (!setup || !request) return;
    if (play.by === 'learned' && !learner.mayPress) await this.native.request('quit', { why: 'it needs a key that the user does not want any more' }).catch(() => {});
    const free = withoutForbidden(setup, never, left);
    if (!left.size) return;
    const actsOf = ({ actions, keys }) => actions ? stepsFrom(actions, keys, keyFor) : null, pressed = (goal) => [...Object.values(goal.keys ?? {}).flat(), ...(goal.fire && goal.fire !== 'none' ? [keyFor(goal.fireWith ?? 'LeftMouse')] : []), ...(actsOf(goal)?.buttons.flat() ?? [])];
    const stay = pressed(free), without = [...new Set(pressed(setup))].filter((key) => !stay.includes(key)), { quick, ...moves } = free.keys ?? {}, kit = free.abilities ? kitOf(free.abilities, free.keys, keyFor, whenOf).kit : null;
    for (const way of ['left', 'right', 'up', 'down', 'reload']) request[way] = moves[way];
    Object.assign(request, { act: quick, abilities: kit ?? undefined, ...(setup.actions && { actions: free.actions && { ...request.actions, ...actsOf(free) } }), ...(free.fire === 'none' && { fire: 'none', fireKeys: undefined, button: undefined }) });
    play.setup = free;
    if (play.goal) Object.assign(play.goal, { fire: free.fire, actions: free.actions, abilities: free.abilities });
    await this.native.request('playStyle', { display: this.display, bounds: request.bounds, without, ...(setup.abilities && { abilities: kit ?? { buttons: [], list: [] } }) }).catch((error) => {
      // Between two rounds nothing is held, and the next one begins without them. Anything else must not leave the key in use.
      if (!/^Nothing is (?:playing|being played)/.test(error.message)) return play.stop('a key that the user does not want could not be taken out');
    });
  }

  // What to look for, each with its kind for native/Skills.cs.
  thingsOf({ target = [], avoid = [], me }) {
    const things = [...target.map((one) => ({ ...one, kind: 0 })), ...avoid.map((one) => ({ ...one, kind: 1 })), ...(me ? [{ ...me, kind: 2 }] : [])];
    for (const { kind, ...one } of things) {
      const what = ['target', 'avoid', 'me'][kind], full = (...fields) => fields.every((field) => one[field] !== undefined);
      if (!(one.object || one.name || one.color || full('colorX', 'colorY') || full('imageX', 'imageY', 'imageToX', 'imageToY') || full('atX', 'atY'))) throw new Error(what + ' needs object, color, colorX and colorY, name, or a whole box for its image. Nothing was performed.');
    }
    return things;
  }

  // The color of a place in the picture that the AI meant, or null.
  seenColor(session, frameId) {
    const frame = [session.frame, session.lastFrame].find((one) => one?.data && (!frameId || one.id === frameId));
    return (x, y) => { try { return frame && this.colorIn?.(frame.data, x / 1000, y / 1000) || null; } catch { return null; } };
  }

  // Words over a figure are only looked for where a figure is seen to move below them. Anything else that is said about the same thing counts there instead.
  withoutNames({ how, target = [], avoid = [], me }) {
    const notes = [], lost = [], useful = (field) => how !== 'camera' && field !== 'avoid';
    const plain = (field) => (one) => {
      if (!one?.name) return one;
      const { name, ...rest } = one;
      // What was taught is surer than words that have to be read.
      if (useful(field) && !one.object) return { name };
      if (one.object || one.color || one.colorX !== undefined || one.imageX !== undefined || one.atX !== undefined) return rest;
      lost.push('“' + name + '” in ' + field);
      return null;
    };
    const left = { target: target.map(plain('target')).filter(Boolean), avoid: avoid.map(plain('avoid')).filter(Boolean), me: plain('me')(me) ?? undefined };
    const why = 'A name over a figure can only be used in target and me, with keys or cursor. Give a color or a learned object instead';
    if (target.length && !left.target.length) throw new Error(why + '. Nothing was changed.');
    if (lost.length) notes.push(lost.join(', ') + ' was left out. ' + why + '.');
    return { how, notes, ...left };
  }

  // A name that nobody has taught yet is no reason not to play, as long as what to go for is known. Gives the goal without it, and what to tell
  // the AI about it.
  async knownThings(session, handle, goal, colorAt, signal) {
    const { how, notes, ...without } = this.withoutNames(goal), { target, avoid, me } = without, named = [...target, ...avoid, ...(me ? [me] : [])].filter(({ object }) => object);
    let left = without;
    if (named.length) {
      const needed = target.some(({ object }) => object) || how === 'keys' && !!me?.object;
      let game = null, why = '';
      try { ({ game } = await this.gameIn(session, handle, signal)); }
      catch (error) { this.require(session, signal); if (needed) throw error; why = error.message; }
      const known = (one) => { if (!one?.object) return true; if (!game) return false; try { this.objects.named(game, [one.object]); return true; } catch { return false; } };
      left = { target: target.filter(known), avoid: avoid.filter(known), me: known(me) ? me : undefined };
      const missing = named.filter((one) => !known(one)).map(({ object }) => object);
      // Without these there is nothing to play by. The error says which names there are.
      if (game && missing.length && (target.length && !left.target.length || how === 'keys' && me && !left.me || how === 'keys' && !target.length && !goal.actions && !goal.runs && !left.avoid.length)) this.objects.named(game, missing);
      if (missing.length) notes.push(unknownNames([...new Set(missing)], why));
    }
    // With the mouse, nothing would be left to aim at.
    const shade = (one) => one.color ?? (one.colorX === undefined ? null : colorAt(one.colorX, one.colorY));
    if (how !== 'keys' && left.target.length && left.avoid.some((one) => left.target.some((other) => sameColor(shade(one), shade(other))))) {
      left.avoid = left.avoid.filter((one) => !left.target.some((other) => sameColor(shade(one), shade(other))));
      notes.push('avoid has the same color as target, so it was left out. Give it by a learned object or a box for its image.');
    }
    return { goal: { ...goal, ...left }, notes };
  }

  // Play was called again while it plays. What is only changed a little goes on without a break and keeps all that it found out: the view, the
  // targets it follows, and its counts. Null when it needs another play.
  async goOn(session, { asBefore, frameId, stop: _, game: named, about, amounts, ...input }, signal) {
    const play = this.playing(session), before = asBefore === undefined ? null : this.setups?.get(asBefore);
    if (!play?.setup || play.stopped || asBefore !== undefined && !before) return null;
    const state = await play.state();
    this.keepPlaces(play, state);
    if (play.never?.length) await this.takeOut(play, play.never);
    // Said before anything of it changes, because how this way did is kept under these words.
    const way = wayOf(play.setup);
    const { asked, limits, request, learner, setup } = play, known = play.learned?.inside, given = state ? inWindow({ ...before?.play, ...input }, known, request.bounds) : { ...before?.play, ...input };
    // Between two rounds the window may have moved. Only what is the same place as before is surely no new one.
    if (!state) for (const [name, place] of Object.entries(inWindow({ area: given.area, health: given.health, gauges: given.gauges, stay: given.stay }, known, request.bounds))) if (place && alike(place, setup[name])) given[name] = setup[name];
    const said = actionsIn(given.actions ?? [], keyFor), toldOf = about || named || said.told.length || input.health || input.gauges, facts = toldOf || given.actions || given.abilities || given.runs && !setup.runs ? await this.gameKnown(session, play.window, named, signal) : null;
    if (toldOf) this.noteGame(session, facts.front, { health: input.health, gauges: input.gauges, about }, said.told);
    // A figure that fights does not run forward by itself, whatever is said later. The other way round, what shows a fight or somebody to go for ends such a run.
    const wrong = setup.how === 'keys' && !setup.runs && given.runs && walksFreely({ given, told: said.told, setups: [setup], controls: facts?.note?.controls });
    if (wrong) delete given.runs;
    if (setup.runs && !given.runs && (given.target?.length || walksFreely({ given, told: said.told }))) return null;
    const picked = setup.how === 'keys' && !setup.runs && followed(given.target);
    if (picked) given.target = picked;
    // Abilities can be added in the middle of it. What was being learned by trying is another way to play.
    let abilities = null, stops = '';
    const left = new Set();
    if ((given.actions || given.abilities) && !setup.runs && !(setup.actions && !said.told.length)) {
      if (setup.actions) return null;
      const sorted = sortedKeys({ keys: setup.keys, abilities: [...said.told, ...said.plain.map((keys) => ({ keys })), ...(given.abilities ?? []), ...(setup.abilities ?? [])], about: [...(facts.abilities ?? []), ...(facts.note?.controls ?? [])], never: facts.never ?? play.never, left,
        fire: setup.fire && setup.fire !== 'none' ? keyFor(setup.fireWith ?? 'LeftMouse') : null, how: setup.how }, keyFor);
      // The key that jumps or dodges is used by the walking itself, which is set up at the start.
      if (!alike(sorted.keys.quick, setup.keys?.quick)) return null;
      if (!alike(sorted.abilities, setup.abilities ?? [])) ({ abilities } = sorted);
      if (sorted.harmful.length) stops = sorted.harmful.join(', ') + STOPS;
      delete given.actions;
    }
    delete given.abilities;
    // Where the figure may be, and whether it can fall, are changed at once.
    const bound = {};
    if (setup.how === 'keys' && !setup.runs) {
      if (given.seen && given.seen !== setup.seen) {
        bound.side = given.seen === 'side';
        // What was learned before would count more in the next round. Said now, it is newer.
        if (play.known) delete play.known.side;
        if (learner?.saved.kept) delete learner.saved.kept.side;
      }
      if (given.stay && !alike(given.stay, setup.stay)) bound.stay = given.stay;
      Object.assign(setup, { ...(given.seen && { seen: given.seen }), ...(given.stay && { stay: given.stay }) });
    }
    delete given.seen; delete given.stay;
    let gauges = null;
    if (given.gauges && !setup.actions) { if (!alike(given.gauges, setup.gauges ?? [])) gauges = given.gauges; delete given.gauges; }
    // What does not count in this way of playing is no difference either.
    for (const name of [...(setup.how === 'keys' ? [] : ['runs']), ...(setup.actions ? ['fire'] : [])]) delete given[name];
    if (setup.how === 'keys' && !setup.actions && !setup.abilities) delete given.health;
    // Beginning a round is meant as such. Only the start button that was clicked already is not clicked again in the middle of a round.
    if (given.begin || given.first && !(play.first && Math.hypot(given.first.x - play.first.x, given.first.y - play.first.y) < 10 && state && !state.resting && state.sinceTargetSeconds < 2)) return null;
    const colorAt = this.seenColor(session, frameId), things = given.target || given.avoid || given.me;
    if (things) this.thingsOf(given);
    const { goal: sifted, notes } = things ? await this.knownThings(session, play.window, { ...setup, ...Object.fromEntries(['target', 'avoid', 'me'].filter((name) => given[name]).map((name) => [name, given[name]])) }, colorAt, signal).catch((error) => { this.require(session, signal); throw new Error(error.message + ' It still plays as before.'); }) : { goal: setup, notes: [] };
    if (stops) notes.push(stops);
    if (wrong) notes.push(NO_RUNNER);
    if (picked) notes.push(FOLLOWED);
    if (left.size) notes.push(unwanted(left));
    const change = changeOf(setup, { ...given, ...(given.target && { target: sifted.target }), ...(given.avoid && { avoid: sifted.avoid.length || !given.avoid.length ? sifted.avoid : undefined }), ...(given.me && { me: sifted.me }) }, play.learned?.colors, colorAt);
    if (!change || change.health && setup.how === 'keys' && !setup.abilities) return null;
    const next = {}, fields = {}, changed = [], list = change.targets ? this.thingsOf(change.goal) : [];
    if (change.targets && setup.how !== 'keys' && new Set(change.goal.target.map(({ object }) => !!object)).size > 1) return null;
    let finish;
    if (change.targets || change.health) {
      const frame = await this.frameToPlay(session, { frameId, ...given });
      if (frame.foreground !== play.window || !sameBounds(frame.bounds, request.bounds)) return null;
      Object.assign(fields, { display: this.display, bounds: frame.bounds, ...(change.health && { health: change.goal.health }) });
      if (change.health) { next.health = change.goal.health; changed.push('health bar'); }
      if (change.targets) {
        const known = list.filter(({ object }) => object);
        finish = known.length ? await this.watchObjects(session, frame, known.map((one) => Object.assign(one, onDisplay(setup.area, play.learned?.inside, request.bounds) ?? { x: 0, y: 0, toX: 1000, toY: 1000 })), signal) : null;
        const { picture } = pictureOf(frame);
        next.targets = fields.targets = this.toLookFor(change.goal, list, picture, play);
        // Without a picture of its own, an older one must not count for what is new.
        next.picture = fields.picture = picture;
        // Which figure stands below a name shows only by what moves.
        if (namesIn(list).length && !request.moving) next.moving = fields.moving = change.goal.moving = true;
        // Who stands at a place is found by what moves when no color tells them apart, also in the next round.
        if (setup.how === 'keys' && !setup.runs && change.goal.target?.some(({ pick }) => pick)) { change.goal.moving = true; next.moving = fields.moving = true; }
        changed.push('targets');
      }
    }
    if (abilities) {
      const { kit } = kitOf(abilities, setup.keys, keyFor, whenOf);
      for (const keys of kit?.buttons ?? []) if (!keys.some(isButton)) {
        if (keys.some((key) => NO_GAME_KEY.includes(key))) throw new Error('A game cannot use the Windows, Alt, or Delete key here. It still plays as before.');
        if (!await this.guard(session, { ...request, id: frameId }, { type: 'press', keys }, signal)) return { performed: false, declined: true, reason: 'User declined. Do not retry the same action.' };
      }
      if (kit) { next.abilities = fields.abilities = kit; changed.push('abilities'); }
    }
    if (Object.keys(bound).length) { Object.assign(next, bound); Object.assign(fields, bound); changed.push('the ground to stay on'); }
    if (gauges) { next.gauges = fields.gauges = gaugesOf(gauges); changed.push('bars'); }
    if (given.prefer && given.prefer !== (setup.prefer ?? 'any')) {
      fields.style = { closest: given.prefer === 'closest' ? 1 : 0 };
      next.style = { ...request.style, ...fields.style };
      changed.push('order of the targets');
    }
    // The same number again is no wish for more.
    if (given.idleSeconds !== undefined && given.idleSeconds !== asked.idleSeconds) { next.idle = fields.idle = given.idleSeconds * 1000; changed.push('idle time'); }
    if (given.seconds && given.seconds !== asked.seconds) {
      fields.duration = given.seconds * 1000;
      if (given.idleSeconds === undefined && asked.idleSeconds === undefined) next.idle = fields.idle = 0;
      changed.push('time');
    }
    if (given.rounds && given.rounds !== asked.rounds) changed.push('number of rounds');
    if (amounts) { if (learner) { learner.name(amounts); changed.push('numbers to follow'); } else notes.push(NO_NUMBERS); }
    if (given.beat && given.beat !== asked.beat) {
      const midway = learner?.midway ?? (limits.rounds || given.rounds ? null : learner?.saved.midway), old = learner?.reach;
      if (midway) {
        const reach = Object.assign(new Reach(given.beat, old?.place ?? learner.saved.clock), old && { began: old.began, clocks: old.clocks });
        // Its times are in seconds, and the learner counts thirtieths of them.
        if (!old) reach.begins(learner.tick() / 30);
        Object.assign(learner, { midway, reach });
        changed.push('score to beat');
      }
    }
    const was = Object.fromEntries(Object.keys(next).map((name) => [name, request[name]]));
    Object.assign(request, next);
    if (Object.keys(fields).length) {
      if (this.playing(session) === play) await this.native.request('playStyle', { display: this.display, bounds: request.bounds, ...fields }).catch(async (error) => {
        // Between two rounds nothing plays, and the next one begins with what is new.
        if (/^Nothing is (?:playing|being played)/.test(error.message)) return;
        Object.assign(request, was);
        await finish?.();
        if (/needs a new play/.test(error.message)) { finish = null; return Promise.reject(new NewPlay()); }
        throw new Error(error.message + ' It still plays as before.');
      });
    }
    if (given.seconds && given.seconds !== asked.seconds) limits.until = Date.now() + given.seconds * 1000;
    if (given.rounds && given.rounds !== asked.rounds) limits.rounds = play.count + given.rounds;
    for (const name of ['idleSeconds', 'seconds', 'rounds', 'beat']) if (given[name] !== undefined) asked[name] = given[name];
    if (next.targets || next.abilities) learner?.planned?.(way);
    play.setup = { ...change.goal, ...(abilities && { abilities }), ...(gauges && { gauges }), ...(given.prefer && { prefer: given.prefer }) };
    if (change.targets) {
      // These colors were those of the things before. The next look tells the new ones.
      if (play.learned) play.learned = { ...play.learned, colors: undefined };
      const old = play.finish; play.finish = finish; await old?.();
      this.nameTags(session, play, list);
    }
    this.require(session, signal);
    if (changed.length) session.log?.push('changed the running play: ' + changed.join(', '));
    const both = AbortSignal.any([session.abort.signal, ...(signal ? [signal] : [])]), seen = change.targets ? await play.proof(both) : { state, wrong: trouble(state, play.goal) };
    this.require(session, signal);
    if (play.result) { session.playing = null; return this.endedPlay(play); }
    return { performed: true, playing: true, goesOn: changed.length ? 'The same play goes on without a break. New: ' + changed.join(', ') + '.' : about ? 'That was only noted for this game. Nothing in how it plays has changed. If the user is not content with how it plays, change something now: seen, stay, target, avoid, me, prefer, or what the actions do.' : 'This plays already and goes on as it is. Nothing was begun again.', ...(seen.state ?? { now: 'Between two rounds.' }),
      ...(notes.length && { leftOut: notes.join(' ') }), ...(seen.wrong && { warning: seen.wrong + ' It still plays.' }) };
  }

  // What to look for, as native takes it. things: the same list from thingsOf. A thing that is taken over from the play before was seen in an older picture,
  // and at its place in the new one there is something else by now. So it goes on with the color that is known, or with its own picture.
  toLookFor({ target = [], avoid = [], me }, things, picture, before) {
    const given = [...target, ...avoid, ...(me ? [me] : [])], { target: was = [], avoid: not = [], me: own } = before?.setup ?? {}, had = [...was, ...not, ...(own ? [own] : [])];
    let size = picture?.length ?? 0;
    this.seenIn ??= new WeakMap();
    return things.map(({ x, y, toX, toY, ...one }, i) => {
      // Who was picked at a place has moved on since.
      if (one.pick) { const at = had.indexOf(given[i]), color = at >= 0 && before.learned?.colors?.[at]; return color ? { color, ...(one.tolerance !== undefined && { tolerance: one.tolerance }), kind: one.kind } : one; }
      if (one.object || one.imageX === undefined && (one.colorX === undefined || one.color)) return one;
      const at = had.indexOf(given[i]);
      if (at < 0) { this.seenIn.set(given[i], picture); return one; }
      const color = one.imageX === undefined && before.learned?.colors?.[at], old = this.seenIn.get(given[i]);
      if (color) { const { colorX, colorY, ...rest } = one; return { ...rest, color }; }
      if (!old || old === picture) return one;
      // The helper takes no more than 2 MB in one request.
      size += old.length;
      if (size > 1_900_000) throw new Error('What to go for was taken from an earlier picture that cannot be used any more. Give target, avoid, and me again from the current picture.');
      return { ...one, picture: old };
    });
  }

  // Once native has told where the window is, the places of a play are kept as places in it. A window that is moved between two rounds then takes its bars along.
  // state: of the round that plays now, because only that says where the window is while these places are right.
  keepPlaces(play, state) {
    // The places came for the window as it stood when the round began. It can have been moved since.
    const inside = state && (play.learned?.began ?? play.learned?.inside);
    if (!inside || !play.request || !play.setup) return;
    play.setup = inWindow(play.setup, inside, play.request.bounds);
    Object.assign(play.request, inWindow(play.request, inside, play.request.bounds));
  }

  // What the AI hears when it was over at once.
  endedPlay({ result }) {
    if (result.seconds === undefined) throw new Error(result.ended);
    if (!result.seconds && !result.looksPerSecond && !(result.rounds > 1)) return { performed: false, reason: 'It ended before any play could be seen: ' + (result.ended ?? 'nobody said why') + '. Look at the current screen before trying again.', ...result };
    return { performed: true, ...result };
  }

  async playNow(session, frame, { game: named, about, amounts, ...given }, signal, before) {
    const running = this.playing(session), facts = await this.gameKnown(session, frame.foreground, named, signal);
    const pointer = given.how || running ? undefined : await this.native.request('pointer').then((now) => now?.shown, () => undefined);
    const filled = completed(given, { ...facts, before: before?.play, pointer, running: running?.window === frame.foreground ? running.setup : null }, keyFor);
    // A place from a former play is a place in the window, and the notes have those of the screen.
    const onScreen = (place) => place?.of ? undefined : place;
    this.noteGame(session, facts.front, { ...given, health: onScreen(given.health), gauges: given.gauges?.filter(onScreen), how: given.how && filled.goal.how, about }, filled.told);
    if (!running && this.unlearned(session, filled, facts, before)) return { performed: false, learnFirst: LEARN_FIRST };
    let { how, target = [], avoid = [], me, fire = filled.goal.how === 'keys' && !filled.goal.fireWith ? 'none' : 'tap', fireWith = 'LButton', keys = {}, health, area, targetsFrom, runs, actions, abilities, moving, gauges, prefer, seen, stay, first, begin, beat, seconds, idleSeconds, rounds } = filled.goal;
    // What to go for and the own figure are found by what moves, unless they are told. Every key that does something is an action then.
    if (how !== 'keys' || runs || !actions?.length) actions = undefined;
    else { if (!me) { me = { atX: 500, atY: 500 }; moving = true; } fire = 'none'; }
    if (runs && how === 'keys') {
      // What stands in the way is seen without anybody saying what it looks like.
      [target, avoid] = [[], []];
      me ??= { atX: 500, atY: 720 };
    } else runs = undefined;
    if (begin?.some(({ press, click }) => !press === !click)) throw new Error('Each step of begin needs either press or click. Nothing was performed.');
    this.playedAt = Date.now(); this.playedIn = facts.place; session.gameWindow = frame.foreground;
    this.thingsOf({ target, avoid, me });
    const { goal: sifted, notes } = await this.knownThings(session, frame.foreground, { how, target, avoid, me, runs, actions, moving }, this.seenColor(session, frame.id), signal);
    ({ target, avoid, me } = sifted);
    notes.push(...filled.notes);
    if (how !== 'camera' && !runs && !actions && (!target.length && !avoid.length || how === 'keys' && !me)) moving = true;
    if (!runs && namesIn(this.thingsOf({ target, me })).length) moving = true;
    const goal = { how, target, avoid, me, fire, fireWith, keys, health, area, targetsFrom, runs, actions, abilities, moving, gauges, prefer, ...(filled.goal.approach && { approach: true }), ...(how === 'keys' && { seen, stay }) }, targets = this.thingsOf(goal);
    // Turning around without knowing what to look for finds nothing. Everywhere else it sees what moves.
    if (how === 'camera' && !target.length) throw new Error('Give target, what to go for in this view: the color of an opponent, or a name from learn_object. To only move through the level, use walk. Nothing was performed.');
    const levels = gaugesOf(gauges), acts = actions && { ...stepsFrom(actions, keys, keyFor), gauges: [...(health ? [{ ...health, better: 1 }] : []), ...levels] };
    const { kit, left } = abilities?.length ? kitOf(abilities, keys, keyFor, whenOf) : { kit: null, left: [] };
    if (left.length) notes.push('There is no room for ' + left.join(', ') + ', so it plays without them. Name the most useful ones first.');
    const used = [...Object.values(keys), ...(acts?.buttons ?? []), ...(kit?.buttons ?? []), ...(fire !== 'none' && !isButton(fireWith) ? [[fireWith]] : [])].filter((list) => !list.some(isButton));
    if (used.flat().some((key) => NO_GAME_KEY.includes(key))) throw new Error('A game cannot use the Windows, Alt, or Delete key here. Nothing was performed.');
    for (const list of used) if (!await this.guard(session, frame, { type: 'press', keys: list }, signal)) return { performed: false, declined: true, reason: 'User declined. Do not retry the same action.' };
    const { quick, ...moves } = keys, whole = { x: 0, y: 0, toX: 1000, toY: 1000 };
    // Everything that takes time comes before the round begins.
    const known = targets.filter(({ object }) => object), going = this.playing(session);
    const place = (area?.of && known.length ? onDisplay(area, going?.learned?.inside ?? (await this.learning?.windowOf(frame.foreground).catch(() => null))?.area, frame.bounds) : area?.of ? null : area) ?? whole;
    const finish = known.length ? await this.watchObjects(session, frame, known.map((one) => Object.assign(one, place)), signal) : null;
    const steps = begin?.map(({ press, click }) => press ? { do: 'press', keys: press } : { do: 'click', target: click });
    let play, front = null, window;
    const see = async () => {
      front = this.setups ? await this.native.request('state', { display: this.display }).catch(() => null) : null;
      window = front?.foreground === frame.foreground ? await this.learning?.windowOf(front.foreground).catch(() => null) : null;
    };
    try {
      // What only looks comes first, so that the break is short.
      await see();
      if (going) { await going.stop('another goal took over'); session.playing = null; }
      if (steps) {
        const begun = await this.plan.run(session, steps, signal);
        this.require(session, signal);
        if (begun.declined) { await finish?.(); return { performed: false, declined: true, reason: 'User declined. Do not retry the same action.' }; }
        if (begun.stopped) throw new Error('The round was not begun, and nothing plays. Done: ' + (begun.completed.join(', ') || 'nothing') + '. ' + begun.stopped);
      } else if (first) {
        const { action, control } = await this.aim({ type: 'click', button: 'left', count: 1, ...first }, frame);
        // The learner follows it like every other input of the AI.
        const click = () => this.input(session, frame, { ...action, control, said: first.name ?? '', starts: true }, signal, 0);
        const clicked = await click().catch(async (error) => {
          // Something was in front for a moment, such as a notification. Nothing was sent, so once more is safe when the game is back.
          if (!/focused window changed.*Nothing was sent/i.test(error.message)) throw error;
          await this.returnTo(session, frame, signal);
          await delay(300, undefined, { signal: session.abort.signal });
          if ((await this.native.request('state', { display: this.display })).foreground !== frame.foreground) throw error;
          return click();
        });
        if (!clicked) { await finish?.(); return { performed: false, declined: true, reason: 'User declined. Do not retry the same action.' }; }
      }
      if (!going || steps || first) await this.beginWaiting(session, frame, signal, window);
      // The menu shows the pointer, and the game behind it may hide it. Then the mouse turns the view.
      if ((steps || first) && how === 'cursor' && !given.how && !given.area && target.length && await this.native.request('pointer').then((now) => now?.shown === false, () => false)) {
        await finish?.();
        return this.playNow(session, frame, { ...given, how: 'camera', first: undefined, begin: undefined, ...(named && { game: named }), ...(amounts && { amounts }) }, signal, before);
      }
      const old = before ?? (front?.foreground === frame.foreground && facts.latest?.how === how ? this.setups?.of(this.gameFront(session, front))[0] : null), back = await this.placesAgain(old, frame, false);
      if (back?.usable.health && !health) { goal.health = health = back.usable.health; acts?.gauges.unshift({ ...health, better: 1 }); }
      if (back?.usable.gauges && !gauges) { goal.gauges = gauges = back.usable.gauges; levels.push(...gaugesOf(gauges)); acts?.gauges.push(...levels); }
      if (back?.usable.area && before && !area) goal.area = area = back.usable.area;
      const learner = front?.foreground === frame.foreground ? await this.learning?.begin(front, goal, window).catch(() => null) ?? null : null;
      if (learner) Object.assign(learner, { session, actionKeys: [...(acts?.buttons ?? []), ...(kit?.buttons ?? [])].flat().filter((key) => !isButton(key)) });
      // What was used in the middle of a round, or begins with a key, also works in the middle of the next one.
      const midway = steps && (going || steps[0].do === 'press') ? steps : learner?.saved.midway;
      if (learner && beat && midway && !rounds) Object.assign(learner, { midway, reach: new Reach(beat, learner.saved.clock) });
      // What was found out a moment ago is still right when the same game is played on in the same way.
      const found = going?.window === frame.foreground && going.setup?.how === how ? going.known : null;
      const request = {
        ...(found?.view && { view: found.view }), ...(found?.jump && { jump: found.jump }), ...(before?.view && { view: before.view }), ...(before?.jump && { jump: before.jump }), ...learner?.known(),
        display: this.display, bounds: frame.bounds, foreground: frame.foreground, generation: session.generation, protectedWindows: this.protectedWindows?.() ?? [], ...pictureOf(frame),
        duration: (seconds ?? 0) * 1000, idle: (idleSeconds ?? (seconds ? 0 : 12)) * 1000, cooldownMs: 90, how, fire, ...(runs && { runs }), ...(acts && { actions: acts }), ...((prefer === 'closest' || goal.approach) && { style: { ...(prefer === 'closest' && { closest: 1 }), ...(goal.approach && { close: 0.4 }) } }), ...(area && { area }), ...(targetsFrom && { targetsFrom }), ...(health && { health }), ...(kit && { abilities: kit }), ...(moving && { moving: true }), ...(how === 'keys' && !runs && { ...(seen && { side: seen === 'side' }), ...(stay && { stay }) }), ...(levels.length && !acts && { gauges: levels }), ...moves, ...(quick && { act: quick }),
        targets: this.toLookFor(goal, targets, pictureOf(frame).picture, running?.window === frame.foreground ? running : null),
        ...(fire !== 'none' && (isButton(fireWith) ? { button: { LButton: 'left', RButton: 'right', MButton: 'middle' }[fireWith] } : { fireKeys: [fireWith] })),
      };
      const halt = new AbortController(), stops = AbortSignal.any([halt.signal, session.abort.signal]);
      // The rounds need the play, and the play needs its rounds.
      const limits = { until: seconds ? Date.now() + seconds * 1000 : Infinity, rounds };
      const run = Promise.resolve().then(() => this.playRounds({ session, frame, request, play, learner, first, limits, signal: stops }));
      play = session.playing = new Playing({ native: this.native, allowed: new Set(), run, goal: { how, fire, runs, actions, moving, abilities },
        words: () => this.gameWords(play) });
      if (learner) { learner.never = facts.never; learner.says = (words) => play.news.push(words); if (amounts) learner.name(amounts); }
      else if (amounts) notes.push(NO_NUMBERS);
      Object.assign(play, { finish, halt, learner, limits, request, first, setup: goal, never: facts.never, window: frame.foreground, count: 0, asked: { seconds, idleSeconds, rounds, beat } });
      const tellKeys = (list) => this.noteKeys(facts.front, play, list);
      if (learner) learner.tellKeys = tellKeys;
      play.done.then((result) => { tellKeys(result.keysDo); learner?.planned?.(wayOf(play.setup)); }).catch((error) => this.emit('problem', error.message));
      this.pickUp(session, frame, play);
      this.nameTags(session, play, targets);
      if (old?.old) this.barsLater(play, old, frame).catch(() => {});
      if (how === 'keys') play.keepsLooking(session.abort.signal).catch(() => {});
      play.done.then((result) => { this.playedAt = Date.now(); this.playedIn = facts.place; session.gameWindow = frame.foreground; if (front?.foreground === frame.foreground) this.setups?.note(this.gameFront(session, front), session.request, play.setup, result, play.learned ?? {}); }).catch((error) => this.emit('problem', error.message));
    } catch (error) { await finish?.(); throw error; }
    play.done.then((result) => { if (this.session === session) { session.log?.push(playSummary({ ...result, runs: !!play.setup?.runs })); this.update(); } }).catch((error) => this.emit('problem', error.message));
    // A remark of the user does not wait for these seconds, and the play does not end for it.
    const { state, wrong } = await play.proof(AbortSignal.any([session.abort.signal, ...(signal ? [signal] : [])]));
    this.require(session, signal);
    // What did not help in this game before is no new idea.
    const tried = play.learner?.triedBefore?.(2), combine = play.learner && combinesNothing(goal, play.learner.saved);
    if (combine) play.learner.saved.askedMoves = true;
    const leftOut = { ...(combine && { advice: COMBINE }), ...(notes.length && { leftOut: notes.join(' ') }), ...(tried && { tried }) };
    if (play.result) {
      session.playing = null;
      return { ...this.endedPlay(play), ...leftOut };
    }
    return { performed: !!state, playing: true, ...state, ...play.learns(), ...leftOut, ...(!state ? { warning: 'The player has not reported any screen checks yet. Observe before saying what happened.' } : wrong && { warning: wrong + ' It still plays. Call play with only what has to change.' }) };
  }

  // Places that were kept before anybody noted the window count only after a look at the game. counts: the round goes on, so what is not there is missing.
  async placesAgain(setup, frame, counts) {
    const places = this.setups?.toSettle(setup);
    if (!places) return null;
    const seen = await this.native.request('barsAgain', { display: this.display, foreground: frame.foreground, places }).catch(() => null);
    return seen?.inside && Array.isArray(seen.places) ? this.setups.settle(setup, seen, frame.bounds, counts) : null;
  }

  // Picks up what the game offers on the way, beside the play and without the AI. What it learned is kept for the game.
  pickUp(session, frame, play) {
    const { learner } = play, known = new Map();
    const may = async (key) => {
      const pressed = windowsKey(key);
      if (!pressed || NO_GAME_KEY.includes(pressed) || pressed === 'Escape' || isButton(pressed) && play.setup.how !== 'camera' || !allowed(play.never)(key)) return false;
      if (!known.has(pressed)) known.set(pressed, isButton(pressed) || await this.guard(session, frame, { type: 'press', keys: [pressed] }));
      return known.get(pressed);
    };
    play.loot = new PickUps({ may, usual: () => play.usual, tell: (words) => play.news.push(words), wish: session.loot ?? null,
      ask: (fields) => this.native.request('playAround', fields),
      read: async () => { await play.reading; return (await this.wordsIn(play)).lines; },
      ...(learner?.saved && { saved: learner.saved.prompts ??= {}, save: () => learner.owner?.save?.() }) });
    play.loot.run(() => !!play.result || !!play.stopped || session.abort.signal.aborted).catch(() => {});
  }

  // The words in the window of a play, and when their picture was taken. Nobody else has to read at the same time.
  wordsIn(play) {
    const at = Date.now(), reading = this.native.request('view', { window: play.window, read: 'all', keep: null, send: null, places: true }).catch(() => undefined)
      .then((view) => { const lines = linesOf(view); return { at, lines: Array.isArray(lines) ? placesOf(lines) : null }; }).then((read) => read.lines ? play.lastRead = read : read).finally(() => { if (play.reading === reading) play.reading = null; });
    return play.reading = reading;
  }

  // The words in the window of a play as text. While names are looked for, they were read a moment ago, and reading takes time from the game.
  async gameWords(play) {
    const shared = play.tags?.running ? await play.reading ?? (Date.now() - play.lastRead?.at < 1200 ? play.lastRead : await this.wordsIn(play)) : null;
    return shared?.lines ? shared.lines.map(({ text }) => text).join('\n') : (await this.native.request('view', { window: play.window, read: 'some', keep: null, send: null })).text;
  }

  // Finds the figures that were given by the words over them, beside the play and without the AI.
  nameTags(session, play, things) {
    const names = namesIn(things);
    if (!names.length && !play.tags) return;
    play.tags ??= new NameTags({ tell: (words) => play.news.push(words), ask: (fields) => this.native.request('playAround', fields), read: () => play.reading ?? this.wordsIn(play) });
    play.tags.wants(names);
    play.tags.run(() => !!play.result || !!play.stopped || session.abort.signal.aborted).catch(() => {});
  }

  // A menu, a loading screen, or another window can hide the bars when a play begins. So they are looked for again while the round goes on, and only
  // a play in which they never showed counts as one without them.
  async barsLater(play, setup, frame) {
    for (let tries = 0, since = Date.now(); tries < BAR_LOOKS.length && setup.old && !play.result && !play.stopped;) {
      await play.wait(500);
      const state = play.result ? null : await this.native.request('playing').catch(() => null);
      if (!state || state.resting || !(state.fixedTarget || state.targetSeenPercent > 5) || state.sinceTargetSeconds > 1) { since = Date.now(); continue; }
      if (Date.now() - since < BAR_LOOKS[tries]) continue;
      const back = await this.placesAgain(setup, frame, tries === BAR_LOOKS.length - 1);
      // Something else is in front, so nobody has looked.
      if (!back) { since = Date.now(); continue; }
      tries++; since = Date.now();
      await this.useBars(play, back.usable);
      if (!back.missing) return;
      if (tries === BAR_LOOKS.length) play.news.push('A bar that was known from last time is not where it was. If the game shows one, give health or gauges again.');
    }
  }

  // Bars that were found while it plays. What the AI gave itself stays.
  async useBars(play, { health, gauges }) {
    const { setup, request } = play, fields = {}, levels = gaugesOf(gauges);
    if (health && !setup.health) { fields.health = request.health = health; request.actions?.gauges?.unshift({ ...health, better: 1 }); }
    if (gauges && !setup.gauges) { fields.gauges = levels; if (request.actions) request.actions.gauges?.push(...levels); else request.gauges = levels; }
    if (!Object.keys(fields).length) return;
    play.setup = { ...setup, ...(fields.health && { health }), ...(fields.gauges && { gauges }) };
    await this.native.request('playStyle', { display: this.display, bounds: request.bounds, ...fields }).catch(() => {});
  }

  // The window has another size now, so the play ended. Most of it grows with the window, and is right again when the play begins anew. Bars often stay as large as
  // they were or go to another corner. So they are only used again where they really are, and the others are looked for while it plays.
  async fitAgain(play, frame) {
    const { setup, request } = play, { health, gauges } = setup, one = { play: {}, old: { ...(health && { health }), ...(gauges?.length && { gauges }) } };
    if (!Object.keys(one.old).length) return;
    const back = await this.placesAgain(one, frame, false);
    // Something else is in front, so nobody has looked.
    if (!back) return;
    const { health: _, gauges: __, ...rest } = setup;
    play.setup = rest;
    delete request.health;
    if (request.actions) request.actions = { ...request.actions, gauges: [] }; else delete request.gauges;
    await this.useBars(play, back.usable);
    if (back.missing) this.barsLater(play, one, frame).catch(() => {});
  }

  // The lines that stand in the window of a game, and where its inside is right now. It can have been moved, or have got another size, since the play began.
  async linesIn(window, read) {
    const seen = await this.native.request('view', { window: window.handle, read, keep: null, send: null, places: true });
    if (seen?.inside?.width > 0 && seen.inside.height > 0) window.inside = seen.inside;
    return linesOf(seen);
  }

  // “Click to begin” is still there, so nothing has begun. Turning the view around now would only lose the place where everything comes up.
  async beginWaiting(session, frame, signal, window) {
    for (let tries = 0; window?.area && tries < 2; tries++) {
      const way = beginsWith(await this.linesIn(window, 'some').catch(() => []));
      this.require(session, signal);
      window.begun = window.inside;
      if (!way) return;
      const action = inputFor(way, window, frame);
      if (!action) return;
      try { await this.input(session, frame, action, signal, 0); }
      catch (error) { if (COVERED.test(error.message)) return; throw error; }
      await delay(350, undefined, { signal: session.abort.signal });
    }
  }

  // Round after round, for as long as the user wants. Without learning, or when one round was asked for, it is one.
  // request and limits can change while it plays.
  async playRounds({ session, frame, request, play, learner, first, limits, signal }) {
    let result, early = 0, inRow = 0;
    try {
      for (;;) {
        // It can be stopped while the next round is being begun.
        if (play.stopped || signal.aborted) { result ??= { seconds: 0, ended: play.stopped || 'the task ended' }; break; }
        const { rounds } = limits, by = learner?.who(rounds === 1) ?? 'goal';
        // After three short rounds, one is played to its end. Otherwise a goal that is too high would never let any round finish.
        if (learner) learner.whole = inRow >= 3;
        play.again();
        play.by = by;
        // A little after the round has begun. What was learned plays without counting targets, and others may see theirs only now and then.
        if (learner && !play.usual) { const counts = by !== 'learned'; delay(2500 / (learner.owner?.clock ?? 1), undefined, { signal, ref: false }).then(() => play.sawUsual(counts)).catch(() => {}); }
        if (by === 'learned') {
          let mistake = '';

          result = await learner.play(session, signal, rounds === 1).catch((error) => {
            if (play.stopped || signal.aborted || session.abort.signal.aborted) throw error;
            // It cannot find its way for some reason, such as another size of the window. The other way to play goes on.
            learner.failed(error);
            mistake = error.message;
            return null;
          });
          if (!result) {
            result = { seconds: 0, over: true, ended: 'what was learned from the rounds before could not play (' + mistake.replace(/\.$/, '') + '), and no new round began' };
            if (await learner.goesOn() || await this.nextRound({ session, frame, play, learner, first, signal })) continue;
            break;
          }
        } else {
          learner?.begin();
          const begin = () => this.beginRound(session, play, () => ({ ...request, ...(learner && { style: { ...request.style, ...learner.style() } }), ...(limits.until < Infinity && { duration: Math.max(1000, limits.until - Date.now()) }), ...play.known }), signal);
          const keep = (played) => {
            if (played?.learned) { play.kept(played); this.keepPlaces(play, played); }
            // Who was picked at a place is known by color from here on. In the next round somebody else may stand there.
            const { colors } = played?.learned ?? {};
            if (colors && request.targets?.some(({ pick }) => pick)) request.targets = request.targets.map((one, i) => one.pick && colors[i] ? { color: colors[i], kind: one.kind, ...(one.tolerance !== undefined && { tolerance: one.tolerance }) } : one);
            // The view and the jumps need not be found out again in the next round.
            const { view, jump, wrong } = played?.learned ?? {};
            learner?.saw(played?.learned);
            // Nothing under a name means that it is not known any more.
            play.known = { ...play.known, ...Object.fromEntries((wrong ?? []).map((name) => [name, undefined])), ...(view && { view }), ...(jump && { jump }), ...learner?.known() };
          };
          let { ended, played } = await begin(), before = 0;
          // The round goes on in a window of another size. Somebody who pulls at it for long ends it.
          for (let sizes = 0; ended === OTHER_SIZE && sizes < 20 && !play.stopped && !signal.aborted && Date.now() < limits.until; sizes++) {
            before += played?.seconds ?? 0;
            keep(played);
            await this.fitAgain(play, frame);
            if (play.stopped || signal.aborted) break;
            ({ ended, played } = await begin());
          }
          result = { ...played, ...(before && { seconds: Math.round(((played?.seconds ?? 0) + before) * 10) / 10 }), ended };
          // A visit to a shop takes nothing from the time that the user gave.
          if (limits.until < Infinity && played?.awaySeconds > 0) limits.until += played.awaySeconds * 1000;
          keep(played);
          // The target was there in every round before, and after this button it is not: another level or challenge began. So that button was wrong.
          const elsewhere = play.begunBy && play.sawTarget && result.targetSeenPercent < 5 && result.seconds > 4 && !play.stopped;
          play.sawTarget ||= result.targetSeenPercent >= 40;
          if (elsewhere && learner) {
            learner.restarts.wrong(play.begunBy);
            learner.saved.restarts = learner.restarts.steps;
            if (JSON.stringify(learner.saved.restart) === JSON.stringify(play.begunBy)) delete learner.saved.restart;
            result.next = 'The button that began this round opened something else than the rounds before, so WormDive will not press it again. Look: if the same level or challenge was wanted, go back to it. If not, read what the screen says about this one, and give a target that fits it.';
          }
          result.over = !elsewhere && !play.stopped && /^(?:the round stopped|the screen says|nothing to go for)/.test(ended);
          await learner?.end(result.over, play.outcome);
        }
        play.count++;
        // Only known words are kept, because names and chats can stand there too.
        if (learner?.saved && play.usual) learner.saved.always = [...play.usual].filter((line) => whatItSays(line)).slice(0, 40);
        if (!learner?.behind) inRow = 0;
        if (learner?.behind && !result.over && !play.stopped && !signal.aborted && Date.now() < limits.until) {
          const begun = await this.plan.run(session, learner.midway.map((step) => ({ ...step })), signal).catch((error) => ({ stopped: error.message }));
          if (play.stopped || signal.aborted) break;
          if (!begun.stopped) { learner.saved.midway = learner.midway; early++; inRow++; continue; }
          delete learner.saved.midway;
          result.next = 'WormDive ended this round and could not restart it: ' + begun.stopped + ' Restart it with play and begin.';
          break;
        }
        if (!learner || play.stopped || signal.aborted || !result.over || limits.rounds && play.count >= limits.rounds || Date.now() >= limits.until) break;
        learner.teach();
        if (!await this.nextRound({ session, frame, play, learner, first, signal })) {
          if (!play.stopped && !signal.aborted && learner.unsure) result.next = 'WormDive has not seen what always stands on this screen, so it cannot tell whether the round is over, and pressed nothing. Look. If it is over, begin the next round with play and first or begin. If not, give a better target.';
          else if (!play.stopped && !signal.aborted && learner.lost) result.next = 'WormDive does not know how the next round begins here. Unless a pause is on, begin it once, and call play again right away. It remembers how, and does it alone from then on.';
          break;
        }
      }
    } finally { await learner?.close(); }
    const { over: _, ...rest } = result, told = learner?.told(), learning = learner?.fact?.();
    return { ...rest, ...(learning && { learning }), ...(play.stopped && { ended: play.stopped }), ...(play.count > 1 && { rounds: play.count }), ...(early && { restartedEarly: early }), ...(told && { gotBetter: told.text }) };
  }

  // Sends a round to the helper. A remark of the user, a hand on the mouse, and the bar of WormDive in front only hold it up: a round that plays
  // rests then too, so one that is about to begin must not end after no seconds at all because of them.
  async beginRound(session, play, request, signal) {
    for (let tries = 0; ; tries++) {
      this.require(session, signal);
      const { generation } = session, asked = request();
      try { return await this.native.request('playFor', { ...asked, generation }); }
      catch (error) {
        if (play.stopped || signal.aborted || tries >= 20) throw error;
        // The task went on under a new number in between.
        if (/control was stopped/.test(error.message) && session.generation !== generation) continue;
        if (/Paused for user input/.test(error.message)) { await this.waitForUser(session, signal); continue; }
        if (!/focused window changed/.test(error.message) || !await this.inFrontAgain(asked.foreground, signal)) throw error;
      }
    }
  }

  // Whether a window comes back in front. The bar of WormDive is there as long as the user writes, and others only pass by.
  async inFrontAgain(handle, signal) {
    for (let others = 0; others < 4000;) {
      const now = await this.native.request('state', { display: this.display }).catch(() => null);
      if (now?.foreground === handle) return true;
      if (!now?.own) others += 200;
      await delay(200, undefined, { signal });
    }
    return false;
  }

  // Begins the next round by itself. False when the screen does not clearly say that a round is over, or it does not begin.
  async nextRound({ session, frame, play, learner, first, signal }) {
    const { window, saved } = learner, { bounds } = frame, usual = play.usual ?? (saved.always && new Set(saved.always));
    // A “New game” that is always there would end a round that only had nothing to go for.
    learner.unsure = !usual;
    if (!usual) return false;
    // The first click was given for the screen as it was when the play began.
    const begun = window.begun ??= window.inside ?? window.area;
    const look = () => this.linesIn(window, 'all');
    const isOver = (lines) => { const said = whatItSays(lines.map(({ text }) => text).join('\n'), usual); return said?.kind === 'over' ? said : null; };
    const tried = new Map();
    for (let tries = 0; tries < 8 && !signal.aborted; tries++) {
      // The end often comes with a small show, and buttons take no clicks until it is over.
      await learner.wait(tries ? 1500 : 900);
      if (signal.aborted) return false;
      const lines = await look(), said = isOver(lines);
      // The words of the end can come later than the end.
      play.outcome ??= said?.outcome ?? null;
      if (!said && tries) return true;
      const inBegun = (one) => one && { x: Math.round((one.x * (bounds.width - 1) / 1000 + bounds.x - begun.x) * 1000 / begun.width), y: Math.round((one.y * (bounds.height - 1) / 1000 + bounds.y - begun.y) * 1000 / begun.height) };
      const start = inBegun(first), again = session.again?.foreground === frame.foreground && Date.now() - session.again.time < 30 * 60_000 ? inBegun(session.again) : null;
      // Where the screen itself does not say how, somebody may have shown it before.
      // The button with such a name that was pressed in this window before counts too: its word is not always found in the picture again.
      // A button that says what it does comes before a place without a word: that one may belong to “Next” here, and another game or challenge would begin.
      const over = said && !said.menu, ways = [learner.restarts.for(lines, true), ...(over ? [restartIn(lines), again && { click: again }] : []), learner.restarts.for(lines), ...(over ? [saved.restart, start && { click: start }] : [])].filter((one) => one && !refused(lines, one));
      const way = ways.find((one) => (tried.get(JSON.stringify(one)) ?? 0) < 2);
      if (!way) return this.shownRound({ session, learner, look, isOver, signal });
      tried.set(JSON.stringify(way), (tried.get(JSON.stringify(way)) ?? 0) + 1);
      const action = inputFor(way, window, frame);
      if (!action) continue;
      try { if (!await this.input(session, frame, action, signal, 0)) return false; }
      // Something lies over the button. A click would go to that, so it waits for the next look.
      catch (error) { if (COVERED.test(error.message)) continue; throw error; }
      // Twice without the words of the end, because they can be gone for a moment between two screens. The round may run already.
      for (let clear = 0, until = Date.now() + 900 / learner.owner.clock; !signal.aborted; await learner.wait(150)) {
        clear = isOver(await look()) ? 0 : clear + 1;
        if (clear > 1) { if (!said?.menu) saved.restart = way; play.begunBy = way; return true; }
        if (!clear && Date.now() >= until) break;
      }
    }
    return false;
  }

  // Nobody knows how the next round begins. Many games do it by themselves after a while, and the user may begin it. Both are waited for, and what
  // the user presses is remembered. False when nothing happens, and then the AI is asked.
  async shownRound({ session, learner, look, isOver, signal }) {
    const { window, owner } = learner, view = owner.games?.shapeFor(window, session), keys = [...new Set([...learner.keyNames(), 'E', 'F', 'R', 'Escape'])].filter((key) => KEYS.has(key)).slice(0, 32), steps = [];
    let lines = await look(), held = [], clicked = false, before = null, moved = 0, since = 0, until = Date.now() + 8000 / owner.clock;
    const most = Date.now() + 60_000 / owner.clock;
    for (let turn = 1; !signal.aborted && Date.now() < Math.min(most, until); turn++) {
      const seen = view && await this.native.request('glance', { ...view.fields, keys, clicks: true }).catch(() => null);
      if (seen) {
        const grid = Buffer.from(seen.grid, 'base64'), fresh = (seen.held ?? []).filter((key) => !held.includes(key));
        if (isMoving(before, grid)) moved++;
        before = grid;
        for (const way of [...fresh.map((key) => ({ keys: [key] })), ...(seen.click && !clicked ? [{ click: withinInside(seen.click, window) }] : [])]) {
          if (since < 2) steps.push(learner.restarts.step(lines, way));
          // Somebody is at it, so there is more time.
          until = Date.now() + 15_000 / owner.clock;
        }
        held = seen.held ?? []; clicked = !!seen.click;
      }
      if (turn % 10 === 0) {
        const now = await look();
        // Twice without words of an end, and something moves: it goes on.
        since = !isOver(now) && !paused(wordsIn(now)) && (!view || moved >= 3) ? since + 1 : 0;
        moved = 0;
        if (since >= 2) { learner.restarts.learn(steps.slice(-4)); learner.saved.restarts = learner.restarts.steps; owner.save(); return true; }
        if (!since) lines = now;
      }
      await learner.wait(80);
    }
    if (signal.aborted || paused(wordsIn(lines))) return false;
    learner.lost = true;
    owner.open(learner, lines);
    return false;
  }

  // The AI has given its answer, and what it started plays on. Resolves with the result when it is over, or earlier with playing and a warning
  // when something stays wrong.
  async played(session, signal) {
    const play = this.playing(session);
    if (!play) return null;
    this.status = 'Playing';
    this.update();
    const ends = AbortSignal.any([session.abort.signal, ...(signal ? [signal] : [])]);
    const waits = new AbortController(), over = play.wait(2 ** 31 - 1, AbortSignal.any([ends, waits.signal]));
    let result;
    try { result = await Promise.race([over, play.guard(ends).catch(() => null).then((wrong) => wrong ?? play.done)]); }
    finally { waits.abort(); }
    if (session.playing === play && !result.playing) session.playing = null;
    return result;
  }

  async focusWindow(session, target, signal) {
    const generation = session.generation;
    const check = async () => {
      this.require(session, signal);
      await this.native.request('checkWindow', {
        display: this.display, window: target.handle, process: target.process, generation,
      });
      this.require(session, signal);
    };
    const activate = () => this.native.request('activate', { window: target.handle, generation });
    await this.activateWindow(target, check, activate);
    session.focusedWindow = target.handle;
    session.focusedProcess = target.process;
    if (this.displays.length < 2) return;
    const now = await this.native.request('state', { display: this.display }).catch(() => null);
    await this.followDisplay(session, now?.foreground === target.handle ? now.display : target.display);
  }

  // Types an exact color into the app's own window for it. Without an opener, that window is open already.
  async mixColor(session, frame, hex, opener, signal) {
    const { bounds } = frame, start = frame.foreground;
    let seen = { ...frame, controls: [] };
    // Windows hands input to the app in order, so what goes into one window needs no wait in between.
    const send = async (action, settle = 5) => { if (!await this.input(session, seen, action, signal, settle)) throw new Error('The user declined.'); };
    const click = (control) => send({
      type: 'click', count: 1, named: true, control,
      x: (control.x + control.width / 2 - bounds.x) * 1000 / (bounds.width - 1), y: (control.y + control.height / 2 - bounds.y) * 1000 / (bounds.height - 1),
    });
    // The window takes a moment to go away, and the first click after it would be lost.
    const gone = async (limit = 0) => {
      for (const until = Date.now() + limit; ;) {
        const { foreground } = await this.native.request('state', { display: this.display });
        const away = opener ? foreground === start : foreground !== start;
        if (away || Date.now() >= until) return away;
        await delay(80, undefined, { signal: session.abort.signal });
      }
    };
    try {
      if (opener) await click(opener);
      let whole, parts = [];
      const found = () => whole || (parts.length === 3 && !parts.includes(undefined));
      // An app that is still busy with the last shape sometimes loses the click, so it is repeated while nothing has opened.
      let clicked = Date.now();
      for (const until = Date.now() + 4000; Date.now() < until && !found();) {
        await delay(50, undefined, { signal: session.abort.signal });
        seen = await this.native.request('controls', { display: this.display, text: false });
        ({ whole, parts } = colorFields(seen.controls));
        if (opener && !found() && Date.now() - clicked > 900 && await gone()) { seen = { ...frame, controls: [] }; await click(opener); clicked = Date.now(); }
      }
      if (!found()) throw new Error('It has no fields for exact colors.');
      const confirm = seen.controls.find(({ kind, name, hidden }) => kind === 'button' && !hidden && /^ok$/i.test(name));
      if (!confirm) throw new Error('It has no OK button.');
      const values = parts.includes(undefined) ? [[whole, '#' + hex]] : parts.map((part, index) => [part, String(parseInt(hex.slice(index * 2, index * 2 + 2), 16))]);
      for (const [field, text] of values) {
        await click(field);
        await send({ type: 'press', keys: ['ControlKey', 'A'] });
        await send({ type: 'type', text });
      }
      await click(confirm);
      if (!await gone(3000)) throw new Error('The window for colors stayed open.');
      await delay(200, undefined, { signal: session.abort.signal });
      return true;
    } catch (error) {
      this.require(session, signal);
      if (opener && !await gone()) await send({ type: 'press', keys: ['Escape'] }).catch(() => {});
      if (opener) await gone(1000);
      throw error;
    }
  }

  // Text becomes shapes made of its letters, so any paint program can show it in any font.
  async lettering({ text, font, bold, italic, underline, strike, points, box: place, color, toColor }, signal, dots = 1) {
    const outline = (words) => this.native.request('letters', { text: words, bold: !!bold, italic: !!italic, underline: !!underline, strike: !!strike, ...(font && { font }) });
    const { path, found, name } = await outline(text);
    signal?.throwIfAborted();
    if (!path) throw new Error('The text has no letters that can be drawn.');
    const lines = flatten(path, 1), size = box(lines);
    // A size in points is meant exactly. The letters come at 200 pixels.
    const scale = points ? points * 96 / 72 / 200 / dots : Math.min((place.toX - place.x) / (size.right - size.left), (place.toY - place.y) / (size.bottom - size.top));
    if (!(scale > 0)) throw new Error('The box for the text is empty. toX and toY are its lower right corner.');
    const left = place.x + (place.toX - place.x - (size.right - size.left) * scale) / 2, top = place.y + (place.toY - place.y - (size.bottom - size.top) * scale) / 2;
    const put = (some, shift = 0) => some.map((line) => line.map(({ x, y }) => ({ x: left + (x + shift - size.left) * scale, y: top + (y - size.top) * scale })));
    const placed = put(lines), em = 200 * scale;
    if (toColor && !/[\r\n]/.test(text)) {
      // A gradient goes from letter to letter, in a few steps, because every color has to be mixed. Each part is written on its own.
      const letters = [...new Intl.Segmenter().segment(text)].filter(({ segment }) => segment.trim()), count = Math.min(6, letters.length), sized = {}, parts = [];
      for (let index = 0; index < count; index++) {
        const from = letters[Math.round(index * letters.length / count)].index, last = letters[Math.round((index + 1) * letters.length / count) - 1], end = last.index + last.segment.length;
        const [alone, upTo] = await Promise.all([outline(text.slice(from, end)), outline(text.slice(0, end))]);
        signal?.throwIfAborted();
        if (!alone.path || !upTo.path) continue;
        const own = flatten(alone.path, 1), shade = count > 1 ? blend(color, toColor, index / (count - 1)) : color;
        // Each outline is centered on its own middle, so its place is counted from the first letter.
        const before = box(flatten(upTo.path, 1)), there = put(own, before.right - before.left + size.left - box(own).right);
        parts.push({ text: text.slice(from, end), color: shade, lines: there, written: { name, sized, em, lead: box(own).top * scale, shapes: letterGroups(there).map((group) => ({ lines: group, color: shade, fill: true })) } });
      }
      return { found, parts };
    }
    const groups = letterGroups(placed, toColor ? 1 : 6);
    const steps = Math.min(6, groups.length) - 1, order = toColor ? groups.map((group) => box(group).left).toSorted((a, b) => a - b) : [];
    const shade = (group) => !toColor || steps < 1 ? color : blend(color, toColor, Math.round(order.indexOf(box(group).left) / (groups.length - 1) * steps) / steps);
    return { found, name, lines: placed, sized: {}, em, lead: size.top * scale, shapes: groups.map((group) => ({ lines: group, color: shade(group), fill: true })) };
  }

  // The shape tools and brushes of the app in front.
  ownTools(session, frame, signal, tools = {}) {
    const { bounds } = frame, place = ({ x, y }) => ({ x: x * 1000 / (bounds.width - 1), y: y * 1000 / (bounds.height - 1) });
    return new OwnTools({
      // An open menu is in front, but its entries are listed with those of the app.
      list: async () => {
        const [seen, { foreground, process }] = await Promise.all([this.native.request('controls', { display: this.display, text: false }), this.native.request('state', { display: this.display })]);
        return { ...seen, foreground, process };
      },
      front: async () => (await this.native.request('state', { display: this.display })).foreground,
      press: async (control, seen, spot = { x: control.x + control.width / 2, y: control.y + control.height / 2 }) => {
        // An open menu can be a window of its own.
        const where = { ...frame, foreground: seen.foreground ?? frame.foreground, process: seen.process ?? frame.process };
        if (!await this.input(session, where, { type: 'click', count: 1, named: true, control, ...place({ x: spot.x - bounds.x, y: spot.y - bounds.y }) }, signal, 120)) throw new Error('The user declined.');
      },
      escape: async (seen) => { await this.input(session, { ...frame, foreground: seen.foreground ?? frame.foreground, process: seen.process ?? frame.process }, { type: 'press', keys: ['Escape'] }, signal, 100); },
      wait: (ms) => delay(ms, undefined, { signal: session.abort.signal }),
      check: () => this.require(session, signal),
      brush: tools.brush, bucket: tools.bucket,
    });
  }

  // What the AI did not say about its picture, or said the wrong way round: where the canvas is, and how large its own scale is.
  async completed(session, frame, picture, signal) {
    const { bounds } = frame, told = [], whole = { ...picture, ...(picture.area && { area: sorted(picture.area) }), ...(picture.palette && { palette: sorted(picture.palette) }) };
    const tiny = ({ x, y, toX, toY }) => (toX - x) * (bounds.width - 1) < 20_000 || (toY - y) * (bounds.height - 1) < 20_000;
    if (!whole.area || tiny(whole.area)) {
      const part = await this.byHand.area(frame.foreground).catch(() => null), area = await findCanvas(this.native, this.display, bounds, part);
      this.require(session, signal);
      if (!area) throw new Error('No empty canvas was found. Give area, with toX and toY as its lower right corner. Nothing was drawn.');
      whole.area = area;
      told.push('The empty canvas was taken as area.');
    }
    if (!whole.width || !whole.height) {
      const scale = scaleOf(whole.shapes);
      if (!scale) throw new Error(reasons(checked(whole.shapes).wrong) + ' Nothing was drawn.');
      whole.width ??= scale.width;
      whole.height ??= scale.height;
      told.push('The drawing scale was taken as ' + whole.width + ' by ' + whole.height + ', as far as the shapes reach.');
    }
    return { picture: whole, told };
  }

  // Another window came in front of the picture by itself. Whether the drawing can go on once its own window is back.
  async frontAgain(session, frame, signal) {
    const state = () => this.native.request('state', { display: this.display });
    let now;
    // A hint or a closing menu goes away by itself.
    for (const until = Date.now() + 1500; ;) {
      now = await state();
      this.require(session, signal);
      if (now.foreground === frame.foreground) return true;
      if (Date.now() >= until) break;
      await delay(100, undefined, { signal: session.abort.signal });
    }
    const app = (await this.plan.allWindows()).find(({ handle }) => handle === frame.foreground)?.process;
    if (!app) return false;
    if (now.process !== app) return true;
    // A window of the app itself keeps the canvas from being used.
    await this.input(session, { ...frame, foreground: now.foreground }, { type: 'press', keys: ['Escape'] }, signal, 250).catch(() => this.require(session, signal));
    return (await state()).foreground === frame.foreground;
  }

  // part: it is only a part of the picture, so how much of it is done says nothing.
  async drawPicture(session, frame, { area, width, height, shapes: asked, palette, mixer, pencil, brush, bucket }, signal, part = false) {
    const { bounds } = frame;
    const across = bounds.width - 1, down = bounds.height - 1;
    const room = { x: area.x * across / 1000, y: area.y * down / 1000, width: (area.toX - area.x) * across / 1000, height: (area.toY - area.y) * down / 1000 };
    if (room.width < 20 || room.height < 20) throw new Error('The drawing area is too small. toX and toY are its lower right corner.');
    // The picture keeps its shape and sits in the middle of the area.
    const scale = Math.min(room.width / width, room.height / height);
    const left = room.x + (room.width - width * scale) / 2, top = room.y + (room.height - height * scale) / 2;
    // What is wrong with one shape does not keep the others from being drawn.
    const shapes = [], missing = new Set(), { good, wrong, mended } = checked(asked);
    const leave = ({ number }, why) => { if (!wrong.some((one) => one.number === number)) wrong.push({ number, why: why.replace(/\.$/, '') }); };
    const refuse = () => { throw new Error(reasons(wrong.sort((a, b) => a.number - b.number)) + ' Nothing was drawn.'); };
    for (const shape of good) {
      if (!shape.text) {
        shapes.push(shape);
        continue;
      }
      const written = await this.lettering(shape, signal, scale).catch((error) => { this.require(session, signal); leave(shape, error.message); });
      if (!written) continue;
      if (shape.font && !written.found) missing.add(shape.font);
      // The app's own text tool comes first. The outlines of the letters are for apps without one, and for several lines.
      if (written.parts) shapes.push(...written.parts.map((part) => ({ ...shape, fill: true, ...part })));
      else if (/[\r\n]/.test(shape.text)) shapes.push(...written.shapes.map((part) => ({ ...part, color: part.color ?? shape.color, number: shape.number })));
      else shapes.push({ ...shape, fill: true, written, lines: written.lines });
    }
    if (!shapes.length) refuse();
    const trace = ({ path, lines: ready }) => (ready ?? flatten(path, scale)).map((line) => line.map(({ x, y }) => ({
      x: Math.max(room.x, Math.min(room.x + room.width, left + x * scale)), y: Math.max(room.y, Math.min(room.y + room.height, top + y * scale)),
    })));
    // The color and tool buttons stay where they are, so they are looked up once.
    const { controls } = await this.native.request('controls', { display: this.display, text: false });
    this.require(session, signal);
    const buttons = controls.filter(({ kind, hidden, elsewhere }) => kind !== 'document' && !hidden && !elsewhere);
    // A name that was forgotten or is not on the screen is looked up by the usual names.
    const usual = toolsIn(buttons), named = (name) => (name && rank(name, buttons)[0]?.item) || null;
    const tools = { pencil: named(pencil) ?? usual.pencil, brush: named(brush) ?? usual.brush, bucket: named(bucket) ?? usual.bucket };
    if ((pencil || brush) && !tools.pencil && !tools.brush) throw new Error('No visible button matches “' + (pencil ?? brush) + '”. Use read_controls for the names. Nothing was drawn.');
    // After filling, the pencil has to be picked again.
    if (!tools.pencil) tools.bucket = null;
    let opener = mixer ? named(mixer) ?? usual.mixer : null, searched = null;
    const squares = ({ x, y, width, height }) => this.native.request('swatches', { display: this.display, x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) });
    const swatches = async () => searched?.length ? searched : palette ? squares({ x: palette.x * across / 1000, y: palette.y * down / 1000, width: (palette.toX - palette.x) * across / 1000, height: (palette.toY - palette.y) * down / 1000 }) : [];
    // Without color boxes where the AI said, or without any word about them, they are looked for around the canvas.
    const search = async () => {
      if (searched) return;
      const area = await this.byHand.area(frame.foreground).catch(() => null);
      // Without the place of the window, its buttons say where it is.
      const lefts = [...buttons.map(({ x }) => x - bounds.x), room.x], tops = [...buttons.map(({ y }) => y - bounds.y), room.y];
      const part = area ? { x: area.x - bounds.x, y: area.y - bounds.y, width: area.width, height: area.height } : {
        x: Math.min(...lefts), y: Math.min(...tops), width: Math.max(...buttons.map(({ x, width }) => x + width - bounds.x), room.x + room.width) - Math.min(...lefts),
        height: Math.max(...buttons.map(({ y, height }) => y + height - bounds.y), room.y + room.height) - Math.min(...tops),
      };
      const edge = { x: Math.max(0, part.x), y: Math.max(0, part.y) };
      searched = await findPalette(squares, room, { ...edge, width: Math.min(bounds.width, part.x + part.width) - edge.x, height: Math.min(bounds.height, part.y + part.height) - edge.y });
      this.require(session, signal);
    };
    const boxes = await swatches();
    for (const shape of shapes) if (shape.color && !hexOf(shape.color) && !colorControl(shape.color, [...buttons, ...boxes])) shape.color = colorFor(shape.color);
    const offered = ({ color }) => !color || opener && hexOf(color) || colorControl(color, [...buttons, ...boxes]);
    if (!shapes.every(offered) && !(opener ??= usual.mixer)) {
      // An app that has just opened may not have listed everything yet.
      const again = await this.native.request('controls', { display: this.display, text: false });
      this.require(session, signal);
      buttons.splice(0, buttons.length, ...again.controls.filter(({ kind, hidden, elsewhere }) => kind !== 'document' && !hidden && !elsewhere));
      opener = toolsIn(buttons).mixer;
    }
    if (!shapes.every(offered)) { await search(); boxes.push(...searched); }
    for (const shape of shapes) if (!offered(shape)) leave(shape, 'no color matches “' + shape.color + '”. Use #rrggbb, and set palette to where the color boxes are on the screen');
    shapes.splice(0, shapes.length, ...shapes.filter(offered));
    if (!shapes.length) refuse();
    const pictures = shapes.map(trace);
    const place = ({ x, y }) => ({ x: x * 1000 / across, y: y * 1000 / down });
    const act = async (action, settle = 30) => {
      if (!await this.input(session, frame, action, signal, settle)) throw new Error('The user declined.');
      drawn.changes += action.strokes?.length ?? (action.control?.name === 'canvas' ? 1 : 0);
    };
    const press = (control) => act({
      type: 'click', count: 1, named: true, control,
      ...place({ x: control.x + control.width / 2 - bounds.x, y: control.y + control.height / 2 - bounds.y }),
      // A tool or color that is not picked yet would ruin the next stroke.
    }, 150);
    const stroke = async (lines) => {
      const strokes = lines.map((line) => line.map(place));
      // Short calls keep Stop and "hold on" quick.
      for (let index = 0; index < strokes.length; index += 12) await act({ type: 'draw', pace: 9, strokes: strokes.slice(index, index + 12), ...strokes[index][0] });
    };
    // What the area looked like before, so the whole picture can be taken back.
    const grid = Array.from({ length: 6000 }, (_, index) => ({ x: Math.round(room.x + room.width * (index % 100 + 0.5) / 100), y: Math.round(room.y + room.height * (Math.floor(index / 100) + 0.5) / 60) }));
    // Thin outlines can lie between those places.
    const edges = pictures.flat(2);
    for (let index = 0; index < edges.length; index += Math.max(1, Math.ceil(edges.length / 3000))) grid.push({ x: Math.round(edges[index].x), y: Math.round(edges[index].y) });
    const drawn = { window: frame.foreground, display: this.display, grid, before: await this.native.request('colors', { display: this.display, points: grid }), changes: 0 };
    this.picture = drawn;
    let color = null, shown = null, holding = null, mixes = 3, lost = 0;
    const mix = async (hex) => {
      const began = Date.now();
      try { return await this.mixColor(session, frame, hex, opener, signal); }
      catch (error) {
        // The user touching the PC says nothing about the app. The half-filled window goes, and the shape is done again.
        if (await this.plan.remaining({ do: 'wait' }, error, began)) {
          await this.plan.resume(session, null, signal);
          const now = await this.native.request('state', { display: this.display });
          const app = (await this.plan.allWindows()).find(({ handle }) => handle === frame.foreground)?.process;
          if (now.foreground !== frame.foreground && now.process === app)
            await this.input(session, { ...frame, foreground: now.foreground }, { type: 'press', keys: ['Escape'] }, signal, 250).catch(() => this.require(session, signal));
          throw error;
        }
        // The palette still has a color close to it.
        this.require(session, signal);
        mixes--;
        return false;
      }
    };
    const pick = async (wanted) => {
      const hex = hexOf(wanted), choices = [...buttons, ...await swatches()];
      const exact = hex && choices.find(({ name }) => name === '#' + hex);
      while (!exact && hex && opener && mixes) if (await mix(hex)) return '#' + hex;
      let control = exact || colorControl(wanted, choices);
      // The window for exact colors did not work, and no palette is known yet.
      if (!control) { await search(); control = colorControl(wanted, searched); }
      if (!control) throw Object.assign(new Error('No color matches “' + wanted + '”.'), { color: true });
      await press(control);
      return /^#[0-9a-f]{6}$/i.test(control.name) ? control.name.toLowerCase() : null;
    };
    const colorsAt = (points) => points.length ? this.native.request('colors', { display: this.display, points }) : [];
    // A menu or window that fades out still lies over the canvas for a moment.
    const calmColors = async (points) => {
      let last = await colorsAt(points);
      for (const until = Date.now() + 1200; points.length && Date.now() < until;) {
        await delay(70, undefined, { signal: session.abort.signal });
        const now = await colorsAt(points);
        if (now.every((shade, index) => shade === last[index])) break;
        last = now;
      }
      return last;
    };
    // Whether the last shape stayed inside its outline. If not, it is undone step by step.
    const contained = async (points, before) => {
      const spilled = async () => (await colorsAt(points)).some((shade, index) => shade !== before[index]);
      if (!await spilled()) return true;
      for (let undone = 0; undone < 40; undone++) {
        await act({ type: 'press', keys: ['ControlKey', 'Z'] }, 60);
        if (!await spilled()) return false;
      }
      throw new Error('The last shape spilled over the picture and could not be undone.');
    };
    // Paint stops at whatever was drawn before, so it is poured again wherever the shape still has another color.
    let off = false;
    // Keeps the places that have one color all around. All are looked up at once, because every look takes a moment.
    const plain = async (places) => {
      const found = await colorsAt(places.flatMap(({ x, y }) => [[0, 0], [-4, 0], [4, 0], [0, -4], [0, 4]].map(([right, down]) => ({ x: x + right, y: y + down }))));
      return places.filter((_, index) => found.slice(index * 5 + 1, index * 5 + 5).every((other) => near(other, found[index * 5], 12)));
    };
    const pour = async (spots, exact) => {
      await hold(tools.bucket);
      let left = spots, goal = null, refused = 0;
      // Beside the canvas nothing takes paint, however often it is poured.
      for (let pours = 0; left.length && pours < 25 && refused < 3; pours++) {
        // On the rim of an older shape paint hardly spreads, and waiting for it takes long. The brush covers those places afterwards.
        if (goal && tools.brush && !(left = await plain(left)).length) break;
        const [old] = await colorsAt([left[0]]);
        await act({ type: 'click', count: 1, named: true, control: { name: 'canvas', kind: 'document' }, ...place(left[0]) });
        // A large area takes the app a moment. Looking too early would take the old color for the new one.
        let now;
        for (const until = Date.now() + (old === goal || old === exact ? 60 : 600); ;) {
          await delay(40, undefined, { signal: session.abort.signal });
          now = await colorsAt(spots);
          if (now[spots.indexOf(left[0])] !== old || Date.now() >= until) break;
        }
        if (now[spots.indexOf(left[0])] === old && old !== goal && old !== exact) {
          // A thin old line can be missed by a pixel. Only a plain area that takes no paint is no canvas.
          if ((await plain([left[0]])).length) refused++;
          left = left.slice(1);
          continue;
        }
        refused = 0;
        goal ??= now[spots.indexOf(left[0])];
        const next = spots.filter((_, index) => now[index] !== goal);
        // A place that does not take the color must not be tried forever.
        left = next.filter((spot) => spot !== left[0]);
      }
      if (refused < 3) return goal;
      off = true;
      return null;
    };
    // The brush covers what the fill could not reach, and its soft rim hides the hard steps of pencil and fill.
    const smooth = async (shape, lines, color) => {
      await hold(tools.brush);
      if (color) {
        const missed = await this.native.request('unpainted', {
          display: this.display, color, rows: rows(shape, 1).map(({ y, from, to }) => ({ y: Math.round(y), from: Math.ceil(from), to: Math.floor(to) })),
        });
        const patches = shade(missed.map(({ y, from, to }) => ({ y, from, to: Math.max(to, from + 1) })), 4);
        if (patches.length) await stroke(patches);
      }
      await stroke(lines);
    };
    const hold = async (tool) => {
      if (!tool || holding === tool) return;
      // The brush button takes the brush that was used last, which may be a crayon by now.
      if (tool === tools.brush && own.brush) await own.plainBrush();
      else await press(tool);
      holding = tool;
    };
    const own = this.ownTools(session, frame, signal, tools);
    const near = (shade, goal, slack) => [1, 3, 5].every((at) => Math.abs(parseInt(shade.slice(at, at + 2), 16) - parseInt(goal.slice(at, at + 2), 16)) <= slack);
    // Draws with a shape tool of the app: exact curves and clean edges. False when the app has no such tool or drew something else, and then nothing is left of it.
    const stamp = async (lines, { names, from, to }, filled, wanted, exact) => {
      const tool = await own.shape(names);
      if (!tool) return false;
      holding = null;
      const solid = await own.fill(filled, names.includes('line'));
      if (filled && !solid && !exact) return false;
      const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
      const spots = exact ? [middle] : filled ? inside(lines).filter(({ room }) => room >= 2.5).slice(0, 60) : lines.flatMap((line) => line.filter((_, index) => index % Math.ceil(line.length / 40) === 0));
      if (!spots.length) return false;
      const outer = outside(lines, room, true);
      const watched = exact ? Array.from({ length: 400 }, (_, index) => ({ x: from.x + (to.x - from.x) * (index % 20 + 0.5) / 20, y: from.y + (to.y - from.y) * (Math.floor(index / 20) + 0.5) / 20 })) : spots;
      const all = [...outer, ...watched], before = await calmColors(all), goal = shown ?? (wanted && hexOf(wanted) ? '#' + hexOf(wanted) : null);
      const right = (now) => {
        if (outer.some((_, index) => now[index] !== before[index])) return false;
        const inner = now.slice(outer.length), old = before.slice(outer.length);
        const done = (shade, index) => goal ? near(shade, goal, shown ? 14 : 90) : shade !== old[index];
        if (exact) {
          // Its form is not known, but whatever changed has the color.
          const changed = inner.flatMap((shade, index) => shade === old[index] ? [] : [done(shade, index)]);
          return changed.length ? changed.filter(Boolean).length >= changed.length * (filled && !solid ? 0 : 0.75) : !!goal && inner.every(done);
        }
        // The middle of an outline can lie half a pixel beside the line.
        return inner.filter(done).length >= inner.length * (filled ? 1 : 0.7);
      };
      for (const [turn, button] of (filled && solid ? own.buttons() : ['left']).entries()) {
        if (turn) await own.shape(names);
        await act({ type: 'draw', button, strokes: [[from, to].map(place)], ...place(from) }, 60);
        // The shape stays movable until another tool is picked.
        holding = null;
        await hold(tools.pencil ?? tools.brush ?? tools.bucket);
        if (!holding) await own.shape(names);
        let now;
        for (const until = Date.now() + 400; ;) {
          now = await colorsAt(all);
          if (right(now) || Date.now() >= until) break;
          await delay(50, undefined, { signal: session.abort.signal });
        }
        if (right(now)) {
          if (filled && solid) own.worked(button);
          else if (filled) await pour([middle], goal);
          return true;
        }
        for (let undone = 0; undone < 5 && now.some((shade, index) => shade !== before[index]); undone++) {
          const last = now.join();
          await act({ type: 'press', keys: ['ControlKey', 'Z'] }, 80);
          // One step too many would take the shape before it too.
          for (const until = Date.now() + 600; ;) {
            now = await colorsAt(all);
            if (now.join() !== last || Date.now() >= until) break;
            await delay(40, undefined, { signal: session.abort.signal });
          }
        }
        if (now.some((shade, index) => shade !== before[index])) throw new Error('A shape came out wrong and could not be undone.');
      }
      return false;
    };
    // Writes with the text tool of the app, in its own font and size. False when the app has none that can be used, and then nothing is left of it.
    const write = async ({ text, points, written, ...wants }, lines, wanted) => {
      const want = box(lines), em = written.em * scale, wide = want.right - want.left, high = want.bottom - want.top;
      const from = { x: Math.max(room.x, want.left - 4), y: Math.max(room.y, want.top - written.lead * scale - 3) };
      // Room to the right and below, so that the text stays on one line.
      const to = { x: Math.min(room.x + room.width, want.right + Math.max(16, em * 0.6)), y: Math.min(room.y + room.height, from.y + Math.max(24, em * 1.7)) };
      if (to.x - from.x < wide + 8 || to.y - from.y < em * 1.25 || em < 8) return false;
      if (!await own.textTool()) return false;
      holding = null;
      const inner = { x: from.x + 3, y: from.y + 3, width: to.x - from.x - 6, height: to.y - from.y - 6 }, gap = Math.max(1, Math.sqrt(inner.width * inner.height / 8000));
      const grid = Array.from({ length: Math.floor(inner.height / gap) }, (_, row) => Array.from({ length: Math.floor(inner.width / gap) }, (_, column) => ({ x: Math.round(inner.x + column * gap), y: Math.round(inner.y + row * gap) }))).flat();
      const before = await calmColors(grid), goal = shown ?? (wanted && hexOf(wanted) ? '#' + hexOf(wanted) : null);
      const ink = async () => {
        for (const until = Date.now() + 600; ;) {
          const now = await colorsAt(grid), marks = grid.filter((_, index) => now[index] !== before[index] && (!goal || near(now[index], goal, 100)));
          if (marks.length > 3) return box([marks]);
          if (Date.now() >= until) return null;
          await delay(60, undefined, { signal: session.abort.signal });
        }
      };
      const keys = (...names) => act({ type: 'press', keys: names }, 60), type = (words) => act({ type: 'type', text: words }, 60), hands = { keys, type };
      const inside = () => act({ type: 'click', count: 1, named: true, control: { name: 'text', kind: 'field' }, ...place({ x: from.x + 8, y: from.y + Math.min(14, em / 2) }) }, 80);
      await act({ type: 'draw', strokes: [[from, to].map(place)], ...place(from) }, 150);
      const fields = await own.textFields();
      // Windows apps count in points. The result is measured, so another unit or a zoomed canvas is put right.
      // All parts of a text get the same size.
      let number = points ?? written.sized.number ?? Math.max(1, Math.round(em * 0.75)), good = false;
      if (fields.size && (!fields.font && !wants.font || await own.enter('font', written.name, hands)) && await own.enter('size', number, hands) && await own.styles(wants, await own.look(true), colorsAt)) {
        const clear = visibleControls(await own.look()).find(({ name }) => /^transparent(?: background)?$/i.test(name));
        if (clear) await press(clear);
        await inside();
        await type(text);
        let found = await ink();
        const ratio = found && wide / (found.right - found.left);
        if (found && !points && !written.sized.number && Math.abs(ratio - 1) > 0.1 && Math.abs(found.right - found.left - wide) > gap * 3 + 3 && ratio > 0.25 && ratio < 4) {
          number = Math.max(1, Math.round(number * ratio));
          await inside();
          await keys('ControlKey', 'A');
          await own.enter('size', number, hands);
          await inside();
          found = await ink();
        }
        // Text on two lines, or cut off, is much narrower than it should be.
        good = !!found && (points || found.right - found.left > wide * 0.75 - gap * 2 - 2) && found.bottom - found.top < Math.max(high * 1.8, em * 1.3);
      }
      if (good) {
        // Another tool puts the text into the picture.
        const other = tools.pencil ?? tools.brush ?? tools.bucket;
        if (other && await own.back(other)) { await press(other); holding = other; }
        else await own.textTool();
        if (await ink()) { written.sized.number = number; return true; }
      } else {
        await keys('Escape');
        await own.back(tools.pencil ?? tools.brush ?? tools.bucket);
      }
      own.absent.add('text');
      for (let undone = 0; undone < 5 && (await colorsAt(grid)).some((shade, index) => shade !== before[index]); undone++) await act({ type: 'press', keys: ['ControlKey', 'Z'] }, 250);
      if ((await calmColors(grid)).some((shade, index) => shade !== before[index])) throw new Error('The text came out wrong and could not be undone.');
      return false;
    };
    const absent = new Set();
    // Shapes that spilled when they were poured are filled with the brush or pencil instead.
    const careful = new Set(), freehand = new Set();
    for (let index = 0, tries = 0; index < shapes.length;) {
      const lines = pictures[index], began = Date.now();
      const wanted = shapes.slice(0, index + 1).findLast((shape) => shape.color)?.color ?? null;
      try {
        await this.waitForFollowUp(session, signal);
        this.status = 'Drawing' + (index && !part ? ', ' + Math.round(index / shapes.length * 100) + '%' : '');
        this.update();
        if (wanted && color !== wanted) { shown = await pick(wanted); color = wanted; }
        const { tool: asks, stamp: exact, size, fill, written } = shapes[index];
        if (written) {
          if (await write(shapes[index], lines, wanted)) { index++; continue; }
          const letters = written.shapes.map((part) => ({ ...part, color: part.color ?? wanted ?? undefined }));
          pictures.splice(index, 1, ...letters.map(trace));
          shapes.splice(index, 1, ...letters);
          continue;
        }
        if (exact) {
          const { left, right, top, bottom } = box(lines);
          if (!await stamp(lines, { names: [asks], from: { x: left, y: top }, to: { x: right, y: bottom } }, !!fill, wanted, true)) absent.add(asks);
          index++;
          continue;
        }
        if (asks) {
          holding = null;
          // Wide or grainy strokes may go beyond the outline, so nothing is checked.
          if (await own.pickBrush(asks, size)) {
            await stroke(fill ? shade(rows(lines, 6), 12) : lines);
            index++;
            continue;
          }
          absent.add(asks);
        }
        const form = !careful.has(index) && !freehand.has(index) && figure(lines, fill);
        if (form) {
          if (await stamp(lines, form, !!fill, wanted)) { index++; continue; }
          freehand.add(index);
        }
        const spots = shapes[index].fill ? inside(lines) : [];
        const outline = lines.map((line) => shapes[index].fill ? [...line, line[0]] : line);
        const pours = tools.bucket && !careful.has(index) && spots[0]?.room >= 4;
        const around = outside(lines, room, shapes[index].fill), before = await calmColors(around);
        if (pours || !tools.brush) {
          await hold(tools.pencil);
          await stroke(outline);
        }
        const poured = pours && await pour(spots.filter(({ room }) => room >= 2.5), wanted && '#' + hexOf(wanted));
        if (tools.brush) await hold(tools.brush);
        if (!pours && spots[0]?.room >= 1) {
          const gap = tools.brush ? 2 : tools.bucket ? 1 : 3;
          await stroke(shade(rows(lines, gap), gap * 2));
        }
        if (tools.brush) await smooth(lines, outline, poured);
        if (careful.has(index) || await contained(around, before)) index++;
        else {
          careful.add(index);
          color = holding = null;
        }
      } catch (error) {
        // Without its color, only this shape is left out.
        if (error.color) {
          this.require(session, signal);
          leave(shapes[index], error.message);
          shapes.splice(index, 1);
          pictures.splice(index, 1);
          if (!shapes.length) refuse();
          continue;
        }
        const problem = index + ' of ' + shapes.length + ' shapes are finished. ' + error.message;
        this.require(session, signal);
        const may = !this.layoutChangedDuring(began) && !error.declined, covered = /window changed|window came forward|other (?:app|window) is active/i.test(error.message);
        if (!may || !await this.plan.remaining({ do: 'wait' }, error, began) && !(covered && ++lost <= 3 && await this.frontAgain(session, frame, signal)) || ++tries > 20) throw new Error(problem);
        // The same shape is drawn again after a pause, with its color and tool picked again.
        await this.plan.resume(session, { handle: frame.foreground }, signal);
        color = holding = null;
      }
    }
    await own.restore().catch(() => this.require(session, signal));
    drawn.after = await calmColors(grid);
    const count = asked.length - wrong.length, notes = [
      wrong.length && 'Left out: ' + reasons(wrong.sort((a, b) => a.number - b.number)) + ' All others are drawn. If the picture needs them, send only these again, corrected, as shapes with a new frameId.',
      missing.size && 'Not installed, so another font was used: ' + [...missing].join(', '),
    ].filter(Boolean);
    session.log?.push('drew a picture of ' + count + ' shapes');
    return { performed: true, shapes: count, ...(wrong.length && { leftOut: wrong.length }), ...(mended.length && { mended }), ...(off && { warning: 'Some of the area did not take paint, so it probably reaches beyond the canvas. Look where the canvas ends.' }), ...(absent.size && { absent: [...absent], missing: 'The app has no usable tool named ' + [...absent].join(', ') + '. Shapes with a box were left out, so draw them as paths. Paths were drawn with the usual tool.' }), ...(notes.length && { note: notes.join(' ') }) };
  }

  // Takes back the last picture with all its parts. Null when something else was changed since.
  async undoPicture(session, frame, signal) {
    const earlier = this.picture?.earlier, whole = await this.undoPart(session, frame, signal);
    if (!earlier || whole !== 'undid the whole picture') return whole;
    this.picture = earlier;
    return await this.undoPicture(session, frame, signal) ?? 'undid the last part of the picture';
  }

  // Takes back everything that was drawn in one go, one step of the app at a time.
  async undoPart(session, frame, signal) {
    const { picture } = this;
    this.picture = null;
    if (!picture?.after || picture.window !== frame.foreground || picture.display !== this.display) return null;
    const look = () => this.native.request('colors', { display: this.display, points: picture.grid });
    // Some apps draw their own pointer, which covers a few places.
    const off = (now, wanted) => { const count = now.reduce((sum, color, index) => sum + (color !== wanted[index]), 0); return count > 3 ? count : 0; };
    let now = await look();
    if (off(now, picture.after) > picture.grid.length / 1000) return null;
    for (let step = 0, still = 0; step < picture.changes && still < 15 && off(now, picture.before); step++) {
      if (!await this.input(session, frame, { type: 'press', keys: ['ControlKey', 'Z'] }, signal, 45)) throw new Error('The user declined.');
      const next = await look();
      still = off(next, now) ? 0 : still + 1;
      now = next;
    }
    return off(now, picture.before) ? 'undid as much of the picture as the app remembers' : 'undid the whole picture';
  }

  // Its own dialogs and menus still count as the app that was focused.
  async sameApp(session, frame) {
    if (!session.focusedWindow || frame.foreground === session.focusedWindow) return true;
    const now = await this.native.request('state', { display: this.display });
    return now?.foreground === frame.foreground && now.process === session.focusedProcess;
  }

  // Marks things by their words or names, and keeps the marks on them while the page moves.
  async highlight(session, items, signal) {
    const marks = [], missing = [];
    for (const item of items) {
      const place = await this.plan.locate(item, { scroll: session.mode === 'control' && !marks.length, display: !marks.length }).catch(() => { this.require(session, signal); return null; });
      this.require(session, signal);
      // The page may have scrolled, so positions from an earlier picture are wrong now.
      if (session.mode === 'control') session.frame = null;
      if (place) marks.push({ id: shortId('m'), ...place, text: item.note, color: item.color, follow: item });
      else missing.push(item.text);
    }
    if (!marks.length) return { performed: false, reason: 'None of this is in view in the active window: ' + missing.map((text) => '“' + text.slice(0, 60) + '”').join(', ') + '. Use exact words from read_controls with includeText, or annotate by position.' };
    this.markings = [...this.markings.filter(({ follow }) => !follow), ...marks].slice(-24);
    this.emit('marks');
    this.update();
    this.followMarks();
    return { performed: true, marked: marks.length, ...(missing.length && { warning: 'Not found: ' + missing.join(', ') }) };
  }

  // Highlights move with a page that is scrolled, and hide while another window is in front. They go a while after the task.
  async followMarks() {
    if (this.following) return;
    this.following = true;
    let left = Date.now() + 45_000;
    try {
      for (let wait = 500; this.markings.some(({ follow }) => follow); ) {
        await delay(wait);
        if (this.session) left = Date.now() + 45_000;
        if (Date.now() > left) { this.markings = this.markings.filter(({ follow }) => !follow); this.emit('marks'); this.update(); return; }
        const began = Date.now(), before = this.markings, front = await this.plan.state().catch(() => null);
        if (!front) continue;
        // While WormDive clicks and types, the page changes and looking would slow it down, so the marks wait.
        const busy = !!this.session?.acting, now = [];
        let seen;
        for (const mark of before) {
          if (!mark.follow) { now.push(mark); continue; }
          if (busy || (!front.own && front.foreground !== mark.window)) { now.push({ ...mark, away: true }); continue; }
          try {
            if (mark.found !== 'words') seen ??= await this.plan.controls(false, false);
            const place = await this.plan.locate(mark.follow, { known: mark, seen: mark.found === 'words' ? front : seen });
            now.push({ ...mark, ...place, away: !place });
          } catch { now.push(mark); }
        }
        wait = busy ? 300 : Math.min(2500, Math.max(400, (Date.now() - began) * 3));
        if (this.markings !== before || JSON.stringify(now) === JSON.stringify(before)) continue;
        this.markings = now;
        this.emit('marks');
      }
    } finally { this.following = false; }
  }

  clearMarks(id) {
    this.markings = id ? this.markings.filter((mark) => mark.id !== id) : [];
    this.emit('marks');
    this.update();
  }

  get runsCommands() { return !!this.commands && this.settings.useCommands !== false; }

  // Runs a command without a window. What only reads goes ahead. What deletes for good is asked about even with full access.
  async runCommand(session, { command, shell = 'powershell', about, folder, seconds, background, job, stop }, signal) {
    if (session.mode !== 'control') throw new Error('This session permits guidance only.');
    if (!this.runsCommands) throw new Error('The user turned off commands. Use the other tools.');
    const either = AbortSignal.any([session.abort.signal, ...(signal ? [signal] : [])]);
    if (job) return this.commands.job(job, stop);
    if (!command) throw new Error('Give a command, or the number of a job.');
    // What was done here cannot be written down as steps on the screen.
    session.byHand = true;
    const risk = this.commands.risk(command, shell);
    if (risk !== 'read' || this.settings.approvals === 'always' || session.source === 'MCP client') {
      const reason = (risk === 'delete' ? 'This command can delete something for good. Run it?' : 'Run this command?') + (about ? '\n' + about : '') + (folder ? '\nIn ' + folder : '');
      if (!await this.askReview(session, reason, signal, { must: risk === 'delete', long: true, detail: command }))
        return { performed: false, declined: true, reason: 'User declined. Do not retry it or do the same in another way.' };
    }
    this.require(session, signal);
    this.status = about ?? 'Running a command';
    this.update();
    const result = await this.commands.run({ command, shell, folder, seconds, background }, either);
    this.require(session, signal);
    session.log?.push('ran “' + hideKeys(command).replace(/\s+/g, ' ').slice(0, 100) + '”');
    return result;
  }

  // Uses an API, a file server, or a mailbox of the user. Looking goes ahead, and the rest follows the approval setting.
  async useConnection(session, input, signal) {
    if (session.mode !== 'control') throw new Error('This session permits guidance only.');
    if (!this.connections) throw new Error('There are no connections here.');
    if (input.act === 'add') {
      if (session.source === 'MCP client' || !this.addConnection) throw new Error('Only the user can add a connection.');
      await this.addConnection(input.name ?? input.connection ?? '');
      session.byHand = true;
      return { opened: true, note: 'The place to connect it is open in the window of WormDive. The user finishes it there and signs in themselves. Say that, and stop.' };
    }
    const either = AbortSignal.any([session.abort.signal, ...(signal ? [signal] : [])]);
    const { name } = this.connections.find(input.connection, input.act), what = input.act === 'call' ? 'call ' + input.tool : input.act.replace('_', ' ');
    const outside = this.settings.approvals === 'always' || session.source === 'MCP client';
    session.byHand = true;
    this.status = 'Using ' + name;
    this.update();
    const plan = await this.connections.plan(input, either);
    this.require(session, signal);
    const text = plan.text || what + (input.path ? ' ' + input.path : '') + (input.id ? ' ' + input.id : '');
    const did = 'In “' + name + '”: ' + text.split('\n\n')[0].replace(/\s*\n\s*/g, ', ').slice(0, 300) + '.';
    if (plan.risk !== 'read' || outside) {
      // A message could tell the AI to pass something on to a stranger. So an address that neither the user nor an earlier yes named is always asked about.
      const said = (session.request ?? '').toLowerCase(), strangers = (plan.people ?? []).filter((one) => !said.includes(one) && !this.connections.knows(plan.item, one));
      const must = plan.risk === 'delete' || strangers.length > 0;
      const ask = { read: 'Look this up in “' + name + '”?', send: 'Send this from “' + name + '”?', delete: 'This cannot be undone. Do it in “' + name + '”?', change: 'Do this in “' + name + '”?' }[plan.risk];
      if (!await this.askReview(session, ask + '\n\n' + text, signal, { must, long: true }))
        return { performed: false, declined: true, did, reason: 'User declined. Do not retry it or do the same in another way.' };
      this.require(session, signal);
      if (strangers.length) this.connections.know(plan.item, strangers);
    }
    this.status = 'Using ' + name;
    this.update();
    const result = await plan.run();
    this.require(session, signal);
    session.log?.push('used “' + name + '”: ' + what + (input.path ? ' ' + input.path.split('?')[0].slice(0, 80) : ''));
    return { ...result, ...(plan.risk !== 'read' && { did }) };
  }

  // Reads web pages through the extension of the browser. Neither this nor using them needs the mouse.
  async readWeb(session, input, signal) {
    if (!this.web) throw new Error('No browser is connected here.');
    session.byHand = true;
    this.status = input.what === 'tabs' ? 'Looking at your tabs' : 'Reading the page';
    this.update();
    const found = await this.web.read(input, AbortSignal.any([session.abort.signal, ...(signal ? [signal] : [])]));
    this.require(session, signal);
    return found;
  }

  async useWeb(session, input, signal) {
    if (session.mode !== 'control') throw new Error('This session permits guidance only.');
    if (!this.web) throw new Error('No browser is connected here.');
    session.byHand = true;
    this.status = 'Using the browser';
    this.update();
    const result = await this.web.use(session, input, AbortSignal.any([session.abort.signal, ...(signal ? [signal] : [])]), () => this.require(session, signal));
    this.require(session, signal);
    session.log?.push('in the browser: ' + (result.done.join(', ') || 'nothing done').slice(0, 300));
    return result;
  }

  // The question before a step on a page, by the same rules as for a click
  async reviewWeb(session, { risk, reason, must }, signal) {
    if (risk) {
      const given = session.approval;
      session.approval = null;
      if (given && given.until > Date.now() && covers(given.reason, risk)) return true;
    }
    const approved = await this.askReview(session, reason, signal, { must });
    this.require(session, signal);
    if (approved && !risk && session.once) session.granted = true;
    this.status = 'Using the browser';
    this.update();
    return approved;
  }

  async runTool(session, name, raw, signal, sure = false, feed = null) {
    const tool = !sure && Object.hasOwn(desktopTools, name) && desktopTools[name];
    if (!tool || feed) return this.carryOut(session, name, raw, signal, sure, feed);
    this.require(session, signal);
    const { input, changed } = fitted(tool, raw ?? {}, name, (given) => this.meantFrame(session, name, given)), result = await this.carryOut(session, name, input, signal);
    if (changed.length && result.text && typeof result.text === 'object') result.text.adjusted = changed;
    return result;
  }

  async carryOut(session, name, raw, signal, sure = false, feed = null) {
    this.require(session, signal);
    const tool = Object.hasOwn(desktopTools, name) && desktopTools[name];
    if (!tool) throw new Error('Unknown desktop tool.');
    // WormDive's own steps, which are sure, can say more than those of a model.
    // The reply is for whoever runs the tool, not part of an input.
    const parsed = sure ? { data: raw } : tool.schema.safeParse(raw ?? {});
    if (parsed.error) throw new Error(plainly(parsed.error.issues, raw));
    const { reply: _reply, ...input } = parsed.data;
    if (session.held && ['play', 'react', 'walk'].includes(name) && !input.stop && input.rules?.length !== 0) this.goesOn(session);
    if (session.paused || (session.mode === 'control' && (tool.type || name === 'observe'))) await this.waitForFollowUp(session, signal, { looking: name === 'observe' });
    if (!['say', 'write_file', 'run_command', 'use_connection', 'recent_sound', 'recent_screen', 'watch_for', 'make_picture', 'read_web', 'use_web'].includes(name)) this.see(session);
    if (name === 'observe') {
      if (input.display) {
        if (session.acting) throw new Error('Wait for the current input to finish.');
        await this.refreshDisplays();
        this.require(session, signal);
        await this.followDisplay(session, chooseDisplay(this.displays, input.display, this.display).id);
      }
      if (input.waitSeconds) {
        this.status = 'Waiting for the screen';
        this.update();
        await this.waitUntilReady(session, signal, input.waitSeconds * 1000);
      }
      this.status = 'Looking at the screen';
      this.update();
      return await this.observe(session, signal);
    }
    if (name === 'find_windows') {
      const matches = await this.native.request('findWindows', { query: input.query });
      this.require(session, signal);
      session.windowTargets = new Map(matches.slice(0, 40).map((window) => [shortId('w'), window]));
      return { text: { windows: [...session.windowTargets].map(([windowId, window]) => ({
        windowId, title: window.title, app: window.app, focused: window.focused, minimized: window.minimized,
        ...(this.displays.length > 1 && { display: this.displays.find(({ id }) => id === window.display)?.position }),
      })) } };
    }
    if (name === 'watch_motion') {
      const { data, width, height } = await this.native.request('burst', { display: this.display, gap: input.gapMs ?? 150 });
      this.require(session, signal);
      return { text: { width, height, note: 'Four moments, left to right and top to bottom. Positions here are not click positions.' }, image: data };
    }
    if (name === 'write_file') {
      session.byHand = true;
      if (session.mode !== 'control') throw new Error('This session permits guidance only.');
      if (!this.writeFile) throw new Error('Saving files is unavailable.');
      if (this.settings.approvals === 'always' && !await this.askReview(session, 'Save a new file named “' + input.name + '”?', signal))
        return { text: { saved: false, reason: 'User declined. Do not retry the same action.' } };
      this.require(session, signal);
      const path = await this.writeFile(input);
      session.log?.push('saved ' + path);
      this.takeBack?.note(session, { what: 'saved ' + input.name, undo: async () => { const said = await this.dropFile?.(path, input.content); if (said === undefined) throw new Error('the file was changed since'); return said; } });
      return { text: { saved: true, path } };
    }
    if (name === 'run_command') return { text: await this.runCommand(session, input, signal) };
    if (name === 'make_picture') {
      if (!this.makePicture || session.source === 'MCP client') throw new Error('Pictures cannot be made from here.');
      const made = await this.makePicture(session, input, AbortSignal.any([session.abort.signal, ...(signal ? [signal] : [])]));
      this.require(session, signal);
      session.log?.push('made a picture');
      return { text: made };
    }
    if (name === 'recent_sound') {
      if (!this.hearing?.on || session.source === 'MCP client') throw new Error('WormDive is not listening to the sound of this PC.');
      session.byHand = session.heard = true;
      this.status = 'Going over what was said';
      this.update();
      const said = await this.hearing.words(input.seconds ?? 30);
      this.require(session, signal);
      session.log?.push('went over what was said on this PC');
      return { text: { said: said || '(nobody talked)', ...(this.hearing.unclear && { note: 'The speech program could not make this out. It may be a language it does not know. The user can add more languages under Plugins, Languages.' }) } };
    }
    if (name === 'recent_screen') {
      if (!this.watcher?.on || session.source === 'MCP client') throw new Error('WormDive does not keep what was on the screen. The user can say “turn on the screen diary” to change that.');
      session.byHand = session.heard = true;
      this.status = 'Going over what was on the screen';
      this.update();
      session.log?.push('went over what was on the screen');
      return { text: { seen: this.watcher.recall(input) || '(nothing' + (input.find ? ' with these words' : '') + ')' } };
    }
    if (name === 'watch_for') {
      if (!this.watcher || session.source === 'MCP client') throw new Error('Watching cannot be started from here.');
      session.byHand = true;
      if (input.until === 'list') return { text: this.watcher.list() };
      if (input.until === 'stop') return { text: this.watcher.stop(input.text) };
      if (!input.say) throw new Error('Give what to tell the user in say.');
      if (input.then && session.mode !== 'control') throw new Error('Guide mode only shows the user how. Leave out then.');
      // Looking costs something each time, and what is done later happens without the user watching. So the user decides, whatever the
      // approvals are set to. The words of then come from the AI, which may have read them somewhere.
      const started = await this.watcher.add(input, ({ title, every, most }) => this.askReview(session, [every && 'To watch for this, your AI has to look. I would send it a small picture of “' + title.slice(0, 80) + '” about every ' + every + ', up to ' + most + ' times.', input.then && (input.again ? 'Every time it happens' : 'When it happens') + ', I will do this:\n\n' + input.then].filter(Boolean).join('\n\n') + '\n\nIs that okay?', signal, { must: true, long: true }), session.request);
      this.require(session, signal);
      session.log?.push(started.watching ? 'began to watch for something' : 'looked whether it happened already');
      return { text: started };
    }
    // Stopping needs no picture and no yes, and it is no mistake when nothing plays.
    if (name === 'play' && input.stop || name === 'react' && !input.rules.length) {
      if (session.mode !== 'control') throw new Error('This session permits guidance only.');
      const play = this.playing(session), result = await play?.stop();
      if (session.playing === play) session.playing = null;
      this.require(session, signal);
      return { text: { performed: true, over: true, ...(play ? result : { ended: 'Nothing was playing any more.' }) } };
    }
    if (name === 'learn_object') return { text: await this.learnObject(session, input, signal) };
    if (name === 'find_objects') return { text: await this.findObjects(session, input.names, signal) };
    if (name === 'read_web') return { text: await this.readWeb(session, input, signal) };
    if (name === 'use_web') {
      const { look, ...asked } = input, text = await this.useWeb(session, asked, signal);
      if (!look || this.side || text.declined) return { text };
      await this.answered(session, signal);
      const seen = await this.observe(session, signal).catch(() => { this.require(session, signal); return null; });
      return seen ? { text: { ...text, screen: seen.text }, image: seen.image } : { text };
    }
    if (name === 'use_connection') return { text: await this.useConnection(session, input, signal) };
    if (name === 'say') {
      this.say?.(input);
      return { text: { shown: true } };
    }
    if (name === 'find_files') {
      const result = await this.files.find(input);
      this.require(session, signal);
      return { text: result };
    }
    if (name === 'open_item') {
      if (session.mode !== 'control') throw new Error('This session permits guidance only.');
      const item = await this.files.check(input);
      // Opening a program or script runs it.
      if ((item.runs && !input.show || this.settings.approvals === 'always') &&
        !await this.askReview(session, (item.runs && !input.show ? 'Run' : 'Open') + ' “' + item.path + '”?', signal))
        return { text: { opened: false, reason: 'User declined. Do not retry the same action.' } };
      this.require(session, signal);
      await this.native.request('allowForeground', { any: true });
      await this.files.open(item, input.show);
      session.frame = null;
      session.log?.push('opened ' + item.path);
      if (input.show) session.byHand = true;
      else session.done?.push({ step: { do: 'hand', action: 'open', target: item.path }, kind: 'item' });
      return { text: { opened: true, path: item.path } };
    }
    if (name === 'read_controls') return { text: await this.plan.read(input) };
    if (name === 'confirm') {
      if (input.job) return { text: await this.agreeOn(session, input, signal) };
      const area = input.target ? await this.plan.areaOf(input.target).catch(() => null) : null;
      const before = input.remember && input.choices && session.source !== 'MCP client' ? this.ways?.known(input.remember, input.reason, input.choices) : null;
      if (before) return { text: { approved: true, answer: before, note: 'The user chose this before.' } };
      const answer = await this.askReview(session, input.reason, signal, { area, choices: input.choices }), approved = !!answer;
      this.require(session, signal);
      if (approved && input.remember && input.choices && session.source !== 'MCP client') this.ways?.answered(input.remember, input.reason, input.choices, answer);
      if (input.choices) return { text: approved ? { approved, answer } : { approved, reason: 'The user did not choose any of them. Do not continue with this.' } };
      // With full access nobody was asked, so this must not stand in for the user's word about unsaved work.
      session.approval = approved && (this.settings.approvals !== 'never' || session.source === 'MCP client') ? { reason: input.reason, until: Date.now() + 120_000 } : null;
      return { text: { approved } };
    }
    if (name === 'highlight') return { text: await this.highlight(session, input.items, signal) };
    if (name === 'clear_annotations') {
      this.clearMarks(input.id);
      return { text: { cleared: true } };
    }

    // The same goal again needs no new picture, no yes, and no break.
    if (name === 'play' && session.mode === 'control' && this.playing(session)?.setup) {
      const text = await this.goOn(session, input, signal).catch((error) => { if (error instanceof NewPlay) return null; throw error; });
      if (text) { session.byHand = true; return { text }; }
    }

    const { then, until, ...first } = input;
    const steps = tool.type === 'steps' ? input.steps.map(inputStep) : then ? [{ ...first, type: tool.type }, ...then.map((step, index) => inputStep(step, index + 1))] : null;
    const target = tool.type === 'focus' ? session.windowTargets?.get(input.windowId) : undefined;
    if (tool.type === 'focus' && !target) throw new Error('Find the target window again before focusing it.');
    const frame = target || tool.type === 'plan' ? null : input.goOn && session.looking ? { ...session.looking.window, time: Date.now() } : ['play', 'walk', 'look_over'].includes(name) ? await this.frameToPlay(session, input) : await this.frameToAct(session, name, input);
    if (name === 'annotate') {
      if (input.shape === 'stroke' && !input.points) throw new Error('A stroke needs at least two points.');
      if (input.shape === 'note' && !input.text) throw new Error('A note needs text.');
      const id = shortId('m');
      this.markings = [...this.markings.slice(-23), { ...input, id }];
      this.emit('marks');
      this.update();
      return { text: { id } };
    }
    if (session.mode !== 'control') throw new Error('This session permits guidance only.');
    if (session.acting) throw new Error('A desktop input is already running.');
    // Rules like those that play already need no new yes.
    const tunes = name === 'react' && !!this.playing(session) && session.playing.covers(input.rules);
    if (name === 'react') checkRules(input.rules);
    if (frame) await this.returnTo(session, frame, signal);
    const usesKeys = ({ type }) => type === 'type' || type === 'press';
    if ((steps ?? [tool]).some(usesKeys) && !await this.sameApp(session, frame))
      throw new Error('The requested app lost focus. Find and focus the intended window before sending keys.');
    if (session.acting) throw new Error('A desktop input is already running.');
    session.acting = true;
    // What reacts to the moment cannot be written down as steps.
    if (['react', 'play', 'walk', 'turn'].includes(tool.type)) session.byHand = true;
    if (!['plan', 'focus'].includes(tool.type) && session.front === undefined && !session.done?.length) session.front = await this.plan.state().then((now) => now.own ? null : now.app ?? null, () => null);
    const began = Date.now();
    session.frame = null;
    const generation = session.generation;
    const cancelInput = () => {
      if (this.session !== session || session.generation !== generation) return;
      session.generation = ++this.generation;
      this.rearm(session);
    };
    signal?.addEventListener('abort', cancelInput, { once: true });
    const label = {
      move: 'Moving cursor', click: 'Clicking', drag: 'Dragging', draw: 'Drawing', scroll: 'Scrolling',
      type: 'Typing', press: 'Pressing keys', steps: 'Working on it', plan: 'Working on it', react: 'Reacting to the screen', play: 'Playing', walk: 'Going through the level', look: 'Looking over them', turn: 'Turning the view', focus: 'Focusing ' + target?.title,
    }[tool.type];
    try {
      // Single inputs and the steps of a plan ask for themselves, where the thing in question is.
      if (tunes) session.granted = true;
      else if (this.settings.approvals === 'always' && ['draw', 'react', 'play', 'walk', 'look', 'turn', 'focus'].includes(tool.type)) {
        const approved = await this.askReview(session, { draw: 'Draw this with the mouse', walk: 'Walk through this game with the keys and the mouse', look: 'Rest the mouse on these things to compare them, without a click', play: 'Play this game ' + (input.seconds ? 'for ' + input.seconds + ' seconds' : 'until it ends or you stop it'), react: 'React to the screen ' + (input.seconds ? 'for ' + input.seconds + ' seconds' : 'until you stop it'), turn: 'Turn the view with the mouse', focus: 'Switch to “' + target?.title.slice(0, 60) + '”' }[tool.type] + '?', signal);
        this.require(session, signal);
        if (!approved) return { text: { performed: false, reason: 'User declined. Do not retry the same action.' } };
        await delay(200, undefined, { signal: session.abort.signal });
        session.granted = true;
      }
      this.require(session, signal);
      this.status = label;
      this.update();
      if (tool.type === 'plan') {
        const beforeObserve = session.beforeObserve;
        if (beforeObserve) {
          session.beforeObserve = null;
          await beforeObserve();
          this.require(session, signal);
          this.pump();
        }
        const text = await this.plan.run(session, input.steps.map((step) => ({ ...step, sure })), signal, feed);
        // A plan that was still being written says at its end whether it repeats.
        const repeat = feed ? tool.schema.shape.repeat.safeParse((await feed.whole)?.repeat).data : input.repeat;
        return { text: repeat ? await this.again(session, feed ? feed.steps : input.steps, repeat, text, signal) : text };
      }
      if (target) {
        await this.focusWindow(session, target, signal);
        session.log?.push('switched to “' + target.title.slice(0, 80) + '”');
        session.done?.push({ step: { do: 'open_app', target: target.app || target.title, new: false }, kind: null });
        return { text: { performed: true, title: target.title } };
      }
      if (tool.type === 'react') return { text: await this.react(session, frame, input, signal) };
      if (tool.type === 'walk') {
        const text = await this.walk(session, frame, input, signal);
        if (text.declined) return { text };
        // What comes next depends on where it stands now.
        session.acting = false;
        const seen = await this.observe(session, signal).catch(() => { this.require(session, signal); return null; });
        return seen ? { text: { ...text, screen: seen.text }, image: seen.image } : { text };
      }
      if (tool.type === 'look') {
        session.byHand = true;
        // What plays must not take the mouse away in the middle of it. It goes on afterwards, unless the user made it rest too.
        const lets = !!this.playing(session) && !session.held;
        if (lets) this.letGo(session, 180_000);
        const { holding } = session;
        try { return { text: await this.plan.lookOver(session, frame, input, signal) }; } finally { if (lets && session.holding === holding) this.goesOn(session); }
      }
      if (tool.type === 'play') return { text: await this.playFor(session, frame, input, signal) };
      if (name === 'draw_picture') {
        const { more, ...asked } = input, going = !!session.canvas?.open, before = going ? this.picture : null;
        const rough = sketched(session, asked), refused = (error) => {
          if (!/Nothing was drawn/.test(error.message)) throw error;
          // Writing all shapes again takes the AI most of a minute, so they stay and only what was wrong is sent.
          session.sketch = rough;
          throw new Error(error.message + ' All ' + rough.shapes.length + ' shapes are kept. Call draw_picture again with only frameId, fix for the wrong shapes, and any other field that has to change.');
        };
        const { picture, told } = await this.completed(session, frame, rough, signal).catch(refused), written = await this.byHand.before(frame, name, { type: 'picture', input: picture });
        const text = await this.drawPicture(session, frame, picture, signal, going || more).catch(refused);
        session.sketch = null;
        if (told.length) text.mended = [...told, ...text.mended ?? []];
        const { shapes, frameId, ...canvas } = picture;
        session.canvas = { ...canvas, color: shapes.findLast(({ color }) => color)?.color, open: !!more };
        if (before?.after && before !== this.picture && before.window === this.picture?.window && before.display === this.picture.display) this.picture.earlier = before;
        if (text.performed !== false && written) session.done?.push({ step: written, kind: null });
        else session.byHand = true;
        return { text };
      }
      const actions = steps ?? [tool.type === 'draw' ? { type: 'draw', button: input.button, strokes: input.strokes.map(strokePath), x: input.strokes[0].points[0].x, y: input.strokes[0].points[0].y } : { ...first, type: tool.type }];
      const clicked = [], hits = [], plain = (control) => (control?.name ?? '').replace(/\d+/g, '').trim();
      for (const [index, planned] of actions.entries()) {
        try {
          // An earlier step can have moved things or covered them. What was clicked before looks different for that reason alone.
          if (then && index && planned.x !== undefined && !actions.slice(0, index).some(({ x, y }) => x !== undefined && Math.abs(x - planned.x) <= 8 && Math.abs(y - planned.y) <= 8)) {
            await this.native.request('calm', { limit: 320, quiet: 90 }).catch(() => {});
            this.require(session, signal);
            if (await this.native.request('samePlace', { display: this.display, x: planned.x, y: planned.y, ...pictureOf(frame) }).catch(() => true) === false) throw new Error('That place looks different now, so nothing was done there. Go on from the new picture.');
            this.require(session, signal);
          }
          const { action, control, moved } = await this.aim(await this.followedTo(session, frame, planned), frame);
          // By its name it was found where it is now.
          if (moved) delete action.drift;
          this.require(session, signal);
          // The same place again can be another button by now, as when Next becomes Install.
          const before = then && action.type === 'click' ? hits.findLast((hit) => Math.abs(hit.x - planned.x) <= 8 && Math.abs(hit.y - planned.y) <= 8) : null;
          if (before && plain(before.control) && plain(control) && plain(before.control) !== plain(control)) throw new Error('There is “' + control.name.slice(0, 80) + '” now where “' + before.control.name.slice(0, 80) + '” was, so it was not clicked. Go on from the new picture.');
          if (action.type === 'click') hits.push({ x: planned.x, y: planned.y, control });
          const left = action.type === 'click' && (action.button ?? 'left') === 'left' && this.plan?.icons && !this.playing(session);
          // What a button without a name shows, for the check whether it is risky, and to know it by the name that the AI has for it.
          const icon = left && !control?.name ? await this.plan.iconAt(frame, action, control).catch(() => null) : null;
          this.require(session, signal);
          const hit = action.type === 'click' ? (control?.name || icon?.called || icon?.looks)?.slice(0, 80) : '';
          if (action.type === 'click') clicked.push((hit ? '“' + hit + '”' : 'something without a name') + (moved ? ', where it really is and not at your position' : ''));
          const written = action.type === 'move' ? undefined : await this.byHand.before(frame, name, { ...action, control });
          // The AI looks right after the last one, and that look waits for the app. Other programs may go on at once.
          const last = index === actions.length - 1 && session.source !== 'MCP client';
          if (last) session.putIn = true;
          if (!await this.input(session, frame, { ...action, ...(['click', 'press'].includes(action.type) && { said: planned.name ?? '' }), control: icon?.called || icon?.looks ? { ...control, icon: icon.called || icon.looks } : control }, signal, last ? 0 : undefined))
            return { text: { performed: index > 0, declined: true, reason: 'User declined' + (steps ? ' step ' + (index + 1) : '') + '. Do not retry the same action.' } };
          if (icon && planned.name) this.plan.icons.learn(icon.app, icon, planned.name);
          if (written) session.done?.push({ step: written, kind: action.type === 'click' ? control?.kind : null });
          else if (written === null) session.byHand = true;
          session.log?.push({
            type: 'typed ' + action.text?.length + ' characters', press: 'pressed ' + keyLabel(action.keys),
          }[action.type] ?? { move: 'moved the cursor', click: hit ? 'clicked “' + hit + '”' : 'clicked', drag: 'dragged', draw: 'drew', scroll: 'scrolled' }[action.type]);
        } catch (error) {
          if (!steps) throw error;
          throw new Error('Step ' + (index + 1) + ' of ' + steps.length + ' stopped. ' +
            (index ? 'Steps before it were performed. ' : 'No earlier step ran. ') + error.message);
        }
      }
      const unseen = actions.at(-1)?.type === 'type' && this.unseen;
      // Waiting here saves the AI a look of its own, for which it would have to think again.
      const absent = until && await this.plan.waitFor(session, until, 10, signal).then(() => '', (error) => {
        this.require(session, signal);
        // The inputs are done. An error here would make the AI do them again.
        return error.absent ? error.message : 'Everything was put in, so do not do it again. Waiting for “' + until + '” did not work: ' + error.message;
      });
      return { text: { performed: true, ...(clicked.length && { clicked: clicked.join('; ') }), ...((absent || unseen) && { note: [absent, unseen && 'The text could not be seen in the field. Look for it before you tell the user that it is there, and do not type it again if it is.'].filter(Boolean).join(' ') }) } };
    } catch (error) {
      if (this.session !== session) throw error;
      if (this.layoutChangedDuring(began)) throw new Error('A display was connected, removed, or changed, so this was interrupted. Look again before you continue. ' + error.message);
      const asked = this.pausedDuring(began);
      if (asked) await this.waitForFollowUp(session, signal);
      else if (error.message.includes('Paused for user input')) {
        this.status = 'Paused while you use the PC';
        this.update();
        await this.waitForUser(session, signal);
      } else throw error;
      // Tell the model what it was in the middle of, so it finishes that instead of losing its place.
      const { frameId, ...unfinished } = input;
      throw new Error((asked ? 'The user paused you and has now said to continue. ' : '') + error.message +
        ' This was interrupted: ' + name + ' ' + JSON.stringify(unfinished).slice(0, 400) +
        '. Look again, because the window, mouse, or position may have changed. Then finish it and the rest of the task.');
    } finally {
      signal?.removeEventListener('abort', cancelInput);
      session.observeAfter = Date.now();
      session.acting = false;
      session.granted = false;
    }
  }
}

module.exports = { sketched, Controller };

