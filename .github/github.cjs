// What the checks and the helper for issues share: asking GitHub, with the token that GitHub gives a workflow.
const { readFileSync } = require('node:fs');

const BOT = 'github-actions[bot]';
const everything = (api) => async (path) => { const found = []; for (let page = 1; ; page++) { const part = await api('GET', path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + page); found.push(...part); if (part.length < 100) return found; } };

function run(work) {
  const api = async (method, path, body) => {
    const answer = await fetch(process.env.GITHUB_API_URL + '/repos/' + process.env.GITHUB_REPOSITORY + path, { method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000),
      headers: { authorization: 'Bearer ' + process.env.GITHUB_TOKEN, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' } });
    if (!answer.ok) throw Object.assign(new Error(method + ' ' + path + ' was refused: ' + answer.status), { status: answer.status });
    return answer.status === 204 ? null : answer.json();
  };
  work({ api, event: JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) }).catch((error) => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { BOT, everything, run };
