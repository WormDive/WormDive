const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const test = require('node:test');

// The day on which these tests take place, whenever they run
test.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 31, 10) });

const { DesktopPlan } = require('../src/desktop-plan.cjs');
const { Showing } = require('../src/showing.cjs');
const { Skills } = require('../src/skills.cjs');
const { Recipes, valid } = require('../src/recipes.cjs');
const { WatchMe } = require('../src/watch-me.cjs');

// The plan runs with a pretend desktop, and only the steps themselves are left out.
function planned(approvals, answer = true) {
  const asked = [], did = [], told = [], controller = {
    settings: { approvals }, native: { request: async () => null }, waitForFollowUp: async () => { did.push('waited'); }, pauseTask: () => did.push('paused'), message: (_, text) => told.push(text), require() {}, layoutChangedDuring: () => false, pausedDuring: () => false,
    askReview: async (session, question, signal, options) => { asked.push([question, !!options?.must]); return answer; },
  };
  const plan = new DesktopPlan(controller), own = plan.step.bind(plan);
  plan.state = async () => ({ own: false, app: 'x', foreground: '1' });
  plan.pause = async () => {};
  const session = { done: [], abort: new AbortController() };
  plan.step = async (_, step) => { did.push(step.do); return step.do === 'yours' ? own(session, step) : 'did it'; };
  return { asked, did, told, session, run: (steps) => plan.run(session, steps) };
}

test('A step that sends, pays, or deletes asks when it is repeated, whatever the setting', async () => {
  const buy = { do: 'click', target: 'Jetzt kaufen', ask: 'pay or order something' }, send = { do: 'send', text: 'Hi', person: 'Anna', ask: 'send or publish something' };
  for (const [approvals, step, count] of [['never', buy, 1], ['risky', buy, 1], ['always', buy, 1], ['never', send, 1], ['risky', send, 0]]) {
    const { asked, did, run } = planned(approvals);
    await run([{ do: 'wait', target: 'x' }, { ...step }]);
    assert.equal(asked.length, count, approvals + ' ' + step.do);
    assert.ok(asked.every(([, must]) => must));
    assert.ok(did.includes(step.do));
  }
  const { did, run } = planned('never', false), result = await run([{ ...buy }, { do: 'save' }]);
  assert.ok(result.declined && !did.includes('click') && !did.includes('save'));
});

test('The user enters a secret, and the steps go on after that', async () => {
  const { did, told, run } = planned('never'), result = await run([{ do: 'yours', target: 'Password' }, { do: 'press', keys: ['Return'] }]);
  assert.equal(result.stopped, undefined);
  assert.ok(did.indexOf('paused') < did.lastIndexOf('waited') && did.at(-1) === 'press');
  assert.match(told[0], /“Password” yourself, then say “continue”/);
});

test('From "watch me" to "do it again for Carla with tomorrow’s date"', async (t) => {
  const folder = fs.mkdtempSync(path.join(tmpdir(), 'wormdive-shown-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const skills = new Skills(path.join(folder, 'skills.json'), valid), recipes = new Recipes(skills), now = new Date(2026, 11, 31, 10).getTime(), looked = [];
  const showing = new Showing({
    now: () => now, record: async () => {}, watchMe: new WatchMe({ skills, recipes, now: () => now, place: async () => { looked.push(1); return null; } }), hides: async ({ title }) => title === 'Secret page',
    shown: () => recipes.list().filter(({ shown }) => shown), remove: async (id) => { skills.remove(id); await skills.save(); },
  });
  t.after(() => clearInterval(showing.timer));
  const window = { id: '1', title: 'Visits', app: 'clinic' }, field = (name) => ({ name, kind: 'field', near: [], inside: [] }), long = 'A long note about the visit. '.repeat(10).trim();
  await showing.start();
  for (const [i, event] of [{ what: 'click', button: 'left', times: 1, held: [], control: { name: 'New visit', kind: 'button' } }, { what: 'type', text: 'Anna', value: 'Anna', control: field('Patient') }, { what: 'type', text: '2026-12-31', value: '2026-12-31', control: field('Day') }, { what: 'type', text: long, value: long, control: field('Note') },
    { what: 'type', text: 'hidden words', control: field('Other'), window: { ...window, id: '2', title: 'Secret page' } }, { what: 'click', button: 'left', times: 1, held: [], x: 1, y: 1, control: { name: '', kind: 'custom' } }].entries()) showing.event({ n: i + 1, window, ...event });
  const answer = await showing.done();
  assert.ok(answer.includes(long), 'All of the text that would be kept is shown');
  assert.ok(!answer.includes('hidden words') && /private windows/.test(answer));
  assert.equal(looked.length, 1);
  assert.deepEqual(recipes.list(), []);
  // One part of it could not be seen, so it is the AI that does this one.
  assert.match(await showing.keep('enter a visit'), /enter a visit/);
  assert.match(showing.again('do it again with Carla', 0).note, /\{patient\}/);
  await showing.start('enter visit');
  for (const [i, event] of [{ what: 'type', text: 'Anna', value: 'Anna', control: field('Patient') }, { what: 'type', text: '2026-12-31', value: '2026-12-31', control: field('Day') }].entries()) showing.event({ n: i + 1, window, ...event });
  await showing.done();
  await showing.agree();
  const texts = (said) => showing.again(said, 0)?.steps?.slice(1).map(({ text }) => text);
  assert.deepEqual(texts('do it again for Carla with tomorrow’s date'), ['Carla', '2027-01-01']);
  assert.deepEqual(texts('same for Ben'), ['Ben', '2026-12-31']);
  assert.deepEqual(texts('do that again with the patient Ben and today'), ['Ben', '2026-12-31']);
  assert.equal(texts('do it again with Ben and Carla and the moon'), undefined);
  assert.equal(recipes.match('enter visit for Ben').steps[1].text, 'Ben');
  assert.match(showing.list(), /“enter visit”/);
  await showing.unlearn('enter visit', async () => true);
  assert.equal(recipes.match('enter visit for Ben'), null);
});
