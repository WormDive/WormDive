const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { parseCommand } = require('../src/local-commands.cjs');
const { quiet, ACTS } = require('../src/pc-words.cjs');
const { Programs } = require('../src/programs.cjs');
const { Pc } = require('../src/pc.cjs');
const { DesktopPlan } = require('../src/desktop-plan.cjs');
const { NativeDesktop } = require('../src/native.cjs');

const root = path.resolve(__dirname, '..'), helper = path.join(root, 'build', 'WormDiveNative.exe');
const said = (text) => { const steps = parseCommand(text); return steps?.length === 1 ? steps[0] : steps; };

test('what runs, and what is to be done with it, is understood in many wordings', () => {
  const cases = {
    programs: ['What programs are running?', 'which apps are open right now', 'show me all running processes', 'what is running in the background?', 'list my open programs', 'what’s running on my PC', 'show the background processes', 'what apps do I have open'],
    'running discord': ['is the app Discord running?', 'is the Discord app still running', 'check if the program Discord is running', 'is discord.exe running', 'is Discord running in the background', 'is Discord running on my PC'],
    'service print spooler': ['is the print spooler service running?', 'is the service print spooler running', 'check whether the print spooler service is on', 'what is the status of the print spooler service', 'see if the Print Spooler service runs'],
    'end program onedrive': ['end the OneDrive process', 'kill the process OneDrive', 'stop OneDrive running in the background', 'end task OneDrive', 'close the background app OneDrive', 'terminate onedrive.exe', 'kill OneDrive in the background'],
    'relaunch spotify': ['restart Spotify', 'relaunch the Spotify app', 'close Spotify and open it again', 'turn Spotify off and on again', 'quit Spotify and reopen it', 'reopen Spotify', 'Can you restart Spotify for me please?'],
    taskbar: ['restart the taskbar', 'the taskbar is frozen', 'my taskbar is not responding', 'restart Windows Explorer', 'restart explorer', 'the taskbar hangs again', 'unfreeze the taskbar', 'taskbar doesn’t respond'],
    'priority blender up': ['raise the priority of Blender', 'give Blender a higher priority', 'increase Blender’s priority', 'bump up the cpu priority of Blender'],
    'priority blender down': ['lower the priority of Blender', 'give Blender less priority', 'reduce the Blender priority'],
    'priority blender high': ['set Blender to high priority', 'set the priority of Blender to high', 'run Blender at high priority', 'set Blender’s priority to high'],
    'priority blender normal': ['put Blender back to normal priority', 'set the priority of Blender back to normal'],
    'priority blender low': ['give Blender low priority', 'set blender to low priority'],
  };
  for (const [wanted, texts] of Object.entries(cases)) for (const text of texts) {
    const step = said(text);
    assert.equal([step?.target, step?.text, step?.change ?? step?.level].filter(Boolean).join(' ').toLowerCase(), wanted, text);
  }
  for (const text of ['close everything except Discord and Spotify', 'close all my apps but keep Discord and Spotify open', 'close everything and leave Discord and Spotify open', 'keep only Discord and Spotify open', 'close all other programs except for Discord, and Spotify'])
    assert.deepEqual({ ...said(text), except: said(text)?.except.toLowerCase() }, { do: 'window', change: 'close', every: true, except: 'discord and spotify' }, text);
  assert.ok(quiet(parseCommand('what programs are running')) && quiet(parseCommand('is the app Discord running')));
  assert.ok(!quiet(parseCommand('end the OneDrive process')));
  for (const target of ['programs', 'running', 'service', 'end program', 'relaunch', 'close others', 'priority', 'taskbar']) assert.ok(ACTS.includes(target), target);
});

