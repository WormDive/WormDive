const fs = require('node:fs/promises');
const { History } = require('./history.cjs');

const AREAS = ['app', 'plugins'];
const REPEAT = 10_000, MINUTE = 60_000, MOST = 120;
// Keys and passwords must not end up in a file that people copy into a bug report.
const SECRETS = [
  [/\b(?:sk|pk|rk|xai|gsk|ghp|gho|github_pat|glpat|xox[abprs])[-_][\w-]{12,}/gi, '[hidden]'], [/\bAIza[\w-]{20,}/g, '[hidden]'], [/\bLLM_\d{8,}_[\w-]+/g, '[hidden]'],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 [hidden]'], [/\beyJ[\w-]{10,}\.[\w-]+\.[\w-]*/g, '[hidden]'],
  [/((?:api[-_ ]?key|token|secret|password|passwd|authorization)["']?\s*[:=]\s*["']?)[^\s"',;&]{4,}/gi, '$1[hidden]'],
];
const clean = (text) => SECRETS.reduce((value, [found, instead]) => value.replace(found, instead), String(text ?? '')).trim().slice(0, 2000);

// What went wrong in WormDive and in plugins, for the About page. It stays on this PC.
class Problems extends History {
  constructor(folder, onChange = () => {}) {
    super(folder, 'problems.jsonl', 600);
    this.onChange = onChange;
    this.lately = new Map();
    this.minute = {};
  }

  // kind: "error", or "output" for what a plugin's program writes itself.
  note(area, text, { source = '', kind = 'error' } = {}, now = Date.now()) {
    const message = clean(text);
    if (!message) return Promise.resolve(false);
    const key = [area, source, message].join('\n');
    const repeated = now - (this.lately.get(key) ?? -Infinity) < REPEAT;
    this.lately.set(key, now);
    if (this.lately.size > 200) this.lately.delete(this.lately.keys().next().value);
    // A plugin that writes without end must not wear out the disk.
    const count = this.minute[area + kind];
    if (!count || now - count.from > MINUTE) this.minute[area + kind] = { from: now, notes: 0 };
    if (repeated || ++this.minute[area + kind].notes > MOST) return Promise.resolve(false);
    return this.add({ time: new Date(now).toISOString(), area, kind, ...(source && { source }), text: message }).then(() => { this.onChange(area); return true; }, () => false);
  }

  async show(area) { return (await this.list()).filter((entry) => entry.area === area); }

  clear(area) {
    return this.serial(async () => {
      this.lately.clear();
      const kept = (await this.read()).filter((entry) => entry.area !== area);
      await fs.writeFile(this.file, kept.map((entry) => JSON.stringify(entry) + '\n').join(''), { mode: 0o600 });
    });
  }
}

const asText = (entries) => entries.map(({ time, source, text }) => [time, source, text].filter(Boolean).join('  ')).join('\n');

module.exports = { Problems, AREAS, asText, clean };
