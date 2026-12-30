// Writes plugins/catalog.json, the list that WormDive shows under Get more, and games/catalog.json, the list of trained games.
// Run it after every change to a plugin or a game. The lists are public as soon as they are pushed, and so are the files next to them.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { readFolder, readManifest, iconOf } = require('../src/plugins.cjs');
const { readShared, sha256 } = require('../src/games.cjs');

const root = path.join(__dirname, '..', 'plugins'), target = path.join(root, 'catalog.json');
const played = path.join(__dirname, '..', 'games'), playedTarget = path.join(played, 'catalog.json');

async function build() {
  const plugins = [];
  for (const { name: id } of fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).sort((a, b) => a.name < b.name ? -1 : 1)) {
    const files = await readFolder(path.join(root, id)), plugin = readManifest(files, id, true);
    if (plugin.id !== id) throw new Error('The folder ' + id + ' has the plugin ' + plugin.id + '.');
    if (!plugin.authors.length) throw new Error('plugins/' + id + '/plugin.json needs authors, so that the people who made it are named.');
    const list = [...files].map(([name, data]) => {
      // Git publishes text with short line ends, and the check is exact.
      if (!/\.(?:png|jpe?g|gif|webp|ico|wasm)$/i.test(name) && data.includes('\r')) throw new Error(id + '/' + name + ' has Windows line ends. Save it with LF.');
      return { name, size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
    }).sort((a, b) => a.name < b.name ? -1 : 1);
    plugins.push({ plugin: JSON.parse(files.get('plugin.json')), icon: iconOf(plugin, files) || undefined, files: list });
  }
  return JSON.stringify({ plugins }, null, 1) + '\n';
}

// Every game is read the way the app reads it, so a file it would refuse never gets into the list.
function buildGames() {
  const games = fs.readdirSync(played).filter((name) => name.endsWith('.json') && name !== 'catalog.json').sort().map((name) => {
    const id = name.slice(0, -5), text = fs.readFileSync(path.join(played, name), 'utf8');
    if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(id)) throw new Error('games/' + name + ' needs a name of small letters, numbers, and hyphens.');
    if (text.includes('\r')) throw new Error('games/' + name + ' has Windows line ends. Save it with LF.');
    const { name: title, app, authors, made, score, minutes } = readShared(text);
    if (!authors.length) throw new Error('games/' + name + ' needs authors, so that the people who made it are named.');
    return { id, name: title, app, authors, made, score, minutes, size: Buffer.byteLength(text), sha256: sha256(text) };
  });
  return JSON.stringify({ games }, null, 1) + '\n';
}

if (require.main === module) {
  build().then((text) => fs.writeFileSync(target, text));
  fs.writeFileSync(playedTarget, buildGames());
}
module.exports = { build, target };