test('words that only sound alike are left to the AI', () => {
  for (const text of ['is the dishwasher running', 'is my nose running', 'is the store open', 'what is running through my head', 'what is open on Sunday', 'restart the game', 'restart the video', 'restart the server', 'restart it', 'restart in ten minutes', 'restart my essay',
    'start the essay over', 'kill the process on port 3000', 'set this task to high priority', 'give this email a high priority', 'raise the priority of this ticket', 'my priority is family', 'hide the taskbar', 'move the taskbar to the top',
    'why is the taskbar frozen', 'how do I restart the taskbar', 'should I restart Discord', 'is running good for you', 'restart Spotify and play some jazz for the party', 'do not restart Discord'])
    assert.equal(parseCommand(text), null, text);
  assert.equal(said('restart my computer').target, 'restart');
  assert.equal(said('restart windows').target, 'restart');
  assert.equal(said('close the frozen app').target, 'frozen');
});

// A PC of its own, so that nothing real is touched.
const part = (id, more) => ({ id, started: 's' + id, kept: null, window: false, ...more });
function world(more = {}) {
  const sent = [], asked = [], state = {
    programs: [
      { name: 'Discord', title: 'Discord', memory: 300, processes: [part(1, { window: true }), part(2)] },
      { name: 'OneDrive', title: 'Microsoft OneDrive', memory: 90, processes: [part(3), part(4)] },
      { name: 'explorer', title: 'Windows Explorer', memory: 80, processes: [part(5, { kept: 'taskbar', window: true })] },
      { name: 'svchost', title: 'Host Process for Windows Services', memory: 0, processes: [part(6, { kept: 'windows' })] },
      { name: 'conhost', title: 'Console Window Host', tool: true, memory: 5, processes: [part(7)] },
      { name: 'node', title: 'Node.js', memory: 50, processes: [part(8, { kept: 'wormdive' }), part(9)] },
    ],
    services: [{ name: 'Spooler', title: 'Print Spooler', state: 'running' }, { name: 'wuauserv', title: 'Windows Update', state: 'stopped' }, { name: 'cbdhsvc_4f2a1', title: 'Clipboard User Service_4f2a1', state: 'running' }],
  };
  const native = { request: async (method, fields) => {
    sent.push(fields);
    if (fields.act === 'endProgram') { const gone = new Set(fields.processes.map(({ id }) => id)); state.programs = state.programs.map((one) => ({ ...one, processes: one.processes.filter(({ id }) => !gone.has(id)) })).filter(({ processes }) => processes.length); more.after?.(state); return { ended: gone.size, refused: more.refused ?? 0 }; }
    if (fields.act === 'priority') return { before: 'normal', level: fields.to ?? (fields.by > 0 ? 'above normal' : 'below normal'), changed: 1, refused: 0 };
    return state[fields.act] ?? true;
  } };
  const programs = new Programs({ native, apps: async () => [{ name: 'Blender' }, { name: 'Discord' }], rest: async () => {} });
  const ask = (answer) => async (question, must) => { asked.push([question, must]); return answer; };
  return { programs, native, sent, asked, ask, state, did: (act) => sent.filter((one) => one.act === act) };
}

test('it tells what runs, and a program or service that is not there is left to the AI', async () => {
  const { programs, native } = world(), pc = new Pc({ native, programs });
  const all = await pc.do({ target: 'programs' });
  assert.match(all, /^1 program has a window: Discord\. 2 more run in the background: Microsoft OneDrive, Node\.js\./);
  assert.doesNotMatch(all, /Console|Host Process|Explorer/);
  assert.match(await pc.do({ target: 'running', text: 'discord' }), /^Yes, Discord is running and has a window/);
  assert.match(await pc.do({ target: 'running', text: 'onedrive.exe' }), /in the background/);
  assert.equal(await pc.do({ target: 'running', text: 'blender' }), 'No, Blender is not running.');
  assert.match(await pc.do({ target: 'running', text: 'print spooler' }), /service “Print Spooler” is running/);
  assert.match(await pc.do({ target: 'service', text: 'windows update' }), /“Windows Update” is not running/);
  assert.match(await pc.do({ target: 'service', text: 'clipboard user' }), /“Clipboard User Service” is running/);
  for (const text of ['dishwasher', 'bus']) await assert.rejects(pc.do({ target: 'service', text }), /No program or service/);
});

