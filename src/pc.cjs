const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const os = require('node:os');
const { lasting } = require('./when.cjs');
const { runs } = require('./files.cjs');
const { reckon } = require('./reckon.cjs');
const { fileWork } = require('./file-work.cjs');
const { calendar, mail, unread } = require('./outlook.cjs');
const { rank } = require('./match.cjs');
const { Programs } = require('./programs.cjs');
const { health } = require('./pc-health.cjs');
const { Mixer } = require('./mixer.cjs');
const { Power } = require('./power.cjs');
const { Startup } = require('./startup.cjs');
const { Openers } = require('./openers.cjs');
const { displayText } = require('./display-words.cjs');
const { Displays } = require('./displays.cjs');
const { Network } = require('./network.cjs');
const { Printers } = require('./printers.cjs');

// What the PC itself can do, without a click and without an AI.
// Each answer starts with a capital letter and is said to the user as it is.
const SYSTEM = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
const call = (file, args) => new Promise((resolve, reject) => execFile(file, args, { windowsHide: true, timeout: 20_000 }, (error, output) => error ? reject(error) : resolve(output.trim())));

// Windows offers its radio switches only to newer kinds of programs, and its own PowerShell is one.
const RADIO = `$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$m=[System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'}|select -First 1
function Wait-For($o,$t){$k=$m.MakeGenericMethod($t).Invoke($null,@($o));[void]$k.Wait(8000);$k.Result}
[void][Windows.Devices.Radios.Radio,Windows.System.Devices,ContentType=WindowsRuntime]
if((Wait-For ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus])) -ne 'Allowed'){'denied';exit}
$r=(Wait-For ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]))|?{$_.Kind -eq 'KIND'}
if(!$r){'missing';exit}
$w=@($r)[0].State
foreach($x in $r){if($x.State -ne 'STATE'){[void](Wait-For ($x.SetStateAsync('STATE')) ([Windows.Devices.Radios.RadioAccessStatus]))}}
if(@($r|?{$_.State -ne 'STATE'}).Count){'refused'}else{"$w ok"}`;

// Play and pause for whatever is known to Windows as playing. The media key would only switch between the two.
const MEDIA = RADIO.slice(0, RADIO.indexOf('[void][Windows')) + `[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$g=Wait-For ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$all=@($g.GetSessions());$on=@($all|?{$_.GetPlaybackInfo().PlaybackStatus -eq 'Playing'})
if(!$all.Count){'none';exit}
switch('ACT'){
'pause'{if($on.Count){foreach($s in $on){[void](Wait-For ($s.TryPauseAsync()) ([bool]))}};'ok'}
'play'{if(!$on.Count){if(!(Wait-For ($g.GetCurrentSession().TryPlayAsync()) ([bool]))){'refused';exit}};'ok'}
'who'{[Console]::OutputEncoding=[Text.Encoding]::UTF8;foreach($s in $all){$i=Wait-For ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]);$s.SourceAppUserModelId+[char]9+$s.GetPlaybackInfo().PlaybackStatus+[char]9+$i.Title}}
'song'{$s=if($on.Count){$on[0]}else{'quiet';exit};$i=Wait-For ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]);[Console]::OutputEncoding=[Text.Encoding]::UTF8;$i.Title+[char]10+$i.Artist}}`;

const ASK = { restart: 'Restart the PC now?', shutdown: 'Shut down the PC now?', signout: 'Sign out of Windows now? This closes your apps.', empty: 'Empty the Recycle Bin? This deletes everything in it for good.' };
const DONE = { restart: 'Restarting now.', shutdown: 'Shutting down now.', signout: 'Signing out now.', empty: 'The Recycle Bin is empty.', lock: 'Locked.', sleep: 'Going to sleep.' };

// Plus, minus, times, divided by, powers, and brackets.
function calculate(text) {
  let at = 0;
  const take = (...signs) => signs.includes(text[at]) ? text[at++] : null;
  const number = () => {
    if (take('-')) return -power();
    if (take('(')) { const value = plus(); if (!take(')')) throw new Error('A bracket is missing.'); return value; }
    const found = /^(?:\d+\.?\d*|\.\d+)/.exec(text.slice(at))?.[0];
    if (!found) throw new Error('That is not a sum.');
    at += found.length;
    return Number(found);
  };
  const power = () => { const base = number(); return take('^') ? base ** power() : base; };
  const times = () => { let value = power(); for (let sign; (sign = take('*', '/'));) { const next = power(); if (sign === '/' && !next) throw new Error('Nothing can be divided by zero.'); value = sign === '*' ? value * next : value / next; } return value; };
  const plus = () => { let value = times(); for (let sign; (sign = take('+', '-'));) value = sign === '+' ? value + times() : value - times(); return value; };
  const value = plus();
  if (at < text.length || !Number.isFinite(value)) throw new Error('That is not a sum.');
  return value;
}

