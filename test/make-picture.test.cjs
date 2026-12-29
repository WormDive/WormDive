const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { PictureMaker, pictureChoice, wants } = require('../src/make-picture.cjs');
const { Ways, NONE } = require('../src/ways.cjs');
const { AppChoice } = require('../src/app-choice.cjs');
const { drawWithClient } = require('../src/ai-clients.cjs');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const signal = new AbortController().signal;
function maker(t, { codex = { model: 'm' }, keys = [], apps = [], paint = 'Paint', draws = async () => ({ data: PNG.toString('base64') }), ...more } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-made-')), asked = [], opened = [], answers = [], file = path.join(folder, 'app-choices.json');
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const store = () => new AppChoice({ file, installed: async () => ['Paint'] });
  const made = new PictureMaker({ ways: new Ways({ store: store() }), codex: async () => codex, keys: async () => keys, apps: async () => apps, paint: async () => paint, draws, folder: () => folder, copy: (name) => opened.push('copied ' + path.basename(name)), open: async (name) => { opened.push('opened ' + path.basename(name)); }, ...more });
  return { made, asked, opened, answers, folder, store, run: (text, options) => made.handle(text, { signal, ask: async (question, choices) => { asked.push([question, choices]); return answers.shift() ?? null; }, ...options }) };
}

test('A finished picture, a drawing by hand, and other work are told apart', () => {
  const named = (name) => /^(?:chatgpt|gemini)$/i.test(name), installed = (name) => /^(?:notepad|blender)$/i.test(name), kind = (text, more) => { const wish = wants(text, { named, installed, ...more }); return wish ? (wish.sure ? 'made' : 'ask') + (wish.edit ? ' edit' : '') + (wish.name ? ' ' + wish.name : '') : null; };
  for (const text of ['generate me a picture of a fox', 'can you make me a picture of a cat in Paris?', 'Create a logo for my bakery', 'make a really cool blue wallpaper with mountains', 'yo, whip up an image of a robot', 'generate a painting of a lake', 'make a wallpaper', 'design a poster for our school play', 'could you please create two images of a red car', 'make a picture of a dog with a hat']) assert.equal(kind(text), 'made', text);
  for (const text of ['make me an illustration of a fox', 'I want a picture of a castle', 'give me an image of a sunset', 'create some art of a dragon']) assert.equal(kind(text), 'ask', text);
  for (const text of ['draw a fox', 'paint me a picture of a cat', 'sketch a logo', 'make a picture of a fox in Paint', 'make a drawing of a cat', 'take a picture of my screen', 'make a picture of this window', 'show me a picture of a cat', 'make a folder for my pictures', 'make a copy of this image', 'create a cover letter', 'generate a report about images', 'can you make pictures?', 'how do I make a logo?', 'make the picture bigger', 'I need a photo of my passport', 'create a banner in Canva', 'make a scene in Blender', 'make a picture of a cat and send it to Sam', 'create an icon on my desktop', 'make a photo album']) assert.equal(kind(text), null, text);
  assert.equal(kind('make a picture of a dog with ChatGPT'), 'made ChatGPT');
  assert.equal(kind('make me an illustration of a dog using Gemini'), 'made Gemini');
  for (const text of ['make it blue', 'turn this into a cartoon', 'remove the background', 'add a hat to the dog']) assert.equal(kind(text, { pictures: true }), 'made edit', text);
  for (const text of ['what is this?', 'add this to my Word document', 'put this in my documents folder']) assert.equal(kind(text, { pictures: true }), null, text);
  assert.equal(kind('make it blue', { recent: true }), 'made edit');
  for (const text of ['turn it off', 'change my password', 'add milk to my list', 'make it louder']) assert.equal(kind(text, { recent: true }), null, text);
});

