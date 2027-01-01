const { score, rank, compact } = require('./match.cjs');

// Which apps start with Windows, and switching that on or off. An entry is only marked, as the Task Manager does it, so nothing is lost.
const quote = (name) => '“' + name + '”';
const list = (names, most = 15) => names.slice(0, most).join(', ') + (names.length > most ? ', and ' + (names.length - most) + ' more' : '');
const declined = () => Object.assign(new Error('The user declined this step. Do not retry it.'), { declined: true });
// Below this a name is only a little alike.
const LIKE = 72;
const OPEN = 'Say “open startup settings” to see the page for it.';

// What people call an entry: the name the program gives itself, or the name of the entry without the kind of installer in front.
const shown = (entry) => entry.label || entry.name.replace(/^(?:electron\.app|com\.squirrel)\./i, '').replace(/_[0-9a-f]{16,}$/i, '');

class Startup {
  // native: does the work. apps(): the installed apps as [{ id, name }].
  constructor({ native, apps = async () => [] }) { Object.assign(this, { native, apps }); }

  async entries() {
    const [found, apps] = [await this.native.request('machine', { act: 'startup' }), await this.apps().catch(() => [])];
    // An app from the Store is known to people by its name in the Start menu. One without that has no window of its own.
    return found.map((entry) => entry.family ? { ...entry, label: apps.find(({ id }) => id.toLowerCase().startsWith(entry.family.toLowerCase() + '!'))?.name } : entry)
      .filter((entry) => !entry.family || entry.label).map((entry) => ({ ...entry, label: shown(entry) }));
  }

  async list() {
    const all = await this.entries(), names = (on) => [...new Set(all.filter((entry) => entry.on === on).map(({ label }) => label))];
    const on = names(true), off = names(false).filter((name) => !on.includes(name));
    return (on.length ? on.length + (on.length === 1 ? ' app starts' : ' apps start') + ' with Windows: ' + list(on) + '.' : 'No app starts with Windows.') + (off.length ? ' Switched off: ' + list(off, 8) + '.' : '');
  }

  // All entries of the one app that is meant, [] for none. Two apps that fit equally well are for the user or the AI to choose from.
  meant(said, all) {
    const fits = all.map((entry) => ({ entry, score: Math.max(...[entry.label, entry.name, entry.file ?? ''].map((name) => score(said, name))) })).filter((one) => one.score >= LIKE).sort((a, b) => b.score - a.score);
    const best = fits.filter((one) => one.score === fits[0].score).map(({ entry }) => entry), names = [...new Set(best.map(({ label }) => label))];
    if (names.length > 1) throw new Error('It is not clear which app is meant. There are: ' + names.join('; ') + '.');
    return names.length ? all.filter(({ label }) => label === names[0]) : [];
  }

  // text: the name of an app. change: on or off, or nothing to only tell. An AI has one field for both, as in "Spotify off".
  async do({ text = '', change }, ask) {
    const both = !change && /^(.+?)[\s:,]+(on|off)$/i.exec(text.trim()), on = both ? both[2].toLowerCase() : change, name = (both ? both[1] : text).trim();
    if (!name) { if (on) throw new Error('Name the app.'); return this.list(); }
    const all = await this.entries(), parts = name.split(/\s*,\s*(?:and\s+)?|\s+and\s+/i).filter(Boolean);
    // "Rock and Roll Player" is one app, "Steam and Spotify" are two.
    if (parts.length > 1 && !this.meant(name, all).length && !(on === 'on' && (await this.installed(name)).length)) {
      // Everything is looked up first, so that nothing is half done when a name is unclear.
      const jobs = [];
      for (const part of parts) jobs.push(await this.plan(part, on, all));
      const said = [];
      for (const job of jobs) said.push(await job(both && ask));
      return said.join(' ');
    }
    return (await this.plan(name, on, all))(both && ask);
  }

  async installed(name) {
    const found = rank(name, await this.apps().catch(() => [])).filter((one) => one.score >= LIKE);
    return found.filter((one) => one.score === found[0].score).map(({ item }) => item);
  }

