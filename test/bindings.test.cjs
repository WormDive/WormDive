const test = require('node:test');
const assert = require('node:assert/strict');
const { parseBinding, checkBindings } = require('../src/bindings.cjs');
const { parseWake, parseFollowUp } = require('../src/wake-phrase.cjs');

test('Bindings cannot take over normal typing or each other', () => {
  assert.deepEqual(parseBinding('Control+Alt+H'), { key: 72, control: true, alt: true, shift: false, windows: false });
  for (const text of ['F8', 'Mouse4', 'RightControl', 'Control+Space']) assert.ok(parseBinding(text).key, text);
  for (const text of ['A', 'Shift+A', 'Space', 'Hyper+A', 'Control+', '', 'Control+Escape']) assert.throws(() => parseBinding(text), undefined, text);
  assert.deepEqual(checkBindings({ talk: 'F8', bubble: '' }).map(({ name }) => name), ['talk']);
  assert.throws(() => checkBindings({ talk: 'F8', bubble: 'F8' }), /already used/);
  assert.throws(() => checkBindings({ talk: 'Control+Shift+Space' }, ['Control+Shift+Space']), /already used/);
});

test('Any activation term works, with small mishearings of longer ones', () => {
  assert.deepEqual(parseWake('Jarvis, look this up.', false, 'Jarvis'), { kind: 'command', text: 'look this up.' });
  assert.deepEqual(parseWake('Hey Jarvas open Chrome', false, 'Jarvis'), { kind: 'command', text: 'open Chrome' });
  assert.deepEqual(parseWake('So hey, night owl, stop', false, 'Night Owl'), { kind: 'stop' });
  assert.deepEqual(parseWake('Nightowl open it', false, 'Night Owl'), { kind: 'command', text: 'open it' });
  assert.equal(parseWake('Max, open it', false, 'Max').kind, 'command');
  for (const text of ['Mix, open it', 'I told Max to open it']) assert.equal(parseWake(text, false, 'Max').kind, 'ignore', text);
  assert.equal(parseWake('WormDive, open it', false, 'Jarvis').kind, 'ignore');
  assert.equal(parseFollowUp('Jarvis, what is this?', 'Jarvis').kind, 'command');
});
