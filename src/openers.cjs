const { score } = require('./match.cjs');

// Which app opens a kind of file or link. Windows lets only the user change that, in its Settings, so the right page is opened for it.
// said: what people call the things. role: what they call the app for them. page: where the Settings of Windows 10 list them.
const KINDS = {
  link: { types: ['https'], label: 'Web links', said: '(?:web ?|internet )?(?:links?|sites?|pages?|urls?|addresses)', role: '(?:(?:web|internet) ?)?browser', page: 'Web browser' },
  mail: { types: ['mailto'], label: 'E-mail links', said: 'e-?mails?(?: (?:links?|addresses))?|mailto(?: links?)?', role: '(?:e-?)?mail(?: (?:app|client|program))?', page: 'Email' },
  pdf: { types: ['.pdf'], label: 'PDF files', said: 'pdfs?(?: (?:files?|documents?))?', role: 'pdf (?:viewer|reader|app|program|editor|opener)' },
  picture: { types: ['.jpg', '.png'], label: 'Pictures', said: '(?:pictures?|photos?|images?)(?: files?)?', role: '(?:picture|photo|image) (?:viewer|app|program|editor|opener)', page: 'Photo viewer' },
  video: { types: ['.mp4', '.mkv'], label: 'Videos', said: '(?:videos?|movies?|films?)(?: files?)?', role: '(?:video|movie|media) (?:player|app|program)', page: 'Video player' },
  song: { types: ['.mp3', '.flac'], label: 'Music files', said: '(?:music|songs?|audio)(?: files?)?', role: '(?:music|audio|song) (?:player|app|program)', page: 'Music player' },
  text: { types: ['.txt'], label: 'Text files', said: 'text (?:files?|documents?)', role: 'text editor' },
  word: { types: ['.docx'], label: 'Word documents', said: 'word (?:files?|documents?|docs?)', role: 'word processor' },
  sheet: { types: ['.xlsx'], label: 'Spreadsheets', said: '(?:spreadsheets?|excel files?)(?: files?)?', role: 'spreadsheet (?:app|program|editor)' },
  slides: { types: ['.pptx'], label: 'Presentations', said: '(?:presentations?|powerpoints?)(?: files?)?', role: 'presentation (?:app|program)' },
  zip: { types: ['.zip'], label: 'Zip files', said: '(?:zips?|archives?)(?: files?)?', role: '(?:zip|archive) (?:app|program|opener)' },
};
// Endings that people say without the dot.
const ENDINGS = 'jpe?g|png|gif|webp|svg|heic|bmp|tiff?|psd|mp[34]|mkv|mov|avi|webm|wav|flac|m4a|ogg|docx?|xlsx?|pptx?|csv|txt|rtf|odt|epub|html?|xml|json|md|log|rar|7z|iso|torrent|ics|eml';
const THING = '((?:' + Object.values(KINDS).map(({ said }) => said).join('|') + ')|(?:' + ENDINGS + ')s?(?: (?:files?|pictures?|images?|videos?|documents?))?|\\.[a-z0-9]{1,10}(?: files?)?)';
const ROLE = '(' + Object.values(KINDS).map(({ role }) => role).join('|') + ')';

// { types, label, page } for "my photos", "browser", ".blend files", or null.
function kindOf(said) {
  const plain = String(said ?? '').trim().toLowerCase().replace(/^(?:all )?(?:of )?(?:my |the )?/, '');
  for (const kind of Object.values(KINDS)) if (new RegExp('^(?:' + kind.said + '|' + kind.role + ')$').test(plain)) return kind;
  const ending = new RegExp('^(?:\\.([a-z0-9]{1,10})|(' + ENDINGS + ')s?)(?: \\w+)?$').exec(plain), type = ending?.[1] ?? ending?.[2];
  return type ? { types: ['.' + type], label: type.toUpperCase() + ' files' } : null;
}

class Openers {
  // open: opens an address of Windows. newer: Windows 11, which has a page for each app.
  constructor({ native, open, newer }) { Object.assign(this, { native, open, newer }); }

  async of(text) {
    const kind = kindOf(text || 'browser');
    if (!kind) throw new Error('That is no kind of file or link. Say one such as links, e-mail, pdf, pictures, or an ending such as .svg.');
    return { kind, found: await this.native.request('machine', { act: 'opener', types: kind.types }) };
  }

  async tell(text) {
    const { kind, found } = await this.of(text), apps = [...new Set(found.map(({ app }) => app).filter(Boolean))];
    if (!apps.length) return 'No app is set for ' + lower(kind.label) + ' on this PC.';
    if (apps.length === 1) return kind.label + ' open in ' + apps[0] + '.';
    return found.filter(({ app }) => app).map(({ type, app }) => type.slice(1).toUpperCase() + ' files open in ' + app).join(', and ') + '.';
  }

