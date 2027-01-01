const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { parseCommand } = require('../src/local-commands.cjs');
const { quiet, needsName } = require('../src/pc-words.cjs');
const { displayText } = require('../src/display-words.cjs');
const { parseChoice } = require('../src/wake-phrase.cjs');
const { DesktopPlan } = require('../src/desktop-plan.cjs');
const { Pc } = require('../src/pc.cjs');

// The real part for Windows runs here on two displays that do not exist, so no screen ever changes.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-screens-')), program = path.join(folder, 'screens.exe'), at = (...parts) => path.join(__dirname, ...parts);
test.before(() => {
  const made = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/r:System.Web.Extensions.dll', '/out:' + program, at('..', 'native', 'Displays.cs'), at('fixtures', 'Screens.cs')], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stdout);
});
test.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

function screens(t) {
  const child = spawn(program, [], { windowsHide: true }), waiting = new Map();
  let next = 0;
  createInterface({ input: child.stdout }).on('line', (line) => { const { id, result, error } = JSON.parse(line), { resolve, reject } = waiting.get(id); error === null ? resolve(result) : reject(new Error(error)); });
  t.after(() => new Promise((done) => { child.once('exit', done); child.stdin.end(); }));
  const ask = (fields) => new Promise((resolve, reject) => { waiting.set(++next, { resolve, reject }); child.stdin.write(JSON.stringify({ id: next, ...fields }) + '\n'); });
  const native = { request: (method, fields) => { assert.equal(method, 'machine'); return ask(fields); } };
  // Where each display is, how big, how fast, and how it is turned.
  const now = async () => (await ask({ act: 'display', order: 'read' })).displays.map(({ bounds: { x, y, width, height }, hertz, turned }) => [x, y, width, height, hertz, turned].join(' '));
  const pc = new Pc({ native, display: () => String.raw`\\.\DISPLAY1` });
  const say = (text, answer) => { const [step, more] = parseCommand(text); assert.ok(!more); return pc.do(step, async (question, must, options) => { asked.push(question); assert.equal(must, true); return answer === undefined ? new Promise(() => {}) : typeof answer === 'function' ? answer(options) : answer; }); };
  const asked = [];
  return { ask, now, pc, say, asked };
}
const START = ['0 0 1920 1080 144 0', '1920 0 2560 1440 60 0'];

test('What the displays are set to is told without a question', async (t) => {
  const { say, asked } = screens(t);
  assert.equal(await say('what is my screen resolution?'), 'The main screen is at 1920 × 1080. The right screen is at 2560 × 1440. Its own resolution is 3840 × 2160.');
  assert.equal(await say('what is the refresh rate of my second monitor?'), 'The right screen runs at 60 Hz.');
  assert.equal(await say('what refresh rates can the main display do?'), 'The main screen offers 144 and 60 Hz at 1920 × 1080.');
  assert.equal(await say('what resolutions does the right monitor support'), 'The right screen offers 3840 × 2160, 2560 × 1440 and 1920 × 1080.');
  assert.equal(await say('how many monitors do I have'), '2 displays are connected: the main screen at 1920 × 1080 and 144 Hz and the right screen at 2560 × 1440 and 60 Hz, with HDR.');
  assert.equal(await say('is HDR on?'), 'The main screen does not offer HDR. The right screen has HDR on.');
  assert.equal(await say('which monitor is my main one'), 'The main screen is at 1920 × 1080. The others are right of it.');
  assert.deepEqual(asked, []);
});

test('A change stays when the user says so, and only then it is saved', async (t) => {
  const { ask, now, say, asked } = screens(t);
  assert.equal(await say('set the right monitor to 4k', 'Keep it'), 'The right screen is at 3840 × 2160 now.');
  assert.match(asked[0], /Keep it\? Without an answer it goes back in 15 seconds\.$/);
  assert.deepEqual(await now(), [START[0], '1920 0 3840 2160 60 0']);
  assert.deepEqual(await ask({ act: 'calls' }), ['change 3840x2160 60 0 2', 'change 3840x2160 60 0 0', 'change 3840x2160 60 0 1'], 'Tested, tried, and saved');
  assert.equal(await say('set my refresh rate to 60', 'Keep it'), 'The main screen is at 1920 × 1080 and 60 Hz now.');
  assert.equal(await say('rotate my screen', 'Keep it'), 'The main screen is turned now.');
  assert.equal((await now())[0], '0 0 1080 1920 60 1');
  assert.equal(await say('set my screen to 720p', 'Keep it'), 'The main screen is at 1280 × 720 now.');
  assert.equal((await now())[0], '0 0 720 1280 60 1', 'It stays upright');
  assert.equal(await say('turn my screen back to landscape', 'Keep it'), 'The main screen is turned now.');
  assert.equal((await now())[0], '0 0 1280 720 60 0');
  assert.equal(await say('make the right monitor my main display', 'Keep it'), 'The right screen is the main one now.');
  assert.deepEqual(await now(), ['-1920 0 1280 720 60 0', '0 0 3840 2160 60 0']);
});

