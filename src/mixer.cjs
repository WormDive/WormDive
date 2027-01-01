const { words, rank } = require('./match.cjs');

// The sound of single apps, as in the volume mixer of Windows, and which microphone is used.

// The installed apps, as soon as they are known. A name that is none of them is somebody in a call, or a thing in an app.
let installed = [];
const knowApps = (names) => { installed = names.filter((name) => typeof name === 'string'); };

// What people call an app without its name. Which one it is shows when it is done.
const KINDS = [
  ['browser', /^(?:web |internet )?browser$/], ['game', /^(?:video ?|pc )?game$/], ['call', /^(?:(?:voice|video|phone|group) ?)?(?:call|chat app|meeting|conference)$/],
  ['front', /^(?:app|program|application|window|one in front|app in front|current (?:app|program|window))$/], ['windows', /^(?:system|windows|notification) ?(?:sounds?|noises?|dings?|alerts?)$/],
  ['all', /^(?:all|every|each)(?: of)?(?: (?:the|my))?(?: (?:open|running|single))? (?:apps?|programs?|applications?)$/], ['others', /^(?:(?:all|every)(?:thing)? )?(?:the )?(?:other|rest of the) (?:apps?|programs?|applications?)$|^everything else$/],
];
// Words that are also names of apps, and things inside an app: no app is meant for sure.
const COMMON = /^(?:music|songs?|sounds?|audio|volume|videos?|movies?|films?|photos?|pictures?|camera|webcam|clock|paint|settings|e-?mails?|mail|messages?|maps?|weather|phone|people|tips|store|news|calendar|calculator|notes?|files?|lights?|lamp|tv|heat(?:ing)?|heater|fan|screen|brightness|contrast|speakers?|headphones?|headset|microphone|mic|page|text|ads?|bass|treble|radio|windows|it|this|that|me|you|him|her|them|us|everyone|everybody)$/;
const PART = /\b(?:tabs?|mic|microphone|me|my|myself|him|her|them|channels?|servers?|people|person|user|button|notifications?|settings?|and|or|if|when|while|until|after|before|for|in|on|at|to|not|site|website|page|video|ads?|slider|brightness|camera|window of)\b/;

