const assert = require('node:assert/strict');
const test = require('node:test');
const { createHash } = require('node:crypto');
const { createServer } = require('node:http');
const { existsSync } = require('node:fs');
const { mkdtemp, readFile, rm, writeFile, mkdir } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { AnyLanguage } = require('../src/local-speech.cjs');
const { Hearing } = require('../src/hearing.cjs');
const { parseCommand } = require('../src/local-commands.cjs');
const { Meetings } = require('../src/meeting.cjs');
const { MoreLanguages, ADDED, fits } = require('../src/more-languages.cjs');
const { ProviderRouter } = require('../src/provider-router.cjs');
const { askOnce } = require('../src/providers.cjs');
const { languageCode, languageIn, translate } = require('../src/translate.cjs');

const SPANISH = 'Mañana por la mañana tenemos que enviar el informe a todos los clientes.';
const ENGLISH = 'Tomorrow morning we have to send the report to all of the customers.';
async function folder(t) {
  const made = await mkdtemp(join(tmpdir(), 'wormdive-translate-'));
  t.after(() => rm(made, { recursive: true, force: true }));
  return made;
}
const until = async (check) => { for (let i = 0; i < 200; i++) { if (check()) return; await new Promise((resolve) => setTimeout(resolve, 20)); } assert.fail('This took too long'); };

test('Requests to translate speech are told from requests to translate a text', () => {
  const step = (text) => parseCommand(text)?.[0];
  assert.equal(step('what did he just say in English?').translate, 'en');
  assert.equal(step('What did they say in Spanish').translate, 'es');
  assert.equal(step('translate what she just said').translate, 'own');
  assert.deepEqual([step('translate the last 20 seconds to German').translate, step('translate the last 20 seconds to German').seconds], ['de', 20]);
  assert.equal(step('translate this call into French').to, 'fr');
  assert.equal(step('translate what they are saying').to, 'own');
  assert.equal(step('stop translating').to, '');
  for (const text of ['translate this into spanish', 'translate the lyrics', 'what did he say in the chat', 'translate this document to French']) assert.ok(!['heard', 'translate'].includes(step(text)?.target), text);
  assert.equal(languageCode('Lunch'), null);
  assert.equal(languageIn('what was that in Japanese please'), 'ja');
});

test('Only lines in another language are sent, and the answer is put in its place', async () => {
  const asked = [];
  const ask = async ({ text }) => { asked.push(JSON.parse(text)); return '```json\n{"1": "' + ENGLISH + '", "2": null}\n```'; };
  assert.deepEqual(await translate([ENGLISH, SPANISH, 'Okay'], 'en', ask), [null, ENGLISH, null]);
  assert.deepEqual(asked, [{ 1: SPANISH, 2: 'Okay' }]);
  assert.deepEqual(await translate([ENGLISH], 'en', ask), [null]);
  assert.equal(asked.length, 1);
  await assert.rejects(translate([SPANISH], 'en', async () => 'Sure!'), /no translation/);
});

