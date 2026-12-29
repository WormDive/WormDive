const assert = require('node:assert/strict');
const test = require('node:test');
const { SampleClock, MeetingSegmenter, EchoCheck } = require('../src/ui/meeting-audio.js');

const RATE = 16000;
const BLOCK = 1024;

// A steady row of values that look random and are the same at every run.
function noise(seed) {
  let state = seed;
  return () => (state = state * 16807 % 2147483647) / 2147483647 * 2 - 1;
}

// Something like speech: syllables of different length, loudness and tone.
function speech(seconds, seed) {
  const next = noise(seed);
  const samples = new Float32Array(Math.round(seconds * RATE));
  for (let start = 0; start < samples.length;) {
    const length = Math.round((0.12 + 0.12 * Math.abs(next())) * RATE);
    const loud = 0.05 + 0.25 * Math.abs(next());
    const tones = [350, 700, 1400, 2800].map((tone) => [tone * (1 + 0.1 * next()), Math.abs(next())]);
    for (let i = 0; i < length && start + i < samples.length; i++)
      samples[start + i] = loud * Math.sin(Math.PI * i / length) * tones.reduce((sum, [tone, part]) => sum + part * Math.sin(2 * Math.PI * tone * i / RATE), 0);
    start += length + Math.round(0.03 * RATE);
  }
  return samples;
}

function join(...parts) {
  const all = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.length; }
  return all;
}

const quiet = (seconds) => new Float32Array(Math.round(seconds * RATE));

function feed(segmenter, samples, each = () => {}) {
  const found = [];
  let now = 0;
  for (let start = 0; start + BLOCK <= samples.length; start += BLOCK) {
    const chunk = samples.slice(start, start + BLOCK);
    now = (start + BLOCK) / RATE * 1000;
    each(chunk, now);
    const piece = segmenter.push(chunk, now);
    if (piece) found.push(piece);
  }
  return { found, now };
}

test('an utterance tells when it was said', () => {
  const { found: [piece, ...rest] } = feed(new MeetingSegmenter(), join(quiet(2), speech(3, 5), quiet(2)));
  assert.deepEqual(rest, []);
  assert.ok(piece.began > 1400 && piece.began < 2100, 'Began: ' + piece.began);
  assert.ok(piece.ended > 5000 && piece.ended < 6200, 'Ended: ' + piece.ended);
  assert.ok(Math.abs(piece.ended - piece.began - piece.audio.length / RATE * 1000) < 0.001);
});

test('speech without a pause is cut at quiet moments and not one sample is lost', () => {
  const samples = join(quiet(1), speech(50, 11));
  const segmenter = new MeetingSegmenter();
  const { found, now } = feed(segmenter, samples);
  found.push(segmenter.finish(now));
  assert.ok(found.length >= 4);
  for (const { audio } of found) assert.ok(audio.length <= 15 * RATE, 'Seconds: ' + audio.length / RATE);
  for (let i = 1; i < found.length; i++) assert.ok(Math.abs(found[i].began - found[i - 1].ended) < 0.001, 'No gap and no overlap');
  const whole = join(...found.map(({ audio }) => audio));
  const start = Math.round(found[0].began / 1000 * RATE);
  assert.ok(start <= RATE, 'The first word is in it');
  assert.deepEqual(whole, samples.slice(start, start + whole.length));
  assert.equal(start + whole.length, Math.floor(samples.length / BLOCK) * BLOCK);
});

test('a short word right after a cut is kept, and silence after one is not an utterance', () => {
  for (const [length, pieces] of [[15.2, 2], [14.3, 1]]) {
    const { found } = feed(new MeetingSegmenter({ search: 0.5 }), join(quiet(1), speech(length, 11), quiet(3)));
    assert.equal(found.length, pieces, length + ' seconds');
    assert.ok(found.at(-1).ended >= (1 + length) * 1000, 'It has the last word');
  }
});

test('ending gives what was being said, once, and nothing when it was silent', () => {
  const segmenter = new MeetingSegmenter();
  assert.equal(segmenter.finish(0), null);
  const { now } = feed(segmenter, join(quiet(1), speech(2, 3)));
  assert.ok(segmenter.finish(now).audio.length >= 1.9 * RATE);
  assert.equal(segmenter.finish(now), null);
});

test('the clock follows the samples through bursts and is set right after a gap', () => {
  const clock = new SampleClock(RATE);
  assert.equal(clock.after(1600, 1000), 1100);
  assert.equal(clock.after(1600, 1300), 1200);
  assert.equal(clock.after(1600, 1300), 1300);
  assert.equal(clock.after(1600, 9000), 9000);
});

test('what the microphone hears from the speakers is an echo, and what the user says meanwhile is not', () => {
  const others = join(quiet(1), speech(4, 21), quiet(2));
  const microphone = (samples) => {
    const echo = new EchoCheck();
    const { found } = feed(new MeetingSegmenter(), samples, (_, now) => {
      const end = Math.round(now / 1000 * RATE);
      echo.hear(others.slice(end - BLOCK, end), now);
    });
    assert.ok(found.length);
    return found.map((piece) => echo.isEcho(piece));
  };
  const hiss = noise(9);
  // 120 ms late, quieter, dull and with a hiss.
  let before = 0;
  const heard = others.map((_, i) => {
    before += ((others[i - 1920] ?? 0) - before) * 0.5;
    return before * 0.3 + hiss() * 0.001;
  });
  assert.deepEqual(microphone(heard), [true]);
  const user = join(quiet(1), speech(4, 77), quiet(2));
  assert.deepEqual(microphone(user), [false]);
  assert.deepEqual(microphone(user.map((value, i) => value + heard[i] * 0.3)), [false], 'Both at once');
  const alone = new EchoCheck();
  const { found: [piece] } = feed(new MeetingSegmenter(), user, (_, now) => alone.hear(new Float32Array(BLOCK), now));
  assert.equal(alone.isEcho(piece), false, 'The desktop was silent');
});

test('with a speech detector, noise in a meeting ends a piece and is not one itself', () => {
  const segmenter = new MeetingSegmenter();
  const found = [];
  let now = 0;
  const run = (seconds, voice) => {
    for (let i = 0; i < seconds * 16000 / 1024; i++) {
      const piece = segmenter.push(Float32Array.from({ length: 1024 }, (_, n) => 0.2 * Math.sin(n * 0.3)), now += 64, voice);
      if (piece) found.push(piece.audio.length / 16000);
    }
  };
  run(20, false);
  assert.deepEqual(found, []);
  run(2, true);
  run(20, false);
  assert.equal(found.length, 1);
  assert.ok(found[0] > 2 && found[0] < 4, String(found[0]));
});
