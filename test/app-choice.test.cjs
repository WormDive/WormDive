const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppChoice, kindOf } = require('../src/app-choice.cjs');
const { largest, shapeOf } = require('../src/shapes.cjs');
const { parseCommand, leadingSteps } = require('../src/local-commands.cjs');

test('Friendly words before a request do not hide it', () => {
  for (const text of ['yo, what’s up? Draw a heart.', 'What’s going on? Draw a heart.', 'Hey man, how are you? Can you draw me a heart?', 'Good morning, draw a heart please', 'yo what’s up draw a heart', 'Skydive, what’s up? Draw a heart.'])
    assert.equal(parseCommand(text)?.[0].shape, 'heart', text);
  assert.deepEqual(parseCommand('What’s up? Open Discord.'), [{ do: 'open_app', target: 'Discord' }]);
  assert.equal(leadingSteps('Hey, how’s it going? Open Paint and draw a cat').length, 1);
  for (const text of ['what’s going on?', 'what’s up with my PC?', 'how are you?', 'what’s new in Discord?', 'good morning']) assert.equal(parseCommand(text), null, text);
});

test('One plain shape needs no AI, a picture does', () => {
  assert.deepEqual(shapeOf('draw me a small blue star'), { shape: 'star', color: 'blue', size: 0.35 });
  assert.equal(shapeOf('Draw a circle in dark red in Paint').color, 'dark red');
  assert.equal(parseCommand('open Paint and draw a heart').length, 2);
  for (const text of ['draw a house', 'draw a heart with an arrow through it', 'draw two hearts', 'draw a heart in Krita', 'open Krita and draw a heart', 'draw a circle around the button', 'draw a better heart', 'draw a star on this picture']) assert.equal(parseCommand(text), null, text);
  assert.deepEqual(largest([[1, 1, 0, 0], [1, 1, 1, 1], [0, 1, 1, 1], [0, 1, 1, 1]].map((row) => row.map(Boolean))), { x: 1, y: 1, width: 3, height: 3 });
});

test('Work without an app gets one, unless the place is named', () => {
  for (const [text, kind] of [['draw me a fox', 'draw'], ['yo, sketch a castle', 'draw'], ['What’s up? Paint a sunset', 'draw'], ['make a spreadsheet of my bills', 'sheet'], ['create a presentation about cats', 'slides']]) assert.equal(kindOf(text), kind, text);
  for (const text of ['draw a fox in Krita', 'draw a fox on this', 'draw a conclusion', 'how do I draw a fox?', 'what is a spreadsheet?', 'draw a fox on the whiteboard', 'paint is a bad app', 'open Discord']) assert.equal(kindOf(text), null, text);
});

test('An app is turned down without an argument, and asked about once', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-choice-')), file = path.join(folder, 'app-choices.json');
  const open = () => new AppChoice({ file, installed: async () => ['Paint', 'Paint 3D', 'Discord', 'Microsoft Excel', 'Aseprite'] });
  try {
    const choices = open();
    assert.deepEqual(await choices.pick('draw'), { app: 'Paint' });
    assert.equal((await choices.pick('sheet')).app, 'Microsoft Excel');
    assert.deepEqual(await choices.learn('No, I don’t want to do it with this.', { kind: 'draw', app: 'Paint' }), { kind: 'draw', avoid: 'Paint' });
    assert.deepEqual(await open().pick('draw'), { app: 'Paint 3D' });
    assert.deepEqual(await choices.learn('I don’t like that app', { kind: 'draw', app: 'Paint 3D' }), { kind: 'draw', avoid: 'Paint 3D' });
    const { denied } = await choices.pick('draw');
    assert.deepEqual(denied, ['Paint', 'Paint 3D']);
    const asked = choices.question('draw', denied);
    assert.match(asked.text, /turned down Paint and Paint 3D.*Paint still suits this best/);
    // Not a second time, whatever the answer was.
    assert.deepEqual(await open().pick('draw'), { app: null });
    choices.accept('draw', null);
    assert.deepEqual(await choices.pick('draw'), { app: null, site: true });
    assert.deepEqual(await choices.learn('use Paint again', null), { kind: 'draw', use: 'Paint' });
    assert.deepEqual(await open().pick('draw'), { app: 'Paint' });
    assert.deepEqual(await choices.learn('I don’t like Paint, use Aseprite instead', { kind: 'draw', app: 'Paint' }), { kind: 'draw', use: 'Aseprite', avoid: 'Paint' });
    assert.deepEqual(await choices.pick('draw'), { app: 'Aseprite' });
    assert.equal((await choices.learn('always use Paint for drawing', null)).use, 'Paint');
    for (const text of ['I don’t like it', 'I don’t like that', 'I don’t like Discord', 'open Paint', 'draw a cat', 'use a darker blue instead', 'I don’t want to go', 'don’t use so much red'])
      assert.equal(await choices.learn(text, text.includes('Discord') || text.includes('open') ? null : { kind: 'draw', app: 'Paint' }), null, text);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});
