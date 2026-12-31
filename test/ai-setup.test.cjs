const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { AiSetup, KEY_PAGES, PROGRAMS, wantsSetup, named, words } = require('../src/ai-setup.cjs');
const { clientState, clients } = require('../src/ai-clients.cjs');
const { providers } = require('../src/providers.cjs');

test('wanting to connect an AI is understood in many words, and another login is a task', () => {
  for (const text of ['/login', '/login.', 'log in to Claude', 'Sign me in to ChatGPT', 'Can you help me set up my AI?', 'set my AI up', 'connect my Claude account', 'How do I connect ChatGPT?', 'I want to link my Codex account',
    'Okay, walk me through setting up the AI', 'add an API key', 'please sign in with my Claude plan', 'hook up Gemini', 'AI setup'])
    assert.equal(wantsSetup(text), true, text);
  for (const text of ['log in to Discord', 'sign in', 'open Claude', 'log in to my bank', 'set up a meeting with Claude', 'add AI to my essay', 'write about setting up AI', 'ask Claude to log in to the server', 'connect to the wifi', 'set up my AI art folder'])
    assert.equal(wantsSetup(text), false, text);
  assert.deepEqual(['/login', 'log in to Claude', 'connect chat gpt'].map(named), [null, 'claude', 'codex']);
});

test('every step has its words, and somebody in the Claude app hears that this is not enough', () => {
  for (const program of Object.keys(PROGRAMS)) for (const step of ['look', 'missing', 'signed-out', 'waiting', 'late', 'ready']) {
    const { title, text } = words(step, { program });
    assert.ok(title && text && !/undefined|null/.test(title + text), program + ' ' + step);
  }
  assert.match(words('signed-out', { program: 'claude' }).text, /app is not enough/);
  assert.doesNotMatch(words('signed-out', { program: 'codex' }).text, /not enough/);
  assert.equal(words('missing', { program: 'claude', canOpen: true }).go, 'open-app');
  assert.match(words('key', { label: 'Google', keyPage: true, free: true }).text, /may use what you send/);
  assert.equal(words('key', { label: 'Meta' }).go, undefined);
  for (const id of Object.keys(KEY_PAGES)) assert.ok(providers[id]?.key, id);
  for (const [kind, { statusArgs }] of Object.entries(clients)) if (statusArgs) assert.ok(PROGRAMS[kind], kind);
});

function guide(states, front = { own: true }, more = {}) {
  const heard = [], marks = [];
  const setup = new AiSetup({
    state: async () => states.length > 1 ? states.shift() : states[0], front: async () => front, locate: async (text) => ({ found: 'control', x: 1, name: text }),
    mark: (place) => marks.push(place && place.name), changed: (program, state) => heard.push(program + ' ' + state), wait: async () => { await new Promise(setImmediate); }, ...more,
  });
  return { setup, heard, marks };
}

test('it goes on by itself when somebody has signed in, and shows the button that is meant', async () => {
  const page = { own: false, web: true, app: 'chrome', title: 'Authorize Claude Code - Google Chrome' };
  const one = guide(['signed-out', 'signed-out', 'ready'], page);
  await one.setup.watch('claude', 'signed-out');
  assert.deepEqual(one.heard, ['claude ready']);
  assert.ok(one.marks.includes('Authorize'));
  // Nothing stays on the screen.
  assert.equal(one.marks.at(-1), null);
  assert.equal((await guide(['missing'], { app: 'Claude', title: 'Claude' }).setup.point('claude')).name, 'Code');
  for (const front of [{ own: true }, { web: true, app: 'chrome', title: 'My bank' }, { app: 'notepad', title: 'Claude' }, null]) assert.equal(await guide(['missing'], front).setup.point('claude'), null);
});

test('closing the guide ends the waiting, and so does a long time', async () => {
  const closed = guide(['signed-out']), waiting = closed.setup.watch('codex', 'signed-out');
  closed.setup.stop();
  await waiting;
  assert.deepEqual(closed.heard, []);
  const slow = guide(['signed-out'], undefined, { limit: 20 });
  await slow.setup.watch('codex', 'signed-out');
  assert.deepEqual(slow.heard, ['codex late']);
});

test('the program itself tells whether it is signed in', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-state-'));
  try {
    const program = (name, code) => { const file = path.join(folder, name); writeFileSync(file, code); return file; };
    assert.equal(await clientState('claude', program('in.js', 'process.exit(process.argv.slice(2).join() === "auth,status" ? 0 : 5)')), 'ready');
    assert.equal(await clientState('codex', program('out.js', 'process.exit(process.argv.slice(2).join() === "login,status" ? 1 : 0)')), 'signed-out');
    assert.equal(await clientState('claude', path.join(folder, 'gone.exe')), 'missing');
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