const PICTURES = /\.(?:png|jpe?g|gif|webp|bmp|heic|avif|tiff?)$/i;
const KINDS = { pdf: /\.pdf$/i, picture: PICTURES, image: PICTURES, photo: PICTURES, video: /\.(?:mp4|mkv|mov|avi|webm|wmv|m4v)$/i, song: /\.(?:mp3|wav|flac|m4a|ogg|aac|wma)$/i, zip: /\.(?:zip|7z|rar|tar|gz)$/i, document: /\.(?:pdf|docx?|odt|rtf|txt|md|xlsx?|ods|csv|pptx?|odp)$/i };
class Pc {
  // installed: the apps on this PC. files and copies: many files and older copies. watcher: waits for what happens later. apps: () => the installed apps, reminders, clipboard: () => text, open: opens an address of Windows, downloads: the folder, folder: name => path, openFile
  constructor(options) {
    Object.assign(this, { run: call, now: Date.now }, options);
    this.mixer ??= new Mixer(this);
    this.power ??= new Power(this);
    this.displays ??= new Displays({ native: this.native, current: () => this.display?.() });
    this.programs ??= new Programs({ native: this.native, apps: this.apps });
    this.startup = new Startup(this);
    // Windows 11 has a page for each app among the default apps.
    this.openers = new Openers({ native: this.native, open: this.open, newer: Number(os.release().split('.')[2]) >= 22000 });
  }

  // What has music or a video ready: [{ app, playing, title }]
  async media() {
    return (await this.shell(MEDIA.replace('ACT', 'who'))).split(/\r?\n/).map((line) => line.split('\t')).filter((parts) => parts.length > 2).map(([app, state, title]) => ({ app, playing: state === 'Playing', title: title.trim() }));
  }

