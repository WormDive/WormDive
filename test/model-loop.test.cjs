const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { configFor, runProvider } = require('../src/providers.cjs');

const config = configFor('openai', {}, 'test-key');
const call = (name, args) => Response.json({
  output: [{ type: 'function_call', name, call_id: 'c', arguments: JSON.stringify(args) }],
  usage: { input_tokens: 100, output_tokens: 10, input_tokens_details: { cached_tokens: 40 } },
});
const done = () => Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done' }] }] });

function run(replies, { runTool, plan, ...options } = {}) {
  let frames = 0;
  const requests = [];
  const progress = { remaining: 48, effects: [] };
  return {
    requests, progress,
    result: runProvider({
      config, session: { mode: 'control' }, prompt: 'Do this task', signal: new AbortController().signal, progress,
      controller: {
        message() {}, plan,
        observe: async () => ({ text: { frameId: 'f' + ++frames }, image: 'image-' + frames }),
        runTool: runTool ?? (async () => ({ text: { performed: true } })),
      },
      fetcher: async (_url, { body }) => {
        requests.push(JSON.parse(body));
        const reply = replies[Math.min(requests.length, replies.length) - 1];
        return reply();
      },
      ...options,
    }),
  };
}

test('an input returns the next screen, so click then type takes one call each', async () => {
  const task = run([() => call('click', { x: 1, y: 1, frameId: 'f1' }), () => call('type_text', { frameId: 'f2', text: 'a' }), done]);
  assert.equal(await task.result, 'Done');
  assert.equal(task.requests.length, 3);
  const [text, image] = task.requests[1].input.at(-1).output;
  assert.deepEqual(JSON.parse(text.text), { performed: true, screen: { frameId: 'f2' } });
  assert.match(image.image_url, /image-2$/);
  assert.equal(JSON.stringify(task.requests[2]).match(/input_image/g).length, 1, 'Only the latest screen is sent');
  assert.deepEqual([task.progress.calls, task.progress.input, task.progress.cached], [3, 200, 80]);
});

test('dropped connections, busy servers, and short rate limits are retried without repeating an input', async () => {
  let inputs = 0;
  const failures = [
    () => { throw new TypeError('fetch failed'); },
    () => Response.json({ error: { message: 'busy' } }, { status: 503 }),
  ];
  const task = run([() => call('click', { x: 1, y: 1, frameId: 'f1' }), ...failures, done],
    { runTool: async () => { inputs++; return { text: { performed: true } }; } });
  assert.equal(await task.result, 'Done');
  assert.equal(inputs, 1);

  const limited = () => Response.json({ error: { message: 'slow down' } }, { status: 429, headers: { 'retry-after': '1' } });
  assert.equal(await run([limited, done], { waitForRate: true }).result, 'Done');
  await assert.rejects(run([limited, done]).result, /429/);
  await assert.rejects(run([() => Response.json({ error: { message: 'bad key' } }, { status: 401 })]).result, /401/);
});

test('a model stuck on one spot is warned, then stopped', { timeout: 20_000 }, async () => {
  const click = () => call('click', { x: 500, y: 500, frameId: 'f' });
  const task = run([click], { controller: { message() {}, observe: async () => ({ text: {}, image: 'same' }), runTool: async () => ({ text: { performed: true } }) } });
  await assert.rejects(task.result, /12 times in a row and nothing changed/);
  assert.match(JSON.stringify(task.requests[3].input.at(-1)), /3 times in a row[^]*with repeat/);
  assert.equal(task.requests.length, 14);
  // Where something happens each time, it may go on longer.
  const lively = run([click]);
  await assert.rejects(lively.result, /got nothing done in 48 steps/);
});

