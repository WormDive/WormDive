const { parentPort, workerData } = require('node:worker_threads');
const { join } = require('node:path');
const { OfflineRecognizer, Vad } = require('sherpa-onnx-node');
const { SAMPLE_RATE, MAX_SECONDS } = require('./voice-input.cjs');

const windowSize = 512;
// Longer speech is recognized in pieces, so that it stays quick and exact.
const LONGEST = 27;
const file = (name) => join(workerData.modelDir, name);
const vad = new Vad({
  sampleRate: SAMPLE_RATE,
  numThreads: 1,
  provider: 'cpu',
  sileroVad: {
    model: file('silero_vad.onnx'), threshold: 0.46, windowSize,
    minSpeechDuration: 0.24, minSilenceDuration: 0.30, maxSpeechDuration: LONGEST - 2,
  },
}, MAX_SECONDS + 2);
let recognizer;
// How sure the model is on average, as a logarithm. Words of a language it does not know come out far below this.
const SURE = -0.3;
// A word or two say little about that.
const ENOUGH = 1.5 * SAMPLE_RATE;

// Speech after a longer pause can be by someone else, in another language.
const PAUSE = 0.5 * SAMPLE_RATE;

// apart: also gives each stretch of speech by itself, as { text, sure, first, last }.
function decode(audio, apart) {
  const samples = new Float32Array(audio);
  for (let i = 0; i < samples.length; i++)
    samples[i] = Math.max(-1, Math.min(1, Number.isFinite(samples[i]) ? samples[i] : 0));

  vad.reset();
  for (let i = 0; i < samples.length; i += windowSize) vad.acceptWaveform(samples.subarray(i, i + windowSize));
  vad.flush();

  // Longer speech is cut where the speaker paused, never inside a word if that can be helped.
  const pieces = [];
  while (!vad.isEmpty()) {
    const { start, samples: { length } } = vad.front(false), end = start + length, piece = pieces.at(-1);
    if (piece && end - piece.first <= LONGEST * SAMPLE_RATE && !(apart && start - piece.last > PAUSE)) piece.last = end;
    else pieces.push({ first: start, last: end });
    vad.pop();
  }
  const parts = pieces.map(({ first, last }) => {
    const { text, chances } = recognize(samples, first, last);
    return { text, first, last, sure: last - first < ENOUGH || (chances.length > 0 && chances.reduce((sum, chance) => sum + chance, 0) / chances.length >= SURE) };
  });
  return { text: parts.map(({ text }) => text).filter(Boolean).join(' '), ...(apart && { parts }) };
}

// Loading takes a second or more, so it can happen before the first words are over.
const load = () => recognizer ??= new OfflineRecognizer(workerData.languages ? {
  featConfig: { sampleRate: SAMPLE_RATE, featureDim: 128 },
  modelConfig: {
    qwen3Asr: {
      convFrontend: join(workerData.languages, 'conv_frontend.onnx'), encoder: join(workerData.languages, 'encoder.int8.onnx'), decoder: join(workerData.languages, 'decoder.int8.onnx'),
      tokenizer: join(workerData.languages, 'tokenizer'), maxTotalLen: 1024, maxNewTokens: 400, temperature: 1e-6, topP: 0.8, seed: 42, hotwords: '',
    },
    tokens: '', numThreads: 4, provider: 'cpu',
  },
} : {
  featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
  modelConfig: {
    transducer: { encoder: file('encoder.int8.onnx'), decoder: file('decoder.int8.onnx'), joiner: file('joiner.int8.onnx') },
    tokens: file('tokens.txt'), modelType: 'nemo_transducer', numThreads: 4, provider: 'cpu',
  },
});

function recognize(samples, first, last) {
  load();
  const margin = SAMPLE_RATE / 4;
  const speech = samples.subarray(Math.max(0, first - margin), Math.min(samples.length, last + margin));
  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples: speech, sampleRate: SAMPLE_RATE });
  recognizer.decode(stream);
  const { text, ys_log_probs: chances } = recognizer.getResult(stream);
  return { text: text?.trim() ?? '', chances: chances ?? [] };
}

parentPort.on('message', ({ id, audio, apart }) => {
  if (!audio) { try { load(); } catch { /* The first request reports it. */ } return; }
  try { parentPort.postMessage({ id, ...decode(audio, apart) }); }
  catch (error) { parentPort.postMessage({ id, error: error.message }); }
});

