const assert = require('node:assert/strict');
const test = require('node:test');
const { Talking, evidence, lasting, nameAt, plainName } = require('../src/talking.cjs');

const PEOPLE = ['Sam Rivera', 'Ann Lee', 'Jörg Müller', '李娜'];
const tile = (i) => ({ x: 100 + (i % 2) * 420, y: 100 + Math.floor(i / 2) * 260, width: 400, height: 240 });
// The same numbers in every run.
function dice(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }

// Plays a call to the tracker: who talks when, and what the app shows for it.
function call({ turns, seconds, people = PEOPLE, shown = people, late = 200, linger = 200, extra = () => [], text = null, mark = true, self = null, seed = 7 }) {
  const talking = new Talking(), random = dice(seed);
  const outlines = [];
  const outline = (box, color) => {
    let known = outlines.find((one) => one.x === box.x && one.y === box.y && one.width === box.width && one.color === color);
    if (!known) outlines.push(known = { id: outlines.length + 1, color, ...box });
    return known.id;
  };
  const speaks = (name, at) => turns.some(([from, to, ...names]) => names.includes(name) && at >= from * 1000 && at < to * 1000);
  const lit = (name, at) => turns.some(([from, to, ...names]) => names.includes(name) && at >= from * 1000 + late && at < to * 1000 + linger);
  for (let start = 0; start < seconds * 1000; start += 1000) {
    const samples = [], names = [];
    const items = (at) => people.map((name, i) => ({ id: '1.' + i, name: text ? text(name, lit(name, at)) : name, state: '', kind: 'ListItem', ...tile(i) }));
    if (start === 0 || text) names.push({ at: start, items: items(start) }, { at: start + 500, items: items(start + 500) });
    for (let at = start; at < start + 1000; at += 100) {
      const on = mark ? people.flatMap((name, i) => shown.includes(name) && lit(name, at) ? [outline(tile(i), '#23a55a')] : []) : [];
      on.push(...extra(at, random).map(([box, color]) => outline(box, color)));
      const others = people.concat('Hidden').some((name) => name !== self && speaks(name, at));
      samples.push({ at, sound: others && random() > 0.15 ? 0.1 + random() * 0.3 : 0, microphone: self && speaks(self, at) ? 0.2 : 0, on });
    }
    talking.add({ window: '5', names, outlines: outlines.map((one) => ({ ...one })), samples });
  }
  return talking;
}
const names = (talking, from, to) => talking.who(from * 1000, to * 1000).map((entry) => entry.name);
const TURNS = [[1, 4, 'Sam Rivera'], [6, 9, 'Ann Lee'], [11, 13, 'Sam Rivera'], [15, 18, 'Jörg Müller'], [20, 22, '李娜'], [24, 27, 'Ann Lee'], [29, 31, 'Sam Rivera']];

test('A mark that comes and goes with the sound gives every line its name', () => {
  const talking = call({ turns: TURNS, seconds: 33 });
  for (const [from, to, name] of TURNS) assert.deepEqual(names(talking, from, to), [name]);
  assert.ok(talking.who(1000, 4000)[0].sure > 0.9);
});

test('Two people at once are both named', () => {
  const talking = call({ turns: [...TURNS, [33, 37, 'Sam Rivera', 'Ann Lee']], seconds: 40 });
  assert.deepEqual(names(talking, 33, 37).sort(), ['Ann Lee', 'Sam Rivera']);
});

test('Moving pictures and other blinking outlines are not talking', () => {
  // A video that shows an outline now and then, a blinking badge, and a selection box that stays.
  const extra = (at, random) => [
    ...(random() < 0.3 ? [[{ x: 600, y: 150, width: 60, height: 60 }, '#' + ['c04020', '2040c0', '909090'][Math.floor(random() * 3)]]] : []),
    ...(Math.floor(at / 1700) % 2 ? [[tile(3), '#ff0000']] : []),
    [tile(1), '#ffffff'],
  ];
  const talking = call({ turns: TURNS, seconds: 33, extra });
  for (const [from, to, name] of TURNS) assert.deepEqual(names(talking, from, to), [name]);
  for (let seed = 1; seed <= 40; seed++) assert.deepEqual(names(call({ turns: TURNS, seconds: 33, extra, mark: false, seed: seed * 991 }), 0, 33), []);
});

test('Somebody who is not in view gets no name, and the others keep theirs', () => {
  const turns = [...TURNS, [33, 36, 'Hidden'], [38, 41, 'Hidden']];
  const talking = call({ turns, seconds: 43 });
  assert.deepEqual(names(talking, 33, 36), []);
  assert.deepEqual(names(talking, 38, 41), []);
  assert.deepEqual(names(talking, 24, 27), ['Ann Lee']);
});

