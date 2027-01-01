const { createHash } = require('node:crypto');
const { createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

// Everything an update needs stays in this folder inside the app's own folder, so files can be swapped by renaming them.
const WORK = '.update';
const numbers = (version) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(version).trim())?.slice(1).map(Number);

function isNewer(candidate, current) {
  const [a, b] = [numbers(candidate), numbers(current)];
  if (!a || !b) return false;
  const index = a.findIndex((part, place) => part !== b[place]);
  return index >= 0 && a[index] > b[index];
}

const run = (program, args) => new Promise((resolve, reject) => {
  const child = spawn(program, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let problem = '';
  child.stderr.on('data', (text) => { problem = (problem + text).slice(-300); });
  child.on('error', reject);
  child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(problem.trim() || 'Exit code ' + code)));
});

async function findProgram(folder, name) {
  // The archive may hold the files themselves or one folder with all of them.
  const inside = (await fs.readdir(folder, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => path.join(folder, entry.name));
  for (const place of [folder, ...inside]) if (await fs.stat(path.join(place, name)).then((file) => file.isFile(), () => false)) return place;
  return null;
}

class Updater {
  constructor({ version, source, program, packaged, fetcher = fetch, onChange = () => {} }) {
    Object.assign(this, { version, source, packaged, fetcher, onChange });
    this.folder = path.dirname(program);
    this.name = path.basename(program);
    this.work = path.join(this.folder, WORK);
    this.state = { phase: 'idle', error: '' };
  }

  get view() {
    const { asset, ...release } = this.release ?? {};
    return { version: this.version, packaged: this.packaged, ...this.state, latest: this.release ? { ...release, size: asset?.size ?? 0, ready: !!asset } : null,
      available: !!this.release && isNewer(this.release.version, this.version) };
  }

  set(state) { this.state = { ...this.state, ...state }; this.onChange(this.view); }

  check() {
    if (this.state.phase !== 'idle') return this.view;
    return this.checking ??= this.look().finally(() => { this.checking = null; });
  }

  async look() {
    try {
      const response = await this.fetcher(this.source, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'WormDive' }, signal: AbortSignal.timeout(15_000) });
      // Nothing has been released yet.
      if (response.status === 404) { this.release = null; this.set({ error: '', checked: Date.now() }); return this.view; }
      if (!response.ok) throw new Error(response.status === 403 || response.status === 429 ? 'GitHub is busy. Try again in an hour.' : 'GitHub answered with error ' + response.status + '.');
      const { tag_name: tag, body, html_url: page, published_at: date, assets = [] } = await response.json();
      if (!numbers(tag)) throw new Error('The newest release has no version number like v1.2.3.');
      const files = assets.filter(({ name, state }) => /\.zip$/i.test(name) && (state ?? 'uploaded') === 'uploaded');
      const file = files.find(({ name }) => /win/i.test(name)) ?? files[0];
      this.release = {
        version: numbers(tag).join('.'), notes: String(body ?? '').trim().slice(0, 6000), page, date,
        asset: file && { url: file.browser_download_url, size: file.size, digest: /^sha256:([0-9a-f]{64})$/i.exec(file.digest ?? '')?.[1].toLowerCase() },
      };
      this.set({ error: '', checked: Date.now() });
    } catch (error) {
      this.set({ error: error.name === 'TimeoutError' || error.message === 'fetch failed' ? 'Could not reach GitHub. Check the internet connection.' : error.message });
    }
    return this.view;
  }

  // Downloads and unpacks the new version next to the current one. Nothing in use changes until apply().
  async prepare() {
    const { asset, version } = this.release ?? {};
    if (!this.packaged) throw new Error('This copy runs from its source code. Get the new code with git instead.');
    if (!asset || !isNewer(version, this.version)) throw new Error('There is no newer version to install.');
    if (this.state.phase !== 'idle') throw new Error('The update is already on its way.');
    if (!asset.digest) throw new Error('GitHub gave no checksum for this download, so it cannot be checked. Download it from the release page instead.');
    this.set({ phase: 'downloading', progress: 0, error: '' });
    try {
      // Files of this version that an interrupted update moved away and could not put back.
      const old = await fs.readdir(path.join(this.work, 'old')).catch(() => []);
      if (old.length) throw new Error('The last update was interrupted. The files it moved are in ' + path.join(this.work, 'old') + '. Download WormDive again from the release page.');
      await fs.rm(this.work, { recursive: true, force: true });
      await fs.mkdir(this.work).catch((error) => {
        throw ['EPERM', 'EACCES'].includes(error.code) ? new Error('Windows does not let WormDive change its own folder. Move that folder somewhere else, such as Documents, and try again.') : error;
      });
      const archive = path.join(this.work, 'download.zip');
      const response = await this.fetcher(asset.url, { headers: { 'user-agent': 'WormDive' }, signal: AbortSignal.timeout(60 * 60_000) });
      if (!response.ok || !response.body) throw new Error('The download failed with error ' + response.status + '.');
      const hash = createHash('sha256');
      let received = 0, shown = 0;
      const meter = new Transform({ transform: (chunk, _encoding, done) => {
        received += chunk.length;
        hash.update(chunk);
        const progress = Math.min(100, Math.floor(received / asset.size * 100));
        if (progress > shown) { shown = progress; this.set({ progress }); }
        done(received > asset.size ? new Error('The download is larger than GitHub said.') : null, chunk);
      } });
      await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(archive));
      if (received !== asset.size || hash.digest('hex') !== asset.digest) throw new Error('The download is damaged. Try again.');
      this.set({ phase: 'unpacking' });
      const unpacked = path.join(this.work, 'unpacked');
      await fs.mkdir(unpacked);
      // Windows 10 and later include this program. It reads .zip files.
      await run(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', archive, '-C', unpacked]);
      const found = await findProgram(unpacked, this.name);
      if (!found) throw new Error('The download does not contain ' + this.name + '.');
      for (let attempt = 1; ; attempt++) {
        // A virus scanner can hold new files for a moment.
        try { await fs.rename(found, path.join(this.work, 'new')); break; } catch (error) {
          if (attempt === 10) throw error;
          await new Promise((done) => setTimeout(done, 300 * attempt));
        }
      }
      await fs.rm(archive, { force: true });
      this.set({ phase: 'ready' });
    } catch (error) {
      const kept = await fs.readdir(path.join(this.work, 'old')).catch(() => []);
      if (!kept.length) await fs.rm(this.work, { recursive: true, force: true }).catch(() => {});
      const text = error.code === 'ENOSPC' ? 'There is not enough free disk space for the update.' : error.message === 'fetch failed' || error.message === 'terminated' ? 'The connection was lost. Try again.' : error.message;
      this.set({ phase: 'idle', error: text });
      throw new Error(text);
    }
  }

  // A running program cannot replace itself. A small script does it once WormDive has closed, then starts the new version.
  async apply(processId = process.pid) {
    if (this.state.phase !== 'ready') throw new Error('The update is not ready.');
    const script = path.join(this.work, 'swap.ps1');
    await fs.copyFile(path.join(__dirname, 'update-swap.ps1'), script);
    const shell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    // Programs that WormDive starts close with it, but the ones they start do not. So one PowerShell starts another.
    const quoted = (text) => "'" + text.replace(/['‘’‚‛]/g, '$&$&') + "'";
    const options = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + script + '" -AppId ' + Number(processId) + ' -Program "' + this.name + '"';
    await run(shell, ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference = 'Stop'; Start-Process -WindowStyle Hidden -FilePath " + quoted(shell) + ' -WorkingDirectory ' + quoted(path.dirname(this.folder)) + ' -ArgumentList ' + quoted(options)]);
  }

  // Runs when WormDive starts. Reports how the last update went and clears what it left behind.
  async finish() {
    const text = await fs.readFile(path.join(this.work, 'result.json'), 'utf8').catch(() => null);
    if (text === null) {
      // A download that was never put in place. With an old folder there, a swap is still at work.
      const left = await fs.readdir(this.work).catch(() => []);
      if (left.length && !left.includes('old')) await fs.rm(this.work, { recursive: true, force: true }).catch(() => {});
      return null;
    }
    let result;
    try { result = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { result = { ok: false, error: '' }; }
    // A failed update that could not be undone leaves files here that are needed.
    const kept = result.ok ? [] : await fs.readdir(path.join(this.work, 'old')).catch(() => []);
    for (let attempt = 0; !kept.length && attempt < 10; attempt++) {
      try { await fs.rm(this.work, { recursive: true, force: true }); break; } catch { await new Promise((done) => setTimeout(done, 1000)); }
    }
    return result;
  }
}

// Looks when WormDive starts and then once an hour for as long as it is open. Each new version is offered once, and the next
// start offers it again. The clock decides, not a long timer, so a PC that slept looks soon after it wakes up.
const HOUR = 60 * 60_000;
function keepLooking(updater, { wanted, free, offer, also = () => {}, now = Date.now }) {
  let offered = '', looked = -Infinity;
  const tell = (atStart) => {
    const { available, packaged, latest, phase } = updater.view;
    if (!available || !packaged || !latest.ready || phase !== 'idle' || latest.version === offered || !wanted() || !atStart && !free()) return;
    offered = latest.version;
    offer(atStart);
  };
  const look = async (atStart) => {
    if (wanted() && now() - looked >= HOUR) {
      looked = now();
      also();
      await updater.check();
      // Without a connection, it tries again in ten minutes.
      if (updater.view.error) looked = now() - HOUR + 10 * 60_000;
    }
    tell(atStart);
  };
  const timer = setInterval(() => look(false), 20_000);
  return { first: look(true), stop: () => clearInterval(timer) };
}

module.exports = { Updater, keepLooking, isNewer };
