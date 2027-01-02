const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { NameTags, Spots, nameIn, foundIn } = require('../src/name-tags.cjs');
const { changeOf, unknownNames } = require('../src/playing.cjs');
const { desktopTools } = require('../src/protocol.cjs');

const line = (text, x = 400, y = 300, width = 60, height = 20) => ({ text, x, y, width, height });
const reads = (name, text) => !!nameIn(name, line(text));

test('a name is found as it was read, and not inside of another word', () => {
  for (const [name, text] of [['ZORN', 'zorn'], ['ZORN', 'Z0RN'], ['Illo', '1ll0'], ['Mirado', 'Mirada'], ['Mirado', 'Mirad'], ['Dark Otter', 'DarkOtter'], ['Café', 'CAFE'], ['RUK', '[ABC] RUK'], ['RUK', 'RUK 100%'], ['小林', '小林さん']]) assert.ok(reads(name, text), name + ' in ' + text);
  for (const [name, text] of [['RUK', 'TRUKS'], ['RUK', 'RUB'], ['Mirado', 'Miguel'], ['Otto1', 'Otto2'], ['Otto', 'Otto7'], ['Otto', 'Otto1'], ['Otto', 'Ottoman'], ['RUK', '']]) assert.ok(!reads(name, text), name + ' in ' + text);
  const all = nameIn('RUK', line('RUK')), part = nameIn('RUK', line('Level 12 RUK', 400, 300, 120));
  assert.deepEqual([all.x, all.width, all.alone, all.exact], [400, 60, true, true]);
  assert.ok(part.x > 470 && part.x + part.width <= 520.01 && part.width < 50, JSON.stringify(part));
  assert.ok(nameIn('RUK', line('RUK: well played')).chat);
  // Who is named exactly is nobody else who was misread.
  assert.equal(foundIn('Mirado', [line('Mirada')], ['Mirada']).length, 0);
});

test('the name over the figure is told from the same name in a corner and in a list', () => {
  const spots = new Spots(), corner = line('RUK', 60, 30), at = [];
  for (let i = 0; i < 12; i++) { const one = spots.choose(foundIn('RUK', [corner, line('RUK: hello', 700, 600, 200), line('RUK', 500 + (i > 4 ? i * 15 : 0), 400)])); at.push(one?.y ?? null); }
  assert.ok(!at.includes(30) && !at.includes(600) && at.at(-1) === 400, at.join());
  // While the figure is out of view, the corner is not taken for it.
  assert.equal(spots.choose(foundIn('RUK', [corner])), null);
  spots.again();
  assert.equal(spots.choose(foundIn('RUK', [corner])), null);
  assert.equal(spots.choose(foundIn('RUK', [corner, line('RUK', 300, 500)])).y, 500);
  // A view that follows the figure leaves the name where it is.
  const middle = new Spots();
  for (let i = 0; i < 20; i++) assert.ok(middle.choose(foundIn('RUK', [line('RUK', 480, 400)])));
  const alone = new Spots();
  let last;
  for (let i = 0; i < 12; i++) last = alone.choose(foundIn('RUK', [corner]));
  assert.equal(last, null, 'In a corner it would have moved by now');
});

function reader(lines, state = {}) {
  const now = { time: 1000 }, sent = [], told = [], reads = [];
  const tags = new NameTags({ now: () => now.time, rest: async (time) => { now.time += time; }, tell: (words) => told.push(words),
    ask: async (fields) => { if (fields.names) sent.push(fields.names); return { began: 1, resting: false, ...state }; },
    read: async () => { const at = now.time; reads.push(at); now.time += 80; return { at, lines: lines(reads.length) }; } });
  return { tags, now, sent, told, reads, play: (ms) => { const end = now.time + ms; return tags.run(() => now.time >= end); } };
}

