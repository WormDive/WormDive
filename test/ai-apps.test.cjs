const assert = require('node:assert/strict');
const test = require('node:test');
const { askedAi, sendToAi } = require('../src/ai-apps.cjs');

const HERE = ['ChatGPT', 'Claude', 'Grok Bot', 'Grok Build', 'Perplexity', 'Paint', 'Google Chrome'];
const names = (text, installed = HERE) => askedAi(text, installed)?.asked.map(({ name }) => name).join('+') ?? '';

test('Another AI that is to answer is understood in many words', () => {
  for (const [text, wanted] of [
    ['ask Grok what the best pizza in Rome is', 'Grok'], ['Can you ask deep seek to fix this code', 'DeepSeek'], ['have ChatGPT write the text', 'ChatGPT'],
    ['get Gemini to summarize this page', 'Gemini'], ['see what Claude thinks about it', 'Claude'], ['what would Grok say to that?', 'Grok'],
    ['run this by chat gpt', 'ChatGPT'], ['send this to Claude and tell me the answer', 'Claude'], ['ask Claude and ChatGPT the same question', 'Claude+ChatGPT'],
    ['have Claude, Gemini and Grok write a poem', 'Claude+Gemini+Grok'], ['I want Grok’s opinion on this', 'Grok'], ['use DeepSeek for this one', 'DeepSeek'],
    ['double check that with Gemini', 'Gemini'], ['ask Grock about the news', 'Grok'], ['get a second opinion from Claude', 'Claude'], ['let grok handle the summary', 'Grok'],
    ['tell chatgpt to make it shorter', 'ChatGPT'], ['ask Perplexity who won', 'Perplexity'], ['ask Cursor to fix the login bug', 'Cursor'], ['have Cursor write the tests', 'Cursor'], ['use Cursor for this', 'Cursor'], ['have Grok Build fix the bug', 'Cursor'], ['get cursor and Claude to review it', 'Cursor+Claude'], ['what does Cursor think?', 'Cursor'], ['talk to Gemini about it', 'Gemini'], ['ask Meta AI for a recipe', 'Meta AI'], ['what does Muse think of this?', 'Meta AI'],
  ]) assert.equal(names(text), wanted, text);
});

test('An AI that is only mentioned is not asked', () => {
  for (const text of ['open ChatGPT', 'close Claude', 'I have ChatGPT', 'I have Claude installed', 'how much does Grok cost?', 'what is Gemini?', 'message Sam that Claude is great', 'use the Claude API',
    'type “ask Grok”', 'search for Gemini', 'ask Sam about dinner', 'ask Google', 'is DeepSeek down?', 'move the ChatGPT window to the left', 'what do you think about Grok?', 'draw a cloud', 'have a look at the page',
    'get the group to agree', 'use mouse keys', 'make the cursor bigger', 'use the cursor', 'use cursor keys', 'get the cursor to move left', 'make cursor size larger', 'have cursor move to the left', 'open Cursor', 'what does the cursor do?', 'make a song with Muse', 'I want to hear a song by Muse', 'send the photo to Meta support', 'send the letter to Claude Dupont', 'use Meta for ads', 'make it with metal'])
    assert.equal(names(text), '', text);
});

test('The app is found on this PC, and a missing one gets a clear question instead of a search', async () => {
  let asked = null;
  const say = (answer) => async (...question) => { asked = question; return answer; };
  assert.match((await sendToAi('ask Grok how it is', HERE, say())).note, /“Grok Bot” \(Grok\)/);
  assert.match((await sendToAi('ask Meta how it is', ['Meta Quest Link', 'Muse'], say())).note, /“Muse” \(Meta AI\)/);
  assert.match((await sendToAi('ask Claude and DeepSeek for a name', HERE, say())).note, /“Claude”.*DeepSeek has no app/s);
  assert.match((await sendToAi('have Cursor fix it', ['Cursor'], say())).note, /“Cursor”\. Open it/);
  assert.match((await sendToAi('have Cursor fix it', HERE, say())).note, /“Grok Build” \(Cursor\)/);
  assert.equal(asked, null);
  assert.match((await sendToAi('ask DeepSeek for a name', HERE, say('Ask ChatGPT'))).note, /ChatGPT.*instead of DeepSeek/);
  assert.deepEqual(asked, ['There is no app for DeepSeek on this PC. What should I do?', ['Use the website', 'Ask ChatGPT', 'Never mind']]);
  assert.match((await sendToAi('ask DeepSeek for a name', HERE, say('Use the website'))).note, /on its website/);
  assert.deepEqual(await sendToAi('ask Gemini for a name', [], say(null)), { answer: 'Okay, I’ll leave it.' });
  assert.deepEqual(asked[1], ['Use the website', 'Never mind']);
  await sendToAi('ask Cursor to fix it', [], say(null));
  assert.match(asked[0], /no app for Cursor/);
  asked = null;
  assert.match((await sendToAi('ask Gemini in the browser for a name', [], say())).note, /on its website/);
  assert.equal(asked, null);
  assert.equal(await sendToAi('open Paint', HERE, say()), null);
});