test('Without a mark, or before there is enough to go on, nobody is named', () => {
  assert.deepEqual(names(call({ turns: TURNS, seconds: 33, mark: false }), 0, 33), []);
  assert.deepEqual(names(call({ turns: TURNS, seconds: 5 }), 0, 5), []);
  // Sound that never stops proves nothing.
  assert.deepEqual(names(call({ turns: [[0, 30, 'Hidden'], ...TURNS], seconds: 30 }), 0, 30), []);
  assert.deepEqual(new Talking().who(0, 1000), []);
});

test('A name or state that changes with the sound works in any language', () => {
  for (const text of [
    (name, on) => name + (on ? ', speaking' : ''),
    (name, on) => name + (on ? ', speaking' : ', not speaking'),
    (name, on) => name + (on ? ' (spricht gerade)' : ' (stumm)'),
    (name, on) => name + (on ? ' 正在讲话' : ''),
  ]) {
    const talking = call({ turns: TURNS, seconds: 33, mark: false, text });
    for (const [from, to, name] of TURNS) assert.deepEqual(names(talking, from, to), [name], text('x', true));
  }
});

test('The user’s own mark follows the microphone and never names the others’ sound', () => {
  const talking = call({ turns: [...TURNS, [33, 36, '李娜'], [38, 41, '李娜'], [43, 46, 'Ann Lee', '李娜']].filter((turn) => turn[0] !== 20), seconds: 48, self: '李娜' });
  assert.equal(talking.self(), '李娜');
  assert.deepEqual(names(talking, 43, 46), ['Ann Lee']);
});

test('An outline gets the name of its tile, its label, its row, or the label next to it', () => {
  const ring = { x: 100, y: 100, width: 40, height: 40 };
  const item = (name, kind, x, y, width, height) => ({ id: name, name, kind, x, y, width, height });
  assert.equal(nameAt(ring, [item('Call with friends', 'List', 80, 0, 300, 800), item('Sam', 'ListItem', 90, 96, 240, 48)]), 'Sam');
  assert.equal(nameAt(ring, [item('Sam', 'Text', 150, 110, 60, 20), item('Ann', 'Text', 150, 160, 60, 20)]), 'Sam');
  assert.equal(nameAt({ x: 0, y: 0, width: 400, height: 240 }, [item('Mute Sam', 'Button', 340, 10, 50, 50), item('Sam', 'Text', 10, 210, 60, 20)]), 'Sam');
  assert.equal(nameAt(ring, [item('Settings', 'Button', 150, 100, 40, 40)]), '');
  assert.equal(plainName('Sam, muted', ['Ann, muted']), 'Sam');
  assert.equal(plainName('Rivera, Sam', ['Lee, Ann']), 'Rivera, Sam');
  assert.equal(nameAt(ring, [item('Call', 'List', 0, 0, 900, 700), item('Ann', 'ListItem', 500, 0, 400, 300), item('Sam', 'ListItem', 0, 0, 400, 300), item('Mute', 'Button', 340, 10, 50, 50)]), 'Sam');
  assert.equal(evidence(5, 5, 5, 5), 0);
  assert.ok(evidence(4, 0, 0, 4) > 7);
});

test('Names in stylized letters or symbols stay exactly as the app gives them', () => {
  const odd = ['! 𝖗𝖔0𝖙𝖎', '★彡☾彡★', 'ᴀɴɴ | ᴇᴜ (she)', '꧁༒☬ 𝓢𝓪𝓶 ☬༒꧂', '~', '...'];
  const ring = { x: 26, y: 100, width: 24, height: 24 };
  for (const name of odd) {
    assert.equal(nameAt(ring, [{ id: '1', name, kind: 'Text', x: 58, y: 104, width: 50, height: 16 }, { id: '2', name: '☾彡★', kind: 'Text', x: 58, y: 140, width: 50, height: 16 }]), name);
    assert.equal(lasting([name, name + ', speaking']), name);
  }
  assert.equal(lasting(['★彡☾彡★, speaking', '★彡☾彡★, not speaking']), '★彡☾彡★');
  assert.equal(lasting(['Sam sleeping', 'Sam speaking']), 'Sam');
  assert.equal(lasting(['Speaking: 𝓢𝓪𝓶', '𝓢𝓪𝓶']), '𝓢𝓪𝓶');
  const people = odd.slice(0, 4), turns = [0, 1, 2, 3, 0, 1].map((who, i) => [1 + i * 5, 4 + i * 5, people[who]]);
  for (const text of [null, (name, on) => name + (on ? ', speaking' : '')]) {
    const talking = call({ turns, seconds: 32, people, text, mark: !text });
    for (const [from, to, name] of turns) assert.deepEqual(names(talking, from, to), [name]);
  }
});
