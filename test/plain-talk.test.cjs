const test = require('node:test');
const assert = require('node:assert/strict');
const { nods } = require('../src/small-talk.cjs');
const { lasts, ends, heldBy, still } = require('../src/standing.cjs');
const { pauseFor } = require('../src/turn-end.cjs');
const { parseCommand } = require('../src/local-commands.cjs');

const each = (check, list, wanted) => assert.deepEqual(list.filter((text) => !!check(text) !== wanted), []);

test('words that only say that something is fine ask for nothing', () => {
  each(nods, ['All right.', 'Alright', 'Right.', 'Oh right.', 'Okay, cool.', 'Oh okay, all right then.', 'Got it.', 'Fair enough.', 'Yeah, that makes sense.', 'Here we go.', 'Nice, perfect.', 'Uh, okay.', 'That’s fine.', 'No worries, man.'], true);
  each(nods, ['Yes.', 'Yeah.', 'No.', 'Top right.', 'All the way right.', 'Put it on the right.', 'Okay, open Paint.', 'All right, mute it.', 'Thank you.', 'Good job, I like that.', 'Okay stop.', 'Fine, close it.', 'Right click it.', 'Cool it down.', 'Nice picture, make it bigger.', 'Next.'], false);
});

test('only the user ends what is to go on until they say so', () => {
  each(lasts, ['I want you to keep going until I tell you to stop.', 'And don’t stop until I tell you to either.', 'Yeah, I didn’t tell you to stop though. Keep going.', 'When I tell you to stop is when you stop.', 'Keep clicking till I say so', 'just run it nonstop', 'play without stopping', 'Do it over and over again.', 'Never stop clicking.', 'Go on forever', 'Keep at it unless I say otherwise', 'Why do you keep stopping?', 'who cares, I never asked you to quit', 'do that endlessly please', 'Keep playing no matter what'], true);
  each(lasts, ['Wait until I say so.', 'Don’t send it until I tell you.', 'Leave it open until I say close.', 'Play until the song ends.', 'Click it until it is green.', 'Stop.', 'Don’t stop the music.', 'Let me know when it stops.', 'Why did the video stop?', 'Keep the window open until I tell you.', 'Pause until I am back.', 'Tell me when to stop.', 'Search until you find it.', 'How do I stop the updates?', 'Keep going.'], false);
  each(ends, ['Yeah, you can stop playing.', 'That’s enough.', 'Okay stop now', 'Never mind.', 'Close the tab.', 'Forget it.', 'You’re done, thanks.'], true);
  each(ends, ['Don’t stop.', 'You did not stop it from growing.', 'Go faster.', 'Why did you stop?', 'Hit the red ones.', 'Do not close it.'], false);
});

test('the wish holds for what is said next, until it is taken back or long ago', () => {
  const held = heldBy('Keep going until I tell you to stop.');
  assert.equal(heldBy('Now hit the green ones.', held), held);
  assert.equal(heldBy('Okay, you can stop now.', held), null);
  assert.equal(heldBy('Open Paint.', null), null);
  assert.equal(still(held), held);
  assert.equal(still({ ...held, at: Date.now() - 3_600_000 }), null);
});

test('a sentence without its end gets more time', () => {
  for (const text of ['Yeah, why don’t you go make me', 'Okay, but why were you', 'Why is the automated', 'So I want you to go find', 'Could you get me', 'How come it', 'Why don’t we go and build', 'No, so I want you', 'Why isn’t the'])
    assert.equal(pauseFor(text), 3.5, text);
  for (const text of ['Why is that?', 'Why is the sky blue?', 'Why were you late?', 'Go get me a coffee recipe.', 'Can you find it?', 'Make me a list.', 'What is the time?', 'Why not?', 'Could you open Paint?'])
    assert.ok(pauseFor(text) < 3, text);
});

test('"make me" does not start a recording', () => {
  for (const text of ['make me', 'Could you make me', 'take me', 'make my voice']) assert.equal(parseCommand(text), null, text);
  for (const text of ['record me', 'record my voice', 'make a voice memo', 'start recording me']) assert.equal(parseCommand(text)?.[0].target, 'record', text);
});

test('only what words can answer counts as a chat', () => {
  const { onlyWords } = require('../src/small-talk.cjs');
  for (const text of ['How are you?', 'What is the capital of France?', 'Okay. How confident are you with breaking the record?', 'why is the sky blue', 'Hey, what’s up?', 'Who won the war of 1812? And when did it end?', 'Thank you!', 'Do you like pizza?', 'when was Rome founded', 'Is it even possible to break the record again?'])
    assert.equal(onlyWords(text), true, text);
  for (const text of ['Open Notepad', 'Hmm, okay. So can you do me a favor then? Can you open up Notepad?', 'Um, what is the m yeah, why don’t we go ahead and head on to the next one? You pick.', 'The volume should be lower', 'What time is it? Then open the calendar.', 'What about the next one?', 'Hey, open Chrome', 'how about we close that', 'Thanks, now close it', 'it needs to be louder', 'You need to enable that', 'Okay, let’s continue.', 'okay', '', 'should we close chrome?', 'Is it done? If so, save it.'])
    assert.equal(onlyWords(text), false, text);
});

test('a word of praise or a long way of asking comes before the request, and is not part of it', () => {
  const { withoutOpening } = require('../src/match.cjs');
  for (const [text, ...apps] of [
    ['Alright, perfect. Now what I want you to do is open Steam and I want you to run Aimlabs.', 'Steam', 'Aimlabs'], ['Alright there, now I need you to open up Aim Labs.', 'Aim Labs'],
    ['Perfect. Now open Steam', 'Steam'], ['Cool, now open Notepad', 'Notepad'], ['Okay great, now can you open Steam', 'Steam'], ['So what I’d like is for you to open Discord', 'Discord'],
  ]) assert.deepEqual(parseCommand(text)?.map(({ target }) => target), apps, text);
  for (const text of ['Good morning', 'Great song, play it', 'Perfect', 'Okay', 'Nice Notepad']) assert.equal(withoutOpening(text), text);
});
