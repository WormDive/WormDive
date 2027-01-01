const assert = require('node:assert/strict');
const test = require('node:test');
const { parseCommand, openingStep, leadingSteps } = require('../src/local-commands.cjs');
const { kindOf, startWords } = require('../src/small-talk.cjs');
const { configFor, runProvider } = require('../src/providers.cjs');

const lines = (text) => text.trim().split('\n').map((line) => line.trim());

test('Questions, thoughts, and chat about apps open nothing', () => {
  for (const text of lines(`
    How do I open Discord?
    How do I open Discord
    Should I open Chrome or Edge?
    I was thinking about opening a restaurant
    I love Spotify
    Do you know YouTube?
    What does Discord do
    Chrome keeps crashing on me
    Can you open PDFs?
    Can you run Crysis
    Can you open Discord on a Mac
    Can you open Discord without an account
    Can you visit Rome in winter
    Could you explain how to open Discord
    Would you open Chrome or Edge
    Will you run for office
    I want to go to Rome
    I want to open a shop
    I just opened Chrome
    When I open Discord it crashes
    Please don't open Discord
    Open Discord later
    Open Discord takes forever to load
    Open Discord and it crashes
    Open Discord, is that a good idea
    Open Chrome? I don't know
    So open Discord is what I said
    Open source is great
    Open AI is a company
    Open relationships are weird
    Open mic night was fun
    Open heart surgery sounds scary
    Open up to me
    Open your mind
    Start ups are hard
    Start talking to me
    Start from the beginning
    Start with the first one
    Start working out more
    Run club was fun today
    Run me through how Discord works
    Run that by me again
    Launch day is tomorrow
    Focus on me
    Focus groups are useless
    Go to bed
    Go to college they said
    Switch to decaf they said
    Visit grandma
    Visit Japan someday
    Bring up the topic with her
    Close friends are important
    Close call today
    Close enough
    Exit interviews are awkward
    Quit smoking
    Quit it
    Hit me with a joke
    Hit songs are all the same
    Press coverage was bad
    Select committees are boring
    Google is getting worse
    Google Maps is great
    Google it
    In Chrome, open tabs are slow
    In Discord, how do I mute people
  `)) {
    assert.equal(parseCommand(text), null, text);
    assert.equal(openingStep(text), null, text);
  }
});

test('A real request with the filler of speech still runs at once', () => {
  const discord = { do: 'open_app', target: 'Discord' };
  for (const text of lines(`
    uh can you like open up Discord for me real quick
    could you maybe open Discord for me please
    I want to open Discord
    I'd like you to open Discord
    let's open Discord
    yeah open Discord
    can you go ahead and open Discord
    go ahead and open up Discord
    um open uh Discord
    open Discord again
    open Discord if you can
    open the Discord app for me right now thanks
  `)) {
    assert.deepEqual(parseCommand(text), [discord], text);
    assert.deepEqual(openingStep(text), discord, text);
  }
  assert.deepEqual(parseCommand('Can you open Discord?'), [discord]);
  assert.deepEqual(openingStep('Open Discord. Tell Sam I am late'), discord);
  assert.deepEqual(openingStep('open Discord and find that message from Sam'), discord);
  assert.deepEqual(parseCommand('let’s go to github dot com'), [{ do: 'open_site', target: 'https://github.com' }]);
  assert.deepEqual(parseCommand('can you pull up Spotify'), [{ do: 'open_app', target: 'Spotify', new: false }]);
  assert.deepEqual(parseCommand('close Discord real quick'), [{ do: 'window', change: 'close', target: 'Discord' }]);
  // Names of apps can hold the same small words.
  for (const name of ['Is It Wednesday', 'Your Phone', 'Open Office', 'Visual Studio Code', 'Need for Speed']) assert.deepEqual(parseCommand('open ' + name), [{ do: 'open_app', target: name }], name);
  assert.equal(parseCommand('google how tall is Everest')?.[0].do, 'open_site');
  assert.deepEqual(parseCommand('click Remind me later'), [{ do: 'click', target: 'Remind me later' }]);
});

