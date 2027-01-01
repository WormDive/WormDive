const { setTimeout: delay } = require('node:timers/promises');
const { rank, score } = require('./match.cjs');
const { LEVELS } = require('./program-words.cjs');

// The programs and services that run on this PC: what is there, ending one that has no window, its priority, and starting an app again.
// Each answer starts with a capital letter and is said to the user as it is.
const quote = (text) => '“' + text.slice(0, 80) + '”';
const declined = () => Object.assign(new Error('The user declined this step. Do not retry it.'), { declined: true });
const plain = (name) => name.trim().replace(/^the\s+/i, '').replace(/\.exe$/i, '').replace(/\s+(?:app|application|program|process|task)$/i, '');
const list = (names, most) => names.slice(0, most).join(', ') + (names.length > most ? ', and ' + (names.length - most) + ' more' : '');
// How well a name must fit what was said. Less is enough to find something than to end it.
const FITS = 72, SURE = 82;
const WHY = {
  windows: 'is a part of Windows or protected by it, so I leave it alone.', taskbar: 'shows your taskbar and desktop. I can restart it: say “restart the taskbar”.',
  wormdive: 'is a part of WormDive or was started by it, so I leave it alone.', other: 'belongs to another user of this PC, so I leave it alone.',
};

class Programs {
  // apps: () => the installed apps
  constructor({ native, apps = async () => [], rest = delay }) { Object.assign(this, { native, apps, rest }); }

  ask(act, more) { return this.native.request('machine', { act, ...more }); }

  // free: the parts that may be ended. kept: why not, when there are none.
  async list() {
    return (await this.ask('programs')).map((one) => {
      const free = one.processes.filter(({ kept }) => !kept);
      return { ...one, free, kept: free.length ? null : one.processes[0].kept, window: one.processes.some(({ window }) => window) };
    });
  }

  // The running programs that fit a name equally well
  async named(name, least) {
    const wanted = plain(name);
    // “The process” names none.
    if (!wanted || /^(?:app|application|program|process|task|service|windows)$/i.test(wanted)) return [];
    const all = (await this.list()).map((one) => ({ one, score: Math.max(score(wanted, one.title), score(wanted, one.name)) })).filter((found) => found.score >= least).sort((a, b) => b.score - a.score);
    const best = all.filter((found) => found.score === all[0].score).map(({ one }) => one), open = best.filter(({ kept }) => !kept);
    return open.length ? open : best;
  }

  async one(name, least) {
    const found = await this.named(name, least);
    if (found.length > 1) throw new Error('Several running programs fit ' + quote(name) + ': ' + list(found.map((one) => quote(one.title) + (one.title === one.name ? '' : ' (' + one.name + ')')), 6) + '. Name one exactly.');
    return found[0];
  }

  do({ target, text = '', change, level }, ask) {
    if (target !== 'programs' && target !== 'taskbar' && !text.trim()) throw new Error('Say which one is meant.');
    switch (target) {
      case 'programs': return this.running();
      case 'running': return this.runs(text);
      case 'service': return this.service(text);
      case 'end program': return this.end(text, ask);
      case 'priority': return this.priority(text, change, level);
      case 'taskbar': return this.taskbar(ask);
      default: throw new Error('Unknown request to the PC.');
    }
  }

  async running() {
    const all = (await this.list()).filter(({ kept }) => !kept).sort((a, b) => b.memory - a.memory), names = (some) => [...new Set(some.map(({ title }) => title))];
    const open = names(all.filter(({ window }) => window)), behind = names(all.filter(({ window, tool }) => !window && !tool)).filter((name) => !open.includes(name));
    return (open.length ? open.length + (open.length === 1 ? ' program has' : ' programs have') + ' a window: ' + list(open, 12) + '.' : 'No program has a window.') +
      (behind.length ? ' ' + behind.length + ' more ' + (behind.length === 1 ? 'runs' : 'run') + ' in the background: ' + list(behind, 8) + '.' : '') + ' The parts of Windows are not counted.';
  }

  async runs(name) {
    const [one] = await this.named(name, FITS);
    if (one) return 'Yes, ' + one.title + ' is running' + (one.window ? ' and has a window.' : one.kept === 'windows' ? ' as a part of Windows.' : ' in the background, without a window.');
    const [app] = rank(plain(name), await this.apps().catch(() => []));
    if (app?.score >= SURE) return 'No, ' + app.item.name + ' is not running.';
    return this.service(name);
  }

  async service(name) {
    const wanted = plain(name).replace(/\s+service$/i, '');
    // Windows adds a number to the services that each user has of their own.
    const all = (await this.ask('services')).map((one) => ({ ...one, title: one.title.replace(/_[0-9a-f]{4,}$/i, ''), name: one.name.replace(/_[0-9a-f]{4,}$/i, '') }))
      .map((one) => ({ one, score: Math.max(score(wanted, one.title), score(wanted + ' service', one.title), score(wanted, one.name)) })).filter((found) => found.score >= FITS).sort((a, b) => b.score - a.score);
    const best = all.filter((found) => found.score === all[0].score).map(({ one }) => one);
    if (!best.length) throw new Error('No program or service called ' + quote(name) + ' was found on this PC.');
    return best.slice(0, 4).map(({ title, state }) => 'The service ' + quote(title) + ' is ' + (state === 'stopped' ? 'not running' : state) + '.').join(' ') + (best.length > 4 ? ' ' + (best.length - 4) + ' more have a name like that.' : '');
  }

