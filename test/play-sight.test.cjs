const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { describe } = test;
const { setTimeout: delay } = require('node:timers/promises');
const { Controller } = require('../src/controller.cjs');
const { GameSetups } = require('../src/game-setups.cjs');
const { PlayLearning } = require('../src/play-learning.cjs');

const root = path.resolve(__dirname, '..');
const folderFor = (t) => { const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-sight-')); t.after(() => rmSync(folder, { recursive: true, force: true })); return folder; };
const view = { x: -0.4, y: -0.4, lag: 30, wide: 1.2, width: 1600, height: 900 }, looks = [[3, 0, ...Array(31).fill(0.1)]];

// One start of the app. go: a round that ends with what it found out, and what it was sent when it began.
function start(folder, title = 'Shooter', on = () => true) {
  const area = { x: 0, y: 0, width: 1001, height: 1001 }, sent = [], state = { seconds: 40, looksPerSecond: 60, targetSeenPercent: 90, sinceTargetSeconds: 0, shots: 30, hits: 28, onTargetPercent: 80 };
  let over, learned;
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
    if (method === 'playFor') { sent.push(fields); return new Promise((resolve) => { over = resolve; }); }
    if (method === 'quit') { over({ ended: fields.why, played: { ...state, learned } }); return true; }
    if (method === 'findWindows') return [{ handle: '1', title, app: title, area }];
    if (method === 'playShots' || method === 'rehearse') return null;
    return method === 'playing' ? state : method === 'state' ? { foreground: '1', process: 10, own: false, title, app: title, here: true, bounds: area } : method === 'view' ? { text: '' } : method === 'idle' ? 60_000 : true;
  } });
  const learning = new PlayLearning({ file: path.join(folder, 'game-learning.json'), native, clock: 20, on }), setups = new GameSetups(path.join(folder, 'setups.json'));
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {}, setups, learning }), session = controller.start('Test', 'Play it', 'control');
  const go = async (found, input = {}, meanwhile) => {
    learned = { colors: ['#FF0000'], ...found };
    session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: area, data: 'x' };
    await controller.runTool(session, 'play', { frameId: 'f', how: 'camera', target: [{ color: '#ff0000' }], ...input });
    meanwhile?.();
    await controller.playing(session).stop();
    await delay(5);
    return sent.at(-1);
  };
  return { go, learning, setups };
}

