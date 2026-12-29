// Writes plugins/catalog.json, the list that WormDive shows under More plugins. Run it after every change to a plugin.
// It is public as soon as it is pushed, and so are the plugins next to it.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { readFolder, readManifest, iconOf } = require('../src/plugins.cjs');

const root = path.join(__dirname, '..', 'plugins'), target = path.join(root, 'catalog.json');

async function build() {
  const plugins = [];
  for (const { name: id } of fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).sort((a, b) => a.name < b.name ? -1 : 1)) {
    const files = await readFolder(path.join(root, id)), plugin = readManifest(files);
    if (plugin.id !== id) throw new Error('The folder ' + id + ' has the plugin ' + plugin.id + '.');
    const list = [...files].map(([name, data]) => {
      // Git publishes text with short line ends, and the check is exact.
      if (!/\.(?:png|jpe?g|gif|webp|ico|wasm)$/i.test(name) && data.includes('\r')) throw new Error(id + '/' + name + ' has Windows line ends. Save it with LF.');
      return { name, size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
    }).sort((a, b) => a.name < b.name ? -1 : 1);
    plugins.push({ plugin: JSON.parse(files.get('plugin.json')), icon: iconOf(plugin, files) || undefined, files: list });
  }
  return JSON.stringify({ plugins }, null, 1) + '\n';
}

if (require.main === module) build().then((text) => fs.writeFileSync(target, text));
module.exports = { build, target };
