const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { parseCommand } = require('../src/local-commands.cjs');
const { Meaning } = require('../src/meaning.cjs');

const built = path.join(__dirname, '..', 'build', 'meaning');
const skip = !fs.existsSync(path.join(built, 'deeds.bin')) && 'Run "npm run setup:voice" first.';
const { deeds } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'training', 'requests.json'), 'utf8'));
const APPS = ['Blender', 'Google Chrome', 'Notepad', 'Sound Recorder'];

function fresh(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-meaning-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'wordings.json');
  return { file, meaning: new Meaning(built, file) };
}

test('Every deed is something that WormDive can do by itself, and none ends the work on the PC', () => {
  for (const deed of deeds.filter(({ do: name }) => !['again', 'less'].includes(name))) {
    const steps = parseCommand(deed.do.replace('{app}', 'Blender'));
    assert.ok(steps, deed.do);
    assert.ok(!steps.some(({ target, do: act }) => ['restart', 'shutdown', 'signout', 'empty', 'sleep'].includes(target) || act === 'send'), deed.do);
    if (deed.back) assert.ok(deeds.some((other) => other.do === deed.back), deed.back);
  }
});

test('Requests that were never written down are understood, and look-alikes are left to the AI', { skip }, (t) => {
  const { meaning } = fresh(t);
  const { apps, requests, others } = require('./fixtures/wordings.json');
  const right = requests.filter(({ say, deed }) => meaning.understand(say, apps)?.deed === deed);
  const wrong = requests.filter(({ say, deed }) => { const found = meaning.understand(say, apps); return found && found.deed !== deed; });
  const taken = others.filter((say) => meaning.understand(say, apps));
  assert.ok(right.length >= requests.length * 0.6, right.length + ' of ' + requests.length);
  assert.ok(wrong.length <= requests.length * 0.04, JSON.stringify(wrong));
  assert.ok(taken.length <= others.length * 0.05, JSON.stringify(taken));
});

test('A second request, a condition, a number, or a "do not" is never cut away', { skip }, (t) => {
  const { meaning } = fresh(t);
  for (const said of ['don’t make it louder', 'do not close Blender', 'make it louder until I say stop', 'fire up Blender and then make it louder', 'make it 20 percent louder', 'make it louder unless it is late', 'get rid of “Blender”', 'power off in an hour', 'reboot this thing'])
    assert.equal(meaning.understand(said, APPS), null, said);
});

test('"A bit more" and "too much" are about what was just done', { skip }, (t) => {
  const { meaning } = fresh(t);
  assert.equal(meaning.understand('a bit more', APPS), null);
  meaning.did(parseCommand('turn the volume up'), parseCommand);
  assert.equal(meaning.understand('a bit more', APPS)?.deed, 'turn the volume up');
  assert.equal(meaning.understand('that was too much', APPS)?.deed, 'turn the volume down');
  meaning.did(parseCommand('open Blender'), parseCommand);
  assert.equal(meaning.understand('a bit more', APPS), null);
});

test('What the AI did for new words is remembered, also in words close to them, until the user says it was wrong', { skip }, (t) => {
  const { file, meaning } = fresh(t);
  const said = 'the neighbors will complain about this noise', steps = parseCommand('turn the volume down');
  assert.equal(meaning.learn(said, steps, parseCommand), 'turn the volume down');
  const later = new Meaning(built, file);
  assert.equal(later.understand('hey, ' + said + '!', APPS)?.deed, 'turn the volume down');
  assert.equal(later.list().length, 1);
  later.wrong(said);
  assert.equal(later.understand(said, APPS), null);
  assert.equal(later.learn(said, steps, parseCommand), null, 'The AI doing the same again does not undo what the user said');
  assert.equal(later.understand(said, APPS), null);
  // Only what it was wrongly taken for is refused, also after a restart. What was really meant can still be learned.
  const again = new Meaning(built, file);
  assert.equal(again.learn(said, steps, parseCommand), null);
  again.keep(said, null, 'mute');
  assert.equal(new Meaning(built, file).learn(said, steps, parseCommand), 'turn the volume down');
  later.drop(later.list()[0].say);
  assert.deepEqual(later.list(), []);
});

