// The hidden page that recognizes objects. It exists only while something is being recognized. The vision model runs on the graphics card, or on the processor where that is not possible.
import * as ort from '../../node_modules/onnxruntime-web/dist/ort.webgpu.bundle.min.mjs';

const { describe, example, learn, find, sizeFor, DEEP } = window.wormdiveSense, api = window.wormdive;
const MEAN = [0.485, 0.456, 0.406], SPREAD = [0.229, 0.224, 0.225];
let session, known = [], busy = Promise.resolve();

async function start({ model, wasm }) {
  ort.env.logLevel = 'error';
  ort.env.wasm.wasmBinary = wasm;
  ort.env.wasm.numThreads = 1;
  const open = (provider) => ort.InferenceSession.create(model, { executionProviders: [provider] });
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  session = adapter ? await open('webgpu').catch(() => open('wasm')) : await open('wasm');
  return true;
}

// pixels: red, green, and blue for each point.
async function look(pixels, width, height) {
  const count = width * height, input = new Float32Array(count * 3);
  for (let color = 0; color < 3; color++) for (let i = 0; i < count; i++) input[color * count + i] = (pixels[i * 3 + color] / 255 - MEAN[color]) / SPREAD[color];
  const tensor = new ort.Tensor('float32', input, [1, 3, height, width]), result = await session.run({ pixel_values: tensor }), output = result[session.outputNames[0]];
  // The first row is about the whole picture.
  const deep = (await output.getData()).slice(DEEP);
  output.dispose();
  tensor.dispose();
  return describe({ pixels, width, height, deep });
}

const canvasOf = (width, height) => { const canvas = new OffscreenCanvas(width, height), context = canvas.getContext('2d', { willReadFrequently: true }); context.imageSmoothingQuality = 'high'; return [canvas, context]; };

// A part of a picture, looked at with about as many squares as asked.
async function lookAt(picture, left, top, wide, high, squares) {
  const { width, height } = sizeFor(wide, high, squares), [, context] = canvasOf(width, height);
  context.drawImage(picture, left, top, wide, high, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height), pixels = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) for (let color = 0; color < 3; color++) pixels[i * 3 + color] = data[i * 4 + color];
  return look(pixels, width, height);
}

async function learnFrom({ image, area, boxes, wrong, squares }) {
  const picture = await createImageBitmap(new Blob([image])), left = area.left * picture.width, top = area.top * picture.height, wide = (area.right - area.left) * picture.width, high = (area.bottom - area.top) * picture.height;
  const made = example(await lookAt(picture, left, top, wide, high, squares), boxes, wrong);
  let small = null;
  if (boxes.length) {
    const [box] = boxes, boxWide = (box.right - box.left) * wide, boxHigh = (box.bottom - box.top) * high, less = 72 / Math.max(boxWide, boxHigh);
    const [canvas, draw] = canvasOf(Math.max(1, Math.round(boxWide * less)), Math.max(1, Math.round(boxHigh * less)));
    draw.drawImage(picture, left + box.left * wide, top + box.top * high, boxWide, boxHigh, 0, 0, canvas.width, canvas.height);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
    small = 'data:image/png;base64,' + btoa(String.fromCharCode(...bytes));
  }
  return { example: made, picture: small };
}

const work = {
  start,
  example: learnFrom,
  use({ objects }) { known = objects.map(({ name, examples }) => learn(name, examples)); },
  // The whole picture of a window, for the watcher. It needs only what is there, not where.
  async spot({ image, squares }) {
    const picture = await createImageBitmap(new Blob([image])), began = performance.now();
    const things = find(await lookAt(picture, 0, 0, picture.width, picture.height, squares), known);
    picture.close();
    return { things, took: performance.now() - began };
  },
  // The screen comes as blue, green, and red.
  async find({ data, width, height, names }) {
    const began = performance.now(), pixels = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i += 3) { pixels[i] = data[i + 2]; pixels[i + 1] = data[i + 1]; pixels[i + 2] = data[i]; }
    const things = find(await look(pixels, width, height), known, names);
    return { things, took: performance.now() - began };
  },
};

api.on('objects', ({ id, what, value }) => {
  busy = busy.then(async () => {
    try { await api.call('objects-done', { id, value: await work[what](value) }); } catch (error) { await api.call('objects-done', { id, error: String(error?.message ?? error).slice(0, 500) }); }
  });
});
api.call('objects-done', { id: 0, value: true });
