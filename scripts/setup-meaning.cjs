// Prepares what WormDive needs to understand requests by their meaning: a list of words with what they are related to, and
// numbers trained on training/requests.json. The training always gives the same result and takes a few seconds.
const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { WordSense, shrink } = require('../src/word-sense.cjs');
const { features, likely, SIZE } = require('../src/meaning.cjs');

const folder = resolve(__dirname, '..', 'build', 'meaning'), examples = resolve(__dirname, '..', 'training', 'requests.json'), work = resolve(__dirname, '..', 'training', 'tool-groups.json');
const source = 'https://huggingface.co/minishlab/potion-base-8M/resolve/bf8b056651a2c21b8d2565580b8569da283cab23/';
const files = {
  numbers: { name: 'model.safetensors', size: 30236760, hash: 'f65d0f325faadc1e121c319e2faa41170d3fa07d8c89abd48ca5358d9a223de2' },
  words: { name: 'vocab.txt', size: 219690, hash: '1394523a67ddd404a825428018c0582a6998bcfa044ecbcbf1f4d71adb94c61c' },
};
const ROUNDS = 40, STEP = 0.5;

const put = (name, data) => { writeFileSync(join(folder, name + '.part'), data); renameSync(join(folder, name + '.part'), join(folder, name)); };

async function fetchFile({ name, size, hash }) {
  const response = await fetch(source + name, { signal: AbortSignal.timeout(20 * 60_000) });
  if (!response.ok) throw new Error(name + ': HTTP ' + response.status);
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length !== size || createHash('sha256').update(data).digest('hex') !== hash) throw new Error(name + ': The downloaded data failed verification.');
  return data;
}

async function prepareWords() {
  if (existsSync(join(folder, 'words.bin')) && existsSync(join(folder, 'words.txt'))) return;
  const [numbers, words] = await Promise.all([fetchFile(files.numbers), fetchFile(files.words)]);
  const from = 8 + Number(numbers.readBigUInt64LE(0)), floats = new Float32Array(numbers.buffer.slice(numbers.byteOffset + from, numbers.byteOffset + numbers.length));
  put('words.txt', words);
  put('words.bin', shrink(floats, floats.length / 256));
}

function train(sense, { deeds, other }) {
  const data = [...other.map((text) => [0, text]), ...deeds.flatMap((deed, i) => [deed.do, ...deed.like].map((text) => [i + 1, text]))]
    .map(([deed, text]) => ({ deed, found: features(sense, text.replaceAll('{app}', 'the app')) }));
  const count = deeds.length + 1, numbers = new Float32Array(count * SIZE), starts = new Float64Array(count);
  let seed = 7;
  const chance = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let round = 0; round < ROUNDS; round++) {
    for (let i = data.length - 1; i > 0; i--) { const j = Math.floor(chance() * (i + 1)); [data[i], data[j]] = [data[j], data[i]]; }
    const step = STEP * (1 - round / ROUNDS);
    for (const { deed, found } of data) {
      const chances = likely(found, numbers, starts);
      for (let i = 0; i < count; i++) {
        const off = chances[i] - (i === deed ? 1 : 0), at = i * SIZE;
        if (Math.abs(off) < 1e-4) continue;
        starts[i] -= step * off * 0.1;
        for (let k = 0; k < 256; k++) numbers[at + k] -= step * (off * 3 * found.of[k] + 1e-5 * numbers[at + k]);
        for (const pair of found.pairs) numbers[at + 256 + pair] -= step * off * found.weight;
      }
    }
  }
  const small = Buffer.alloc(numbers.length), sizes = [];
  for (let i = 0; i < count; i++) {
    const row = numbers.subarray(i * SIZE, (i + 1) * SIZE), size = row.reduce((most, value) => Math.max(most, Math.abs(value)), 1e-9) / 127;
    sizes.push(size);
    row.forEach((value, k) => small.writeInt8(Math.round(value / size), i * SIZE + k));
  }
  return { numbers: small, about: { deeds: deeds.map(({ like, ...deed }) => deed), starts: [...starts], sizes } };
}

// Which kind of work a request needs, for the tools that go along with it. Nearly all requests that WormDive does by itself need none.
// deeds: those that do, by the kind of work, and under unclear those that say nothing about it.
function groupsFrom({ deeds: own, none, ...kinds }, deeds) {
  const said = (list) => deeds.filter((deed) => list.includes(deed.do)).flatMap((deed) => [deed.do, ...deed.like]), named = Object.values(own).flat();
  for (const name of named) if (!deeds.some((deed) => deed.do === name)) throw new Error('There is no deed “' + name + '”.');
  // One in four of them is enough, or they would drown the others.
  return { deeds: Object.entries(kinds).map(([kind, [first, ...like]]) => ({ do: first, kind, like: [...like, ...said(own[kind] ?? []).filter((_, i) => i % 4 === 0)] })),
    other: [...none, ...said(deeds.map((deed) => deed.do).filter((name) => !named.includes(name)))] };
}

async function prepare() {
  mkdirSync(folder, { recursive: true });
  await prepareWords();
  const text = readFileSync(examples, 'utf8'), groups = readFileSync(work, 'utf8'), made = createHash('sha256').update(text).update(groups).update(readFileSync(__filename)).update(readFileSync(join(__dirname, '..', 'src', 'meaning.cjs'))).digest('hex');
  try { if (JSON.parse(readFileSync(join(folder, 'deeds.json'), 'utf8')).made === made && existsSync(join(folder, 'deeds.bin')) && existsSync(join(folder, 'groups.bin')) && existsSync(join(folder, 'groups.json'))) return; } catch { /* Not trained yet. */ }
  const sense = new WordSense(folder), { numbers, about } = train(sense, JSON.parse(text)), kinds = train(sense, groupsFrom(JSON.parse(groups), JSON.parse(text).deeds));
  put('groups.bin', kinds.numbers);
  put('groups.json', JSON.stringify({ kinds: kinds.about.deeds.map(({ kind }) => kind), starts: kinds.about.starts, sizes: kinds.about.sizes }));
  put('deeds.bin', numbers);
  put('deeds.json', JSON.stringify({ made, ...about }));
  console.log('Prepared the meaning of requests');
}

if (require.main === module) prepare().catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { prepare, train, groupsFrom };
