// Setups of former versions kept bars and areas as places of the display, without the window. They are only used again after a look at the game.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { Controller } = require('../src/controller.cjs');
const { GameNotes } = require('../src/game-notes.cjs');
const { GameSetups } = require('../src/game-setups.cjs');

const root = path.resolve(__dirname, '..'), bounds = { x: 0, y: 0, width: 1001, height: 1001 }, red = { color: '#ff0000' };
const temporary = (t) => { const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-old-')); t.after(() => fs.rmSync(folder, { recursive: true, force: true })); return folder; };
const bar = { x: 100, y: 50, toX: 300, toY: 60 }, other = { x: 100, y: 80, toX: 300, toY: 90, better: 'neither' }, area = { x: 200, y: 200, toX: 600, toY: 700 };
const seen = (found) => ({ x: 20, y: 30, toX: 220, toY: 40, found });
function saved(t, play) {
  const file = path.join(temporary(t), 's.json');
  fs.writeFileSync(file, JSON.stringify([{ id: 1, game: 'made-up', name: 'x', play: { how: 'cursor', target: [red], ...play } }]));
  return new GameSetups(file);
}

test('a bar is found where it was said to be, by either way to read the place, and nothing else is taken for one', { skip: process.platform !== 'win32' }, (t) => {
  const program = path.join(temporary(t), 'world.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/r:System.Web.Extensions.dll', '/out:' + program, path.join(root, 'native', 'Bars.cs'), path.join(__dirname, 'fixtures', 'bars-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const ran = spawnSync(program, { encoding: 'utf8', timeout: 50_000 });
  assert.equal(ran.status, 0, ran.stderr);
  const all = JSON.parse(ran.stdout), 
    // By no more than a thirtieth of its length
    right = (name, which) => all[name].filter((one) => one?.which === which && one.off <= 6).length, said = Object.entries(all).map(([name, list]) => name + ': ' + JSON.stringify(list)).join('\n');
  t.diagnostic(Object.entries(all).map(([name, list]) => name + ' ' + list.filter(Boolean).length).join(', '));
  for (const [name, which] of [['display', 0], ['window', 1], ['low', 0], ['upright', 0]]) assert.ok(right(name, which) === 20, name + '\n' + said);
  for (const name of ['nothing', 'plain', 'two', 'other']) assert.equal(all[name].filter(Boolean).length, 0, name + '\n' + said);
  // Where something of the same color touches it, nobody can tell where it ends.
  for (const name of ['full', 'colored']) assert.ok(right(name, 0) >= 17, name + '\n' + said);
  assert.ok(right('moved', -1) >= 18 && all.moved.filter((one) => one && one.off > 6).length === 0, said);
});

test('what is not checked yet is kept aside, and what fits becomes a place in the window', (t) => {
  const setups = saved(t, { health: bar, gauges: [other], area }), one = setups.get(1);
  assert.deepEqual([one.play.health, one.play.gauges, one.play.area], [undefined, undefined, undefined]);
  assert.deepEqual(setups.toSettle(one), [bar, other]);
  const first = setups.settle(one, { inside: { x: 100, y: 100, width: 801, height: 801 }, places: [seen('display'), null] }, bounds);
  assert.equal(first.missing, true);
  assert.deepEqual(one.play.health, { x: 20, y: 30, toX: 220, toY: 40, of: 'window' });
  // On the display it was from 200 to 600, and the window begins at 100.
  assert.deepEqual(one.play.area, { x: 125, y: 125, toX: 625, toY: 750, of: 'window' });
  // After a new start of the app the rest is still there. It is dropped when it was looked for in vain several times.
  const again = new GameSetups(setups.file), same = again.get(1);
  assert.deepEqual([same.play.health.of, again.toSettle(same)], ['window', [other]]);
  for (let i = 0; i < 2; i++) again.settle(same, { inside: bounds, places: [null] }, bounds);
  assert.equal(again.toSettle(same), null);
  assert.equal(same.play.health.x, 20);
});

test('an area is read as the bars are, and one outside of the window is not used', (t) => {
  const look = (play, places, inside) => { const setups = saved(t, play), one = setups.get(1); setups.settle(one, { inside, places }, bounds); return [one.play.area, one.old?.area]; };
  const small = { x: 500, y: 500, width: 401, height: 401 };
  assert.deepEqual(look({ health: bar, area }, [seen('window')], small), [{ ...area, of: 'window' }, undefined]);
  // The window may be somewhere else next time, so it is kept aside for a while.
  assert.deepEqual(look({ area }, [], small), [undefined, area]);
  assert.equal(look({ area }, [], bounds)[0].of, 'window');
});

test('the next play looks for the old bar before it uses it', async (t) => {
  // later: a menu is in front first, and the bar shows when the round goes on.
  for (const found of [true, false, 'later']) {
    let rests = found === 'later';
    const asked = [], over = [], well = { seconds: 3, looksPerSecond: 60, targetSeenPercent: 90, sinceTargetSeconds: 0, shots: 20, hits: 18, onTargetPercent: 80, learned: {} };
    const front = { foreground: '1', process: 10, own: false, title: 'Made up', app: 'made-up', here: true, bounds };
    const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
      asked.push([method, structuredClone(fields)]);
      if (method === 'playFor') return new Promise((resolve) => over.push(resolve));
      if (method === 'quit') { over.at(-1)?.({ ended: fields.why, played: well }); return true; }
      if (method === 'barsAgain') return { inside: bounds, places: fields.places.map(() => found && !rests ? seen('display') : null) };
      return method === 'playing' ? { ...well, ...(rests && { resting: 'a menu' }) } : method === 'state' ? front : method === 'view' ? { inside: bounds, words: [] } : method === 'pointer' ? { shown: true } : method === 'controls' ? { ...front, controls: [], text: '' } : method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : ['findWindows', 'apps'].includes(method) ? [] : true;
    } });
    const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {}, notes: new GameNotes(path.join(temporary(t), 'n.json')), setups: saved(t, { health: bar, abilities: [{ keys: 'Q', does: 'fireball' }] }) });
    const session = controller.start('Test', 'Test', 'control');
    session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds, data: 'picture' };
    const setup = controller.setups.get(1);
    await controller.runTool(session, 'play', { frameId: 'f', asBefore: 1 });
    const [, sent] = asked.find(([method]) => method === 'playFor'), [, look] = asked.find(([method]) => method === 'barsAgain');
    assert.deepEqual(look.places, [bar]);
    assert.deepEqual(sent.health, found === true ? { x: 20, y: 30, toX: 220, toY: 40, of: 'window' } : undefined);
    if (found !== true) {
      // Neither the start nor a menu in front counts as a look in vain.
      await delay(2500);
      assert.equal(setup.old.looks, 0);
      assert.equal(asked.filter(([method]) => method === 'barsAgain').length, rests ? 1 : 2);
      rests = false;
      if (found) {
        await delay(2600);
        const [, changed] = asked.find(([method, fields]) => method === 'playStyle' && fields.health);
        assert.deepEqual([changed.health.x, setup.old, controller.playing(session).setup.health.x], [20, undefined, 20]);
      }
    }
    await controller.playing(session)?.stop();
  }
});

