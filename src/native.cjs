const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

// A helper that stops this often within a minute will not work the next time either.
const TRIES = 3;

class NativeDesktop extends EventEmitter {
  constructor(executable) {
    super();
    this.executable = executable;
    this.pending = new Map();
    this.nextId = 0;
    this.stopped = [];
    this.on('ready', () => this.started());
    this.on('fatal', ({ text }) => { this.hopeless = new Error(text); });
    this.open();
  }

  open() {
    // After a crash, keys and buttons that it held down are let go.
    const child = this.child = spawn(this.executable, [String(process.pid), ...(this.stopped.length ? ['again'] : [])], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const failed = (error) => { if (this.child === child) this.failed(error); };
    child.stderr.resume();
    child.stdin.on('error', () => failed(new Error('The Windows desktop helper stopped.')));
    child.on('error', failed);
    child.on('exit', () => failed(new Error('The Windows desktop helper stopped.')));
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (this.child !== child) return;
      let message;
      try { message = JSON.parse(line.replace(/^\uFEFF/, '')); } catch { return; }
      if (message.event) {
        this.emit(message.event, message);
        return;
      }
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (typeof message.error === 'string') pending.reject(new Error(message.error || 'Windows gave no reason for the failure.'));
      else pending.resolve(message.result);
    });
  }

  failed(error) {
    if (this.failure) return;
    error = this.hopeless ?? error;
    clearTimeout(this.restart);
    const { child } = this;
    this.child = null;
    child.kill();
    const now = Date.now();
    this.stopped = [...this.stopped.filter((at) => now - at < 60_000), now];
    const again = !this.closing && !this.hopeless && this.stopped.length <= TRIES;
    // What was running may have been done in part, so it is never repeated by itself.
    const lost = again ? Object.assign(new Error('The part of WormDive that works with Windows stopped and starts again. This step may have been done in part. Look before you go on.'), { restarted: true }) : error;
    if (!again) this.failure = error;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(lost);
    }
    this.pending.clear();
    if (this.closing) return;
    if (!again) {
      this.resume?.(false);
      this.resume = this.waiting = null;
      this.emit('unavailable', error);
      return;
    }
    // Requests that come meanwhile wait until it is back.
    this.waiting ??= new Promise((done) => { this.resume = done; });
    this.restart = setTimeout(() => {
      this.open();
      this.restart = setTimeout(() => this.failed(error), 10_000);
    }, 400 * (this.stopped.length - 1));
  }

  started() {
    if (!this.waiting) return;
    clearTimeout(this.restart);
    // It has to know again which keys belong to WormDive and whether a task runs.
    if (this.bound) this.request('bind', this.bound, true).catch(() => {});
    if (this.armed) this.child.stdin.write(JSON.stringify({ ...this.armed, asked: false }) + '\n');
    const { resume } = this;
    this.resume = this.waiting = null;
    resume(true);
    this.emit('restored');
  }

  // asked: the user has just sent or approved this, so that click or key does not count as them using the PC.
  arm(generation, enabled, active = enabled, asked = false, more = {}) {
    this.armed = { method: 'arm', generation, enabled, active, asked, ...more };
    if (!this.failure && !this.waiting && this.child.stdin.writable) this.child.stdin.write(JSON.stringify(this.armed) + '\n');
  }

  request(method, fields = {}, first = false) {
    if (this.failure) return Promise.reject(this.failure);
    if (method === 'bind') this.bound = fields;
    if (this.waiting && !first) return this.waiting.then((back) => { if (!back) throw this.failure; return this.request(method, fields); });
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      // Reactions without an end go on until the user or the task stops them.
      const endless = method === 'playFor' || method === 'react' && (!fields.duration || fields.beside);
      const timer = endless ? null : setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Windows did not complete ' + method + ' in time.'));
      }, method === 'action' ? 60_000 : ['react', 'play', 'walk'].includes(method) ? fields.duration + 10_000 : 15_000);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ ...fields, id, method }) + '\n');
    });
  }

  // Its end is wanted from here on, so it is no problem.
  close() {
    this.closing = true;
    clearTimeout(this.restart);
    this.child?.stdin.end();
  }
}

module.exports = { NativeDesktop };

