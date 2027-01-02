const assert = require('node:assert/strict');
const test = require('node:test');
const plans = require('../src/desktop-plan.cjs');

const Plan = plans.DesktopPlan ?? Object.values(plans).find((one) => typeof one === 'function' && one.prototype?.waitFor);
// shows: the words in the picture after so many milliseconds. The clock of the test runs on its own.
async function wait(t, shows, seconds = 10) {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const pass = async (_session, _signal, time) => { now += Math.max(time, 50); };
  const plan = Object.assign(Object.create(Plan.prototype), { controller: { require() {} }, controls: async () => ({ title: 'x', text: '', controls: [], foreground: '1', slow: true }), pause: pass, news: pass,
    picture: async () => ({ words: shows(now - 1000).map((text, i) => ({ text, x: 10, y: 40 * i, width: 90, height: 20 })) }) });
  const error = await plan.waitFor({}, 'Ready up', seconds, null).then(() => null, (wrong) => wrong);
  t.mock.restoreAll();
  return { error, took: now - 1000 };
}
const lobby = ['Training', 'Ranked', 'Settings', 'Friends'], rewards = ['Rewards', 'Next level', 'Your score', 'Share it'];

test('a wait ends early when another screen came instead, and not while something loads or nothing has come yet', async (t) => {
  const other = await wait(t, (time) => time < 1500 ? lobby : rewards);
  assert.match(other.error.message, /something else came instead.*Rewards/);
  assert.ok(other.error.absent && other.took < 6500, String(other.took));
  for (const shows of [() => lobby, (time) => time < 1500 ? lobby : ['Loading', 'Tip of the day', 'Jump twice', 'Map one'], (time) => ['First ' + 'abcdefghijklmnopq'[Math.floor(time / 1000)].repeat(4), 'Second ' + 'abcdefghijklmnopq'[Math.floor(time / 1000)].repeat(5), 'Third ' + 'abcdefghijklmnopq'[Math.floor(time / 1000)].repeat(6)]])
    assert.ok((await wait(t, shows)).took >= 10_000);
  assert.ok((await wait(t, (time) => time < 1500 ? lobby : rewards, 60)).took >= 60_000, 'A long time was given on purpose');
  assert.equal((await wait(t, (time) => time < 4000 ? lobby : ['Ready up'])).error, null);
});
