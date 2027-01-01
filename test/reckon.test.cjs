const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { reckon, digits } = require('../src/reckon.cjs');
const { textWork, changed, counted } = require('../src/text-work.cjs');
const { parseCommand } = require('../src/local-commands.cjs');
const { quiet } = require('../src/pc-words.cjs');
const { Pc } = require('../src/pc.cjs');

const now = new Date(2027, 0, 6, 15, 20).getTime(); // A Wednesday
const ask = (text, more) => reckon(text, { now, us: true, random: () => 0.4, ...more });
const target = (text) => parseCommand(text)?.map(({ do: what, target }) => what === 'pc' ? target : what).join();

test('Sums in words, units, and chance are worked out exactly', () => {
  for (const [text, answer] of [
    ['split 84 dollars between 3 people', 'That’s $28 each.'], ['Divide a hundred bucks by seven', 'That’s about $14.29 each.'], ['how much is 15% tip on 42.50', 'The tip is $6.38, which makes $48.88 in all.'],
    ['if the bill is 64 dollars what’s an 18 percent tip', 'The tip is $11.52, which makes $75.52 in all.'], ['20 percent off 80 dollars', 'That’s $64, so you save $16.'], ['what’s the square root of two', 'That’s about 1.414.'],
    ['what’s 2 to the power of 10', 'That’s 1,024.'], ['what’s 3/8 as a decimal', 'That’s 0.375.'], ['average of 4, 8 and 15', 'That’s 9.'], ['what’s 255 in hex', 'That’s FF in hex.'], ['what percent of 80 is 20', 'That’s 25%.'],
    ['how much is a quarter of 88', 'That’s 22.'], ['convert 5 miles to kilometers', 'That’s about 8.047 kilometers.'], ['how many ounces in a pound', 'That’s 16 ounces.'], ['how many ounces are in a cup', 'That’s 8 fluid ounces.'],
    ['72 fahrenheit in celsius', 'That’s about 22.2 degrees Celsius.'], ['what’s 100 degrees celsius in fahrenheit', 'That’s 212 degrees Fahrenheit.'], ['how many feet is 180 cm', 'That’s about 5.906 feet, or 5 feet 11.'],
    ['what’s 6\'2 in centimeters', 'That’s 187.96 centimeters.'], ['how heavy is 70 kilos in pounds', 'That’s about 154.32 pounds.'], ['half a mile in meters', 'That’s about 804.67 meters.'], ['three and a half hours in minutes', 'That’s 210 minutes.'],
    ['two hundred and five pounds in kilos', 'That’s about 92.986 kilograms.'], ['how many megabytes in 3 gigabytes', 'That’s 3,000 megabytes, or 3,072 the way Windows counts.'],
    ['flip a coin', 'Heads.'], ['roll a die', 'You rolled a 3.'], ['pick a number between 1 and 50', 'I picked 21.'],
  ]) assert.equal(ask(text), answer, text);
  assert.equal(digits('a hundred and ten'), '110');
  assert.equal(digits('four eight and twenty twenty'), 'four eight and twenty twenty');
});