test('in a window of another size the same round goes on, with bars only where they really are', async (t) => {
  for (const found of [true, false]) {
    const asked = [], over = [], inside = { x: 100, y: 100, width: 801, height: 801 }, moved = { ...inside, x: 150 };
    // The window was moved first, and the places came for where it stood before that.
    const well = { seconds: 3, looksPerSecond: 60, targetSeenPercent: 90, sinceTargetSeconds: 0, shots: 20, hits: 18, onTargetPercent: 80, learned: { began: inside, inside: moved } };
    const front = { foreground: '1', process: 10, own: false, title: 'Made up', app: 'made-up', here: true, bounds };
    const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
      asked.push([method, structuredClone(fields)]);
      if (method === 'playFor') return new Promise((resolve) => over.push(resolve));
      if (method === 'quit') { over.at(-1)?.({ ended: fields.why, played: well }); return true; }
      if (method === 'barsAgain') return { inside: moved, places: fields.places.map(() => found ? { x: 5, y: 6, toX: 105, toY: 6, found: 'elsewhere' } : null) };
      return method === 'playing' ? well : method === 'state' ? front : method === 'view' ? { inside: bounds, words: [] } : method === 'pointer' ? { shown: true } : method === 'controls' ? { ...front, controls: [], title: 'Made up' } : null;
    } });
    const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {}, notes: new GameNotes(path.join(temporary(t), 'n.json')), setups: new GameSetups(path.join(temporary(t), 's.json')) });
    const session = controller.start('Test', 'Test', 'control');
    session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds, data: 'picture' };
    await controller.runTool(session, 'play', { frameId: 'f', how: 'cursor', target: [red], health: { x: 200, y: 200, toX: 400, toY: 200 } });
    const going = controller.playing(session), plays = () => asked.filter(([method]) => method === 'playFor');
    assert.equal(plays().length, 1);
    over.at(-1)({ ended: 'the window has another size now', played: well });
    await delay(50);
    assert.equal(plays().length, 2, 'It plays on');
    assert.equal(controller.playing(session), going);
    // It was looked for where it was in the window before, and not where it was on the display.
    assert.deepEqual(asked.find(([method]) => method === 'barsAgain')[1].places.map(({ x, toX, of }) => [x, toX, of]), [[125, 375, 'window']]);
    assert.deepEqual(plays()[1][1].health && [plays()[1][1].health.x, plays()[1][1].health.of], found ? [5, 'window'] : undefined);
    over.at(-1)({ ended: 'the time was up', played: well });
    const result = await going.done;
    assert.deepEqual([result.seconds, result.ended], [6, 'the time was up']);
    controller.stop();
  }
});
