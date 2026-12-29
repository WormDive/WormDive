// Tells, while someone talks, whether the newest sound is a voice. It has its own thread, so writing down words never delays it.
const { parentPort, workerData } = require('node:worker_threads');
const { join } = require('node:path');
const { Vad } = require('sherpa-onnx-node');
const { SAMPLE_RATE } = require('./voice-input.cjs');

// One for each thing that listens, because a meeting and hands-free can run at the same time.
const detectors = new Map();
const create = () => new Vad({
  sampleRate: SAMPLE_RATE, numThreads: 1, provider: 'cpu',
  sileroVad: {
    model: join(workerData.modelDir, 'silero_vad.onnx'), threshold: 0.5, windowSize: 512,
    minSpeechDuration: 0.1, minSilenceDuration: 0.1, maxSpeechDuration: 60,
  },
}, 62);

parentPort.on('message', ({ id, channel, audio, fresh }) => {
  try {
    if (!detectors.has(channel)) detectors.set(channel, create());
    const vad = detectors.get(channel);
    if (fresh) vad.reset();
    const samples = new Float32Array(audio);
    for (let i = 0; i < samples.length; i++) if (!Number.isFinite(samples[i])) samples[i] = 0;
    vad.acceptWaveform(samples);
    // Only the answer counts here. The words are cut out elsewhere.
    while (!vad.isEmpty()) vad.pop();
    parentPort.postMessage({ id, voice: vad.isDetected() });
  } catch (error) { parentPort.postMessage({ id, error: error.message }); }
});