// Each play is looked at for some seconds first, so these run beside each other.
describe('between rounds', { concurrency: true }, () => {
  test('the view and the looks of targets are there in the next round, also after a restart', { timeout: 60_000 }, async (t) => {
    const folder = folderFor(t), first = await start(folder).go({ view, looks });
    assert.deepEqual([first.view, first.looks], [undefined, undefined]);
    // A round that is too short to find out anything takes nothing away.
    const short = await start(folder).go({ view: null, looks: null });
    assert.deepEqual([short.view, short.looks], [view, looks]);
    const app = start(folder), again = await app.go({ view: null, looks });
    assert.deepEqual([again.view, again.looks], [view, looks]);
    // Another way to shoot turns the view the same way, and another game knows nothing.
    const hold = await app.go({ view: null, looks: null }, { fire: 'hold' });
    assert.deepEqual([hold.view, hold.looks], [view, undefined]);
    const other = await start(folder, 'Racer').go({ view: null, looks: null });
    assert.deepEqual([other.view, other.looks], [undefined, undefined]);
  });

  test('whatever a round finds out is kept by its name, in every way of playing', { timeout: 60_000 }, async (t) => {
    const keys = { how: 'keys', avoid: [{ color: '#0000ff' }], me: { color: '#00ff00' }, keys: { left: ['A'], quick: ['Space'] } }, jump = { air: 500, delay: 40, shift: 0 };
    await Promise.all([keys, { how: 'cursor' }, { how: 'camera' }, { how: 'keys', runs: true, keys: { left: ['A'], right: ['D'] } }].map(async (way) => {
      const folder = folderFor(t), first = await start(folder).go({ jump, how: 'other', anything: { a: [1, 2] }, counts: { aiming: 1 } }, way);
      assert.equal(first.anything, undefined);
      const next = await start(folder).go({ anything: null, wrong: ['jump'] }, way);
      assert.deepEqual([next.anything, next.jump, next.counts, next.how], [{ a: [1, 2] }, jump, undefined, way.how]);
      const last = await start(folder).go({}, way);
      assert.deepEqual([last.anything, last.jump], [{ a: [1, 2] }, undefined]);
    }));
  });

  test('a view that turned out wrong is replaced, or dropped when no other one was found', { timeout: 60_000 }, async (t) => {
    const folder = folderFor(t), faster = { ...view, x: 0.9, y: 0.9 };
    await start(folder).go({ view, looks });
    await start(folder).go({ view: faster, wrong: ['view'], looks: [] });
    const next = await start(folder).go({ view: null, wrong: ['view'], looks: [] });
    assert.deepEqual([next.view, next.looks], [faster, []]);
    assert.equal((await start(folder).go({})).view, undefined);
  });

  test('forgetting what was learned takes the view and the looks with it', { timeout: 60_000 }, async (t) => {
    for (const [all, during] of [[true, false], [false, false], [false, true]]) {
      const folder = folderFor(t), app = start(folder);
      // The same as the button in the settings
      const forget = () => app.setups.forgetView(app.learning.remove(all ? undefined : app.learning.view().items[0].id));
      await app.go({ view, looks });
      assert.equal(app.learning.view().items.length, 1, 'It is listed, so that it can be forgotten');
      assert.deepEqual(app.setups.items[0].view, view);
      if (!during) forget(); else await app.go({ view: null, looks: null }, {}, forget);
      const next = await start(folder).go({ view: null, looks: null }), setup = new GameSetups(path.join(folder, 'setups.json')).items[0];
      assert.deepEqual([next.view, next.looks, setup.view], [undefined, undefined, null]);
    }
  });

  test('with learning turned off nothing is kept', { timeout: 60_000 }, async (t) => {
    const folder = folderFor(t), app = start(folder, 'Shooter', () => false);
    await app.go({ view, looks });
    const next = await app.go({ view, looks });
    assert.deepEqual([next.view, next.looks, app.learning.items], [undefined, undefined, []]);
  });
});

const compiler = path.join(process.env.SystemRoot ?? '', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const mean = (games, name) => games.reduce((sum, one) => sum + one[name], 0) / games.length;

test('a known view saves time, and a wrong one is noticed with the first turn', { skip: process.platform !== 'win32' }, (t) => {
  const program = path.join(folderFor(t), 'rough.exe');
  const built = spawnSync(path.join(compiler, 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, ...['Pilot.cs', 'Referee.cs', 'Tactics.cs'].map((name) => path.join(root, 'native', name)), path.join(__dirname, 'fixtures', 'rough-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const play = (...words) => spawnSync(program, words, { encoding: 'utf8', maxBuffer: 1e8 }).stdout.trim().split('\n').map(JSON.parse);
  for (const game of ['grid', 'walk']) {
    const fresh = play(game, 'none'), known = play(game, 'none', 'known'), narrow = play(game, 'fov50'), knownNarrow = play(game, 'fov50', 'known');
    t.diagnostic(`${game}: the fifth hit after ${Math.round(mean(fresh, 'fifth'))} ms, with a known view after ${Math.round(mean(known, 'fifth'))} ms. Narrow view: ${Math.round(mean(narrow, 'fifth'))} and ${Math.round(mean(knownNarrow, 'fifth'))} ms`);
    assert.ok(mean(known, 'fifth') < mean(fresh, 'fifth') * 0.65 && mean(known, 'hits') > mean(fresh, 'hits') * 0.98, game);
    assert.ok(mean(knownNarrow, 'fifth') < mean(narrow, 'fifth') * 0.5, game + ' with a narrow view');
    // Another speed of the mouse, or up and down turned around, costs no more than beginning without it.
    for (const wrong of ['off=0.5', 'off=2', 'off=4', 'upside']) {
      const games = play(game, 'none', 'known', wrong);
      assert.ok(mean(games, 'fifth') < mean(fresh, 'fifth') * 1.25 && mean(games, 'hits') > mean(fresh, 'hits') * 0.93 && games.every(({ hits }) => hits > 0), `${game} ${wrong}: ${mean(games, 'fifth')} ms, ${mean(games, 'hits')} hits`);
    }
  }
});
