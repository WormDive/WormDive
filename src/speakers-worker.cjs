const { parentPort, workerData } = require('node:worker_threads');
const { SpeakerEmbeddingExtractor } = require('sherpa-onnx-node');

const extractor = new SpeakerEmbeddingExtractor({ model: workerData.model, numThreads: 2, provider: 'cpu' });

parentPort.on('message', ({ id, audio, rate }) => {
  try {
    const stream = extractor.createStream();
    stream.acceptWaveform({ samples: audio, sampleRate: rate });
    stream.inputFinished();
    // Electron does not allow native memory to be shared, so the print is copied.
    const print = extractor.isReady(stream) ? extractor.compute(stream, false) : null;
    parentPort.postMessage({ id, print });
  } catch (error) { parentPort.postMessage({ id, error: error.message }); }
});