function desktop(action) {
  const native = new EventEmitter();
  const calls = [];
  let idle = 0;
  native.request = async (method, fields) => {
    calls.push({ method, fields });
    if (method === 'idle') return idle += 700;
    if (method === 'action') await action?.(fields.action, calls);
    return true;
  };
  const controller = new Controller(native, { speed: 'balanced' });
  const session = { mode: 'control', generation: 1, abort: new AbortController() };
  controller.display = 'd';
  controller.session = session;
  session.frame = { id: 'f', foreground: '5', time: Date.now() };
  return { controller, session, calls };
}
const steps = [{ action: 'click', x: 10, y: 20 }, { action: 'type', text: 'hi' }, { action: 'press', keys: ['Return'] }];

test('one click can go on with what is already in view, and stops when a place has changed', async () => {
  const inputs = ({ calls }) => calls.filter(({ method }) => method === 'action').map(({ fields }) => fields.action.type), first = { frameId: 'f', x: 100, y: 100 };
  const then = [{ action: 'click', x: 102, y: 100 }, { action: 'click', x: 500, y: 500 }, { action: 'type', text: 'hi' }];
  const good = desktop();
  assert.equal((await good.controller.runTool(good.session, 'click', { ...first, then })).text.performed, true);
  assert.deepEqual(inputs(good), ['click', 'click', 'click', 'type']);
  assert.deepEqual(good.calls.filter(({ method }) => method === 'samePlace').map(({ fields }) => fields.x), [500], 'Only a place that was not clicked yet is compared');

  const covered = desktop(), request = covered.controller.native.request;
  covered.controller.native.request = async (method, fields) => method === 'samePlace' ? false : request(method, fields);
  await assert.rejects(covered.controller.runTool(covered.session, 'click', { ...first, then }), /Step 3 of 4 stopped.*looks different/);
  assert.deepEqual(inputs(covered), ['click', 'click']);

  const wrong = desktop();
  await assert.rejects(wrong.controller.runTool(wrong.session, 'click', { ...first, then: [{ action: 'type' }] }), /Step 2 \(type\) needs text/);
  assert.equal(wrong.calls.length, 0);
});

test('a click waits for what has to load, and says when it did not come', async () => {
  for (const comes of [true, false]) {
    const { controller, session, calls } = desktop(), waited = [];
    controller.plan.waitFor = async (_, target, seconds) => { waited.push(target, seconds, calls.filter(({ method }) => method === 'action').length); if (!comes) throw Object.assign(new Error('“Inbox” did not appear within 10 seconds.'), { absent: true }); };
    const { text } = await controller.runTool(session, 'click', { frameId: 'f', x: 10, y: 20, until: 'Inbox' });
    assert.deepEqual(waited, ['Inbox', 10, 1]);
    assert.equal(text.performed, true);
    assert.equal(text.note, comes ? undefined : '“Inbox” did not appear within 10 seconds.');
  }
});

test('steps run in order, are checked before any run, and stop at the first failure', async () => {
  const good = desktop();
  assert.equal((await good.controller.runTool(good.session, 'perform_steps', { frameId: 'f', steps })).text.performed, true);
  assert.deepEqual(good.calls.filter(({ method }) => method === 'action').map(({ fields }) => fields.action.type), ['click', 'type', 'press']);

  const invalid = desktop();
  await assert.rejects(invalid.controller.runTool(invalid.session, 'perform_steps', { frameId: 'f', steps: [steps[0], { action: 'type' }] }), /needs text/);
  assert.equal(invalid.calls.length, 0);

  const failing = desktop(({ type }) => { if (type === 'type') throw new Error('The focused window changed.'); });
  await assert.rejects(failing.controller.runTool(failing.session, 'perform_steps', { frameId: 'f', steps }), /Step 2 of 3 stopped.*performed/);
  assert.equal(failing.calls.filter(({ method }) => method === 'action').length, 2);

  const guide = desktop();
  guide.session.mode = 'guide';
  await assert.rejects(guide.controller.runTool(guide.session, 'perform_steps', { frameId: 'f', steps }), /guidance only/);
});