  async do(step, ask) {
    const { target, text = '', amount, change } = step;
    // agreed: the user said yes to exactly this when it was planned for later.
    if (ASK[target] && !step.agreed && !await ask(ASK[target], target !== 'empty')) throw Object.assign(new Error('The user declined this step. Do not retry it.'), { declined: true });
    const now = new Date(this.now());
    switch (target) {
      case 'time': return 'It’s ' + now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) + '.';
      case 'date': return 'It’s ' + now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) + '.';
      case 'sum': return 'That’s ' + calculate(text).toLocaleString('en-US', { maximumFractionDigits: 6 }) + '.';
      case 'answer': {
        const answer = reckon(text, { now: this.now() });
        if (!answer) throw new Error('That cannot be worked out on this PC.');
        return answer;
      }
      case 'mic state': {
        const now = await this.native.request('machine', { act: 'volume', microphone: true });
        if (!now) return 'No microphone was found.';
        return now.muted ? 'Your microphone is muted in Windows.' : 'Your microphone is on in Windows. An app can still have you muted.';
      }
      case 'battery': {
        const { percent, plugged } = await this.native.request('machine', { act: 'battery' });
        return percent === null ? 'This PC has no battery.' : 'The battery is at ' + percent + '%' + (plugged ? ' and plugged in.' : '.');
      }
      case 'space': {
        const { bavail, bsize, blocks } = await fs.statfs(this.home), size = (count) => Math.round(count * bsize / 1e9).toLocaleString('en-US') + ' GB';
        return 'You have ' + size(bavail) + ' free of ' + size(blocks) + ' on drive ' + path.parse(this.home).root.slice(0, 2) + '.';
      }
      case 'clipboard': {
        const copied = (await this.clipboard()).trim();
        return !copied ? 'There is no text on your clipboard.' : 'Your clipboard says: ' + (copied.length > 600 ? copied.slice(0, 600) + '… It goes on after that.' : copied);
      }
      case 'clear clipboard': await this.emptyClipboard(); return 'Your clipboard is empty now.';
      case 'remind': return this.reminders.add(step);
      case 'reminders': return this.reminders.list();
      case 'cancel': return this.reminders.cancel(text, step.every);
      case 'settings': await this.open('ms-settings:' + text); return 'Opened that page in Windows Settings.';
      case 'download': return this.lastFile(text);
      case 'restart': case 'shutdown':
        // Without force, so an app with unsaved work can still ask.
        await this.run(path.join(SYSTEM, 'shutdown.exe'), [target === 'restart' ? '/r' : '/s', '/t', '3']);
        return DONE[target];
      case 'lock': case 'sleep': case 'signout': case 'empty':
        await this.native.request('machine', { act: target });
        return DONE[target];
      case 'dark mode': case 'light mode':
        await this.native.request('machine', { act: 'theme', light: target === 'light mode' });
        return (target === 'dark mode' ? 'Dark' : 'Light') + ' mode is on.';
      case 'brightness': {
        if (!change && amount === undefined) throw new Error('Say up, down, or a level for the brightness.');
        const { level } = await this.native.request('machine', { act: 'brightness', ...(change ? { by: change === 'up' ? amount : -amount } : { to: amount }) });
        if (level === null) throw new Error('This screen does not let Windows change its brightness.');
        return 'The brightness is at ' + level + '%.';
      }
      case 'volume': {
        if (change) throw new Error('Name the level to set, or press the volume keys.');
        const now = await this.native.request('machine', { act: 'volume', ...(amount !== undefined && { to: amount, ...(amount > 0 && { mute: false }) }) });
        if (!now) throw new Error('No speakers were found.');
        if (amount !== undefined && Math.abs(now.level - amount) > 3) throw new Error('The volume stayed at ' + now.level + '%.');
        return 'The volume is ' + (amount === undefined ? '' : 'now ') + 'at ' + now.level + '%' + (now.muted ? ', and the sound is muted.' : '.');
      }
      case 'mute': case 'microphone': {
        const off = change === 'off', microphone = target === 'microphone';
        if (microphone && !change) throw new Error('Say on or off.');
        const now = await this.native.request('machine', { act: 'volume', mute: microphone ? off : !off, ...(microphone && { microphone }) });
        if (!now) throw new Error('No ' + (microphone ? 'microphone was' : 'speakers were') + ' found.');
        if (now.muted === (microphone ? !off : off)) throw new Error((microphone ? 'Your microphone' : 'The sound') + ' is still ' + (now.muted ? 'muted' : 'on') + '.');
        return (microphone ? 'Your microphone' : 'The sound') + ' is ' + (microphone === off ? 'muted' : 'on') + '.';
      }
      case 'play': case 'pause': case 'song': {
        const said = await this.shell(MEDIA.replace('ACT', target));
        if (target === 'song') return /^(?:none|quiet)$/.test(said) ? 'Nothing is playing right now.' : 'This is “' + said.split(/\r?\n/)[0] + '”' + (said.split(/\r?\n/)[1] ? ' by ' + said.split(/\r?\n/)[1] : '') + '.';
        if (said !== 'ok') throw new Error(said === 'none' ? 'No app has music or a video ready.' : 'The app did not start playing.');
        this.mediaAt = this.now();
        return target === 'play' ? 'It’s playing.' : 'It’s paused.';
      }
      case 'folder': {
        const place = /^[a-z]:$/i.test(text) ? text + '\\' : this.folder(text);
        if (!place || !await fs.stat(place).catch(() => null)) throw new Error('That folder or drive was not found.');
        const problem = await this.openFile(place);
        if (problem) throw new Error(problem);
        return 'Opened ' + (/^[a-z]:$/i.test(text) ? 'drive ' + text.toUpperCase() : 'your ' + text[0].toUpperCase() + text.slice(1) + ' folder') + '.';
      }
      case 'files': {
        const work = step.work ?? fileWork(text);
        if (!work) throw new Error('That is not one of the ways to say it for files. Name the kind of files, the folder they are in, and what to do.');
        return this.files.do(work, (question) => ask(question, false));
      }
      case 'watch': return this.watcher.quick(step.until ? step : {});
      case 'copies': return this.copies.list();
      case 'calendar': return calendar((script) => this.shell(script), /^(?:today|tomorrow|week)$/.test(text) ? text : 'today');
      case 'heard': return this.hearing.answer(step);
      case 'record': return this.record(step.act, step.source);
      case 'diary': return this.watcher.do(step.act);
      case 'showing': case 'unlearn': return this.showing.do(step, (question) => ask(question, false));
      case 'moments': return this.moments.do(step.act, step);
      // An AI can only save, and only while the user keeps the moments.
      case 'clip': return this.moments.do('save', { seconds: amount, sound: text === 'sound' });
      case 'screenshot': return this.screenshot(/^(?:window|all)$/.test(text) ? text : 'screen', !!step.meanwhile);
      case 'translate': return this.interpret(step.to);
      case 'live': return this.live(change, (question) => ask(question, true));
      case 'mail': { const own = await this.unread?.(); return own ? unread(own) : mail((script) => this.shell(script)); }
      case 'memory': return 'This PC has ' + Math.round(os.totalmem() / 2 ** 30) + ' GB of memory, and ' + Math.round(os.freemem() / 2 ** 30) + ' GB of it is free.';
      case 'processor': return 'The processor is ' + os.cpus()[0].model.trim().replace(/\s+/g, ' ') + '.';
      case 'busy': {
        const { percent, processor, memory } = await this.native.request('machine', { act: 'busy' }), told = (list, unit) => list.map(({ name, amount }) => name + ' (' + unit(amount) + ')').join(', ');
        const size = (amount) => amount >= 1000 ? (amount / 1024).toFixed(1) + ' GB' : Math.round(amount) + ' MB';
        return 'The processor is at ' + percent + '%' + (processor.length ? ', mostly for ' + told(processor, (amount) => amount + '%') : '') + '. ' + Math.round(os.freemem() / 2 ** 30) + ' of ' + Math.round(os.totalmem() / 2 ** 30) + ' GB of memory is free' + (memory.length ? ', and the most is used by ' + told(memory, size) : '') + '.';
      }
      case 'network': {
        const { wireless, address, speed } = await this.native.request('machine', { act: 'network' });
        return !address ? 'This PC is not connected to a network.' : 'You’re connected by ' + (wireless ? 'Wi-Fi' : 'cable') + (speed > 0 ? ' at ' + (speed >= 1000 ? speed / 1000 + ' gigabits' : speed + ' megabits') + ' a second' : '') + '. This PC’s address in your network is ' + address + '.';
      }
      case 'networks': case 'join wifi': case 'leave wifi': case 'internet': case 'ping': case 'clear dns': return (this.network ??= new Network(this)).do(target, text);
      case 'startup': return this.startup.do(step, ask);
      case 'opener': return this.openers.tell(text);
      case 'default app': return this.openers.change(step);
      case 'installed': case 'app sizes': case 'updates': case 'install': case 'uninstall': case 'update': return this.installed.do(step, ask);
      case 'screens': return this.displays.tell(step);
      case 'display': {
        const wanted = step.act ? step : displayText(text, step.display);
        if (!wanted) throw new Error('Name what to change: a resolution such as 1920x1080, a rate such as 144 Hz, portrait or landscape, main, only, off, extend, or duplicate.');
        return this.displays.do(wanted, ask);
      }
      case 'programs': case 'running': case 'service': case 'end program': case 'priority': case 'taskbar': return this.programs.do(step, ask);
      case 'frozen': {
        const [stuck] = await this.native.request('machine', { act: 'frozen' });
        if (!stuck) return 'Every app is answering, so nothing was closed.';
        const name = '“' + (stuck.title || stuck.app).slice(0, 80) + '”';
        if (!await ask(name + ' is not responding. Close it? What is not saved there is lost.', true)) throw Object.assign(new Error('The user declined this step. Do not retry it.'), { declined: true });
        const closed = await this.native.request('machine', { act: 'end', process: stuck.process });
        return closed.length ? 'Closed ' + name + '.' : name + ' is answering again, so it stays open.';
      }
      case 'printers': case 'print queue': case 'printer problem': case 'default printer': case 'cancel prints': case 'print':
        return (this.printing ??= new Printers({ native: this.native, folder: this.folder })).do(step, ask);
      case 'graphics card': case 'windows version': case 'windows updates': case 'disk health': case 'temperature': case 'battery wear': return health(this.native, target, text);
      case 'disk use': return this.disk.do(step, this.folder);
      case 'name': return 'This PC is called ' + os.hostname() + '.';
      case 'uptime': return 'This PC has been on for ' + lasting(os.uptime() * 1000) + '.';
      case 'wifi': case 'bluetooth': {
        if (!/^(?:on|off)$/.test(change ?? '')) throw new Error('Say on or off.');
        return this.radio(target, change === 'off' ? 'Off' : 'On');
      }
      case 'speakers': return this.speakers(text);
      case 'app sound': case 'mixer': case 'input': case 'microphones': return this.mixer.run(step);
      case 'power': case 'power plan': case 'awake': return this.power.run(step);
      default: throw new Error('Unknown request to the PC.');
    }
  }

  // meanwhile: a task is running, and a picture that opens would get in its way.
  async screenshot(of, meanwhile) {
    const folder = this.folder('screenshots'), now = new Date(this.now()), two = (number) => String(number).padStart(2, '0');
    const name = 'Screenshot ' + [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-') + ' ' + [now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join('');
    await fs.mkdir(folder, { recursive: true });
    let file = path.join(folder, name + '.png');
    for (let count = 2; await fs.stat(file).catch(() => null); count++) file = path.join(folder, name + ' ' + count + '.png');
    await this.native.request('shot', { of, file, display: this.display() });
    const copied = await Promise.resolve(this.copyPicture(file)).then(() => true, () => false);
    // The picture is there either way, so a missing viewer is no failure.
    const problem = meanwhile || await this.openFile(file);
    return 'Took a screenshot' + (of === 'window' ? ' of that window' : of === 'all' ? ' of every screen' : '') + '. It’s ' + whatHappened(!problem, copied) + 'saved in your Screenshots folder.';
  }

  shell(script) {
    return this.run(path.join(SYSTEM, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]);
  }

  async radio(which, state) {
    const label = which === 'wifi' ? 'Wi-Fi' : 'Bluetooth';
    const script = RADIO.replace('KIND', which === 'wifi' ? 'WiFi' : 'Bluetooth').replaceAll('STATE', state);
    const said = await this.shell(script);
    // What it was before, so that it can be taken back
    this.radioWas = { which, state: /\b(On|Off) ok$/.exec(said)?.[1] ?? state, now: state };
    if (said === 'missing') return 'This PC has no ' + label + ', or it is turned off in the device settings.';
    if (!said.endsWith('ok')) throw new Error('Windows did not let me switch ' + label + '.');
    return label + ' is ' + state.toLowerCase() + '.' + (which === 'wifi' && state === 'Off' ? ' Simple commands still work, such as “turn on Wi-Fi”.' : '');
  }

  async speakers(wanted) {
    const devices = await this.native.request('machine', { act: 'outputs' });
    const plain = (text) => text.toLowerCase().replace(/head(?:phones?|set)|ear(?:phones?|buds?)/g, 'headphones').replace(/speakers?/g, 'speakers');
    const [first, second] = rank(plain(wanted), devices.map((device) => ({ ...device, plain: plain(device.name) })), (device) => device.plain);
    const has = first && plain(wanted).split(/\W+/).filter(Boolean).every((word) => first.item.plain.split(/\W+/).includes(word));
    // Two that fit equally well are for the user or the AI to choose from.
    if (!has || second?.score === first.score) throw new Error('It is not clear which sound output is meant. There are: ' + devices.map(({ name }) => name).join('; ') + '.');
    if (!first.item.current) await this.native.request('machine', { act: 'output', output: first.item.id });
    return 'The sound comes from ' + first.item.name + ' now.';
  }

  // Opens the newest download, or the newest one of a kind, or the newest screenshot.
  async lastFile(kind = '') {
    const shot = kind === 'screenshot', place = shot ? this.folder('screenshots') : this.downloads, fits = shot ? KINDS.picture : KINDS[kind];
    const entries = (await fs.readdir(place, { withFileTypes: true })).filter((entry) => entry.isFile() && !/\.(?:crdownload|part|partial|tmp|download|ini|lnk)$/i.test(entry.name) && !entry.name.startsWith('.') && (!fits || fits.test(entry.name)));
    const files = await Promise.all(entries.map(async ({ name }) => { const { mtimeMs, birthtimeMs } = await fs.stat(path.join(place, name)); return { name, time: Math.max(mtimeMs, birthtimeMs) }; }));
    const last = files.sort((a, b) => b.time - a.time)[0];
    if (!last) return shot ? 'There are no screenshots yet.' : 'Your Downloads folder has no ' + (kind ? kind + ' ' : '') + 'files.';
    if (runs(last.name)) throw new Error('The latest download, “' + last.name + '”, is a program or an unknown kind of file, so it was not opened.');
    const problem = await this.openFile(path.join(place, last.name));
    if (problem) throw new Error(problem);
    return 'Opened “' + last.name + '”.';
  }
}

// "open, copied, and " before "saved", with only what is true.
function whatHappened(open, copied) { return open && copied ? 'open, copied, and ' : open ? 'open and ' : copied ? 'copied and ' : ''; }

module.exports = { Pc, calculate, whatHappened };
