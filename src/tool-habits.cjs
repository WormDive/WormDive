const { mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const path = require('node:path');

// Remembers for each app which special tools the last tasks there needed, so that they go along the next time. Only the name of the
// app and the kinds of tools are kept, and nothing of what was asked or done.
// A few tasks are enough to learn from, and as few later ones change it again.
const LAST = 8, TWICE = 2, SHARE = 0.4, APPS = 80;
const TRANSFER = '$capabilities', CONFIDENT = 0.65, KINDS = 32;

// Only a clear semantic capability is a context. Never store the request, a button name, coordinates, or its contents.
function capability(chances) {
  const ranked = Object.entries(chances ?? {}).filter(([kind, value]) => /^[a-z_]{1,32}$/.test(kind) && Number.isFinite(value)).sort((a, b) => b[1] - a[1]);
  return ranked[0]?.[1] >= CONFIDENT && ranked[0][1] >= (ranked[1]?.[1] ?? 0) * 2 ? ranked[0][0] : null;
}

class ToolHabits {
  constructor(file, { on = () => true } = {}) {
    Object.assign(this, { file, on, apps: new Map(), capabilities: new Map() });
    try {
      const kept = JSON.parse(readFileSync(file, 'utf8'));
      for (const [app, tasks] of Object.entries(kept))
        if (app !== TRANSFER && Array.isArray(tasks) && tasks.every((task) => Array.isArray(task) && task.every((kind) => typeof kind === 'string'))) this.apps.set(app, tasks.slice(-LAST));
      for (const [kind, records] of Object.entries(kept[TRANSFER] ?? {}).slice(-KINDS))
        if (/^[a-z_]{1,32}$/.test(kind) && Array.isArray(records)) this.capabilities.set(kind, records.filter((record) => typeof record?.app === 'string' && Array.isArray(record.groups) && record.groups.every((group) => typeof group === 'string' && /^[a-z_]{1,32}$/.test(group))).slice(-LAST));
    } catch { /* Nothing was learned yet. */ }
  }

  // usual: kinds of tools that are often needed in this app. missed: those that were often needed there and not in the list of the AI.
  of(app, chances) {
    const tasks = this.on() && this.apps.get(String(app).toLowerCase()) || [];
    const often = (sign) => [...new Set(tasks.flat())].filter((kind) => kind.startsWith(sign)).map((kind) => kind.slice(1))
      .filter((kind) => { const count = tasks.filter((task) => task.includes(sign + kind)).length; return count >= TWICE && count >= tasks.length * SHARE; });
    const context = capability(chances), records = this.on() && context ? this.capabilities.get(context) ?? [] : [];
    // Two different apps must agree. This is only a small hint to the existing classifier, never a new permission or an unconditional tool.
    const transferred = [...new Set(records.flatMap(({ groups }) => groups))].filter((kind) => new Set(records.filter(({ groups }) => groups.includes(kind)).map(({ app }) => app)).size >= TWICE && records.filter(({ groups }) => groups.includes(kind)).length >= records.length * SHARE);
    return { usual: [...new Set([...often('='), ...often('!'), ...transferred])], missed: often('!') };
  }

  learn(app, groups, chances) {
    const context = capability(chances), key = String(app).toLowerCase();
    if (!this.on() || !context || !key || key === TRANSFER) return;
    const used = Object.keys(groups).filter((kind) => /^[a-z_]{1,32}$/.test(kind));
    if (!used.length && !this.capabilities.has(context)) return;
    const records = [...this.capabilities.get(context) ?? [], { app: key, groups: used }].slice(-LAST);
    this.capabilities.delete(context);
    if (records.some(({ groups }) => groups.length)) this.capabilities.set(context, records);
    while (this.capabilities.size > KINDS) this.capabilities.delete(this.capabilities.keys().next().value);
    this.write();
  }

  // groups: { drawing: true } for what this task used, true when it was missing. worked: whether it did anything. A chat says nothing about an app.
  did(app, groups, worked) {
    const used = Object.entries(groups).map(([kind, missing]) => (missing ? '!' : '=') + kind), key = String(app).toLowerCase();
    if (!this.on() || !key || key === TRANSFER || !used.length && (!worked || !this.apps.has(key))) return;
    const tasks = [...this.apps.get(key) ?? [], used].slice(-LAST);
    this.apps.delete(key);
    // An app in which nothing special was needed for long is as good as unknown.
    if (tasks.some((task) => task.length)) this.apps.set(key, tasks);
    while (this.apps.size > APPS) this.apps.delete(this.apps.keys().next().value);
    this.write();
  }

  clear() { this.apps.clear(); this.capabilities.clear(); this.write(); }

  // Without the file it only learns again.
  write() {
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      writeFileSync(this.file + '.tmp', JSON.stringify({ ...Object.fromEntries(this.apps), ...(this.capabilities.size && { [TRANSFER]: Object.fromEntries(this.capabilities) }) }), { mode: 0o600 });
      renameSync(this.file + '.tmp', this.file);
    } catch { /* The next task tries again. */ }
  }
}

module.exports = { ToolHabits };