test('when the person takes over, WormDive waits for them to finish before answering the model', async () => {
  const { controller, session, calls } = desktop(() => { throw new Error('Paused for user input. Wait.'); });
  await assert.rejects(controller.runTool(session, 'click', { frameId: 'f', x: 1, y: 1 }), /Paused for user input/);
  assert.equal(calls.filter(({ method }) => method === 'idle').length, 2);
});

test('a picture is taken only when it is needed', async () => {
  const pictures = (request) => (JSON.stringify(request).match(/input_image/g) ?? []).length;
  const plan = { state: async () => ({ title: 'Notes', app: 'notepad' }), read: async () => ({ window: 'Notes', controls: ['button “Save” 10,10'] }) };
  const task = run([() => call('run_plan', { steps: [{ do: 'undo' }] }), () => call('run_plan', { steps: [{ do: 'undo' }], look: true }), done], { prompt: 'Make my notes bold', plan });
  assert.equal(await task.result, 'Done');
  assert.deepEqual(task.requests.map(pictures), [0, 0, 1]);
  assert.match(JSON.stringify(task.requests[0]), /The window in front is “Notes”/);
  assert.match(task.requests[1].input.at(-1).output, /button “Save”/, 'Names stand in for the picture');
  const error = run([done], { prompt: 'What does this error mean?', plan });
  await error.result;
  assert.equal(pictures(error.requests[0]), 0);
  assert.match(JSON.stringify(error.requests[0]), /button “Save”/, 'The names answer it');
  const nameless = run([done], { prompt: 'What does this error mean?', plan: { ...plan, read: async () => ({ controls: [] }) } });
  await nameless.result;
  assert.equal(pictures(nameless.requests[0]), 1, 'What has no names can only be seen');
  const chat = run([done], { prompt: 'What is the capital of France?', plan });
  await chat.result;
  assert.doesNotMatch(JSON.stringify(chat.requests[0]), /button “Save”|input_image/, 'A chat needs nothing from the screen');
  const calls = [];
  const drawing = run([done], { prompt: 'Skydive, open paint, draw me a house.', plan, session: { mode: 'control', head: Promise.resolve('WormDive opened Paint.'), opening: null },
    runTool: async (_session, name, args) => { calls.push([name, args.steps]); return { text: { completed: ['maximized'] } }; } });
  await drawing.result;
  assert.deepEqual(calls, [['run_plan', [{ do: 'window', change: 'maximize' }]]]);
  assert.equal(pictures(drawing.requests[0]), 1, 'The first request already shows the canvas');
  assert.match(JSON.stringify(drawing.requests[0]), /WormDive opened Paint.*Save.*Everything is ready/);
  const failed = run([done], { prompt: 'Open Paint and draw a cat', plan, session: { mode: 'control', head: Promise.resolve('WormDive could not open “Paint”.') } });
  await failed.result;
  assert.equal(pictures(failed.requests[0]), 0);
  const opening = run([done], { prompt: 'Open Paint and draw this shape', plan });
  await opening.result;
  assert.equal(pictures(opening.requests[0]), 0);
});

test('the names in front come with the task, and an AI that takes small steps is shown the quicker way', async () => {
  const plan = { state: async () => ({ title: 'Notes', app: 'notepad' }), read: async () => ({ window: 'Notes', controls: ['button “Save” 10,10'] }) };
  const first = async (prompt) => { const task = run([done], { prompt, plan }); await task.result; return JSON.stringify(task.requests[0].input); };
  assert.match(await first('Make my notes bold'), /button “Save”/);
  for (const other of ['Open Calculator and add 2 and 3', 'How are you today?']) assert.doesNotMatch(await first(other), /button “Save”/);
  const step = (x) => () => call('click', { x, y: 1, frameId: 'f' });
  const slow = run([step(1), step(200), step(400), done], { plan });
  await slow.result;
  const outputs = slow.requests.at(-1).input.filter(({ type }) => type === 'function_call_output').map(({ output }) => JSON.stringify(output));
  assert.deepEqual(outputs.map((text) => /run_plan with these names/.test(text)), [false, true, false]);
  const stopped = run([() => call('run_plan', { steps: [{ do: 'undo' }] }), done], { plan, runTool: async () => ({ text: { performed: false, stopped: 'No control.' } }) });
  await stopped.result;
  assert.match(JSON.stringify(stopped.requests[1].input.at(-1)), /inView.*Save/);
});

