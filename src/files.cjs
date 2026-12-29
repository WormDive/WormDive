const fs = require('node:fs/promises');
const path = require('node:path');

const PLACES = ['desktop', 'documents', 'downloads', 'pictures', 'music', 'videos'];
const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;
const DOCUMENTS = /^\.(?:md|txt|csv|tsv|json|html?|xml|ya?ml|log|pdf|rtf|docx?|xlsx?|pptx?|od[tsp]|epub|png|jpe?g|gif|webp|bmp|svg|ico|tiff?|heic|mp[34]|m4[av]|wav|flac|ogg|webm|mkv|mov|avi|zip|7z|rar|psd|blend|fbx|obj|glb|gltf|stl|rbxlx?|rbxmx?|css|tsx?|jsx|c|h|cpp|cs|java|rs|go|lua|luau|sql|toml|ini|cfg)$/i;

// Anything that is not a known document type may be a program or a script.
const runs = (file) => !DOCUMENTS.test(path.extname(file));

function safeName(name) {
  const parts = name.split(/[\\/]+/).map((part) => part.trim()).filter(Boolean);
  if (!parts.length || parts.length > 12 || path.isAbsolute(name) || parts.some((part) =>
    part === '..' || part === '.' || /[<>:"|?*\x00-\x1f]/.test(part) || /[. ]$/.test(part) || RESERVED.test(part.split('.')[0])))
    throw new Error('Use a plain file name, optionally with folders, inside the chosen folder.');
  const file = parts.pop();
  // ".gitignore" is a whole name, not an extension.
  const { name: stem, ext } = path.parse(file);
  return { directories: parts, stem, ext };
}

class UserFiles {
  constructor(options) { Object.assign(this, options); }

  resolve(value) {
    const place = this.places[value.toLowerCase().replace(/^(?:my|the)\s+/, '').replace(/\s+folder$/, '')];
    if (place) return place;
    const full = path.normalize(value.replace(/^~(?=[\\/]|$)/, () => this.home));
    // A network path would send the Windows sign-in to another computer.
    if (!/^[a-z]:\\/i.test(full)) throw new Error('Use a full path on this PC, or a folder such as documents.');
    return full;
  }

  async find({ query = '', folder, kind, contents = false, changedWithinDays = 0, order = 'newest' }) {
    if (!query && order === 'newest' && !folder && !changedWithinDays) throw new Error('Say what to look for, or in which folder.');
    kind ??= order === 'largest' ? 'file' : 'any';
    const root = folder ? this.resolve(folder) : this.home;
    if (!await fs.stat(root).then((item) => item.isDirectory(), () => false)) throw new Error('That folder does not exist: ' + root);
    // Desktop or Documents can live outside the user folder, for example in OneDrive or on another drive.
    const roots = folder ? [root] : [root, ...Object.values(this.places).filter((place) => path.relative(root, place).startsWith('..') || path.isAbsolute(path.relative(root, place)))];
    const words = query.split(/\s+/).filter(Boolean).slice(0, 8);
    if (contents && !words.length) throw new Error('Say which words the files contain.');
    const { files, complete } = await this.native.request('findFiles', { words, roots, kind, contents, days: changedWithinDays, order });
    files.sort((a, b) => order === 'largest' ? b.size - a.size : (order === 'oldest' ? -1 : 1) * b.changed.localeCompare(a.changed));
    return { found: files.length, files: files.slice(0, 25), ...(!complete && { note: order === 'newest' ? 'The search stopped early. Name a folder to look deeper.' : 'There is more than could be looked through in time, so something else may be ' + (order === 'largest' ? 'larger' : 'older') + '. Name a smaller folder to be sure.' }) };
  }

  async check({ path: value }) {
    const full = this.resolve(value);
    const info = await fs.stat(full).catch(() => { throw new Error('Nothing exists at ' + full + '. Use find_files.'); });
    return { path: full, runs: !info.isDirectory() && runs(full) };
  }

  async open(item, show) {
    if (show) return this.show(item.path);
    const problem = await this.launch(item.path);
    if (problem) throw new Error(problem);
  }
}

module.exports = { UserFiles, PLACES, safeName, runs };
