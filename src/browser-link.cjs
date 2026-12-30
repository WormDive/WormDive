const { execFile } = require('node:child_process');
const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { existsSync } = require('node:fs');
const fs = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { promisify } = require('node:util');

const HOST = 'com.wormdive.browser';
// Where browsers look for programs that belong to an extension. Those made from Chromium also look at the place of Chrome.
const PLACES = ['Google\\Chrome', 'Microsoft\\Edge', 'Chromium'].map((name) => 'HKCU\\Software\\' + name + '\\NativeMessagingHosts\\' + HOST);
const LONGEST = 60_000;
const run = promisify(execFile);
const registry = (...args) => run(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'), args, { windowsHide: true });

// The key in the manifest gives the extension the same ID on every PC.
const idOf = (key) => [...createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32)].map((digit) => 'abcdefghijklmnop'[parseInt(digit, 16)]).join('');

// The browser extension: puts it on this PC, and talks with every browser that has it.
class BrowserLink {
  // home: the data folder of WormDive. extension: the folder that comes with the app. helper: the program that browsers start.
  constructor({ home, extension, helper, onChange = () => {}, reg = registry }) {
    Object.assign(this, { home, extension, helper, onChange, reg, browsers: [], next: 0 });
    this.folder = path.join(home, 'browser');
    this.address = path.join(home, 'browser-connection.json');
  }

  get place() { return path.join(this.folder, 'extension'); }
  get manifest() { return path.join(this.folder, HOST + '.json'); }
  get on() { return existsSync(this.manifest); }
  get connected() { return this.browsers.length > 0; }
  // Whether the user was just in a browser
  get recent() { return this.browsers.some(({ used, since }) => used > since && Date.now() - used < 60_000); }
  view() { return { on: this.on, folder: this.place, browsers: this.browsers.map(({ name, version }) => ({ name, version })) }; }

  async version(folder) { try { return JSON.parse(await fs.readFile(path.join(folder, 'manifest.json'), 'utf8')).version; } catch { return null; } }

  // The browser loads the extension from a folder that stays when WormDive is updated or moved.
  async setUp() {
    const { key } = JSON.parse(await fs.readFile(path.join(this.extension, 'manifest.json'), 'utf8')), program = await fs.readFile(this.helper);
    await fs.mkdir(this.place, { recursive: true });
    for (const name of await fs.readdir(this.extension)) await fs.copyFile(path.join(this.extension, name), path.join(this.place, name));
    // A browser keeps the program open, so a new version gets a new name instead of replacing it.
    const file = 'WormDiveBrowser-' + createHash('sha256').update(program).digest('hex').slice(0, 12) + '.exe';
    if (!existsSync(path.join(this.folder, file))) await fs.writeFile(path.join(this.folder, file), program);
    await fs.writeFile(this.manifest, JSON.stringify({ name: HOST, description: 'WormDive', path: path.join(this.folder, file), type: 'stdio', allowed_origins: ['chrome-extension://' + idOf(key) + '/'] }, null, 2));
    for (const place of PLACES) await this.reg('add', place, '/ve', '/t', 'REG_SZ', '/d', this.manifest, '/f');
    for (const name of await fs.readdir(this.folder)) if (/^WormDiveBrowser-\w+\.exe$/.test(name) && name !== file) await fs.rm(path.join(this.folder, name), { force: true }).catch(() => {});
    await this.listen();
    this.onChange();
  }

  async turnOff() {
    for (const place of PLACES) await this.reg('delete', place, '/f').catch(() => {});
    await fs.rm(this.manifest, { force: true });
    await this.close();
    // The browser may still have the program open. Then it goes the next time.
    await fs.rm(this.folder, { recursive: true, force: true }).catch(() => {});
    this.onChange();
  }

  // At the start of the app. After an update, the new version of the extension takes the place of the old one.
  async start() {
    if (this.on) await this.setUp();
  }