  // Finds out what is meant and returns what does it.
  async plan(name, on, all) {
    const entries = this.meant(name, all);
    if (!on) return async () => !entries.length ? quote(name) + ' is not among the apps that start with Windows.' : quote(entries[0].label) + (entries.some((entry) => entry.on) ? ' starts with Windows.' : ' is switched off, so it does not start with Windows.');
    if (entries.length) return () => this.switch(entries, on === 'on');
    if (on === 'off') return async () => quote(name) + ' is not among the apps that start with Windows, so there was nothing to switch off. If it starts anyway, a switch in its own settings does that.';
    const found = await this.installed(name), names = [...new Set(found.map((app) => compact(app.name)))];
    if (names.length !== 1) throw new Error(names.length ? 'It is not clear which app is meant. There are: ' + found.map((app) => app.name).join('; ') + '.' : 'No installed app called ' + quote(name) + ' was found.');
    return async (ask) => {
      // The user's own words are enough. What an AI wants to add is shown first, because it then runs at every start.
      if (ask && !await ask('Start ' + quote(found[0].name) + ' every time Windows starts?', false)) throw declined();
      const { on: done, denied } = await this.native.request('machine', { act: 'startup', add: found[0].id, name: found[0].name });
      if (denied || !done) throw new Error('Windows did not let ' + quote(found[0].name) + ' start by itself.');
      return quote(found[0].name) + ' starts with Windows from now on.';
    };
  }

  async switch(entries, on) {
    const name = quote(entries[0].label);
    // One entry is enough to start an app, and all of them have to be off to stop it.
    if (on ? entries.some((entry) => entry.on) : !entries.some((entry) => entry.on)) return name + (on ? ' starts with Windows already.' : ' is switched off already, so it does not start with Windows.');
    const wanted = on ? [...entries].sort((a, b) => a.shared - b.shared).slice(0, 1) : entries.filter((entry) => entry.on);
    let denied = false, managed = false;
    for (const { id } of wanted) {
      const result = await this.native.request('machine', { act: 'startup', set: id, on });
      if (result.denied) denied = true; else if (result.managed) managed = true;
      else if (result.on !== on) throw new Error('Windows did not keep the change for ' + name + '.');
    }
    const some = wanted.length > 1 ? 'One of the ways in which ' + name + ' starts' : name;
    if (managed) return some + ' is decided by whoever manages this PC, so it was not changed.';
    if (denied) return some + ' is set for everyone who uses this PC, so changing it needs administrator rights, which WormDive does not have. It was not changed. ' + OPEN;
    return name + (on ? ' starts with Windows from now on.' : ' no longer starts with Windows. It stays installed, and you can switch it on again at any time.');
  }
}