test('a program without a window ends only after a yes, and what Windows or WormDive needs never does', async () => {
  const { programs, asked, ask, did } = world();
  await assert.rejects(programs.end('OneDrive', ask(false)), (error) => error.declined);
  assert.equal(did('endProgram').length, 0);
  assert.match(asked[0][0], /without a window.*2 of it are running.*lost/);
  assert.equal(asked[0][1], true, 'It asks with full access too');
  assert.equal(await programs.end('OneDrive', ask(true)), 'Ended “Microsoft OneDrive”.');
  assert.deepEqual(did('endProgram')[0].processes, [{ id: 3, started: 's3' }, { id: 4, started: 's4' }]);
  const count = asked.length;
  await assert.rejects(programs.end('svchost', ask(true)), /part of Windows/);
  await assert.rejects(programs.end('explorer', ask(true)), /restart the taskbar/);
  await assert.rejects(programs.end('Discord', ask(true)), /has a window/);
  await assert.rejects(programs.end('one', ask(true)), /No program/);
  assert.equal(await programs.end('Blender', ask(true), { maybe: true }), null);
  assert.equal(asked.length, count, 'Nothing is asked for what cannot be done');
  // The part that belongs to WormDive stays.
  await programs.end('node', ask(true));
  assert.deepEqual(did('endProgram').at(-1).processes, [{ id: 9, started: 's9' }]);
  assert.equal(did('endProgram').length, 2);
});

test('it says when a program comes back by itself, or when Windows refuses', async () => {
  const again = world({ after: (state) => state.programs.push({ name: 'OneDrive', title: 'Microsoft OneDrive', memory: 1, processes: [part(30)] }) });
  assert.match(await again.programs.end('OneDrive', again.ask(true)), /started it again/);
  const refused = world({ refused: 2 });
  await assert.rejects(refused.programs.end('OneDrive', refused.ask(true)), /did not let/);
});

test('priority and the taskbar', async () => {
  const { programs, asked, ask, did } = world();
  assert.match(await programs.do({ target: 'priority', text: 'discord', change: 'up' }), /above normal now, it was normal/);
  assert.match(await programs.do({ target: 'priority', text: 'Discord to high' }), /is high now/);
  assert.match(await programs.do({ target: 'priority', text: 'Discord lower' }), /is below normal now/);
  assert.deepEqual(did('priority').map(({ to, by }) => to ?? by), [1, 'high', -1]);
  await assert.rejects(programs.do({ target: 'priority', text: 'Discord' }), /low, normal, or high/);
  await assert.rejects(programs.do({ target: 'priority', text: 'svchost high' }), /part of Windows/);
  await assert.rejects(programs.do({ target: 'taskbar' }, ask(false)), (error) => error.declined);
  assert.equal(did('taskbar').length, 0);
  await programs.do({ target: 'taskbar' }, ask(true));
  assert.deepEqual([did('taskbar').length, asked.at(-1)[1]], [1, true]);
});

// windows: what is open. keep: titles of windows that the user keeps when asked about unsaved work.
function desk(windows, { keep = [], tray = false, yes = true } = {}) {
  const { programs, native, did, state } = world(), asked = [], closed = [], opened = [];
  if (!tray) state.programs = [];
  const plan = new DesktopPlan({ display: 'd', native: { request: async (method, fields) => method === 'machine' ? native.request(method, fields) : true }, require() {}, askReview: async (_session, question, _signal, { must } = {}) => { asked.push([question, must]); return typeof yes === 'function' ? yes(question) : yes; } });
  let open = windows.map((window, index) => ({ handle: String(index + 1), process: index + 1, minimized: false, owner: null, display: 'd', ...window }));
  state.frozen = [];
  Object.assign(plan, {
    pc: { programs },
    apps: async () => ['Discord', 'Spotify', 'Chrome', 'Command and Conquer', 'Blender'].map((name) => ({ id: name, name })),
    allWindows: async () => open, calm: async () => {}, state: async () => ({ foreground: '1', process: 1 }),
    close: async (_session, window) => {
      if (keep.includes(window.title)) throw Object.assign(new Error('The user chose to keep it open. Do not close it.'), { question: 'Okay, I left it open.' });
      closed.push(window.title); open = open.filter((one) => one !== window && !(window.whole && one.app === window.app));
      if (tray) state.programs = state.programs.map((one) => one.title === window.app ? { ...one, processes: one.processes.map((each) => ({ ...each, window: false })) } : one);
    },
    openApp: async (_session, name) => { opened.push(name); return 'opened ' + name; },
  });
  return { plan, asked, closed, opened, did, state };
}
const WINDOWS = [{ title: 'notes', app: 'notepad' }, { title: 'Discord', app: 'Discord' }, { title: 'news - Chrome', app: 'chrome' }, { title: 'mail - Chrome', app: 'chrome' }, { title: 'Spotify', app: 'Spotify' }];

