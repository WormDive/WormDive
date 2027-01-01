const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { rank, words } = require('./match.cjs');
const { runs } = require('./files.cjs');
const { lasting } = require('./when.cjs');

// Printers: which there are, what waits in their queues, why nothing comes out, and printing a file without opening it.
const PC = '(?:computer|pc|laptop|machine|system|windows)', MY = '(?:the |my |this |our )?', MAIN = '(?:default|main|standard|usual|primary)';
const ON = `(?: (?:of|for|on|at|in|to) ${MY}(?!(?:${PC}|moment)\\b)(.{2,40}?)(?: printer)?)?`;
const NOW = '(?: (?:right now|now|at the moment|any ?more|today|at all|again))*';
const pc = (target, more) => ({ do: 'pc', target, ...more });
const about = (target) => (_, ...names) => { const name = names.find(Boolean); return pc(target, name && !/^(?:it|this|that)$/.test(name) ? { text: name } : undefined); };

// Questions. Each covers the whole sentence, so "why won't my printer print in color" stays with the AI.
const FACTS = [
  [new RegExp(`^(?:(?:what|which|how many) printers (?:do i have|have i got|are there|can i use|does ${MY}${PC} (?:have|know)|are (?:installed|connected|set up|available))(?: (?:on|to|with) ${MY}${PC})?|(?:show|list|tell)(?: me)? (?:all )?(?:of )?${MY}(?:installed |connected |available )?printers(?: i have)?|do i have (?:a|any) printers?(?: (?:installed|connected|set up))?|is (?:a|any) printer (?:installed|connected|set up))${NOW}$`), () => pc('printers')],
  [new RegExp(`^(?:(?:what|which)(?:.?s| is)? (?:(?:printer|one) )?(?:is )?${MY}(?:current )?${MAIN} printer|which (?:of my )?printers? (?:is (?:the |my )?${MAIN}(?: one)?|do i (?:print on|use)(?: by default)?|does ${MY}${PC} (?:print on|use)(?: by default)?))${NOW}$`), () => pc('printers', { act: 'default' })],
  [new RegExp(`^(?:(?:what(?:.?s| is| are| do i have)|(?:show|read|check|list|tell)(?: me)?(?: what(?:.?s| is))?) (?:still )?(?:(?:in|on) )?${MY}(?:print(?:er|ing)?(?:.s)? (?:queue|jobs)|print spooler)${ON}|what(?:.?s| is) (?:still |currently )?(?:being printed|waiting to (?:be printed|print|get printed))${ON}|(?:is|are) (?:there )?(?:anything|something|any (?:documents|files|print jobs|jobs)) (?:still )?(?:waiting to (?:be printed|print)|in ${MY}print(?:er|ing)? queue|being printed)|(?:what|which|how many) (?:documents|files|print jobs|jobs|things) are (?:still )?(?:waiting to (?:be printed|print)|waiting (?:for|at) the printer|in ${MY}print(?:er|ing)? queue|being printed))${NOW}$`), about('print queue')],
  [new RegExp(`^(?:why (?:(?:is|are|does|do|did|can|will|won.?t|isn.?t|aren.?t|doesn.?t|don.?t|didn.?t|can.?t|cannot) )(?:(?:${MY}(.{2,40} )?printer|it|i|nothing|${MY}(?:document|file|print job|page|prints?)) )?(?:not |n.?t |refus(?:e|es|ing) to |still |always )*(?:print(?:ing|ed)?(?: anything)?|working|work|respond(?:ing)?|offline|paused|stuck|coming out(?: of ${MY}printer)?|come out(?: of ${MY}printer)?)|what(?:.?s| is) (?:wrong with|the (?:matter|problem|status) (?:with|of)|up with) ${MY}(.{2,40} )?printer|what is ${MY}printer (?:doing|waiting for)|${MY}(.{2,40} )?printer (?:is not|isn.?t|does not|doesn.?t|will not|won.?t|refuses to|stopped) (?:print(?:ing)?(?: anything)?|working|work|respond(?:ing)?)|nothing (?:is )?(?:prints|printing|comes? out of ${MY}printer|coming out of ${MY}printer)|is ${MY}(.{2,40} )?printer (?:online|offline|ready|connected|working|paused|stuck|out of paper|jammed|okay|ok)|check (?:on )?${MY}(.{2,40} )?printer|(?:show|tell) me ${MY}printer status|${MY}printer status)${NOW}$`), (found, ...names) => {
    // "Why doesn't it work" can be about anything.
    if (!/\bprint|\bpaper\b/.test(found)) return null;
    return about('printer problem')(found, ...names.map((name) => name?.trim()));
  }],
];