test('Words that say nothing by themselves are not learned', { skip }, (t) => {
  const { meaning } = fresh(t);
  for (const said of ['yes please', 'go ahead', 'the second one', 'sure, that works']) assert.equal(meaning.learn(said, parseCommand('open Blender'), parseCommand), null, said);
  assert.equal(meaning.learn('my password: hunter22 is too loud', parseCommand('turn the volume down'), parseCommand), null);
  assert.equal(meaning.learn('make it cozy', [...parseCommand('open Blender'), { do: 'type', text: 'hi' }], parseCommand), null);
});

test('A button with another name is only taken when it clearly means the same', { skip }, (t) => {
  const { meaning } = fresh(t);
  const mail = ['Compose', 'Inbox', 'Starred', 'Sent', 'Drafts', 'Trash', 'Archive', 'Reply', 'Send'];
  assert.equal(meaning.alike('garbage', mail), 'Trash');
  assert.equal(meaning.alike('remove', ['Copy', 'Paste', 'Delete', 'Settings']), 'Delete');
  for (const said of ['potato', 'John', 'weather', 'new message']) assert.equal(meaning.alike(said, mail), null, said);
});

test('A paused task goes on with any wording for it, and not with the wish to end it', { skip }, (t) => {
  const { parseSignal, GOES_ON, ENDS } = require('../src/wake-phrase.cjs'), { meaning } = fresh(t);
  const resumes = (text) => parseSignal(text) === 'resume' || parseSignal(text) === null && meaning.near(text, GOES_ON) && !meaning.near(text, ENDS);
  for (const text of ['ok finish it up', 'lets keep it moving', 'go back to what you were doing', 'you can finish the picture now', 'alright carry on', 'back to work']) assert.equal(resumes(text), true, text);
  for (const text of ['stop drawing', 'stop it', 'dont continue', 'leave it', 'thats enough', 'you are done', 'i am going out', 'make the sky darker', 'draw a cat', 'start again', 'what time is it']) assert.equal(resumes(text), false, text);
});

test('A picture goes along only when a request is about how something looks', { skip }, (t) => {
  const { mustLook } = require('../src/sight.cjs'), { meaning } = fresh(t), all = require('./fixtures/sight.json');
  // The held ones were not looked at while the examples and limits were chosen.
  for (const [part, least] of [['tuning', 0.9], ['held', 0.65]]) {
    const { picture, text } = all[part], missed = picture.filter((say) => !mustLook(say, meaning.sense)), needless = text.filter((say) => mustLook(say, meaning.sense));
    assert.ok(missed.length <= picture.length * (1 - least), part + ' missed: ' + JSON.stringify(missed));
    assert.ok(needless.length <= text.length * 0.05, part + ' needless: ' + JSON.stringify(needless));
  }
  assert.equal(mustLook('What color is this?', undefined), false, 'Without the word list nothing is guessed');
});

test('Something inside a window is not the window', { skip }, (t) => {
  const { meaning } = fresh(t);
  for (const said of ['Make the title in this window bold', 'Make the first line in this window bold', 'Make the text in this window bigger', 'Hide the panel in this window', 'Close the panel on the left', 'Hide my notes on this page'])
    assert.equal(meaning.understand(said, APPS), null, said);
  for (const [said, deed] of [['Make this window fill the screen', 'maximize this window'], ['Make the window on the screen bigger', 'maximize this window'], ['Get this window out of my face', 'minimize this window'], ['Put the window on the left side', 'snap this window to the left']])
    assert.equal(meaning.understand(said, APPS)?.deed, deed, said);
});
