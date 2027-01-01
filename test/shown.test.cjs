const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');
const test = require('node:test');

const root = path.resolve(__dirname, '..'), helper = process.env.WORMDIVE_HELPER ?? path.join(root, 'build', 'WormDiveNative.exe');
const skip = process.platform !== 'win32' || !fs.existsSync(helper);

// "shown" ends before the helper makes its hooks. What is clicked and typed here is made up, and so is the clock.
function play(scene) {
  const run = spawnSync(helper, ['shown'], { input: JSON.stringify(scene) + '\n', encoding: 'utf8', windowsHide: true });
  assert.equal(run.status, 0, run.stderr);
  const steps = run.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
  assert.equal(steps.pop().event, 'played');
  assert.deepEqual(steps.map((step) => step.n), steps.map((_, i) => i + 1));
  return steps.slice(2, -1);
}

const box = (key, kind, y, more = {}) => ({ key, name: key, kind, window: '1', x: 100, y, width: 200, height: 20, ...more });
const scene = (steps, more = {}) => ({
  front: '1', windows: [{ id: '1', title: 'Form', app: 'shop' }, { id: '2', title: 'Other', app: 'mail', later: true }, { id: '3', title: 'WormDive', app: 'WormDive', own: true }, { id: '4', title: 'Vault', app: 'vault', guarded: true }],
  things: [box('Name', 'field', 100, { text: '' }), box('Password', 'field', 140, { secret: true, text: 'x' }), box('Save', 'button', 180), box('Alerts', 'checkbox', 220, { on: false }), box('Canvas', 'pane', 260), box('Page', 'document', 300, { fixed: true, text: 'Some words' }),
    box('Shell', 'document', 340, { text: 'login as bob' }), box('Ours', 'button', 380, { window: '3' }), box('Key', 'field', 420, { window: '4', text: '' })],
  steps: steps.flat().sort((a, b) => a.at - b.at), ...more,
});
const click = (at, y, more = {}) => [{ at: at - 300, mouse: 0x200, x: 150, y }, { at, mouse: 0x201, x: 150, y, ...more }, { at: at + 60, mouse: 0x202, x: 150, y, ...more }];
const key = (at, code) => [{ at, key: code }, { at: at + 30, key: code, up: true }];
// into: the field that shows the letters a moment later.
const type = (at, words, into, gap = 120) => [...words].flatMap((letter, i) => [...key(at + i * gap, letter === '\b' ? 8 : letter === ' ' ? 32 : letter.toUpperCase().charCodeAt(0)),
  ...into ? [{ at: at + i * gap + 15, set: into, to: { text: [...words.slice(0, i + 1)].reduce((text, one) => one === '\b' ? text.slice(0, -1) : text + one, '') } }] : []]);
const focus = (at, key) => ({ at, focus: key });
const what = (steps) => steps.map((step) => step.what);

test('clicks, switches, and words in a field are told with their control', { skip }, () => {
  const steps = play(scene([click(1000, 110), focus(1010, 'Name'), type(1500, 'oslp\bo', 'Name'), key(2600, 13), click(4000, 230), { at: 4020, set: 'Alerts', to: { on: true } }, click(6000, 190), click(6200, 190), { at: 8000, taken: true }]));
  assert.deepEqual(what(steps), ['click', 'type', 'keys', 'click', 'click']);
  const [first, typed, enter, alerts, save] = steps;
  assert.equal(first.control.name, 'Name');
  assert.equal(first.sure, true);
  assert.deepEqual(first.control.spot, { x: 0.25, y: 0.5 });
  assert.equal(typed.text, 'oslo');
  assert.equal(typed.value, 'oslo');
  assert.equal(typed.control.name, 'Name');
  assert.deepEqual(enter.keys, ['Return']);
  assert.equal(alerts.control.on, false);
  assert.deepEqual(alerts.after, { on: true });
  assert.equal(save.times, 2);
});