test('No, an error, a stopped task, and no answer at all bring the old arrangement back', async (t) => {
  const { now, pc, say } = screens(t);
  for (const text of ['set my screen to 720p', 'rotate my screen', 'make the right monitor my main display', 'use only the right monitor', 'turn off the second monitor', 'duplicate my displays']) {
    assert.equal(await say(text, async () => { assert.notDeepEqual(await now(), START, text); return 'Go back'; }), 'The display is back as it was.');
    assert.deepEqual(await now(), START, text);
  }
  await assert.rejects(say('set my screen to 720p', () => { throw new Error('The session ended.'); }), /session ended/);
  assert.deepEqual(await now(), START);
  pc.displays.wait = 300;
  let signal;
  assert.equal(await say('set my screen to 720p', (options) => { signal = options.signal; return new Promise(() => {}); }), 'There was no answer, so the display is back as it was.');
  assert.equal(signal.aborted, true, 'The question goes away');
  assert.deepEqual(await now(), START);
});

test('The helper takes a change back by itself when the app is gone', async (t) => {
  const { ask, now } = screens(t), change = { act: 'display', order: 'only', targets: ['0.0.101'] };
  await ask({ ...change, seconds: 1 });
  assert.deepEqual(await now(), ['0 0 2560 1440 60 0']);
  await assert.rejects(ask(change), /still waits/);
  await delay(1300);
  assert.deepEqual(await now(), START);
  assert.equal(await ask({ act: 'display', order: 'keep' }), false, 'Too late');
  assert.deepEqual(await now(), START);
  await ask(change);
  await ask({ act: 'leave' });
  assert.deepEqual(await now(), START, 'Also when it ends');
  await ask({ ...change, seconds: 1 });
  assert.equal(await ask({ act: 'display', order: 'keep' }), true);
  await delay(1300);
  assert.deepEqual(await now(), ['0 0 2560 1440 60 0'], 'What was kept stays');
});

test('A helper that was started again still knows the way back', async (t) => {
  const first = screens(t), { before } = await first.ask({ act: 'display', order: 'read' }), second = screens(t);
  await second.ask({ act: 'display', order: 'inside' });
  await second.ask({ act: 'display', order: 'keep' });
  assert.equal(await second.ask({ act: 'display', order: 'back', before }), true);
  assert.deepEqual(await second.now(), START);
  await assert.rejects(second.ask({ act: 'display', order: 'back', before: 'AAAA' }), /not known/);
});

test('A change that fails halfway is undone, and one that Windows refuses does nothing', async (t) => {
  const { ask, now, say, asked } = screens(t);
  await ask({ act: 'hang', on: true });
  await assert.rejects(say('duplicate my displays', 'Keep it'), /driver stopped/);
  assert.deepEqual(await now(), START);
  await ask({ act: 'refuse', on: true });
  await assert.rejects(say('set my screen to 720p', 'Keep it'), /did not accept/);
  assert.deepEqual(await now(), START);
  assert.deepEqual(asked, []);
});

test('Only what a display reports is offered', async (t) => {
  const { ask, now, say, asked } = screens(t);
  await assert.rejects(say('set my screen to 1440p', 'Keep it'), /does not offer 2560 × 1440\. It offers 1920 × 1080, 1280 × 720 and 1024 × 768\./);
  await assert.rejects(say('set my screen to 240 hz', 'Keep it'), /does not offer 240 Hz at 1920 × 1080\. It offers 144 and 60 Hz\./);
  await assert.rejects(say('raise my resolution', 'Keep it'), /no higher resolution/);
  await assert.rejects(ask({ act: 'display', order: 'mode', display: String.raw`\\.\DISPLAY1`, width: 5000, height: 3000, hertz: 60, turned: 0 }), /does not offer/);
  assert.match(await say('set my screen to 144 hz'), /already/);
  assert.match(await say('extend my displays'), /already/);
  assert.match(await say('make my main display the main one') ?? '', /already/);
  assert.deepEqual(asked, []);
  assert.deepEqual(await now(), START);
});

test('One display and both the same: going from one to the other', async (t) => {
  const { now, say } = screens(t);
  assert.equal(await say('duplicate my displays', 'Keep it'), 'The displays now show the same.');
  assert.deepEqual(await now(), ['0 0 1920 1080 60 0', '0 0 1920 1080 60 0']);
  await assert.rejects(say('use only the left screen', 'Keep it'), /not clear/);
  assert.equal(await say('second screen only', 'Keep it'), 'Only the external screen is in use now.');
  assert.equal((await now()).length, 1);
  assert.equal(await say('pc screen only', 'Keep it'), 'Only the built-in screen is in use now.');
  await assert.rejects(say('turn off the main screen', 'Keep it'), /stays on/);
  assert.equal(await say('extend my displays', 'Keep it'), 'The desktop now goes across your displays.');
  assert.deepEqual(await now(), START);
});

