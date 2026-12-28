const { parentPort, workerData } = require('node:worker_threads');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { OfflineTts } = require('sherpa-onnx-node');
const { pronounce } = require('./pronounce.cjs');

const file = (name) => join(workerData.modelDir, name);
const list = new Map();
for (const line of readFileSync(file('lexicon.txt'), 'utf8').split('\n')) {
  const [word, ...sounds] = line.trim().split(/\s+/);
  if (word && !list.has(word)) list.set(word, sounds.join(''));
}
// The word list writes some sounds with one letter. This voice was trained on the longer spelling.
const SPELLING = { A: 'eɪ', I: 'aɪ', O: 'oʊ', W: 'aʊ', Y: 'ɔɪ', 'ʤ': 'dʒ', 'ʧ': 'tʃ', 'ᵊ': 'ə' };
const spell = (sound) => sound.replace(/[AIOWYʤʧᵊ]/g, (letter) => SPELLING[letter])
  .replace(/ɜɹ/g, 'ɜː').replace(/əɹ/g, 'ɚ').replace(/([ˈˌ][^ˈˌ\s]*?)(i|u|ɑ|ɔ(?!ɪ))(?!ː)/g, '$1$2ː');
const known = new Set([...readFileSync(file('tokens.txt'), 'utf8')]);
const voice = new OfflineTts({
  model: {
    kokoro: { model: file('model.onnx'), voices: file('voices.bin'), tokens: file('tokens.txt'), lexicon: file('lexicon.txt') },
    numThreads: 4, provider: 'cpu',
  },
  maxNumSentences: 1,
});

parentPort.on('message', ({ id, text, speaker, speed }) => {
  try {
    const sound = [...spell(pronounce(text, (word) => list.get(word)))].filter((letter) => known.has(letter));
    if (!sound.length) { parentPort.postMessage({ id, samples: new Float32Array(0), rate: voice.sampleRate }); return; }
    const { samples, sampleRate } = voice.generate({
      text: '', sid: speaker, speed, enableExternalBuffer: false,
      generationConfig: { sid: speaker, speed, phonemeCodepoints: [sound.map((letter) => letter.codePointAt(0))] },
    });
    parentPort.postMessage({ id, samples, rate: sampleRate }, [samples.buffer]);
  } catch (error) { parentPort.postMessage({ id, error: error.message }); }
});
