const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppChoice, kindOf } = require('../src/app-choice.cjs');
const { largest, shapeOf, textOf, shapeEdit, pictureWork, layout, told, known } = require('../src/shapes.cjs');
const { parseCommand, leadingSteps } = require('../src/local-commands.cjs');

test('Friendly words before a request do not hide it', () => {
  for (const text of ['yo, what’s up? Draw a heart.', 'What’s going on? Draw a heart.', 'Hey man, how are you? Can you draw me a heart?', 'Good morning, draw a heart please', 'yo what’s up draw a heart', 'Skydive, what’s up? Draw a heart.'])
    assert.equal(parseCommand(text)?.[0].items?.[0].name, 'heart', text);
  assert.deepEqual(parseCommand('What’s up? Open Discord.'), [{ do: 'open_app', target: 'Discord' }]);
  assert.equal(leadingSteps('Hey, how’s it going? Open Paint and draw a cat').length, 1);
  for (const text of ['what’s going on?', 'what’s up with my PC?', 'how are you?', 'what’s new in Discord?', 'good morning']) assert.equal(parseCommand(text), null, text);
});

const PAINT = ['Oval', 'Rectangle', 'Rounded rectangle', 'Triangle', 'Right triangle', 'Right arrow', 'Left arrow', 'Four-point star', 'Five-point star', 'Six-point star', 'Oval callout', 'Heart', 'Lightning'];

test('Plain shapes need no AI, whatever they are and however they are said', () => {
  const brief = (text) => shapeOf(text)?.items.map(({ name, color, count, size, fill }) => [name, color, count, size, fill].join(' ')).join('; ');
  for (const [text, wanted] of [
    ['draw me a small blue star', 'star blue 1 0.4 true'], ['draw a blue small star', 'star blue 1 0.4 true'], ['Draw a circle in dark red in Paint', 'circle dark red 1 0.7 true'],
    ['draw a red circle and two big green squares', 'circle red 1 0.7 true; square green 2 1 true'], ['draw three hexagons', 'hexagon blue 3 0.7 true'], ['draw a 9-sided polygon', '9-sided polygon blue 1 0.7 true'],
    ['draw a seven-pointed star', 'seven-pointed star gold 1 0.7 true'], ['draw the outline of a triangle', 'triangle green 1 0.7 false'], ['draw an empty pink rhombus', 'diamond pink 1 0.7 false'],
    ['draw a speech bubble', 'callout blue 1 0.7 true'], ['draw a lightning bolt', 'lightning gold 1 0.7 true'], ['draw two crosses', 'cross blue 2 0.7 true'],
  ]) assert.equal(brief(text), wanted, text);
  assert.equal(told(shapeOf('draw an orange circle and three blue boxes')), 'an orange circle and three blue squares');
  assert.equal(shapeOf('draw a circle in Krita').app, 'Krita');
  assert.deepEqual(parseCommand('open Krita and draw a heart').map(({ app }) => app), [undefined, 'Krita']);
  for (const text of ['draw a house', 'draw a gear', 'draw a heart with an arrow through it', 'draw a circle around the button', 'draw a better heart', 'draw a star on this picture', 'draw a circle and a house', 'draw 40 stars', 'draw something', 'make a heart', 'draw a heart in it']) assert.equal(parseCommand(text), null, text);
  // An app that has a tool for it makes the word known, without a line of code about that app or shape.
  known.set('someapp', ['Rectangle', 'Gear', 'Speech cloud']);
  try { assert.equal(brief('draw a red gear'), 'gear red 1 0.7 true'); } finally { known.clear(); }
});