test('everything closes except what is named, and one that stays open does not keep the rest', async () => {
  const one = desk(WINDOWS, { keep: ['notes'] });
  assert.match(await one.plan.step({}, { do: 'window', change: 'close', every: true, except: 'Discord and Chrome' }), /^closed 1 windows? and left “notes” open$/);
  assert.deepEqual(one.closed, ['Spotify']);
  assert.equal(one.asked[0][1], true);
  const other = desk(WINDOWS);
  await assert.rejects(other.plan.step({}, { do: 'window', change: 'close', every: true, except: 'Chrome and Blender' }), /“Blender”, so nothing was closed/);
  assert.deepEqual([other.closed, other.asked], [[], []]);
  await other.plan.step({}, { do: 'pc', target: 'close others', text: 'Chrome' });
  assert.deepEqual(other.closed, ['notes', 'Discord', 'Spotify']);
  const no = desk(WINDOWS, { yes: false });
  await assert.rejects(no.plan.step({}, { do: 'pc', target: 'close others', text: 'Chrome' }), (error) => error.declined);
  assert.deepEqual(no.closed, []);
});

test('an app is started again only after it closed the normal way', async () => {
  const one = desk(WINDOWS);
  assert.equal(await one.plan.step({}, { do: 'pc', target: 'relaunch', text: 'spotify' }), 'restarted “Spotify”');
  assert.deepEqual([one.closed, one.opened, one.asked], [['Spotify'], ['Spotify'], []]);
  const many = desk(WINDOWS);
  await many.plan.step({}, { do: 'pc', target: 'relaunch', text: 'chrome' });
  assert.match(many.asked[0][0], /closes its 2 windows/);
  const kept = desk(WINDOWS, { keep: ['Spotify'] });
  await assert.rejects(kept.plan.step({}, { do: 'pc', target: 'relaunch', text: 'spotify' }), /keep it open/);
  assert.deepEqual(kept.opened, []);
  const tray = desk(WINDOWS, { tray: true });
  assert.equal(await tray.plan.step({}, { do: 'pc', target: 'relaunch', text: 'discord' }), 'restarted “Discord”');
  assert.equal(tray.did('endProgram').length, 1);
  const stays = desk(WINDOWS, { tray: true, yes: false });
  assert.match(await stays.plan.step({}, { do: 'pc', target: 'relaunch', text: 'discord' }), /in the background kept running/);
  assert.deepEqual([stays.did('endProgram').length, stays.opened], [0, ['Discord']]);
  const own = desk([], { tray: true });
  own.state.programs = [{ name: 'Blender', title: 'Blender', memory: 1, processes: [part(1, { kept: 'wormdive' })] }];
  await assert.rejects(own.plan.step({}, { do: 'pc', target: 'relaunch', text: 'blender' }), /part of WormDive/);
  const unknown = desk(WINDOWS);
  await assert.rejects(unknown.plan.step({}, { do: 'pc', target: 'relaunch', text: 'dishwasher' }), /nothing was closed/);
  assert.deepEqual(unknown.closed, []);
});

