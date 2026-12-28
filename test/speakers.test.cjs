const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { inspect } = require('node:util');
const test = require('node:test');
const { Speakers, VoicePrints } = require('../src/speakers.cjs');

const SIZE = 192;

// Repeatable random numbers, so a failure can be repeated.
function random(seed) {
  const next = () => {
    seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  const vector = () => {
    const values = Array.from({ length: SIZE }, normal);
    const length = Math.hypot(...values);
    return values.map((value) => value / length);
  };
  return { next, vector };
}

const mix = (a, b, share) => a.map((value, i) => value * Math.sqrt(1 - share * share) + b[i] * share);

// A meeting where the "model" gives whatever print the test put in line.
function meeting(options = {}) {
  let clock = 0;
  let print;
  const changes = [];
  const speakers = new Speakers({ embed: async () => print, onChange: (change) => changes.push(change), ...options });
  const say = (vector, name, seconds = 4) => {
    print = vector;
    clock += 5000;
    return speakers.assign({ audio: new Float32Array(Math.round(seconds * 16000)), name, began: clock });
  };
  return { speakers, say, changes };
}

test('2 to 8 people are told apart, with noise in every utterance', async () => {
  for (let people = 2; people <= 8; people++) for (let seed = 1; seed <= 10; seed++) {
    const { next, vector } = random(people * 100 + seed);
    const { speakers, say } = meeting();
    const voices = Array.from({ length: people }, vector);
    const ids = new Map();
    for (let i = 0; i < people * 12; i++) {
      const who = i < people ? i : Math.floor(next() * people);
      const { id, name, sure } = await say(mix(voices[who], vector(), 0.6));
      if (!ids.has(who)) ids.set(who, id);
      assert.equal(id, ids.get(who), people + ' people, seed ' + seed + ', utterance ' + i);
      assert.equal(name, 'Speaker ' + (who + 1));
      assert.equal(sure, true);
    }
    assert.equal(speakers.list().length, people);
  }
});

test('A voice that slowly changes stays the same person', async () => {
  const { vector } = random(1);
  const [start, end, other] = [vector(), vector(), vector()];
  const { speakers, say } = meeting();
  for (let i = 0; i <= 60; i++) {
    assert.equal((await say(mix(mix(start, end, i / 60), vector(), 0.4))).id, 1, 'utterance ' + i);
    assert.equal((await say(mix(other, vector(), 0.4))).id, 2);
  }
  assert.equal(speakers.list().length, 2);
});

test('A name is learned from two hints, and one wrong hint changes nothing', async () => {
  const { vector } = random(2);
  const [sam, ana] = [vector(), vector()];
  const { speakers, say, changes } = meeting();
  assert.equal((await say(sam, 'Sam')).name, 'Speaker 1');
  assert.equal((await say(sam, 'Sam')).name, 'Sam');
  assert.deepEqual(changes, [{ id: 1, name: 'Sam' }], 'Earlier lines can be corrected');
  assert.deepEqual(await say(sam, 'Ana'), { id: 1, name: 'Sam', sure: true });
  assert.deepEqual(await say(sam), { id: 1, name: 'Sam', sure: true });
  // The first hint is wrong here.
  assert.equal((await say(ana, 'Sam')).id, 2);
  assert.notEqual((await say(ana, 'Ana')).name, 'Sam');
  assert.deepEqual(await say(ana, 'Ana'), { id: 2, name: 'Ana', sure: true });
  for (let i = 0; i < 4; i++) await say(ana, 'Ana B');
  assert.deepEqual(speakers.list().map(({ name }) => name), ['Sam', 'Ana B'], 'A changed name is learned');
});

test('Many hints with one in five wrong still give the right names', async () => {
  for (let seed = 1; seed <= 20; seed++) {
    const { next, vector } = random(seed);
    const people = ['Ana', 'Bo', 'Cy', 'Di'];
    const voices = people.map(vector);
    const { speakers, say } = meeting();
    for (let i = 0; i < 80; i++) {
      const who = i % 4;
      await say(mix(voices[who], vector(), 0.5), people[next() < 0.2 ? Math.floor(next() * 4) : who]);
    }
    assert.deepEqual(speakers.list().map(({ name }) => name), people, 'seed ' + seed);
  }
});

test('A name from the user stays, whatever the hints say', async () => {
  const { vector } = random(3);
  const sam = vector();
  const { speakers, say, changes } = meeting();
  await say(sam);
  assert.deepEqual(speakers.rename(1, '  Sam\n Lee '), { id: 1, name: 'Sam Lee' });
  assert.deepEqual(changes, [{ id: 1, name: 'Sam Lee' }]);
  for (let i = 0; i < 5; i++) assert.equal((await say(sam, 'sam_99')).name, 'Sam Lee');
  assert.equal(speakers.rename(1, '').name, 'sam_99', 'No name goes back to the learned one');
  assert.throws(() => speakers.rename(9, 'Bo'), /not in this meeting/);
});

test('Two ids found to be one voice are joined, and the old id still works', async () => {
  const { vector } = random(4);
  const [voice, noise, other] = [vector(), vector(), vector()];
  const { speakers, say, changes } = meeting();
  await say(other);
  assert.equal((await say(mix(voice, noise, 0.95))).id, 2, 'A poor recording');
  assert.equal((await say(voice)).id, 3);
  assert.equal((await say(mix(voice, noise, 0.7))).id, 2, 'Now both are clearly the same');
  for (let i = 0; i < 4; i++) await say(mix(voice, noise, 0.6));
  assert.equal(speakers.list().length, 2);
  assert.deepEqual(speakers.get(3), { id: 2, name: 'Speaker 2' });
  assert.ok(changes.some(({ id, joined }) => id === 2 && joined === 3));
});

test('Giving a voice the name of another one joins them', async () => {
  const { vector } = random(5);
  const [near, far] = [vector(), vector()];
  const { speakers, say } = meeting();
  await say(near);
  await say(far);
  speakers.rename(1, 'Sam');
  assert.deepEqual(speakers.rename(2, 'sam'), { id: 1, name: 'sam' });
  assert.equal((await say(near)).id, 1);
  assert.equal((await say(far)).id, 1, 'Both recordings of the voice are kept');
});

test('Two people with different names are never joined, however alike they sound', async () => {
  const { vector } = random(6);
  const [voice, own] = [vector(), vector()];
  const twin = mix(voice, own, 0.7);
  const { speakers, say } = meeting({ limits: { same: 0.8 } });
  for (let i = 0; i < 6; i++) {
    await say(voice, 'Ana');
    await say(twin, 'Bea');
  }
  assert.deepEqual(speakers.list().map(({ name }) => name), ['Ana', 'Bea']);
});

test('A very short utterance goes to a known voice, as not sure', async () => {
  const { vector } = random(7);
  const [sam, ana] = [vector(), vector()];
  const { speakers, say } = meeting();
  await say(sam);
  await say(ana);
  assert.deepEqual(await say(vector(), undefined, 0.8), { id: 2, name: 'Speaker 2', sure: false }, 'The last voice');
  assert.deepEqual(await say(sam, undefined, 0.8), { id: 1, name: 'Speaker 1', sure: false }, 'The nearest voice');
  assert.deepEqual(await say(vector(), undefined, 0.2), { id: 1, name: 'Speaker 1', sure: false });
  assert.equal(speakers.list().length, 2);
  const first = meeting();
  assert.deepEqual(await first.say(vector(), undefined, 0.8), { id: 1, name: 'Speaker 1', sure: false });
  assert.deepEqual(await first.say(sam), { id: 1, name: 'Speaker 1', sure: true }, 'No person is made for the short start');
});

test('A short word from someone only the app knows gets that name, and joins the voice later', async () => {
  const { vector } = random(8);
  const [sam, ana] = [vector(), vector()];
  const { speakers, say } = meeting();
  await say(sam, 'Sam');
  await say(sam, 'Sam');
  const { id, name } = await say(vector(), 'Ana', 0.4);
  assert.equal(name, 'Ana');
  await say(ana, 'Ana');
  assert.deepEqual(await say(ana, 'Ana'), { id, name: 'Ana', sure: true });
  assert.equal(speakers.list().length, 2);
});

test('Between two alike voices the hint decides, and without one the answer is not sure', async () => {
  const { vector } = random(9);
  const [sam, ana] = [vector(), vector()];
  const { say } = meeting();
  for (let i = 0; i < 2; i++) { await say(sam, 'Sam'); await say(ana, 'Ana'); }
  const between = sam.map((value, i) => value + ana[i]);
  assert.equal((await say(between)).sure, false);
  assert.deepEqual(await say(between, 'Ana'), { id: 2, name: 'Ana', sure: true });
  assert.deepEqual(await say(between, 'Sam'), { id: 1, name: 'Sam', sure: true });
});

test('Without a model, the hints alone say who talks', async () => {
  const voice = new VoicePrints(join(tmpdir(), 'no-such-model.onnx'));
  assert.equal(voice.installed, false);
  for (const embed of [null, voice.embed, async () => { throw new Error('broken'); }]) {
    const { speakers, say } = meeting({ embed });
    assert.deepEqual(await say(null, 'Sam'), { id: 1, name: 'Sam', sure: true });
    assert.deepEqual(await say(null, 'Ana'), { id: 2, name: 'Ana', sure: true });
    assert.deepEqual(await say(null, 'sam'), { id: 1, name: 'Sam', sure: true });
    assert.deepEqual(await say(null), { id: 1, name: 'Sam', sure: false });
    speakers.rename(1, 'Samuel');
    assert.equal((await say(null, 'Sam')).name, 'Samuel');
    assert.equal(speakers.list().length, 2);
  }
  const { say } = meeting({ embed: null });
  for (let i = 0; i < 3; i++) assert.deepEqual(await say(null), { id: 1, name: 'Speaker 1', sure: false });
});

test('A damaged model leaves the hints working', async () => {
  const place = await mkdtemp(join(tmpdir(), 'wormdive-speakers-'));
  const voice = new VoicePrints(join(place, 'model.onnx'));
  try {
    await writeFile(voice.model, 'broken');
    const { say } = meeting({ embed: voice.embed });
    for (let i = 0; i < 2; i++) assert.equal((await say(null, 'Sam')).name, 'Sam');
  } finally {
    voice.close();
    await rm(place, { recursive: true, force: true });
  }
});

test('Answers keep their order, and the number of people has a limit', async () => {
  const { vector } = random(10);
  const [sam, ana] = [vector(), vector()];
  const waits = [30, 1];
  const prints = [sam, ana];
  const speakers = new Speakers({ embed: (audio) => new Promise((done) => setTimeout(done, waits[audio[0]], prints[audio[0]])) });
  const audio = (value) => new Float32Array(64000).fill(value);
  const answers = await Promise.all([0, 1].map((i) => speakers.assign({ audio: audio(i), began: i })));
  assert.deepEqual(answers.map(({ id }) => id), [1, 2]);
  const crowd = meeting();
  for (let i = 0; i < 60; i++) await crowd.say(vector());
  assert.equal(crowd.speakers.list().length, 40);
});

test('Voice prints cannot be seen from outside, and end with the meeting', async () => {
  const { vector } = random(11);
  const { speakers, say } = meeting();
  const print = vector();
  await say(print);
  assert.doesNotMatch(inspect(speakers, { depth: 9, showHidden: true }) + JSON.stringify(speakers) + JSON.stringify(speakers.list()), /vector|weight/);
  const late = say(print);
  speakers.clear();
  assert.equal(await late, null);
  assert.deepEqual(speakers.list(), []);
  assert.deepEqual(await say(vector()), { id: 1, name: 'Speaker 1', sure: true });
});