const STOP = '(?:cancel|stop|delete|remove|clear(?: out)?|empty|kill|end|abort|flush|purge|get rid of|throw out|unclog|clean(?: out| up)?)';
const COUNT = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const MANY = `(\\d{1,2}|${Object.keys(COUNT).join('|')})`, count = (said) => COUNT[said.toLowerCase()] ?? Number(said);
const PLACES = ['desktop', 'documents', 'downloads', 'pictures', 'videos', 'screenshots'];
const PLACE = new RegExp(`^(.+?) (?:from|in|on|inside) (?:the |my )?(${PLACES.join('|')})(?: folder)?$`, 'i');
// More than one file, or a part of one
const PART = /^(?:all|every|each|both|some|any|only|just|it|this|that|these|those|them|out|a|an|everything|something|anything|another|more|last|latest|newest|first|second|next|other|double|pages?|what|whatever)\b|\bpages?\b.*\bof\b|,|\b(?:and|or|then|but|without)\b/i;

// "Budget.pdf in my downloads": the name, and the folder if one was said.
function located(said) {
  const text = said.trim().replace(/^["“]|["”]$/g, ''), found = PLACE.exec(text), name = (found?.[1] ?? text).replace(/^["“]|["”]$/g, '').replace(/ dot (?=[a-z\d]{2,5}$)/i, '.');
  return { name, ...(found && { place: found[2].toLowerCase() }) };
}

function printFile(raw) {
  let text = /^print(?: out| off)?(?: me)? (.+)$/i.exec(raw)?.[1], amount, onto;
  if (!text) return undefined;
  const take = (pattern) => { const found = pattern.exec(text); if (found) text = text.replace(found[0], ''); return found; };
  const copies = take(new RegExp(`^${MANY} (?:more )?cop(?:y|ies) of `, 'i')) ?? take(new RegExp(` ${MANY} times$`, 'i')) ?? take(new RegExp(`,? (?:in )?${MANY} copies$`, 'i'));
  if (copies) amount = count(copies[1]);
  else if (take(/ twice$/i)) amount = 2;
  const printer = take(/ (?:on|with|using|to|through|via) (?:the |my )?([^.]{2,40}?) printer$/i) ?? take(/(?<=\.[a-z\d]{2,5}) (?:on|with|using|to|through|via) (?:the |my )?(?!(?:desktop|documents|downloads|pictures|videos|screenshots)\b)([^.]{2,40})$/i);
  // "With the color printer" can be a wish and no name. Which one it is shows when it runs.
  if (printer) onto = printer[1];
  const kind = take(/^(?:the |my |a )?(?:file|document|picture|photo|image|pdf)(?: (?:called|named))? (?=\S)/i) ?? take(/^(?:the |my )(?=\S)/i);
  const { name, place } = located(text), full = /^[a-z]:\\.+\.[a-z\d]{1,5}$/i.test(name);
  if (!full && (PART.test(name) || words(name).length > 8)) return undefined;
  // A name alone could be anything to print. With its type, or a folder that it is in, it is a file.
  const named = /\.[a-z\d]{2,5}$/i.test(name) && !runs(name);
  if (!full && !named && !place && !/file|document/i.test(kind?.[0] ?? '') || amount !== undefined && !(amount > 0 && amount <= 99)) return undefined;
  if (!full && !named && !place && /^(?:in|on|from|with|for|to)\b/i.test(name)) return undefined;
  return pc('print', { text: name + (place ? ' in ' + place : ''), ...(onto && { onto }), ...(amount > 1 && { amount }) });
}

