const { clipboard, nativeImage, ClipboardItem } = require('electron');

// The clipboard of the system. Everything here answers later, so callers wait for it.
const raw = (format) => 'electron application/osclipboard;format="' + format + '"';

const readText = () => clipboard.readText();
const writeText = (text) => clipboard.writeText(text);

async function writePicture(file) {
  const picture = nativeImage.createFromPath(file);
  if (picture.isEmpty()) throw new Error('This picture cannot be copied.');
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([picture.toPNG()], { type: 'image/png' }) })]);
}

// Password managers mark what they copy with these.
async function secret() {
  for (const format of ['ExcludeClipboardContentFromMonitorProcessing', 'Clipboard Viewer Ignore']) if (await clipboard.has(raw(format))) return true;
  const history = raw('CanIncludeInClipboardHistory');
  if (!await clipboard.has(history)) return false;
  for (const item of await clipboard.read()) {
    if (!item.types.includes(history)) continue;
    return !Buffer.from(await (await item.getType(history)).arrayBuffer()).some(Boolean);
  }
  // It is marked, and what the mark says cannot be read.
  return true;
}

module.exports = { readText, writeText, writePicture, secret };
