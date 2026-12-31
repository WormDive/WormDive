const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { Self, asks } = require('../src/self.cjs');
const { WordSense } = require('../src/word-sense.cjs');
const { useSense } = require('../src/nearest.cjs');
const { wantsSetup } = require('../src/ai-setup.cjs');

const root = path.join(__dirname, '..'), read = (...file) => readFileSync(path.join(root, ...file), 'utf8');
const self = new Self({ guide: read('README.md'), window: read('src', 'ui', 'index.html') });
const sense = existsSync(path.join(root, 'build', 'meaning', 'words.bin'));
if (sense) useSense(new WordSense(path.join(root, 'build', 'meaning')));

test('its guide and its window are read as they are, and both come with the app', () => {
  assert.ok(self.guide.length > 100 && self.places.length > 150);
  assert.ok(self.guide.some(({ text }) => /Company: Grok/.test(text)));
  assert.ok(!self.guide.some(({ section, text }) => section === 'Develop' || /\]\(|\*\*/.test(text)));
  for (const { tab, part, id } of self.places) {
    assert.ok(tab);
    if (id) assert.ok(read('src', 'ui', 'index.html').includes('id="' + id + '"'), part + ' ' + id);
  }
  assert.ok(JSON.parse(read('package.json')).build.files.includes('README.md'));
});

test('a question about WormDive is told apart from the rest', () => {
  for (const text of ['What can you do?', 'hey what all can you do for me', 'what are your features', 'Who are you?', 'how do I use you', 'what can I say?', 'tell me what you can do']) assert.equal(asks(text), 'overview', text);
  for (const text of ['Where do I change your voice?', 'take me to your plugins', 'open your settings', 'how do I update you']) assert.equal(asks(text), 'where', text);
  for (const text of ['Hey, can you do meetings?', 'do you work with Firefox?', 'is my data private?', 'are you able to edit videos']) assert.equal(asks(text), 'can', text);
  for (const text of ['open Paint', 'write a poem', 'mute me', 'what a nice day', 'tell Sam what you can do for him tomorrow']) assert.equal(asks(text), null, text);
});

test('it takes somebody to the right page, and only when that is clear', { skip: !sense }, () => {
  for (const [text, where] of [
    ['where do I change your voice?', 'Voice'], ['where can I see your history?', 'History'], ['take me to your plugins', 'Plugins'], ['open your microphone settings', 'Voice > Sound'], ['how do I update you', 'About > Updates'],
    ['show me your connections', 'Connections'], ['where do I change your voice', 'Voice > Speaking'],
  ]) assert.equal(self.place(text)?.path.join(' > ').startsWith(where), true, text + ': ' + self.place(text)?.path);
  for (const text of ['how do I stop you', 'how do I change your name?', 'find your nearest pizza place', 'show me your favorite song', 'open your window and look outside', 'where do you live', 'how do I tell you apart from Siri']) assert.equal(self.place(text), null, text + ': ' + self.place(text)?.path);
});

test('it knows what it can do in many words, and does not claim what its guide does not say', { skip: !sense }, () => {
  for (const [text, says] of [
    ['can you translate a meeting?', /translat/i], ['do you work with Firefox?', /Firefox/], ['can you play games?', /game/i], ['can you control my email?', /mail/i], ['can you run on a Mac?', /no version for Mac/],
    ['can you make pictures?', /picture/i], ['what languages do you understand', /24 other European languages/], ['can you use Grok?', /Grok/], ['how do I stop you', /Esc/], ['can you lock my pc', /lock/],
    ['do you remember things about me?', /remember/i], ['hey, can you do meetings?', /people button/], ['are you free', /^WormDive itself is free/], ['do you need the internet?', /^Partly/], ['can you hear what my computer plays', /PC/],
  ]) assert.match(self.answer(text) ?? '', says, text);
  for (const text of ['can you fly a drone?', 'are you able to edit videos?', 'can you cook dinner', 'do you like jazz']) assert.equal(self.answer(text), null, text + ': ' + self.answer(text));
  assert.match(self.note('hey can you record my screen?'), /Voice > Recording/);
  assert.equal(self.note('write a letter to my landlord'), '');
  assert.ok(self.note('can you play games?').length < 2600);
});

test('with no AI, a few words are enough to log in, and a login somewhere else is not taken for it', () => {
  for (const text of ['log in', 'Login', 'Sign in.', 'sign me in', 'well, log in', 'I want to log in', 'can you log me in?', 'log me into my account', 'how do I log in', 'where do I sign in', 'get started', 'help me get started', 'set you up', 'how do I set this up',
    'I have a Claude subscription', 'I have ChatGPT Plus', 'use my ChatGPT account', 'it says I’m not logged in', 'why aren’t you working', 'what do I do first'])
    assert.equal(wantsSetup(text, true), true, text);
  for (const text of ['log in to Discord', 'open the login page of my bank', 'connect to the wifi', 'set up a meeting', 'sign in to Netflix', 'use my printer', 'connect my headphones', 'set up a timer', 'get started on my essay']) assert.equal(wantsSetup(text, true), false, text);
  // With an AI, the same few words can be about the page that is open.
  assert.equal(wantsSetup('log in'), false);
});
