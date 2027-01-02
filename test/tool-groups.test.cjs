const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { chooseTools, configFor, runProvider } = require('../src/providers.cjs');
const { desktopTools, jsonSchema } = require('../src/protocol.cjs');
const { Meaning } = require('../src/meaning.cjs');
const { inShort, reached } = require('../src/more-tools.cjs');
const { ToolHabits } = require('../src/tool-habits.cjs');

const built = path.join(__dirname, '..', 'build', 'meaning'), ready = fs.existsSync(path.join(built, 'groups.bin'));
const meaning = ready ? new Meaning(built, path.join(os.tmpdir(), 'wormdive-none.json')) : null;
const notes = ['forget', 'learn_way', 'forget_way', 'change_personality'].map((name) => ({ name, description: name, schema: { type: 'object', properties: {} } }));
const tools = [...Object.entries(desktopTools).map(([name, { description, schema }]) => ({ name, description, schema: jsonSchema(schema) })), ...notes];
const LARGE = ['watching', 'connections', 'web', 'pictures', 'drawing', 'games'];
const choose = (said, more) => chooseTools(tools, said, (examples) => meaning.near(said, examples), { chances: meaning.groupsOf(said), ...more });
const brings = ({ kinds, tools: list }) => [...kinds.filter((kind) => LARGE.includes(kind)), ...(list.some(({ name }) => name === 'change_personality') ? ['notes'] : [])];
const shelf = ['play', 'draw', 'use_connection', 'find_windows', 'move'].map((name) => tools.find((tool) => tool.name === name));

// Key words and examples alone reached 47 and 55 percent here. Both halves are far from the numbers that the training reaches on its own examples.
test('the special tools that an everyday request needs are there at once', { skip: !ready }, () => {
  for (const [half, requests] of Object.entries(require('./fixtures/tool-groups.json'))) {
    const needing = requests.filter(({ needs }) => needs), plain = requests.filter(({ needs }) => !needs);
    const missing = needing.filter(({ say, needs }) => !brings(choose(say)).includes(needs)), heavy = plain.filter(({ say }) => choose(say).kinds.some((kind) => LARGE.includes(kind)));
    assert.ok(requests.length >= 100);
    assert.ok(1 - missing.length / needing.length >= 0.8, half + ', missing:\n' + missing.map(({ say, needs }) => needs + ': ' + say).join('\n'));
    assert.ok(1 - heavy.length / plain.length >= 0.68, half + ', needless:\n' + heavy.map(({ say }) => brings(choose(say)) + ': ' + say).join('\n'));
  }
});

test('the requests that are tested are not among those that were trained', () => {
  const trained = new Set(Object.values(require('../training/tool-groups.json')).filter(Array.isArray).flat().map((text) => text.toLowerCase()));
  for (const { say } of Object.values(require('./fixtures/tool-groups.json')).flat()) assert.ok(!trained.has(say.toLowerCase()), say);
});

test('what WormDive adds to the words always counts, and a key word by coincidence does not', () => {
  const kinds = (words, more) => chooseTools(tools, words, undefined, more).kinds, none = { web: 0, games: 0, drawing: 0, connections: 0, pictures: 0, watching: 0 };
  assert.deepEqual(kinds('Crop the edge', { chances: none, said: 'Crop the edge' }), []);
  assert.deepEqual(kinds('Crop the edge', {}), ['web'], 'Without the numbers key words decide as before');
  assert.deepEqual(kinds('Such mir einen Flug nach Rom auf Google', { chances: none }), ['web'], 'In another language key words count as before');
  assert.deepEqual(kinds('Do it again\n\ngame', { chances: none, said: 'Do it again' }), ['games']);
  assert.deepEqual(kinds('Okay so I looked at all of it again and I really want the one from that web page', { chances: none }), ['web'], 'A longer request keeps its key words');
});