const WORK = [
  [new RegExp(`^(?:set|make|use|choose|pick|select) (?:the |my )?(.{2,60}?)(?: printer)? (?:as |to be |be )?(?:the |my )?(?:new )?${MAIN} printer$|^(?:set|make|use|choose|pick|select) (?:the |my )?(.{2,60}?) printer (?:as |to be |be )?(?:the |my )?(?:new )?${MAIN}(?: one)?$|^(?:change|switch|set) (?:the |my )?${MAIN} printer (?:over )?to (?:the |my )?(.{2,60}?)(?: printer| one)?$|^always print (?:everything )?(?:on|with|to) (?:the |my )?(.{2,60}?)(?: printer| one)?$`), (_, ...names) => {
    const text = names.find(Boolean);
    return !/^(?:it|this|that|a|an|another|something)\b|\b(?:and|or|if|when|unless)\b/.test(text) && pc('default printer', { text });
  }],
  [new RegExp(`^${STOP} (?:(all|everything|every) )?(?:of )?(?:the |my |those |these |that |this )?(?:(?:old|last|current|pending|waiting|remaining) )?(?:(stuck|hanging|hung|frozen|blocked|jammed|failed) )?(?:(?:old|pending|waiting) )?(?:print(?:er|ing)? (queue|spooler|jobs?|documents?|tasks?|list)|(prints|print|printing)|(printer))${ON}$|^${STOP} (everything|all|all (?:the )?(?:jobs|documents|files)|whatever is(?: stuck)?) (?:in|from|on|at|waiting in) (?:the |my )?(?:print(?:er|ing)? ?(?:queue|spooler)?)$|^${STOP} (?:all )?(?:the |my |those |these )?(?:(stuck|waiting|old|pending) )?(?:documents?|files?|pages) (?:(?:that (?:is|are) )?(stuck|waiting) )?(?:in|at|on|from) (?:the |my )?(?:printer|print(?:er|ing)? queue)$|^${STOP} printing (everything|(?:.{2,80}\\.[a-z\\d]{2,5}))$`), (said, all, stuck, what, alone, printer, onto, everything, before, after, name) => {
    const held = before ?? after;
    // "Remove the printer" and "clean the printer" are about the printer itself.
    if ((printer || alone && alone !== 'printing' && alone !== 'prints' && /^(?:clean|end|empty|clear)/.test(said)) && !/^(?:cancel|stop|abort)\b/.test(said)) return null;
    const text = stuck || held === 'stuck' || /stuck/.test(everything ?? '') ? 'stuck' : name && name !== 'everything' ? name : all || everything || held || name || !(what || alone || printer) || /^(?:queue|spooler|list|jobs|documents|tasks)$/.test(what) || alone === 'prints' ? 'all' : undefined;
    return pc('cancel prints', { ...(text && { text }), ...(onto && { onto }) });
  }],
];

const match = (rules, text) => {
  const small = text.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();
  for (const [pattern, make] of rules) { const found = pattern.exec(small), made = found && make(...found); if (made) return made; }
  return undefined;
};
const printerFact = (text) => /print|paper/i.test(text) ? match(FACTS, text) : undefined;
const printerWork = (text) => /print/i.test(text) ? match(WORK, text) ?? printFile(text.trim()) : undefined;

// These only make a file, whatever they are called.
const FILE_ONLY = /^(?:portprompt|nul|file|shrfax|xpsport|onenote|microsoft\.office)\b|\b(?:pdf|xps|fax|onenote|document writer|image writer)\b/i;
const onPaper = ({ name, port, driver }) => !FILE_ONLY.test(port) && !FILE_ONLY.test(driver) && !(FILE_ONLY.test(name) && !port);
const some = (number, what) => number + ' ' + what + (number === 1 ? '' : 's');
const quote = (name) => '“' + (name || 'a document without a name').slice(0, 80) + '”';
const list = (names) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1);
const named = (jobs) => list([...jobs.slice(0, 6).map(({ name }) => quote(name)), ...(jobs.length > 6 ? [jobs.length - 6 + ' more'] : [])]);
const declined = () => Object.assign(new Error('The user declined this step. Do not retry it.'), { declined: true });

