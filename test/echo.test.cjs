const { test } = require('node:test');
const assert = require('node:assert/strict');
const { heardOver, withoutEcho } = require('../src/echo.cjs');
const { SpeechSegmenter } = require('../src/ui/segmenter.js');

const reply = 'I opened Notepad and typed your list. Say WormDive, stop, if you want me to open the file again.';

test('WormDive does not answer its own voice', () => {
  for (const text of [
    reply, 'I opened notepad and typed your list', 'Say worm dive stop if you want me to', 'WormDive, stop', 'open the file again.',
    'I opened no pad and typed your list say warm dive stop', 'And typed the list. Say worm dive.',
  ]) assert.equal(heardOver(text, reply, 'WormDive'), null, text);
});

test('The user is heard over it', () => {
  for (const [text, own] of [
    ['Be quiet.', 'Be quiet.'], ['stop', 'stop'], ['Hold on.', 'Hold on.'], ['Hey WormDive, close the window.', 'Hey WormDive, close the window.'],
    ['I opened notepad and typed your be quiet', 'be quiet'], ['typed your list. Hey WormDive, play some music', 'Hey WormDive, play some music'],
  ]) assert.deepEqual(heardOver(text, reply, 'WormDive'), { text: own, ends: true }, text);
  assert.equal(heardOver('I opened Notepad and typed your list. Say "Wyrm Dive." Hey, Wyrm Dive, what do you remember? If you want me to open the file', reply, 'WormDive').text, 'Hey, Wyrm Dive, what do you remember');
  assert.deepEqual(heardOver('typed your list. No, I meant the other one', reply, 'WormDive'), { text: 'No, I meant the other one', ends: true }, 'A correction over the reply');
  // As it was heard: "Hmm" became "Come".
  assert.equal(heardOver('I said John, not Josh. Come, let me see.', 'Hmm, let me see.', 'WormDive').text, 'I said John, not Josh. Come');
  assert.equal(heardOver('I opened Notepad and typed your list. She is called Anna with two letters', reply, 'WormDive').text, 'She is called Anna with two letters');
  // Without an echo it is ordinary speech, and the usual rules decide.
  assert.deepEqual(heardOver('the weather is nice today', reply, 'WormDive'), { text: 'the weather is nice today', ends: false });
  assert.equal(heardOver('typed your list banana', reply, 'WormDive'), null, 'A misheard rest is not a request');
  assert.equal(heardOver('your list. Hey Jarvis, stop', reply, 'Jarvis').ends, true);
  assert.equal(withoutEcho('anything', '').own, 'anything');
});

test('Speech without a pause can be looked at in between', () => {
  const segmenter = new SpeechSegmenter();
  const loud = new Float32Array(1600).fill(0.2);
  let looks = 0;
  for (let i = 0; i < 45; i++) { segmenter.push(loud.slice()); if (segmenter.soFar(1)) looks++; }
  assert.equal(looks, 4);
});