test('habits of an app lower the bar, and what was missing there twice comes along', () => {
  const kinds = (more) => chooseTools(tools, 'Make the roof darker', undefined, more).kinds;
  assert.deepEqual(kinds({ chances: { drawing: 0.01 } }), []);
  assert.deepEqual(kinds({ chances: { drawing: 0.01 }, usual: ['drawing'] }), ['drawing']);
  assert.deepEqual(kinds({ chances: { drawing: 0.0001 }, usual: ['drawing'] }), []);
  assert.deepEqual(kinds({ chances: { drawing: 0.0001 }, missed: ['drawing'] }), ['drawing']);

  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-habits-')), 'habits.json'), habits = new ToolHabits(file);
  habits.did('Sketcher', { drawing: true }, true);
  assert.deepEqual(habits.of('sketcher'), { usual: [], missed: [] }, 'Once is no habit');
  habits.did('Sketcher', { drawing: true }, true);
  assert.deepEqual(new ToolHabits(file).of('Sketcher'), { usual: ['drawing'], missed: ['drawing'] });
  // A task that only talked says nothing. Work without these tools makes the habit go away again.
  habits.did('Sketcher', {}, false);
  assert.deepEqual(habits.of('Sketcher').missed, ['drawing']);
  for (let i = 0; i < 4; i++) habits.did('Sketcher', {}, true);
  assert.deepEqual(habits.of('Sketcher'), { usual: [], missed: [] });
  habits.did('Writer', {}, true);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /writer/, 'Only apps with something to remember are kept');
  habits.clear();
  assert.equal(fs.readFileSync(file, 'utf8'), '{}');
  assert.deepEqual(new ToolHabits(file, { on: () => false }).of('Sketcher'), { usual: [], missed: [] });
  fs.rmSync(path.dirname(file), { recursive: true });
});

