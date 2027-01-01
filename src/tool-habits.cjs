const { mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const path = require('node:path');

// Remembers for each app which special tools the last tasks there needed, so that they go along the next time. Only the name of the
// app and the kinds of tools are kept, and nothing of what was asked or done.
// A few tasks are enough to learn from, and as few later ones change it again.
const LAST = 8, TWICE = 2, SHARE = 0.4, APPS = 80;

class ToolHabits {
  constructor(file, { on = () => true } = {}) {
    Object.assign(this, { file, on, apps: new Map() });
    try {
      for (const [app, tasks] of Object.entries(JSON.parse(readFileSync(file, 'utf8'))))
        if (Array.isArray(tasks) && tasks.every((task) => Array.isArray(task) && task.every((kind) => typeof kind === 'string'))) this.apps.set(app, tasks.slice(-LAST));
    } catch { /* Nothing was learned yet. */ }
  }

  // usual: kinds of tools that are often needed in this app. missed: those that were often needed there and not in the list of the AI.
  of(app) {
    const tasks = this.on() && this.apps.get(String(app).toLowerCase()) || [];
    const often = (sign) => [...new Set(tasks.flat())].filter((kind) => kind.startsWith(sign)).map((kind) => kind.slice(1))
      .filter((kind) => { const count = tasks.filter((task) => task.includes(sign + kind)).length; return count >= TWICE && count >= tasks.length * SHARE; });
    return { usual: [...new Set([...often('='), ...often('!')])], missed: often('!') };
  }

  // groups: { drawing: true } for what this task used, true when it was missing. worked: whether it did anything. A chat says nothing about an app.
  did(app, groups, worked) {
    const used = Object.entries(groups).map(([kind, missing]) => (missing ? '!' : '=') + kind), key = String(app).toLowerCase();
    if (!this.on() || !key || !used.length && (!worked || !this.apps.has(key))) return;
    const tasks = [...this.apps.get(key) ?? [], used].slice(-LAST);
    this.apps.delete(key);
    // An app in which nothing special was needed for long is as good as unknown.
    if (tasks.some((task) => task.length)) this.apps.set(key, tasks);
    while (this.apps.size > APPS) this.apps.delete(this.apps.keys().next().value);
    this.write();
  }

  clear() { this.apps.clear(); this.write(); }

  // Without the file it only learns again.
  write() {
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      writeFileSync(this.file + '.tmp', JSON.stringify(Object.fromEntries(this.apps)), { mode: 0o600 });
      renameSync(this.file + '.tmp', this.file);
    } catch { /* The next task tries again. */ }
  }
}

module.exports = { ToolHabits };
