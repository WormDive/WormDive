const fs = require('node:fs');
const { compact, rank } = require('./match.cjs');
const { known } = require('./shapes.cjs');

// Which app of this PC suits a kind of work when the user names none. What is installed is looked up when it is needed,
// and what the user likes or turns down is remembered. Everyone has other apps, so Windows says which ones there are:
// types: files that only apps for this work open. named: words in the names of such apps. theirs: the app the user chose for those files comes first.
// apps is only an order for well-known ones. It never keeps another app out.
const KINDS = {
  draw: { label: 'drawing', types: ['.kra', '.xcf', '.clip', '.psd', '.pdn', '.ora', '.aseprite', '.mdp', '.sai2', '.afdesign', '.cdr'], named: /\b(?:paint|draw|drawing|sketch|sketchbook|doodle|pixel art|illustrator|whiteboard)\b/i, opens: true, said: /\b(?:draw|paint|sketch|doodl)(?:ing|ings)?\b/i, apps: ['Paint', 'Krita', 'paint.net', 'GIMP', 'Clip Studio Paint', 'MediBang Paint', 'Inkscape', 'Adobe Photoshop', 'Adobe Illustrator', 'Paint 3D'], why: 'I can draw in it directly',
    asks: /^(?:draw|sketch|doodle)(?: (?:me|us))? (?!(?:the |a )?(?:line|conclusion|attention|lots?|names?|cards?)\b)\S|^paint (?:me|us|a|an|the|some|my)\b(?! (?:wall|room|house) (?:red|blue|green|white))|^(?:make|create|do)(?: (?:me|us))? (?:a|an|another) (?:\w+ ){0,3}(?:drawing|sketch|doodle|painting) of\b/i },
  sheet: { label: 'spreadsheets', types: ['.xlsx', '.ods'], theirs: true, named: /\b(?:spreadsheets?|sheets|calc)\b/i, opens: true, said: /\bspreadsheets?\b/i, apps: ['Excel', 'LibreOffice Calc', 'OpenOffice Calc', 'ONLYOFFICE', 'WPS Spreadsheets'], why: 'I can fill in its cells directly', asks: /^(?:make|create|start|build|set up)(?: (?:me|us))? (?:a|an|another) (?:\w+ ){0,3}spreadsheet\b/i },
  slides: { label: 'presentations', types: ['.pptx', '.odp'], theirs: true, named: /\b(?:presentations?|slides|impress)\b/i, opens: true, said: /\b(?:presentations?|slide ?shows?|slides)\b/i, apps: ['PowerPoint', 'LibreOffice Impress', 'OpenOffice Impress', 'ONLYOFFICE', 'WPS Presentation'], why: 'I can work in it directly', asks: /^(?:make|create|start|build)(?: (?:me|us))? (?:a|an|another) (?:\w+ ){0,3}(?:presentation|slide ?show|slide deck)\b/i },
  photo: { label: 'editing pictures', types: ['.psd', '.xcf', '.pdn', '.afphoto'], named: /\b(?:photo|image) (?:editor|studio)\b/i, said: /\b(?:photo|picture|image) edit|edit(?:ing)? (?:photos|pictures|images)\b/i, apps: ['Adobe Photoshop', 'GIMP', 'paint.net', 'Affinity Photo', 'Photos', 'Paint'], asks: /^(?:edit|crop|resize|rotate|retouch) (?:this |that |my |the |a )?(?:\w+ )?(?:photo|picture|image)\b/i },
  music: { label: 'music', types: ['.mp3', '.flac', '.m3u'], named: /\bmusic\b/i, said: /\b(?:music|songs?|playlists?)\b/i, apps: ['Spotify', 'YouTube Music', 'Apple Music', 'iTunes', 'Media Player', 'Windows Media Player'], asks: /^(?:play|put on) (?:some |my |the |a )?(?:\w+ ){0,3}(?:music|songs?|album|playlist)\b/i },
};
// The app, a place in it, or something in front is named, so nothing has to be chosen.
const NAMED = /\b(?:in|on|with|using|into) (?:the |my |a |an )?(?:[A-Z][\w.]+|website|browser|web|app|board|whiteboard|canva|discord|word|excel|paint|figma|this|that|here|it)\b|\b(?:website|online)\b|\b(?:on|over|around|under|next to) (?:this|that|it|the)\b/;
const POLITE = /^(?:(?:um+|uh+|oh|yeah|yes|so|okay|ok|hey|yo|well|now|then|and|also|please|just|(?:can|could|would|will) you|(?:why don.?t|how about) (?:you|we)|i(?:.?d| would)? (?:(?:just|really|only|kinda|also) )*(?:want|need|like|love|wanna have) (?:for )?you to|you (?:should|could|can)|try to|try and|go ahead and|go and|let.?s|let us|maybe|actually|real quick|quickly)[\s,.!]+)+/i;
const plain = (text) => String(text).split(/(?<=[.!?])\s+/).map((part) => part.replace(POLITE, '')).filter(Boolean);
const list = (names) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1);

