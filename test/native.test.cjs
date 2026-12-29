const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { once } = require('node:events');
const childProcess = require('node:child_process');

// A stand-in for the helper: it writes down what it gets and stops when it is asked to.
const SCRIPT = `
const fs = require('fs'), [,, log, mode, ...args] = process.argv;
fs.appendFileSync(log, JSON.stringify({ args: args.slice(1) }) + '\\n');
if (mode === 'broken') process.exit(1);
console.log(JSON.stringify({ event: 'ready' }));
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  fs.appendFileSync(log, line + '\\n');
  const { id, method } = JSON.parse(line);
  if (method === 'crash') process.exit(1);
  if (id) console.log(JSON.stringify({ id, result: method }));
}).on('close', () => process.exit(0));`;

function helper(t, mode = 'fine') {
  const folder = mkdtempSync(join(tmpdir(), 'wormdive-native-')), script = join(folder, 'helper.js'), log = join(folder, 'log');
  writeFileSync(script, SCRIPT);
  writeFileSync(log, '');
  const real = childProcess.spawn;
  childProcess.spawn = (_file, args, options) => real(process.execPath, [script, log, mode, ...args], options);
  delete require.cache[require.resolve('../src/native.cjs')];
  const { NativeDesktop } = require('../src/native.cjs');
  childProcess.spawn = real;
  const native = new NativeDesktop('helper'), problems = [];
  native.on('unavailable', (error) => problems.push(error.message));
  t.after(async () => { native.close(); await new Promise((done) => setTimeout(done, 100)); rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); });
  return { native, problems, lines: () => readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) };
}

test('a helper that stops is started again and knows the keys and the task', async (t) => {
  const { native, problems, lines } = helper(t);
  await once(native, 'ready');
  await native.request('bind', { bindings: ['F8'] });
  native.arm(7, true, true, true);
  const restored = once(native, 'restored');
  const lost = native.request('crash'), beside = native.request('crash');
  await assert.rejects(lost, (error) => error.restarted && /Look before you go on/.test(error.message));
  await assert.rejects(beside, /starts again/);
  assert.equal(await native.request('displays'), 'displays', 'A request made meanwhile waits');
  await restored;
  const all = lines(), second = all.slice(all.findLastIndex(({ args }) => args));
  assert.deepEqual(second[0].args, ['again']);
  assert.deepEqual(second.slice(1).map(({ method }) => method), ['bind', 'arm', 'displays']);
  assert.deepEqual(second[1].bindings, ['F8']);
  assert.deepEqual([second[2].generation, second[2].enabled, second[2].asked], [7, true, false]);
  assert.equal(all.filter(({ method }) => method === 'crash').length, 1, 'Nothing that was running is repeated');
  assert.deepEqual(problems, []);
});

test('closing is no problem, and nothing starts again', async (t) => {
  const { native, problems, lines } = helper(t);
  await once(native, 'ready');
  const ended = once(native.child, 'exit');
  native.close();
  await ended;
  await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual(problems, []);
  assert.equal(lines().filter(({ args }) => args).length, 1);
  await assert.rejects(native.request('displays'), /helper stopped/);
});

test('a helper that keeps stopping is given up on after a few tries', async (t) => {
  const { native, problems, lines } = helper(t, 'broken');
  await once(native, 'unavailable');
  assert.deepEqual(problems, ['The Windows desktop helper stopped.']);
  assert.equal(lines().length, 4);
  await assert.rejects(native.request('displays'), /helper stopped/);
});
