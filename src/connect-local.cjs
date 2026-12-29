const fs = require('node:fs/promises');
const path = require('node:path');
const { safeName } = require('./files.cjs');

// Files that come from a server get a free name, so nothing on this PC is ever replaced.
async function freeName(folder, name) {
  const last = path.posix.basename(String(name).replace(/\\/g, '/')).replace(/[<>:"|?*\p{Cc}]/gu, '_').replace(/[. ]+$/, '') || 'file';
  const { stem, ext } = safeName(last);
  await fs.mkdir(folder, { recursive: true });
  for (let i = 1; i < 1000; i++) {
    const full = path.join(folder, stem + (i > 1 ? ' (' + i + ')' : '') + ext);
    try { await (await fs.open(full, 'wx')).close(); return full; } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  throw new Error('There are too many files with that name.');
}

async function saveNew(folder, name, data) {
  const full = await freeName(folder, name);
  await fs.writeFile(full, data);
  return full;
}

// A server on this PC, such as a mail bridge, has nobody in between and usually only a certificate it made itself.
const onThisPc = (host) => /^(?:localhost|127(?:\.\d+){3}|\[?::1\]?)$/i.test(host);

async function localFile(value, local) {
  const full = local(value), info = await fs.stat(full).catch(() => null);
  if (!info?.isFile()) throw new Error('There is no file at ' + full + '.');
  return { full, size: info.size, name: path.basename(full) };
}

module.exports = { freeName, saveNew, localFile, onThisPc };