// What Windows reports, as [what is wrong, what helps]. printer: bits of the printer. job: bits of a document that waits.
const TROUBLE = [
  { printer: 0x1, says: 'is paused', helps: 'Resume it in its queue in Windows.' },
  { printer: 0x8, says: 'has a paper jam', helps: 'Take the stuck paper out.' },
  { printer: 0x10, job: 0x40, says: 'is out of paper', helps: 'Put paper in.' },
  { printer: 0x40, says: 'has a problem with its paper', helps: 'Check the paper tray.' },
  { printer: 0x400000, says: 'has a door open', helps: 'Close it.' },
  { printer: 0x40000, says: 'is out of ink or toner', helps: 'Put in a new cartridge.' },
  { printer: 0x800, says: 'has a full output tray', helps: 'Take the pages out.' },
  { printer: 0x20, says: 'waits for paper to be fed by hand', helps: 'Put a sheet in the manual feed.' },
  { printer: 0x200000, says: 'has no memory left for this document', helps: 'Turn it off and on.' },
  { printer: 0x80 | 0x1000 | 0x800000, job: 0x20, offline: true, says: 'is offline', helps: 'Check that it is on and connected to this PC or the network.' },
  { printer: 0x100000, job: 0x400, says: 'needs you to do something at the printer', helps: 'Look at its display.' },
  { job: 0x200, says: 'has a driver that cannot print what is waiting', helps: 'Cancel that document and print it again.' },
];
const QUIETLY = { printer: 0x2, job: 0x2, says: 'reports an error without saying which', helps: 'Look at its display, or turn it off and on.' };
function troubles({ answers, status, offline, jobs }) {
  if (!answers) return [{ says: 'does not answer', helps: 'Check that it is on and connected.' }];
  const has = (one) => !!(status & (one.printer ?? 0)) || one.offline && offline || jobs.some((job) => job.status & (one.job ?? 0));
  const found = TROUBLE.filter(has);
  return found.length || !has(QUIETLY) ? found : [QUIETLY];
}
const printing = ({ status, jobs }) => !!(status & 0x400) || jobs.some((job) => job.status & 0x10);
const SLOW = 10; // Minutes. A document that waits this long is not only in a line.

class Printers {
  // native: the desktop helper. folder: name => path. wait: pauses, so that tests need not.
  constructor(options) { Object.assign(this, { wait: delay, now: Date.now }, options); }

  ask(act, more) { return this.native.request('machine', { act, ...more }); }

  async all() {
    const found = await this.ask('printers');
    if (!found.service) throw new Error('The print service of Windows, called Print Spooler, is not running, so nothing can print. Start it under Services in Windows, or restart the PC.');
    return { ...found, printers: found.printers.map((printer) => ({ ...printer, paper: onPaper(printer), standard: printer.name === found.standard })) };
  }

  // The one that is meant. Two that fit equally well are for the user or the AI to choose from.
  pick(printers, said) {
    const paper = printers.filter((printer) => printer.paper);
    if (/^other(?: one)?$/i.test(said)) { const others = paper.filter((printer) => !printer.standard); if (others.length === 1) return others[0]; }
    const wanted = said.replace(/^(?:the|my) |\bprinter\b/gi, '').trim() || said, [first, second] = rank(wanted, printers);
    // A longer name fits no less than a shorter one.
    const whole = printers.filter(({ name }) => words(wanted).every((word) => words(name).includes(word))).length;
    if (!first || first.score < 100 && (whole > 1 || !whole && second?.score > first.score - 10)) throw new Error(printers.length ? 'It is not clear which printer is meant. There are: ' + printers.map(({ name }) => name).join('; ') + '.' : 'No printer is set up on this PC.');
    return first.item;
  }

  async do(step, ask) {
    const text = (step.text ?? '').trim();
    switch (step.target) {
      case 'printers': return this.list(step.act === 'default' || text === 'default');
      case 'print queue': return this.queue(text);
      case 'printer problem': return this.problem(text);
      case 'default printer': return text ? this.choose(text) : this.list(true);
      case 'cancel prints': return this.cancel(text, step.onto, ask);
      case 'print': return this.print(step, ask);
      default: throw new Error('Unknown request to the printers.');
    }
  }