test('the last action can carry the reply, which saves a turn, but only when it worked', async () => {
  const ending = () => call('run_plan', { steps: [{ do: 'undo' }], reply: 'Okay, that’s undone.' });
  const good = run([ending]);
  assert.equal(await good.result, 'Okay, that’s undone.');
  assert.equal(good.requests.length, 1);
  const failed = run([ending, done], { runTool: async () => ({ text: { performed: false, stopped: 'No window.' } }) });
  assert.equal(await failed.result, 'Done');
  assert.equal(failed.requests.length, 2);
  const typed = run([() => call('type_text', { frameId: 'f', text: 'a', reply: 'It’s in there.' })]);
  assert.equal(await typed.result, 'It’s in there.');
});

test('commands are offered with what this PC has, and not when they are turned off', async () => {
  const controller = (runsCommands) => ({ message() {}, observe: async () => ({ text: {}, image: 'i' }), runTool: async () => ({ text: { performed: true, exitCode: 0, output: '3' } }), runsCommands, commands: { about: async () => 'This PC has node.' } });
  const on = run([() => call('run_command', { command: 'Get-Date' }), done], { controller: controller(true) });
  await on.result;
  assert.ok(on.requests[0].tools.some(({ name }) => name === 'run_command'));
  assert.match(JSON.stringify(on.requests[0].input), /This PC has node/);
  assert.match(on.progress.effects.join(), /Ran the command “Get-Date”/);
  const off = run([done], { controller: controller(false) });
  await off.result;
  assert.ok(!off.requests[0].tools.some(({ name }) => name === 'run_command'));
  assert.doesNotMatch(JSON.stringify(off.requests[0].input), /This PC has node/);
});

test('a chat and a game carry few tools, and the others can still be reached', async () => {
  const names = (request) => request.tools.map(({ name }) => name), ran = [];
  const chat = run([() => call('more_tools', { tool: 'run_plan' }), () => call('more_tools', { tool: 'run_plan', input: '{"steps":[{"do":"press","keys":["A"]}]}' }), done],
    { prompt: 'How are you today?', runTool: async (_session, name, args) => { ran.push([name, args]); return { text: { performed: true } }; } });
  assert.equal(await chat.result, 'Done');
  assert.ok(!names(chat.requests[0]).includes('run_plan') && names(chat.requests[0]).includes('more_tools'));
  assert.ok(JSON.parse(chat.requests[1].input.at(-1).output).input.properties.steps);
  assert.equal(ran[0][0], 'run_plan');
  const play = run([done], { prompt: 'Play this game and get a high score' });
  await play.result;
  assert.ok(names(play.requests[0]).includes('play') && names(play.requests[0]).includes('run_plan') && !names(play.requests[0]).some((name) => ['react', 'write_file', 'draw_picture'].includes(name)));
  const work = run([done], { prompt: 'Open Notepad' });
  await work.result;
  assert.ok(['run_plan', 'write_file', 'read_controls'].every((name) => names(work.requests[0]).includes(name)));
});

test('old talk brings no tools, except when the request only goes on with it', async () => {
  const kinds = async (prompt, context) => { const task = run([done], { prompt, context }); await task.result; return task.requests[0].tools.map(({ name }) => name); };
  const old = 'Prior conversation:\nuser: Draw a cat in Paint\nmodel: I drew it. Tell me when you want a game or a web page.';
  const other = await kinds('Open the settings', old + '\nuser: Open Notepad\nmodel: Done.');
  assert.ok(!other.includes('play') && !other.includes('use_web') && other.includes('run_plan'));
  assert.ok((await kinds('Do it again', 'Prior conversation:\nuser: Play the shooting game\nmodel: Done.')).includes('play'));
  assert.ok(!(await kinds('How are you?', old)).includes('draw_picture'));
});

