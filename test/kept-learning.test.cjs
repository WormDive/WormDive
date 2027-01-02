const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { PlayLearning } = require('../src/play-learning.cjs');

const root = path.resolve(__dirname, '..'), only = { skip: process.platform !== 'win32' }, near = (value, other, by) => Math.abs(value - other) <= by;
let folder, program;
test.before(() => {
  if (only.skip) return;
  folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-kept-')); program = path.join(folder, 'world.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, ...['native/Pilot.cs', 'native/Referee.cs', 'native/Tactics.cs', 'native/Actions.cs', 'native/Kit.cs', 'native/Ground.cs', 'test/fixtures/ground-world.cs'].map((file) => path.join(root, file))], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
});
test.after(() => { if (folder) rmSync(folder, { recursive: true, force: true }); });

test('what a round finds out is kept in the file and read again under the same names', only, async (t) => {
  const file = path.join(folder, 'learning.json'), goal = { how: 'keys', fire: 'tap', keys: { left: ['A'], right: ['D'] }, abilities: [{ keys: 'Q' }] };
  // Each round is another start of the app: only the file is left from the one before.
  const play = async (ability = 'Q') => {
    const learner = await new PlayLearning({ file, native: { request: async () => null } }).begin({ foreground: '1', app: 'made-up', title: 'Made up' }, goal, { handle: '1', area: { x: 0, y: 0, width: 640, height: 360 } });
    const { began, ...learned } = JSON.parse(spawnSync(program, ['round'], { encoding: 'utf8', input: JSON.stringify({ ...learner.known(), ability }) }).stdout);
    learner.saw(learned); learner.owner.save();
    return { began, learned };
  };
  const first = await play(), second = await play(), kept = first.learned;
  assert.deepEqual([first.began.used, first.began.side, first.began.figure], [0, null, null]);
  const { began } = second;
  assert.ok(began.used === kept.kit.Q.used && near(began.care, kept.care, 0.01) && began.care > 1.2 && began.side === true && began.air === 420, JSON.stringify(began));
  assert.ok(near(began.clear, kept.fight.clear, 0.01) && began.clear > 0 && began.figure && near(began.cross, kept.leap.cross, 0.05), JSON.stringify(began));
  // No single round uses the ability often enough to say how far it goes. All of them together do.
  assert.equal(kept.kit.Q.measured, false);
  let last = second;
  for (let i = 0; i < 6; i++) last = await play();
  t.diagnostic('reach: ' + first.began.reach + ' to ' + last.learned.kit.Q.reach + ', really 0.8');
  assert.ok(last.learned.kit.Q.measured && last.learned.kit.Q.reach < 1, JSON.stringify(last.learned.kit.Q));
  // An ability that is not there for once is not forgotten, and the way its name is written does not matter.
  const other = await play('E'), again = await play('q');
  assert.deepEqual(other.learned.kit.Q, last.learned.kit.Q);
  assert.equal(again.began.used, last.learned.kit.Q.used);
  // It stays small enough to be kept at all.
  assert.ok(JSON.stringify(again.learned.kit).length < 5000);
});

test('each loss changes what is done next, and it goes back when things go well', only, (t) => {
  const all = JSON.parse(spawnSync(program, ['checks'], { encoding: 'utf8' }).stdout), say = (name) => name + ': ' + JSON.stringify(all[name]);
  t.diagnostic(JSON.stringify(all));
  const [often, seldom, back] = all.useless;
  assert.ok(seldom > 0 && seldom < often / 3 && back > seldom, say('useless'));
  assert.ok(all.nearer < 7.5 && all.nearer >= 2.2, say('nearer'));
  const [clear, care, uses, clearLater, careLater, usesLater] = all.hurt;
  assert.ok(clear > 0.5 && clear <= 4 && care > 0.3 && care <= 1 && uses > 5 && clearLater < clear && careLater < 0.1 && usesLater >= uses, say('hurt'));
  assert.ok(all.dodge[0] === 600 && all.dodge[1] <= 1.2 && all.dodge[2] < 1, say('dodge'));
  assert.ok(all.moment, 'what fits the moment goes first');
  assert.ok(all.found[1] >= 0 && all.found[1] < all.found[0] * 0.6, say('found'));
  // The ground
  for (const name of ['gap', 'below', 'act', 'upLooks']) assert.ok(all[name].reached >= 0 && all[name].falls === 0 && all[name].cross > 0.6, say(name));
  assert.ok(all.tooWide.falls === 0 && all.tooWide.reached < 0, say('tooWide'));
  assert.ok(all.failed.falls > 0 && all.failed.falls <= 6 && all.failed.cross < 0.6, say('failed'));
  assert.ok(all.aboveSaidSide.side === false && all.aboveSaidSide.reached >= 0, say('aboveSaidSide'));
  assert.equal(all.pushed, null);
  // One jump presses its key once.
  for (const name of ['act', 'upLooks']) assert.ok(all[name].longest === 1 && all[name].acts === all[name].jumps, say(name));
  assert.ok(all.upLetGo && all.guarded && all.guardedEdge, 'keys over the edge');
  assert.ok(all.blind[0] > 0 && all.blind[1] === 1, say('blind'));
  // Trying out the keys does not hold up what can be done, and goes on now and then where nothing else can.
  assert.ok(all.tried[0] <= 2100 && all.tried[1] > 4000 && all.tried[1] < 12000, say('tried'));
  assert.ok(all.own[1] < all.own[0] * 0.25 && all.own[2] > 60, say('own'));
  assert.deepEqual([all.moves, all.ends, all.health], [[true, true, false, false], [1, -1, 0], [0, 0.38, 0]]);
});

