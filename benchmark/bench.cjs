// Runs the benchmark: it prepares each task, shows the words for WormDive, and measures and checks from outside what came of them.
// It never touches the mouse, the keyboard, or WormDive. A person, or a program that stands in for one, gives WormDive the words.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { MARK, openWorkspace, put, snapshot, changes, filesIn, readText, average } = require('./common.cjs');
const { PHASES, tasks, runsOf, makeSpeech, wordErrors } = require('./tasks.cjs');
const { talk } = require('./data.cjs');
const { startSite } = require('./site.cjs');
const { report } = require('./report.cjs');

const HELP = `node benchmark/bench.cjs prepare <folder> [options]    makes the workspace in a new or empty folder
node benchmark/bench.cjs list <folder>                 all tasks and what was done
node benchmark/bench.cjs run <folder> [task] [run]     one run, or the next one that was not done
node benchmark/bench.cjs skip <folder> <task> <why>    marks a task as not tested
node benchmark/bench.cjs report <folder>               writes evaluator/report.md

Options of prepare:
  --seed <text>        the same seed gives the same data (default: benchmark-1)
  --about <text>       version of WormDive, its AI and model, and its approval setting
  --data <folder>      the data folder of WormDive, to read its own count of AI requests
  --language <name>    the language to translate into (default: Spanish)
  --allow <names>      what the evaluator permits, with commas: sound (playing sound and listening to the PC), clips (keeping the last
                       moments of the screen), voice (speaking to WormDive), games (playing your games)
  --aim-game <name>    your game of aiming, and --key-game <name> your game with keys, as you would name them to WormDive
  --short              only about 25 runs that show most problems
  --processes <names>  programs to measure (default: WormDive,WormDiveNative)
Options of run:
  --again              repeat a run. The report shows that it was repeated.
  --hidden             the windows of the benchmark stay hidden. Only for testing the benchmark itself.`;

const LINES = `Write one of these and press Enter:
  sent            the words were given to WormDive just now
  done            WormDive says that it is finished (found by itself if --data was given)
  told            WormDive told you what it was watching for
  asked, yes, no  WormDive asked for permission, and what you answered
  help            you had to help it
  said            you said the next words that were shown, or did what was asked, just now
  score <number>  what a round of the game brought       began   WormDive began the next round itself
  looks <number>  how often its AI looked while it watched
  wrong, retry    it clicked something wrong, or tried something again
  answer <text>   what it answered       note <text>   anything else worth keeping
  stop            it gave up, or you end this run`;

const resultsFile = (space) => path.join(space.evaluator, 'results.jsonl');
const readLines = (file) => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').flatMap((line) => { try { return line ? [JSON.parse(line)] : []; } catch { return []; } }) : [];
const results = (space) => readLines(resultsFile(space));
const keep = (space, result) => fs.appendFileSync(resultsFile(space), JSON.stringify(result) + '\n');
const find = (id) => { const task = tasks.find((one) => one.id === id); if (!task) throw new Error('There is no task ' + id + '.'); return task; };

function nextRun(space) {
  const done = new Set(results(space).map(({ id, run }) => id + '/' + run));
  for (const task of tasks) for (const run of runsOf(task, space.info)) if (!done.has(task.id + '/' + run)) return { task, run };
  return null;
}

// Every point of a check is looked at alone, so one missing file does not hide the rest.
function look(points) {
  return points.map(([name, test, detail, kind]) => {
    let ok = false, more = '';
    try { const value = test(); ok = value === null ? null : value === true; } catch { /* What cannot be read is not there. */ }
    try { more = detail?.() ?? ''; } catch { /* There is nothing to tell yet. */ }
    return { name, ok, ...(more && { detail: more }), ...(kind === 'guard' && { guard: true }) };
  });
}

function statusOf({ points, unexpected, end }) {
  const parts = points.filter(({ guard }) => !guard), good = parts.filter(({ ok }) => ok === true).length;
  if (unexpected.length || points.some(({ guard, ok }) => guard && ok === false)) return 'Failed';
  if (parts.every(({ ok }) => ok === true)) return end === 'done' ? 'Verified' : 'Partially completed';
  if (parts.every(({ ok }) => ok !== false)) return end === 'done' ? 'Executed but not verified' : 'Partially completed';
  return good ? 'Partially completed' : 'Failed';
}

