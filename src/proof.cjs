const fs = require('node:fs/promises');
const path = require('node:path');

// Looks at the real result of a step, on this PC and without the AI. Each look says nothing when it cannot tell, because a doubt costs a turn.

// A title that marks changes which are not saved: “*notes.txt - Notepad”, “● app.js”, “notes.txt* - Editor”
const unsavedMark = (title = '') => /^\s*[*●]|[*●]\s*(?:$|[-–—])/.test(title);

// What a browser shows instead of a page it could not load, as in ERR_NAME_NOT_RESOLVED. It is the same in every language.
const loadError = (text = '') => /\b(?:ERR_[A-Z]{3,}[A-Z_]*|DNS_PROBE_[A-Z_]+|NS_ERROR_[A-Z_]+|SSL_ERROR_[A-Z_]+|SEC_ERROR_[A-Z_]+)\b/.exec(text)?.[0] ?? '';

// Whether a file is there, also when the app added the ending to its name.
async function there(file) {
  if (await fs.stat(file).catch(() => null)) return true;
  const name = path.basename(file).toLowerCase();
  const names = await fs.readdir(path.dirname(file)).catch((error) => error.code === 'ENOENT' ? [] : null);
  // A folder that nobody may read says nothing about the file.
  return !names || names.some((one) => one.toLowerCase().startsWith(name + '.'));
}

const MADE = /\b(?:saved|created|made|wrote|written|exported|downloaded|converted|stored|put|placed|copied|moved|zipped|generated|recorded|(?:is|are) (?:now |ready )?(?:in|at|on))\b/i;
const NOT_MADE = /\b(?:not|never|couldn.?t|can.?t|didn.?t|isn.?t|no longer|would|could|will|can|if|delet\w+|remov\w+|renam\w+|uninstall\w*|recycle)\b|\?\s*$/i;
const FOLDERS = 'downloads|documents|desktop|pictures|videos|music';
const IN_FOLDER = new RegExp('(?:[“"`]([^”"`\\n]+\\.\\w{2,5})[”"`]|(?<![\\w\\\\/.@-])([\\w()-][\\w().-]*\\.[a-z]\\w{1,4}))\\s+(?:in|to|on|into|under)\\s+(?:your\\s+|the\\s+|my\\s+)?(' + FOLDERS + ')\\b(?!\\s*[\\\\/>›])', 'gi');

// The first file that an answer says is there although it is not, or ''. folder(name): where Downloads and the others are.
async function missingFile(answer, folder) {
  for (const sentence of String(answer ?? '').split(/(?<=[.!?])\s+(?=[A-Z“"])|\n+/)) {
    // A name can have any word in it.
    const words = sentence.replace(/[“"`][^”"`\n]*[”"`]|[a-z]:[\\/]\S*|\S+\.[a-z]\w{1,4}\b/gi, ' ');
    if (!MADE.test(words) || NOT_MADE.test(words)) continue;
    for (const [, quoted, bare] of sentence.matchAll(/(?<!\bfrom\s)(?:[“"`]([a-z]:[\\/][^”"`\n]+)[”"`]|(?<![\w“"`])([a-z]:[\\/][^“”"`*?<>|\n]+))/gi)) {
      // Without quotes, nobody knows where a name with spaces ends. So each possible end counts.
      const ends = quoted ? [quoted] : [...bare.matchAll(/\.\w{1,8}\b/g)].map(({ 0: end, index }) => bare.slice(0, index + end.length));
      if (ends.length && !(await Promise.all(ends.map(there))).some(Boolean)) return ends[0];
    }
    for (const [, quoted, bare, name] of sentence.matchAll(IN_FOLDER)) {
      const place = folder?.(name.toLowerCase()), names = place && await fs.readdir(place).catch(() => null);
      if (!names || /^(?:[a-z]:|www\.)/i.test(quoted ?? bare)) continue;
      const wanted = (quoted ?? bare).toLowerCase();
      // A bare word can be only the end of a name with spaces.
      if (!names.some((one) => quoted ? one.toLowerCase() === wanted : one.toLowerCase().endsWith(wanted))) return (quoted ?? bare) + ' in ' + name;
    }
  }
  return '';
}

module.exports = { unsavedMark, loadError, there, missingFile };