// One key helps only when the health is low, one only when the figure is stuck, one never, and one harms and stays switched. What happens in one game is
// partly luck, so many games are counted and no single one is chosen.
test('it finds out by itself when a key helps, keeps that, and forgets it when it stops helping', only, async (t) => {
  const goal = { how: 'keys', fire: 'none', keys: { left: ['A'], right: ['D'] }, abilities: [{ keys: '1' }] }, games = 24;
  const learn = (input) => new Promise((resolve, reject) => {
    const child = spawn(program, ['learn']); let out = '';
    child.stdout.on('data', (data) => { out += data; }); child.on('error', reject); child.on('close', () => { try { resolve(JSON.parse(out)); } catch (error) { reject(error); } });
    child.stdin.end(JSON.stringify(input));
  });
  const one = async (seed) => {
    const file = path.join(folder, 'found-' + seed + '.json');
    const play = async (more) => {
      const learner = await new PlayLearning({ file, native: { request: async () => null } }).begin({ foreground: '1', app: 'made-up', title: 'Made up' }, goal, { handle: '1', area: { x: 0, y: 0, width: 640, height: 360 } });
      const { pressed, late, fits, hidden, foundOut, world: _, ...learned } = await learn({ ...learner.known(), ...more });
      learner.saw(learned); learner.owner.save();
      const said = (key) => (foundOut ?? []).find((text) => text.startsWith(key + ':')) ?? '';
      return { pressed, fits, hidden, said, moments: learned.moments };
    };
    return [await play({ seed, seconds: 600 }), await play({ seed: seed + 1050, seconds: 180 }), await play({ seed: seed + 2090, seconds: 400, dead: true })];
  };
  const all = [];
  for (let from = 1; from <= games; from += 6) all.push(...await Promise.all(Array.from({ length: 6 }, (_, i) => one(from + i))));
  const count = (round, fits) => all.filter((rounds) => fits(rounds[round])).length, mean = (round, value) => all.reduce((sum, rounds) => sum + value(rounds[round]), 0) / games;
  const low = ({ said }) => /health is low/.test(said(1)), stuck = ({ said }) => /stuck/.test(said(2)), wrong = ({ said }) => said(3) || said(4);
  const counts = { first: [count(0, low), count(0, stuck), count(0, wrong)], second: [count(1, low), count(1, stuck), count(1, wrong)], third: [count(2, ({ said }) => !said(1)), count(2, stuck), count(2, wrong)] };
  const seen = JSON.stringify({ ...counts, pressed: [0, 1, 2, 3].map((key) => Math.round(mean(1, ({ pressed }) => pressed[key]))), hidden: mean(1, ({ hidden }) => hidden) });
  t.diagnostic('of ' + games + ' games: ' + seen);
  for (const [health, free, none] of Object.values(counts)) assert.ok(health >= games * 0.75 && free >= games * 0.65 && none <= games * 0.25, seen);
  // What harms is known as that, and from the second start on the keys without a use are hardly tried any more.
  assert.ok(count(0, ({ moments }) => Object.values(moments[4] ?? {}).every(([, worth]) => worth < 0.5)) >= games * 0.75, seen);
  assert.ok(mean(1, ({ pressed }) => pressed[2]) < 20 && mean(1, ({ pressed }) => pressed[3]) <= 6 && mean(1, ({ fits }) => fits[1]) >= mean(1, ({ pressed }) => pressed[1]) * 0.5, seen);
  assert.ok(mean(0, ({ hidden }) => hidden) < 0.05 && mean(1, ({ hidden }) => hidden) < 0.05, seen);
});

// These need a real window, so only the wiring is checked.
test('the play hands on all of it', () => {
  const skills = readFileSync(path.join(root, 'native', 'Skills.cs'), 'utf8'), change = skills.slice(skills.indexOf('private static object ChangeStyle')).split('throw')[0];
  for (const name of ['side', 'stay']) assert.ok(change.includes(`request.ContainsKey("${name}")`), name);
  assert.match(skills, /Findings\.Recall\(request, kit, ground, movers, actor\)/);
  assert.match(skills, /Findings\.Learned\(learned, kit, ground, movers, actor,/);
  for (const name of ['movedByKeys', 'outcome', 'foundOut', 'targetBarOf', 'lostRounds', 'ownHurtPercent']) assert.match(skills, new RegExp('\\b' + name + ' = '));
});
