// AI servers running on this PC. Each program listens on its own usual port unless its user changed it.
const KNOWN = [
  ['Ollama', 11434], ['LM Studio', 1234], ['Jan', 1337], ['llama.cpp or LocalAI', 8080],
  ['vLLM', 8000], ['KoboldCpp', 5001], ['Text Generation WebUI', 5000], ['GPT4All', 4891],
];

function candidates(env) {
  const list = KNOWN.map(([name, port]) => ({ name, port }));
  // Ollama's own setting for another port, such as 0.0.0.0:12000.
  const port = Number(/:(\d{2,5})\/?$/.exec(env.OLLAMA_HOST ?? '')?.[1]);
  if (port && port !== 11434) list.unshift({ name: 'Ollama', port });
  return list;
}

async function read(fetcher, url, body, time = 1500) {
  const response = await fetcher(url, {
    redirect: 'error', signal: AbortSignal.timeout(time),
    ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  return response.ok ? response.json() : null;
}

async function findServers(fetcher = fetch, env = process.env) {
  const found = await Promise.all(candidates(env).map(async ({ name, port }) => {
    const base = 'http://127.0.0.1:' + port + '/v1';
    const answer = await read(fetcher, base + '/models').catch(() => null);
    return Array.isArray(answer?.data) ? { name, base } : null;
  }));
  return found.filter(Boolean);
}

// The common model list has only names. Ollama and LM Studio also say what a model can do.
async function describeLocal(base, models, fetcher = fetch) {
  const root = base.replace(/\/v1$/, '');
  const local = models.map((model) => ({ ...model, free: true }));
  const studio = await read(fetcher, root + '/api/v0/models').catch(() => null);
  // Some servers answer every address with their common list, which has no types.
  if (Array.isArray(studio?.data) && studio.data.some(({ type }) => type)) {
    const known = new Map(studio.data.map((entry) => [entry.id, entry]));
    return {
      models: local.map((model) => { const entry = known.get(model.id); return entry ? { ...model, images: entry.type === 'vlm' } : model; }),
      note: 'Set the context length to at least 32,000 when you load a model in LM Studio. Shorter ones forget the task.',
    };
  }
  const version = await read(fetcher, root + '/api/version').catch(() => null);
  if (!version?.version) return { models: local, note: '' };
  const abilities = await Promise.all(local.slice(0, 60).map(({ id }) => read(fetcher, root + '/api/show', { model: id }, 5000).catch(() => null)));
  return {
    models: local.flatMap((model, index) => {
      const can = abilities[index]?.capabilities;
      if (!Array.isArray(can)) return model;
      return can.includes('tools') ? { ...model, images: can.includes('vision') } : [];
    }),
    note: 'Set the context length to at least 32,000 in Ollama’s settings. Shorter ones forget the task. Models that cannot use tools are left out.',
  };
}

module.exports = { findServers, describeLocal };
