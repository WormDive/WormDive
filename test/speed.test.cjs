// The speed guard. Every request to the AI costs time for what it carries and for what the AI has not read before. These limits fail
// when a change makes requests heavier, keeps the AI from reusing what it knows, or takes a tool out of reach. Raise a limit only when
// what it pays for is worth the wait, and say so in the change.
const assert = require('node:assert/strict');
const test = require('node:test');
const { chooseTools, configFor, prepare, runProvider } = require('../src/providers.cjs');
const { desktopTools, jsonSchema } = require('../src/protocol.cjs');
const { Meaning } = require('../src/meaning.cjs');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

const built = path.join(__dirname, '..', 'build', 'meaning'), ready = fs.existsSync(path.join(built, 'groups.bin'));
const meaning = ready ? new Meaning(built, path.join(os.tmpdir(), 'wormdive-none.json')) : null;
// As in the app: what a request means decides with its words.
const choose = (text, more) => chooseTools(tools, text, (examples) => meaning.near(text, examples), { chances: meaning.groupsOf(text), ...more });

const tools = Object.entries(desktopTools).map(([name, tool]) => ({ name, description: tool.description, schema: jsonSchema(tool.schema) }));
const tokens = (value) => Math.round((typeof value === 'string' ? value : JSON.stringify(value)).length / 4);
const lines = (text) => text.trim().split('\n').map((line) => line.trim());

// What people ask for in a day, of all kinds. Add others here whenever one turns up that is slow or misses a tool.
const QUESTIONS = lines(`
  what is 17 percent of 2340
  what does idempotent mean
  who won the world cup in 2014
  why is the sky blue
  how do I tie a tie
  tell me a joke
  which is better, python or javascript
  how long do I boil eggs
  how are you
  how do vaccines work
  how old is the universe
  what is the best strategy in chess
  what’s a good name for a cat
  what is the weather in Berlin
  how does a microwave work
  what color is the sun`);
const WORK = lines(`
  log me in to my account on the library website
  is my wifi on
  how many unread emails do I have
  what does this error mean
  solve the equation on my screen
  what time is my next meeting
  find me three research papers about sleep and put the links in a note
  fill in this form with my address
  which tab is playing music
  sort my downloads by type
  book a table for two tomorrow evening
  make the text in this document bigger
  tell me when the download is done
  play this round for me
  draw a cat in paint
  add up the numbers in the second column
  join the call and mute me
  how big is my downloads folder
  put a reminder in my calendar for the dentist
  compare the prices in my open tabs
  cut the first ten seconds off this video
  turn on captions`);

// As in the app: with the model for the meaning of words, and with a browser that was just used.
async function firstRequest(prompt) {
  let request;
  await runProvider({ config: configFor('openai', {}, 'k'), session: { mode: 'control', log: [] }, prompt, context: '', signal: new AbortController().signal, progress: { remaining: 8, effects: [] },
    controller: { ...(meaning && { plan: { meaning, state: async () => null }, web: { link: { connected: true, recent: true } } }), message() {}, observe: async () => ({ text: { frameId: 'f' }, image: 'i' }), runTool: async () => ({ text: {} }) },
    fetcher: async (_url, { body }) => { request ??= JSON.parse(body); return Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done' }] }] }); } });
  return request;
}

test('a question that words can answer carries little', { skip: !ready }, async () => {
  for (const text of QUESTIONS) {
    const { tools, input } = await firstRequest(text), size = tokens(tools) + tokens(input);
    assert.ok(!JSON.stringify(input).includes('input_image'), text + ' takes a picture of the screen');
    assert.ok(size < 3100, text + ': ' + size);
  }
});

test('work starts with everything for apps, whatever it is about, and stays within its limit', async () => {
  for (const text of WORK) {
    const { tools, input } = await firstRequest(text), names = tools.map(({ name }) => name), rules = tokens(input.filter(({ role }) => role === 'developer'));
    for (const name of ['run_plan', 'click']) assert.ok(names.includes(name), text + ' has no ' + name);
    const biggest = /draw|play/.test(text) ? 9000 : 7800;
    assert.ok(tokens(tools) < biggest && rules < 1700, text + ': ' + tokens(tools) + ' and ' + rules);
  }
});

test('every tool stays within reach of every request', () => {
  for (const text of [...QUESTIONS, ...WORK]) for (const talk of [true, false]) {
    const { tools: chosen, spare } = chooseTools(tools, text, undefined, { talk }), there = new Set([...chosen, ...spare].map(({ name }) => name)), more = chosen.find(({ name }) => name === 'more_tools');
    for (const { name } of tools) assert.ok(there.has(name), text + ' cannot reach ' + name);
    for (const { name } of spare) assert.ok(more.schema.properties.tool.enum.includes(name), name);
  }
});

test('what the AI has read before is the same for all kinds of work', { skip: !ready }, () => {
  const config = configFor('openai', {}, 'k'), begin = (text) => {
    const { tools: list } = choose(text);
    return JSON.stringify(prepare(config, [{ text }], ['rules'], list).tools);
  };
  const usual = begin('Open Notepad');
  for (const text of WORK.filter((line) => !/play this round/.test(line))) {
    const own = begin(text);
    let same = 0;
    while (same < usual.length && usual[same] === own[same]) same++;
    // All but the bracket at the end and the list of what else there is
    const more = tokens(choose(text).tools.find(({ name }) => name === 'more_tools') ?? '');
    assert.ok(same / 4 > tokens(usual) - more - 150, text + ': only ' + Math.round(same / 4) + ' of ' + tokens(usual));
  }
});

test('choosing what goes along takes no time that anybody notices', { skip: !ready }, () => {
  const all = [...QUESTIONS, ...WORK], began = performance.now();
  for (let round = 0; round < 5; round++) for (const text of all) choose(text);
  const each = (performance.now() - began) / all.length / 5;
  assert.ok(each < 25, each.toFixed(1) + ' ms');
});