test('the list says what a tool wants, except where that takes reading', () => {
  const short = (name) => inShort(tools.find((tool) => tool.name === name));
  assert.match(short('draw'), /^draw\(frameId, .*strokes: \[\{points: \[\{x: number, y: number\}\]/);
  assert.match(short('watch_for'), /^watch_for\(until: appears\|/);
  for (const name of ['play', 'react', 'draw_picture', 'run_plan', 'use_connection']) assert.equal(short(name), null, name);
});

test('capabilities transfer only after clear evidence across different apps, without transferring permissions or requests', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-capabilities-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'habits.json'), habits = new ToolHabits(file), intent = { pictures: 0.9, drawing: 0.01 };
  habits.learn('one', { drawing: true }, intent);
  habits.learn('one', { drawing: true }, intent);
  assert.deepEqual(habits.of('three', intent), { usual: [], missed: [] });
  habits.learn('two', { drawing: true }, intent);
  assert.deepEqual(new ToolHabits(file).of('three', intent), { usual: ['drawing'], missed: [] });
  assert.deepEqual(habits.of('three', { pictures: 0.6, drawing: 0.5 }), { usual: [], missed: [] });
  assert.deepEqual(habits.of('three', { web: 0.9, drawing: 0.01 }), { usual: [], missed: [] });
  assert.deepEqual(new ToolHabits(file, { on: () => false }).of('three', intent), { usual: [], missed: [] });
  assert.ok(chooseTools(tools, 'adjust it', undefined, { chances: intent, ...habits.of('three', intent) }).kinds.includes('drawing'));
  habits.clear();
  assert.equal(fs.readFileSync(file, 'utf8'), '{}');
});

test('a call that is nearly right is understood, and nothing is guessed', () => {
  const input = { frameId: 'f', x: 1, y: 2 }, move = { tool: 'move', input };
  for (const given of [move, { tool: 'move', input: JSON.stringify(input) }, { tool: 'move', input: '```json\n' + JSON.stringify(input) + '\n```' }, { tool: 'move', ...input }, { tool: 'mcp__wormdive__move', input }, { tool: 'Move', input },
    { tool: 'move', input: { move: input } }, { tool: 'move', input: { arguments: JSON.stringify(input) } }, { tool: 'move', input: move }, { tool: 'move', input: { frameId: 'f', x: 1 }, y: 2, x: 9 }]) assert.deepEqual(reached(given, shelf), move);
  assert.deepEqual(reached({ tool: 'findWindows' }, shelf), { tool: 'find_windows', input: undefined });
  for (const empty of ['', 'null', undefined, null]) assert.equal(reached({ tool: 'play', input: empty }, shelf).input, undefined);
  assert.deepEqual(reached({ tool: 'use_connection', input: { args: '{}' } }, shelf).input, { args: '{}' }, 'A field of the tool itself is no layer');
  assert.deepEqual(reached({ tool: 'fly', input }, shelf), { tool: 'fly' });
  assert.deepEqual(reached(null, shelf), { tool: undefined });
  assert.throws(() => reached({ tool: 'move', input: '{x:' }, shelf), /JSON text.*Nothing was performed/);
});

// A short stand-in for the service of an AI that gives these answers.
async function run(calls, { runTool, habits, app = 'Sketcher' } = {}) {
  const requests = [], progress = { remaining: 48, effects: [] };
  const done = Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done' }] }] });
  await runProvider({
    config: configFor('openai', {}, 'test-key'), session: { mode: 'control' }, prompt: 'Make the title bold', signal: new AbortController().signal, progress,
    controller: { message() {}, habits, plan: { state: async () => ({ app, own: false, title: 'T', foreground: '1' }), read: async () => null }, observe: async () => ({ text: { frameId: 'f' }, image: 'i' + requests.length }), runTool },
    fetcher: async (_url, { body }) => {
      requests.push(JSON.parse(body));
      const args = calls[requests.length - 1];
      return args ? Response.json({ output: [{ type: 'function_call', name: 'more_tools', call_id: 'c', arguments: JSON.stringify(args) }] }) : done;
    },
  });
  return { requests, progress, answers: requests.slice(1).map(({ input }) => { const { output } = input.at(-1); return JSON.parse(Array.isArray(output) ? output[0].text : output); }) };
}

test('input that is refused comes back with how the tool works, once', async () => {
  const runTool = async () => { throw new Error('strokes is missing. It has to be a list. Nothing was performed.'); };
  const { answers } = await run([{ tool: 'draw', input: { frameId: 'f' } }, { tool: 'draw', input: { frameId: 'f' } }], { runTool });
  assert.match(answers[0].error, /strokes is missing/);
  assert.ok(answers[0].input.properties.strokes && answers[0].about);
  assert.ok(answers[1].error && !answers[1].input);
  const other = await run([{ tool: 'draw', input: { frameId: 'f' } }], { runTool: async () => { throw new Error('The window is gone.'); } });
  assert.ok(!other.answers[0].input, 'Other problems are not about the input');
});

test('a tool that only looks and needs nothing gives its answer at once', async () => {
  const ran = [], { answers } = await run([{ tool: 'watch_motion' }, { tool: 'move' }], { runTool: async (_session, name) => { ran.push(name); return { text: { moving: [] } }; } });
  assert.deepEqual(ran, ['watch_motion']);
  assert.deepEqual(answers[0].moving, []);
  assert.ok(answers[1].input.properties.x, 'One that does something only says how it works');
});

test('what was missing in an app is remembered and comes along in the third task', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-habits-')), habits = new ToolHabits(path.join(folder, 'habits.json'));
  const runTool = async () => ({ text: { performed: true } }), draws = [{ tool: 'draw', input: { frameId: 'f', strokes: [{ points: [{ x: 1, y: 1 }] }] } }];
  const first = await run(draws, { runTool, habits });
  assert.ok(!first.requests[0].tools.some(({ name }) => name === 'draw'));
  await run(draws, { runTool, habits });
  assert.ok((await run([], { runTool, habits })).requests[0].tools.some(({ name }) => name === 'draw'));
  assert.ok(!(await run([], { runTool, habits, app: 'Writer' })).requests[0].tools.some(({ name }) => name === 'draw'));
  fs.rmSync(folder, { recursive: true });
});

// Nobody says the word game here. With a game in front, each of these has to bring what it takes to play.
test('a few words are enough to go on in a game, however they are said', { skip: !ready }, () => {
  const said = ['okay we are going to practice', "let's get some practice in", 'we gotta train first', 'warm up a little', 'go fight some bots', 'put us up against the computer', 'get us in there', 'run it back', 'one more', 'hop in', 'do the tutorial first', 'you need to learn this one',
    'pick somebody good and go', 'figure it out and go for it', 'try the hard one', 'stop falling off', 'you keep dying to the same thing', 'use your abilities', 'quit jumping so much', 'pick up the weapon', 'go back in and do better', 'just mess around in there for a while', 'see how far you get', 'show me what you got'];
  const missing = said.filter((text) => !choose(text, { inGame: true }).tools.some(({ name }) => name === 'play'));
  assert.deepEqual(missing, []);
});