test('A picture is made without a question, saved, copied, opened, and can be changed right after', async (t) => {
  const got = [], { run, made, asked, opened, folder } = maker(t, { draws: async (options, task) => { got.push(task); return { data: PNG.toString('base64') }; } });
  const { answer, file } = await run('generate a picture of a red fox: "Bob"?');
  assert.match(answer, /made with ChatGPT.*open, copied/);
  assert.deepEqual([asked.length, path.basename(file), fs.readFileSync(file).equals(PNG)], [0, 'Red fox Bob.png', true]);
  assert.deepEqual(opened, ['copied Red fox Bob.png', 'opened Red fox Bob.png']);
  await run('make it blue', { recent: made.recent('generate a picture of a red fox: "Bob"?') });
  assert.equal(got[1].pictures[0].image, PNG.toString('base64'));
  assert.deepEqual(made.recent('open Spotify'), []);
  await run('generate a picture of a red fox Bob', { meanwhile: true });
  assert.ok(fs.existsSync(path.join(folder, 'WormDive', 'Red fox Bob 2.png')));
  assert.equal(opened.at(-1), 'copied Red fox Bob 2.png', 'It does not open over another task');
});

test('An unclear wish is asked about once, only with what is there, and a sentence changes the answer', async (t) => {
  const { run, made, asked, answers, store } = maker(t);
  answers.push('Draw it in Paint');
  assert.equal((await run('make me an illustration of a fox')).by, 'hand');
  assert.match(asked[0][0], /Paint.*ChatGPT/);
  assert.deepEqual(asked[0][1], ['Make it with ChatGPT', 'Draw it in Paint', NONE]);
  assert.equal((await run('make me an illustration of a cat')).by, 'hand');
  assert.equal(asked.length, 1);
  assert.equal(store().ways.picture.use, 'paint', 'It is still known after a restart');
  assert.match((await made.learn('use ChatGPT for pictures from now on', { signal })).answer, /use ChatGPT for pictures/);
  assert.ok((await run('make me an illustration of a dog')).file);
  assert.match((await made.learn('ask me again', { signal })).answer, /ask you/);
  assert.match((await run('make me an illustration of a dog')).answer, /leave it/);
  assert.equal(await made.learn('use the blue one', { signal }), null);
  assert.equal(await made.learn('don’t use my phone', { signal }), null);
});

test('Other requests look nothing up, and a lasting choice about pictures is recognized', async (t) => {
  let looked = 0;
  const { run } = maker(t, { keys: undefined, paint: null });
  const other = maker(t);
  other.made.able = async () => { looked++; return []; };
  assert.equal(await other.run('open Spotify'), null);
  assert.equal(looked, 0);
  assert.ok((await run('generate a picture of a fox')).file);
  for (const text of ['use ChatGPT for pictures from now on', 'from now on, use Gemini for images', 'don’t use my API key for pictures from now on']) assert.equal(pictureChoice(text), true, text);
  for (const text of ['talk like a pirate from now on', 'use short answers from now on', 'call me Art from now on']) assert.equal(pictureChoice(text), false, text);
});

