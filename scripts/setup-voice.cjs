const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { mkdir, rename, rm, stat } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const modelDir = resolve(__dirname, '..', 'build', 'voice-model');
const parakeet = 'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-ultra-int8/resolve/4b0343cafa24552cee726dedd0c36d7aaf97d87d/';
const silero = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx';
const files = [
  { name: 'encoder.int8.onnx', size: 653312951, hash: '11c856ea0e80397aeff33bdb14ff80e7adf67d331da1797626a9c57b16aa1250' },
  { name: 'decoder.int8.onnx', size: 11845274, hash: '1fab98fe6c12aded87d2da66272cc9e148d0a0044ce3850a12fe56302ec4a922' },
  { name: 'joiner.int8.onnx', size: 6355277, hash: '8a71aaccfdba3d451775507a889afd2257d2e754463fd81095a8c8f290f924c2' },
  { name: 'tokens.txt', size: 93939, hash: 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d' },
  { name: 'silero_vad.onnx', url: silero, size: 643854, hash: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6' },
  // Tells the voices in a meeting apart.
  { name: 'voices.onnx', url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx', size: 28281165, hash: '53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b' },
  { name: 'PARAKEET-LICENSE.txt', url: 'https://creativecommons.org/licenses/by/4.0/legalcode.txt' },
  { name: 'SILERO-LICENSE.txt', url: 'https://raw.githubusercontent.com/snakers4/silero-vad/v4.0/LICENSE' },
];

async function verified(file, path) {
  const info = await stat(path).catch(() => null);
  if (!info?.isFile() || (file.size && info.size !== file.size)) return false;
  if (!file.size) return info.size > 500 && info.size < 20_000;
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest('hex') === file.hash;
}

async function download(file, folder = modelDir) {
  const destination = join(folder, file.name);
  if (await verified(file, destination)) return;
  const temporary = destination + '.part';
  try {
    const response = await fetch(file.url ?? parakeet + file.name, { signal: AbortSignal.timeout(60 * 60_000) });
    if (!response.ok || !response.body) throw new Error('HTTP ' + response.status);
    let count = 0;
    const limit = file.size ?? 20_000;
    await pipeline(Readable.fromWeb(response.body), new Transform({
      transform(chunk, _encoding, callback) {
        count += chunk.length;
        callback(count > limit ? new Error('Received more data than expected.') : null, chunk);
      },
    }), createWriteStream(temporary));
    if (!await verified(file, temporary)) throw new Error('The downloaded data failed verification.');
    await rename(temporary, destination);
    console.log('Prepared ' + file.name);
  } catch (error) {
    await rm(temporary, { force: true });
    throw new Error(file.name + ': ' + error.message, { cause: error });
  }
}

// The reply voice comes as one archive, plus the word list that tells it how words sound.
const replyDir = resolve(__dirname, '..', 'build', 'reply-voice');
const archive = {
  name: 'kokoro-en-v0_19.tar.bz2', url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-en-v0_19.tar.bz2',
  size: 319625534, hash: '912804855a04745fa77a30be545b3f9a5d15c4d66db00b88cbcd4921df605ac7',
};
const wordList = {
  name: 'lexicon.txt', url: 'https://huggingface.co/csukuangfj/kokoro-multi-lang-v1_0/resolve/8da34122463e59320677a45b8b86ff182ba07c82/lexicon-us-en.txt',
  size: 5956885, hash: '7daaab53a181be9885b853a8582bf1838186317e5dadacbcef9c426d6fa0da14',
};

async function replyVoice() {
  await mkdir(replyDir, { recursive: true });
  await download(wordList, replyDir);
  const sizes = { 'model.onnx': 345555491, 'voices.bin': 5755904, 'tokens.txt': 1078 };
  const ready = await Promise.all(Object.entries(sizes).map(([name, size]) => stat(join(replyDir, name)).then((info) => info.size === size, () => false)));
  if (ready.every(Boolean)) return;
  await download(archive, replyDir);
  const unpacked = spawnSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xjf', join(replyDir, archive.name), '-C', replyDir], { stdio: 'inherit' });
  if (unpacked.status !== 0) throw new Error('The reply voice could not be unpacked.');
  const folder = join(replyDir, 'kokoro-en-v0_19');
  for (const name of Object.keys(sizes)) await rename(join(folder, name), join(replyDir, name));
  await rename(join(folder, 'LICENSE'), join(replyDir, 'KOKORO-LICENSE.txt'));
  await rm(folder, { recursive: true, force: true });
  await rm(join(replyDir, archive.name), { force: true });
  console.log('Prepared the reply voice');
}

(async () => {
  await mkdir(modelDir, { recursive: true });
  // The speech model of earlier versions would only make the app larger.
  for (const name of ['small.en-encoder.int8.onnx', 'small.en-decoder.int8.onnx', 'small.en-tokens.txt', 'WHISPER-LICENSE.txt']) await rm(join(modelDir, name), { force: true });
  const results = await Promise.allSettled([...files.map((file) => download(file)), replyVoice()]);
  const errors = results.flatMap((result) => result.status === 'rejected' ? [result.reason.message] : []);
  if (errors.length) throw new Error(errors.join('\n'));
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
