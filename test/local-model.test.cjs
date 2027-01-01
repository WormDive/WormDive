const assert = require('node:assert/strict');
const http = require('node:http');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { LocalModel, check, suits, named, agrees, best, readAnswer } = require('../src/local-model.cjs');

const VIEW = ['button “Bold” 100,40 off', 'button “Italic” 120,40 on', 'button “Save” 20,40', 'button “Send” 900,40', 'button “Löschen” 910,40', 'button “Отправить” 920,40', 'button “Export” 30,40 grayed out', 'tab “Insert” 200,20', 'item “Notes” 1,1', 'item “Notes” 1,9',
  'checkbox “Wrap text” 300,40 off', 'dropdown “Font size” 400,40 = 12', 'field “Title” 500,90 = My “old” plan', 'field “Password” 500,120', 'button without a name (close) 990,5'];
const controls = named(VIEW), apps = [{ name: 'Krita' }, { name: 'Notepad' }];
const sure = (...steps) => ({ sure: true, steps }), look = (request, ...steps) => check(sure(...steps), { request, controls, apps });

// A server like those of Ollama, LM Studio, and llama.cpp. say: what its model answers.
async function server(t, say, { models = ['qwen3.5:4b'], status, show } = {}) {
  const asked = [];
  const made = http.createServer((request, response) => {
    let text = '';
    request.on('data', (part) => { text += part; }).on('end', async () => {
      const json = (value, code = 200) => { response.writeHead(code, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };
      if (request.url === '/v1/models') return json({ data: models.map((id) => ({ id })) });
      if (request.url === '/api/version') return json({ version: '1' });
      if (request.url === '/api/show') return json({ capabilities: ['completion', 'tools'], ...show });
      if (request.url !== '/v1/chat/completions') return json({}, 404);
      const body = JSON.parse(text), { content } = body.messages[1];
      asked.push(body);
      const code = status?.(body);
      if (code) return json({ error: 'no' }, code);
      const answer = body.max_tokens === 1 ? '' : await say(content, body);
      json({ choices: [{ message: { content: typeof answer === 'string' ? answer : JSON.stringify(answer) }, finish_reason: 'stop' }] });
    });
  });
  await new Promise((resolve) => made.listen(0, '127.0.0.1', resolve));
  t.after(() => { made.closeAllConnections(); made.close(); });
  const { port } = made.address();
  // Servers that really run on this PC are left alone.
  const fetcher = (url, options) => new URL(url).port === String(port) ? fetch(url, options) : Promise.reject(new TypeError('fetch failed'));
  return { asked, fetcher, env: { OLLAMA_HOST: '127.0.0.1:' + port }, stop: () => { made.closeAllConnections(); made.close(); } };
}
async function model(t, say, options = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'wormdive-local-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const made = await server(t, say, options), file = join(folder, 'local-model.json');
  const local = new LocalModel({ file, limit: 600, ...made, ...options.more });
  return { ...made, file, local, begin: (request, more) => local.begin({ request, read: async () => ({ app: 'writer', controls: VIEW }), apps: async () => apps, ...more }) };
}
const BOLD = sure({ do: 'click', target: 'Bold' }), DONE = [{ do: 'turn', target: 'Bold', text: 'on' }];
// Lets it earn its place.
async function trained(made) {
  await made.local.prepare();
  for (let i = 0; i < 5; i++) await made.local.finished(await made.begin('make the text thicker'), DONE, 8000);
  assert.equal(made.local.record.works, true);
}

test('only names that are in view once and can be used that way are accepted', () => {
  assert.deepEqual(look('go to the insert page', { do: 'click', target: 'insert' }).steps, [{ do: 'click', target: 'Insert', kind: 'tab' }]);
  assert.deepEqual(look('make the text thicker', { do: 'click', target: 'Bold' }).steps, [{ do: 'turn', target: 'Bold', text: 'on', kind: 'button' }], 'It is never clicked off');
  for (const [target, why] of [['Italic', 'on'], ['Underline', 'name'], ['Notes', 'name'], ['Export', 'name'], ['Title', 'name'], ['Send', 'risky'], ['Löschen', 'risky'], ['Отправить', 'risky'], ['', 'name'], [undefined, 'name'], [7, 'name']])
    assert.equal(look('go there', { do: 'click', target }).why, why, String(target));
  assert.equal(look('wrap the lines', { do: 'turn', target: 'Wrap text', text: 'on' }).steps[0].text, 'on');
  assert.equal(look('wrap the lines', { do: 'turn', target: 'Save', text: 'on' }).why, 'name');
  assert.equal(look('start krita', { do: 'open_app', target: 'krita' }).steps[0].target, 'Krita');
  assert.equal(look('start blender', { do: 'open_app', target: 'Blender' }).why, 'name');
});

test('it types only words of the user, and not into a field for a password', () => {
  assert.deepEqual(look('put Blue Harbor in the title', { do: 'type', target: 'Title', text: 'blue harbor' }).steps, [{ do: 'type', target: 'Title', text: 'Blue Harbor', kind: 'field' }]);
  assert.equal(look('put a nice name in the title', { do: 'type', target: 'Title', text: 'Sunny Days' }).why, 'words');
  assert.equal(look('put harbors in the title', { do: 'type', target: 'Title', text: 'harbor' }).why, 'words');
  assert.equal(look('put hunter in there', { do: 'type', target: 'Password', text: 'hunter' }).why, 'risky');
  assert.equal(look('put rock and roll in the title', { do: 'type', target: 'Title', text: 'rock and roll' }).steps.length, 1);
});

test('half an answer, strange deeds, and dangerous keys go to the AI', () => {
  const bold = { do: 'click', target: 'Bold' };
  assert.equal(look('make it thick and wrap the lines', bold).why, 'part');
  assert.equal(look('make it thick and wrap the lines', bold, { do: 'turn', target: 'Wrap text', text: 'on' }).steps.length, 2);
  assert.equal(look('okay, make it thick, please', bold).steps.length, 1);
  assert.equal(look('start krita and make it thick', { do: 'open_app', target: 'Krita' }, bold).why, 'blind');
  for (const step of [{ do: 'send', text: 'hi' }, { do: 'pc', target: 'shutdown' }, { do: 'window', change: 'close' }, { ...bold, if: 'x' }, { do: 'window' }, { do: 'scroll' }, { do: 'scroll', amount: 5000 }, null]) assert.ok(look('do it', step).why, JSON.stringify(step));
  for (const keys of [['Enter'], ['Delete'], ['Ctrl', 'W'], ['Alt', 'F4'], ['nonsense'], 'Escape', []]) assert.ok(look('do it', { do: 'press', keys }).why, String(keys));
  assert.deepEqual(look('get me out of here', { do: 'press', keys: ['Esc'] }).steps, [{ do: 'press', keys: ['Escape'] }]);
  for (const answer of [null, {}, { sure: 'yes', steps: [bold] }, { sure: false, steps: [bold] }, { sure: true }, sure(), sure(bold, bold, bold, bold, bold)]) assert.ok(check(answer, { request: 'x', controls }).why);
});

test('only plain requests are asked about', () => {
  for (const text of ['make the text thicker', 'go to the insert page', 'use the next tab', 'mach den text fett', 'get rid of the sidebar', 'bigger letters please']) assert.ok(suits(text), text);
  for (const text of ['which of these is bold?', 'tell Sam I am late and send it', 'delete this', 'make every title thicker', 'do not make it thicker', 'when it is done make it bold', 'write a poem', 'lösche das', 'borra esto', 'сделай жирным', '', 'one\ntwo', 'word '.repeat(40)])
    assert.ok(!suits(text), text);
});

test('the answer is read with thoughts or a fence around it', () => {
  for (const text of ['{"sure":false}', '<think>{"sure":true}</think>{"sure":false}', 'thoughts</think>\n```json\n{"sure":false}\n```']) assert.deepEqual(readAnswer(text), { sure: false });
  for (const text of ['', undefined, 'Bold', '{"sure":']) assert.equal(readAnswer(text), null);
});

test('a model of a fitting size is chosen, and none that runs elsewhere', () => {
  const pick = (...ids) => best(ids.map((id) => ({ id })))?.id;
  assert.equal(pick('qwen3.5:9b', 'qwen3.5:4b', 'qwen3.5:0.8b', 'qwen4:35b'), 'qwen3.5:4b');
  assert.equal(pick('google/gemma-4-e4b', 'llama-70b'), 'google/gemma-4-e4b');
  for (const id of ['nomic-embed-4b', 'big:4b-cloud', 'big-4b:cloud', 'qwen4:35b-a3b', 'unknown']) assert.equal(pick(id), undefined, id);
});

test('guesses count as right only when the AI did the same', () => {
  const guess = [{ do: 'click', target: 'Insert' }];
  assert.equal(agrees(guess, [{ do: 'open_app', target: 'writer' }, { do: 'click', target: 'insert' }, { do: 'wait', target: 'Table' }]), true);
  assert.equal(agrees(guess, [{ do: 'click', target: 'Insert' }, { do: 'click', target: 'Table' }]), false);
  assert.equal(agrees(guess, []), null);
  assert.equal(agrees(guess, undefined), null);
});

test('it practices first, then does plain steps, and remembers how it went', async (t) => {
  const made = await model(t, () => BOLD), { local } = made;
  assert.equal(await made.begin('make the text thicker'), null, 'Nothing waits for a model that has to be found and loaded');
  await local.prepare();
  const guess = await made.begin('make the text thicker');
  assert.equal(guess.steps, undefined, 'While it practices the AI does the work');
  await local.finished(guess, DONE, 8000);
  assert.match(local.tell(), /practicing\. 1 of 1/);
  for (let i = 0; i < 4; i++) await local.finished(await made.begin('make the text thicker'), DONE, 8000);
  const use = await made.begin('make the text thicker');
  assert.deepEqual(use.steps, [{ do: 'turn', target: 'Bold', text: 'on', kind: 'button' }]);
  local.result(use, true);
  assert.match(local.tell(), /1 right, 0 wrong/);
  local.wrong(use);
  assert.match(local.tell(), /0 right, 1 wrong/);
  const saved = await readFile(made.file, 'utf8');
  assert.ok(!/thicker|Bold|writer/.test(saved), 'Only counts and times are kept');
  assert.equal(new LocalModel({ file: made.file }).records['qwen3.5:4b'].works, true);
  const { messages, ...sent } = made.asked.at(-1);
  assert.match(messages[1].content, /button \(switch\) "Bold"[\s\S]*The request: "make the text thicker"$/);
  assert.ok(!/My “old” plan/.test(messages[1].content), 'What is in a field is left out');
  assert.deepEqual([sent.reasoning_effort, sent.chat_template_kwargs.enable_thinking, sent.stream], ['none', false, false]);
});

test('unsure, late, broken, and made-up answers go to the AI', async (t) => {
  let say = () => BOLD;
  const made = await model(t, (...all) => say(...all)), { local } = made;
  await trained(made);
  for (const answer of [{ sure: false, steps: [] }, 'I would click Bold.', sure({ do: 'click', target: 'Thick' }), sure({ do: 'click', target: 'Send' })]) {
    say = () => answer;
    assert.equal((await made.begin('make the text thicker')).steps, undefined);
  }
  say = () => new Promise((resolve) => setTimeout(resolve, 1500, BOLD));
  const began = Date.now(), slow = await made.begin('make the text thicker');
  assert.deepEqual([slow.steps, slow.why], [undefined, 'late']);
  assert.ok(Date.now() - began < 1200, 'It does not wait for longer than its limit');
  assert.equal((await made.begin('make the text thicker', { read: () => new Promise(() => {}) })).why, 'late', 'Also when the window does not answer');
  const stop = new AbortController();
  setTimeout(() => stop.abort(new Error('stopped')), 50);
  await assert.rejects(made.begin('make the text thicker', { signal: stop.signal }), /stopped/);
  made.stop();
  assert.equal((await made.begin('make the text thicker')).steps, undefined);
  assert.equal(await made.begin('make the text thicker'), null, 'A server that is gone costs no more time');
});

test('it turns itself off when it is wrong, slow, or no help, and gets another try', async (t) => {
  const made = await model(t, () => BOLD), { local } = made;
  await trained(made);
  for (let i = 0; i < 3; i++) local.result(await made.begin('make the text thicker'), false);
  assert.match(local.tell(), /wrong too often/);
  assert.equal(await made.begin('make the text thicker'), null);
  local.again();
  await local.prepare();
  assert.match(local.tell(), /practicing/);
  for (let i = 0; i < 12; i++) await local.finished(await made.begin('make the text thicker'), [{ do: 'click', target: 'Font' }], 8000);
  assert.match(local.tell(), /often different/);
  local.again();
  await local.prepare();
  Object.assign(local.record, { works: true });
  for (let i = 0; i < 10; i++) local.note('qwen3.5:4b', 'late', 2500);
  assert.match(local.tell(), /too slow/);
});

test('a server that does not know the extra fields is asked without them', async (t) => {
  const made = await model(t, () => BOLD, { status: (body) => body.response_format && 400 });
  await trained(made);
  assert.equal(made.asked.filter((body) => body.response_format).length, 1);
});

test('without a fitting server nothing happens, and models on other computers get nothing', async (t) => {
  const none = await model(t, () => BOLD, { models: ['llama:70b'] });
  await none.local.prepare();
  assert.equal(await none.begin('make the text thicker'), null);
  assert.match(none.local.tell(), /No suitable small model/);
  const away = await model(t, () => BOLD, { show: { remote_host: 'https://example.com' } });
  await away.local.prepare();
  assert.deepEqual([away.local.model, away.asked.length], [null, 0]);
});