test('Money is spent only after a yes, and a limit leads to the next way', async (t) => {
  const seen = [], server = http.createServer(async (request, response) => {
    const parts = []; for await (const part of request) parts.push(part);
    const body = Buffer.concat(parts).toString('latin1');
    seen.push([request.method, request.url, request.headers.authorization ?? request.headers['x-goog-api-key'], body]);
    const answer = request.url === '/v1/models' ? { data: ['gpt-5', 'gpt-image-2', 'gpt-image-2.6-sunburst', 'gpt-image-2.6-flare', 'gpt-image-2.5-flare', 'gpt-image-2.6-flare-2026-10-01'].map((id) => ({ id })) }
      : request.url.startsWith('/v1/images/') ? { data: [{ b64_json: PNG.toString('base64') }] }
        : request.url.startsWith('/g/models?') ? { models: [{ name: 'models/gemini-4-pro', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-3.1-flash-image', supportedGenerationMethods: ['generateContent'] }] }
          : { candidates: [{ content: { parts: [{ text: 'Here.' }, { inlineData: { mimeType: 'image/png', data: PNG.toString('base64') } }] } }] };
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(answer));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const root = 'http://127.0.0.1:' + server.address().port, openai = { id: 'openai', label: 'OpenAI', base: root + '/v1', key: 'k1' }, google = { id: 'google', label: 'Google', base: root + '/g/openai', key: 'k2' };
  const limit = async () => { throw Object.assign(new Error('Your ChatGPT plan has reached its limit for pictures.'), { limit: 'quota' }); };
  const { run, asked, answers } = maker(t, { draws: limit, keys: [openai] });
  assert.match((await run('make a logo for my shop')).answer, /leave it/);
  assert.match(asked[0][0], /reached its limit.*costs a few cents/);
  assert.equal(seen.length, 0);
  answers.push('Use the OpenAI key');
  assert.ok((await run('make a logo for my shop')).file);
  assert.equal(JSON.parse(seen.at(-1)[3]).model, 'gpt-image-2.6-flare');
  assert.ok((await run('turn this into a cartoon', { pictures: [{ name: 'a', file: 'a.png', image: PNG.toString('base64'), mime: 'image/png' }] })).file);
  assert.equal(asked.length, 2, 'The yes counts from then on');
  assert.deepEqual(seen.at(-1).slice(0, 3), ['POST', '/v1/images/edits', 'Bearer k1']);
  assert.match(seen.at(-1)[3], /name="image\[\]"/);
  const other = maker(t, { codex: null, keys: [google] });
  other.answers.push('Use the Google key');
  assert.ok((await other.run('make a logo for my shop')).file);
  assert.equal(seen.at(-1)[1], '/g/models/gemini-3.1-flash-image:generateContent');
});

test('An AI app, the paint program, or a clear answer is what is left', async (t) => {
  const app = await maker(t, { codex: null, apps: ['Gemini', 'Notepad'] }).run('generate a picture of a fox');
  assert.deepEqual([app.by, app.app], ['app', 'Gemini']);
  assert.equal((await maker(t, { codex: null }).run('generate a picture of a fox')).by, 'hand');
  assert.match((await maker(t, { codex: null, paint: null }).run('generate a picture of a fox')).answer, /under AI/);
  assert.match((await maker(t, { codex: null }).run('make this look like a cartoon', { pictures: [{ image: 'x' }] })).answer, /Nothing on this PC/);
  assert.equal((await maker(t, { draws: async () => ({ text: 'I can’t make that.' }) }).run('generate a picture of a fox')).answer, 'I can’t make that.');
});

test('Codex makes the picture with only that feature on', async () => {
  const program = path.join(__dirname, 'fixtures', 'fake-client.cjs'), folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-codex-'));
  const draw = (mode) => { process.env.FAKE_MODE = mode; return drawWithClient({ program, folder }, { prompt: 'a fox', pictures: [{ image: 'AAAA', mime: 'image/png' }], signal }); };
  try {
    const { text } = await draw('picture-told'), { thread, turn } = JSON.parse(text);
    assert.deepEqual([thread.config['features.image_generation'], thread.config['features.shell_tool'], thread.config['mcp_servers.personal.enabled'], thread.sandbox, thread.dynamicTools], [true, false, false, 'read-only', undefined]);
    assert.deepEqual(turn.input.map(({ type }) => type), ['text', 'image']);
    assert.equal((await draw('picture')).data, 'UElDVFVSRQ==');
    await assert.rejects(draw('picture-limit'), { limit: 'quota' });
    await assert.rejects(draw('out'), { limit: 'unavailable' });
  } finally { delete process.env.FAKE_MODE; fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); }
});

test('Answers to the questions of an AI are kept, but never for what sends, deletes, or costs', () => {
  const ways = new Ways();
  ways.answered('account for work mail', 'Which account should I use?', ['Work', 'Private'], 'Work');
  assert.equal(ways.known('Account for work mail', 'Which account?', ['Private', 'Work']), 'Work');
  assert.equal(ways.known('account for work mail', 'Which account?', ['A', 'B']), null);
  ways.answered('mail', 'Send it?', ['Send it', 'Wait'], 'Send it');
  assert.equal(ways.known('mail', 'Send it?', ['Send it', 'Wait']), null);
});