  // maybe: null when no such program runs, instead of an error.
  async end(name, ask, { maybe = false } = {}) {
    const one = await this.one(name, SURE);
    if (!one) { if (maybe) return null; throw new Error('No program called ' + quote(name) + ' is running.'); }
    if (one.kept) throw new Error(quote(one.title) + ' ' + WHY[one.kept]);
    if (one.window) throw new Error(quote(one.title) + ' has a window. Close that, so that it can ask about unsaved work.');
    const { free } = one, count = free.length > 1 ? ' ' + free.length + ' of it are running, and all of them end.' : '';
    if (!await ask(quote(one.title) + (one.title === one.name ? '' : ' (' + one.name + ')') + ' runs in the background without a window. End it?' + count + ' What it has not saved is lost.', true)) throw declined();
    const { ended, refused } = await this.ask('endProgram', { processes: free.map(({ id, started }) => ({ id, started })) });
    if (refused) throw new Error('Windows did not let WormDive end ' + (ended ? 'all of ' : '') + quote(one.title) + '. It may run as administrator.');
    // Some are watched by another program that starts them again at once.
    await this.rest(600);
    const known = new Set(one.processes.map(({ id, started }) => id + ' ' + started));
    const back = (await this.list()).some((other) => other.name === one.name && other.title === one.title && other.free.some(({ id, started }) => !known.has(id + ' ' + started)));
    return 'Ended ' + quote(one.title) + '.' + (back ? ' Something has already started it again, so it runs once more.' : '');
  }

  async priority(said, change, level) {
    // An AI says it in one text: "Blender high".
    const found = /^(.+?)[\s:,]+(?:to |at |on )?(up|down|higher|lower|above normal|below normal|highest|high|lowest|low|normal)(?: priority)?$/i.exec(said), word = found?.[2].toLowerCase();
    if (!change && !level && word) { said = found[1]; level = LEVELS[word]; change = level ? undefined : /^(?:up|higher)$/.test(word) ? 'up' : 'down'; }
    if (!level && !/^(?:up|down)$/.test(change ?? '')) throw new Error('Say whether the priority should be low, normal, or high.');
    const one = await this.one(said, FITS);
    if (!one) throw new Error('No program called ' + quote(said) + ' is running.');
    if (one.kept) throw new Error(quote(one.title) + ' ' + WHY[one.kept]);
    const now = await this.ask('priority', { processes: one.free.map(({ id, started }) => ({ id, started })), ...(level ? { to: level } : { by: change === 'up' ? 1 : -1 }) });
    if (!now.changed) throw new Error('Windows did not let WormDive change the priority of ' + quote(one.title) + '. It may run as administrator.');
    return now.before === now.level ? 'The priority of ' + quote(one.title) + ' is already ' + now.level + '.' : 'The priority of ' + quote(one.title) + ' is ' + now.level + ' now' + (now.before ? ', it was ' + now.before : '') + '. It stays so until the program ends.';
  }

  async taskbar(ask) {
    if (!await ask('Restart the Windows taskbar? The taskbar and the desktop go away for a moment, open folder windows close, and files that are being copied there stop. Your apps stay open.', true)) throw declined();
    await this.ask('taskbar');
    return 'The taskbar was restarted.';
  }

  // Closes an app the normal way, so that it can ask about unsaved work, and opens it again.
  // plan: the part of WormDive that works with windows. step keeps what was done already, in case the user interrupts.
  async relaunch(plan, session, step, signal) {
    const { best } = await plan.resolveApp(plain(step.text ?? ''));
    // Nothing is closed that could not be opened again.
    if (!best || best.score < FITS) throw new Error('No installed app matches ' + quote(step.text ?? '') + ', so nothing was closed.');
    const app = best.item.name, ask = (question) => plan.controller.askReview(session, question, signal, { must: true });
    if (!step.closed) {
      const [before] = await this.named(app, 88);
      if (before?.kept) throw new Error(quote(app) + ' ' + WHY[before.kept]);
      const [first, ...more] = (await plan.openWindows(app)).filter(({ owner }) => !owner), windows = first ? [first, ...more.filter((window) => window.app === first.app)] : [];
      const stuck = windows.length ? (await this.ask('frozen')).find(({ process }) => windows.some((window) => window.process === process)) : null;
      if (stuck) {
        if (!await ask(quote(app) + ' is not responding. End it and open it again? What is not saved there is lost.')) throw declined();
        plan.controller.require(session, signal);
        await this.ask('end', { process: stuck.process });
        await this.rest(500);
      } else if (windows.length > 1 && !await ask('Restart ' + quote(app) + '? That closes its ' + windows.length + ' windows.')) throw declined();
      for (const window of windows) {
        plan.controller.require(session, signal);
        const now = await plan.allWindows();
        // Some end as a whole with their first window.
        if (now.some(({ handle, process }) => handle === window.handle && process === window.process)) await plan.close(session, window, now, step.unsaved, signal);
      }
      await this.rest(windows.length ? 800 : 0);
      plan.controller.require(session, signal);
      // Many go on without a window, and opening those again would only show the same one. Whatever comes of that, the app has to come back.
      const [left] = await this.named(app, 88);
      step.running = windows.length > 0 || !!left;
      if (left && !left.kept && !left.window) await this.end(left.title === app ? app : left.name, (question) => ask(question)).catch(() => { step.still = true; });
      step.closed = true;
    }
    plan.controller.require(session, signal);
    await plan.openApp(session, app, step, signal);
    return !step.running ? 'opened ' + quote(app) + ', which was not running' : step.still ? 'closed and opened ' + quote(app) + ', while its part in the background kept running' : 'restarted ' + quote(app);
  }
}

module.exports = { Programs };
