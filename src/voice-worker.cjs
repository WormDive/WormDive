const { parentPort, workerData } = require('node:worker_threads');
const { join } = require('node:path');
const { OfflineRecognizer, Vad } = require('sherpa-onnx-node');
const { SAMPLE_RATE, MAX_SECONDS } = require('./voice-input.cjs');

const windowSize = 512;
const file = (name) => join(workerData.modelDir, name);
const vad = new Vad({
  sampleRate: SAMPLE_RATE,
  numThreads: 1,
  provider: 'cpu',
  sileroVad: {
    model: file('silero_vad.onnx'), threshold: 0.46, windowSize,
    minSpeechDuration: 0.24, minSilenceDuration: 0.30, maxSpeechDuration: MAX_SECONDS,
  },
}, MAX_SECONDS + 2);
let recognizer;

function decode(audio) {
  const samples = new Float32Array(audio);
  for (let i = 0; i < samples.length; i++)
    samples[i] = Math.max(-1, Math.min(1, Number.isFinite(samples[i]) ? samples[i] : 0));

  vad.reset();
  for (let i = 0; i < samples.length; i += windowSize) vad.acceptWaveform(samples.subarray(i, i + windowSize));
  vad.flush();

  let first = samples.length;
  let last = 0;
  while (!vad.isEmpty()) {
    const segment = vad.front(false);
    first = Math.min(first, segment.start);
    last = Math.max(last, segment.start + segment.samples.length);
    vad.pop();
  }
  if (last <= first) return '';

  recognizer ??= new OfflineRecognizer({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      whisper: {
        encoder: file('small.en-encoder.int8.onnx'),
        decoder: file('small.en-decoder.int8.onnx'),
        language: 'en', task: 'transcribe',
      },
      tokens: file('small.en-tokens.txt'), numThreads: 4, provider: 'cpu',
    },
  });
  const margin = SAMPLE_RATE / 4;
  const speech = samples.subarray(Math.max(0, first - margin), Math.min(samples.length, last + margin));
  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples: speech, sampleRate: SAMPLE_RATE });
  recognizer.decode(stream);
  return recognizer.getResult(stream).text?.trim() ?? '';
}

parentPort.on('message', ({ id, audio }) => {
  try { parentPort.postMessage({ id, text: decode(audio) }); }
  catch (error) { parentPort.postMessage({ id, error: error.message }); }
});