  async list(only) {
    const { printers, standard, managed } = await this.all(), first = printers.find((printer) => printer.standard);
    if (!printers.length) return 'No printer is set up on this PC.';
    if (only) return standard ? 'Your default printer is ' + standard + (first && !first.paper ? ', which only saves files' : '') + '.' + (managed ? ' Windows changes it to the one you used last.' : '') : 'No printer is the default.';
    const paper = printers.filter((printer) => printer.paper), files = printers.filter((printer) => !printer.paper);
    const told = paper.map((printer) => { const [wrong] = troubles(printer); return printer.name + (wrong ? ', which ' + wrong.says : ''); });
    return (paper.length ? 'You have ' + some(paper.length, 'printer') + ': ' + told.join('; ') + '.' : 'You have no printer for paper.') + (files.length ? ' ' + list(files.map(({ name }) => name)) + ' only ' + (files.length === 1 ? 'saves' : 'save') + ' or send' + (files.length === 1 ? 's' : '') + ' files.' : '') + (standard ? ' The default is ' + standard + '.' : ' None is the default.');
  }

  async queue(said) {
    const { printers } = await this.all(), from = said ? [this.pick(printers, said)] : printers, busy = from.filter(({ jobs }) => jobs.length);
    const silent = from.filter(({ answers }) => !answers), missing = silent.length ? ' ' + list(silent.map(({ name }) => name)) + (silent.length === 1 ? ' does' : ' do') + ' not answer.' : '';
    if (!busy.length) return 'Nothing is waiting to be printed' + (said ? ' on ' + from[0].name : '') + '.' + missing;
    return busy.map((printer) => {
      const one = (job) => quote(job.name) + ' (' + [job.pages > 0 && some(job.pages, 'page'), job.status & 0x10 ? 'printing now' : job.status & 0x1 ? 'paused' : job.status & 0x4 ? 'being removed' : job.minutes > 0 && 'since ' + lasting(job.minutes * 60_000)].filter(Boolean).join(', ') + ')';
      const [wrong] = troubles(printer);
      return some(printer.jobs.length, 'document') + (printer.jobs.length === 1 ? ' is' : ' are') + ' on ' + printer.name + ': ' + printer.jobs.slice(0, 8).map(one).join(', ').replaceAll(' ()', '') + (printer.jobs.length > 8 ? ', and ' + (printer.jobs.length - 8) + ' more' : '') + '.' + (wrong ? ' It ' + wrong.says + '. ' + wrong.helps : '');
    }).join(' ') + missing;
  }

  // Why nothing comes out: of the printer that was named, else where something waits, else the default one.
  async problem(said) {
    const { printers, standard } = await this.all(), paper = printers.filter((printer) => printer.paper), main = printers.find((printer) => printer.standard);
    if (!printers.length) return 'No printer is set up on this PC. Add one in Windows Settings under Printers.';
    if (!said && !paper.length) return 'This PC has no printer for paper, only ' + list(printers.map(({ name }) => name)) + '. Add yours in Windows Settings under Printers.';
    const busy = paper.filter(({ jobs }) => jobs.length);
    const from = said ? [this.pick(printers, said)] : busy.length ? busy.slice(0, 3) : main?.paper ? [main] : paper.slice(0, 3);
    const answers = from.map((printer) => {
      const wrong = troubles(printer), { jobs } = printer, held = jobs.filter((job) => job.status & 0x1), old = jobs.find((job) => job.minutes >= SLOW);
      const waits = jobs.length ? ' ' + some(jobs.length, 'document') + (jobs.length === 1 ? ' is' : ' are') + ' waiting for it.' : '';
      if (wrong.length) return printer.name + ' ' + list(wrong.map(({ says }) => says)) + '. ' + wrong.map(({ helps }) => helps).join(' ') + waits;
      if (held.length) return printer.name + ' is fine, but ' + (held.length === 1 ? quote(held[0].name) + ' is' : some(held.length, 'document') + ' are') + ' paused in its queue. Resume ' + (held.length === 1 ? 'it' : 'them') + ' there, or cancel and print again.';
      if (printing(printer) && !old) return printer.name + ' is printing now.' + waits;
      if (old) return printer.name + ' reports no problem, but ' + quote(old.name) + ' has been waiting for ' + lasting(old.minutes * 60_000) + '. Turn the printer off and on. If that does not help, say “clear the print queue” and print again.';
      return printer.name + ' reports no problem' + (printer.status & 0x20000 ? ', but it is low on ink or toner' : '') + '.' + (waits || ' Nothing is waiting for it.');
    });
    // What was sent to another printer never comes out of this one.
    const elsewhere = main && !from.some((printer) => printer.standard) && !busy.length ? ' Your default printer is ' + standard + (main.paper ? '' : ', which only saves files') + ', so what you print goes there unless you choose another one.' : !main ? ' No printer is the default, so an app may not know where to print.' : '';
    return answers.join(' ') + elsewhere;
  }