// What people say. Each rule covers the whole sentence, in small letters. Without the start of the PC in it, "open Spotify" is about now.
const MINE = '(?:the |my |this )?', PC = '(?:computer|pc|laptop|machine|system|windows|desktop computer)';
const OPENS = '(?:start|open|launch|run|runn|load|boot|pop|popp|com)(?:e|ing)?(?: up)?', ALONE = '(?: (?:automatically|by itself|on its own|by themselves|on their own))?';
const TURNS = '(?:turn|switch|power) (?:on ' + MINE + PC + '|' + MINE + PC + ' (?:back )?on)|(?:start|boot)(?: up)? ' + MINE + PC + '|boot(?: up)?|(?:log|sign) ?(?:in|on)(?: ?(?:to|into) ' + MINE + PC + ')?';
const BEGIN = '(?:with (?:windows|' + MINE + PC + ')|(?:at|on|during|upon) (?:(?:windows |system |' + MINE + PC + ' )?(?:start-? ?up|boot(?:-? ?up)?)|log-? ?(?:in|on)|sign-? ?in)|(?:when(?:ever)?|every ?time|each time|as soon as) (?:(?:i|we) (?:' + TURNS + ')|' + MINE + PC + ' (?:starts|boots|turns on|comes on|powers on|is turned on|is switched on|loads)(?: up)?))';
const STARTS = '(?:' + ALONE + ' ' + BEGIN + ALONE + ')', LIST = '(?:windows )?(?:start-? ?up|auto-? ?start)(?: (?:apps?|programs?|list|items?|folder))?';
const AUTO = '(?:auto-? ?start(?:ing|up)?|start-? ?up)';
// Not the name of an app: "it", "my email", "everything".
const NAME = '(?:the )?((?!(?:it|this|that|these|those|them|my|your|our|his|her|a|an|all|any|some|every|everything|anything|something|nothing|windows|apps?|programs?|what|which|who|one|other|others|recording)\\b)\\S.{0,58}?)(?: (?:app|program))?';
const on = (...names) => ({ do: 'pc', target: 'startup', change: 'on', text: names.find(Boolean) }), off = (...names) => ({ ...on(...names), change: 'off' });
const rule = (pattern, make) => [new RegExp('^' + pattern + '(?: (?:again|any ?more|please))?$'), (_, ...names) => make(...names)];
const WORDS = [
  rule('(?:stop|prevent|keep|block|disable) ' + NAME + ' (?:from )?(?:always )?' + OPENS + STARTS, off),
  rule('(?:stop|prevent|keep|block) ' + NAME + ' from (?:auto-? ?(?:start|launch|open|runn?)(?:ing)?)(?: ' + BEGIN + ')?', off),
  rule('(?:i )?(?:don.?t|do not|never) (?:want|let|allow|have|need) ' + NAME + ' (?:to )?(?:always )?' + OPENS + STARTS, off),
  rule('(?:don.?t|do not|never) (?:start|open|launch|run|load) ' + NAME + STARTS, off),
  rule(NAME + ' (?:should(?: not|n.?t)|must(?: not|n.?t)) (?:always )?' + OPENS + STARTS, off),
  rule('(?:remove|take|delete|get|kick|drop) ' + NAME + ' (?:from|out of|off) ' + MINE + LIST, off),
  rule('(?:disable|turn off|switch off|stop) (?:' + NAME + ' (?:at|on|in|from|for|during) ' + MINE + '(?:' + LIST + '|boot)|' + MINE + AUTO + ' (?:for|of) ' + NAME + '|' + NAME + '(?:.s)? ' + AUTO + ')', off),
  rule('(?:turn|switch) (?:' + NAME + ' off (?:at|on|in|for) ' + MINE + '(?:' + LIST + '|boot)|' + NAME + '(?:.s)? ' + AUTO + ' off)', off),
  rule('(?:always )?(?:start|open|launch|run|load) ' + NAME + STARTS, on),
  rule('(?:make|have|let|allow|get|set|i want|i need|i.?d like) ' + NAME + ' (?:to )?(?:always )?' + OPENS + STARTS, on),
  rule('(?:add|put) ' + NAME + ' (?:back )?(?:to|in|into|on) ' + MINE + LIST, on),
  rule('(?:enable|turn on|switch on|allow) (?:' + NAME + ' (?:at|on|in|for) ' + MINE + '(?:' + LIST + '|boot)|' + MINE + AUTO + ' (?:for|of) ' + NAME + '|' + NAME + '(?:.s)? ' + AUTO + ')', on),
  rule('(?:turn|switch) (?:' + NAME + ' (?:back )?on (?:at|in|for) ' + MINE + '(?:' + LIST + '|boot)|' + NAME + '(?:.s)? ' + AUTO + ' (?:back )?on)', on),
  rule('(?:does|will|is) ' + NAME + ' (?:set to )?' + OPENS + STARTS, (name) => ({ do: 'pc', target: 'startup', text: name })),
  rule('is ' + NAME + ' (?:in|on) ' + MINE + LIST, (name) => ({ do: 'pc', target: 'startup', text: name })),
];

module.exports = { Startup, WORDS };