test('Days, countdowns, and times elsewhere', () => {
  for (const [text, answer] of [
    ['how many days until christmas', 'It’s 353 days until Saturday, December 25.'], ['how many weeks until june 1', 'It’s 20 weeks and 6 days until Tuesday, June 1.'], ['how long until 6 pm', 'It’s 2 hours and 40 minutes until 6:00 PM.'],
    ['how many days since christmas', 'It’s 12 days since Friday, December 25, 2026.'], ['what day of the week was july 4th 1999', 'Sunday, July 4, 1999.'], ['when is thanksgiving this year', 'That’s Thursday, November 25.'],
    ['when is easter', 'That’s Sunday, March 28.'], ['what’s 90 days from today', 'That’s Tuesday, April 6.'], ['what will the date be in 3 weeks', 'That’s Wednesday, January 27.'], ['what’s the date tomorrow', 'Tomorrow is Thursday, January 7.'],
    ['what’s the date next friday', 'This Friday, January 8, and the one after that is January 15.'], ['what’s the date last friday', 'Last Friday, January 1.'], ['what week of the year is it', 'It’s week 1 of 2027, counted from Monday.'],
    ['how many days between june 1 and july 4', 'It’s 33 days from Tuesday, June 1 to Sunday, July 4.'], ['is 2028 a leap year', 'Yes, 2028 is a leap year.'], ['how old is someone born in 1987', 'That’s 39 or 40, depending on the birthday.'],
  ]) assert.equal(ask(text), answer, text);
  const noon = Date.UTC(2027, 0, 6, 12);
  assert.match(reckon('what time is it in tokyo', { now: noon }), /^It’s 9:00 PM/);
  assert.match(reckon('what’s the time in Germany right now', { now: noon }), /^It’s 1:00 PM/);
  // Several times in one country, and holidays that are on other days elsewhere
  assert.equal(ask('what time is it in the US'), null);
  assert.equal(ask('when is mother’s day', { us: false }), null);
  assert.equal(ask('how many days until february 30'), null);
});

test('Whatever needs a source or a thought is left to the AI', () => {
  for (const text of ['convert 100 euros to dollars', 'convert this file to pdf', 'how many calories in a banana', 'how many people live in tokyo', 'what time does the store close', 'when is my meeting', 'how long until my package arrives', 'how many days until the release',
    'how much is a ps5', 'how many lines of code are in my project', 'divide the work between us', 'roll the credits', 'flip the image', 'pick a good movie', 'what day is best for a meeting', 'what time is it on mars', 'how many miles to chicago', 'what is a cup', 'what is 5', 'what is 3 days',
    'how many cups of coffee is too many', 'what percent of people are left handed', 'how do I convert inches to cm in excel', 'turn this 5 page report into 1 page', 'convert 5 miles to pounds', 'what time is sunset']) assert.equal(ask(text), null, text);
});

test('The selected text is changed by fixed rules', () => {
  for (const [text, change] of [['capitalize this', 'first'], ['make that all caps', 'upper'], ['turn this into lowercase', 'lower'], ['make each word start with a capital', 'title'], ['sort these lines alphabetically', 'sort'], ['alphabetize this list', 'sort'],
    ['delete the blank lines', 'empty'], ['put quotes around this', 'quotes'], ['remove duplicate lines', 'double'], ['put it all on one line', 'join'], ['number these lines', 'numbers'], ['word count', 'count'], ['how many characters is this', 'count']]) {
    assert.equal(textWork(text)?.change, change, text);
    assert.equal(target(text), 'text', text);
  }
  for (const text of ['make this friendlier', 'fix the capitalization', 'sort my files by name', 'count the people in the picture', 'capitalize on this opportunity', 'sort my emails by date', 'remove the empty rows in the spreadsheet', 'number the pages', 'reverse the video', 'how many words should an essay have']) assert.equal(textWork(text), null, text);
  assert.equal(changed('b\r\na10\r\na2\r\n', 'sort'), 'a2\r\na10\r\nb\r\n');
  assert.equal(changed('one\n\n  \ntwo', 'empty'), 'one\ntwo');
  assert.equal(changed('the lord of the rings: a tale', 'title'), 'The Lord of the Rings: A Tale');
  assert.equal(changed('HELLO THERE. i am', 'sentence'), 'Hello there. I am');
  assert.equal(changed(' word ', 'quotes'), ' "word" ');
  assert.equal(changed('one \r\n two\r\n', 'join'), 'one two');
  assert.equal(changed('éclair', 'first'), 'Éclair');
  assert.equal(counted('Hello you, it’s 5.', 'words'), '4 words.');
  assert.equal(counted('Hi 👨‍👩‍👧', 'characters'), '4 characters, or 3 without spaces.');
});

