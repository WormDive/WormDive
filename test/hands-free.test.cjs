const assert = require('node:assert/strict');
const test = require('node:test');
const { parseWake } = require('../src/wake-phrase.cjs');
const { SpeechSegmenter } = require('../src/ui/segmenter.js');

test('only speech addressed to WormDive becomes a command', () => {
  for (const [heard, command] of [
    ['WormDive, open Notepad.', 'open Notepad.'],
    ['Hey, worm dive. Open Notepad.', 'Open Notepad.'],
    ['Okay Warm Dive click Save', 'click Save'],
    ['And then we left. Hey Worm Drive, scroll down.', 'scroll down.'],
  ]) assert.deepEqual(parseWake(heard), { kind: 'command', text: command });
  for (const heard of ['Open Notepad.', 'The worm dived under the soil.', 'I like WormDive a lot.', 'Warm drinks are nice.', ''])
    assert.equal(parseWake(heard).kind, 'ignore', heard);
  assert.equal(parseWake('Hey WormDive.').kind, 'wake');
  assert.equal(parseWake('WormDive, stop.').kind, 'stop');
  assert.equal(parseWake('WormDive, stop the music in Spotify').kind, 'command');
});

test('the next phrase counts after the name is said alone', () => {
  assert.deepEqual(parseWake('Open Notepad.', true), { kind: 'command', text: 'Open Notepad.' });
  assert.equal(parseWake('never mind', true).kind, 'stop');
  assert.equal(parseWake('...', true).kind, 'ignore');
});

test('utterances are split on silence, keep their first word, and ignore clicks and steady noise', () => {
  const segmenter = new SpeechSegmenter();
  const feed = (seconds, amplitude) => {
    const found = [];
    for (let i = 0; i < seconds * 16000 / 1024; i++) {
      const clip = segmenter.push(Float32Array.from({ length: 1024 }, (_, n) => amplitude * Math.sin(n * 0.3)));
      if (clip) found.push(clip.length / 16000);
    }
    return found;
  };
  assert.deepEqual(feed(2, 0.001), []);
  assert.deepEqual(feed(2, 0.2), []);
  const [length, ...rest] = feed(2, 0.001);
  assert.deepEqual(rest, []);
  assert.ok(length > 2.7 && length < 3.5, 'Speech with its lead-in: ' + length);
  feed(1, 0.2);
  assert.equal(segmenter.soFar(), null, 'Nothing is offered mid-word');
  feed(0.4, 0.001);
  assert.ok(segmenter.soFar().length > 16000, 'A short pause offers what was said so far');
  assert.equal(segmenter.soFar(), null, 'Once per pause');
  feed(0.6, 0.001);
  assert.equal(segmenter.same, true);
  feed(0.12, 0.3);
  assert.deepEqual(feed(2, 0.001), [], 'A click is not speech');
  feed(40, 0.03);
  assert.deepEqual(feed(20, 0.03), [], 'A fan is not speech');
  assert.equal(new SpeechSegmenter({ maximum: 3 }).push(new Float32Array(1024)), null);
});
