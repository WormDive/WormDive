const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { runs, safeName } = require('./files.cjs');

// Work on many files at once: move, copy, rename, sort, zip, and unzip. It never replaces or deletes a file,
// looks only at the files directly in a folder, and can put back what it moved or renamed.
const KINDS = {
  pdf: ['PDFs', /\.pdf$/i], picture: ['pictures', /\.(?:png|jpe?g|gif|webp|bmp|tiff?|heic|svg)$/i], screenshot: ['screenshots', /^(?:screen ?shot|screen ?capture|screen ?clip).*\.(?:png|jpe?g)$/i],
  video: ['videos', /\.(?:mp4|mkv|mov|avi|webm|m4v|wmv)$/i], song: ['music files', /\.(?:mp3|wav|flac|ogg|m4a|aac|wma)$/i], document: ['documents', /\.(?:pdf|docx?|odt|rtf|txt|md|pptx?|odp|xlsx?|ods|csv|epub)$/i],
  'word document': ['Word documents', /\.docx?$/i], spreadsheet: ['spreadsheets', /\.(?:xlsx?|ods|csv)$/i], presentation: ['presentations', /\.(?:pptx?|odp)$/i], 'text file': ['text files', /\.txt$/i], zip: ['zip files', /\.zip$/i], file: ['files', /(?!)/],
};
const SAME = { image: 'picture', photo: 'picture', 'music file': 'song', 'audio file': 'song', music: 'song', doc: 'document', 'word file': 'word document', 'excel file': 'spreadsheet', powerpoint: 'presentation', 'zip file': 'zip', 'pdf file': 'pdf', everything: 'file' };
const TYPES = 'png|jpe?g|gif|mp3|mp4|wav|docx|xlsx|csv|txt|svg|webp|psd|mov|mkv';
const KIND = String.raw`(${[...Object.keys(KINDS), ...Object.keys(SAME)].sort((a, b) => b.length - a.length).join('|')}|${TYPES})s?(?: files?)?`;
const PLACE = String.raw`(?:the |my )?(desktop|documents|downloads|pictures|music|videos|screenshots)(?: folder)?`;
const ALL = String.raw`(?:all )?(?:of )?(?:the |my )?`;
// Sorting puts files into folders of these names.
const GROUPS = [['Pictures', 'picture'], ['Videos', 'video'], ['Music', 'song'], ['Documents', 'document'], ['Zip files', 'zip']];
const PARTIAL = /\.(?:crdownload|part|partial|tmp|download|opdownload)$/i;
const LIMIT = 5000;

const kindOf = (said) => { const plain = said.toLowerCase(); return SAME[plain] ?? plain; };
const label = (kind) => KINDS[kind]?.[0] ?? kind.toUpperCase() + ' files';
const fits = (kind, name) => kind === 'file' || (KINDS[kind]?.[1] ?? new RegExp(String.raw`\.${kind}$`, 'i')).test(name);

// Only when it is plain which files, from where, and where to.
function fileWork(raw) {
  const text = raw.trim().replace(/[.!?]+$/, ''), rule = (pattern) => new RegExp('^' + pattern + '$', 'i').exec(text);
  let match;
  if ((match = rule(`(move|copy) ${ALL}${KIND} (?:from|in|on) ${PLACE} (?:to|into|onto) ${PLACE}`))) {
    const from = match[3].toLowerCase(), to = match[4].toLowerCase();
    return from === to ? undefined : { act: match[1].toLowerCase(), kind: kindOf(match[2]), from, to };
  }
  if ((match = rule(`(move|copy|put) ${ALL}${KIND} (?:from|in|on) ${PLACE} (?:to|into|in) a (?:new )?folder (?:called|named) (.{1,60})`)))
    return { act: match[1].toLowerCase() === 'copy' ? 'copy' : 'move', kind: kindOf(match[2]), from: match[3].toLowerCase(), folder: match[4].replace(/^["“]|["”]$/g, '') };
  if ((match = rule(`(?:zip|compress)(?: up)? ${ALL}${KIND} (?:from|in|on) ${PLACE}`))) return { act: 'zip', kind: kindOf(match[1]), from: match[2].toLowerCase() };
  if ((match = rule(`(?:zip|compress)(?: up)? ${PLACE}`)) && /folder$|screenshots$/i.test(text)) return { act: 'zip', kind: 'file', from: match[1].toLowerCase() };
  if (rule(String.raw`(?:unzip|extract) (?:the |my )?(?:latest|last|newest) (?:download|zip(?: file)?)`)) return { act: 'unzip', from: 'downloads' };
  if ((match = rule(String.raw`(?:sort|organi[sz]e|tidy(?: up)?|clean up|group) ${ALL}(?:files (?:in|on) )?${PLACE} (?:by|into folders by) (?:file )?(type|kind|month|date|year)`))) return { act: 'sort', from: match[1].toLowerCase(), by: /type|kind/i.test(match[2]) ? 'type' : /year/i.test(match[2]) ? 'year' : 'month' };
  if ((match = rule(`rename ${ALL}${KIND} (?:from|in|on) ${PLACE} (?:to|as) (.{1,60})`))) return { act: 'rename', kind: kindOf(match[1]), from: match[2].toLowerCase(), name: match[3].replace(/^["“]|["”]$/g, '') };
  if (rule(String.raw`(?:put|move) (?:the |those |all (?:the |those )?)?files back(?: where they were)?|undo (?:the |that )?(?:file move|file rename|moving|sorting|renaming)(?: (?:the |of the )?files)?`)) return { act: 'back' };
  return undefined;
}