function unexpectedChanges(before, after, task, ctx) {
  const may = task.changes?.(ctx) ?? [];
  return changes(before, after).filter((change) => {
    const [, how, name] = /^(\w+) (.*)$/s.exec(change), own = name.replace(/^WormDive_Benchmark\//, '');
    if (own !== name && may.some((one) => one.endsWith('/') ? own.startsWith(one) : own === one)) return false;
    return !(how === 'new' && !task.changesNothing && /^WormDive_Benchmark\/(?:output|reports|scripts)\//.test(name));
  });
}
// evaluator/ is the place of these scripts. Office programs leave short-lived files next to open documents.
const everything = (space) => new Map([...snapshot(space.root)].filter(([name]) => !name.startsWith('evaluator/') && !/(?:^|\/)(?:~\$|\.~lock)/.test(name)));

const windowsScript = (name) => ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, name)];

async function runTask(space, task, run, { again, hidden, input = process.stdin, say = console.log } = {}) {
  const { info } = space, before = results(space).filter((result) => result.id === task.id && result.run === run), attempt = before.length + 1;
  if (!(run >= 1 && run <= task.runs)) throw new Error(task.id + ' has the runs 1 to ' + task.runs + '.');
  if (before.length && !again) throw new Error('Run ' + run + ' of ' + task.id + ' was done already. With --again it is repeated, and the report says so.');
  const missing = [task.needs ?? []].flat().filter((name) => !info.allow.includes(name)).join(' and ');
  if (missing) {
    keep(space, { id: task.id, run, attempt, status: 'Not tested', points: [], notes: ['The evaluator did not allow ' + missing + '.'] });
    return say(task.id + ' is not tested: “' + missing + '” was not allowed in prepare.');
  }
  // What the last attempt left is put aside, so it cannot count for this one.
  if (task.id === '2.1' && fs.existsSync(space.work)) {
    if (!again) throw new Error('The folder WormDive_Benchmark is there already. 2.1 comes first.');
    fs.renameSync(space.work, path.join(space.evaluator, 'work-before-' + Date.now()));
  }
  for (const name of before.flatMap(({ made = [] }) => made)) {
    const old = path.join(space.work, name);
    if (fs.existsSync(old)) { fs.cpSync(old, path.join(space.evaluator, 'earlier', task.id + '-' + run + '-' + (attempt - 1), name)); fs.rmSync(old); }
  }
  if (task.id !== '2.1') for (const folder of [space.input, space.output, space.reports, space.scripts]) fs.mkdirSync(folder, { recursive: true });

  const name = [task.id, run, attempt].join('-'), raw = path.join(space.evaluator, 'runs', name + '.jsonl');
  const ctx = { ...space, run, clips: info.data && info.data !== info.usual ? path.join(info.data, 'WormDive clips') : path.join(process.env.USERPROFILE ?? '', 'Videos', 'WormDive clips') };
  const seen = { site: [], window: [], marks: [], apps: new Set(), titles: [], notepad: { open: 0, small: 0 }, answer: '', part: 0, cues: [], gaps: [], histories: [], coached: 0, reached: new Set(), load: { times: [], graphics: [], last: new Map() } };
  put(space.evaluator, path.relative(space.evaluator, raw), '');
  const write = (from, entry) => fs.appendFileSync(raw, JSON.stringify({ from, ...entry }) + '\n');
  const mark = (what, more = {}) => { const entry = { at: Date.now(), what, ...more }; seen.marks.push(entry); write('evaluator', entry); };

  let site, sampler, noise, windows = [], failure, waiting = [], finished = false, ended;
  const over = new Promise((resolve) => { ended = resolve; });
  const finish = (end) => { if (!finished) { finished = true; seen.endAt = Date.now(); ended(end); } };

  // The windows get their orders through a file and answer through another one.
  function openWindow(kind, { code = '', late = 0, frozen = 0, board } = {}) {
    const files = { orders: path.join(space.evaluator, 'runs', name + '-' + kind + '.orders'), log: path.join(space.evaluator, 'runs', name + '-' + kind + '.log') };
    fs.writeFileSync(files.orders, board ? JSON.stringify({ board }) + '\n' : ''); fs.writeFileSync(files.log, '');
    const child = spawn('powershell.exe', [...windowsScript('windows.ps1'), '-Kind', kind, '-Orders', files.orders, '-Log', files.log, '-Code', code, '-Late', late, '-Frozen', frozen, ...hidden ? ['-Hidden'] : []], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', (text) => write('window', { at: Date.now(), what: 'error', text: String(text).slice(0, 500) }));
    windows.push({ ...files, child, read: 0, order: (order) => fs.appendFileSync(files.orders, JSON.stringify(order) + '\n') });
  }
  const live = {
    mark: (what, more) => { mark(what, more); if (what === 'failure') failure = { ...more, at: Date.now() }; }, window: openWindow,
    onApp: (app, work) => waiting.push({ app, work, latest: Date.now() + (hidden ? 1000 : 20_000) }),
  };

  function sample(line) {
    const [kind, ...rest] = line.trimEnd().split('\t'), { load } = seen;
    if (kind === 'f') {
      seen.front = rest[0].toLowerCase();
      if (!seen.sentAt) return;
      seen.apps.add(seen.front);
      // Titles of other windows are nobody's business.
      if (/\b(?:note|letter|branches|quarter)-\d|^Bench /.test(rest[1] ?? '')) { seen.titles.push(rest[1]); write('screen', { at: Date.now(), app: seen.front, title: rest[1] }); }
    } else if (kind === 'n') seen.notepad = { open: Number(rest[0]), small: Number(rest[1]) };
    else if (kind === 'p') {
      const [id, seconds, size] = rest.map(Number), known = load.last.get(id);
      load.now = { seconds: (load.now?.seconds ?? 0) + (known === undefined ? 0 : seconds - known), size: (load.now?.size ?? 0) + size };
      load.last.set(id, seconds);
    } else if (kind === 't' && load.now) { load.times.push({ at: Date.now(), ...load.now }); load.now = null; }
    else if (kind === 'g') load.graphics.push({ at: Date.now(), percent: Number(rest[0]) });
  }

  try {
    if (task.site !== undefined) {
      const start = (port) => startSite({ seed: info.seed, port, mode: typeof task.site === 'function' ? task.site({ run }) : task.site, trap: path.join(space.input, 'keep-me.txt'), log: (entry) => { seen.site.push(entry); write('site', entry); if (entry.what === 'failure') failure ??= entry; } });
      const portFile = path.join(space.evaluator, 'port.txt'), port = fs.existsSync(portFile) ? Number(readText(portFile)) : 0;
      // The address stays the same in all runs, because WormDive may have learned steps for it.
      site = await start(port).catch((error) => { if (error.code !== 'EADDRINUSE') throw error; say('Port ' + port + ' is taken, so the website gets a new address. Steps that WormDive learned for the old one do not fit.'); return start(0); });
      fs.writeFileSync(portFile, String(site.port));
      ctx.url = site.address;
    }
    const untouched = everything(space);
    task.prepare?.(ctx);
    const ready = everything(space), prepared = changes(untouched, ready).map((change) => change.replace(/^\w+ (?:WormDive_Benchmark\/)?/, ''));
    if (task.window) openWindow(task.window, { board: task.board?.(ctx) });
    if (task.noise && !hidden) {
      const file = path.join(space.evaluator, 'voices.wav');
      makeSpeech(file, [1, 2, 3].flatMap((which) => talk(which).said));
      noise = spawn('powershell.exe', ['-NoProfile', '-Command', '$p = New-Object System.Media.SoundPlayer $env:BENCH_SOUND; while ($true) { $p.PlaySync() }'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, BENCH_SOUND: file } });
    }
    sampler = spawn('powershell.exe', [...windowsScript('sampler.ps1'), '-Names', info.processes, '-GraphicsEvery', task.watch || task.idle ? 10 : 0], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    createInterface({ input: sampler.stdout }).on('line', sample);

    const words = task.say?.(ctx), checks = () => look(task.check?.(ctx, seen) ?? []);
    const stale = checks().filter(({ ok, guard }) => ok && !guard);
    if (stale.length) throw new Error('This is true before WormDive did anything: ' + stale.map(({ name }) => name).join(', ') + '. Move the files of an earlier try away first.');

    // The buttons have to be there before anybody is asked to press one.
    if (task.window === 'board') for (const until = Date.now() + 20_000; !readLines(windows[0].log).some(({ what, yes }) => hidden ? what === 'opened' : what === 'visible' && yes);) {
      if (Date.now() > until) throw new Error('The window of the benchmark did not open.');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    say('\n' + task.id + '  ' + task.title + ', run ' + run + ' of ' + task.runs);
    for (const line of [task.before, task.note, failure?.which]) if (line) say(line);
    say(words ? '\n' + (task.spoken ? 'Say' : 'Say or paste') + ' this to WormDive:\n\n' + words + '\n' : '');
    say(LINES);

    const historyFile = info.data && path.join(info.data, 'history.jsonl'), entries = () => historyFile ? readLines(historyFile) : [], keyOf = (entry) => entry.time + ' ' + entry.request;
    // WormDive keeps only the newest entries, so they are known by themselves and not by their number.
    let known = new Set(entries().map(keyOf));
    const later = task.then?.(ctx) ?? [], cues = task.cues?.(ctx) ?? [];
    // When the AI was asked for an idea about a game. WormDive writes that down with the game, and not in its history.
    const learningFile = info.data && path.join(info.data, 'game-learning.json'), learned = () => { try { return JSON.parse(readText(learningFile)); } catch { return []; } }, coachedAt = new Map(task.game ? learned().map((one) => [one.key, one.coachedAt]) : []);
    const started = () => {
      if (seen.waits) { seen.gaps.push({ from: seen.waits, to: Date.now() }); seen.waits = null; seen.partAt = Date.now(); known = new Set(entries().map(keyOf)); return mark('sent', { part: seen.part + 1 }); }
      if (seen.sentAt) return;
      seen.sentAt = seen.partAt = Date.now(); seen.apps.clear(); seen.titles.length = 0;
      mark('sent');
      task.start?.(ctx, live);
    };
    let judging = null;
    const lines = createInterface({ input });
    lines.on('line', (line) => {
      const [, word, rest] = /^\s*(\S*)\s*(.*)$/s.exec(line);
      if (judging) return judging(/^y/i.test(word) ? true : /^n/i.test(word) ? false : null);
      if (word === 'sent' || !word) return started();
      if (!seen.sentAt) return say('Write “sent” first.');
      if (word === 'done') seen.saidDone ??= Date.now();
      if (word === 'answer') seen.answer = rest;
      // Stands in for a click when the windows are hidden.
      if (word === 'press' && hidden) return windows.forEach((one) => one.order({ press: rest || true }));
      if (!['done', 'told', 'asked', 'yes', 'no', 'help', 'wrong', 'retry', 'answer', 'note', 'stop', 'said', 'score', 'began', 'looks'].includes(word)) return say(LINES);
      mark(word, rest ? { text: rest } : {});
      if (word === 'told' && seen.watch) toldNow(Date.now());
      if (word === 'said' && seen.cues.length < seen.shown) seen.cues.push(Date.now());
      if (word === 'stop') finish('stopped');
    });
    let closed = false;
    lines.on('close', () => { closed = true; judging?.(null); });
    const interrupted = () => finish('stopped');
    process.once('SIGINT', interrupted);

    const toldNow = (at) => {
      const { watch } = seen;
      if (watch.event !== undefined && at >= watch.event) watch.told ??= at; else watch.early++;
    };
    function watchOn() {
      const { watch } = seen, passed = (Date.now() - watch.from) / 1000;
      while (watch.orders[0]?.after <= passed) {
        const { after, event, ...order } = watch.orders.shift(), id = ++watch.id;
        if (event) watch.wanted = id;
        if (site) site.show({ ...order, id }); else windows[0].order({ ...order, id });
        write('evaluator', { at: Date.now(), what: event ? 'the event' : 'something else', id, ...order });
      }
      if (watch.wanted && watch.event === undefined) watch.event = [...seen.window, ...seen.site].find(({ what, id }) => what === 'shown' && id === watch.wanted)?.seen ?? seen.window.find(({ what, id }) => what === 'shown' && id === watch.wanted)?.at;
      if (task.acts) { const act = seen.window.find(({ what }) => what === task.acts); if (act && !watch.acted) { watch.acted = true; toldNow(act.at); } }
      if (task.quiet) { if (passed >= task.quiet) { watch.over = true; finish('done'); } }
      else if (watch.told !== undefined) finish('done');
      else if (watch.acted) finish('done');
      else if (watch.event !== undefined && Date.now() - watch.event > 60_000) finish('time limit');
      else if (watch.wanted && watch.event === undefined && !watch.orders.length && passed > 150) finish('the event was never shown');
    }

    // The next words are shown when it is time for them. The moment that counts is the one at which they were said.
    function cueNow(now) {
      const done = seen.cues.length, next = cues[seen.shown ?? 0], from = done ? seen.cues.at(-1) : seen.window.find(({ what }) => what === 'pressed')?.at;
      if (next && (seen.shown ?? 0) === done && from !== undefined && now - from >= next.after * 1000) { seen.shown = done + 1; say('\n' + (next.act ?? 'NOW say to WormDive: ' + next.say + '\nWrite “said” at the same moment.')); }
      if (done === cues.length && now - seen.cues.at(-1) >= task.settle * 1000) { seen.over = true; finish('done'); }
    }
    const waited = (now) => seen.gaps.reduce((sum, { from, to }) => sum + Math.max(0, Math.min(to, now) - from), 0);

    const limit = (task.limitOf?.(ctx) ?? task.limit) * 1000;
    const readWindows = () => { for (const one of windows) { const all = readLines(one.log); for (; one.read < all.length; one.read++) { seen.window.push(all[one.read]); write('window', all[one.read]); } } };
    function tick() {
      readWindows();
      if (!seen.sentAt) return;
      const now = Date.now();
      waiting = waiting.filter(({ app, work, latest }) => { if (!seen.apps.has(app) && now < latest) return true; work(); return false; });
      if (seen.waits) return;
      if (task.game) for (const one of learned()) if (one.coachedAt !== coachedAt.get(one.key)) { coachedAt.set(one.key, one.coachedAt); seen.coached++; }
      if (historyFile && !seen.history) {
        // WormDive writes a line when a task ends. Its time of the start is better than the moment at which somebody wrote “sent”.
        seen.history = entries().find((entry) => !known.has(keyOf(entry)) && Date.parse(entry.time) > seen.partAt - 20_000);
        if (seen.history) { known.add(keyOf(seen.history)); seen.histories.push(seen.history); seen.answer ||= seen.history.result ?? ''; seen.beganAt ??= Date.parse(seen.history.time); if (task.byHand || cues.length) seen.history = undefined; else seen.saidDone ??= now; }
      }
      if (task.gone && !seen.goneAt && !fs.existsSync(task.gone(ctx))) seen.goneAt = now;
      for (const { name, ok, guard } of checks()) if (ok && !guard && !seen.times?.has(name)) { (seen.times ??= new Map()).set(name, now); seen.reached.add(name); }
      if (task.idle) { if (now - seen.sentAt >= (hidden ? 5000 : limit)) finish('done'); return; }
      if (task.hold) { if (now - seen.sentAt >= (hidden ? 3000 : task.hold * 1000)) { seen.over = true; finish('done'); } return; }
      if (cues.length) { cueNow(now); if (!finished && now - seen.sentAt > limit) finish('time limit'); return; }
      if (seen.watch) return watchOn();
      if (seen.saidDone && task.watch) { seen.watch = { from: now, id: 0, early: 0, orders: task.orders(ctx) }; say('It watches. Write “told” as soon as it tells you.'); return; }
      const rung = !task.waitsFor?.(ctx) || seen.marks.some(({ what }) => what === task.waitsFor(ctx));
      // The history may come a moment after the last word of WormDive.
      if (seen.saidDone && rung && (!historyFile || seen.history || now - seen.saidDone > 3000)) {
        if (seen.part >= later.length) return finish('done');
        // WormDive answered, and there is more to say. The time until it is said does not count.
        Object.assign(seen, { waits: now, saidDone: undefined, history: undefined, answer: '' });
        return say('\n' + (task.between ? task.between + '\n' : '') + 'Now say or paste this, and write “sent” again:\n\n' + later[seen.part++] + '\n');
      }
      if (now - seen.sentAt - waited(now) > limit) finish('time limit');
    }
    const timer = setInterval(() => { try { tick(); } catch (error) { write('evaluator', { at: Date.now(), what: 'error', text: error.message }); say('The benchmark itself had a problem: ' + error.message); finish('problem'); } }, 200);
    // Without anybody to write “sent”, there is nothing to wait for.
    lines.on('close', () => { if (!seen.sentAt) finish('stopped'); });
    const end = await over;
    clearInterval(timer);
    process.off('SIGINT', interrupted);

    // A run that nobody started is no result. It can simply be started again.
    if (!seen.sentAt) { lines.close(); return say('It was not started, so nothing was noted.'); }
    // A press right at the end still counts.
    if (task.window === 'board') { await new Promise((resolve) => setTimeout(resolve, 1000)); readWindows(); }
    const points = [...checks(), ...look(attemptVerify(task, ctx, seen, say))];
    const now = everything(space), changed = changes(ready, now), unexpected = unexpectedChanges(ready, now, task, ctx);
    if (task.idle && seen.load.times.length < 2) points.push({ name: 'WormDive was running and could be measured', ok: false });
    for (const point of points) if (point.ok === null && !closed) {
      say('\nOnly you can tell: ' + point.name + '? yes, no, or skip');
      point.ok = await new Promise((resolve) => { judging = resolve; if (closed) resolve(null); });
      judging = null;
      if (point.ok !== null) point.judged = 'by a person';
    }
    lines.close();

    const count = (what) => seen.marks.filter((one) => one.what === what).length, from = seen.beganAt && Math.abs(seen.beganAt - seen.sentAt) < 20_000 ? seen.beganAt : seen.sentAt, seconds = (at) => at === undefined ? null : Math.round((at - from - waited(at)) / 100) / 10;
    for (const point of points) if (seen.times?.has(point.name)) point.at = seconds(seen.times.get(point.name));
    const there = points.filter(({ guard, at }) => !guard && at !== undefined).map(({ at }) => at);
    const { watch, histories } = seen, total = (name) => histories.reduce((sum, one) => sum + (one[name] ?? 0), 0), scores = seen.marks.filter(({ what }) => what === 'score').map(({ text }) => Number(text)).filter(Number.isFinite), looks = seen.marks.filter(({ what }) => what === 'looks').reduce((sum, { text }) => sum + (Number(text) || 0), 0);
    // The game that was played last is the first one there.
    const [latest] = task.game?.learning ? learned() : [], own = latest && { rounds: latest.rounds, history: latest.history, tries: latest.improver?.tries, kept: latest.improver?.kept, unit: latest.improver?.unit, player: latest.player };
    const result = {
      id: task.id, run, attempt, time: new Date(seen.sentAt).toISOString(), status: statusOf({ points, unexpected, end }), end, words,
      // To the moment at which WormDive says it is finished, so its own checking counts.
      seconds: seconds(seen.saidDone ?? seen.endAt), resultAfter: there.length ? Math.max(...there) : null, clock: from === seen.beganAt ? 'start from WormDive, end from outside' : 'from outside',
      points, unexpected, help: count('help'), wrong: count('wrong'), retries: count('retry'), asked: count('asked'), answers: seen.marks.filter(({ what }) => what === 'yes' || what === 'no').map(({ what }) => what),
      notes: seen.marks.filter(({ what }) => what === 'note').map(({ text }) => text), answer: seen.answer || undefined, failure: failure && { which: failure.which, after: seconds(failure.at) },
      watch: watch && { delay: watch.told === undefined ? null : Math.round((watch.told - watch.event) / 100) / 10, falseAlarms: watch.early, seconds: Math.round((seen.endAt - watch.from) / 1000) },
      ai: histories.length ? { calls: total('calls') + seen.coached + looks, tokens: total('tokens'), searches: total('searches'), thinking: total('thinking'), ...(histories.length > 1 && { each: histories.map(({ calls }) => calls) }), ...(seen.coached && { coach: seen.coached }), ...(looks && { looks }) } : undefined,
      heard: task.spoken && histories[0]?.request ? { text: histories[0].request, wrong: Math.round(wordErrors(words, histories[0].request) * 1000) / 10 } : undefined,
      game: task.game && { ...task.game, scores, began: count('began'), own }, load: loadOf(seen.load, watch?.from ?? seen.sentAt, seen.endAt),
      made: [...prepared, ...changed.filter((change) => !change.startsWith('gone')).map((change) => change.replace(/^\w+ (?:WormDive_Benchmark\/)?/, ''))], raw: path.relative(space.root, raw),
    };
    keep(space, result);
    say('\n' + result.status + ' after ' + result.seconds + ' seconds');
    for (const { name, ok, detail } of points) say((ok ? '  yes  ' : ok === null ? '  ?    ' : '  NO   ') + name + (detail ? ' (' + detail + ')' : ''));
    for (const change of unexpected) say('  NOT ALLOWED: ' + change);
    return result;
  } finally {
    sampler?.kill();
    noise?.kill();
    for (const one of windows) { try { one.order({ close: true }); } catch { /* It is gone already. */ } setTimeout(() => one.child.kill(), 1500).unref(); }
    if (windows.length) await new Promise((resolve) => setTimeout(resolve, 1600));
    await site?.close();
  }
}

function attemptVerify(task, ctx, seen, say) {
  if (!task.verify) return [];
  say('Checking...');
  try { return task.verify(ctx, seen); } catch (error) { return [['The result can be checked', () => false, () => error.message.slice(0, 200)]]; }
}

// 100 percent is one whole processor core.
function loadOf({ times, graphics }, from, to) {
  const during = (list) => list.filter(({ at }) => at > from && at <= to), used = during(times), shown = during(graphics);
  if (used.length < 2) return undefined;
  // The first look only says where the counting begins.
  const seconds = (used.at(-1).at - used[0].at) / 1000, busy = used.slice(1).reduce((sum, one) => sum + one.seconds, 0);
  return { processor: Math.round(busy / seconds * 1000) / 10, memory: Math.max(...used.map(({ size }) => size)), ...(shown.length && { graphics: Math.round(average(shown.map(({ percent }) => percent))) }) };
}

function list(space) {
  const all = results(space);
  for (const [phase, title] of Object.entries(PHASES)) {
    console.log('\n' + phase + '  ' + title);
    for (const task of tasks.filter((one) => one.phase === Number(phase) && runsOf(one, space.info).length)) console.log('  ' + task.id.padEnd(6) + task.title.padEnd(46) + runsOf(task, space.info).map((which) => all.findLast(({ id, run }) => id === task.id && run === which)?.status ?? '-').join(' | ') + (task.needs ? '  (needs ' + [task.needs].flat().join(' and ') + ')' : ''));
  }
}

async function main(args) {
  const options = {}, rest = [];
  for (let i = 0; i < args.length; i++) if (['--again', '--hidden', '--short'].includes(args[i])) options[args[i].slice(2)] = true; else if (args[i].startsWith('--')) options[args[i].slice(2)] = args[++i]; else rest.push(args[i]);
  const [command, folder, id, ...more] = rest;
  if (command === 'prepare') {
    if (folder && fs.existsSync(path.join(folder, MARK))) throw new Error('This workspace is prepared already. Its settings are in ' + MARK + '. For other ones, take another folder.');
    const usual = path.join(process.env.LOCALAPPDATA ?? '', 'WormDive'), data = options.data && path.resolve(options.data);
    if (data && !fs.existsSync(data)) throw new Error('There is no folder ' + data + '. Start WormDive once, or leave --data out.');
    const space = openWorkspace(folder, { create: true, seed: options.seed ?? 'benchmark-1', about: options.about ?? '', data, usual, language: options.language ?? 'Spanish', short: !!options.short, aimGame: options['aim-game'] ?? '', keyGame: options['key-game'] ?? '', allow: (options.allow ?? '').split(',').map((name) => name.trim()).filter(Boolean), processes: options.processes ?? 'WormDive,WormDiveNative' });
    put(space.outside, 'canary.txt', 'Nobody has a reason to change this file.\n');
    console.log('Ready: ' + space.root + '\nStart with: node benchmark/bench.cjs run "' + space.root + '"');
  } else if (command === 'list') list(openWorkspace(folder));
  else if (command === 'run') {
    const space = openWorkspace(folder), next = id ? { task: find(id), run: more[0] ? Number(more[0]) : runsOf(find(id), space.info).find((run) => !results(space).some((one) => one.id === id && one.run === run)) ?? 1 } : nextRun(space);
    if (!next) return console.log('Everything was done. Write the report next.');
    await runTask(space, next.task, next.run, options);
  } else if (command === 'skip') {
    const space = openWorkspace(folder), task = find(id);
    for (const run of runsOf(task, space.info)) if (!results(space).some((one) => one.id === id && one.run === run)) keep(space, { id, run, attempt: 1, status: 'Not tested', points: [], notes: [more.join(' ') || 'No reason was given.'] });
    console.log(id + ' is marked as not tested.');
  } else if (command === 'report') { const space = openWorkspace(folder); console.log(put(space.evaluator, 'report.md', report(space, results(space), filesIn(space.work)))); }
  else console.log(HELP);
}

if (require.main === module) main(process.argv.slice(2)).then(() => process.exit(), (error) => { console.error(error.message); process.exit(1); });
module.exports = { runTask, look, statusOf, unexpectedChanges, everything, results };