test('a chat that turns into work gets the tools for it', async () => {
  const { Remarks } = require('../src/remarks.cjs'), session = { mode: 'control', remarks: new Remarks() };
  const task = run([() => { session.remarks.add({ text: 'Okay, open Notepad and write that down' }); return done(); }, done], { prompt: 'How are you today?', session });
  await task.result;
  const names = (index) => task.requests[index].tools.map(({ name }) => name);
  assert.ok(!names(0).includes('run_plan') && names(1).includes('run_plan'));
});

test('tools for drawing and games come only with such a request, and can still be reached', async () => {
  const names = (request) => request.tools.map(({ name }) => name);
  const plain = run([() => call('more_tools', { tool: 'react' }), () => call('more_tools', { tool: 'react', input: '{"seconds":1}' }), () => call('more_tools', { tool: 'click', input: '{}' }), done],
    { prompt: 'Open Notepad', runTool: async (_session, name, args) => { ran.push([name, args]); return { text: { performed: true } }; } }), ran = [];
  assert.equal(await plain.result, 'Done');
  assert.ok(names(plain.requests[0]).includes('more_tools') && !names(plain.requests[0]).some((name) => ['draw_picture', 'react'].includes(name)));
  assert.doesNotMatch(JSON.stringify(plain.requests[0].input), /call play one time|draw_picture/);
  const told = JSON.parse(plain.requests[1].input.at(-1).output);
  assert.match(told.about, /90 times a second/);
  assert.match(told.note, /call play one time/);
  assert.ok(told.input.properties.rules);
  assert.deepEqual(ran, [['react', { seconds: 1 }]], 'It runs under its own name, so the same rules apply');
  assert.match(JSON.stringify(plain.requests[3].input.at(-1)), /Choose one of these tools/);
  assert.equal(JSON.stringify(plain.requests[0].tools), JSON.stringify(plain.requests[3].tools), 'The list stays the same, so it can be reused');
  assert.ok(plain.progress.each.tools > 1000);

  const draws = run([done], { prompt: 'Draw a house' });
  await draws.result;
  assert.ok(names(draws.requests[0]).includes('draw_picture') && !names(draws.requests[0]).includes('react'));
  assert.match(draws.requests[0].input.find(({ role }) => role === 'user').content[0].text, /use draw_picture in a paint program/);
  const same = plain.requests[0].tools.length;
  assert.equal(JSON.stringify(draws.requests[0].tools.slice(0, same)), JSON.stringify(plain.requests[0].tools), 'Two different requests begin the same');
  const rules = (request) => request.input.filter(({ role }) => role === 'developer');
  assert.deepEqual(rules(draws.requests[0]), rules(plain.requests[0]));
  const later = run([done], { prompt: 'Make it better', context: 'user: Draw a house' });
  await later.result;
  assert.ok(names(later.requests[0]).includes('draw_picture'), 'A remark about a picture still has the tools');
});

test('Older tools for single steps wait behind more_tools, and programs over MCP keep them', async () => {
  const { desktopTools, instructions, ownInstructions, older } = require('../src/protocol.cjs'), ran = [];
  const late = ['find_windows', 'focus_window', 'move', 'drag', 'perform_steps', 'annotate', 'clear_annotations'];
  const task = run([() => call('more_tools', { tool: 'drag', input: '{"x":1}' }), done], { prompt: 'Open Notepad', runTool: async (_session, name) => { ran.push(name); return { text: { performed: true } }; } });
  await task.result;
  const { tools } = task.requests[0], more = tools.find(({ name }) => name === 'more_tools');
  assert.ok(!tools.some(({ name }) => late.includes(name)));
  assert.ok(late.every((name) => more.description.includes(name) && desktopTools[name]));
  assert.match(more.description, /focus_window\(windowId\)/, 'Its input stands there, so one call is enough');
  assert.deepEqual(ran, ['drag']);
  assert.match(instructions, /perform_steps/);
  assert.match(instructions, /annotate/);
  assert.doesNotMatch(ownInstructions, /perform_steps|annotate/);
  assert.ok(!Object.keys(older).some((kind) => kind in require('../src/protocol.cjs').special), 'Their notes stay out of what MCP programs read');
  const guide = run([done], { prompt: 'Show me where to click', session: { mode: 'guide' } });
  await guide.result;
  assert.ok(guide.requests[0].tools.some(({ name }) => name === 'annotate') && !JSON.stringify(guide.requests[0].tools).includes('perform_steps'));
});