test('The question reaches the user with its own answers and its own end', async () => {
  let got;
  const plan = new DesktopPlan({ askReview: async (_session, question, signal, options) => { got = { question, signal, options }; return 'Keep it'; } });
  plan.pc = { do: (_step, ask) => ask('Keep it?', true, { choices: ['Keep it', 'Go back'], signal: AbortSignal.abort() }) };
  assert.equal(await plan.step({}, { do: 'pc', target: 'display', act: 'extend', sure: true }, new AbortController().signal), 'Keep it');
  assert.deepEqual(got.options, { must: true, choices: ['Keep it', 'Go back'] });
  assert.equal(got.signal.aborted, true);
  plan.pc = { do: (_step, ask) => ask('Sure?', false) };
  await plan.step({}, { do: 'pc', target: 'empty', sure: true });
  assert.deepEqual(got.options, { must: false });
});

test('Keep and go back are understood however they are said', () => {
  const answer = (text) => parseChoice(text, ['Keep it', 'Go back']);
  for (const text of ['keep it', 'Yes', 'yes, keep it', 'keep', 'leave it like that', 'looks good', 'that’s better', 'go ahead', 'keep it please']) assert.equal(answer(text), 'Keep it', text);
  for (const text of ['go back', 'no', 'no, go back', 'change it back', 'undo that', 'revert', 'don’t keep it', 'cancel', 'that looks worse', 'put it back to how it was']) assert.equal(answer(text), 'Go back', text);
  for (const text of ['what time is it', 'I left my keys', 'keep the change for the driver']) assert.equal(answer(text), null, text);
  assert.equal(parseChoice('yes', ['Save', 'Don’t save', 'Cancel']), null, 'Other questions stay as they were');
});

test('Requests about the displays, and sentences that only look like them', () => {
  const made = (text) => { const steps = parseCommand(text); return steps?.length === 1 && ['display', 'screens'].includes(steps[0].target) ? steps[0] : null; };
  const same = (text, wanted) => { const { do: _do, target, text: _text, ...step } = made(text) ?? {}; assert.deepEqual({ target, ...step }, wanted, text); };
  for (const text of ['set my resolution to 1920x1080', 'change the screen resolution to 1080p', 'Can you make my display full HD?', 'switch to 1080p resolution', 'put the monitor at 1,920 by 1,080']) same(text, { target: 'display', act: 'resolution', size: [1920, 1080] });
  same('set the left monitor to 2560 by 1440 at 144 hertz', { target: 'display', act: 'resolution', size: [2560, 1440], rate: 144, display: 'left' });
  for (const text of ['set my monitor to 144hz', 'change the refresh rate to 144', 'switch to 144 hz']) same(text, { target: 'display', act: 'rate', rate: 144 });
  for (const text of ['my screen is upside down', 'turn the screen back to normal', 'put my monitor in landscape mode']) same(text, { target: 'display', act: 'turn', way: 'landscape' });
  for (const text of ['only use the main monitor', 'use only the main display', 'main screen only']) same(text, { target: 'display', act: 'only', display: 'main' });
  for (const text of ['make the left monitor my main display', 'change my main monitor to the left one', 'set the left screen as primary']) same(text, { target: 'display', act: 'main', display: 'left' });
  for (const text of ['turn off the monitor', 'turn off my screen', 'set the video to 1080p', 'play it in 4k', 'make it the main one', 'make the screen brighter', 'open OBS and set the resolution to 1080p', 'what is the resolution of this video', 'move this window to the left monitor', 'duplicate this tab', 'mirror my screen', 'make the blue one the main color', 'set the tone to 440 hz', 'rotate this picture', 'change the resolution', 'open display settings', 'use the second monitor', 'don’t rotate my screen', 'set my screen to 1080p if the game starts', 'which screen should I buy'])
    assert.equal(made(text), null, text);
  assert.equal(quiet(parseCommand('what is my screen resolution')), true);
  assert.equal(quiet(parseCommand('rotate my screen')), false);
  assert.equal(needsName(parseCommand('rotate my screen')), true);
  // The few fields an AI has
  assert.deepEqual(displayText('1920x1080 at 144 Hz', 'left').size, [1920, 1080]);
  for (const [text, act] of [['144 Hz', 'rate'], ['highest resolution', 'resolution'], ['portrait', 'turn'], ['landscape', 'turn'], ['extend', 'extend'], ['duplicate', 'duplicate'], ['main', 'main'], ['1920x1080', 'resolution']]) assert.equal(displayText(text, 'right')?.act, act, text);
  assert.equal(displayText('only', 'left').display, 'left');
  assert.equal(displayText('off'), undefined, 'Which one has to be said');
  assert.equal(displayText('purple'), undefined);
});
