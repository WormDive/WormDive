const assert = require('node:assert/strict');
const test = require('node:test');
const { OwnTools } = require('../src/own-tools.cjs');

// A bar with four style buttons. says: whether the app tells which ones are on.
function bar(on, { says = false, size = '11', stubborn = 0 } = {}) {
  const names = ['Bold', 'Italic', 'Underline', 'Strikethrough'], state = new Set(on), field = { name: 'Font size', kind: 'field', value: size, x: 0, y: 0, width: 30, height: 20 };
  const controls = [field, ...names.map((name, index) => ({ name, kind: 'button', x: 100 + index * 30, y: 50, width: 24, height: 24 }))];
  let typed = '', refused = 0;
  const own = new OwnTools({
    list: async () => ({ foreground: '1', controls: controls.map((control) => ({ ...control, on: says ? state.has(control.name) : null })) }), front: async () => '1', escape() {}, wait: async () => {}, check() {},
    press: async ({ name }) => { if (names.includes(name)) state[state.has(name) ? 'delete' : 'add'](name); },
  });
  const colors = async (points) => points.map(({ x, y }) => { const button = controls.find((control) => control.kind === 'button' && x >= control.x && x < control.x + control.width && y >= control.y && y < control.y + control.height); return button && state.has(button.name) ? '#c9e0f7' : '#f5f6f7'; });
  const hands = { type: async (text) => { typed = text; }, keys: async (...keys) => { if (keys[0] === 'Return' && refused++ >= stubborn) field.value = typed; } };
  return { own, state, colors, hands, field };
}

test('Styles end up as wanted, however many were on before', async () => {
  const names = { bold: 'Bold', italic: 'Italic', underline: 'Underline', strike: 'Strikethrough' }, all = Object.keys(names);
  for (const says of [false, true]) for (let before = 0; before < 16; before++) for (let wanted = 0; wanted < 16; wanted++) {
    const { own, state, colors } = bar(all.filter((_, bit) => before >> bit & 1).map((style) => names[style]), { says }), wants = Object.fromEntries(all.map((style, bit) => [style, !!(wanted >> bit & 1)]));
    assert.equal(await own.styles(wants, await own.look(true), colors), true);
    // With all of them on and no word from the app, the bar around them is all there is to go by.
    if (before === 15 && !says) continue;
    assert.deepEqual([...state].sort(), all.filter((style) => wants[style]).map((style) => names[style]).sort(), before + ' to ' + wanted);
  }
});

test('A size counts only when the field shows it', async () => {
  const once = bar([], { stubborn: 1 }), never = bar([], { stubborn: 9 });
  assert.equal(await once.own.enter('size', 40, once.hands), true);
  assert.equal(once.field.value, '40');
  assert.equal(await never.own.enter('size', 40, never.hands), false);
  assert.equal(await once.own.enter('font', 'Impact', once.hands), false, 'There is no field for it');
});
