const { hideKeys } = require('./commands.cjs');

// What can happen on this PC without anything to see: a download is done, a command ends, the power changes, an app starts or ends.
// Each is asked about in the cheapest way there is, and only as often as it matters.
const EVENTS = {
  downloaded: 'downloads', command_done: 'command', command_fails: 'command',
  battery_under: 'power', battery_over: 'power', plugged_in: 'power', unplugged: 'power', app_starts: 'app', app_ends: 'app',
};
// What a macro may wait for all the time: no window has to stay open for it, no AI has to look, and nobody is listened to.
const STARTS = ['downloaded', 'notified', 'battery_under', 'battery_over', 'plugged_in', 'unplugged', 'app_starts', 'app_ends'];
// A level goes back and forth by one while a charger is plugged in and out.
const SWING = 2;

const clean = (text) => String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const joined = (text) => clean(text).replace(/ /g, '');
const within = (long, part) => (' ' + long + ' ').includes(' ' + part + ' ');

// By the name of the program, or by what the title ends with. The page “How to install Blender” in a browser is not Blender.
function isApp({ app, title }, name) {
  const wanted = clean(name), program = clean(app), last = clean(String(title ?? '').split(/\s[-–—|]\s/).at(-1)), bare = (text) => text.replace(/[\s\d]+$/, '');
  if (!wanted) return false;
  return !!program && (joined(app) === joined(name) || bare(joined(app)) === joined(name) || within(program, wanted) || program.length > 2 && within(wanted, program)) || last === wanted || bare(last) === wanted;
}

// Signal 0 only asks whether the program is there.
const alive = (id) => { try { process.kill(id, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

// In words, for the user: "each time " + this.
function describe({ until, text, window, level }) {
  switch (until) {
    case 'downloaded': return 'a download is done';
    case 'command_done': return 'the command is done';
    case 'command_fails': return 'the command fails';
    case 'battery_under': return 'the battery is at ' + level + '% or less';
    case 'battery_over': return 'the battery is at ' + level + '% or more';
    case 'plugged_in': return 'the PC is plugged in';
    case 'unplugged': return 'the PC is unplugged';
    case 'app_starts': return window + ' starts';
    case 'app_ends': return window + ' ends';
    default: return (window || 'an app') + ' sends a notification' + (text ? ' with “' + text + '”' : '');
  }
}

// What is missing in a wish, or nothing.
function lacks({ until, window, level, job }) {
  if (/^battery/.test(until) && !level) return 'Give the percentage in level.';
  if (/^app/.test(until) && !window) return 'Give the name of the app in window.';
  if (/^command/.test(until) && !job) return 'Give the number of the background command in job.';
  return '';
}

// loads: Downloads. commands: the background commands. battery() gives { percent, plugged }. windows() gives the open windows.
// begin gives what is known at the start, or { already }. look gives { on }: whether it is so now, { happened, text }: it happened once,
// or { over }: it never will. locked: it needs no screen, so it goes on while the PC is locked.
function events({ loads, commands, battery, windows, running = alive }) {
  const open = async (name) => (await windows()).filter((one) => isApp(one, name));
  const power = async () => {
    const now = await battery();
    if (now.percent === null) throw Object.assign(new Error('This PC has no battery.'), { told: true });
    return now;
  };
  const level = ({ until, level: wanted }, { percent, plugged }, before) => until === 'plugged_in' ? plugged : until === 'unplugged' ? !plugged
    : until === 'battery_under' ? percent <= wanted + (before ? SWING : 0) : percent >= wanted - (before ? SWING : 0);
  return {
    downloads: {
      gap: 2000, locked: true, how: 'looking at your Downloads folder',
      async begin({ again }) {
        const state = await loads.begin();
        if (!again && !state.running.length) throw Object.assign(new Error('No download is running in your Downloads folder. I can only watch that folder, not a game launcher or a store.'), { told: true });
        return { title: 'your Downloads folder', state, count: state.running.length };
      },
      async look({ state, again }) {
        const done = await loads.check(state, again);
        return !done ? {} : done.length ? { happened: true, text: 'Your download is done: ' + done.slice(0, 3).join(', ') + '.' } : { over: 'The download ended without a file. It may have been cancelled.' };
      },
    },
    command: {
      gap: 1000, locked: true, how: 'waiting for its end',
      async begin({ until, job: number }) {
        const job = commands()?.jobs.get(number);
        if (!job) throw new Error('There is no background command ' + number + '.');
        const title = hideKeys(job.command).replace(/\s+/g, ' ').slice(0, 80);
        if (job.code === undefined) return { title, job };
        const failed = job.code !== 0;
        return { title, job, already: true, note: 'It has ended already' + (failed ? ' with error ' + job.code : ' without an error') + '.', met: failed === (until === 'command_fails') };
      },
      async look({ job, until }) {
        if (job.code === undefined) return {};
        if (job.stopped) return { over: 'The command was stopped, so I stopped waiting for it.' };
        if (until === 'command_fails') return job.code ? { happened: true } : { over: 'The command ended without an error.' };
        return job.code ? { over: 'The command ended with an error.' } : { happened: true };
      },
    },
    power: {
      gap: 10_000, locked: true, how: 'checking the power of this PC', key: 'power',
      // “At 80%” is up or down, whichever way it has to go.
      async toward(wanted) { return (await power()).percent < wanted ? 'battery_over' : 'battery_under'; },
      async begin(wish) { return { title: 'this PC', on: level(wish, await power()) }; },
      async look(watch, once) { return { on: level(watch, await once(power), watch.met) }; },
    },
    app: {
      gap: 3000, how: 'checking which apps are open', key: 'windows',
      async begin({ until, window: name, always }) {
        const found = await open(name), there = found.length > 0;
        if (until === 'app_ends' && !there && !always) throw new Error('“' + name + '” is not open. Use find_windows to see what is.');
        return { title: name, ids: [...new Set(found.map(({ process: id }) => id))], gone: 0, there, on: until === 'app_starts' ? there : !there };
      },
      // An app without a window may only be hidden, or start itself anew. It has ended when its programs are gone, twice in a row.
      async look(watch, once) {
        const found = (await once(windows)).filter((one) => isApp(one, watch.title));
        if (found.length) { watch.ids = [...new Set(found.map(({ process: id }) => id))]; watch.there = true; watch.gone = 0; }
        else if (watch.there && !watch.ids.some(running) && ++watch.gone > 1) watch.there = false;
        return { on: watch.until === 'app_starts' ? watch.there : !watch.there };
      },
    },
  };
}

module.exports = { events, EVENTS, STARTS, describe, lacks, isApp };
