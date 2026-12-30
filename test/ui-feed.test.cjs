const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { Feed } = require('../src/ui-feed.cjs');

// The real preload, with a pretend Electron around it. page.heard holds what the listeners of the page got.
function page() {
  const channels = {}, heard = [];
  let api;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/preload.cjs'), 'utf8'), { require: () => ({
    contextBridge: { exposeInMainWorld: (_name, value) => { api = value; } }, ipcRenderer: { on: (channel, listener) => { channels[channel] = listener; }, invoke() {}, send() {} },
  }) });
  api.on('state', (state) => heard.push(state));
  return { heard, get: (news) => channels.state({}, structuredClone(news)) };
}

const state = (more = {}) => ({ status: 'Ready', session: null, tasks: [], messages: [], ...more });

test('a window hears only what changed, and its page still knows the whole state', () => {
  const window = page(), sent = [];
  const feed = new Feed((news) => { sent.push(news); window.get(news); }, { messages: true });
  const chat = Array.from({ length: 80 }, (_, i) => ({ role: 'user', text: 'Message ' + i + ' with some words in it' }));
  feed.tell(state({ messages: chat }));
  feed.tell(state({ messages: chat }));
  assert.equal(sent.length, 1, 'Nothing new, nothing sent');
  feed.tell(state({ messages: chat, status: 'Thinking' }));
  assert.deepEqual(sent[1], { whole: false, news: { status: 'Thinking' } });
  const { status, session, tasks, messages } = window.heard.at(-1);
  assert.deepEqual([status, session, tasks.length, messages], ['Thinking', null, 0, undefined]);
  // One message comes, and the oldest leaves.
  const next = [...chat.slice(1), { role: 'model', text: 'Done.', secret: 'not for the window' }];
  feed.tell(state({ messages: next, status: 'Thinking' }));
  assert.deepEqual(sent[2].news, { messages: { drop: 1, add: [{ role: 'model', text: 'Done.' }] } });
  assert.ok(JSON.stringify(sent[2]).length < 120 && JSON.stringify(sent[0]).length > 4000);
  // One in the middle was taken back.
  feed.tell(state({ messages: next.filter((_, i) => i !== 40), status: 'Thinking' }));
  assert.deepEqual([sent[3].news.messages.drop, sent[3].news.messages.add.length], [80, 79]);
});

test('a window without the chat never gets it, and a page that was loaded again gets everything', () => {
  const sent = [];
  let ready = false;
  const feed = new Feed((news) => ready && sent.push(news) > 0);
  assert.equal(feed.tell(state({ messages: [{ role: 'user', text: 'private' }] })), false);
  ready = true;
  feed.tell(state({ messages: [{ role: 'user', text: 'private' }] }));
  assert.deepEqual(sent, [{ whole: true, news: { status: 'Ready', session: null, tasks: [] } }], 'What was lost while it loaded is told again');
  feed.reset();
  feed.tell(state());
  assert.equal(sent[1].whole, true);
});
