// Runs commands on this PC for the AI, with the programs that are installed here.
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const WINDOWS = process.platform === 'win32';
const SYSTEM = process.env.SystemRoot ?? 'C:\\Windows';
const HEAD = 3000, TAIL = 9000, JOBS = 5;

// Commands that only read. Everything else counts as a change, so an unknown program is never taken for harmless.
const READS = {
  powershell: new Set(('gci ls dir gc cat type gi gp sls select-string where-object where ? select-object select sort-object sort measure-object measure group-object group format-table ft format-list fl format-wide fw out-string ' +
    'ps gps gsv gcm pwd gl cd sl chdir set-location push-location pushd pop-location popd test-path resolve-path split-path join-path convertto-json convertfrom-json convertto-csv convertfrom-csv import-csv write-output echo write-host compare-object diff start-sleep sleep').split(' ')),
  bash: new Set('ls cat head tail wc grep egrep fgrep rg cut tr uniq sort find stat file du df pwd echo printf basename dirname realpath readlink diff cmp md5sum sha1sum sha256sum sed awk jq cd true tac nl column comm uname date sleep'.split(' ')),
  both: new Set('where.exe whoami hostname tasklist systeminfo netstat findstr tree which'.split(' ')),
};
// Read commands that can also write or start something with one of these.
const EXCEPT = {
  find: /\s-(?:exec|execdir|ok|okdir|delete|fprintf?|fprint0|fls)\b/, sort: /\s(?:-\w*o|--output|--compress-program|-T)/, rg: /\s--(?:pre|hostname-bin)\b/, date: /\s(?:-\w*s|--set)/, file: /\s(?:-\w*C|--compile)/,
  tree: /\s-o\b/, uniq: /\s[^-\s]\S*\s+[^-\s]/, tail: /\s(?:-\w*[fF]|--follow)/,
};
const GIT = /^git(?:\.exe)?(?:\s+-C\s+\S+)?\s+(?:status|log|diff|show|blame|shortlog|describe|rev-parse|ls-files|ls-tree|grep|branch(?=(?:\s+-(?:a|r|v|vv|-list|-all|-show-current))*\s*$)|remote(?=(?:\s+-v)?\s*$)|config(?=\s+(?:--get|--list|-l)\b)|stash(?=\s+list\b)|tag(?=\s*$|\s+(?:-l|--list)\b))(?=\s|$)/;
const GIT_RISK = /\s(?:--output|--ext-diff|--textconv|-O|--open-files-in-pager)/;
const VERSION = /^[\w-]+(?:\.exe)?\s+(?:--version|-v|-V|version)$/;
const LISTS = /^(?:npm (?:ls|list)|pip list|pip show|winget list|ollama list|docker (?:ps|images)|ipconfig(?: \/all)?)(?=\s|$)/i;