// The kind of work a request asks for, unless it says itself where to do it.
const workOf = (text) => { for (const part of plain(text).flatMap((said) => said.split(/,?\s+(?:and|then)\s+|,\s*/i))) for (const [kind, { asks }] of Object.entries(KINDS)) if (asks.test(part)) return kind; return null; };
const kindOf = (text) => NAMED.test(text) || /^\W*(?:how(?! about (?:you|we)\b)|why(?! don.?t (?:you|we)\b)|what|should|would it|do you)\b[^.!?]*\?\W*$/i.test(text) ? null : workOf(text);

const APP = String.raw`(?<app>(?:this|that|the|your)(?: (?:app|one|program))?|it|(?:the )?(?:microsoft |ms )?[\w.+-]+(?: [\w.+-]+){0,2}?)`;
const WORK = String.raw`(?: (?:for|to|when i|when you) (?<work>[\w ]{3,40}))?`;
const END = String.raw`(?: (?:anymore|any more|please|at all|either|though))*$`;
const NO = [
  String.raw`(?:i )?(?:really )?(?:don.?t|do not|never|stop) (?:want (?:you )?to |wanna )?(?:do|draw|make|paint|have|play|write)(?:ing)? (?:it|this|that) (?:in|on|with|using) ${APP}${END}`,
  String.raw`(?:i )?(?:really )?(?:don.?t|do not|never) (?:want (?:you )?to |wanna )?(?:like|use|want|open)(?: to use)?(?: using)? ${APP}${WORK}${END}`,
  String.raw`(?:i hate|stop using|anything but|not (?:in|on|with)|no more) ${APP}${WORK}${END}`,
].map((source) => new RegExp('^' + source, 'i'));
const YES = [
  String.raw`(?:i (?:want|wanna|would like)(?: to)? |i.?d (?:like|rather)(?: to)? |let.?s )?(?:do|draw|make|paint|play|write|try|use|open) (?:it |this |that )?(?:(?:in|on|with|using) )?${APP} instead${END}`,
  String.raw`(?:i (?:want|wanna)(?: to)? |i.?d (?:like|rather)(?: to)? )(?:do|draw|make|paint|play|write) (?:it|this|that) (?:in|on|with|using) ${APP}${END}`,
  String.raw`(?:from now on,? )?(?:always |only )(?:use|open) ${APP}${WORK}${END}`, String.raw`(?:from now on,? )?use ${APP} for (?<work>[\w ]{3,40})${END}`,
  String.raw`i (?:prefer|like) ${APP} (?:better|more|for (?<work>[\w ]{3,40}))${END}`, String.raw`i.?d? (?:would )?prefer ${APP}${END}`, String.raw`(?:you can )?use ${APP} again${END}`,
].map((source) => new RegExp('^' + source, 'i'));
const SITE = /^(?:a |the |some )?(?:web ?site|web|browser|internet|online)$/i;