test('it reads often until the figure is found, then seldom, and never without a name or while nothing plays', async () => {
  const task = reader((i) => [line('RUK', 400 + i * 20, 300)]);
  await task.play(3000);
  assert.equal(task.reads.length, 0);
  task.tags.wants([{ name: 'RUK', kind: 2 }]);
  await task.play(6000);
  const gaps = task.reads.slice(1).map((at, i) => at - task.reads[i]);
  assert.ok(gaps[0] < 500 && gaps.at(-1) >= 900 && gaps.at(-1) < 1200, gaps.join());
  const [[first]] = task.sent;
  assert.deepEqual([first.kind, first.name, first.x, first.y, first.width, first.height, first.age], [2, 'RUK', 0.42, 0.3, 0.06, 0.02, 80]);
  assert.deepEqual(task.told, []);
  task.tags.wants([]);
  const count = task.reads.length;
  await task.play(3000);
  assert.equal(task.reads.length, count);
  const rests = reader(() => [line('RUK')], { resting: true });
  rests.tags.wants([{ name: 'RUK', kind: 2 }]);
  await rests.play(3000);
  assert.equal(rests.reads.length, 0);
});

test('a name that cannot be read is told once, with what to do instead', async () => {
  const task = reader(() => [line('Score 12')]);
  task.tags.wants([{ name: 'RUK', kind: 0 }]);
  await task.play(30000);
  assert.equal(task.told.length, 1);
  assert.match(task.told[0], /“RUK” cannot be read.*target by a color.*learned object.*settings/);
  assert.ok(task.reads.length < 30, 'It goes on seldom');
  assert.deepEqual(task.sent, []);
});

test('two names are the same however they are written, and the AI hears that names can be used', () => {
  const change = (me) => changeOf({ how: 'keys', me: { name: 'RUK 0' } }, { me }).targets;
  assert.deepEqual([change({ name: 'ruk O' }), change({ name: 'Other' }), change({ color: '#ff0000' })], [false, true, true]);
  assert.match(unknownNames(['RUK']), /given as name/);
  assert.ok(desktopTools.play.schema.safeParse({ frameId: 'f', how: 'keys', me: { name: 'RUK' }, target: [{ name: 'Mirado' }] }).success);
  assert.ok(!desktopTools.play.schema.safeParse({ frameId: 'f', me: { name: 'x'.repeat(41) } }).success);
});

test('play looks for names beside the game, also when they come later, and leaves them out where they cannot help', async (t) => {
  const area = { x: 0, y: 0, width: 1000, height: 1000 }, asked = [], well = { seconds: 9, looksPerSecond: 60, targetSeenPercent: 98, sinceTargetSeconds: 0, ownFigureSeenPercent: 100 };
  let over, step = 0;
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
    asked.push([method, structuredClone(fields)]);
    if (method === 'playFor') return new Promise((resolve) => { over = resolve; });
    if (method === 'quit') { over({ ended: fields.why, played: well }); return true; }
    if (method === 'view') { step++; return { inside: area, words: [{ text: 'RUK', x: 300 + step * 20, y: 300, width: 60, height: 20 }] }; }
    if (method === 'playAround') return { began: 1, resting: false };
    return method === 'playing' ? well : method === 'state' ? { foreground: '1', process: 10, own: false, title: 'Made up', app: 'made-up', here: true, bounds: area } : method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : ['findWindows', 'apps'].includes(method) ? [] : true;
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'important' }), { display: 'D', pump: async () => {} }), session = controller.start('Test', 'Test', 'control');
  const play = (input) => { session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: area, data: 'picture' }; return controller.runTool(session, 'play', { frameId: 'f', ...input }).then(({ text }) => text); };
  t.after(() => controller.playing(session)?.stop());
  const keys = { left: ['A'], right: ['D'] }, sent = (method) => asked.filter(([name]) => name === method).map(([, fields]) => fields), tags = () => sent('playAround').flatMap(({ names }) => names ?? []);
  const first = await play({ how: 'keys', keys, me: { name: 'RUK' }, avoid: [{ name: 'Mirado' }] });
  assert.match(first.leftOut, /“Mirado” in avoid was left out/);
  assert.deepEqual([sent('playFor')[0].targets, sent('playFor')[0].moving], [[{ name: 'RUK', kind: 2 }], true]);
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.deepEqual([tags()[0].kind, tags()[0].name, tags()[0].y], [2, 'RUK', 0.3]);
  await controller.playing(session).stop();
  const count = sent('view').length;
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.ok(sent('view').length <= count + 1, 'It stops with the play');
  // Names that come while it plays
  await play({ how: 'cursor', target: [{ color: '#ff0000' }] });
  const before = tags().length;
  await play({ target: [{ name: 'RUK' }] });
  assert.deepEqual([sent('playFor').length, sent('playStyle').at(-1).targets, sent('playStyle').at(-1).moving], [2, [{ name: 'RUK', kind: 0 }], true]);
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.ok(tags().length > before && tags().at(-1).kind === 0);
  await controller.playing(session).stop();
  await assert.rejects(play({ how: 'camera', target: [{ name: 'RUK' }] }), /only be used in target and me, with keys or cursor/);
  const view = await play({ how: 'camera', target: [{ name: 'RUK', color: '#ff0000' }] });
  assert.doesNotMatch(view.leftOut ?? '', /RUK/);
  assert.deepEqual(sent('playFor').at(-1).targets, [{ color: '#ff0000', kind: 0 }]);
});

