// Numbers beside the points while a game plays: they are followed without slowing the play, an ability waits while it costs too much, and the AI
// hears of what matters.
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { PlayLearning } = require('../src/play-learning.cjs');

const front = { foreground: '1', app: 'made-up', title: 'Made up' }, window = { handle: '1', area: { x: 0, y: 0, width: 1000, height: 1000 } };
const goal = { how: 'camera', fire: 'tap', target: [{}], abilities: [{ keys: 'Q' }, { keys: 'E' }] };
const until = async (fits, time = 6000) => { for (const end = Date.now() + time; !fits();) { assert.ok(Date.now() < end, 'It did not come to that'); await new Promise((resolve) => { setTimeout(resolve, 10); }); } };

// A made-up game. shown: its numbers by their names, each in a line of its own. cost: how long one look at the screen takes.
function game(t, { shown, used = { Q: 0, E: 0 }, cost = 0, clock = 20 } = {}) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-amounts-')), file = path.join(folder, 'play.json'), looks = [], styles = [];
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const native = { request: async (method, fields) => {
    if (method === 'playStyle') { styles.push(fields); return true; }
    if (method === 'playing') return { seconds: 5, resting: false, shots: 0, hits: 0, misses: 0, aiming: 0, onTarget: 0, theirs: 0, abilities: Object.entries(used).map(([name, count]) => ({ name, used: count, gained: 0 })) };
    if (method !== 'view') return null;
    looks.push({ at: performance.now(), area: fields.area });
    if (cost) await new Promise((resolve) => { setTimeout(resolve, cost); });
    const inside = { x: 0, y: 0, width: 1000, height: 1000 }, words = Object.entries(shown).map(([name, value], i) => ({ text: name + ' ' + value, x: 40, y: 50 + 200 * i, width: 160, height: 24 }));
    const near = ({ x, y, width, height }) => !fields.area || x / 1000 < fields.area.x + fields.area.width && (x + width) / 1000 > fields.area.x && y / 1000 < fields.area.y + fields.area.height && (y + height) / 1000 > fields.area.y;
    return { inside, words: words.filter(near) };
  } };
  const owner = new PlayLearning({ file, native, clock });
  return { owner, looks, styles, used, file, begin: async () => { const learner = await owner.begin(front, goal, window), heard = []; learner.says = (words) => heard.push(words); t.after(() => learner.close()); return { learner, heard }; } };
}

test('an ability waits while there is not enough for it, and is free again afterwards', async (t) => {
  const shown = { Mana: 90, Score: 10 }, world = game(t, { shown }), { learner } = await world.begin();
  learner.name(['Q: costs 30 mana']);
  learner.begin();
  await until(() => learner.amounts.get('mana')?.value === 90);
  assert.ok(!world.styles.some(({ held }) => held?.length));
  shown.Mana = 12;
  await until(() => world.styles.some(({ held }) => held?.join() === 'Q'));
  shown.Mana = 80;
  await until(() => world.styles.filter(({ held }) => held).at(-1).held.length === 0);
  await learner.close();
  // It is known the next time, also when the game is played in another way, and never how much there was.
  const again = new PlayLearning({ file: world.file, native: { request: async () => null } }), other = await again.begin(front, { ...goal, how: 'cursor' }, window);
  assert.deepEqual(other.saved.amounts.costs, [{ ability: 'Q', of: 'mana', much: 30 }]);
  assert.ok(!/"value"|\b(?:90|12|80)\b/.test(JSON.stringify(other.saved.amounts)));
  again.remove(again.items.at(-1).id);
  assert.ok(again.items.every(({ amounts }) => !amounts), 'What is removed is gone for every way to play it');
});

test('the AI hears once of what crosses its limit, and of a number that is not there', async (t) => {
  const shown = { Bag: '5/20', Gold: 1240 }, { begin } = game(t, { shown }), { learner, heard } = await begin();
  learner.name(['1240: gold, stock', '777: wood, stock']);
  learner.begin();
  await until(() => heard.some((words) => /777: wood/.test(words)));
  assert.equal(learner.amounts.get('gold').kind, 'stock');
  // What changes right after a round began is its beginning and no news.
  await until(() => learner.now() > 9000);
  shown.Bag = '20/20';
  await until(() => heard.some((words) => /“Bag” is full \(20 of 20\)/.test(words)));
  assert.equal(heard.length, 2);
  assert.match(learner.amounts.told(learner.now()), /Bag 20\/20/);
  await learner.close();
});

test('looking for other numbers leaves most of the time to the game and only reads their places', async (t) => {
  // The points are known, so without other numbers only their place would be read.
  const number = { box: { x: 0.04, y: 0.25, width: 0.16, height: 0.024 }, label: 'Score', way: 1, usual: 10, start: 0, most: 500, values: [0, 10, 20, 30] }, shown = { Arrows: 30, Score: 10 }, cost = 150;
  const world = game(t, { shown, cost, clock: 1 }), { learner } = await world.begin();
  learner.number = learner.saved.number = number;
  learner.name(['Arrows: low 10']);
  learner.begin();
  await until(() => learner.amounts.get('arrows')?.value === 30);
  const from = world.looks.length, began = performance.now();
  await new Promise((resolve) => { setTimeout(resolve, 6000); });
  const since = world.looks.slice(from), own = since.filter(({ area }) => area && area.y < 0.2), share = own.length * cost / (performance.now() - began);
  assert.ok(own.length, 'Its place is read');
  assert.ok(since.filter(({ area }) => !area).length <= 2, 'The whole window is hardly read any more');
  assert.ok(share < 0.2, 'It takes ' + Math.round(share * 100) + '% of the time');
  await learner.close();
});