  async listen() {
    if (this.server) return;
    const pipe = '\\\\.\\pipe\\wormdive-web-' + randomBytes(20).toString('hex'), token = randomBytes(32).toString('hex'), sockets = this.sockets = new Set();
    const server = this.server = net.createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => socket.destroy());
      let browser = null;
      const early = setTimeout(() => { if (!browser) socket.destroy(); }, 10_000);
      socket.once('close', () => {
        clearTimeout(early);
        sockets.delete(socket);
        if (!browser) return;
        this.browsers = this.browsers.filter((other) => other !== browser);
        for (const { reject } of browser.waiting.values()) reject(new Error('The connection to the browser ended.'));
        this.onChange();
      });
      let allowed = false;
      createInterface({ input: socket }).on('line', (line) => {
        let message;
        try { message = JSON.parse(line); } catch { return socket.destroy(); }
        if (!allowed) {
          const given = Buffer.from(String(message?.token)), right = Buffer.from(token);
          if (given.length !== right.length || !timingSafeEqual(given, right)) return socket.destroy();
          allowed = true;
          return;
        }
        this.heard(message, socket, browser, (made) => { browser = made; });
      });
    });
    await new Promise((resolve, reject) => server.listen(pipe, resolve).once('error', reject));
    await fs.writeFile(this.address, JSON.stringify({ pipe, token }), { mode: 0o600 });
  }

  async heard(message, socket, browser, made) {
    if (message.hello && !browser) {
      const { name, version } = message.hello, now = { name: String(name).slice(0, 40), version: String(version).slice(0, 20), used: Date.now(), since: Date.now(), waiting: new Map(), send: (body) => socket.write(JSON.stringify(body) + '\n') };
      made(now);
      this.browsers.push(now);
      this.onChange();
      const newest = await this.version(this.place);
      // Once only. A browser that got the extension elsewhere would never have that version.
      if (newest && newest !== now.version && this.reloaded !== newest) { this.reloaded = newest; now.send({ reload: true }); }
      return;
    }
    if (!browser) return socket.destroy();
    if (message.used) { browser.used = Date.now(); return; }
    const waiting = browser.waiting.get(message.id);
    if (message.error !== undefined) waiting?.reject(new Error(String(message.error))); else waiting?.resolve(message.value);
  }

  // The browser the user named, or the one used last
  choose(name) {
    if (!this.browsers.length) throw new Error('No browser is connected. The user can set up the extension under Connections, Browser. Use run_plan and read_controls instead.');
    const recent = this.browsers.toSorted((a, b) => b.used - a.used);
    if (!name) return recent[0];
    const plain = (text) => text.toLowerCase().replace(/\b(?:google|microsoft|browser|web)\b|[^a-z0-9]/g, '');
    const found = recent.find((browser) => plain(browser.name) === plain(name)) ?? recent.find((browser) => plain(browser.name).includes(plain(name)) && plain(name));
    if (!found) throw new Error('“' + name + '” is not connected. Connected: ' + recent.map((browser) => browser.name).join(', ') + '.');
    return found;
  }

  async ask(browser, what, input, signal, longest = LONGEST) {
    signal?.throwIfAborted();
    if (!this.browsers.includes(browser)) throw new Error('The connection to the browser ended.');
    const id = ++this.next;
    let stop, timer;
    try {
      return await new Promise((resolve, reject) => {
        browser.waiting.set(id, { resolve, reject });
        stop = () => reject(signal.reason ?? new Error('Stopped.'));
        signal?.addEventListener('abort', stop, { once: true });
        timer = setTimeout(() => reject(new Error('The browser did not answer.')), longest);
        browser.send({ id, what, input });
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      browser.waiting.delete(id);
    }
  }

  async close() {
    const { server } = this;
    if (!server) return;
    this.server = null;
    for (const socket of this.sockets) socket.destroy();
    server.close();
    await fs.rm(this.address, { force: true });
  }
}

module.exports = { BrowserLink, idOf, HOST };