// Gone for good, not into the Recycle Bin. These are always asked about.
const GONE = [
  /(?:^|[\s;|&({'"`\\/])(?:rm|rmdir|rd|del|erase|ri|unlink|shred|remove-item|clear-content|clear-recyclebin|remove-itemproperty|format-volume|clear-disk|remove-partition|initialize-disk|diskpart|format(?:\.com)?\s+[a-z]:|cipher\s+\/w|vssadmin|truncate)(?=$|[\s;|&)}'"`.])/i,
  /\bfind\b[^|;\n]*\s-delete\b/i, /\bgit\b[^|;\n]*\s(?:clean|reset\s+(?:\S+\s+)*--hard|checkout\s+(?:\S+\s+)*--?(?=\s|$)|checkout\s+(?:-f|\.)|restore|branch\s+(?:\S+\s+)*-D|push\s+(?:\S+\s+)*(?:-f|--force\S*|--delete)|stash\s+(?:drop|clear))(?=\W|$)/,
  /\b(?:rmSync|unlinkSync|rmdirSync|rmtree|removedirs)\b|\b(?:fs|fsp|promises)\.(?:rm|unlink|rmdir)\s*\(|\bos\.(?:remove|unlink|rmdir)\b|::Delete\s*\(|\.Delete\s*\(/i,
  /\brobocopy\b[^\n]*\/(?:mir|purge|move|mov)\b/i, /\breg(?:\.exe)?\s+delete\b/i, /\b(?:drop|truncate)\s+(?:table|database|schema)\b|\bdelete\s+from\b/i, /\b(?:docker|podman)\b[^\n]*\b(?:prune|rmi?|down\s+-v)\b/i,
  // What a command hides cannot be judged.
  /\s-e(?:nc\w*|c)?\s+[A-Za-z0-9+/=]{16,}|\bFromBase64String\b|\bbase64\s+(?:-d|--decode)\b/i,
];
const gone = (command) => GONE.some((rule) => rule.test(command)) || /(?:\.|::)Delete(?:File|Directory)\s*\(/i.test(command) && !/SendToRecycleBin/i.test(command);
// Reading these is not harmless.
const PRIVATE = /\.ssh\b|\.aws\b|\.gnupg\b|\.kube\b|\.env\b|\bid_(?:rsa|ed25519|ecdsa)\b|credential|passw|secret|token|\.(?:pem|pfx|p12|key|kdbx|npmrc|netrc|git-credentials)\b|login data|cookies|wallet|\benv:|wormdive[\\/]+(?:preferences|connection)|\bclipboard\b/i;

// The text without what is in quotes. Null when it cannot be told for sure where a quote ends.
function unquoted(command, shell) {
  if (/[\u2018-\u201F\0`]|@['"]|--%|<#/.test(command) || shell === 'bash' && /\$['"]/.test(command)) return null;
  let plain = '';
  const quotes = [];
  for (let at = 0; at < command.length; at++) {
    const mark = command[at];
    if (mark === '#') return null;
    if (shell === 'bash' && mark === '\\' && !/[\w./ ]/.test(command[at + 1] ?? '')) return null;
    if (mark !== "'" && mark !== '"') { plain += mark; continue; }
    let end = at + 1;
    for (; end < command.length && command[end] !== mark; end++) if (shell === 'bash' && mark === '"' && command[end] === '\\') end++;
    if (end >= command.length) return null;
    const inside = command.slice(at + 1, end);
    if (mark === '"' && /\$\(|\$\{/.test(inside)) return null;
    quotes.push(inside);
    plain += 'Q';
    at = end;
  }
  return { plain, quotes };
}

const isRead = (part, shell, quotes) => {
  const word = part.split(/\s/)[0].toLowerCase(), name = word.replace(/\.exe$/, '');
  if (GIT.test(part)) return !GIT_RISK.test(part);
  if (VERSION.test(part) || LISTS.test(part)) return true;
  if (shell === 'powershell' && /^get-(?!credential|clipboard)\w+$/.test(word)) return !/\s-(?:install|acceptall|outfile|wait)\b/i.test(part);
  // These have small languages of their own. Before its first bracket, awk compares with >, and after it, it can write a file.
  if (shell === 'bash' && name === 'sed') return !/\s(?:-\w*[if]|--in-place|--file|--expression)/.test(part) && quotes.length > 0 && quotes.every((text) => /^(?:\d+|\$)?(?:,(?:\d+|\$|\+\d+))?p$/.test(text));
  if (shell === 'bash' && name === 'awk') return !/\s-(?:f|i|v)/.test(part) && quotes.every((text) => !/system|getline|[|>@]/.test(text.replace(/^[^{}]*/, (when) => when.replace(/>=?\s*\d+(?:\.\d+)?/g, ''))));
  if (!(READS[shell].has(word) || READS.both.has(word) || READS.both.has(name) || shell === 'bash' && READS.bash.has(name))) return false;
  return shell === 'powershell' || !EXCEPT[name]?.test(part);
};

// Whether a command only reads. Whatever is not certain is no.
function onlyReads(command, shell) {
  if (PRIVATE.test(command) || /(?:^|[\s"'=(:,])(?:\\\\|\/\/)[\w.?$]/.test(command)) return false;
  // Taking a path apart at its backslashes puts no address together.
  if (shell === 'powershell') command = command.replace(/(\s-[ic]?split\s+)(?:'\\\\'|"\\\\")/gi, "$1'x'");
  const found = unquoted(command.replaceAll('\r', ''), shell);
  if (!found) return false;
  let { plain } = found;
  // The address of another computer can be put together from pieces, and opening it would send the Windows sign-in there.
  if (shell === 'powershell' ? found.quotes.some((text) => /^[\\/]/.test(text)) || /\[char|\.[Q$]/i.test(plain) : /\/\$/.test(command) || /\/Q/.test(plain) && found.quotes.includes('') || found.quotes.some((text) => /^\/+$/.test(text))) return false;
  plain = plain.replace(/(?:[012*]?>|&>)\s*(?:\/dev\/null|\$null)(?![\w./\\])|2>&1/gi, ' ');
  // These only work out a value. Replace is not among them, because a file has one that overwrites another file.
  if (shell === 'powershell') plain = plain.replace(/\[(?:math\]::\w+|environment\]::GetFolderPath)\s*(?=\()/gi, '').replace(/\[(?:int|long|double|decimal|string|datetime)\](?=\s*[$(Q\d])/gi, '')
    .replace(/((?:^|[;\n{}=])\s*)(?:foreach\s*\(\s*\$\w+\s+in\s+|(?:if|elseif)\s*\()/gi, '$1(').replace(/(\}\s*)else\s*(?=\{)/gi, '$1').replace(/\[(?:pscustomobject|ordered)\]\s*(?=@\{)/gi, '')
    .replace(/\.(?:Substring|Split|Trim|TrimStart|TrimEnd|ToString|ToLower|ToUpper|StartsWith|EndsWith|Contains|IndexOf|LastIndexOf|PadLeft|PadRight|AddDays|AddHours|AddMonths)\s*(?=\()/gi, '+');
  plain = plain.replace(/&&|\|\||[;\n]/g, '\u0001').replace(/\|/g, '\u0001');
  if (/[<>&]/.test(plain) || /::|\.\w+\s*\(/.test(plain) || shell === 'bash' && /[(){}]|\$\(/.test(plain)) return false;
  const parts = plain.split(/([\u0001(){}])/);
  let before = '\u0001';
  // Names in @{ } take a value. Anywhere else, a word before = would be a program.
  const inside = [];
  for (const [index, raw] of parts.entries()) {
    if (index % 2) {
      if (/[({]/.test(raw)) inside.push(raw === '{' && parts[index - 1].trim().endsWith('@'));
      else if (/[)}]/.test(raw)) inside.pop();
      before = raw;
      continue;
    }
    let part = raw.trim();
    if (!part || part === '@' || part === '$') continue;
    if (shell === 'powershell') {
      if (inside.at(-1) && (before === '{' || before === '\u0001')) part = part.replace(/^\w+\s*=(?!=)\s*/, '');
      if (!part) continue;
      if (before === ')') part = part.replace(/^\[-?\d+\]\s*/, '');
      if (!part) continue;
      // Goes on with what was in brackets.
      if ((before === ')' || before === '}') && /^(?:[,*/+%]|\.[A-Za-z]\w*(?:\s*$|[\s,*/+-])|-\w)/.test(part)) continue;
      part = part.replace(/^\$\w+\s*=(?!=)\s*/, '').replace(/^(?:n|name|e|expression|l|label)\s*=\s*/i, '').trim();
      if (!part || part === '@') continue;
      if (/^(?:%|foreach-object)$/i.test(part) && parts[index + 1] === '{') continue;
      if (/^\$[\w.]+/.test(part) || /^Q(?=$|[\s,)])/.test(part) || /^-?\d/.test(part)) { if (/(?<![-!<>=])=/.test(part)) return false; continue; }
    }
    if (!isRead(part, shell, found.quotes)) return false;
  }
  return true;
}

// What must not leave this PC in an answer: keys by their shape, and what the environment names as a secret.
const KEYS = [
  /\b(?:sk|pk|rk|xai|gsk|ghp|gho|ghs|github_pat|glpat|xox[abprs]|npm|hf)[-_][\w-]{16,}/g, /\bAIza[\w-]{20,}/g, /\bLLM_\d{8,}_[\w-]+/g, /\bAKIA[A-Z0-9]{16}\b/g, /\beyJ[\w-]{10,}\.[\w-]+\.[\w-]*/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];
function hideKeys(text, env = process.env) {
  text = KEYS.reduce((result, pattern) => result.replace(pattern, '[hidden]'), text);
  for (const [name, value] of Object.entries(env)) if (/key|token|secret|passw/i.test(name) && value?.length >= 12 && !/[\\/:]/.test(value)) text = text.replaceAll(value, '[hidden]');
  return text;
}

// Keeps the start and the end of what a program writes, however much it is.
class Output {
  constructor() { this.head = ''; this.tail = ''; this.left = 0; }
  add(text) {
    const room = HEAD - this.head.length;
    if (room > 0) { this.head += text.slice(0, room); text = text.slice(room); }
    this.tail += text;
    if (this.tail.length > TAIL * 2) { this.left += this.tail.length - TAIL; this.tail = this.tail.slice(-TAIL); }
  }
  toString() {
    const more = Math.max(0, this.tail.length - TAIL), left = this.left + more;
    return (this.head + (left ? '\n… ' + left + ' characters left out. Narrow the command to see them. …\n' : '') + this.tail.slice(more)).replace(/\u001b\[[\d;?]*[A-Za-z]/g, '').replace(/\r\n/g, '\n').trim();
  }
}

const ask = (file, args) => new Promise((resolve) => { execFile(file, args, { windowsHide: true, timeout: 5000 }, (error, text) => resolve(error ? '' : text)); });

class Commands {
  constructor({ home, resolve }) {
    this.home = home;
    this.resolve = resolve;
    this.jobs = new Map();
    this.next = 1;
    this.known = null;
  }

  // What was installed after WormDive started is found as well, because Windows keeps the folders of programs in its registry.
  async search() {
    let list = process.env.PATH ?? process.env.Path ?? '';
    if (WINDOWS) {
      const reg = path.join(SYSTEM, 'System32', 'reg.exe');
      const texts = await Promise.all(['HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', 'HKCU\\Environment'].map((place) => ask(reg, ['query', place, '/v', 'Path'])));
      for (const text of texts) list += ';' + (/REG_(?:EXPAND_)?SZ\s+(.*)/.exec(text)?.[1].trim() ?? '').replace(/%([^%]+)%/g, (whole, name) => process.env[name] ?? whole);
    }
    const folders = [...new Set(list.split(path.delimiter).map((folder) => folder.trim().replace(/^"|"$/g, '').replace(/(?<=[^:])[\\/]+$/, '')).filter(Boolean))];
    const names = new Set(), inFolder = (folder, file) => fs.existsSync(path.join(folder, file));
    for (const folder of folders) {
      if (WINDOWS && folder.toLowerCase().startsWith(SYSTEM.toLowerCase())) continue;
      const found = (await fs.promises.readdir(folder).catch(() => [])).flatMap((file) => WINDOWS ? /^(.+)\.(?:exe|cmd|bat)$/i.exec(file)?.[1].toLowerCase() ?? [] : file);
      // A folder with very many programs is a whole system of its own. Those are known without a list.
      if (found.length <= 40) for (const name of found) if (/^[a-z][\w.+-]{1,20}$/i.test(name) && !/unins|setup|update|crash|helper/i.test(name)) names.add(name);
    }
    let bash = WINDOWS ? '' : '/bin/bash';
    // The bash.exe in the Windows folder belongs to Linux on Windows, which sees other files.
    if (WINDOWS) for (const root of [...folders.filter((folder) => inFolder(folder, 'git.exe')).flatMap((folder) => [path.dirname(folder), path.dirname(path.dirname(folder))]),
      ...['ProgramFiles', 'ProgramW6432', 'LOCALAPPDATA'].flatMap((name) => process.env[name] ? [path.join(process.env[name], name === 'LOCALAPPDATA' ? 'Programs' : '', 'Git')] : [])])
      if (!bash && inFolder(root, 'bin\\bash.exe')) bash = path.join(root, 'bin', 'bash.exe');
    return { at: Date.now(), path: folders.join(path.delimiter), bash, names: [...names].filter((name) => ![...names].some((short) => name !== short && name.startsWith(short) && /^(?:[\d.-].*|w)$/.test(name.slice(short.length)))).sort().slice(0, 60) };
  }

  async tools() {
    if (!this.known || Date.now() - (await this.known).at > 600_000) this.known = this.search();
    return this.known;
  }

  // One line for the AI about what this PC has.
  async about() {
    const { bash, names } = await this.tools();
    const running = [...this.jobs].filter(([, job]) => job.code === undefined).map(([id, { command }]) => id + ' (' + hideKeys(command).slice(0, 80) + ')');
    return 'For run_command this PC has ' + (WINDOWS ? 'powershell' + (bash ? ' and bash with grep, sed, awk, find, sort, cut, du, wc, and column' : ', but no bash') : 'bash') + (names.length ? ', and these programs: ' + names.join(', ') : '') + '.' +
      (running.length ? ' Commands still running: ' + running.join(', ') + '.' : '');
  }

  // What it would do: read, change, or delete for good.
  risk(command, shell) { return gone(command) ? 'delete' : onlyReads(command, shell) ? 'read' : 'change'; }

  start(command, { shell, folder, tools }) {
    const powershell = shell === 'powershell';
    if (powershell && !WINDOWS) throw new Error('This computer has no Windows PowerShell. Use bash.');
    if (!powershell && !tools.bash) throw new Error('This PC has no bash. Use powershell.');
    const program = powershell ? path.join(SYSTEM, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : tools.bash;
    const args = powershell ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      "$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=$OutputEncoding=New-Object Text.UTF8Encoding $false;$global:LASTEXITCODE=0\n" + command + '\nif (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE } exit 1 } exit $LASTEXITCODE'] : ['--noprofile', '--norc', '-c', command];
    const { ELECTRON_RUN_AS_NODE: _own, ...env } = process.env;
    for (const name of Object.keys(env)) if (name.toLowerCase() === 'path') delete env[name];
    const child = spawn(program, args, {
      cwd: folder, windowsHide: true, detached: !WINDOWS, stdio: ['ignore', 'pipe', 'pipe'],
      // Nothing may wait for an answer that nobody can type, and a folder from somewhere else must not start programs through Git.
      env: { ...env, PATH: tools.path, LANG: 'C.UTF-8', PYTHONIOENCODING: 'utf-8', NO_COLOR: '1', PAGER: 'cat', GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false' },
    });
    const job = { command, child, output: new Output(), code: undefined };
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => job.output.add(text)).on('error', () => {});
    job.done = new Promise((resolve) => {
      const end = (code, problem) => { if (job.code !== undefined) return; if (problem) job.output.add(problem); job.code = code ?? -1; resolve(); };
      child.once('error', (error) => end(-1, error.message));
      child.once('close', (code) => end(code));
      // A window it opened can keep the pipes open.
      child.once('exit', (code) => { setTimeout(() => end(code), 400).unref(); });
    });
    return job;
  }

  async kill(job) {
    if (job.code !== undefined) return;
    if (WINDOWS) await ask(path.join(SYSTEM, 'System32', 'taskkill.exe'), ['/T', '/F', '/PID', String(job.child.pid)]);
    else { try { process.kill(-job.child.pid, 'SIGKILL'); } catch { job.child.kill('SIGKILL'); } }
    await Promise.race([job.done, new Promise((resolve) => { setTimeout(resolve, 2000).unref(); })]);
  }

  async run({ command, shell, folder, seconds = 60, background }, signal) {
    signal?.throwIfAborted();
    const tools = await this.tools(), place = folder ? this.resolve(folder) : this.home;
    if (!await fs.promises.stat(place).then((item) => item.isDirectory(), () => false)) throw new Error('That folder does not exist: ' + place);
    if (background && [...this.jobs.values()].filter(({ code }) => code === undefined).length >= JOBS) throw new Error(JOBS + ' commands are running in the background already. Stop one first.');
    const began = Date.now(), job = this.start(command, { shell, folder: place, tools });
    let timer, stopped;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, background ? 4000 : seconds * 1000, 'late'); });
    const left = new Promise((resolve) => { stopped = () => resolve('stopped'); signal?.addEventListener('abort', stopped, { once: true }); });
    const how = await Promise.race([job.done, late, left]);
    clearTimeout(timer);
    signal?.removeEventListener('abort', stopped);
    if (how === 'stopped') { await this.kill(job); signal.throwIfAborted(); }
    if (how === 'late' && background) {
      const id = this.next++;
      this.jobs.set(id, job);
      return { performed: true, job: id, running: true, output: hideKeys(String(job.output)), use: 'It goes on running until WormDive closes. Give job to read more, and stop to end it. To go on when it ends, call watch_for with until command_done, this job, and then, instead of asking again.' };
    }
    if (how === 'late') await this.kill(job);
    // Something may have been installed.
    if (/\b(?:install|winget|choco|scoop)\b/i.test(command)) this.known = null;
    return this.result(job, { ...(how === 'late' && { warning: 'It was stopped after ' + seconds + ' seconds. Part of it may be done. Give more seconds, or use background for something that keeps running.' }), folder: place, seconds: Math.round((Date.now() - began) / 100) / 10 });
  }

  result(job, more) {
    return { performed: true, exitCode: job.code, output: hideKeys(String(job.output)) || '(nothing)', ...more, ...(job.code && !more.warning && { warning: 'It ended with an error.' }) };
  }

  async job(id, stop) {
    const job = this.jobs.get(id);
    if (!job) throw new Error('There is no background command ' + id + '.');
    // Whoever waits for its end hears that it was stopped, not that it failed.
    if (stop && job.code === undefined) { job.stopped = true; await this.kill(job); }
    if (job.code === undefined) return { performed: true, job: id, running: true, output: hideKeys(String(job.output)) };
    this.jobs.delete(id);
    return stop ? { performed: true, stopped: true, output: hideKeys(String(job.output)) } : this.result(job, {});
  }

  dispose() { for (const job of this.jobs.values()) this.kill(job); this.jobs.clear(); }
}

module.exports = { Commands, onlyReads, gone, hideKeys };