const exists = (file) => fs.lstat(file).then(() => true, () => false);
// A name that is not taken yet: "Budget (2).pdf".
async function free(folder, name) {
  const { name: stem, ext } = path.parse(name);
  for (let count = 1; count < 1000; count++) {
    const file = path.join(folder, stem + (count > 1 ? ' (' + count + ')' : '') + ext);
    if (!await exists(file)) return file;
  }
  throw new Error('Too many files are already called “' + name + '”.');
}
const copy = (from, to) => fs.copyFile(from, to, 1);
async function move(from, to) {
  // Windows would replace a file of that name without asking.
  if (await exists(to)) throw Object.assign(new Error('A file of that name exists already.'), { code: 'EEXIST' });
  try { await fs.rename(from, to); }
  catch (error) {
    if (error.code !== 'EXDEV') throw error;
    // Another drive: the original goes only when the copy is complete.
    await copy(from, to);
    const [before, after] = await Promise.all([fs.stat(from), fs.stat(to)]);
    if (before.size !== after.size) { await fs.unlink(to); throw new Error('The copy was not complete.'); }
    await fs.utimes(to, before.atime, before.mtime);
    await fs.unlink(from);
  }
}

const ZIP = String.raw`$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression,System.IO.Compression.FileSystem
$job=[IO.File]::ReadAllText($env:WORMDIVE_JOB,[Text.Encoding]::UTF8)|ConvertFrom-Json
if($job.unzip){[IO.Compression.ZipFile]::ExtractToDirectory($job.unzip,$job.to)}
else{$zip=[IO.Compression.ZipFile]::Open($job.to,'Create')
try{foreach($file in $job.files){[void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$file,[IO.Path]::GetFileName($file))}}finally{$zip.Dispose()}}`;
async function pack(job) {
  const place = await fs.mkdtemp(path.join(os.tmpdir(), 'wormdive-zip-')), file = path.join(place, 'job.json');
  try {
    await fs.writeFile(file, JSON.stringify(job));
    await new Promise((resolve, reject) => execFile(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ZIP, 'utf16le').toString('base64')], { windowsHide: true, timeout: 600_000, env: { ...process.env, WORMDIVE_JOB: file } }, (error) => error ? reject(new Error('The zip file could not be ' + (job.unzip ? 'opened' : 'made') + '.')) : resolve()));
  } finally { await fs.rm(place, { recursive: true, force: true }); }
}

class FileWork {
  // folder: name => path. pack: makes and opens zip files.
  constructor({ folder, pack: packer = pack }) { Object.assign(this, { folder, pack: packer }); }