  async choose(said) {
    const { printers, managed } = await this.all(), printer = this.pick(printers, said);
    if (!printer.standard && (await this.ask('default printer', { name: printer.name })).standard !== printer.name) throw new Error('Windows did not keep ' + printer.name + ' as the default printer.');
    return printer.name + (printer.standard ? ' is already' : ' is now') + ' your default printer.' + (managed ? ' Windows is set to manage the default by itself, so it can change again when you print on another one.' : '');
  }

  async cancel(said, onto, ask) {
    const { printers } = await this.all(), from = onto ? [this.pick(printers, onto)] : printers;
    const waiting = from.flatMap((printer) => printer.jobs.filter((job) => !(job.status & 0x4)).map((job) => ({ ...job, printer }))), mine = waiting.filter((job) => job.mine);
    if (!waiting.length) return from.some(({ jobs }) => jobs.length) ? 'Windows is already removing what was there. If it stays, turn the printer off and on.' : 'Nothing is waiting to be printed' + (onto ? ' on ' + from[0].name : '') + '.';
    if (!mine.length) return 'What is waiting there was sent by other people, so it stays.';
    let jobs = mine;
    if (said === 'stuck') {
      const stuck = mine.filter((job) => job.minutes >= SLOW || job.status & 0x662 || troubles({ ...job.printer, jobs: [] }).length);
      // The user sees it stuck, even if Windows does not.
      if (stuck.length) jobs = stuck;
    } else if (said && !/^(?:all|everything)$/i.test(said)) {
      const wanted = words(said);
      jobs = mine.filter(({ name }) => { const has = words(name); return wanted.every((word) => has.includes(word)); });
      if (!jobs.length) return 'No document called ' + quote(said) + ' is waiting. There ' + (mine.length === 1 ? 'is ' : 'are ') + named(mine) + '.';
    } else if (!said && mine.length > 1) return some(mine.length, 'document') + ' are waiting: ' + named(mine) + '. Say which one to cancel, or “cancel all print jobs”.';
    const places = list([...new Set(jobs.map(({ printer }) => printer.name))]);
    if (!await ask((jobs.length === 1 ? 'Cancel printing ' : 'Cancel printing these ' + jobs.length + ' documents: ') + named(jobs) + ' on ' + places + '?', true)) throw declined();
    let refused = 0;
    for (const printer of from) {
      const ids = jobs.filter((job) => job.printer === printer).map(({ id }) => id);
      if (ids.length) refused += (await this.ask('cancel prints', { name: printer.name, ids })).refused;
    }
    await this.wait(1500);
    const after = await this.all(), left = jobs.filter((job) => after.printers.some((printer) => printer.name === job.printer.name && printer.jobs.some(({ id }) => id === job.id))).length - refused;
    if (refused) throw new Error('Windows did not let WormDive cancel ' + (refused === jobs.length ? 'that' : refused + ' of ' + jobs.length + ' documents') + '.');
    return left > 0 ? 'Cancelled, but Windows is still removing ' + some(left, 'document') + '. If ' + (left === 1 ? 'it stays' : 'they stay') + ', turn the printer off and on.' : jobs.length === 1 ? 'Cancelled ' + quote(jobs[0].name) + '. What the printer already has may still come out.' : 'Cancelled ' + jobs.length + ' documents.';
  }

