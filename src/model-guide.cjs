const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const { dirname } = require('node:path');
const { providers, describeModel } = require('./providers.cjs');

// Public lists that need no key. Ratings are the Artificial Analysis intelligence index, as OpenRouter publishes it.
const RATINGS = 'https://openrouter.ai/api/v1/models';
// Raised when a company is added, so an older saved copy is replaced.
const EDITION = 4;
const DAY = 24 * 60 * 60_000;
// OpenRouter writes claude-haiku-5.5 where Anthropic writes claude-haiku-5-5.
const same = (id) => id.toLowerCase().replace(/[._]/g, '-').replace(/-\d{4}-?\d{2}-?\d{2}$/, '');
// Most of what a task sends is input, so input counts three times.
const average = ({ input, output }) => (3 * input + output) / 4;

// Categories compare the models of one list with each other: those of one company, or those of all.
function categorize(models) {
  const rated = models.filter(({ rating, images }) => rating && images !== false).sort((a, b) => b.rating - a.rating);
  const smartest = new Set(rated.slice(0, Math.min(6, Math.ceil(rated.length / 4))));
  // Good value means that no cheaper model has the same rating or better. The weakest third is left out.
  const floor = rated[Math.floor(rated.length * 2 / 3)]?.rating ?? 0;
  const value = new Set(rated.filter((model) => model.price && !model.free && model.rating >= floor &&
    !rated.some((other) => other !== model && other.price && !other.free && other.rating >= model.rating && average(other.price) <= average(model.price))));
  return models.map((model) => ({
    ...model, category: model.free ? 'Free' : model.images === false ? 'Cannot see the screen' : smartest.has(model) ? 'Smartest' : value.has(model) ? 'Best value' : 'Other models',
  }));
}

// The same model can be had from its maker, from a portal, and in variants. Across all companies it counts once, from its maker if possible, and again only where it costs less.
function across(models) {
  const first = new Map(), cost = ({ price, free }) => price && !free ? average(price) : Infinity;
  for (const model of models) {
    const other = first.get(model.key);
    if (!other || other.company === model.company && cost(model) < cost(other)) first.set(model.key, model);
  }
  const repeated = models.map((model) => {
    const other = first.get(model.key);
    return other !== model && !(model.price && other.price && average(model.price) < average(other.price));
  });
  const overall = categorize(models.filter((_, index) => !repeated[index])).values();
  return models.map(({ key: _key, ...model }, index) => repeated[index] ? { ...model, repeated: true } : { ...model, overall: overall.next().value.category });
}

class ModelGuide {
  constructor({ file, fetcher = fetch, now = Date.now }) {
    Object.assign(this, { file, fetcher, now });
    try { this.saved = JSON.parse(readFileSync(file, 'utf8')); } catch { this.saved = null; }
    if (!Array.isArray(this.saved?.models) || this.saved.edition !== EDITION) this.saved = null;
  }

  // Looked up at most once a day. An old copy is better than none when the PC is offline.
  async load() {
    if (this.saved && this.now() - this.saved.at < DAY) return this.saved;
    this.loading ??= this.fetchAll().finally(() => { this.loading = null; });
    try { return await this.loading; }
    catch (error) {
      if (this.saved) return this.saved;
      throw new Error('Could not load prices and ratings. Check the internet connection. (' + error.message + ')');
    }
  }

  async fetchAll() {
    const list = async (url) => {
      const response = await this.fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return (await response.json()).data.filter((entry) => typeof entry?.id === 'string' && !/^~|:batch$/.test(entry.id));
    };
    const [rated, nous] = await Promise.all([list(RATINGS), list(providers.nous.base + '/models').catch(() => [])]);
    const ratings = new Map(), coding = new Map();
    for (const { id, benchmarks } of rated) {
      const { intelligence_index: rating, coding_agent_index: code } = benchmarks?.artificial_analysis ?? {};
      if (rating && !id.includes(':')) ratings.set(same(id), Math.round(rating));
      if (code && !id.includes(':')) coding.set(same(id), Math.round(code));
    }
    const rows = (entries, company, name = (id) => id) => categorize(entries.flatMap((entry) => {
      const model = describeModel(entry), key = same(entry.id.replace(/:.*/, '')), cached = Number(entry.pricing?.input_cache_read) * 1e6;
      return model ? [{
        ...model, key, company, id: name(model.id), rating: ratings.get(key) ?? null, coding: coding.get(key) ?? null,
        // Who made it, as the list writes it: “Maker: Model”
        maker: /^([^:]+): /.exec(model.name)?.[1] ?? (entry.id.includes('/') ? entry.id[0].toUpperCase() + entry.id.slice(1, entry.id.indexOf('/')) : company), context: entry.context_length || null, cached: cached > 0 ? +cached.toFixed(4) : null,
      }] : [];
    }));
    const direct = (maker) => rated.filter(({ id }) => id.startsWith(maker + '/') && !id.includes(':'));
    const models = [
      ...rows(direct('openai'), 'OpenAI', (id) => id.slice(7)),
      ...rows(direct('anthropic'), 'Claude', (id) => id.slice(10).replace(/\./g, '-')),
      ...rows(direct('google'), 'Google', (id) => id.slice(7)),
      ...rows(direct('x-ai'), 'Grok', (id) => id.slice(5)),
      ...rows(direct('meta'), 'Meta', (id) => id.slice(5)),
      ...rows(direct('deepseek'), 'DeepSeek', (id) => id.slice(9)),
      ...rows(nous, 'Nous Portal'),
    ];
    this.saved = { at: this.now(), edition: EDITION, models: across(models) };
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.saved));
    return this.saved;
  }

  // Adds ratings and categories to the models an account reports.
  sort(models, company) {
    const known = new Map((this.saved?.models ?? []).filter((model) => model.company === company).map((model) => [same(model.id), model]));
    if (!known.size) return models;
    return models.map((model) => {
      const { rating, category, efforts, images } = known.get(same(model.id)) ?? {};
      return { ...model, efforts: model.efforts ?? efforts ?? null, images: model.images ?? images ?? null, rating: rating ?? null, category: category ?? ((model.images ?? images) === false ? 'Cannot see the screen' : 'Other models') };
    });
  }
}

module.exports = { ModelGuide, categorize };
