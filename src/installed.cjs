const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { words, compact, rank } = require('./match.cjs');

// The apps on this PC: which there are, how big they are, and whether there is a newer version. It also installs, updates, and uninstalls them, and asks before each.
// Windows lists and uninstalls them, see native/Installed.cs. winget, the package manager of Windows, finds new ones and newer versions. Not every PC has it.
const call = (file, args, timeout) => new Promise((resolve) => execFile(file, args, { windowsHide: true, timeout, maxBuffer: 2 ** 24 }, (error, output) => resolve({ code: error ? typeof error.code === 'number' ? error.code >>> 0 : -1 : 0, text: output ?? '' })));
// How winget ends, from its own list of codes.
const NONE = 0x8A150014, NOTHING_NEWER = 0x8A15002B, THERE = [0x8A150061, 0x8A15010D], RESTART = 0x8A150109;
const WHY = { 0x8A150101: 'It is open. Close it and try again.', 0x8A150102: 'Another installation is running. Try again when it is done.', 0x8A150103: 'It is open. Close it and try again.', 0x8A150105: 'The drive is full.', 0x8A150107: 'There is no internet connection.', 0x8A15010A: 'Windows has to be restarted first.', 0x8A15010C: 'The installation was cancelled.', 0x8A15010F: 'A policy of this PC does not allow it.', 0x8A150111: 'It is open. Close it and try again.', 0x8A150113: 'It does not run on this PC.' };
const ABSENT = 'The package manager winget is not on this PC. It comes with the app App Installer from the Microsoft Store. ';
const WINGET = ['--source', 'winget', '--disable-interactivity'];

// Chinese, Japanese, and Korean signs take two columns in a table.
const WIDE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/;
function slice(line, from, to) {
  let at = 0, text = '';
  for (const sign of line) { if (at >= from && at < to) text += sign; at += WIDE.test(sign) ? 2 : 1; }
  return text.trim();
}
const width = (text) => [...text].reduce((sum, sign) => sum + (WIDE.test(sign) ? 2 : 1), 0);

// The tables that winget prints. Its words depend on the language of Windows, so only the order of the columns counts.
function tables(text) {
  // A progress bar writes over itself in the same line.
  const lines = text.split(/\r?\n/).map((line) => line.split('\r').at(-1)), rows = [];
  for (let i = 1; i < lines.length; i++) {
    if (!/^-{10,}\s*$/.test(lines[i])) continue;
    const starts = [...lines[i - 1].matchAll(/\S+/g)].map(({ index }) => width(lines[i - 1].slice(0, index)));
    for (i++; i < lines.length && lines[i].trim(); i++) {
      const cells = starts.map((start, n) => slice(lines[i], start, starts[n + 1] ?? Infinity));
      // Below a table is a sentence with the count. An id has no spaces, and one that was cut off names nothing.
      if (cells.length > 2 && cells[0] && /^[^\s…]+$/.test(cells[1]) && cells[2] && !/\s/.test(cells[2].replace(/^[<>] /, ''))) rows.push(cells);
    }
  }
  return rows;
}

// "Mozilla Firefox (x64 en-US)" is Firefox to everybody, and "Python 3.12.4 (64-bit)" is Python.
const short = (name) => name.replace(/\s*\((?:(?:x64|x86|arm64|64-bit|32-bit|user|machine|[a-z]{2}-[A-Z]{2})[\s,]*)+\)/gi, '').replace(/\s+(?:version |v)?\d+(?:\.\d+)+\S*$/i, '').trim() || name;
// The same app, also when the name has the one who makes it in front: "Firefox" by Mozilla is Mozilla Firefox, and Firefox Beta is another one.
function same(text, { name, publisher = '', also }) {
  const wanted = words(text), have = words(short(name)), by = words(publisher);
  return compact(text) === compact(short(name)) || compact(text) === compact(name) || !!also && compact(also) === compact(text) || wanted.length > 0 && wanted.every((word) => have.includes(word)) && have.every((word) => wanted.includes(word) || by.includes(word));
}
// The ones that the words can mean. One: it is clear.
function fitting(text, apps) {
  const exact = apps.filter((app) => same(text, app));
  if (exact.length) return exact;
  const found = rank(text, apps, (app) => short(app.name));
  return found.filter(({ score }) => score >= found[0].score - 8).map(({ item }) => item);
}