  async find(said) {
    // A network path would send the Windows sign-in to another computer.
    if (/^[\\/]{2}/.test(said)) throw new Error('Use a file on this PC.');
    if (/^[a-z]:[\\/]/i.test(said)) {
      if (!await fs.stat(said).then((item) => item.isFile(), () => false)) throw new Error('That file was not found.');
      return path.normalize(said);
    }
    const { name, place } = located(said);
    if (/[\\/:*?"<>|]/.test(name)) throw new Error('Name the file as it is called, or give its full path.');
    const roots = [...new Set((place ? [place] : ['desktop', 'documents', 'downloads', 'pictures']).map((one) => this.folder(one)))];
    const direct = [];
    for (const root of roots) if (await fs.stat(path.join(root, name)).then((item) => item.isFile(), () => false)) direct.push(path.join(root, name));
    if (direct.length === 1) return direct[0];
    const plain = (text) => words(text).join(' '), type = runs(name) ? '' : path.extname(name).toLowerCase(), stem = type ? name.slice(0, -type.length) : name;
    const { files } = direct.length ? { files: direct.map((file) => ({ path: file })) } : await this.native.request('findFiles', { words: words(stem).slice(0, 8), roots, kind: 'file', contents: false, days: 0, order: 'newest' });
    const fits = files.map((file) => file.path).filter((file) => !type || path.extname(file).toLowerCase() === type), exact = fits.filter((file) => plain(path.parse(file).name) === plain(stem));
    const found = exact.length ? exact : fits;
    if (!found.length) throw new Error('No file called ' + quote(name) + ' was found' + (place ? ' in ' + place : '') + '.');
    if (found.length > 1) throw new Error('Several files fit: ' + found.slice(0, 5).join('; ') + (found.length > 5 ? '; and more' : '') + '. Say which one to print, with its folder.');
    return found[0];
  }

  async print(step, ask) {
    if (!step.text) throw new Error('Name the file to print.');
    const copies = step.amount ?? 1;
    if (copies < 1) throw new Error('Say how many copies to print.');
    const file = await this.find(step.text.trim().replace(/^["“]|["”]$/g, '')), { printers, standard } = await this.all();
    const printer = step.onto ? this.pick(printers, step.onto) : printers.find((one) => one.standard);
    if (!printer) throw new Error(printers.length ? 'No printer is the default. Say which one to use: ' + printers.map(({ name }) => name).join('; ') + '.' : 'No printer is set up on this PC.');
    const name = quote(path.basename(file)), { way, pages } = await this.ask('printable', { file });
    if (!way) throw new Error('No app on this PC prints this kind of file without opening it. Open it and print it there.');
    if (way.startsWith('app') && copies > 1) throw new Error('The app for this kind of file prints one copy at a time. Open it to print more.');
    if (way === 'app default' && printer.name !== standard) throw new Error('The app for this kind of file prints only on the default printer. Open it to choose another one.');
    const [wrong] = printer.paper ? troubles(printer) : [];
    const question = 'Print ' + (copies > 1 ? copies + ' copies of ' : '') + name + (pages > 0 ? ' (' + some(pages, 'page') + (copies > 1 ? ' each)' : ')') : '') + ' on ' + printer.name + '?' + (printer.paper ? '' : ' It saves or sends a file and uses no paper.') + (wrong ? ' It ' + wrong.says + ', so this may have to wait.' : '');
    if (!await ask(question, true)) throw declined();
    let sent = await this.ask('print', { file, name: printer.name, copies });
    // A long document takes its time.
    for (const until = this.now() + 600_000; sent.going && this.now() < until;) { await this.wait(1000); sent = await this.ask('printing'); }
    if (sent.going) return name + ' is very long and is still being sent to ' + printer.name + '.';
    const hint = wrong ? ' It ' + wrong.says + ', so it prints later. ' + wrong.helps : '';
    if (!sent.app) return 'Sent ' + name + ' to ' + printer.name + '.' + hint;
    // Another app does this one, so only its place in the queue tells whether it worked.
    const before = new Set(printer.jobs.map(({ id }) => id));
    for (let tries = 0; tries < 12; tries++) {
      await this.wait(1000);
      const now = (await this.all()).printers.find((one) => one.name === printer.name);
      if (now?.jobs.some(({ id }) => !before.has(id))) return 'Sent ' + name + ' to ' + printer.name + '.' + hint;
    }
    return 'The app for ' + name + ' was told to print it, but nothing was seen in the queue of ' + printer.name + '. It may have been quick, or the app may have a question.';
  }
}

module.exports = { Printers, printerFact, printerWork };
