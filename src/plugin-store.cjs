const { createHash } = require('node:crypto');
const { z } = require('zod');
const { Files, LIMITS, manifest, access, newer, readManifest, same } = require('./plugins.cjs');

const MOST = 2 * 1024 * 1024;
const listed = z.object({
  plugin: manifest,
  icon: z.string().regex(/^data:image\/(?:svg\+xml|png);base64,[A-Za-z0-9+/=]+$/).max(200_000).optional(),
  files: z.array(z.object({ name: z.string().max(200), size: z.number().int().nonnegative().max(LIMITS.total), sha256: z.string().regex(/^[0-9a-f]{64}$/) })).min(1).max(LIMITS.files),
});
const catalog = z.object({ plugins: z.array(z.unknown()).max(200) });
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const mark = (entry) => sha256(JSON.stringify([entry.plugin, entry.files]));
const lost = (error) => error.name === 'TimeoutError' || ['fetch failed', 'terminated'].includes(error.message);

// The plugins that can be downloaded, and which installed ones have a newer version. The list and the files come from the project's
// public source code. Every file is checked against the list before anything is installed.
class PluginStore {
  constructor({ source, version, plugins, fetcher = fetch, onChange = () => {} }) {
    Object.assign(this, { source, version, plugins, fetcher, onChange });
    this.entries = [];
    this.error = '';
    this.checked = 0;
    this.tried = 0;
    this.busy = new Map();
  }

  check(force) {
    // Without a connection it is tried again sooner.
    if (!force && Date.now() - this.tried < (this.error ? 60_000 : 10 * 60_000)) return Promise.resolve();
    this.tried = Date.now();
    return this.checking ??= this.look().finally(() => { this.checking = null; this.onChange(); });
  }

  async look() {
    try {
      const response = await this.fetcher(this.source, { cache: 'no-cache', headers: { 'user-agent': 'WormDive' }, signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error(response.status === 404 ? 'There is no list of plugins yet.' : 'The list of plugins answered with error ' + response.status + '.');
      const text = await response.text();
      if (text.length > MOST) throw new Error('The list of plugins is too large.');
      let list;
      try { list = catalog.parse(JSON.parse(text)); } catch { throw new Error('The list of plugins could not be read. It may need a newer WormDive.'); }
      // One plugin that needs something newer must not hide the others.
      this.entries = list.plugins.map((entry) => listed.safeParse(entry)).filter(({ success }) => success).map(({ data }) => data);
      this.error = '';
      this.checked = Date.now();
    } catch (error) { this.error = lost(error) ? 'Could not reach the list of plugins. Check the internet connection.' : error.message; }
  }

  // installed: what plugins.list() gives.
  view(installed) {
    const list = this.entries.map((entry) => {
      const { id, name, version, description, authors, needs } = entry.plugin, have = installed.find((plugin) => plugin.id === id);
      return {
        id, name, version, description, authors, icon: entry.icon ?? '', size: entry.files.reduce((sum, { size }) => sum + size, 0), access: access(entry.plugin), mark: mark(entry),
        installed: have?.version ?? null, update: !!have && newer(version, have.version), edited: !!have && !have.official,
        needs: needs && newer(needs, this.version) ? needs : '', progress: this.busy.get(id) ?? null,
      };
    });
    return { error: this.error, checked: this.checked, plugins: list, updates: list.filter(({ update }) => update).length };
  }

  // wanted: the mark of the entry the user saw, so that nothing else is installed by accident.
  async download(id, wanted) {
    const entry = this.entries.find(({ plugin }) => plugin.id === id);
    if (!entry || mark(entry) !== wanted) throw new Error('The list of plugins has changed. Look at this one again.');
    if (entry.plugin.needs && newer(entry.plugin.needs, this.version)) throw new Error('This plugin needs WormDive ' + entry.plugin.needs + ' or newer.');
    if (this.busy.has(id)) throw new Error('This plugin is already on its way.');
    const total = entry.files.reduce((sum, { size }) => sum + size, 0);
    if (total > LIMITS.total) throw new Error('This plugin is too large.');
    this.busy.set(id, 0);
    this.onChange();
    try {
      const files = new Files(), signal = AbortSignal.timeout(10 * 60_000);
      let received = 0;
      for (const { name, size, sha256: hash } of entry.files) {
        files.check(name, size);
        const response = await this.fetcher(new URL([id, ...name.split('/')].map(encodeURIComponent).join('/'), this.source), { headers: { 'user-agent': 'WormDive' }, signal });
        if (!response.ok || !response.body) throw new Error('The download failed with error ' + response.status + '.');
        const parts = [];
        let length = 0;
        for await (const part of response.body) {
          length += part.length;
          if (length > size) break;
          parts.push(part);
          received += part.length;
          const progress = Math.min(99, Math.floor(received / Math.max(1, total) * 100));
          if (progress > this.busy.get(id)) { this.busy.set(id, progress); this.onChange(); }
        }
        const data = Buffer.concat(parts);
        // The list and the files can be a few minutes apart right after a new version.
        if (length !== size || sha256(data) !== hash) throw new Error('The download does not match the list of plugins. Try again in a few minutes.');
        files.add(name, data);
      }
      const info = readManifest(files, undefined, true);
      if (info.id !== id || !same(access(info), access(entry.plugin))) throw new Error('This plugin is not what the list says, so it was not installed.');
      return await this.plugins.put(files, { official: true });
    } catch (error) {
      throw lost(error) ? new Error('The connection was lost. Try again.') : error;
    } finally { this.busy.delete(id); this.onChange(); }
  }
}

module.exports = { PluginStore, mark };