test('closing an app that has no window ends its program, after a yes', async () => {
  const one = desk(WINDOWS, { tray: true });
  assert.equal(await one.plan.step({}, { do: 'window', change: 'close', target: 'OneDrive' }), 'Ended “Microsoft OneDrive”.');
  assert.equal(one.asked[0][1], true);
  // The other way round, one with a window is closed and not ended.
  await one.plan.step({}, { do: 'pc', target: 'end program', text: 'Discord' });
  assert.deepEqual([one.closed, one.did('endProgram').length], [['Discord'], 1]);
  await assert.rejects(one.plan.step({}, { do: 'window', change: 'close', target: 'Blender' }), /No open window/);
});

// Only programs that this test has started itself are ended. They have no window.
test('Windows is asked for real, and only the program of this test ends', { skip: process.platform !== 'win32' || !fs.existsSync(helper) }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-programs-')), file = path.join(folder, 'WormDiveSleeper.exe'), started = [];
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', '/out:' + file, path.join(__dirname, 'fixtures', 'sleeper.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const native = new NativeDesktop(helper), programs = new Programs({ native });
  t.after(async () => {
    for (const id of started) try { process.kill(id); } catch { /* It has ended. */ }
    native.close();
    for (let i = 0; i < 20; i++) try { fs.rmSync(folder, { recursive: true, force: true }); break; } catch { await new Promise((done) => setTimeout(done, 100)); }
  });
  const alone = () => { const note = path.join(folder, 'id.txt'); spawnSync(file, [note], { stdio: 'ignore', windowsHide: true }); const id = Number(fs.readFileSync(note, 'utf8')); assert.ok(id > 4); started.push(id); return id; };
  const first = alone(), mine = async () => (await programs.list()).find(({ name }) => name === 'WormDiveSleeper');

  const all = await programs.list(), whole = all.flatMap((one) => one.processes);
  // What keeps Windows running is known by what it is, whatever it is called.
  for (const name of ['csrss', 'winlogon', 'lsass', 'services', 'dwm', 'svchost', 'System']) for (const one of all.filter((item) => item.name === name)) assert.equal(one.kept, 'windows', name);
  assert.equal(whole.find(({ id }) => id === process.pid).kept, 'wormdive');
  assert.deepEqual([(await mine()).title, (await mine()).kept, (await mine()).window], ['WormDive test sleeper', null, false]);
  assert.ok((await native.request('machine', { act: 'services' })).some(({ state }) => state === 'running'));

  const [one] = (await mine()).free;
  assert.equal(one.id, first);
  // It starts with the priority of whatever runs this test, which can be a low one.
  os.setPriority(first, os.constants.priority.PRIORITY_NORMAL);
  assert.match(await programs.priority('WormDiveSleeper', 'down'), /below normal now, it was normal/);
  assert.equal(os.getPriority(first), os.constants.priority.PRIORITY_BELOW_NORMAL);
  assert.match(await programs.priority('WormDiveSleeper normal'), /is normal now/);

  // The same number with another start is another program.
  assert.deepEqual(await native.request('machine', { act: 'endProgram', processes: [{ id: first, started: '1' }] }), { ended: 0, refused: 0 });
  // A program that WormDive works with is left alone, also when it is named directly.
  const child = spawn(file, [], { windowsHide: true });
  started.push(child.pid);
  await once(child, 'spawn');
  const held = (await mine()).processes.find(({ id }) => id === child.pid);
  assert.equal(held.kept, 'wormdive');
  await assert.rejects(native.request('machine', { act: 'endProgram', processes: [one, { id: held.id, started: held.started }] }), /left alone/);
  assert.doesNotThrow(() => process.kill(first, 0), 'When one may not end, none does');

  const second = alone();
  assert.equal(await programs.end('WormDiveSleeper', async (question) => { assert.match(question, /2 of it/); return true; }), 'Ended “WormDive test sleeper”.');
  for (const id of [first, second]) assert.throws(() => process.kill(id, 0));
  assert.doesNotThrow(() => process.kill(child.pid, 0));
});
