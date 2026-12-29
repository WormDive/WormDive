const assert = require('node:assert/strict');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { Activity } = require('../src/activity.cjs');

test('The map knows where and when, but never what was typed', async () => {
  let x = 0, changes = 0;
  const activity = new Activity({ cursor: () => ({ x: x += 10, y: 5 }), onChange: () => changes++ }), bounds = { x: 100, y: 0, width: 1000, height: 500 };
  const click = activity.begin({ action: { type: 'click', x: 500, y: 500 }, bounds, control: { name: 'Save' }, app: 'notepad', task: 'first\nsave it' });
  await delay(130);
  click(true);
  const type = activity.begin({ action: { type: 'type', text: 'my secret' }, bounds });
  await delay(80);
  type(false);
  activity.begin({ action: { type: 'press', keys: ['ControlKey', 'S'] }, bounds })(true);
  const [first, typed, pressed] = activity.entries;
  assert.deepEqual([first.kind, first.what, first.x, first.y, first.app, first.task], ['click', 'Clicked “Save”', 600, 250, 'notepad', 'save it']);
  assert.ok(first.path.length > 2 && Math.abs(first.time - Date.now()) < 5000);
  assert.deepEqual([typed.what, typed.worked, pressed.what], ['Typed 9 characters', false, 'Pressed Ctrl+S']);
  assert.equal(typed.path.length, 1, 'The mouse belongs to the user while WormDive types');
  assert.ok(!JSON.stringify(activity.entries).includes('secret'));
  for (let index = 0; index < 1600; index++) activity.begin({ action: { type: 'move', x: 1, y: 1 }, bounds })(true);
  assert.equal(activity.entries.length, 1500);
  activity.clear();
  assert.equal(activity.entries.length, 0);
  assert.ok(changes > 1600);
});