  async list(from, kind) {
    const place = this.folder(from), entries = await fs.readdir(place, { withFileTypes: true });
    // Shortcuts and half-finished downloads stay where they are.
    const names = entries.filter((entry) => entry.isFile() && !entry.name.startsWith('.') && !/^desktop\.ini$|\.(?:lnk|url)$/i.test(entry.name) && !PARTIAL.test(entry.name) && fits(kind, entry.name)).map(({ name }) => name);
    if (!names.length) throw new Error('There are no ' + label(kind) + ' directly in the ' + from + ' folder.');
    if (names.length > LIMIT) throw new Error('That is more than ' + LIMIT + ' files.');
    return { place, names: names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) };
  }

  // ask(question) resolves to whether the user agrees.
  async do(work, ask) {
    const { act, kind = 'file', from } = work, called = (name) => name[0].toUpperCase() + name.slice(1);
    if (act === 'back') return this.back();
    if (act === 'unzip') {
      const { place, names } = await this.list(from, 'zip');
      const times = await Promise.all(names.map(async (name) => ({ name, time: (await fs.stat(path.join(place, name))).mtimeMs })));
      const { name } = times.sort((a, b) => b.time - a.time)[0], to = await free(place, path.parse(name).name);
      await this.pack({ unzip: path.join(place, name), to });
      return 'Unzipped “' + name + '” into the folder “' + path.basename(to) + '”.';
    }
    const { place, names } = await this.list(from, kind);
    const many = names.length === 1 ? 'one file' : names.length + ' ' + label(kind);
    if (act === 'zip') {
      const to = await free(place, (kind === 'file' ? called(from) : called(label(kind))) + '.zip');
      await this.pack({ files: names.map((name) => path.join(place, name)), to });
      return 'Zipped ' + many + ' into “' + path.basename(to) + '” in ' + called(from) + '.';
    }
    const named = work.folder ?? work.name;
    if (named && (safeName(named).directories.length || /[\\/]/.test(named))) throw new Error('Use a plain name.');
    const target = work.folder ? path.join(place, work.folder) : act === 'move' || act === 'copy' ? this.folder(work.to) : place;
    const where = work.folder ? 'a folder called “' + work.folder + '”' : act === 'move' || act === 'copy' ? called(work.to) : null;
    const question = act === 'sort' ? 'Sort ' + many + ' in ' + called(from) + ' into folders by ' + work.by + '?' : act === 'rename' ? 'Rename ' + many + ' in ' + called(from) + ' to “' + work.name + ' 1”, “' + work.name + ' 2”, and so on?' : called(act) + ' ' + many + ' from ' + called(from) + ' to ' + where + '?';
    if (names.length > 1 && !await ask(question)) throw Object.assign(new Error('The user declined this step. Do not retry it.'), { declined: true });
    const done = [], failed = [];
    for (const [index, name] of names.entries()) {
      const file = path.join(place, name);
      try {
        let folder = target, wanted = name;
        if (act === 'rename') wanted = work.name + ' ' + (index + 1) + path.extname(name);
        if (act === 'sort') {
          const time = (await fs.stat(file)).mtime;
          folder = path.join(place, work.by === 'type' ? GROUPS.find(([, group]) => fits(group, name))?.[0] ?? (runs(name) ? 'Programs and other files' : 'Other files') : work.by === 'year' ? String(time.getFullYear()) : time.getFullYear() + '-' + String(time.getMonth() + 1).padStart(2, '0'));
        }
        await fs.mkdir(folder, { recursive: true });
        if (path.join(folder, wanted) === file) continue;
        const to = await free(folder, wanted);
        await (act === 'copy' ? copy : move)(file, to);
        if (act !== 'copy') done.push([file, to]); else done.push(null);
      } catch { failed.push(name); }
    }
    if (act !== 'copy') this.last = done;
    if (!done.length && failed.length) throw new Error('None of the files could be changed. They may be open in another app.');
    const count = done.length === 1 ? 'one file' : done.length + ' ' + label(kind);
    return (act === 'sort' ? 'Sorted ' + count + ' in ' + called(from) + ' into folders by ' + work.by : act === 'rename' ? 'Renamed ' + count : (act === 'copy' ? 'Copied ' : 'Moved ') + count + ' to ' + where) + '.' +
      (failed.length ? ' ' + failed.length + ' could not be changed, such as “' + failed[0] + '”.' : '') + (act !== 'copy' ? ' Say “put the files back” to undo it.' : '');
  }

  // moved: the files of an earlier time. Without it, those of the last one.
  async back(moved = this.last) {
    if (!moved?.length) return 'There is no file move to undo.';
    let count = 0;
    const left = [];
    for (const [from, to] of [...moved].reverse()) {
      try { await move(to, from); count++; } catch { left.push([from, to]); }
    }
    if (moved === this.last) this.last = left.reverse();
    return 'Put ' + (count === 1 ? 'one file' : count + ' files') + ' back.' + (left.length ? ' ' + left.length + ' could not be put back, because they changed since or their old name is taken.' : '');
  }
}

module.exports = { FileWork, fileWork, PARTIAL };
