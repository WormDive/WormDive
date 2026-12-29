const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

class NativeDesktop extends EventEmitter {
  constructor(executable) {
    super();
    this.pending = new Map();
    this.nextId = 0;
    this.child = spawn(executable, [String(process.pid)], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stderr.resume();
    this.child.stdin.on('error', (error) => this.failed(error));
    this.child.on('error', (error) => this.failed(error));
    this.child.on('exit', () => this.failed(new Error('The Windows desktop helper stopped.')));
    createInterface({ input: this.child.stdout }).on('line', (line) => {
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
    this.failure = error;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
    this.emit('unavailable', error);
  }

  // asked: the user has just sent or approved this, so that click or key does not count as them using the PC.
  arm(generation, enabled, active = enabled, asked = false) {
    if (!this.failure && this.child.stdin.writable) {
      this.child.stdin.write(JSON.stringify({ method: 'arm', generation, enabled, active, asked }) + '\n');
    }
  }

  request(method, fields = {}) {
    if (this.failure) return Promise.reject(this.failure);
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Windows did not complete ' + method + ' in time.'));
      }, method === 'action' ? 60_000 : ['react', 'play'].includes(method) ? fields.duration + 10_000 : 15_000);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ id, method, ...fields }) + '\n');
    });
  }

  close() {
    this.child.stdin.end();
  }
}

module.exports = { NativeDesktop };