test('Questions about how something is never change it', () => {
  for (const [text, expected] of [['am I muted', 'mic state'], ['is my mic on', 'mic state'], ['shut the music off', 'pause'], ['what’s the date next friday', 'answer'], ['what week of the year is it', 'answer'], ['put today’s date here', 'type'], ['use the speakers instead', 'speakers'],
    ['show me the last screenshot', 'download'], ['open the last pdf I downloaded', 'download'], ['is discord running', 'running'], ['clear the clipboard', 'clear clipboard'], ['put notepad next to chrome', 'window,window']]) assert.equal(target(text), expected, text);
  assert.deepEqual(parseCommand('drop the volume to a quarter'), [{ do: 'pc', target: 'volume', amount: 25 }]);
  assert.equal(parseCommand('skip two songs')[0].count, 2);
  assert.equal(parseCommand('make a folder named taxes on my desktop'), null);
  assert.equal(parseCommand('make a folder named taxes')[1].text, 'taxes');
  assert.equal(parseCommand('no more music in the video'), null);
  // They touch no window, so they work next to a task.
  for (const text of ['flip a coin', 'how many ounces in a pound', 'am I muted']) assert.equal(quiet(parseCommand(text)), true, text);
  assert.equal(quiet(parseCommand('make this all caps')), false);
});

test('The newest file of a kind is opened, and the microphone is only looked at', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-newest-')), opened = [], asked = [];
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  for (const [i, name] of ['old.pdf', 'new.pdf', 'photo.png'].entries()) { fs.writeFileSync(path.join(folder, name), 'x'); fs.utimesSync(path.join(folder, name), 1e9 + i, 1e9 + i); }
  let empty = false;
  const pc = new Pc({ now: () => now, downloads: folder, folder: () => folder, openFile: async (file) => { opened.push(path.basename(file)); }, emptyClipboard: () => { empty = true; }, native: { request: async (_, fields) => { asked.push(fields); return { level: 50, muted: true }; } } });
  // All were made just now, so only the kind decides here.
  assert.equal(await pc.do({ target: 'download', text: 'picture' }), 'Opened “photo.png”.');
  assert.match(await pc.do({ target: 'download', text: 'pdf' }), /Opened “(?:old|new)\.pdf”/);
  assert.equal(await pc.do({ target: 'download', text: 'video' }), 'Your Downloads folder has no video files.');
  assert.match(await pc.do({ target: 'mic state' }), /muted/);
  assert.deepEqual(asked, [{ act: 'volume', microphone: true }]);
  assert.equal(await pc.do({ target: 'answer', text: 'how many ounces in a pound' }), 'That’s 16 ounces.');
  await pc.do({ target: 'clear clipboard' });
  assert.equal(empty, true);
});

test('Selected text is read from the app and written over, and never guessed', async () => {
  const { DesktopPlan } = require('../src/desktop-plan.cjs'), typed = [];
  const run = (step, selection, kind = 'document') => DesktopPlan.prototype.changeText.call({
    ready: async () => ({}), controller: { require: () => {} }, press: async (_session, _frame, action) => { typed.push(action); },
    native: { request: async (what) => what === 'selection' ? selection : { kind } },
  }, {}, step, null);
  assert.equal(await run({ change: 'upper' }, 'hello'), 'put it in capitals');
  assert.deepEqual(typed.splice(0), [{ type: 'type', text: 'HELLO' }]);
  assert.equal(await run({ change: 'count', what: 'words' }, 'two words', 'link'), 'It has 2 words.');
  assert.equal(await run({ change: 'upper' }, 'HELLO'), 'It was like that already.');
  await assert.rejects(run({ change: 'upper' }, null), /No text is selected/);
  await assert.rejects(run({ change: 'upper' }, 'hello', 'link'), /cannot be changed here/);
  assert.equal(typed.length, 0);
});
