const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSignal } = require('../src/wake-phrase.cjs');
const { describe: tell, explain } = require('../src/reply-text.cjs');

test('Hold on, continue, and similar act at once, but a change does not', () => {
  for (const [kind, texts] of Object.entries({
    pause: ['Hold on.', 'wait', 'Okay, hang on a second.', 'give me a minute please', 'Pause', 'one sec', 'Wait up!'],
    resume: ['Continue.', 'alright carry on', 'im done, continue', "I'm good now, you can go on", 'keep drawing', 'back to it', 'okay continue drawing', 'pick it back up', 'okay, go ahead', 'keep going please', "I'm back", 'resume'],
    quiet: ['be quiet', 'Shh'], repeat: ['say that again', 'What did you say?'], slower: ['slow down a bit'], faster: ['go faster please'],
  })) for (const text of texts) assert.equal(parseSignal(text), kind, text);
  for (const text of ['wait, click the other one', 'wait for the page to load', 'continue with the next chapter', 'continue the song', 'keep drawing trees', 'I am good at chess', 'back to the first page', 'pause the video', 'hold on to that file', 'go ahead and open Chrome', 'faster internet plans'])
    assert.equal(parseSignal(text), null, text);
});

test('Replies sound like a person', () => {
  assert.equal(tell(['opened Notepad', 'typed “hi”']), 'Done. I opened Notepad and typed “hi”.');
  assert.equal(tell(['pressed Ctrl+A', 'pressed Ctrl+C', 'saved as “C:\\Users\\me\\notes.txt”']), 'Done. I selected everything, copied it, and saved as “notes.txt”.');
  assert.doesNotMatch(explain('Step 1 of 2 (open_app): No installed app matches “Foo”.'), /Step|open_app/);
  assert.match(explain('OpenAI 429 insufficient_quota: You exceeded your current quota', 'OpenAI'), /out of credit/);
  assert.match(explain("You've hit your limit · resets 5pm", 'Claude'), /plan is used up for now \(resets 5pm\)/);
  assert.match(explain('Not logged in · Please run /login', 'Claude'), /not signed in/);
  assert.equal(explain('Choose a display first.'), 'Choose a display first.');
});