test('The tools of the app are used first, and an outline when it has none', () => {
  const tools = (text, offered = PAINT) => layout(shapeOf(text), 800, 500, offered)?.map(({ tool }) => tool ?? 'path');
  for (const [text, wanted] of [['draw a star', 'Five-point star'], ['draw a six-point star', 'Six-point star'], ['draw a circle', 'Oval'], ['draw a square', 'Rectangle'], ['draw an arrow', 'Right arrow'], ['draw a left arrow', 'Left arrow'],
    ['draw a triangle', 'Triangle'], ['draw a speech bubble', 'Oval callout'], ['draw a lightning bolt', 'Lightning'], ['draw an octagon', 'path'], ['draw an eight-point star', 'path']]) assert.deepEqual(tools(text), [wanted], text);
  assert.deepEqual(tools('draw a circle', ['Ellipse Tool', 'Rectangle Tool']), ['Ellipse Tool'], 'Other apps use other names');
  assert.equal(tools('draw a smiley').length, 4);
  assert.equal(tools('draw a speech bubble', []), undefined, 'Nothing fits, so the AI does it');
  for (const { box } of layout(shapeOf('draw five hearts'), 800, 500, PAINT)) assert.ok(box.x >= 0 && box.y >= 0 && box.toX <= 800 && box.toY <= 500);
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

test('Other people have other apps', async () => {
  const make = (installed, handlers = {}, chosen = []) => new AppChoice({ file: path.join(os.tmpdir(), 'wormdive-none', 'x.json'), installed: async () => installed, skip: async (name) => name === 'ChatGPT',
    handlers: async (types) => ({ names: types.flatMap((type) => handlers[type] ?? []), chosen }) });
  assert.equal((await make(['Inkpot'], { '.kra': ['Inkpot'] }).pick('draw')).app, 'Inkpot', 'Found by the files it opens');
  assert.equal((await make(['Happy Sketch', 'Notes']).pick('draw')).app, 'Happy Sketch', 'Found by its name');
  assert.equal((await make(['Excel', 'Gridly'], { '.xlsx': ['Excel', 'Gridly'] }, ['Gridly']).pick('sheet')).app, 'Gridly', 'The user chose it for these files');
  assert.equal((await make(['ChatGPT'], { '.xlsx': ['ChatGPT'] }, ['ChatGPT']).pick('sheet')).app, null);
  assert.deepEqual(await make(['Inkpot'], { '.kra': ['Inkpot'] }).kindFor('Inkpot'), 'draw');
});

test('Shapes are turned, and changed after they were drawn', () => {
  const items = shapeOf('draw a red star and a blue circle').items, first = (text) => shapeEdit(text, items)?.[0], second = (text) => shapeEdit(text, items)?.[1];
  assert.equal(shapeOf('draw an upside down triangle').items[0].turn, 180);
  assert.equal(shapeOf('draw a square rotated 45 degrees').items[0].turn, 45);
  assert.equal(shapeOf('draw a heart tilted to the left').items[0].turn, -20);
  assert.equal(first('make it bigger').size, 0.7 * 1.35);
  assert.ok(first('now make them a lot smaller please').size < 0.45);
  assert.equal(first('make it twice as big').size, 1);
  assert.equal(first('rotate it').turn, 90);
  assert.equal(first('rotate it 30 degrees counterclockwise').turn, -30);
  assert.equal(first('turn it upside down').turn, 180);
  assert.equal(first('flip it').flip, 'horizontal');
  assert.equal(first('make it dark green').color, 'dark green');
  assert.equal(first('move it to the left a little').right, -0.15);
  assert.deepEqual([first('make the circle yellow').color, second('make the circle yellow').color], ['red', 'yellow']);
  for (const text of ['make it better', 'turn it off', 'turn it up', 'make the window bigger', 'move it to the other screen', 'make it a house', 'close it', 'flip the page', 'rotate the screen']) assert.equal(shapeEdit(text, items), null, text);
  const [upright] = layout({ items: [{ ...items[0], name: 'arrow' }] }, 100, 100, []), [turned] = layout({ items: [{ ...items[0], name: 'arrow', turn: 90 }] }, 100, 100, []);
  assert.notEqual(upright.path, turned.path);
  assert.deepEqual(layout({ items: [{ name: 'gear', count: 1, size: 1, color: 'red', fill: true, turn: 90 }] }, 100, 100, ['Gear'])[0].after, { turn: 90, flip: undefined });
  assert.equal(layout({ items: [{ name: 'gear', count: 1, size: 1, color: 'red', fill: true, turn: 30 }] }, 100, 100, ['Gear']), null, 'Only the AI can do that');
});

test('The app in front turns and resizes a whole picture', () => {
  for (const [text, wanted] of [['Rotate this picture', { turn: 90 }], ['rotate the image to the left', { turn: -90 }], ['turn the photo upside down', { turn: 180 }], ['rotate the picture 270 degrees', { turn: -90 }], ['mirror my drawing', { flip: 'horizontal' }],
    ['flip the canvas vertically', { flip: 'vertical' }], ['resize the image to 50%', { percent: 50 }], ['make the picture half the size', { percent: 50 }], ['resize the photo to 800 x 600', { width: 800, height: 600 }]]) assert.deepEqual(pictureWork(text), wanted, text);
  for (const text of ['rotate the picture a bit', 'make the picture nicer', 'resize the window to 50%', 'flip a coin', 'turn the picture into a poster']) assert.equal(pictureWork(text), null, text);
});

test('Words for a picture come with their font, size, and style', () => {
  const text = (said) => textOf(said)?.items[0], look = (said) => { const { name, text: words, count, fill, size, ...rest } = text(said); return [words, size, rest]; };
  assert.deepEqual(look('Write "Happy Birthday" in big bold red letters in Paint'), ['Happy Birthday', 1, { color: 'red', bold: true }]);
  assert.deepEqual(look('write "Hi" in Comic Sans, size 72, bold red in Paint'), ['Hi', 0.7, { color: 'red', points: 72, font: 'Comic Sans', bold: true }]);
  assert.deepEqual(look('add the text Hello World in italic underlined blue to the picture'), ['Hello World', 0.7, { color: 'blue', italic: true, underline: true }]);
  assert.deepEqual(look('draw the words "Good night" with a gradient from red to blue'), ['Good night', 0.7, { color: 'red', toColor: 'blue' }]);
  assert.deepEqual(look('add the title Life in the City in the font Times New Roman to my drawing'), ['Life in the City', 0.7, { color: 'black', font: 'Times New Roman' }]);
  assert.equal(textOf('add the text "Hello" to the picture').here, true);
  assert.equal(textOf('write "Hi" in Krita').app, 'Krita');
  for (const said of ['write hello', 'type "hi" in Notepad', 'write "hi" in red', 'write a story about a dog', 'add a cat to the picture', 'put the picture on my desktop', 'draw a heart', 'type my name in the search box']) assert.equal(textOf(said), undefined, said);
  for (const said of ['write "Hi" in wobbly letters in Paint', 'write a poem in Paint']) assert.equal(textOf(said), null, said + ' is for the AI, and is not typed out');
  assert.deepEqual(look('Write "Hello Worms" in bold italic red Comic Sans in Paint'), ['Hello Worms', 0.7, { font: 'Comic Sans', color: 'red', bold: true, italic: true }]);
});

test('Written words are changed afterwards', () => {
  const items = textOf('write "Hello" in red in Paint').items, edit = (said) => shapeEdit(said, items)?.[0];
  assert.equal(edit('change the font to Impact').font, 'Impact');
  assert.equal(edit('make it size 40').points, 40);
  assert.equal(edit('change the font size to 24').points, 24);
  assert.equal(edit('make the font bigger').size, 0.7 * 1.35);
  assert.equal(shapeEdit('make it bigger', [{ ...items[0], points: 40 }])[0].points, 54);
  assert.deepEqual([edit('make it bold and italic').bold, edit('make it bold and italic').italic], [true, true]);
  assert.equal(shapeEdit('make it not bold', [{ ...items[0], bold: true }])[0].bold, false);
  assert.equal(edit('underline it').underline, true);
  assert.equal(edit('make the text blue').color, 'blue');
  assert.equal(edit('make it a gradient from red to blue').toColor, 'blue');
  assert.equal(edit('change it to say Goodbye Sam').text, 'Goodbye Sam');
  assert.equal(edit('move the text down').down, 0.35);
  for (const said of ['make it better', 'make it funnier', 'change the window', 'make it a house', 'turn it off']) assert.equal(edit(said), undefined, said);
  assert.equal(shapeEdit('change the font to Impact', shapeOf('draw a heart').items), null);
  const [shape] = layout({ items: edit('make it size 40') && shapeEdit('make it size 40', items) }, 800, 600, []);
  assert.deepEqual([shape.text, shape.points, shape.color], ['Hello', 40, '#' + shape.color.slice(1)]);
});