test('The first words fit what was said', () => {
  const kinds = {
    talk: ['Tell me a joke', 'I had a rough day today', 'Can you hear me?', 'I’m just thinking', 'How are you doing?', 'Do you know YouTube?', 'I love Spotify', 'I had to write an essay today', 'It rained all day', 'Thanks'],
    question: ['What time is it in Tokyo', 'Could you tell me what time it is', 'I was wondering how tall Everest is', 'What should I cook tonight', 'Should I open Chrome or Edge'],
    make: ['Can you draw a fox', 'I need you to write a poem'],
    change: ['The ears are too big', 'A bit louder', 'You can do better', 'Make it blue', 'I don’t like the ears', 'I think it should be green', 'How about red', 'Do it again', 'Wrong tab'],
    task: ['Open Discord', 'Send Sam a message', 'Uh, you could just do unranked 1v1s, pick whoever is best, and', 'We’re gonna play something else'],
  };
  for (const [kind, said] of Object.entries(kinds)) for (const text of said) {
    assert.equal(kindOf(text, true), kind, text);
    if (kind !== 'change') assert.equal(kindOf(text), kind, text);
    else assert.notEqual(kindOf(text), 'change', 'There is nothing to change yet: ' + text);
  }
  assert.equal(startWords('Tell me a joke', true), '', 'A chat gets its answer, not words about work');
});

test('Only what points at the screen gets a picture up front', async () => {
  const looks = async (prompt) => {
    let looked = 0, sent;
    await runProvider({
      config: configFor('openai', 'model', 'key'), session: { mode: 'control' }, prompt, signal: new AbortController().signal,
      controller: { observe: async () => { looked++; return { text: { frameId: 'f' }, image: 'i' }; }, message() {} },
      fetcher: async (_url, { body }) => { sent = body; return Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Hi' }] }] }); },
    });
    if (!looked) assert.match(sent, /If words are all the user wants, answer without one/);
    return looked;
  };
  for (const text of ['What’s the capital of France?', 'Is it going to rain this weekend', 'Tell me a joke that is funny', 'I think that movie was great', 'What’s a good game to play', 'Open Discord']) assert.equal(await looks(text), 0, text);
  for (const text of ['What does this button do?', 'What is that?', 'What do you see', 'What’s wrong here', 'Click it', 'It’s too dark']) assert.equal(await looks(text), 1, text);
});

test('Everyday requests run without the AI, however they are put', () => {
  const discord = { do: 'open_app', target: 'Discord' }, there = { ...discord, new: false };
  for (const text of ['Why don\'t you open Discord?', 'Why don’t you go ahead and open up Discord for me?', 'Why don\'t you get an open uh Discord for me?', 'How about we open Discord?',
    'Can we open Discord real quick?', 'I need Discord open.', 'Get Discord up for me.', 'Open my Discord if it\'s not already open.']) assert.deepEqual(parseCommand(text), [discord], text);
  for (const text of ['Go back to Discord.', 'Head over to Discord.', 'Hop on Discord.', 'Take me to Discord', 'Go into Discord.']) assert.deepEqual(parseCommand(text), [there], text);
  assert.deepEqual(parseCommand('Open notepad for me real quick and just write hi.'), [{ do: 'open_app', target: 'notepad' }, { do: 'type', text: 'hi' }]);
  assert.deepEqual(parseCommand('Can you type hello?'), [{ do: 'type', text: 'hello' }]);
  assert.deepEqual(parseCommand('Okay, so go ahead and like click on Dan at the top left there'), [{ do: 'click', target: 'Dan' }]);
  const place = (target) => ({ do: 'open_app', target, new: false, inside: true });
  assert.deepEqual(parseCommand('Hello, why don\'t you go ahead and uh bring up Discord for me? Um and then why don\'t you go to my DMs? Go to Dan.'), [there, place('DMs'), place('Dan')]);
});

test('The steps before the hard part run while the AI thinks', () => {
  const targets = (text) => leadingSteps(text).map(({ target }) => target);
  assert.deepEqual(targets('Open Discord, go to my DMs and send Dan a message'), ['Discord', 'DMs']);
  assert.deepEqual(targets('Open Paint and draw me a quick picture.'), ['Paint']);
  assert.deepEqual(targets('Open Discord. No wait, go to Slack'), ['Discord'], 'A change of mind waits for the AI');
  assert.deepEqual(targets('Open Notepad and click Save and close'), ['Notepad'], 'Only going somewhere is done early');
  assert.deepEqual(targets('What is Discord? Go to my DMs'), []);
  assert.deepEqual(targets('Why don’t you like Discord?'), []);
});