test('nothing of a password is told, also when the app is slow to go there', { skip }, () => {
  const secret = (steps) => { assert.doesNotMatch(JSON.stringify(steps), /hunter|unter|hunt/i); return steps; };
  // Straight into it.
  let steps = secret(play(scene([click(1000, 150), focus(1010, 'Password'), type(1400, 'hunter', null), key(2300, 13)])));
  assert.deepEqual(what(steps), ['click', 'secret', 'keys']);
  assert.equal(steps[1].control.secret, true);
  // The keyboard is still said to be in the field before it when the first letters come.
  for (const late of [60, 200, 400, 700]) {
    steps = secret(play(scene([focus(0, 'Name'), type(500, 'bob', 'Name'), key(1000, 9), focus(1000 + late, 'Password'), type(1050, 'hunter', null, 110), key(1800, 13), click(4000, 190)])));
    assert.deepEqual(what(steps), ['type', 'keys', 'secret', 'keys', 'click'], String(late));
    assert.equal(steps[0].text, 'bob');
  }
  // It never gets there for as long as it is typed: then it is not told either.
  steps = secret(play(scene([focus(0, 'Name'), type(500, 'bob', 'Name'), key(1000, 9), type(1050, 'hunter', null, 110), key(1800, 13), focus(1900, 'Save')])));
  assert.equal(steps[2].unread, true);
  assert.equal(steps[2].text, null);
  // The page goes on by itself, in the middle of typing.
  steps = secret(play(scene([focus(0, 'Name'), type(500, 'bob', 'Name'), focus(760, 'Password'), type(860, 'hunter', null), key(2000, 13)])));
  assert.ok(what(steps).includes('secret'));
  // Every look takes so long that Enter was already pressed, and the keyboard is in a plain field again.
  steps = secret(play(scene([click(1000, 150), focus(1010, 'Password'), type(1100, 'hunter', null, 60), key(1500, 13), focus(1520, 'Name'), click(5000, 190)], { slow: 700 })));
  assert.ok(steps.some((step) => step.what === 'secret' || step.unread));
  // Made visible with the eye beside it.
  steps = secret(play(scene([click(1000, 150), focus(1010, 'Password'), type(1400, 'hunt', null), { at: 2200, set: 'Password', to: { secret: false, text: 'hunt' } }, click(3000, 150), type(3600, 'er', null), key(4200, 13)])));
  assert.deepEqual(what(steps), ['click', 'secret', 'click', 'secret', 'keys']);
  // A command line shows nothing of it.
  steps = secret(play(scene([focus(0, 'Shell'), type(500, 'hunter', null), key(1500, 13)])));
  assert.deepEqual(what(steps), ['type', 'keys']);
  assert.equal(steps[0].unread, true);
  // The lock screen kept the moment to itself in which the Windows key was let go.
  steps = secret(play(scene([{ at: 300, key: 91 }, focus(0, 'Password'), type(1000, 'hunter', null).map((one) => ({ ...one, held: 16 })), key(2200, 13)])));
  assert.deepEqual(what(steps), ['secret', 'keys']);
  // A window that Windows keeps out of pictures.
  steps = secret(play(scene([{ at: 500, front: '4' }, click(1000, 430), focus(1010, 'Key'), type(1500, 'hunter', 'Key'), key(2500, 13)])));
  assert.deepEqual(what(steps), ['window', 'click', 'secret', 'keys']);
  assert.ok(steps.every((step) => step.window.title === '' && step.window.guarded && !step.control));
});

test('keys, pasting, the wheel, and dragging', { skip }, () => {
  const paste = (at) => [{ at, key: 162 }, { at: at + 20, key: 86 }, { at: at + 60, key: 86, up: true }, { at: at + 80, key: 162, up: true }];
  let steps = play(scene([focus(0, 'Name'), paste(500), { at: 560, set: 'Name', to: { text: 'From elsewhere' } }, key(1500, 9), key(1600, 9), key(1700, 9), focus(1750, 'Page'), key(2500, 74), key(3200, 91)]));
  assert.deepEqual(steps.map((step) => step.keys ?? step.value), [['ControlKey', 'V'], 'From elsewhere', ['Tab'], ['J'], ['LWin']]);
  assert.equal(steps[1].pasted, true);
  assert.equal(steps[1].text, '');
  assert.equal(steps[2].times, 3);
  steps = play(scene([focus(0, 'Password'), paste(500), key(1500, 9)]));
  assert.deepEqual(what(steps), ['keys', 'secret', 'keys']);
  // AltGr comes with a Control that nobody pressed. An accent waits for its letter.
  steps = play(scene([focus(0, 'Name'), [{ at: 500, key: 162, scan: 0x21d }, { at: 500, key: 165 }, { at: 550, key: 69 }, { at: 580, key: 69, up: true }, { at: 600, key: 162, scan: 0x21d, up: true }, { at: 600, key: 165, up: true }, { at: 560, set: 'Name', to: { text: '€' } }], key(700, 221), key(800, 69), { at: 815, set: 'Name', to: { text: '€é' } }, key(1500, 9)]));
  assert.equal(steps[0].text, '€é');
  // A key of WormDive is no part of it, and neither is the Windows key that belongs to it.
  steps = play(scene([{ at: 500, key: 91 }, { at: 550, taken: true }, { at: 700, key: 91, up: true }]));
  assert.deepEqual(steps, []);
  const wheel = (at, data) => ({ at, mouse: 0x20a, x: 150, y: 310, data });
  steps = play(scene([wheel(500, -120), wheel(600, -120), wheel(700, -60), wheel(1000, 120), { at: 2000, mouse: 0x201, x: 110, y: 270 }, { at: 2400, mouse: 0x202, x: 250, y: 275 }]));
  assert.deepEqual(steps.map((step) => [step.what, step.direction, step.notches]), [['scroll', 'down', 2.5], ['scroll', 'up', 1], ['drag', undefined, undefined]]);
  assert.equal(steps[2].from.control.name, 'Canvas');
  assert.equal(steps[2].to.control.spot.x, 0.75);
  assert.equal(steps[2].ms, 400);
});

