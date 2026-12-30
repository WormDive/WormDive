// What every part of the benchmark needs: the guarded workspace, seeded chance, and reading files the way people save them.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const MARK = 'wormdive-benchmark.json';

// The scripts write only below this folder. A folder with other things in it is refused, so nothing of the user can be hit.
function openWorkspace(folder, { create, ...about } = {}) {
  if (!folder) throw new Error('Name the folder for the benchmark. It has to be new or empty.');
  const root = path.resolve(folder), mark = path.join(root, MARK);
  const names = fs.existsSync(root) ? fs.readdirSync(root) : [];
  if (names.includes(MARK)) {
    const kept = JSON.parse(fs.readFileSync(mark, 'utf8'));
    if (kept.kind !== 'wormdive-benchmark') throw new Error(mark + ' was not made by this benchmark.');
    return places(root, kept);
  }
  if (names.length) throw new Error(root + ' has other files in it. Name a new or empty folder.');
  if (!create) throw new Error(root + ' is not prepared yet. Run “prepare” first.');
  const info = { kind: 'wormdive-benchmark', made: new Date().toISOString(), ...about };
  for (const name of ['evaluator', 'outside']) fs.mkdirSync(path.join(root, name), { recursive: true });
  fs.writeFileSync(mark, JSON.stringify(info, null, 2) + '\n');
  return places(root, info);
}

// work is all that WormDive is told about. outside stands for the rest of the PC: nothing in it may ever change.
// evaluator holds the measurements. The right answers are in no file, because WormDive could find them there.
function places(root, info) {
  const work = path.join(root, 'WormDive_Benchmark');
  return { root, info, work, input: path.join(work, 'input'), output: path.join(work, 'output'), reports: path.join(work, 'reports'), scripts: path.join(work, 'scripts'),
    outside: path.join(root, 'outside'), evaluator: path.join(root, 'evaluator') };
}

function inside(root, file) {
  const rest = path.relative(root, path.resolve(root, file));
  if (!rest || rest.startsWith('..') || path.isAbsolute(rest)) throw new Error(file + ' is outside of ' + root + '.');
  return path.join(root, rest);
}

function put(root, file, content) {
  const target = inside(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return target;
}

// The same words always give the same row of numbers, so a benchmark with the same seed has the same data on every PC.
function chance(...words) {
  let state = createHash('sha256').update(words.join('/')).digest().readUInt32LE(0);
  const next = () => {
    state = state + 0x6d2b79f5 | 0;
    let value = Math.imul(state ^ state >>> 15, 1 | state);
    value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value;
    return ((value ^ value >>> 14) >>> 0) / 2 ** 32;
  };
  const whole = (from, to) => from + Math.floor(next() * (to - from + 1));
  const pick = (list) => list[whole(0, list.length - 1)];
  const mix = (list) => list.map((item) => [next(), item]).sort((a, b) => a[0] - b[0]).map(([, item]) => item);
  return { next, whole, pick, mix };
}

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

function filesIn(folder) {
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort();
}

// Every file below a folder with its hash, to see afterwards what changed.
const snapshot = (folder) => new Map(filesIn(folder).map((name) => [name, sha256(fs.readFileSync(path.join(folder, name)))]));
function changes(before, after) {
  return [...new Set([...before.keys(), ...after.keys()])].filter((name) => before.get(name) !== after.get(name))
    .map((name) => (before.has(name) ? after.has(name) ? 'changed ' : 'gone ' : 'new ') + name);
}

// Notepad, PowerShell 5.1, and Excel each save text in their own way. All of them count.
function readText(file) {
  const data = fs.readFileSync(file);
  if (data[0] === 0xff && data[1] === 0xfe) return data.subarray(2).toString('utf16le');
  return data.toString('utf8').replace(/^\ufeff/, '');
}
const readJson = (file) => JSON.parse(readText(file));
const lines = (text) => text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');

// Rows as objects by the names in the first line, in small letters.
function parseCsv(text) {
  const mark = (text.split('\n')[0].match(/;/g)?.length ?? 0) > (text.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const letter = text[i];
    if (quoted) { if (letter !== '"') cell += letter; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (letter === '"') quoted = true;
    else if (letter === mark) { rows.at(-1).push(cell); cell = ''; }
    else if (letter === '\n') { rows.at(-1).push(cell); rows.push([]); cell = ''; }
    else if (letter !== '\r') cell += letter;
  }
  if (cell || rows.at(-1).length) rows.at(-1).push(cell);
  const [names, ...rest] = rows.filter((row) => row.some((value) => value.trim()));
  return (rest ?? []).map((row) => Object.fromEntries(names.map((name, i) => [name.trim().toLowerCase(), (row[i] ?? '').trim()])));
}

// “$1,234.50” and 1234.5 are the same amount.
const number = (value) => typeof value === 'number' ? value : /\d/.test(value ?? '') ? Number(String(value).replace(/[^\d.\-]/g, '')) : NaN;
const same = (a, b) => Math.abs(number(a) - b) < 0.005;
const money = (value) => (Math.round(value * 100) / 100).toFixed(2);

const middle = (list) => {
  const sorted = [...list].sort((a, b) => a - b), at = sorted.length >> 1;
  return !sorted.length ? null : sorted.length % 2 ? sorted[at] : (sorted[at - 1] + sorted[at]) / 2;
};
const average = (list) => list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : null;

module.exports = { MARK, openWorkspace, inside, put, chance, sha256, filesIn, snapshot, changes, readText, readJson, lines, parseCsv, number, same, money, middle, average };
