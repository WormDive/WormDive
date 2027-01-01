const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const fs = require('node:fs/promises');
const path = require('node:path');

// "What takes up my disk space?" A program of its own adds it up, see native/Space.cs. What is known after a few seconds is told at once,
// and the whole count when it is through. It changes nothing: cleaning up is left to the page that Windows has for it.
const FIRST = 4000, FRESH = 120_000, LIMIT = 15 * 60_000;
const CLEAN = ' To clean up, say “open the storage settings”.';

const size = (bytes) => bytes >= 1e12 ? (bytes / 1e12).toFixed(1) + ' TB' : bytes >= 9.95e9 ? Math.round(bytes / 1e9) + ' GB' : bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + ' GB' : bytes >= 1e6 ? Math.round(bytes / 1e6) + ' MB' : 'less than 1 MB';
const list = (names) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ', and ' + names.at(-1);

class DiskUse {
  // executable: the Windows helper. home: the folder of the user. tell: says the whole count when it comes later than the first answer.
  constructor({ executable, home, tell = () => {}, start = spawn, first = FIRST, now = Date.now }) { Object.assign(this, { executable, home, tell, start, first, now }); }

  // from: a folder or a drive such as "C:". kind: files or folders, else both. amount: how many of them
  async ask({ from, label, kind, amount }) {
    if (this.scan?.from !== from || this.scan.ended && (!this.scan.last?.done || this.now() - this.scan.ended > FRESH)) this.begin(from);
    const { scan } = this;
    Object.assign(scan, { label, kind, amount });
    let timer;
    await Promise.race([scan.end, new Promise((done) => { timer = setTimeout(done, this.first); })]);
    clearTimeout(timer);
    if (scan.stopped) return 'I stopped counting.';
    if (!scan.last || scan.ended && !scan.last.done) throw new Error('Windows did not let me add up what is there.');
    scan.later = !scan.last.done;
    return this.words(scan);
  }

  begin(from) {
    this.stop();
    const scan = this.scan = { from, last: null }, child = scan.child = this.start(this.executable, ['--space', from, this.home], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    child.stdin.on('error', () => {});
    createInterface({ input: child.stdout }).on('line', (line) => { try { scan.last = JSON.parse(line.replace(/^\uFEFF/, '')); } catch { /* Cut off, because it was stopped. */ } });
    const limit = setTimeout(() => child.kill(), LIMIT);
    limit.unref?.();
    scan.end = new Promise((done) => {
      const over = () => {
        if (scan.ended) return;
        clearTimeout(limit);
        scan.ended = this.now();
        done();
        if (scan.later && !scan.stopped && scan.last?.done) this.tell('I’m done counting. ' + this.words(scan));
      };
      child.once('error', over);
      // Not "exit": the last line may still be on its way then.
      child.once('close', over);
    });
  }

  // Whether something was being counted
  stop() {
    const { scan } = this;
    if (!scan || scan.ended) return false;
    scan.stopped = true;
    scan.child.kill();
    return true;
  }

  // "common" in Program Files\Steam\steamapps. What is in the user's own folder is told from there.
  named(file, from) {
    const root = [from, this.home].filter((start) => file.toLowerCase().startsWith(start.toLowerCase() + '\\')).sort((a, b) => b.length - a.length)[0] ?? '';
    const inside = path.win32.dirname(file.slice(root.length + 1));
    return '“' + path.win32.basename(file) + '”' + (inside === '.' ? '' : ' in ' + inside);
  }

  words({ from, label, kind, amount, last }) {
    const { done, size: counted, used, files } = last, drive = /^[a-z]:$/i.test(from), many = Math.max(1, Math.min(10, amount || 0)), told = (items, most) => list(items.slice(0, amount ? many : most).map((item) => this.named(item.path, from) + ' (' + size(item.size) + ')'));
    const where = drive ? 'Drive ' + from.toUpperCase() : label, whole = used ?? counted;
    if (done && !files) return where + ' has no files that I can see.';
    const folders = kind !== 'files' && told(last.places, 5), large = kind !== 'folders' && told(last.large, 3 + 2 * (kind === 'files'));
    const hidden = done && used ? used - counted : 0;
    return where + ' holds ' + size(whole) + (done ? '.' : drive ? ', and I have counted ' + size(counted) + ' of it so far.' : ' so far.') +
      (folders ? ' The most is in ' + folders + '.' : '') + (large ? ' The largest ' + (amount === 1 && kind === 'files' || last.large.length === 1 ? 'file is ' : 'files are ') + large + '.' : '') +
      (hidden > used * 0.03 ? ' Another ' + size(hidden) + ' belongs to Windows or is in places that are closed to me.' : '') +
      (done ? CLEAN : ' I’m still counting and will tell you when I’m done.');
  }

  // text: the name of a folder that every PC has, a drive, a whole path, or stop. folder: name => path
  async do({ text = '', act, amount }, folder) {
    const said = text.trim().replace(/^(?:my|the) /i, '').replace(/ folder$/i, ''), drive = /^([a-z]):?\\?$/i.exec(said)?.[1];
    if (act === 'stop' || /^stop$/i.test(said)) { if (!this.stop()) throw new Error('Nothing is being counted right now.'); return 'I stopped counting.'; }
    const named = /^(?:downloads|documents|pictures|videos|music|desktop)$/i.test(said);
    if (said && !drive && !named && !/^[a-z]:\\[^"<>|?*]+$/i.test(said)) throw new Error('Name a drive, a whole path, or one of downloads, documents, pictures, videos, music, and desktop.');
    const from = drive ? drive.toUpperCase() + ':' : named ? folder(said.toLowerCase()) : said || path.win32.parse(this.home).root.slice(0, 2);
    if (!(await fs.stat(drive ? from + '\\' : from).catch(() => null))?.isDirectory() && (drive || said)) throw new Error('That folder or drive was not found.');
    return this.ask({ from: from.replace(/\\$/, ''), label: named ? 'Your ' + said[0].toUpperCase() + said.slice(1).toLowerCase() + ' folder' : '“' + path.win32.basename(from) + '”', kind: act, amount });
  }
}

module.exports = { DiskUse, size };