class AppChoice {
  // installed(): the names of the apps on this PC. handlers(types): which of them open such files, and which the user chose for that.
  // skip(name): apps that open nearly everything, such as browsers and AI apps.
  constructor({ file, installed, handlers = async () => ({ names: [], chosen: [] }), skip = async () => false, onProblem = () => {} }) {
    Object.assign(this, { file, installed, handlers, skip, onProblem });
    this.asked = new Map();
    this.kept = {};
    // What was answered when something could be done in several ways. See ways.cjs.
    this.ways = {};
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const kind of Object.keys(KINDS)) {
        const { use, avoid, site, told } = saved?.[kind] ?? {};
        this.kept[kind] = { ...(typeof use === 'string' && { use }), avoid: Array.isArray(avoid) ? avoid.filter((name) => typeof name === 'string').slice(0, 30) : [], ...(site === true && { site }), ...(told === true && { told }) };
      }
      for (const [action, answer] of Object.entries(saved?.ways ?? {}).slice(0, 200)) if (answer && typeof answer === 'object')
        this.ways[action] = { ...(typeof answer.use === 'string' && { use: answer.use }), ...Object.fromEntries(['avoid', 'paid'].filter((name) => Array.isArray(answer[name])).map((name) => [name, answer[name].filter((id) => typeof id === 'string').slice(0, 20)])) };
      for (const [app, tools] of Object.entries(saved?.shapes ?? {})) if (Array.isArray(tools)) known.set(app, tools.filter((name) => typeof name === 'string').slice(0, 200));
    } catch (error) { if (error.code !== 'ENOENT') onProblem('The preferred apps could not be read. ' + error.message); }
  }

  of(kind) { return this.kept[kind] ??= { avoid: [] }; }

  save() {
    try { fs.writeFileSync(this.file + '.new', JSON.stringify({ ...this.kept, ways: this.ways, shapes: Object.fromEntries(known) })); fs.renameSync(this.file + '.new', this.file); }
    catch (error) { this.onProblem('The preferred apps could not be saved. ' + error.message); }
  }

  // The shape tools of an app, read once. null: they have changed.
  learnShapes(app, names) {
    if (names?.length) known.set(app, names); else known.delete(app);
    this.save();
  }

  // The installed apps for a kind of work, the most fitting first.
  async candidates(kind) {
    const { apps, types, named, theirs } = KINDS[kind], names = await this.installed();
    if (!this.asked.has(kind) || Date.now() - this.asked.get(kind).at > 600_000) {
      const { names: open, chosen } = await this.handlers(types).catch(() => ({ names: [], chosen: [] }));
      const odd = new Set();
      for (const name of open) if (await this.skip(name)) odd.add(name);
      this.asked.set(kind, { at: Date.now(), open: open.filter((name) => !odd.has(name)), chosen: chosen.filter((name) => !odd.has(name)) });
    }
    const { open, chosen } = this.asked.get(kind);
    const has = (name) => names.find((found) => compact(found) === compact(name)) ?? names.find((found) => compact(found) === compact('Microsoft ' + name) || compact(found).startsWith(compact(name)) && /\d/.test(found.slice(name.length)));
    const inOrder = [...(theirs ? chosen : []), ...apps, ...open, ...names.filter((name) => named.test(name) && !/\b(?:uninstall|manual|help|readme|website|settings)\b/i.test(name))];
    return [...new Set(inOrder.map(has).filter(Boolean))];
  }

  // app: what to use. denied: installed ones that the user turned down, when none is left. site: the user wants a website.
  async pick(kind) {
    const { use, avoid, site, told } = this.of(kind);
    if (site) return { app: null, site: true };
    const kept = use && (await this.installed()).find((name) => compact(name) === compact(use));
    if (kept) return { app: kept };
    const there = await this.candidates(kind), left = there.filter((name) => !avoid.some((other) => compact(other) === compact(name)));
    // A question is asked once. After that the user's no is final.
    return left.length ? { app: left[0] } : { app: null, ...(there.length && !told && { denied: there }) };
  }

  // One question, never a discussion.
  question(kind, denied) {
    const { label, why } = KINDS[kind], [best] = denied;
    this.of(kind).told = true;
    this.save();
    return { best, choices: ['Use ' + best, 'Use a website', 'Never mind'],
      text: 'You turned down ' + list(denied) + ', and there is no other app for ' + label + ' on this PC. ' + best + ' still suits this best' + (why ? ', because ' + why : '') + '. Use it, or a website?' };
  }

  accept(kind, app) {
    const kept = this.of(kind);
    if (app) { kept.use = app; kept.avoid = kept.avoid.filter((name) => compact(name) !== compact(app)); delete kept.site; } else { kept.site = true; delete kept.use; }
    this.save();
  }

  // "I don't like Paint", "use Krita instead". last: { kind, app } of the task that is running or has just ended.
  // Null when it is not about the choice of an app.
  async learn(text, last) {
    if (text.length > 160) return null;
    const names = await this.installed();
    let found = null;
    for (const part of plain(text).flatMap((sentence) => sentence.split(/,\s*(?:but |and )?|\s+(?:but|and)\s+(?=use|i |do|draw|try)/i))) {
      const said = part.trim().replace(/^(?:no|nope|nah|actually|wait)[\s,.]+/i, '').replace(/[.!?,]+$/, '');
      const yes = YES.map((pattern) => pattern.exec(said)).find(Boolean), no = !yes && NO.map((pattern) => pattern.exec(said)).find(Boolean), match = yes || no;
      if (!match) continue;
      const { app, work } = match.groups, pointed = /^(?:this|that|the|your|it)(?: (?:app|one|program))?$/i.test(app);
      // "I don't like it" is about the result, not about the app.
      if (pointed && !/(?:app|program)$/i.test(app) && !/\b(?:in|on|with|using) (?:this|that|it)$/i.test(said)) continue;
      const site = SITE.test(app), wanted = app.replace(/^(?:the|microsoft|ms) /i, '');
      const known = pointed ? last?.app : site ? null : rank(wanted, names.map((name) => ({ name })))[0];
      const name = pointed ? known : known?.score >= 84 ? known.item.name : null;
      const kind = work ? Object.keys(KINDS).find((key) => KINDS[key].said.test(work)) : last?.kind ?? (name && await this.kindFor(name)) ?? null;
      if (!kind || !name && !site) continue;
      const kept = this.of(kind);
      if (yes) this.accept(kind, site ? null : name);
      else if (site) delete kept.site;
      else { kept.avoid = [...kept.avoid.filter((other) => compact(other) !== compact(name)), name]; if (kept.use && compact(kept.use) === compact(name)) delete kept.use; this.save(); }
      found = { kind, ...(yes ? { use: site ? 'a website' : name } : { avoid: site ? 'a website' : name }), ...(found?.avoid && yes && { avoid: found.avoid }) };
    }
    return found;
  }

  async kindFor(name) {
    for (const kind of Object.keys(KINDS)) if ((await this.candidates(kind)).some((other) => compact(other) === compact(name))) return kind;
    return null;
  }

  // For the AI, when it has to do the work.
  note(kind) {
    const { avoid, site } = this.of(kind);
    return [avoid.length && 'The user does not want ' + list(avoid) + ' for ' + KINDS[kind].label + '.', site && 'The user prefers a website for ' + KINDS[kind].label + '.'].filter(Boolean).join(' ');
  }
}

module.exports = { AppChoice, kindOf, workOf, KINDS };