test('the figure below the name is taken, also while another one that looks the same goes where the keys say', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-names-')), program = path.join(folder, 'world.exe'), root = path.resolve(__dirname, '..');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/nowarn:0649', '/out:' + program, ...['native/Pilot.cs', 'native/Referee.cs', 'native/Tactics.cs', 'native/Actions.cs', 'native/Kit.cs', 'test/fixtures/names-world.cs'].map((file) => path.join(root, file))], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const run = (way) => JSON.parse(spawnSync(program, [way], { encoding: 'utf8' }).stdout), all = Object.fromEntries(['none', 'mine', 'target', 'stands', 'unread'].map((way) => [way, run(way)]));
  t.diagnostic(JSON.stringify(all));
  const { none, mine, target, stands, unread } = all;
  assert.ok(none.wrong > none.looks * 0.8 && !none.guessed, 'Without the name, the one that follows the keys is taken');
  assert.ok(mine.right > mine.looks * 0.95 && mine.wrong === 0 && mine.strange === 0, 'The named one is taken');
  assert.ok(target.targets > target.looks * 0.9 && target.strange === 0, 'Only the named one is a target');
  assert.ok(unread.targets > unread.looks * 0.7, 'A name that cannot be read does not leave it without anybody to go for');
  assert.ok(stands.guessed > 0 && stands.wrong === 0 && stands.right === stands.guessed && stands.strange === 0, 'One that stands still is where its name is');
});

test('the end of a round uses what was read for the names, and the own name says when it is no more over a figure', async (t) => {
  const seen = [], tags = new NameTags({ ask: async () => ({ began: 1, resting: false }), read: async () => seen.shift(), tell() {}, now: (() => { let at = 0; return () => at += 5000; })() });
  tags.wants([{ name: 'RUK', kind: 2 }]);
  const line = (x, at) => ({ at, lines: x === null ? [] : [{ text: 'RUK', x, y: 400, width: 60, height: 20 }] }), look = async (...places) => { for (const x of places) { seen.push(line(x, ++look.at)); await tags.step(); } };
  look.at = 0;
  assert.equal(tags.lostOwn, false);
  await look(300, 330, 360, 400);
  assert.equal(tags.lostOwn, false);
  await look(null, null, null);
  assert.equal(tags.lostOwn, true);
  await look(420, 460);
  assert.equal(tags.lostOwn, false);
  // In a table it stands still.
  await look(600, 600, 600, 600, 600, 600);
  assert.equal(tags.lostOwn, true);
  const asked = [], view = { inside: { x: 0, y: 0, width: 1000, height: 1000 }, words: [{ text: 'RUK', x: 1, y: 1, width: 60, height: 20 }, { text: 'Next', x: 1, y: 50, width: 60, height: 20 }], text: 'from elsewhere' };
  const controller = new Controller(Object.assign(new EventEmitter(), { request: async (method, fields) => { asked.push(fields.read); return view; } }), { speed: 'fast', approvals: 'important' });
  const play = { window: '1', tags: { running: true } };
  await controller.wordsIn(play);
  assert.equal(await controller.gameWords(play), 'RUK\nNext');
  assert.deepEqual(asked, ['all']);
  play.tags.running = false;
  assert.equal(await controller.gameWords(play), 'from elsewhere');
  assert.deepEqual(asked, ['all', 'some']);
});
