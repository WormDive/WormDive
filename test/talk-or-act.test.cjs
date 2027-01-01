const assert = require('node:assert/strict');
const test = require('node:test');
const { parseCommand, openingStep, leadingSteps } = require('../src/local-commands.cjs');
const { chats, kindOf, onlyWords, startWords } = require('../src/small-talk.cjs');
const { chooseTools, configFor, runProvider } = require('../src/providers.cjs');
const { desktopTools, jsonSchema } = require('../src/protocol.cjs');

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

// Nobody knows before what somebody will say. So these stand for forms of sentences, in any kind of work.
const WORK = ['The letter looks fine. Could you print it?', 'No, in the other folder.', 'You missed the last row.', 'When the page loads, you have to accept the cookies first', 'What I’m asking for is a shorter title', 'Why are you still scrolling?', 'The sidebar is in the way', 'Alright, the file is open now. Sort it by date.', 'How come you didn’t attach the invoice?', 'You have to sign in before you can download it', 'We’re gonna rename these photos', 'That’s great. Next, crop the left side.', 'No, I said the blue one', 'Perfect, and now mail it to my sister', 'It keeps closing the tab', 'If it asks for a name, put Rita', 'Once you are in the settings, turn on dark mode', 'Yes.', 'to the left of the logo', 'You might as well close the spreadsheet too', 'There is a button for that at the bottom', 'I already logged in for you, so finish the order form', 'Good. Could you also translate the second paragraph?', 'Nope, the folder above that one.', 'You forgot the attachment.', 'After it has installed, open the readme', 'What I need is a chart with two lines', 'What are you waiting for?', 'The popup is still there', 'Okay, I plugged in the drive. Copy the music over.', 'Why did you delete my comment?', 'You should save it under a new name', 'We need to cancel the two o’clock meeting', 'Nice work. Then make the heading bigger.', 'I meant the second tab', 'Great, so upload it to the shared drive', 'It’s not scrolling', 'As soon as you see the price, write it down', 'If you can’t find it, try the search box', 'No.', 'under the picture on the right', 'You can just leave the rest', 'There’s a menu in the top right', 'I fixed the password, so try again', 'How come it’s taking forever?', 'Don’t touch the footer', 'The numbers don’t add up in column C', 'Hey, would you mute the video', 'Wait, that’s my old address', 'You skipped the intro', 'Once the export is over, zip the folder', 'All I want is the total at the end', 'Where are you going?', 'The window is stuck', 'The printer is on now, so print it again', 'Why won’t you open the link?', 'You can drop the last paragraph', 'We have to leave a bigger margin', 'Okay cool. Now email it.', 'I said Tuesday, not Thursday', 'Then mute the other tab', 'It didn’t save', 'When you get to the form, leave the phone number empty', 'in the second column', 'You need to log out first', 'There are two of them on the left', 'I renamed the file, so look for the new one', 'What’s taking so long?', 'Not that one', 'Keep the background plain', 'Could you undo that?', 'Somebody else already answered, so close the ticket', 'That’s wrong, the tax is missing'];
const WORDS = ['Who wrote Hamlet?', 'I had a long day at work', 'My sister is visiting tomorrow', 'What is the boiling point of water?', 'Why is the sky blue?', 'How are you?', 'Do you like jazz?', 'Where were you made?', 'Thanks a lot', 'Is a tomato a fruit?', 'When did the war end?', 'We went hiking yesterday', 'Why are you called WormDive?', 'What’s the difference between a virus and a worm?', 'Nice, I love that song', 'When do cherries bloom, and for how long?', 'How do I boil an egg?', 'He said he would be late', 'What does GPU mean?', 'I’m pretty tired', 'Who painted the Mona Lisa?', 'I slept badly last night', 'Our dog is twelve years old', 'How far away is the moon?', 'Why do cats purr?', 'How’s it going?', 'Do you dream?', 'Can you hear me?', 'Thank you so much', 'Are whales mammals?', 'When was the telephone invented?', 'We had pasta for dinner', 'What’s your favorite color?', 'Which is older, Rome or Athens?', 'I love this weather', 'What should I wear to a wedding?', 'How do vaccines work?', 'She told me about it yesterday', 'What is a mortgage?', 'I was thinking about my vacation', 'Who discovered penicillin?', 'I’m going to bed soon', 'My neighbor bought a boat', 'How many legs does a spider have?', 'Why do leaves turn red?', 'Good morning', 'What do you think about pineapple on pizza?', 'Is Lisbon in Spain?', 'We had a great time last weekend', 'What’s a good name for a cat?', 'When is the next leap year?', 'I love rainy days', 'How does a fridge work?', 'They moved to Canada last year', 'Tell me a joke', 'Does garlic keep mosquitoes away?', 'I can’t sleep', 'Which planet is the largest?', 'It rained the whole day', 'Why are bananas curved?'];

test('Orders, remarks about the work, and half sentences are never taken for a chat', () => {
  for (const text of WORK) assert.deepEqual([onlyWords(text), chats(text)], [false, false], text);
  for (const text of ['You missed the last row.', 'No, in the other folder.', 'I think you’re going too fast', 'I don’t know why it stopped']) assert.equal(kindOf(text, true), 'change', text);
});

test('Real questions and chat start no work', () => {
  for (const text of WORDS) assert.ok(chats(text) && ['talk', 'question'].includes(kindOf(text, true)), text);
});

test('A remark keeps the tools of the work it is about', () => {
  const tools = Object.entries(desktopTools).map(([name, { description, schema }]) => ({ name, description, schema: jsonSchema(schema) }));
  const kinds = (text, ...earlier) => chooseTools(tools, text, undefined, { earlier }).kinds;
  for (const [before, kind] of [['Draw me a castle', 'drawing'], ['Beat this level for me in the game', 'games']])
    for (const text of ['When you do it again, make it bigger', 'And once it is done, move it to the left', 'Say when you are ready and do it better', 'A bit faster']) assert.ok(kinds(text, before).includes(kind), kind + ': ' + text);
  // Other work that is named clearly takes its place.
  assert.ok(!kinds('Draw me a castle', 'Beat this level for me in the game').includes('games'));
  // What was only played before leaves every usual tool for what comes next.
  assert.ok(chooseTools(tools, 'Put the total into the last cell', undefined, { earlier: ['Beat this level for me in the game'] }).tools.some(({ name }) => name === 'type_text'));
});