const quote = (name) => '“' + name + '”';
const list = (names) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1);
const by = ({ publisher }) => publisher ? ' by ' + publisher : '';
const size = (amount) => amount >= 1000 ? (amount / 1024).toFixed(1) + ' GB' : Math.max(1, Math.round(amount)) + ' MB';
const from = (place) => place === 'store' ? 'the Microsoft Store' : place === 'package' ? 'an app package' : place ? place[0].toUpperCase() + place.slice(1) : 'its own installer';
// Parts that other programs brought along. They count, but nobody asks for them first.
const PART = /\b(?:redistributable|runtime|sdk|drivers?|framework|libraries|targeting pack|host|helper|updater|update health)\b/i;
const nothingNewer = (app) => 'winget knows no newer version of ' + quote(app.name) + (app.version ? '. You have ' + app.version : '') + '.' + (app.from === 'store' ? ' Its updates come from the Microsoft Store.' : '');
const declined = () => Object.assign(new Error('The user declined this step. Do not retry it.'), { declined: true });
const MOST = 5, NEITHER = 'None of them';

class Installed {
  // native: the helper. open: opens an address of Windows. tell(text): says what took longer when it is done. changed(): other apps are installed now. run, places, patience, rest: for tests.
  constructor(options) { Object.assign(this, { run: call, tell: () => {}, changed: () => {}, patience: 20_000, rest: 1000, longest: 15 * 60_000, places: () => [path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WindowsApps'), ...(process.env.PATH ?? process.env.Path ?? '').split(path.delimiter)] }, options); }

  apps(sizes = false) { return this.native.request('machine', { act: 'installed', sizes }); }

  // With its whole path, so that no other file of that name is started. Windows keeps it as a link that only lstat can see.
  winget() { return this.places().filter((folder) => path.isAbsolute(folder)).map((folder) => path.join(folder, 'winget.exe')).find((file) => { try { return !!fs.lstatSync(file); } catch { return false; } }) ?? null; }

  async do({ target, text = '' }, ask) {
    const name = text.trim().replace(/^-+/, ''), all = !name || /^(?:all|everything|all (?:my |the )?(?:apps|programs))$/i.test(name);
    switch (target) {
      case 'installed': return all ? this.all() : this.about(name);
      case 'app sizes': return this.sizes(all ? '' : name);
      case 'updates': return this.newer(all ? '' : name);
      case 'update': return this.update(all ? '' : name, ask);
      default:
        if (all) throw new Error('Name the app.');
        return target === 'install' ? this.install(name, ask) : this.uninstall(name, ask);
    }
  }

  async all() {
    const apps = await this.apps(), store = apps.filter((app) => app.from === 'store' || app.from === 'package').length;
    const names = [...new Set(apps.map((app) => short(app.name)))].sort((a, b) => PART.test(a) - PART.test(b) || a.localeCompare(b));
    return apps.length + ' apps are installed, ' + store + ' of them from the Microsoft Store or as a package: ' + names.slice(0, 20).join(', ') + (names.length > 20 ? ', and ' + (names.length - 20) + ' more' : '') + '.';
  }

  async about(name) {
    const found = fitting(name, await this.apps());
    if (!found.length) return 'No, no installed app is called ' + quote(name) + '.';
    return 'Yes, ' + list(found.slice(0, MOST).map((app) => quote(app.name) + (app.version && !app.name.includes(app.version) ? ' version ' + app.version : '') + by(app))) + (found.length > 1 ? ' are' : ' is') + ' installed.';
  }

  async sizes(name) {
    const apps = await this.apps(true);
    if (name) {
      const found = fitting(name, apps);
      if (!found.length) throw new Error('No installed app is called ' + quote(name) + '.');
      return found.slice(0, MOST).map((app) => quote(app.name) + (app.size ? ' takes ' + (app.partly ? 'at least ' : '') + size(app.size) + '.' : ' does not say how much space it takes.')).join(' ');
    }
    const known = apps.filter((app) => app.size).sort((a, b) => b.size - a.size), open = apps.filter((app) => app.partly || !app.size).length;
    if (!known.length) return 'No app says how much space it takes.';
    return 'The biggest apps are ' + list(known.slice(0, 7).map((app) => short(app.name) + ' (' + (app.partly ? 'at least ' : '') + size(app.size) + ')')) + '.' + (open ? ' The full size of ' + (open === 1 ? 'one app' : open + ' apps') + ' is not known.' : '');
  }

  // Exactly one of them, or the user says which. Null when there is none.
  async which(name, apps, what, ask) {
    const found = fitting(name, apps).slice(0, MOST);
    if (found.length < 2) return found[0] ?? null;
    // The name alone when that is enough to tell them apart.
    const ways = [(app) => app.name, (app) => app.name + ' ' + app.version, (app) => app.name + ' ' + app.version + ' (' + (app.key ?? from(app.from)) + ')'];
    const labels = found.map((app, i) => (ways.find((way) => found.filter((other) => way(other) === way(app)).length === 1) ?? ((app) => ways[2](app) + ' ' + (i + 1)))(app));
    const answer = await ask(what + ' which one?', true, [...labels, NEITHER]);
    if (!labels.includes(answer)) throw declined();
    return found[labels.indexOf(answer)];
  }

  // What takes longer goes on by itself, and the user hears how it ended.
  async within(work, meanwhile) {
    let late = false, timer;
    const done = work.then((text) => { if (late) this.tell(text); return text; }, (error) => { if (late) this.tell(error.message); else throw error; });
    const waited = new Promise((resolve) => { timer = setTimeout(() => { late = true; resolve(meanwhile); }, this.patience); });
    try { return await Promise.race([done, waited]); } finally { clearTimeout(timer); }
  }

  async uninstall(name, ask) {
    const apps = await this.apps(), one = await this.which(name, apps, 'Uninstall', ask);
    if (!one) throw new Error('No installed app is called ' + quote(name) + '.');
    if (one.kept) throw new Error('Windows does not let ' + quote(one.name) + ' be uninstalled.');
    if (!await ask('Uninstall ' + quote(one.name) + (one.version && !one.name.includes(one.version) ? ' version ' + one.version : '') + by(one) + '? It came from ' + from(one.from) + '. What it keeps only for itself can be lost.', true)) throw declined();
    const { quiet } = await this.native.request('machine', { act: 'uninstall', id: one.id });
    return this.within(this.removed(one), quiet ? quote(one.name) + ' is still being uninstalled. I’ll tell you when it is gone.' : 'The uninstaller of ' + quote(one.name) + ' is open and asks the rest itself. I’ll tell you when the app is gone.');
  }

  async removed({ id, name }) {
    const began = Date.now();
    for (let ended = 0; Date.now() - began < this.longest;) {
      const now = await this.native.request('machine', { act: 'uninstalled', id });
      if (now.gone) {
        this.changed();
        // 3010 is how an installer of Windows says that the rest happens at the next start.
        return quote(name) + ' is uninstalled.' + (now.code === 3010 ? ' Restart the PC to remove what is left of it.' : '');
      }
      if (now.problem) throw new Error(quote(name) + ' was not uninstalled. ' + (now.problem === 'declined' ? 'You did not allow it in the question from Windows.' : now.problem));
      // Many uninstallers hand over to a copy of themselves and end, so the app gets some time to go.
      if (now.ended && ++ended > 30) break;
      await new Promise((resolve) => setTimeout(resolve, this.rest));
    }
    throw new Error(quote(name) + ' is still installed. Its uninstaller was cancelled, or it still waits for an answer.');
  }

  async install(name, ask) {
    const here = (await this.apps()).filter((app) => same(name, app));
    if (here.length) return quote(here[0].name) + ' is already installed' + (here[0].version ? ', version ' + here[0].version : '') + '.';
    const file = this.winget();
    if (!file) throw new Error(ABSENT + 'Find ' + quote(name) + ' in the Microsoft Store or on the official website of its maker. Ask the user before you download or install anything, and name the app, its publisher, and the address.');
    const { code, text } = await this.run(file, ['search', '--query', name, ...WINGET], 60_000);
    // The fourth column says why it was found. "Moniker: vlc" is a short name of that very app, and "Tag: vlc" is only something that has to do with it.
    const found = tables(text).map(([called, key, version, match]) => ({ name: called, key, version, publisher: key.split('.')[0], also: /^moniker: (.+)$/i.exec(match ?? '')?.[1] }));
    if (code && code !== NONE) throw new Error(this.problem(code, 'winget could not search for ' + quote(name) + '.'));
    // winget also finds apps by what they are for. Then the names say nothing, and the user chooses.
    const one = found.length ? await this.which(name, fitting(name, found).length ? found : found.slice(0, MOST).map((app) => ({ ...app, also: name })), 'Install', ask) : null;
    if (!one) throw new Error('winget does not list ' + quote(name) + '. Look in the Microsoft Store or on the official website of its maker. Ask the user before you download or install anything.');
    const about = await this.run(file, ['show', '--id', one.key, '--exact', ...WINGET], 60_000), { publisher, site } = details(about.text, one);
    if (!await ask('Install ' + quote(one.name) + by({ publisher }) + ', version ' + one.version + '? It comes from winget as ' + one.key + (site ? ', downloaded from ' + site : '') + '. This also accepts its license terms.', true)) throw declined();
    return this.within(this.run(file, ['install', '--id', one.key, '--exact', ...WINGET, '--accept-package-agreements'], 0).then(({ code }) => {
      if (THERE.includes(code)) return quote(one.name) + ' is already installed.';
      if (code && code !== RESTART) throw new Error(this.problem(code, quote(one.name) + ' was not installed.'));
      this.changed();
      return quote(one.name) + ' is installed.' + (code ? ' Restart the PC to finish it.' : '');
    }), quote(one.name) + ' is still being installed. I’ll tell you when it is done.');
  }

  problem(code, lead) { return lead + ' ' + (WHY[code] ?? (code === 0xFFFFFFFF || code < 0 ? 'winget did not answer.' : 'winget ended with the code 0x' + code.toString(16).toUpperCase() + '.')); }

  async newest(file) {
    const { code, text } = await this.run(file, ['upgrade', ...WINGET], 90_000);
    if (code && ![NONE, NOTHING_NEWER].includes(code)) throw new Error(this.problem(code, 'winget could not look for newer versions.'));
    return tables(text).filter((row) => row[3]).map(([name, key, version, next]) => ({ name, key, version: version.replace(/^[<>] /, ''), next, publisher: key.split('.')[0] }));
  }

  // The installed one with that name. winget does not know every app, so "nothing newer" is only what winget knows.
  async current(name) {
    const [one] = fitting(name, await this.apps());
    if (!one) throw new Error('No installed app is called ' + quote(name) + '.');
    return one;
  }

  async newer(name) {
    const file = this.winget(), one = name && await this.current(name);
    if (!file) throw new Error((one ? quote(one.name) + ' is version ' + (one.version || 'unknown') + ' here. ' : '') + ABSENT + (one ? 'Look up the newest version on the official website of its maker and compare.' : 'So nothing here can compare the versions of all apps. The Microsoft Store shows updates for its own apps, and most other apps look for theirs in their settings.'));
    const all = await this.newest(file);
    if (one) {
      const found = fitting(name, all);
      return found.length ? found.slice(0, MOST).map((app) => quote(app.name) + ' has an update: you have ' + app.version + ', and ' + app.next + ' is out.').join(' ') : nothingNewer(one);
    }
    return !all.length ? 'winget knows no newer version for any of your apps.' : (all.length === 1 ? 'One app has an update: ' : all.length + ' apps have an update: ') + list(all.slice(0, 12).map((app) => short(app.name) + ' (' + app.next + ')')) + (all.length > 12 ? ', and ' + (all.length - 12) + ' more' : '') + '.';
  }

  async update(name, ask) {
    const file = this.winget(), one = name && await this.current(name);
    if (!file) {
      if (one) throw new Error(quote(one.name) + ' is version ' + (one.version || 'unknown') + ' here, from ' + from(one.from) + '. ' + ABSENT + 'Update it with its own menu or settings, or in the Microsoft Store if it came from there.');
      await this.open('ms-windows-store://downloadsandupdates');
      return 'Opened the page of the Microsoft Store that updates its apps. ' + ABSENT + 'Without it, other apps update themselves or in their own settings.';
    }
    const all = await this.newest(file), chosen = one ? [await this.which(name, all, 'Update', ask)].filter(Boolean) : all;
    if (!chosen.length) return one ? nothingNewer(one) : 'winget knows no newer version for any of your apps.';
    const line = (app) => app.name + ' from ' + app.version + ' to ' + app.next, [first] = chosen;
    if (!await ask((chosen.length === 1 ? 'Update ' + quote(first.name) + ' by ' + first.publisher + ' from ' + first.version + ' to ' + first.next + '? It comes from winget as ' + first.key + '.' : 'Update these ' + chosen.length + ' apps with winget? ' + chosen.map(line).join('; ') + '.') + ' An app that is open can be closed for it. This also accepts the license terms.', true)) throw declined();
    return this.within(this.updateAll(file, chosen), (chosen.length === 1 ? quote(first.name) + ' is' : chosen.length + ' apps are') + ' still being updated. I’ll tell you when that is done.');
  }

  async updateAll(file, apps) {
    const done = [], failed = [];
    let restart = false;
    for (const app of apps) {
      const { code } = await this.run(file, ['upgrade', '--id', app.key, '--exact', ...WINGET, '--accept-package-agreements'], 0);
      restart ||= code === RESTART;
      if (!code || code === RESTART) done.push(app.name); else failed.push(this.problem(code, quote(app.name) + ' was not updated.'));
    }
    if (done.length) this.changed();
    const said = [done.length && (done.length === 1 ? quote(done[0]) + ' is' : done.length + ' apps are') + ' updated.', ...failed, restart && 'Restart the PC to finish it.'].filter(Boolean).join(' ');
    if (!done.length) throw new Error(said);
    return said;
  }
}

// Who makes it and where the file comes from. The lines have names in the language of Windows, but always the same order: the version, then the publisher.
function details(text, { key, version, publisher }) {
  const lines = text.split(/\r?\n/).map((line) => line.split('\r').at(-1)), start = lines.findIndex((line) => line.includes('[' + key + ']'));
  const facts = lines.slice(start + 1).map((line) => /^[^:：]+[:：]\s*(.+)$/.exec(line)).filter(Boolean), at = facts.findIndex(([, value]) => value.trim() === version);
  const next = start < 0 || at < 0 ? '' : facts[at + 1]?.[1].trim() ?? '';
  // The address of the file stands right above its checksum. Others are pages about the app.
  const address = start < 0 ? '' : facts.find(([, value], i) => /^https?:\/\/\S+$/.test(value.trim()) && /^[\da-f]{64}$/i.test(facts[i + 1]?.[1].trim() ?? ''))?.[1].trim();
  return { publisher: next && next.length < 80 && !/^https?:/.test(next) ? next : publisher, site: address && URL.canParse(address) ? new URL(address).hostname : '' };
}

module.exports = { Installed, tables, details, fitting, short };
