const assert = require('node:assert/strict');
const test = require('node:test');
const { leadingSteps, parseCommand } = require('../src/local-commands.cjs');

test('Everyday work with windows, text, files, the mouse, and media needs no AI', () => {
  for (const text of [
    'minimize this', 'minimize Discord', 'minimize everything', 'minimize all my windows', 'make this window smaller', 'make it full screen', 'make Discord full screen',
    'make the window bigger', 'maximize it', 'maximize the window', 'blow it up to full size', 'put Discord away', 'hide Discord', 'hide this', 'hide everything',
    'get this out of the way', 'bring it back', 'bring Discord back', 'bring back the window', 'restore it', 'unminimize Discord', 'un-maximize this',
    'put it on the left', 'put Discord on the left side', 'snap Discord to the left', 'move it to the right side of the screen', 'move this window over to the left',
    'move the window to the right a little', 'put Chrome on the left and Discord on the right', 'put them side by side', 'put Chrome and Discord side by side',
    'split the screen with Chrome and Discord', 'move Discord to my other monitor', 'throw this on my second screen', 'move it to the other screen', 'center the window',
    'close all windows', 'close everything', 'close all the Chrome windows', 'close everything except Discord', 'switch windows', 'go to the last window', 'switch back',
    'show me all my windows', 'show the desktop', 'select all', 'select everything and copy it', 'highlight all of it', 'copy that', 'copy all of it',
    'copy this and paste it in Notepad', 'paste it here', 'paste it in', 'paste without formatting', 'cut that out', 'delete that', 'delete it', 'delete everything',
    'delete the last word', 'delete the last line', 'delete this line', 'backspace', 'backspace five times', 'erase that', 'undo', 'undo that please', 'scratch that',
    'redo that', 'make it bold', 'bold that', 'make this italic', 'underline it', 'go to the end', 'go to the beginning', 'go to the top of the page',
    'go to the end of the line', 'go down a line', 'new line', 'start a new line', 'press enter', 'hit tab twice', 'select the last word', 'select this line',
    'find the word hello', 'search for hello on this page', 'save it', 'save as test.txt', 'save this as notes', 'print it', 'new document', 'make a new file',
    'drag budget to documents', 'drag Budget into Documents', 'drag and drop Budget into Documents', 'move Budget to Documents',
    'move the budget file into my Documents folder', 'drag the window to the left', 'move the mouse to the middle', 'move the mouse up',
    'move the mouse a little to the right', 'click', 'click here', 'double click', 'right click', 'right click here', 'right click on Budget', 'double click on Budget',
    'hover over File', 'scroll down', 'scroll down a little bit', 'scroll down a lot', 'scroll up some more', 'keep scrolling', 'scroll to the bottom',
    'scroll all the way down', 'scroll all the way up', 'go to the top', 'go to the bottom', 'scroll left', 'scroll to the right', 'page down', 'rename it to test',
    'rename this file to budget two', 'rename Budget to Budget Two', 'make a new folder', 'create a new folder called Work', 'new folder', 'open the recycle bin',
    'new tab', 'open a new tab', 'close this tab', 'close the tab', 'reopen that tab', 'next tab', 'go to the first tab', 'go to the second tab', 'go to the last tab',
    'new window', 'open a new window', 'bookmark this', 'refresh', 'go back a page', 'go forward', 'zoom in', 'zoom out a bit', 'make the page bigger',
    'search this page for hello', 'open my history', 'open downloads', 'pause it', 'pause the video', 'play', 'play it', 'stop the music', 'skip this song', 'next song',
    'turn it up', 'turn it up a little', 'turn the volume down a bit', 'volume 50', 'set volume to 50', 'mute it', 'mute', 'unmute', 'mute my computer',
    'take a screenshot', 'open the start menu', 'open task manager', 'open the clipboard', 'open emojis',
  ]) for (const said of [text, 'Can you ' + text + ' for me please?', 'Um, okay, so just ' + text + '.', 'Why don’t you go ahead and ' + text + ' real quick?'])
    assert.ok(parseCommand(said), said);
});

test('What needs judgement still goes to the AI', () => {
  for (const text of [
    'make it smaller', 'make it bigger', 'put it in the middle', 'resize the window', 'make it half the screen', 'close all of them', 'lock my computer',
    'erase the last sentence', 'make the text bigger', 'select the word hello', 'replace hello with goodbye', 'change hello to goodbye', 'find hello', 'open a file',
    'drag the file to the folder', 'drag the slider to the right', 'drag it over there', 'click it', 'click and hold', 'delete Budget', 'copy Budget to Documents',
    'duplicate this tab', 'open an incognito window', 'turn the brightness up',
    'move the meeting to a better day', 'make it look nicer', 'put it in the message', 'hide your feelings', 'put milk on my shopping list', 'delete my account', 'delete the email from Sam',
    'play Bohemian Rhapsody', 'play a game with me', 'mute Sam', 'find me a good laptop', 'copy the first paragraph', 'click the word hello', 'center myself',
    'make the picture bigger', 'move it to the left', 'bring me back a coffee', 'select the best one', 'page the doctor', 'remove the background', 'clear my schedule', 'put it off until tomorrow',
  ]) assert.equal(parseCommand(text), null, text);
});

test('Another name in front changes nothing', () => {
  for (const text of ['Skydive, open paint, draw me a house.', 'Sky dive open Paint and draw a house', 'Hey WormDive, open Paint and draw me a house', 'Buddy, can you open Paint and draw a house?'])
    assert.equal(leadingSteps(text)[0]?.target.toLowerCase(), 'paint', text);
  assert.deepEqual(parseCommand('Open Computer Management'), [{ do: 'open_app', target: 'Computer Management' }]);
  assert.deepEqual(leadingSteps('Man, I love this open world game'), []);
  assert.deepEqual(leadingSteps('Computer Management is slow today'), []);
});

test('Each kind of action becomes the right step', () => {
  const cases = {
    'Put Chrome on the left and Discord on the right': [{ do: 'window', change: 'left', target: 'Chrome' }, { do: 'window', change: 'right', target: 'Discord' }],
    'Put this window in the top left corner': [{ do: 'window', change: 'top left' }],
    'Close everything except Discord': [{ do: 'window', change: 'close', every: true, except: 'Discord' }],
    'Close all the other windows': [{ do: 'window', change: 'close', every: true, except: '' }],
    'Drag Budget into Documents': [{ do: 'drag', target: 'Budget', onto: 'Documents' }],
    'Delete the last three words': [{ do: 'press', keys: ['ControlKey', 'Back'], field: true, count: 3 }],
    'Open Notepad and put it on the left': [{ do: 'open_app', target: 'Notepad' }, { do: 'window', change: 'left' }],
    'Minimize Chrome and maximize Discord': [{ do: 'window', change: 'minimize', target: 'Chrome' }, { do: 'window', change: 'maximize', target: 'Discord' }],
    'Move Discord to the left monitor': [{ do: 'window', change: 'move', display: 'left', target: 'Discord' }],
  };
  for (const [text, steps] of Object.entries(cases)) assert.deepEqual(parseCommand(text), steps, text);
});