// The name as the app has it, a kind such as "game", or null when no app is meant for sure. any: an AI said it, so it may be any name.
function appNamed(said, any) {
  // "The app Spotify" says what it is, whether or not it is installed.
  const called = /^the (?:app|program) (?!(?:that|which|who|i|in|with|is)\b)(\S.*)$/.exec(said)?.[1];
  if (called) return appNamed(called, true);
  const text = said.replace(/^(?:the |my |this |that |our )+/, '').replace(/['’]s$/, '').trim();
  const kind = KINDS.find(([, pattern]) => pattern.test(text))?.[0];
  if (kind === 'front' && !any && !/^(?:this|that|the (?:current|app in front|one in front))\b/.test(said)) return null;
  if (kind) return { text: kind, kind };
  const name = text.replace(/ (?:app|program|application)$/, ''), plain = name === text;
  if (!name || words(name).length > 5 || !any && (plain && COMMON.test(name) || PART.test(name))) return null;
  // Every word has to be in the name, as in "chrome" for Google Chrome.
  const [best] = rank(name, installed, (item) => item).filter((entry) => entry.score >= 75);
  return best ? { text: best.item } : any ? { text: name } : null;
}

const TENS = { ten: 10, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, half: 50, 'half way': 50, halfway: 50, zero: 0, minimum: 0, full: 100, 'full volume': 100, max: 100, maximum: 100, 'a hundred': 100, 'one hundred': 100 };
const LEVEL = `(\\d{1,3}|${Object.keys(TENS).sort((a, b) => b.length - a.length).join('|')}) ?(?:%|percent)?`;
const NAME = "(.{2,45}?)", SOUND = '(?:volume|sound|audio|loudness|sound level|volume level|noise)', OF = '(?:of|from|for|in|on)';
const LITTLE = '(?: (a (?:tiny |little )?(?:bit|little|touch|tad|notch)|slightly)| (a lot|way|by a lot|much))?';
const sound = (change, text, more) => ({ change, said: text, ...more });
const size = (little, lot) => little ? { size: 'bit' } : lot ? { size: 'lot' } : {};
const up = (word) => /^(?:up|louder|raise|increase|boost|quiet|faint|silent|low$)/.test(word);
const plainly = (text, much) => !!much || /^(?:turn|bump)\b/.test(text) || new RegExp(`\\b${SOUND}\\b`).test(text);
const level = (name, amount) => { const to = TENS[amount] ?? Number(amount); return to <= 100 ? sound('set', name, { amount: to }) : undefined; };

// Each covers the whole sentence. What is a name is looked at afterwards.
const SAID = [
  // One app against another
  [new RegExp(`^(?:make|turn|put|get|have|keep) ${NAME} (?:(?:a (?:bit|little|lot)|slightly|much|way|down|up) )?(quieter|softer|lower|less loud|louder|higher) than ${NAME}$`), (_, a, how, b) => sound(/^(?:loud|high)/.test(how) ? 'up' : 'down', a, { than: b })],
  [new RegExp(`^${NAME} (?:is|are|.s) (?:(?:so|too|way|much|far|a lot|a bit) )*(louder|quieter) than ${NAME}$`), (_, a, how, b) => sound(how === 'louder' ? 'down' : 'up', a, { than: b })],
  [new RegExp(`^i (?:can.?t|cannot|can (?:barely|hardly)|barely|hardly) hear ${NAME} (?:over|because of|through) ${NAME}$`), (_, b, a) => sound('down', a, { than: b })],
  [new RegExp(`^${NAME} (?:is|.s) (?:drowning out|drowning|louder over|covering up|overpowering) ${NAME}(?: out)?$`), (_, a, b) => sound('down', a, { than: b })],
  // All but one
  [new RegExp(`^(?:mute|silence|turn off|shut off) (?:everything|all(?: (?:the )?(?:apps|sounds?))?|every (?:app|sound)) (?:except|but|besides|apart from|other than|except for)(?: for)? ${NAME}$`), (_, name) => sound('mute', 'all apps', { except: name })],
  [new RegExp(`^(?:i )?(?:only|just) (?:want to |wanna )?(?:hear|play the sound of|let me hear) ${NAME}$|^let me (?:only|just) hear ${NAME}$|^mute everything so (?:that )?i (?:can )?only hear ${NAME}$`), (_, a, b, c) => sound('mute', 'all apps', { except: a ?? b ?? c })],
  // Off and on
  [new RegExp(`^(un)?(?:mute|silence) (?:(?:the |all )?${SOUND} ${OF} )?${NAME}(?: (?:completely|entirely))?$`), (_, un, name) => sound(un ? 'unmute' : 'mute', name)],
  [new RegExp(`^(?:turn|switch|shut|put) (off|on) (?:(?:the |all )?${SOUND} ${OF} ${NAME}|${NAME}(?:['’]s?)? ${SOUND})$|^(?:turn|switch) (?:(?:the |all )?${SOUND} ${OF} ${NAME}|${NAME}(?:['’]s?)? ${SOUND}) (?:back )?(off|on)$`), (_, a, n1, n2, n3, n4, b) => sound((a ?? b) === 'on' ? 'unmute' : 'mute', n1 ?? n2 ?? n3 ?? n4)],
  [new RegExp(`^(?:turn|switch|shut) (?:the |all )?${SOUND} (?:back )?(off|on) ${OF} ${NAME}$`), (_, way, name) => sound(way === 'on' ? 'unmute' : 'mute', name)],
  [new RegExp(`^(?:put|set) ${NAME} (?:on|to) (?:mute|silent)$`), (_, name) => sound('mute', name)],
  [new RegExp(`^take ${NAME} off (?:of )?mute$|^(?:bring|give me|get) (?:back )?the ${SOUND} ${OF} ${NAME}(?: back)?$`), (_, a, b) => sound('unmute', a ?? b)],
  // A level
  [new RegExp(`^(?:set|turn|put|bring|change|get|drop|lower|raise) (?:the )?${SOUND} ${OF} ${NAME} (?:up |down )?(?:to|at) ${LEVEL}$`), (_, name, to) => level(name, to)],
  [new RegExp(`^(?:set|turn|put|bring|change|get|drop|lower|raise) ${NAME}(?:['’]s?)?(?: ${SOUND})? (?:up |down )?(?:to|at) ${LEVEL}(?: ${SOUND})?$`), (said, name, to) =>
    // "Set Photoshop to 50%" can be its zoom.
    (/^(?:turn|lower|raise|drop)\b/.test(said) || new RegExp(`\\b${SOUND}\\b`).test(said)) ? level(name, to) : undefined],
  [new RegExp(`^${NAME}(?:['’]s?)? ${SOUND} (?:to |at )?${LEVEL}$`), (_, name, to) => level(name, to)],
  [new RegExp(`^(?:turn|crank) ${NAME}(?:['’]s?)?(?: ${SOUND})? all the way (up|down)$`), (_, name, way) => sound('set', name, { amount: way === 'up' ? 100 : 0 })],
  [new RegExp(`^(?:halve|cut) (?:the )?(?:${SOUND} ${OF} ${NAME}|${NAME}(?:['’]s?)? ${SOUND})(?: in half| by half)?$`), (_, a, b) => sound('down', a ?? b, { size: 'half' })],
  // Louder and quieter
  // "Bring up Spotify" opens it and "take Spotify down" closes it, so those need a word for the sound or how much.
  [new RegExp(`^(?:turn|bring|crank|put|take|bump|get) (up|down) (?:(?:the )?${SOUND} ${OF} )?${NAME}(?:['’]s?)?(?: ${SOUND})?${LITTLE}$`), (all, way, name, little, lot) => plainly(all, little ?? lot) && sound(way, name, size(little, lot))],
  [new RegExp(`^(?:turn|bring|crank|put|take|bump|get) (?:(?:the )?${SOUND} ${OF} )?${NAME}(?:['’]s?)?(?: ${SOUND})?(?: (way))? (up|down)${LITTLE}$`), (all, name, far, way, little, lot) => (plainly(all, little ?? lot ?? far) || /^crank\b/.test(all)) && sound(way, name, size(little, lot ?? far))],
  [new RegExp(`^(raise|increase|boost|lower|decrease|reduce|drop) (?:the ${SOUND} ${OF} ${NAME}|${NAME}(?:['’]s?)? ${SOUND})${LITTLE}$`), (_, verb, a, b, little, lot) => sound(up(verb) ? 'up' : 'down', a ?? b, size(little, lot))],
  [new RegExp(`^(?:make|get|have) (?:the ${SOUND} ${OF} )?${NAME}(?: ${SOUND})? (?:(a (?:tiny |little )?(?:bit|little|touch|tad|notch)|slightly)|(a lot|way|much))? ?(louder|quieter|softer|less loud|more quiet)$`), (_, name, little, lot, how) => sound(how === 'louder' ? 'up' : 'down', name, size(little, lot))],
  [new RegExp(`^(?:give me )?(?:a (?:bit|little) )?(more|less) ${SOUND} ${OF} ${NAME}$`), (_, way, name) => sound(way === 'more' ? 'up' : 'down', name)],
  [new RegExp(`^(?:the (?:${SOUND}) ${OF} )?${NAME}(?:['’]s (?:${SOUND}))? ?(?:is|.s) (?:(?:so|way|much|far|a bit|a little|really|just) )*too (loud|noisy|quiet|faint|silent|low)$`), (_, name, how) => sound(up(how) ? 'up' : 'down', name)],
];
const ASKED = [
  [/^(?:what|which)(?: of (?:the|my))? (?:apps?|programs?|applications?) (?:is|are) (?:making|playing|using) (?:(?:a |the |that |this |all (?:the |that )?|any )?(?:sounds?|noises?|audio|music)|(?:the )?speakers?)(?: (?:right )?now)?$|^(?:what(?:.?s| is)|who is) (?:making|causing) (?:that|this|the|all (?:the|that)) (?:sound|noise)$|^where(?:.?s| is| does) (?:that|this|the) (?:sound|noise|music|audio) (?:coming|come) from$/, () => ({ target: 'mixer' })],
  [/^(?:what|which)(?: (?:apps?|programs?|applications?))?(?: is| are|.s) (?:using|listening (?:to|on)|recording|accessing) (?:me|my (?:mic|microphone)|the (?:mic|microphone))(?: (?:right )?now)?$/, () => ({ target: 'mixer', text: 'listening' })],
  [new RegExp(`^(?:how loud is ${NAME}|(?:what(?:.?s| is) )?(?:the )?volume (?:of|for) ${NAME}|what(?:.?s| is) ${NAME}(?:['’]s?)? volume|is ${NAME} muted)$`), (_, a, b, c, d) => ({ target: 'mixer', said: a ?? b ?? c ?? d })],
];

const MIC = '(?:mic|mike|microphone|input device|audio input|sound input|recording device)';
// The PC or WormDive itself
const USER = '(?:am i|are (?:you|we)|is (?:this|the|my) (?:pc|computer|laptop)|is windows|is wormdive)';
const ASKED_INPUT = [
  new RegExp(`^(?:what|which)(?: of my)? ${MIC}s? (?:${USER} (?:using|on|hearing me (?:with|through)|listening (?:to|with|through|on))|(?:is|.s|are) (?:in use|active|selected|on|used|being used|the default(?: one)?|set(?: up)?|chosen|connected|plugged in)|do i have|are there)(?: (?:right )?now)?$`),
  new RegExp(`^what(?:.?s| is) (?:my |the )(?:current |default |active |selected )?${MIC}(?: (?:set to|right now|now))?$`), new RegExp(`^(?:list|show(?: me)?|tell me) (?:all )?(?:my |the )?(?:available )?${MIC}s$`),
  new RegExp(`^is my ${MIC} (?:on|off|muted|working|live|open)$`),
];
const DEVICE = '(?!(?:\\d|high|low|loud|quiet|max|min|full|half|mute|zero|off|on|up|down)\\w*\\b)(.{2,45}?)';
const INPUT = [
  new RegExp(`^(?:switch|change|set|move) (?:the |my )?(?:default )?${MIC} (?:over |back )?to (?:the |my )?${DEVICE}$`), new RegExp(`^use (?:the |my )?${DEVICE} (?:as (?:the |my |a )?(?:default )?|for (?:the |my )?)${MIC}$`),
  new RegExp(`^(?:use|switch to|change to|choose|select|pick) (?:the |my )?${MIC} (?:of|on|in|from|called|named) (?:the |my )?${DEVICE}$`), new RegExp(`^(?:use|switch (?:over |back )?to|change to|choose) (?:the |my )?${DEVICE} ${MIC}$`),
  new RegExp(`^make (?:the |my )?${DEVICE} (?:the |my )(?:default )?${MIC}$`), new RegExp(`^(?:listen|record) (?:to me )?(?:with|through|over) (?:the |my )?${DEVICE}(?: ${MIC})?$`),
];

// Most sentences have none of these words, and then the long rules are not even prepared.
const HINTS = /mut|silen|sound|volume|audio|loud|nois|quiet|soft|faint|hear|drown|cover|overpower|\b(?:mic|mike|microphones?|inputs?|turn|crank|bump|put|bring|take|get|set|lower|raise|drop|cut|boost|reduce|increase|decrease|listen|recording|using|accessing)\b/;
const tidy = (text) => text.toLowerCase().replace(/[’]/g, "'").replace(/[.!?]+$/, '').replace(/\s+/g, ' ').trim();

// { do: 'pc', target: 'app sound', ... } for a sentence that is about the sound of an app, or undefined.
function mixerWords(raw, any = false) {
  const text = tidy(raw);
  if (text.length > 120 || !HINTS.test(text)) return undefined;
  for (const [pattern, make] of SAID) {
    const found = pattern.exec(text), made = found && make(...found);
    if (!made) continue;
    const { said, than, except, ...more } = made, app = appNamed(said, any), other = than && appNamed(than, any), kept = except && appNamed(except, any);
    if (!app || than && !other || except && (!kept || kept.kind === 'all')) continue;
    // In a call, and about a whole window, this can mean something else: one's own voice, or the page.
    if (!any && /mute/.test(more.change) && app.kind === 'call') return undefined;
    return { do: 'pc', target: 'app sound', text: app.text, ...more, ...(other && { than: other.text }), ...(kept && { except: kept.text }) };
  }
  for (const pattern of INPUT) {
    const name = pattern.exec(text)?.[1];
    // "The headset in Discord" is a setting of Discord.
    if (name && !/\b(?:in|on|for|and|then|when|if|after|level|volume)\b|^(?:my|the|this|that|an?|another|any|right|best|better|new|same|different)\b/.test(name)) return { do: 'pc', target: 'input', text: name };
  }
  return undefined;
}

// A question about it. It changes nothing.
function mixerFact(raw) {
  const text = tidy(raw);
  if (!/^(?:what|which|who|where|how|is|the|volume|list|show|tell)\b/.test(text) || !/mut|sound|nois|audio|music|volume|loud|speaker|\b(?:mic|mike|microphones?|input|device|me)\b/.test(text)) return undefined;
  for (const [pattern, make] of ASKED) {
    const found = pattern.exec(text), made = found && make(...found);
    if (!made) continue;
    const { said, ...step } = made, app = said && appNamed(said);
    if (!said || app && !['all', 'others'].includes(app.kind)) return { do: 'pc', ...step, ...(app && { text: app.text }) };
  }
  return ASKED_INPUT.some((pattern) => pattern.test(text)) ? { do: 'pc', target: 'microphones' } : undefined;
}

const list = (names) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1);

class Mixer {
  // pc: has native, and the name of the microphone chosen in WormDive, if any
  constructor(pc) { this.pc = pc; }

  // An AI gives a sentence, the plain rules give what it means.
  async run(step) {
    if (step.target === 'microphones' || step.target === 'input') return this.input(step.target === 'input' ? step.text : '');
    if (step.target === 'mixer' || !step.change && !step.text) return this.tell(step);
    const said = step.change ? step : mixerWords(step.text, true);
    if (said?.target !== 'app sound' || !['mute', 'unmute', 'set', 'up', 'down'].includes(said.change)) throw new Error('Say it like one of these: mute Spotify, unmute the browser, set the volume of the game to 40, turn the call up a bit, make the game quieter than the call, or mute everything except the call.');
    return this.do(said);
  }

  async read(set) {
    const now = await this.pc.native.request('machine', { act: 'mixer', own: process.pid, ...(set && { set }) });
    return { ...now, apps: now.apps.map((app) => ({ ...app, name: app.name || app.file.replace(/\.exe$/i, '') })) };
  }

  async browsers() {
    const found = await this.pc.native.request('browsers').catch(() => []);
    return new Set((Array.isArray(found) ? found : []).map(({ command }) => /([^\\/"]+\.exe)/i.exec(command ?? '')?.[1].toLowerCase()).filter(Boolean));
  }

  // The apps that are meant. Throws when that is not clear, and the AI or the user can choose.
  async find(text, { apps }) {
    const heard = apps.filter((app) => app.sounds), others = heard.filter((app) => !app.own && !app.windows), names = () => list(others.map(({ name }) => name)) || 'none';
    const unclear = (why) => new Error(why + ' Apps with sound right now: ' + names() + '.');
    const one = (found, none, several) => {
      if (found.length > 1) { const playing = found.filter((app) => app.playing); if (playing.length) found = playing; }
      if (!found.length) throw unclear(none);
      if (found.length > 1) throw unclear(several);
      return found;
    };
    if (text === 'all') return others;
    if (text === 'others') return others.filter((app) => !app.front);
    if (text === 'windows') return one(apps.filter((app) => app.windows && app.sounds), 'Windows has made no sound of its own yet.', '');
    if (text === 'front') return one(others.filter((app) => app.front), 'The app in front has made no sound yet.', '');
    // Whoever listens to a microphone is in a call, whatever app it is.
    if (text === 'call') return one(others.filter((app) => app.listening), 'No app with sound is using the microphone, so no call was found.', 'More than one app is using the microphone.');
    if (text === 'browser') {
      const files = await this.browsers();
      return one(others.filter((app) => files.has(app.file.toLowerCase())), 'No browser has made a sound yet.', 'More than one browser has sound.');
    }
    if (text === 'game') {
      const games = others.filter((app) => app.game), files = games.length ? null : await this.browsers();
      // One that Windows does not know yet fills the screen, and is no browser and no call.
      return one(games.length ? games : others.filter((app) => app.full && !app.listening && !files.has(app.file.toLowerCase())), 'It is not clear which app is the game.', 'More than one game has sound.');
    }
    // A title says it only where nothing else does: a game can run inside a general program. In a browser it is the name of a page.
    let found = rank(text, heard, (app) => app.name);
    if (!found.length) found = rank(text, heard, (app) => app.file.replace(/\.exe$/i, ''));
    if (!found.length) { const files = await this.browsers(); found = rank(text, others.filter((app) => app.title && !files.has(app.file.toLowerCase())), (app) => app.title).filter((entry) => entry.score >= 75); }
    return one(found.filter((entry) => entry.score === found[0].score).map(({ item }) => item), '“' + text + '” has made no sound yet, so Windows has no volume for it.', 'More than one app is called “' + text + '”.');
  }

  async do({ text, change, amount, than, except, size: much }) {
    const now = await this.read();
    let apps = await this.find(text, now);
    if (except) { const kept = new Set((await this.find(except, now)).map(({ id }) => id)); apps = apps.filter(({ id }) => !kept.has(id)); }
    if (!apps.length) return except ? 'No other app has sound right now.' : 'No app has sound right now.';
    const told = apps.length > 3 ? apps.length + ' apps' : list(apps.map(({ name }) => name)), are = apps.length > 1 ? ' are ' : ' is ';
    if (change === 'mute' || change === 'unmute') {
      const mute = change === 'mute', set = apps.filter((app) => app.muted !== mute || !mute && app.level === 0);
      // One that stands at zero stays silent without its mute.
      const after = set.length ? await this.change(set.map((app) => ({ id: app.id, mute, ...(!mute && app.level === 0 && { to: 50 }) }))) : now;
      return told + are + (set.length ? '' : 'already ') + (mute ? 'muted' + (except ? '. ' + list((await this.find(except, now)).map(({ name }) => name)) + ' stays on' : '') : 'on' + (set.length ? ' again' : '')) + '.' + (mute ? '' : this.whole(after));
    }
    if (than) return this.against(apps[0], (await this.find(than, now))[0], change === 'up', now);
    const next = (app) => {
      if (change === 'set') return Math.max(0, Math.min(100, Math.round(amount)));
      const part = { bit: 0.8, half: 0.5, lot: 0.3 }[much] ?? 0.6;
      return change === 'up' ? Math.min(100, Math.max(app.level + (much === 'bit' ? 5 : 10), Math.round(app.level / part))) : Math.min(app.level, Math.max(1, Math.round(app.level * part)));
    };
    if (change === 'up' && apps.every((app) => app.level === 100 && !app.muted)) return told + are + 'already as loud as Windows lets ' + (apps.length > 1 ? 'them' : 'it') + ' be.' + this.whole(now, true);
    const after = await this.change(apps.map((app) => { const to = next(app); return { id: app.id, to, ...(to > 0 && change !== 'down' && { mute: false }) }; }));
    const levels = apps.map(({ id }) => after.apps.find((app) => app.id === id)).filter(Boolean);
    return told + are + 'now at ' + list([...new Set(levels.map(({ level }) => level + '%'))]) + (levels.every(({ muted }) => muted) ? ', and muted' : '') + '.' + (change === 'down' ? '' : this.whole(after));
  }

  // Two apps against each other. The one that was named first is changed, and the other one only when there is no room.
  async against(app, other, louder, now) {
    if (app.id === other.id) throw new Error('Both are the same app, ' + app.name + ', and it has one volume. The app itself may have its own.');
    let to, second;
    if (louder) { to = Math.min(100, Math.max(app.level, Math.round(other.level / 0.6))); if (other.level > 60) second = Math.round(to * 0.6); }
    else to = Math.max(1, Math.min(Math.round(app.level * 0.8), Math.round(other.level * 0.6)));
    const after = await this.change([{ id: app.id, to, ...(louder && { mute: false }) }, ...(second !== undefined && second < other.level ? [{ id: other.id, to: second }] : [])]);
    const level = ({ id }) => after.apps.find((item) => item.id === id)?.level;
    return app.name + ' is now at ' + level(app) + '%, and ' + other.name + ' is at ' + level(other) + '%.' + (louder ? this.whole(after) : '');
  }

  // Says how it really is afterwards, and not only what was asked for.
  async change(set) {
    const after = await this.read(set);
    for (const { id, to, mute } of set) {
      const app = after.apps.find((item) => item.id === id);
      if (!app) throw new Error('That app has just closed its sound.');
      if (to !== undefined && Math.abs(app.level - to) > 1 || mute !== undefined && app.muted !== mute) throw new Error(app.name + ' did not take the new volume.');
    }
    return after;
  }

  // What is set for the whole PC can be the reason that nothing is heard.
  whole({ speakers }, loud) { return !speakers ? '' : speakers.muted ? ' The sound of the PC itself is muted.' : loud && speakers.level < 100 || speakers.level < 5 ? ' The volume of the PC itself is at ' + speakers.level + '%.' : ''; }

  async tell({ text }) {
    const now = await this.read();
    if (text === 'listening') {
      const apps = now.apps.filter((app) => app.listening), others = apps.filter((app) => !app.own);
      return !apps.length ? 'No app is using a microphone right now.' : (others.length ? list(others.map(({ name }) => name)) + (others.length > 1 ? ' are' : ' is') + ' using a microphone' + (others.length < apps.length ? ', and so am I' : '') : 'Only I am using a microphone') + '.';
    }
    const one = (app) => app.name + (app.muted ? ' (muted)' : ' (' + app.level + '%)');
    if (text) return (await this.find(text, now)).map((app) => app.name + ' is at ' + app.level + '%' + (app.muted ? ' and muted' : '') + '.').join(' ') + this.whole(now);
    const apps = now.apps.filter((app) => app.sounds && !app.own), playing = apps.filter((app) => app.playing), rest = apps.filter((app) => !app.playing && !app.windows);
    return (playing.length ? 'Sound comes from ' + list(playing.map(one)) + '.' : 'No app is playing a sound right now.') + (rest.length ? ' Quiet at the moment: ' + list(rest.slice(0, 8).map(one)) + '.' : '') + this.whole(now);
  }

  async microphones() {
    const [found, now] = await Promise.all([this.pc.native.request('machine', { act: 'inputs' }), this.pc.native.request('machine', { act: 'volume', microphone: true })]);
    if (!found.length) return 'No microphone was found.';
    const used = found.find(({ current }) => current), rest = found.filter((item) => item !== used).map(({ name }) => name), own = this.pc.ownMicrophone?.();
    // Chromium can add the USB numbers behind the name.
    return (used ? 'The microphone is ' + used.name + (now?.muted ? ', and it is muted' : '') + '.' : 'No microphone is chosen in Windows.') +
      (own && !(used && own.startsWith(used.name)) ? ' I listen with ' + own + ', as chosen in my settings.' : '') + (rest.length ? ' There ' + (rest.length > 1 ? 'are' : 'is') + ' also ' + list(rest) + '.' : '');
  }

  async input(wanted) {
    if (!wanted) return this.microphones();
    const found = await this.pc.native.request('machine', { act: 'inputs' });
    const plain = (text) => words(text.toLowerCase().replace(/\b(?:head(?:phones?|set)|ear(?:phones?|buds?|piece)|airpods?)\b/g, 'headset').replace(/\b(?:web ?cam|camera)\b/g, 'webcam').replace(/\b(?:built[ -]?in|internal|integrated|laptop|notebook)\b/g, 'internal')
      .replace(/\b(?:mic|mike|microphones?|mikrofon|input|device|one)\b/g, '')).join(' ');
    let best;
    if (/^other\b|^(?:second|next) /.test(wanted) && found.length === 2) best = found.find(({ current }) => !current);
    else {
      const said = plain(wanted).split(' ').filter(Boolean), fits = said.length ? found.filter(({ name }) => { const has = plain(name).split(' '); return said.every((word) => has.includes(word)); }) : [];
      const [first, second] = fits.length ? [] : rank(wanted, found);
      best = fits.length === 1 ? fits[0] : first && first.score > (second?.score ?? 0) ? first.item : null;
    }
    // Two that fit equally well are for the user or the AI to choose from.
    if (!best) throw new Error(found.length ? 'It is not clear which microphone is meant. There are: ' + found.map(({ name }) => name).join('; ') + '.' : 'No microphone was found.');
    // Windows keeps speakers and microphones in one list, so the same call chooses both.
    if (!best.current) {
      await this.pc.native.request('machine', { act: 'output', id: best.id });
      if (!(await this.pc.native.request('machine', { act: 'inputs' })).some(({ id, current }) => current && id === best.id)) throw new Error('Windows did not switch to ' + best.name + '.');
    }
    const own = this.pc.ownMicrophone?.();
    return 'The microphone is ' + best.name + (best.current ? ' already.' : ' now. Apps with a microphone of their own in their settings keep that one.') + (own && !own.startsWith(best.name) ? ' I still listen with ' + own + ', as chosen in my settings.' : '');
  }
}

module.exports = { Mixer, mixerWords, mixerFact, knowApps };
