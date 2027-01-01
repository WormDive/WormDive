const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { Perception, ForegroundBudget } = require('../src/perception.cjs');
const { Controller } = require('../src/controller.cjs');

test('native play keeps a regular cadence and recovers after an overloaded frame without a burst of input', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'wormdive-pace-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const executable = path.join(folder, 'pace.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/out:' + executable, path.join(__dirname, '..', 'native', 'FramePace.cs'), path.join(__dirname, 'fixtures', 'frame-pace.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const result = spawnSync(executable, { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('the preview backs off on a still or costly screen and recovers on movement', () => {
  const seen = new Perception();
  assert.equal(seen.delay(false), 100);
  for (let i = 0; i < 10; i++) seen.sampled(false, 5);
  assert.equal(seen.delay(false), 500);
  seen.sampled(true, 5);
  assert.equal(seen.delay(false), 100);
  seen.sampled(true, 10000);
  assert.equal(seen.delay(false), 1000);
  assert.equal(seen.delay(true), 3000);
  seen.reset();
  assert.equal(seen.delay(true), 1500);
});

test('background learning backs off on measured foreground pressure and recovers gradually', () => {
  const budget = new ForegroundBudget(), good = { ticks: 120, late: 0, milliseconds: 2 };
  assert.deepEqual([budget.batch, budget.wait], [4, 0]);
  budget.observe({ ticks: 120, late: 8, milliseconds: 2 }, 60);
  assert.deepEqual([budget.batch, budget.wait], [1, 12]);
  budget.observe(good, 60);
  assert.equal(budget.batch, 1);
  budget.observe(good, 60);
  assert.equal(budget.batch, 2);
  budget.observe({ ...good, ticks: 0 }, 60);
  assert.equal(budget.batch, 2);
  budget.observe(good, 60); budget.observe(good, 60);
  assert.equal(budget.batch, 4);
  budget.observe({ ...good, milliseconds: 8 }, 120);
  assert.equal(budget.batch, 1);
});

function desktop() {
  const native = new EventEmitter(), pending = [];
  native.request = (name, request) => { assert.equal(name, 'capture'); return new Promise((resolve) => pending.push({ request, resolve })); };
  const controller = new Controller(native, {});
  controller.display = 'display';
  controller.preview = true;
  return { controller, pending };
}

test('fresh looks use only the right stamp and scope; outdated or changed-focus reads cannot replace them', async () => {
  const { controller, pending } = desktop();
  const frames = [];
  controller.on('frame', (picture) => frames.push(picture));
  const read = async (result) => { const capture = controller.capture(); pending.shift().resolve(result); await capture; };
  await read({ stamp: '1', data: 'first' });
  const first = controller.latest;
  const same = controller.capture();
  assert.equal(pending[0].request.known, '1');
  pending.shift().resolve({ stamp: '1', data: null });
  await same;
  assert.equal(controller.latest.data, 'first');
  assert.ok(controller.latest.number > first.number);
  const valid = controller.latest;
  await read({ stamp: 'other', data: null });
  await read({ stamp: '2', data: 'wrong window', foregroundChanged: true });
  assert.equal(controller.latest, valid);
  const old = controller.capture(), newer = controller.capture(), a = pending.shift(), b = pending.shift();
  b.resolve({ stamp: '3', data: 'new' }); await newer;
  a.resolve({ stamp: '2', data: 'old' }); await old;
  assert.equal(controller.latest.data, 'new');
  const previous = controller.capture(); controller.display = 'another';
  pending.shift().resolve({ stamp: '4', data: 'previous display' }); await previous;
  assert.equal(controller.latest.data, 'new');
  assert.deepEqual(frames, ['first', 'new']);
});

test('local real-time work can share the preview budget and invalidates control when the display changes', () => {
  const { controller } = desktop();
  const armed = [];
  controller.native.arm = (...args) => armed.push(args);
  const session = controller.session = { mode: 'control', generation: 0, frame: { id: 'before' } };
  const releaseOne = controller.reserveRealtime(session), releaseTwo = controller.reserveRealtime(session);
  assert.equal(session.realtime, 2);
  controller.layoutChanged(session);
  assert.equal(session.frame, null);
  assert.equal(session.generation, 1);
  assert.equal(armed.length, 1);
  releaseOne(); releaseOne();
  assert.equal(session.realtime, 1);
  controller.session = { mode: 'control' };
  releaseTwo();
  assert.equal(session.realtime, 0);
  assert.equal(controller.session.realtime, undefined);
});
