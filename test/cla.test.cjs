const assert = require('node:assert/strict');
const test = require('node:test');
const { check, signs, SENTENCE } = require('../.github/cla.cjs');
const { BOT } = require('../.github/github.cjs');

const bot = { id: 1, login: BOT, type: 'Bot' }, ann = { id: 7, login: 'ann', type: 'User' }, bob = { id: 8, login: 'bob', type: 'User' };
// A pretend GitHub with one pull request.
function github({ commits = [{ sha: 'a'.repeat(40), author: ann }], opened = ann, others = [] } = {}) {
  const issues = [], comments = { 5: [] }, statuses = [];
  let next = 100;
  const say = (number, user, body) => { const one = { id: next++, user, body, created_at: '2027-01-02T10:00:00Z', updated_at: '2027-01-02T10:00:00Z' }; comments[number].push(one); return one; };
  const api = async (method, path, body) => {
    const [, number] = /^\/issues\/(\d+)\/comments/.exec(path) ?? [];
    if (method === 'GET' && path === '/pulls/5') return { state: 'open', user: opened, head: { sha: 'f'.repeat(40) }, html_url: 'https://example.com/5' };
    if (method === 'GET' && path.startsWith('/pulls?')) return [{ user: opened, head: { sha: 'f'.repeat(40) } }, ...others];
    if (method === 'GET' && path.startsWith('/pulls/5/commits')) return commits;
    if (method === 'GET' && number) return comments[number];
    if (method === 'GET' && path.startsWith('/issues?')) return issues;
    if (method === 'POST' && path === '/issues') { const one = { number: 50 + issues.length, user: bot, ...body }; issues.push(one); comments[one.number] = []; return one; }
    if (method === 'POST' && number) return say(number, bot, body.body);
    if (method === 'PATCH') { const one = Object.values(comments).flat().find(({ id }) => path.endsWith('/' + id)); one.body = body.body; return one; }
    if (method === 'POST' && path.startsWith('/statuses/')) { statuses.push(body); return body; }
    throw new Error(method + ' ' + path);
  };
  return { issues, comments, statuses, open: () => check({ api, event: { pull_request: { number: 5 } } }), comment: (user, text) => check({ api, event: { issue: { number: 5 }, comment: say(5, user, text) } }) };
}

test('only the sentence itself is a signature', () => {
  for (const text of [SENTENCE, 'I have read the CLA and I agree to it', ' i have read the CLA, and I agree to it! ']) assert.ok(signs(text), text);
  for (const text of ['> ' + SENTENCE, 'I have read the CLA and I do not agree to it.', SENTENCE + ' But not for patents.', 'I agree', '', undefined]) assert.ok(!signs(text), String(text));
});

test('a pull request waits until its author has signed, and the next one does not', async () => {
  const hub = github();
  assert.equal(await hub.open(), false);
  assert.equal(hub.statuses.at(-1).state, 'failure');
  assert.match(hub.comments[5][0].body, /@ann needs to read/);
  assert.equal(await hub.comment(ann, 'What is this?'), false);
  assert.equal(await hub.comment(ann, SENTENCE), true);
  assert.equal(hub.statuses.at(-1).state, 'success');
  assert.equal(hub.issues.length, 1);
  assert.match(hub.comments[50][0].body, /\*\*ann\*\* \(account 7\) signed version 1/);
  assert.equal(await hub.open(), true);
  assert.equal(hub.comments[5].filter(({ user }) => user === bot).length, 1);
  assert.equal(hub.comments[50].length, 1);
});

test('nobody can sign for somebody else, and each author counts', async () => {
  const hub = github({ commits: [{ sha: 'a'.repeat(40), author: ann }, { sha: 'b'.repeat(40), author: bob }] });
  assert.equal(await hub.comment(ann, SENTENCE), false);
  assert.match(hub.statuses.at(-1).description, /bob/);
  assert.equal(await hub.comment({ id: 9, login: 'eve', type: 'User' }, SENTENCE), false);
  assert.equal(hub.comments[50].length, 1);
  assert.equal(await hub.comment(bob, SENTENCE), true);
});

test('a commit under the name of somebody who signed does not help whoever sends it', async () => {
  const hub = github({ opened: bob });
  assert.equal(await hub.comment(ann, SENTENCE), false);
  assert.match(hub.statuses.at(-1).description, /bob/);
});

test('co-authors sign too, and a program does not have to', async () => {
  const by = (line) => github({ commits: [{ sha: 'a'.repeat(40), author: ann, commit: { message: 'Fix\n\nCo-authored-by: ' + line } }] });
  const hub = by('Bob <8+bob@users.noreply.github.com>');
  assert.equal(await hub.comment(ann, SENTENCE), false);
  assert.equal(await hub.comment(bob, SENTENCE), true);
  assert.equal(await by('Bob <bob@example.com>').comment(ann, SENTENCE), false);
  assert.equal(await by('Tool <noreply@example.com>').comment(ann, SENTENCE), true);
});

test('the same commit in a pull request of somebody else does not pass for them', async () => {
  const same = { user: bob, head: { sha: 'f'.repeat(40) } };
  assert.equal(await github({ others: [same] }).comment(ann, SENTENCE), false);
  assert.equal(await github({ others: [{ ...same, head: { sha: 'e'.repeat(40) } }] }).comment(ann, SENTENCE), true);
});

test('a comment that was changed into the sentence later is no signature', async () => {
  const hub = github();
  await hub.comment(ann, 'Hello');
  Object.assign(hub.comments[5].find(({ user }) => user === ann), { body: SENTENCE, updated_at: '2027-01-03T10:00:00Z' });
  assert.equal(await hub.open(), false);
});

test('a written record counts only from the bot, and commits without an account are refused', async () => {
  const hub = github();
  await hub.open();
  hub.comments[50].push({ id: 1, user: bob, body: '<!-- signed 7 v1 -->' });
  assert.equal(await hub.open(), false);
  const other = github({ commits: [{ sha: 'c'.repeat(40), author: null }] });
  assert.equal(await other.comment(ann, SENTENCE), false);
  assert.match(other.comments[5].find(({ user }) => user === bot).body, /ccccccc/);
});
