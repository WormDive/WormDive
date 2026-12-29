const test = require('node:test');
const assert = require('node:assert/strict');
const { pauseFor } = require('../src/turn-end.cjs');
const { parseWake, parseFollowUp } = require('../src/wake-phrase.cjs');

const each = (list, check) => { for (const text of list.split('|').map((part) => part.trim())) check(text); };

test('a thought that is not finished gets time, whatever punctuation was heard', () => {
  each(`Um. | Hmm. | Let me think. | Let me think about it. | Hold that thought. | So yeah. | Open Discord. Um. | Open Discord. Hmm, let me see. | Okay so um.
    | I was thinking, you know. | Open the, you know. | Open the, um, the | I think | I mean | Well | Can you | Could you please | Can you open | Can you tell me what | How do you | How do I
    | Because it | If you | If I click this | Before you do that | I think we should | It should | I can't | Let's | There's | What's | What I want is | So what I'm thinking is | The problem is | My name is
    | What is | What was the? | What is the capital of | What's the best way to | What about | Do you know how to | How many | Tell him that I'm going to | Tell Dan that | Tell her that we're | The one that
    | Send a message to Dan. | Write an email to my boss. | Send Dan a message on Discord saying | Go to YouTube and search for | Open Discord and then send | Make it a bit more | Make it look like | Move this to the
    | Go to the next | Open every | Find me some | Find me a | Play something by | I'm looking for | Give me | Rename it to`, (text) => assert.ok(pauseFor(text) >= 3, text));
});

test('a finished sentence does not wait, also when it ends in a small word', () => {
  each(`Find out how tall Everest is. | Tell me what it is. | Tell me who he is. | I don't know what that is. | See what the price is. | Can you tell me who the president is | That's how it is. | Yes it is.
    | What is this for | Who are you talking to | Where is this from | Who is this message from | What is the weather like | What does it look like | That's what I was looking for. | That's not what I asked for. | Tell me what it's about.
    | That's what I need. | Do whatever you want. | Open it if you want. | Open the one I like. | Do you like it? | I like that. | What is that | Find out what the song is called. | What are you saying
    | I think so. | Not really. | Really? | Log in. | Turn it on. | Turn the lights off. | How are you | Where is it | Just do it. | Do you want to? | Tell me why.
    | It doesn't work, you know. | It broke, so yeah. | Tell me what you know. | What do you know | Before you do that, close the window. | Tell Dan I miss him. | Send a message to Dan saying I'm late.
    | Type hello world. | Can you help me | I need to buy milk. | We should go home. | Give me some ideas.`, (text) => assert.ok(pauseFor(text) <= 1.6, text));
  each('Stop. | Never mind. | Yes | No. | Open Notepad. | Um, open Discord. | Can you please open Discord | Close it. | Volume up.', (text) => assert.ok(pauseFor(text) <= 0.8, text));
});

test('without a name, talk is answered, and only sounds and thanks are not', () => {
  const free = (text) => parseFollowUp(text, 'WormDive', '', true);
  each('Can you hear me? | Hey, can you still hear me | Are you there? | Hello, are you there? | Is this thing on?', (text) => assert.deepEqual(free(text), { kind: 'command', text }));
  each(`Hello? | Good morning. | How are you? | I'm tired. | I had a rough day today. | Why? | Who? | Yes. | No. | Do you know that? | Thanks, what about the other one? | Great, how tall is Everest? | Good morning, what's on my calendar?
    | That's great, can you do one more? | He told me that he loves it | What should I eat tonight? | Thanks, now open Discord. | Thank you so much. Now close it.`, (text) => assert.deepEqual([free(text).kind, free(text).text], ['command', text]));
  assert.equal(free('Thanks, stop.').kind, 'stop');
  each('Um. | Hmm, uh. | Uh-huh. | Mm-hmm. | Oh. | Okay. | Yeah, okay. | So, um. | Okay, so. | Thanks. | Thank you so much. | Nice, thanks. | That\'s great. | I love it. | Good job. | ...', (text) => assert.equal(free(text).kind, 'ignore', text));
});

test('with a name, talk in the room stays ignored', () => {
  each(`Can you hear me? | Are you there? | Hello? | Good morning. | How are you? | Why? | Yes. | Um. | I love you. | What did he say? | Did you feed the dog? | Can you pass the salt? | Thanks, honey. | Thanks. What time is it?
    | What is the capital of France? | My mom is coming over. | Dinner is ready. | Is this thing on? | Nice, who made this? | She said open the window. | WormDive is great.`, (text) => assert.equal(parseFollowUp(text, 'WormDive').kind, 'ignore', text));
  each('Can you hear me? | Hello. | Thanks, honey. | Yes.', (text) => assert.equal(parseFollowUp(text, 'WormDive', 'done').kind, 'ignore', text));
});

test('talking to WormDive and talking about it are told apart', () => {
  each(`WormDive is Discord open? | WormDive did Dan reply | WormDive is anyone online | WormDive can cats swim? | WormDive is your mic on? | WormDive is the door open | WormDive did it work | WormDive will it rain | WormDive should I buy it
    | WormDive is there a way to do this | WormDive and open Discord | WormDive and then close it | WormDive never do that again | WormDive just open it | WormDive opens Discord | WormDive, looks good. | Hey WormDive is Discord open`,
  (text) => assert.deepEqual(parseWake(text), { kind: 'command', text: text.replace(/^(?:Hey )?WormDive,? /, '') }));
  each(`WormDive is the best. | WormDive is my favorite app. | WormDive is a voice assistant. | WormDive has the best voice. | WormDive has a bug. | WormDive did it. | WormDive does it better. | WormDive can do that. | WormDive won't open.
    | WormDive should win. | WormDive works well. | WormDive needs work. | WormDive just crashed. | WormDive never works. | WormDive and I are friends. | WormDive and the others. | WormDive or Siri? | So WormDive is great.`,
  (text) => assert.equal(parseWake(text).kind, 'ignore', text));
});
