const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { configFor, runProvider } = require('../src/providers.cjs');
const { DesktopPlan } = require('../src/desktop-plan.cjs');

// track: where the thing is now, as the helper says it. messages: what the app showed for a moment.
function desktop({ track = () => ({ same: true }), messages = () => [], under = null, approve = true } = {}) {
  const calls = [], native = Object.assign(new EventEmitter(), {
    arm() {},
    request: async (method, fields = {}) => {
      calls.push([method, fields]);
      if (method === 'track') return track(fields, calls.filter(([name]) => name === 'track').length);
      if (method === 'noticed') return { now: 1, following: true, changes: 1, messages: messages() };
      if (method === 'elementAt') return typeof under === 'function' ? under(fields) : under;
      if (method === 'idle') return 60_000;
      return true;
    },
  });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'risky' }), { display: 'd' });
  const session = { mode: 'control', generation: 1, began: Date.now(), abort: new AbortController(), frame: { id: 'f', foreground: '5', time: Date.now(), data: 'picture', bounds: { x: 0, y: 0, width: 1000, height: 1000 } } };
  controller.session = session;
  controller.askReview = async (_session, reason) => { calls.push(['asked', reason]); return approve; };
  return { controller, session, calls, clicks: () => calls.filter(([method]) => method === 'action').map(([, { action }]) => action), click: (input = {}) => controller.runTool(session, 'click', { frameId: 'f', x: 100, y: 100, ...input }) };
}

test('a click goes where the thing is now, and ahead of it when it is on its way', async () => {
  const still = desktop();
  await still.click();
  assert.deepEqual([still.clicks()[0].x, still.clicks()[0].y, still.clicks()[0].drift], [100, 100, undefined]);

  const moved = desktop({ track: () => ({ x: 100, y: 260, across: 0, down: 0, at: 5 }) });
  await moved.click();
  assert.deepEqual([moved.clicks()[0].x, moved.clicks()[0].y, moved.clicks()[0].drift], [100, 260, undefined]);
  assert.ok(moved.calls.filter(([method]) => method === 'elementAt').every(([, { y }]) => y === 260), 'What is checked is what will be clicked');

  const going = desktop({ track: (_fields, times) => ({ x: 100, y: 200 + 50 * times, across: 0, down: 300, at: 5 * times }) });
  await going.click();
  assert.deepEqual(going.clicks()[0].drift, { across: 0, down: 300, at: 10 });
  assert.equal(going.clicks()[0].y, 300, 'It is looked for once more right before the click');
});

test('a place that only looks different is clicked as before, and a thing that got away is not', async () => {
  const different = desktop({ track: () => ({ lost: true }) });
  await different.click();
  assert.equal(different.clicks()[0].y, 100);
  const away = desktop({ track: (_fields, times) => times > 1 ? { lost: true } : { x: 100, y: 300, across: 0, down: 900, at: 1 } });
  await assert.rejects(away.click(), /has moved away/);
  assert.equal(away.clicks().length, 0);
});

test('what sends or buys is asked about where the thing is now', async () => {
  const task = desktop({ approve: false, track: () => ({ x: 100, y: 400, across: 0, down: 0, at: 1 }), under: ({ y }) => ({ kind: 'button', name: y === 400 ? 'Place order' : 'Help', x: 0, y: 0, width: 10, height: 10 }) });
  assert.equal((await task.click()).text.declined, true);
  assert.equal(task.calls.filter(([method]) => method === 'asked').length, 1);
  assert.equal(task.clicks().length, 0);
});

test('only what came and went since the last time is told, once', async () => {
  let shown = [{ text: 'Old', ago: 90_000, gone: true }, { text: 'Saved', ago: 5, gone: true }, { text: 'Still here', ago: 5, gone: false }];
  const { controller, session } = desktop({ messages: () => shown });
  session.began = Date.now() - 1000;
  assert.deepEqual(await controller.cameAndWent(session), ['Saved']);
  shown = [{ text: 'Saved', ago: 800, gone: true }];
  assert.deepEqual(await controller.cameAndWent(session), []);
  session.secret = true;
  shown = [{ text: 'Your code is 1', ago: 0, gone: true }];
  assert.deepEqual(await controller.cameAndWent(session), []);
});

test('a message counts as the answer to a click, so nothing is pressed twice', async () => {
  const asked = [], said = (answer) => ({ isWeb: () => false, controller: { saidSomething: async () => answer, require() {} }, controls: async () => { asked.push('read'); return null; }, pause: async () => {} });
  const click = { control: { kind: 'button', name: 'Copy' }, seen: { foreground: '1' }, answered: { changed: false } };
  await DesktopPlan.prototype.secondWay.call(said(true), {}, click);
  assert.deepEqual(asked, []);
  await DesktopPlan.prototype.secondWay.call(said(false), {}, click);
  assert.ok(asked.length);
});

// What the AI gets after a click with a reply, when the app showed this for a moment
async function told(messages, reply = 'I saved it.') {
  const requests = [];
  const answer = await runProvider({
    config: configFor('openai', {}, 'test-key'), session: { mode: 'control' }, prompt: 'Save this', signal: new AbortController().signal, progress: { remaining: 48, effects: [] },
    controller: { message() {}, observe: async () => ({ text: {}, image: 'image-' + Math.random() }), runTool: async () => ({ text: { performed: true } }), cameAndWent: async () => messages },
    fetcher: async (_url, { body }) => {
      requests.push(body);
      return Response.json({ output: requests.length > 1 ? [{ type: 'message', content: [{ type: 'output_text', text: 'It was not saved.' }] }] : [{ type: 'function_call', name: 'click', call_id: 'c', arguments: JSON.stringify({ x: 1, y: 1, frameId: 'f', ...(reply && { reply }) }) }] });
    },
  });
  return { answer, requests };
}

test('a message that something went wrong keeps WormDive from saying that it worked', async () => {
  for (const text of ['The file could not be saved', 'Upload failed', 'You don’t have permission. Access denied']) {
    const { answer, requests } = await told([text]);
    assert.equal(requests.length, 2, text);
    assert.match(requests[1], /was not said, because the app showed this message/);
    assert.equal(answer, 'It was not saved.');
  }
});

test('good news costs no call, and is told when there is one anyway', async () => {
  for (const messages of [[], ['Saved'], ['Link copied to clipboard'], ['3 items moved']]) assert.equal((await told(messages)).requests.length, 1, String(messages));
  assert.match((await told(['Link copied'], null)).requests[1], /shownBriefly[^]*Link copied/);
});