test('windows are told when they come, and nothing is told from WormDive', { skip }, () => {
  const steps = play(scene([{ at: 500, front: '3' }, click(1000, 390), type(1500, 'done', null), key(2200, 13), { at: 3000, front: '2' }, { at: 4000, front: '1' }, click(5000, 190), { at: 5100, set: '1', to: { title: 'Saved' } }, { at: 12000, set: '1', to: { title: 'Saved (1)' } }, { at: 14000, taken: true }]));
  assert.deepEqual(steps.map((step) => [step.what, step.why, step.window.title, step.opened]), [['window', 'front', 'Other', true], ['window', 'front', 'Form', undefined], ['click', undefined, 'Form', undefined], ['window', 'title', 'Saved', undefined]]);
  // What no app describes is not guessed.
  const [unread] = play(scene([focus(0, 'Canvas'), type(500, 'abc', null), key(1500, 13)]));
  assert.equal(unread.unread, true);
});

test('it ends by itself when nobody says that it is done', { skip }, () => {
  const run = spawnSync(helper, ['shown'], { input: JSON.stringify(scene([click(1000, 190), click(9000, 190)], { limit: 5000 })) + '\n', encoding: 'utf8', windowsHide: true });
  const steps = run.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
  assert.deepEqual(what(steps), ['start', 'window', 'click', 'end', undefined]);
  assert.equal(steps[3].why, 'limit');
});

// A real window beside the screen that never comes to the front.
test('real controls are described, and a password is never read', { skip }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-shown-')), program = path.join(folder, 'form.exe');
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + program, path.join(__dirname, 'fixtures', 'shown-world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const world = spawn(program, { windowsHide: true }), seen = spawn(helper, ['shown'], { windowsHide: true });
  t.after(async () => { seen.stdin.end(); world.kill(); await once(world, 'exit').catch(() => {}); fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const lines = createInterface({ input: seen.stdout })[Symbol.asyncIterator]();
  const [, window] = String((await once(world.stdout, 'data'))[0]).trim().split(' ');
  const look = async (name) => { seen.stdin.write(JSON.stringify({ look: window, name }) + '\n'); return JSON.parse((await lines.next()).value).control; };
  const secret = await look('Password field');
  assert.equal(secret.secret, true);
  assert.equal(secret.text, null);
  assert.doesNotMatch(JSON.stringify(secret), /hunter/);
  assert.equal(secret.app, 'form');
  assert.equal(secret.guarded, false);
  assert.equal(secret.blind, false);
  assert.equal(secret.letter?.length, 1);
  const remember = await look('Remember');
  assert.equal(remember.told.on, true);
  assert.equal(remember.told.kind, 'checkbox');
  // Its number is another one each time, so it is no name for it.
  assert.equal(remember.told.id, '');
  assert.equal(remember.hit, 'Remember');
  assert.deepEqual(remember.told.inside[0], { name: 'Address', kind: 'group' });
  assert.ok(remember.told.near.length > 0);
  assert.doesNotMatch(JSON.stringify(remember), /hunter/);
  const person = await look('Person 3');
  assert.equal(person.told.row.number, 3);
  assert.ok(person.told.row.cells.includes('Bergen'));
});
