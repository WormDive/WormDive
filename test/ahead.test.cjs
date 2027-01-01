const assert = require('node:assert/strict');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { Ahead } = require('../src/ahead.cjs');
const { Remarks } = require('../src/remarks.cjs');
const { sketched } = require('../src/controller.cjs');
const { desktopTools } = require('../src/protocol.cjs');
const { configFor, runProvider } = require('../src/providers.cjs');

const reply = (text) => Response.json({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
const calls = (...list) => Response.json({ choices: [{ message: { tool_calls: list.map(([name, args], index) => ({ id: 'c' + index, type: 'function', function: { name, arguments: JSON.stringify(args) } })) }, finish_reason: 'tool_calls' }] });
const shape = { path: 'M0 0H9V9Z', color: '#ff0000' };
const whole = { frameId: 'f1', area: { x: 0, y: 0, toX: 500, toY: 500 }, width: 100, height: 100, shapes: [shape] };

// An AI that needs 60 ms for each answer, and a desktop where every part takes 150 ms.
function rig(answers, { fail = () => null, fronts = [], settings = {}, remarks, took = 150, prompt = 'Paint a picture of a face and type a text' } = {}) {
  const log = [], requests = [], began = Date.now(), at = () => Date.now() - began;
  let frames = 1, front = '7';
  const session = { mode: 'control', frame: { id: 'f1', foreground: '7' }, log: [], remarks };
  const controller = {
    settings: { approvals: 'important', ...settings }, message() {},
    plan: { state: async () => ({ foreground: front, title: 'Paint', app: 'paint' }), read: async () => ({ controls: [] }) },
    returnTo: async () => { log.push('returned'); },
    async observe() { front = fronts.shift() ?? front; session.frame = { id: 'f' + ++frames, foreground: front }; return { image: 'image' + frames, text: { frameId: session.frame.id } }; },
    async runTool(_session, name, args, signal) {
      assert.ok(!session.acting, 'Never two at once');
      session.acting = true;
      try {
        const id = args.shapes?.length ?? args.steps?.[0].text ?? name;
        log.push({ begin: id, at: at(), frameId: args.frameId });
        await delay(took, undefined, { signal });
        const wrong = fail(id);
        if (wrong instanceof Error) throw wrong;
        log.push({ end: id, at: at() });
        session.log.push('did ' + id);
        return { text: { performed: true, ...wrong } };
      } finally { session.acting = false; }
    },
  };
  const progress = { remaining: 48, effects: [] }, abort = new AbortController(), words = [];
  const result = runProvider({
    config: configFor('compatible', { model: 'm', base: 'http://localhost:1/v1' }, 'k'), controller, session, prompt, signal: abort.signal, progress, onWords: (text) => words.push(text),
    fetcher: async (_url, { body, signal }) => { requests.push({ at: at(), body: JSON.parse(body) }); await delay(60, undefined, { signal }); return answers[Math.min(requests.length, answers.length) - 1](); },
  });
  return { result, log, requests, progress, session, abort, words, begun: () => log.filter(({ begin }) => begin).map(({ begin }) => begin) };
}
const draw = (count, more) => ['draw_picture', { ...whole, shapes: Array(count).fill(shape), ...(more && { more }) }];
const last = (task) => JSON.stringify(task.requests.at(-1).body.messages.slice(-2));

test('a picture in parts begins while the AI writes the next part, and stays in order', async () => {
  const task = rig([() => calls(draw(1, true)), () => calls(draw(2, true)), () => calls(['draw_picture', { ...draw(3)[1], reply: 'There it is.' }])]);
  assert.equal(await task.result, 'There it is.');
  assert.deepEqual(task.begun(), [1, 2, 3]);
  const [first] = task.log, second = task.requests[1];
  assert.ok(second.at < task.log.find(({ end }) => end === 1).at, 'The AI is asked before the first part is done');
  assert.ok(second.at - first.at < 60);
  const frames = task.log.filter(({ begin }) => begin).map(({ frameId }) => frameId);
  assert.equal(new Set(frames).size, 3, 'Each part gets a new frame: ' + frames);
  assert.equal(task.requests.length, 3);
  assert.equal(task.progress.effects.length, 3);
  assert.ok(!JSON.stringify(task.requests[2].body).includes('image3'), 'What is seen between the parts costs nothing');
});

test('parts in one answer need no further answers', async () => {
  const task = rig([() => calls(draw(1, true), draw(2, true), ['draw_picture', { ...draw(3)[1], reply: 'Done it.' }])]);
  assert.equal(await task.result, 'Done it.');
  assert.deepEqual(task.begun(), [1, 2, 3]);
  assert.equal(task.requests.length, 1);
});

test('when a part fails, nothing after it is carried out, and the AI learns why', async () => {
  const task = rig([() => calls(draw(1, true)), () => calls(draw(2, true)), () => calls(draw(3)), () => reply('I stopped.')], { fail: (id) => id === 1 ? new Error('The pencil is gone.') : null });
  assert.equal(await task.result, 'I stopped.');
  assert.deepEqual(task.begun(), [1]);
  assert.match(last(task), /did not finish[^]*not carried out[^]*The pencil is gone/);
  // After that it goes on as usual.
  const again = rig([() => calls(draw(1, true)), () => calls(draw(2)), () => calls(draw(3)), () => reply('Good.')], { fail: (id) => id === 1 ? { performed: false, declined: true, reason: 'User declined' } : null });
  assert.equal(await again.result, 'Good.');
  assert.deepEqual(again.begun(), [1, 3]);
});

test('an answer that comes too early waits for the work, and is not believed when the work failed', async () => {
  const good = rig([() => calls(draw(1, true)), () => reply('All done.')]);
  assert.equal(await good.result, 'All done.');
  assert.ok(good.log.some(({ end }) => end === 1), 'The part is finished first');
  assert.ok(!good.words.includes('All done.'), 'Nothing is said while it still draws');
  const bad = rig([() => calls(draw(1, true)), () => reply('All done.'), () => reply('It did not work.')], { fail: () => new Error('No canvas.') });
  assert.equal(await bad.result, 'It did not work.');
  assert.match(last(bad), /not how it ended[^]*No canvas/);
});

test('a part never goes into another window', async () => {
  const task = rig([() => calls(draw(1, true)), () => calls(draw(2)), () => reply('Stopped.')], { fronts: ['7', '9', '9'] });
  assert.equal(await task.result, 'Stopped.');
  assert.deepEqual(task.begun(), [1]);
  assert.ok(task.log.includes('returned'), 'It tries to bring the window back');
  assert.match(last(task), /Another window came in front/);
});

test('a long text is typed while the AI writes on, and keys never go to another window', async () => {
  const type = (text, more, extra) => ['run_plan', { steps: [{ do: 'type', text }], ...(more && { more }), ...extra }];
  const task = rig([() => calls(type('one', true)), () => calls(type('two', true)), () => calls(type('three', false, { reply: 'Written.' }))]);
  assert.equal(await task.result, 'Written.');
  assert.deepEqual(task.begun(), ['one', 'two', 'three']);
  assert.ok(task.requests[1].at < task.log.find(({ end }) => end === 'one').at);
  let front = '1';
  const ran = [], ahead = new Ahead({ run: async (_name, get) => { try { ran.push((await get()).steps[0].text); return { text: '{"performed":true}' }; } catch (error) { return { text: JSON.stringify({ error: error.message }), error: true }; } }, front: async () => front, frame: () => null, again: async () => 'x' });
  await ahead.call('run_plan', () => type('one', true)[1]);
  await delay(5);
  front = '2';
  assert.match((await ahead.call('run_plan', () => type('two')[1])).text, /Another window came to the front/);
  assert.deepEqual(ran, ['one']);
});

test('the AI is at most one part ahead, and warnings of a part are passed on', async () => {
  const waits = [], ahead = new Ahead({ run: () => new Promise((resolve) => waits.push(resolve)), front: async () => '1', frame: () => ({ foreground: '1' }), again: async () => 'x' });
  const send = () => ahead.call('draw_picture', () => ({ more: true, shapes: [] }));
  assert.ok((await send()).part && (await send()).part);
  let third = false;
  const waiting = send().then((result) => { third = true; return result; });
  await delay(20);
  assert.equal(third, false);
  waits.shift()({ text: '{"performed":true,"warning":"Beyond the canvas"}' });
  assert.match((await waiting).text, /Beyond the canvas/);
  assert.equal(ahead.busy, true);
});

test('what the user says stops the parts, and the AI hears what is missing', async () => {
  const remarks = new Remarks(), task = rig([() => calls(draw(1, true)), () => calls(draw(2, true)), () => delay(500).then(() => reply('Never')), () => reply('Changed.')], { remarks, took: 200 });
  while (task.requests.length < 3) await delay(5);
  assert.ok(remarks.add({ text: 'Make it blue' }));
  assert.equal(await task.result, 'Changed.');
  assert.deepEqual(task.begun().filter((id) => id !== 1), []);
  assert.match(last(task), /sent ahead were stopped[^]*Make it blue/);
});

test('stopping the task ends the parts at once', async () => {
  const task = rig([() => calls(draw(1, true)), () => calls(draw(2, true)), () => delay(500).then(() => reply('Never'))], { took: 2000 });
  while (task.requests.length < 2) await delay(5);
  const at = Date.now();
  task.abort.abort();
  await assert.rejects(task.result, { name: 'AbortError' });
  assert.ok(Date.now() - at < 200);
  await delay(50);
  assert.deepEqual(task.begun(), [1]);
});

test('later parts need only their new shapes', () => {
  const session = { canvas: { area: whole.area, width: 100, height: 100, pencil: 'Pencil', color: '#ff0000', open: true } };
  const { more, ...input } = desktopTools.draw_picture.schema.parse({ frameId: 'f1', shapes: [{ path: 'M0 0H5V5Z' }, { path: 'M1 1H5V5Z', color: 'blue' }] });
  const picture = sketched(session, input);
  assert.deepEqual([picture.pencil, picture.width, picture.shapes[0].color, picture.shapes[1].color, picture.open], ['Pencil', 100, '#ff0000', 'blue', undefined]);
  session.canvas.open = false;
  assert.equal(sketched(session, input).shapes[0].color, undefined, 'A new drawing takes the color that is picked');
  assert.throws(() => sketched({}, { fix: [{ shape: 1 }] }), /Give shapes/);
});

test('a picture asked for in other words can go in parts too', async () => {
  const late = (count, extra) => ['more_tools', { tool: 'draw_picture', input: JSON.stringify({ ...draw(count)[1], ...extra }) }];
  const task = rig([() => calls(late(1, { more: true })), () => calls(late(2, { reply: 'Ready.' }))], { prompt: 'Open Notepad' });
  assert.equal(await task.result, 'Ready.');
  assert.deepEqual(task.begun(), [1, 2]);
  assert.ok(task.requests[1].at < task.log.find(({ end }) => end === 1).at);
});

test('who approves every step gets the work in one piece', async () => {
  const has = async (approvals) => { const task = rig([() => reply('Hi')], { settings: { approvals } }); await task.result; return task.requests[0].body.tools.filter(({ function: { parameters } }) => parameters.properties.more).map(({ function: { name } }) => name); };
  assert.deepEqual(await has('important'), ['run_plan', 'draw_picture']);
  assert.deepEqual(await has('always'), []);
});