test('A question without tools has none in its body, for every kind of provider', async () => {
  const answers = {
    chat: { choices: [{ message: { content: 'Hi' } }], usage: { prompt_tokens: 5, completion_tokens: 1 } },
    messages: { content: [{ type: 'text', text: 'Hi' }], usage: { input_tokens: 5, output_tokens: 1 } },
    responses: { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Hi' }] }], usage: { input_tokens: 5, output_tokens: 1 } },
  };
  for (const [format, answer] of Object.entries(answers)) {
    let body, used;
    const config = { format, label: 'Test', base: 'http://test', key: 'k', model: 'm', effort: 'high', webSearch: true };
    const text = await askOnce(config, { system: 'Rules', text: 'Hello' }, new AbortController().signal, { fetcher: async (_url, options) => { body = JSON.parse(options.body); return Response.json(answer); }, onUsage: (usage) => { used = usage; } });
    assert.equal(text, 'Hi');
    assert.equal(used.input, 5);
    for (const name of ['tools', 'tool_choice', 'parallel_tool_calls']) assert.ok(!(name in body), format + ' ' + name);
    assert.match(JSON.stringify(body), /"low"/);
  }
});

test('Another account answers when the first one has reached its limit', async () => {
  const router = new ProviderRouter(), used = [];
  const pool = { provider: 'test', label: 'Test', fallbackEnabled: true, accounts: [{ id: 'a' }, { id: 'b' }], resolve: ({ id }) => ({ format: 'chat', label: id, base: 'http://' + id, key: 'k', model: 'm' }) };
  const fetcher = async (url) => { used.push(new URL(url).host); return url.startsWith('http://a') ? Response.json({ error: { message: 'Too many requests' } }, { status: 429, headers: { 'retry-after': '60' } }) : Response.json({ choices: [{ message: { content: 'Hi' } }] }); };
  const ask = () => router.ask({ pool, question: { system: '', text: 'Hello' }, signal: new AbortController().signal, fetcher });
  assert.equal(await ask(), 'Hi');
  assert.equal(await ask(), 'Hi');
  assert.deepEqual(used, ['a', 'b', 'b']);
});

test('What was said is translated, and an unknown language is not passed on as nonsense', async () => {
  let heard = { text: SPANISH, sure: true }, answer = async () => ENGLISH;
  const made = new Hearing({ on: () => true, turn() {}, ask: (id) => setImmediate(() => made.got(id, new Float32Array(16000 * 10))), transcribe: async () => heard, translate: (words, to) => answer(words, to), own: () => 'en' });
  assert.equal(await made.answer({ sure: true, translate: 'own' }), 'In English: “' + ENGLISH + '”');
  answer = async () => null;
  assert.match(await made.answer({ sure: true, translate: 'es' }), /already in Spanish/);
  answer = async () => { throw new Error('No connection.'); };
  assert.match(await made.answer({ sure: true, translate: 'en' }), /Mañana.*could not translate it\. No connection/);
  heard = { text: 'Pas un dosinkeo', sure: false };
  assert.match(await made.answer({ sure: true }), /more languages under Plugins/);
});

test('The second speech model is only used when the first one is not sure', async () => {
  let sure = true, installed = true;
  const second = [];
  const parts = () => [{ text: 'first', sure: true, first: 0, last: 32000 }, { text: 'nonsense', sure, first: 40000, last: 80000 }];
  const speech = new AnyLanguage({ hear: async () => ({ parts: parts() }), close() {} }, { folder: '', installed: () => installed });
  speech.more = { hear: async (audio) => { second.push(audio.byteLength / 4); return { text: 'second' }; }, close() {} };
  const hear = () => speech.hear(new Float32Array(90000).buffer, new AbortController().signal);
  assert.equal((await hear()).text, 'first nonsense');
  sure = false;
  assert.deepEqual(await hear(), { text: 'first second', sure: true, known: 'first second' });
  installed = false;
  assert.deepEqual(await hear(), { text: 'first nonsense', sure: false, known: 'first' });
  assert.deepEqual(second, [48000]);
  speech.close();
});

test('Only the added languages somebody chose are listened for', async () => {
  const korean = '내일 아침에 보고서를 보내야 합니다', japanese = '明日の朝、報告書を送ります', chinese = '明天早上我们要发送报告';
  const turkish = 'Yarın sabah bütün müşterilere raporu göndermemiz gerekiyor, lütfen unutmayın.';
  for (const text of [korean, japanese, chinese, turkish, ENGLISH, SPANISH, '', '12:30']) assert.ok(fits(text, ADDED), text);
  assert.deepEqual([korean, japanese, chinese, turkish, ENGLISH, SPANISH].map((text) => fits(text, ['ja'])), [false, true, true, false, true, true]);
  assert.deepEqual([korean, japanese, chinese, turkish].map((text) => fits(text, ['tr'])), [false, false, false, true]);
  let chosen = ['ja'], heard = 0;
  const speech = new AnyLanguage({ hear: async () => ({ parts: [{ text: 'nonsense', sure: false, first: 0, last: 32000 }] }), close() {} }, { folder: '', installed: () => true, chosen: () => chosen });
  speech.more = { hear: async () => { heard++; return { text: korean }; }, close() {} };
  const hear = () => speech.hear(new Float32Array(40000).buffer, new AbortController().signal);
  assert.deepEqual(await hear(), { text: 'nonsense', sure: false, known: '' });
  chosen = ['ko'];
  assert.equal((await hear()).text, korean);
  chosen = [];
  assert.equal((await hear()).text, 'nonsense');
  assert.equal(heard, 2);
  speech.close();
});

test('A running meeting is translated as it goes, and keeps the translation', async (t) => {
  const place = await folder(t), asked = [];
  const meetings = new Meetings(place, { language: () => 'en', translate: async (lines, to) => { asked.push([lines, to]); return lines.map((line) => line === SPANISH ? (to === 'en' ? ENGLISH : 'Auf Deutsch') : null); } });
  const meeting = await meetings.start(), now = Date.now();
  meetings.add({ source: 'desktop', speaker: { id: 'a', name: 'Ann' }, text: SPANISH, began: now, ended: now + 4000 });
  await until(() => meeting.view().turns[0]?.translation);
  assert.equal(meeting.view().turns[0].translation, ENGLISH);
  const { id } = await meetings.stop();
  const saved = await meetings.read(id);
  assert.equal(saved.turns[0].translation, ENGLISH);
  assert.match(await readFile(join(place, id + '.md'), 'utf8'), /> Tomorrow morning/);
  assert.match((await meetings.export(id, 'txt')).text, /\n {4}Tomorrow/);
  // Another language, later
  assert.equal((await meetings.translateTo(id, 'de')).turns[0].translation, 'Auf Deutsch');
  assert.equal((await meetings.translateTo(id, 'en')).turns[0].translation, ENGLISH);
  assert.equal((await meetings.translateTo(id, '')).turns[0].translation, undefined);
  assert.deepEqual(asked.map(([, to]) => to), ['en', 'de']);
  await until(() => !meetings.translating.size);
});

test('A download goes on where it stopped, and a damaged file is not kept', async (t) => {
  const place = join(await folder(t), 'languages'), data = Buffer.from('0123456789'.repeat(1000)), ranges = [];
  let bad = false;
  const server = createServer((request, response) => {
    const from = Number(/bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0);
    ranges.push(from);
    response.writeHead(from ? 206 : 200).end(bad ? Buffer.alloc(data.length - from) : data.subarray(from));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const files = [{ name: 'a/one.bin', size: data.length, hash: createHash('sha256').update(data).digest('hex') }];
  const more = new MoreLanguages(place, { source: 'http://127.0.0.1:' + server.address().port + '/', files });
  await mkdir(join(place, 'a'), { recursive: true });
  await writeFile(join(place, 'a', 'one.bin.part'), data.subarray(0, 4000));
  assert.equal(more.installed, false);
  await more.download();
  assert.deepEqual([more.installed, more.view.error, more.view.progress], [true, '', null]);
  assert.deepEqual(ranges, [4000]);
  await more.remove();
  assert.equal(existsSync(place), false);
  bad = true;
  await more.download();
  assert.match(more.view.error, /damaged/);
  assert.equal(existsSync(join(place, 'a', 'one.bin.part')), false);
});
