const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

// What WormDive needs from this PC, checked in the background after its windows are there. A missing part never stops the others.
// The smallest size each file can have, so that a half unpacked one is noticed too.
const MB = 1024 * 1024;
const PARTS = {
  speech: { folder: 'voice-model', files: { 'encoder.int8.onnx': 100 * MB, 'decoder.int8.onnx': MB, 'joiner.int8.onnx': MB, 'tokens.txt': 1000, 'silero_vad.onnx': 100_000 },
    title: 'WormDive cannot understand speech', works: 'Typing works.' },
  voices: { folder: 'voice-model', files: { 'voices.onnx': MB }, title: 'WormDive cannot tell voices apart in meetings', works: 'Meetings are still written down.' },
  reply: { folder: 'reply-voice', files: { 'model.onnx': 10 * MB, 'voices.bin': 100_000, 'tokens.txt': 100, 'lexicon.txt': 1000 }, title: 'WormDive cannot speak', works: 'Replies still appear as text.' },
  meaning: { folder: 'meaning', files: { 'deeds.json': 100, 'deeds.bin': 1000, 'words.bin': 100_000, 'words.txt': 1000 }, title: 'WormDive understands fewer wordings by itself', works: 'The AI still understands the rest.' },
};
const LEVELS = ['stops', 'limits', 'hint'];

async function missingFiles(root, { folder, files }) {
  const found = await Promise.all(Object.entries(files).map(async ([name, least]) => ((await fs.stat(path.join(root, folder, name)).catch(() => null))?.size ?? 0) >= least ? null : name));
  return found.filter(Boolean);
}

const within = (promise, time) => {
  let timer;
  return Promise.race([promise, new Promise((_done, fail) => { timer = setTimeout(() => fail(new Error('It did not answer in time.')), time); })]).finally(() => clearTimeout(timer));
};

class Needs {
  // resources: the folder with the helper and the models. home: the profile. system: see needs-windows.cjs.
  // ai: null when ready, or { title, text } for what is missing. voice: whether the user talks to WormDive. languages: '', or what lacks.
  constructor({ resources, helper, program, packaged, home, native, system, ai, voice, languages, online, known = () => {}, onChange = () => {}, time = 12_000 }) {
    Object.assign(this, { resources, helper, program, packaged, home, native, system, ai, voice, languages, online, known, onChange, time });
    this.found = [];
    this.hidden = '';
  }

  // Everything that comes with WormDive is put back in the same way.
  get again() {
    return this.packaged ? { button: 'Open the download page', go: { site: true } } : { text: ' Run “npm run setup:voice” in its folder.', button: 'Show the folder', go: { folder: this.resources } };
  }

  async answers() {
    let last;
    // While it starts again, a request waits for it.
    for (let i = 0; i < 6; i++) {
      try { await this.native.request('idle', { any: true }); return null; }
      catch (error) { last = this.native.failure ?? error; if (this.native.failure) break; }
    }
    return last;
  }

  checks() {
    const { again } = this;
    return {
      zip: async () => this.packaged && this.system.insideZip(this.program) ? { level: 'stops', title: 'WormDive runs inside the zip file', text: 'Extract the whole zip into a folder and start WormDive there. Otherwise files are missing.', button: 'Open the download page', go: { site: true } } : null,
      system: async () => { const old = await this.system.system(); return old && { level: 'limits', title: 'This Windows is old', ...old }; },
      helper: async () => {
        const base = { level: 'stops', title: 'WormDive cannot see or use your apps', works: 'The window opens and your settings are safe, but no task can run.' };
        if (!await fs.stat(this.helper).catch(() => null)) return { ...base, ...this.system.missingHelper, ...(!this.packaged && { text: 'It is not built yet. Run “npm install” in the folder of WormDive, then restart it.', button: this.again.button, go: this.again.go }) };
        const error = await within(this.answers(), this.time - 1000).catch((late) => late);
        if (!error) return null;
        return { ...base, text: 'The part that works with Windows does not answer: ' + error.message, button: 'Restart WormDive', go: { restart: true }, ...await this.system.helper(error) };
      },
      ...Object.fromEntries(Object.entries(PARTS).map(([id, part]) => [id, async () => {
        const missing = await missingFiles(this.resources, part);
        return missing.length ? { level: 'limits', title: part.title, works: part.works, text: 'Missing or incomplete in “' + part.folder + '”: ' + missing.join(', ') + '.' + (again.text ?? ''), button: again.button, go: again.go } : null;
      }])),
      profile: async () => {
        const file = path.join(this.home, '.check-' + randomUUID());
        try { await fs.writeFile(file, 'WormDive'); return null; }
        catch (error) { return { level: 'stops', title: 'WormDive cannot save anything', text: 'It may not write to ' + this.home + ' (' + error.code + ').', works: 'Settings and history are lost when it closes.', button: 'Show the folder', go: { folder: this.home } }; }
        finally { await fs.rm(file, { force: true }).catch(() => {}); }
      },
      space: async () => {
        const { bavail, bsize } = await fs.statfs(this.home), free = bavail * bsize;
        return free < 500 * MB ? { level: 'limits', title: 'The disk is almost full', text: 'Only ' + Math.round(free / MB) + ' MB are free. Recordings, downloads, and saving can fail.', ...this.system.space ?? { button: 'Open storage settings', go: { url: 'ms-settings:storagesense' } } } : null;
      },
      microphone: async () => { const found = this.voice() ? await this.system.microphone() : null; return found && { level: 'limits', works: 'Typing works.', ...found }; },
      languages: async () => { const text = this.languages(); return text ? { level: 'limits', title: 'The download of more languages is not finished', text, works: 'The other languages work.', button: 'Open Languages', go: { tab: 'plugins', part: 'languages' } } : null; },
      ai: async () => { const lack = await this.ai(); return lack && { level: 'hint', works: 'Simple commands work without an AI.', button: 'Choose an AI', go: { tab: 'ai' }, ...lack }; },
      internet: async () => await this.online() ? null : { level: 'hint', title: 'There is no internet connection', text: 'Most AIs and all downloads need it.', works: 'Simple commands, speech, and an AI on this PC work without it.', button: 'Open network settings', go: { url: 'ms-settings:network-status' } },
    };
  }

  // Something it depends on has changed. Many changes in a row make one check.
  soon() {
    clearTimeout(this.waiting);
    this.waiting = setTimeout(() => this.running ? this.soon() : this.check(), 400);
    this.waiting.unref?.();
  }

  // A check that fails itself says nothing.
  check() {
    return this.running ??= Promise.all(Object.entries(this.checks()).map(async ([id, check]) => {
      try { const found = await within(check(), this.time); return found && { id, ...found }; } catch { return null; }
    })).then((all) => {
      const before = new Set(this.found.map(({ id }) => id));
      this.found = all.filter(Boolean).sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
      for (const item of this.found) if (!before.has(item.id) && item.level !== 'hint') this.known(item.title + '. ' + item.text);
      this.onChange(this.view());
      return this.view();
    }).finally(() => { this.running = null; });
  }

  // Hidden until something else is found.
  hide() { this.hidden = this.key(); this.onChange(this.view()); }
  key() { return this.found.map(({ id }) => id).join(); }
  view() { return { items: this.found.map(({ go, ...item }) => ({ ...item, ...(go?.tab && { tab: go.tab, ...(go.part && { part: go.part }) }) })), hidden: !!this.found.length && this.hidden === this.key() }; }
  get stopped() { return this.found.some(({ level }) => level === 'stops'); }
  goal(id) { return this.found.find((item) => item.id === id)?.go; }
}

module.exports = { Needs, PARTS };
