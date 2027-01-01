const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { whatItSays, linesOf } = require('../src/round-words.cjs');
const { GameSetups, gameOf, worked, keepable } = require('../src/game-setups.cjs');
const { Playing, trouble, playSummary } = require('../src/playing.cjs');
const { EventEmitter } = require('node:events');
const { Controller } = require('../src/controller.cjs');
const { WordSense } = require('../src/word-sense.cjs');
const { useSense } = require('../src/nearest.cjs');

const root = path.resolve(__dirname, '..'), meaning = path.join(root, 'build', 'meaning'), sense = existsSync(path.join(meaning, 'words.bin'));
if (sense) useSense(new WordSense(meaning));
const folderFor = (t) => { const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-rounds-')); t.after(() => rmSync(folder, { recursive: true, force: true })); return folder; };

test('the PC finds the view again, leaves bars alone, jumps in time, and rests in a replay or a menu', { skip: process.platform !== 'win32' }, (t) => {
  const program = path.join(folderFor(t), 'rounds.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, path.join(root, 'native', 'Pilot.cs'), path.join(root, 'native', 'Referee.cs'), path.join(root, 'native', 'Tactics.cs'), path.join(__dirname, 'fixtures', 'rounds-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const rounds = spawnSync(program, { encoding: 'utf8' }).stdout.trim().split('\n').map(JSON.parse), of = (kind) => rounds.filter((one) => one.kind === kind);
  for (const kind of ['sky', 'behind', 'floor']) for (const one of of(kind)) assert.ok(one.lost === 4 && one.back < 4000 && one.hits > 230, JSON.stringify(one));
  // It looks around in one even turn, without jumps and stops.
  for (const kind of ['sky', 'behind', 'floor']) for (const one of of(kind)) assert.ok(one.jump > 0 && one.jump < 0.06 && one.rests < 0.05, JSON.stringify(one));
  for (const kind of ['plain', 'bars', 'onlybars', 'health']) for (const one of of(kind)) assert.ok(one.hits > 300 && one.hits / one.shots > 0.85, JSON.stringify(one));
  assert.deepEqual(of('mixedbars'), [{ kind: 'mixedbars', body: true, bar: false, own: true, avoid: true, alone: true }]);
  // What is wider than a jump is long cannot be crossed by anybody.
  const runs = of('run').filter(({ air, pace, wide }) => air * 0.8 > (wide + 40) / pace);
  assert.ok(runs.length > 30);
  for (const one of runs) assert.ok(one.late === 0 && one.early <= 4, JSON.stringify(one));
  const judged = Object.fromEntries(of('judge').map((one) => [one.what, one]));
  for (const what of ['play', 'slow', 'flash', 'aim']) assert.deepEqual([judged[what].rest, judged[what].over], [-1, -1], what);
  for (const what of ['menu', 'replay', 'freeze', 'told']) assert.ok(judged[what].rest >= 0 && judged[what].rest < 3500 && judged[what].over > 9000 && judged[what].over < 14000 && !judged[what].wrong, what);
  assert.ok(judged.pause.over === -1 && judged.pause.again >= 0 && judged.pause.again < 1000);
});

test('words on the screen tell a menu and a replay from a round', { skip: !sense }, () => {
  for (const text of ['Return to menu', 'GAME PAUSED', 'Your team won', 'Play Again?', 'Level Completed', 'Final Score: 233', 'Tap to play', 'Leave game']) assert.equal(whatItSays(text)?.kind, 'over', text);
  for (const text of ['REPLAY', 'Skip replay', 'Kill Cam', 'Respawning in 3', 'Loading map', 'Spectating Tom', 'Waiting for opponent']) assert.equal(whatItSays(text)?.kind, 'wait', text);
  for (const text of ['Headshot!', 'You killed Bob', 'Bob killed Alice', 'Ammo 30/120', 'Reloading', 'Triple Kill', 'Round 3', 'Time 0:32', 'Critical hit', 'Level up', 'Lap 2 of 3', 'Welcome to the arena', 'Hold E to revive', '']) assert.equal(whatItSays(text), null, text);
  // What stood there all the time belongs to the game.
  assert.equal(whatItSays('High score 900\nScore 12', new Set(linesOf('High score 850\nScore 3'))), null);
});

// A pretend helper: what it says about the play, and what stands on the screen.
function pretend(first, text) {
  const asked = [];
  let end;
  const world = { state: { seconds: 5, targetSeenPercent: 80, sinceTargetSeconds: 0, scenes: 0, shots: 20, hits: 18, ...first }, text, asked };
  const native = { async request(method, fields = {}) { asked.push([method, fields]); if (method === 'playing') return { ...world.state, learned: { colors: ['#ff0000'] } }; if (method === 'quit') end({ ended: fields.why, seconds: 30 }); return true; } };
  world.play = new Playing({ native, allowed: new Set(), run: new Promise((resolve) => { end = resolve; }), goal: { how: 'camera', fire: 'tap' }, words: async () => { asked.push(['read']); return world.text; } });
  world.look = async (state = {}, words = world.text) => { Object.assign(world.state, state); world.text = words; world.play.readAt = 0; const now = await world.play.state(); await world.play.signs(now); return now; };
  world.sent = (name) => asked.filter(([method]) => method === name);
  return world;
}

test('the screen is only read when something looks different, a replay is waited for, and a menu ends it', async () => {
  const world = pretend({}, 'Score 12\nHigh score 900');
  assert.equal((await world.look()).learned, undefined);
  for (let i = 0; i < 5; i++) await world.look();
  assert.equal(world.sent('read').length, 1);
  await world.look({ scenes: 1 }, 'Score 13\nBob was eliminated');
  assert.equal(world.sent('tellPlay').length, 0);
  await world.look({ scenes: 2 }, 'REPLAY');
  assert.match(world.sent('tellPlay')[0][1].what, /replay/);
  await world.look({}, 'Score 13\nHigh score 900');
  assert.deepEqual(world.sent('tellPlay')[1][1], {});
  await world.look({ sinceTargetSeconds: 3 }, 'Score 20\nPlay again');
  assert.match((await world.play.done).ended, /play again/);
  assert.deepEqual(world.play.learned ?? { colors: ['#ff0000'] }, { colors: ['#ff0000'] });
});

test('hands that rest are no mistake to report', () => {
  const state = { seconds: 20, targetSeenPercent: 2, sinceTargetSeconds: 8 };
  assert.match(trouble(state, { how: 'camera' }), /Nothing that fits/);
  assert.equal(trouble({ ...state, resting: 'the picture stands still' }, { how: 'camera' }), null);
  assert.equal(trouble({ ...state, targetSeenPercent: 40, lookingAround: true }, { how: 'camera' }), null);
});

test('words from an old round cannot end the new round, and only one read per round runs at a time', async () => {
  const world = pretend({}, 'Score 12');
  await world.look();
  let release;
  world.play.words = () => new Promise((resolve) => { release = resolve; });
  const old = world.look({ scenes: 1, sinceTargetSeconds: 3 });
  await delay(0);
  const finishOld = release;
  await world.look({ scenes: 2 });
  assert.equal(release, finishOld);
  world.play.again();
  finishOld('Play again');
  await old;
  assert.equal(world.sent('quit').length, 0);
  world.play.words = async () => 'Play again';
  await world.look({ scenes: 1, sinceTargetSeconds: 3 });
  assert.equal(world.sent('quit').length, 1);
});

test('a short or failed play records its reason and observed counts rather than merely 0 seconds', () => {
  assert.equal(playSummary({ seconds: 0, looksPerSecond: 0, targetSeenPercent: 0, onTargetPercent: null, ended: 'another window came forward' }), 'played for 0 s, 0 looks/s, 0% target seen, ended: another window came forward');
  assert.equal(playSummary({ ended: 'The helper stopped.' }), 'play did not complete, ended: The helper stopped.');
  assert.match(playSummary({ seconds: 5, shots: 0, hits: 0, onTargetPercent: 0, ended: 'time' }), /0 hits with 0 shots.*0% on target/);
});

test('what worked in a game is there the next time, also after a restart, and can be removed', (t) => {
  const file = path.join(folderFor(t), 'setups.json'), setups = new GameSetups(file), front = { app: 'Shooter.exe', title: 'Shooter - 144 FPS' };
  const play = { how: 'camera', fire: 'tap', target: [{ colorX: 500, colorY: 500, tolerance: 30 }], avoid: [], keys: {} }, good = { seconds: 40, targetSeenPercent: 90, shots: 30, hits: 25 };
  assert.equal(setups.note(front, 'play', play, { ...good, hits: 2 }), null);
  assert.equal(setups.note(front, 'play', play, { ...good, seconds: 8 }), null);
  setups.note(front, 'Play the shooter', play, good, { colors: ['#FF0000'], view: { x: -0.5, y: -0.5, lag: 40 } });
  setups.note(front, '', play, { ...good, hits: 28 }, { colors: ['#FF0000'], view: null });
  const again = new GameSetups(file), [one] = again.of({ app: 'shooter', title: 'Other title' });
  assert.equal(again.items.length, 1);
  assert.deepEqual([one.play.target, one.view.x, one.asked, one.result], [[{ color: '#FF0000', tolerance: 30 }], -0.5, 'Play the shooter', '40 s, 28 of 30 shots hit']);
  assert.equal(again.told(front).setups[0].asBefore, one.id);
  assert.equal(again.told({ app: 'other', title: 'x' }), null);
  again.remove(one.id);
  assert.deepEqual(new GameSetups(file).list(), []);
});

test('a page in a browser is its own game, and a target known only by a picture is not kept', () => {
  assert.equal(gameOf({ app: 'chrome', title: 'Dino Run (2) - Google Chrome' }), gameOf({ app: 'chrome.exe', title: 'Dino Run (13) - Google Chrome' }));
  assert.notEqual(gameOf({ app: 'chrome', title: 'Dino Run - Google Chrome' }), gameOf({ app: 'chrome', title: 'Snake - Google Chrome' }));
  assert.equal(keepable({ how: 'cursor', target: [{ imageX: 1, imageY: 1, imageToX: 2, imageToY: 2 }] }, [null]), null);
  assert.ok(worked({ how: 'keys' }, { seconds: 30, ownFigureSeenPercent: 80 }) && !worked({ how: 'keys' }, { seconds: 30, ownFigureSeenPercent: 10 }));
});

test('a round that begins as before knows the goal, the view, and the keys, and what is given now counts more', async (t) => {
  const setups = new GameSetups(path.join(folderFor(t), 'setups.json')), area = { x: 0, y: 0, width: 1001, height: 1001 }, sent = [];
  let over;
  const front = { foreground: '1', process: 10, own: false, title: 'Shooter', app: 'shooter', here: true, bounds: area }, state = { seconds: 40, looksPerSecond: 60, targetSeenPercent: 90, sinceTargetSeconds: 0, shots: 30, hits: 28, onTargetPercent: 80 };
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
    if (method === 'playFor') { sent.push(fields); return new Promise((resolve) => { over = resolve; }); }
    return method === 'quit' ? (over({ ended: fields.why, played: { ...state, learned: { colors: ['#FF0000'], view: { x: -0.4, y: -0.4, lag: 30 } } } }), true) : method === 'playing' ? state : method === 'state' ? front : method === 'view' ? { text: '' } : method === 'idle' ? 60_000 : true;
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {}, setups }), session = controller.start('Test', 'Play the shooter', 'control');
  const play = (input) => { session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: area, data: 'x' }; return controller.runTool(session, 'play', { frameId: 'f', ...input }).then(({ text }) => text); };
  await assert.rejects(play({ asBefore: 7 }), /Nothing is known/);
  await play({ how: 'camera', target: [{ colorX: 500, colorY: 400 }] });
  await controller.playing(session).stop();
  await delay(5);
  const [known] = setups.of(front);
  assert.equal(known.play.target[0].color, '#FF0000');
  const said = await play({ asBefore: known.id, fire: 'hold' });
  assert.equal(said.learned, undefined);
  assert.deepEqual([sent[1].how, sent[1].fire, sent[1].view, sent[1].targets], ['camera', 'hold', { x: -0.4, y: -0.4, lag: 30 }, [{ color: '#FF0000', kind: 0 }]]);
  await controller.playing(session).stop();
});
