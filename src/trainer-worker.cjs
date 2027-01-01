// Trains in a thread of its own. TrainingThread in trainer.cjs speaks these messages, so the app rarely needs them itself.
//
// To the worker:
//   { id, work: 'create', options }           a new training, options as for new Trainer()
//   { id, work: 'resume', state }             goes on with what 'state' returned before
//   { id, work: 'imitate', samples, settings }  samples: [{ grid, move, start, good, lost }], settings: { epochs }
//   { id, work: 'remember', samples }        after 'resume': the person's play, to learn from it again beside its own play
//   { id, work: 'train', settings, whole }    settings: { rounds, steps, seconds, goal }, whole: the game plays whole rounds
//   { id, work: 'evaluate', settings, whole } settings: { rounds, net: 'best' or 'random' }
//   { id, work: 'model', settings }           the best version as a file, settings: { encoding }
//   { id, work: 'state' }                     everything needed to go on later. Also answered while training runs
//   { stop: id }                              ends that work early. It still answers with what it has
//   { answer: id, result } or { answer: id, error }  the reply to an ask
// From the worker:
//   { id, result } or { id, error }           the work is over
//   { id, progress }                          train: { round, steps, average, best, seconds }, imitate: { epoch, epochs, accuracy, balanced }
//   { id, ask: 'reset' }                      wants the first grid of a new round (Uint8Array)
//   { id, ask: 'step', about: move }          wants { grid, reward, done, score? } after the move
//   { id, ask: 'round', about: { net, base, explore, hold, steps } }  wants { grids, moves, over, won?, points?, score? } of a whole round,
//                                             before?: [{ grids, moves, points? }] of rounds that were interrupted before it,
//                                             grids one after another in one Uint8Array, one more than there are moves
const { parentPort } = require('node:worker_threads');
const { Trainer } = require('./trainer.cjs');

let trainer = null, busy = false;
const running = new Map(), asked = new Map();

function environmentFor(id, whole, signal) {
  const ask = (name, about) => new Promise((resolve, reject) => {
    if (signal.aborted && name !== 'step') return reject(new Error('Training was stopped.'));
    asked.set(id, { resolve, reject });
    parentPort.postMessage({ id, ask: name, about });
  });
  if (!whole) return { reset: () => ask('reset'), step: (move) => ask('step', move) };
  return { round: ({ net, signal: _, ...about }) => ask('round', { ...about, net: net.toFile() }) };
}

async function run({ id, work, options, state, samples, settings = {}, whole }) {
  if (work === 'create') { trainer = new Trainer(options); return true; }
  if (work === 'resume') { trainer = Trainer.fromState(state); return true; }
  if (!trainer) throw new Error('Start a training first.');
  if (work === 'model') return trainer.model(settings);
  if (work === 'state') return trainer.state();
  if (work === 'remember') { trainer.remember(samples); return true; }
  const stop = new AbortController(), signal = stop.signal;
  running.set(id, stop);
  const onProgress = (progress) => parentPort.postMessage({ id, progress });
  try {
    if (work === 'imitate') return await trainer.imitate(samples, { ...settings, signal, onProgress });
    if (work === 'train') return await trainer.train(environmentFor(id, whole, signal), { ...settings, signal, onProgress });
    if (work === 'evaluate') return await trainer.evaluate(environmentFor(id, whole, signal), { ...settings, signal });
    throw new Error('Unknown work for the trainer.');
  } finally { running.delete(id); }
}

parentPort.on('message', async (message) => {
  if (message.stop) { running.get(message.stop)?.abort(); return; }
  if (message.answer) {
    const waiting = asked.get(message.answer);
    asked.delete(message.answer);
    if (message.error !== undefined) waiting?.reject(new Error(message.error));
    else waiting?.resolve(message.result);
    return;
  }
  const { id, work } = message, alone = !['model', 'state'].includes(work);
  if (alone && busy) { parentPort.postMessage({ id, error: 'The trainer is still busy. Stop that first.' }); return; }
  if (alone) busy = true;
  try { parentPort.postMessage({ id, result: await run(message) }); }
  catch (error) { parentPort.postMessage({ id, error: error.message || 'Training failed.' }); }
  finally { if (alone) busy = false; }
});