test('A model that cannot see still reaches special tools that need no picture', async () => {
  const task = run([done], { config: { ...config, blind: true }, prompt: 'Open Notepad', controller: { message() {}, runTool: async () => ({ text: {} }), connections: { about: () => '', named: () => false } } });
  await task.result;
  const more = task.requests[0].tools.find(({ name }) => name === 'more_tools');
  assert.ok(more.parameters.properties.tool.enum.includes('use_connection'));
  assert.ok(!more.parameters.properties.tool.enum.some((name) => ['draw', 'react', 'drag', 'learn_object'].includes(name)));
});

test('what goes on with a game has play in its list, however it is said, and other work does not', async () => {
  const tools = async (prompt, about = true) => { const asked = [], task = run([done], { prompt, controller: { message() {}, observe: async () => ({ text: { frameId: 'f' }, image: 'i' }), runTool: async () => ({ text: {} }), gameInMind: async (said, { opens }) => { asked.push(said); return about && !opens; } } }); await task.result; return task.requests[0].tools; };
  const names = (list) => list.map(({ name }) => name), usual = await tools('Open Notepad', false), game = await tools('Play this game and get a high score', false);
  for (const said of ['Okay, so then do it.', 'Get ready and then do it', 'restart it', 'And don’t start until the timer is gone', 'Listen, they come up right in front of you, so when it says go you have to be ready'])
    assert.ok(names(await tools(said)).includes('play'), said);
  for (const said of ['go beat the record', 'I want you to beat the high score', 'go to the next challenge']) assert.ok(names(await tools(said, false)).includes('play'), said);
  // The same list as in every other request about a game, so it comes from the cache.
  assert.equal(JSON.stringify(await tools('restart it')), JSON.stringify(game));
  assert.equal(JSON.stringify(await tools('Open Notepad')), JSON.stringify(usual));
  assert.ok(!names(await tools('Draw a cat')).includes('play'));
  for (const said of ['start recording my screen', 'restart my computer', 'round this number up', 'get my medical records', 'read the last round of comments']) assert.ok(!names(await tools(said, false)).includes('play'), said);
});

test('a click with a reply ends the task only when something in view has changed', async () => {
  const ending = () => call('click', { x: 5, y: 5, frameId: 'f', reply: 'It’s open.' });
  const works = run([() => call('observe', {}), ending]);
  assert.equal(await works.result, 'It’s open.');
  assert.equal(works.requests.length, 2);
  const missed = run([() => call('observe', {}), ending, done], { controller: { message() {}, observe: async () => ({ text: {}, image: 'same' }), runTool: async (_session, name) => name === 'observe' ? { text: {}, image: 'same' } : { text: { performed: true } } } });
  assert.equal(await missed.result, 'Done');
  assert.match(JSON.stringify(missed.requests[2].input.at(-1)), /your reply was not said/);
  assert.match(missed.progress.trail.join(), /^start|observe .*click .*answer /);
});

test('a small tool that waits behind more_tools is listed with its fields, so it needs no call to ask', async () => {
  const task = run([() => call('more_tools', { tool: 'move', input: JSON.stringify({ frameId: 'f', x: 5, y: 5 }) }), done]);
  await task.result;
  const more = task.requests[0].tools.find(({ name }) => name === 'more_tools');
  assert.match(more.description, /move\(frameId.*x.*y/);
  assert.match(task.progress.trail.join(), /more_tools>move /);
});
