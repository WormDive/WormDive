const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { ModelGuide, categorize } = require('../src/model-guide.cjs');

const entry = (id, rating, prompt, completion, inputs = ['text', 'image'], can = ['tools']) => ({
  id, name: id, architecture: { input_modalities: inputs }, supported_parameters: can,
  pricing: { prompt: String(prompt / 1e6), completion: String(completion / 1e6) },
  ...(rating && { benchmarks: { artificial_analysis: { intelligence_index: rating } } }),
});

test('prices, ratings, and names are joined, kept for a day, and still there offline', async () => {
  const folder = mkdtempSync(join(require('node:os').tmpdir(), 'wormdive-guide-'));
  let time = 1000, calls = 0, offline = false;
  const make = () => new ModelGuide({ file: join(folder, 'guide.json'), now: () => time, fetcher: async (url, options) => {
    calls++;
    if (offline) throw new Error('offline');
    assert.equal(options.headers, undefined, 'Nothing about the user is sent');
    return Response.json({ data: url.includes('openrouter')
      ? [entry('openai/gpt-x', 50, 2, 8), entry('anthropic/claude-a-5.5', 40, 1, 5), entry('maker/small', 20, 0.1, 0.4), entry('openai/gpt-x:batch', 50, 1, 4), entry('other/thing', 90, 1, 1)]
      : [entry('maker/small:free', null, 0, 0, ['text']), entry('maker/small', null, 0.1, 0.4), entry('maker/chat', null, 1, 1, ['text'], ['temperature'])] });
  } });
  try {
    const guide = make();
    const { models } = await guide.load();
    assert.deepEqual(models.map(({ company, id, rating }) => [company, id, rating]), [
      ['OpenAI', 'gpt-x', 50], ['Claude', 'claude-a-5-5', 40], ['Nous Portal', 'maker/small:free', 20], ['Nous Portal', 'maker/small', 20]]);
    assert.deepEqual(models[0].price, { input: 2, output: 8 });
    assert.equal(models[2].category, 'Free');
    await guide.load();
    assert.equal(calls, 2);
    assert.equal(guide.sort([{ id: 'claude-a-5-5-20260101' }], 'Claude')[0].rating, 40);
    time += 25 * 60 * 60_000;
    offline = true;
    assert.equal((await make().load()).models.length, 4, 'An old copy is used offline');
    await assert.rejects(new ModelGuide({ file: join(folder, 'none.json'), fetcher: async () => { throw new Error('offline'); } }).load(), /internet connection/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('across all companies a model counts once, and again where it costs less', async () => {
  const folder = mkdtempSync(join(require('node:os').tmpdir(), 'wormdive-guide-'));
  const named = (made, name, more) => ({ ...made, name, ...more });
  try {
    const { models } = await new ModelGuide({ file: join(folder, 'guide.json'), fetcher: async (url) => Response.json({ data: url.includes('openrouter')
      ? [named(entry('openai/big', 60, 8, 40), 'OpenAI: Big', { context_length: 1000000 }), named(entry('anthropic/mid', 50, 2, 10), 'Anthropic: Mid'), named(entry('maker/small', 40, 0.2, 1), 'Maker: Small')]
      : [named(entry('openai/big', null, 8, 40), 'OpenAI: Big'), named(entry('anthropic/mid', null, 1, 5), 'Anthropic: Mid'), named(entry('maker/small:tee', null, 0.3, 2), 'Maker: Small (TEE)'), named(entry('maker/small', null, 0.2, 1), 'Small')] }) }).load();
    assert.deepEqual(models.map(({ company, id, repeated, overall }) => [company, id, repeated ? 'again' : overall]), [
      ['OpenAI', 'big', 'Smartest'], ['Claude', 'mid', 'Other models'], ['Nous Portal', 'openai/big', 'again'], ['Nous Portal', 'anthropic/mid', 'Best value'],
      ['Nous Portal', 'maker/small:tee', 'again'], ['Nous Portal', 'maker/small', 'Other models']]);
    assert.deepEqual([models[0].maker, models[0].context, models[5].maker], ['OpenAI', 1000000, 'Maker']);
    assert.ok(models.every((model) => !('key' in model)));
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('a model is best value only when nothing cheaper is as good', () => {
  const model = (id, rating, input, extra) => ({ id, rating, images: true, price: { input, output: input }, free: input === 0, ...extra });
  const found = Object.fromEntries(categorize([
    model('top', 60, 10), model('good', 50, 1), model('worse', 45, 2), model('fine', 40, 0.5), model('weak', 10, 0.1), model('weaker', 9, 0.2), model('gift', 30, 0), model('blind', 55, 0.1, { images: false }),
    { id: 'unknown', rating: null, images: null },
  ]).map(({ id, category }) => [id, category]));
  assert.deepEqual(found, { top: 'Smartest', good: 'Smartest', worse: 'Other models', fine: 'Best value', weak: 'Other models', weaker: 'Other models', gift: 'Free', blind: 'Cannot see the screen', unknown: 'Other models' });
});