  // text: the kind, app: what the user wants for it. An AI has one field for both, as in "pdf: Firefox".
  async change({ text = '', app }) {
    const both = app === undefined && /^(.+?)\s*(?::|\b(?:in|with|to)\b)\s*(\S.*)$/i.exec(text), wanted = both ? both[2] : app, { kind, found } = await this.of(both ? both[1] : text);
    if (wanted && found.every((one) => one.app && score(wanted, one.app) >= 88)) return kind.label + ' open in ' + found[0].app + ' already.';
    const registered = this.newer && wanted ? (await this.native.request('machine', { act: 'registered' }).catch(() => [])).map((one) => ({ ...one, score: score(wanted, one.name) })).filter((one) => one.score >= 82).sort((a, b) => b.score - a.score)[0] : null;
    await this.open('ms-settings:defaultapps' + (registered ? '?registeredApp' + (registered.shared ? 'Machine' : 'User') + '=' + encodeURIComponent(registered.id) : ''));
    const choose = wanted ? 'choose ' + (registered?.name ?? wanted[0].toUpperCase() + wanted.slice(1)) : 'choose the app you want', type = kind.types[0];
    return 'Windows lets only you change this, so I opened its page for default apps. ' + (this.newer
      ? registered ? type === 'https' ? 'Press “Set default” at the top.' : 'Look for ' + type + ' there and ' + choose + '.' : 'Type ' + type + ' in the box at the top, then ' + choose + '.'
      : kind.page ? 'Under “' + kind.page + '”, ' + choose + '.' : 'Scroll down to “Choose default apps by file type”, look for ' + type + ', and ' + choose + '.');
  }
}

const lower = (label) => /^[A-Z]{2}/.test(label) || /^Word/.test(label) ? label : label[0].toLowerCase() + label.slice(1);

// What people say. Each rule covers the whole sentence, in small letters.
const PC = '(?:(?:the |my |this )?(?:computer|pc|laptop|machine|system|desktop computer|windows))';
const NOW = '(?: (?:by default|right now|at the moment|on ' + PC + '))?', MINE = '(?:all )?(?:of )?(?:my |the )?', APP = '(?:app|program|application|software)';
// Not a name: "it", "something else", "the other one".
const NAME = '((?!(?:it|this|that|these|those|something|another|a|an|the|one|my|which|what|new|private|incognito|full|separate|different|order|reverse|there|here)\\b)\\S.{1,39}?)';
const tell = (text) => ({ do: 'pc', target: 'opener', text: text || 'browser' });
const change = (text, app) => ({ do: 'pc', target: 'default app', text, app: app?.replace(/ (?:instead|please|from now on)$/, '') ?? '' });
const TELLS = [
  [new RegExp(`^(?:(?:what|which)(?: ${APP})?|what (?:is the )?${APP} that) (?:opens|(?:is used|do i use|is set|does ${PC} use) (?:for|to open|for opening)) ${MINE}${THING}${NOW}$`), (_, what) => tell(what)],
  [new RegExp(`^(?:what|which)(?: ${APP})? do(?:es)? ${MINE}${THING} open (?:in|with|up in|up with)${NOW}$`), (_, what) => tell(what)],
  [new RegExp(`^(?:(?:what|which)(?:.?s| is)|tell me|show me) (?:my |the )?(?:current )?default ${APP} (?:for|to open|for opening) ${MINE}${THING}$`), (_, what) => tell(what)],
  [new RegExp(`^(?:(?:what|which)(?:.?s| is)|tell me) (?:my |the )?(?:current )?default ${ROLE}${NOW}$|^(?:what|which) ${ROLE} is (?:my |the |set as (?:my |the )?)default${NOW}$`), (_, a, b) => tell(a ?? b)],
];
const CHANGED = [
  [new RegExp(`^(?:change|switch|set|pick|choose) (?:my |the )?default ${ROLE}(?: (?:to|as) ${NAME})?$`), (_, what, app) => change(what, app)],
  [new RegExp(`^(?:change|switch|set|pick|choose) (?:my |the )?(?:default ${APP} (?:for|to open|for opening|that opens)|(?:what|which ${APP}|what ${APP}|(?:the )?${APP} that) opens) ${MINE}${THING}(?: (?:to|as) ${NAME})?$`), (_, what, app) => change(what, app)],
  [new RegExp(`^(?:make|set|use|have) ${NAME} (?:as |to be |be )?(?:my |the )?default (?:${ROLE}|(?:${APP} )?(?:for|to open|for opening) ${MINE}${THING})$`), (_, app, role, what) => change(role ?? what, app)],
  [new RegExp(`^(?:always open ${MINE}${THING} (?:in|with|using) ${NAME}|open ${MINE}${THING} (?:in|with|using) ${NAME} (?:by default|from now on|always))$`), (_, a, b, c, d) => change(a ?? c, b ?? d)],
  [new RegExp(`^(?:make|have|let|i want|i.?d like) ${MINE}${THING} (?:to )?(?:always )?open (?:up )?(?:in|with) ${NAME}(?: (?:by default|from now on|always))?$`), (_, what, app) => change(what, app)],
  [/^(?:change|set|manage|edit|open|show(?: me)?|go to) (?:my |the )?default (?:apps?|programs?|applications?)$/, () => ({ do: 'pc', target: 'settings', text: 'defaultapps' })],
];

module.exports = { Openers, kindOf, TELLS, CHANGED };
