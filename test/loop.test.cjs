const assert = require('node:assert/strict');
const test = require('node:test');
const { loop, command, solves, guarded } = require('../.github/loop.cjs');
const { BOT } = require('../.github/github.cjs');

const ann = { login: 'ann', type: 'User' }, bob = { login: 'bob', type: 'User' }, bot = { login: BOT, type: 'Bot' }, DAY = 86_400_000, START = Date.parse('2027-01-01T00:00:00Z');
// A pretend GitHub with these issues.
function github(...list) {
  const inside = new Map(), issues = new Map(list.map((one) => [one.number, { state: 'open', labels: [], assignees: [], user: ann, created_at: new Date(START).toISOString(), ...one }])), comments = new Map(), files = [];
  let now = START;
  const of = (number) => comments.get(number) ?? comments.set(number, []).get(number), put = (number, user, body) => of(number).push({ user, body, created_at: new Date(now).toISOString() });
  const api = async (method, path, body) => {
    const extra = /^\/(?:pulls|issues)\/(\d+)\/(comments|reviews|events)/.exec(path);
    if (extra && (path.startsWith('/pulls') || extra[2] === 'events')) return inside.get(extra[1] + extra[2]) ?? [];
    if (path.startsWith('/issues?')) { const who = /assignee=(\w+)/.exec(path)?.[1]; return [...issues.values()].filter((one) => one.state === 'open' && (!who || one.assignees.some(({ login }) => login === who))); }
    if (/^\/pulls\/\d+\/files/.test(path)) return files;
    const [, number, part, name] = /^\/issues\/(\d+)(?:\/(\w+))?(?:\/([^?]+))?/.exec(path), one = issues.get(Number(number));
    if (!one) throw Object.assign(new Error('404'), { status: 404 });
    if (!part) return method === 'PATCH' ? Object.assign(one, body) : one;
    if (part === 'comments') return method === 'POST' ? put(one.number, bot, body.body) : of(one.number);
    if (part === 'labels') { if (method === 'POST') { for (const label of body.labels) if (!one.labels.some((old) => old.name === label)) one.labels.push({ name: label }); } else one.labels = one.labels.filter((label) => label.name !== decodeURIComponent(name)); return one; }
    if (part === 'assignees') return one.assignees = method === 'POST' ? [...one.assignees, ...body.assignees.map((login) => ({ login }))] : one.assignees.filter(({ login }) => !body.assignees.includes(login));
  };
  const event = (more) => loop({ api, event: more, now });
  return { files, inside, one: (number) => issues.get(number), labels: (number) => issues.get(number).labels.map(({ name }) => name).sort(), last: (number) => of(number).at(-1)?.body ?? '', count: (number) => of(number).length,
    open: (number) => event({ action: 'opened', issue: issues.get(number) }),
    label: async (number, name) => { const one = issues.get(number); if (!one.labels.some((old) => old.name === name)) one.labels.push({ name }); await event({ action: 'labeled', issue: one, label: { name } }); },
    comment: async (number, user, body) => { put(number, user, body); await event({ issue: issues.get(number), comment: { user, body } }); },
    pull: (number, action, more) => event({ action, pull_request: Object.assign(issues.get(number), more) }),
    day: async (days) => { now = START + days * DAY; await event({ schedule: 'x' }); } };
}

test('an idea waits for a decision, is approved, and is taken by one person', async () => {
  const hub = github({ number: 1 });
  await hub.open(1);
  assert.deepEqual(hub.labels(1), ['needs decision']);
  await hub.comment(1, bob, '/take');
  assert.match(hub.last(1), /not approved yet/);
  assert.equal(hub.one(1).assignees.length, 0);
  await hub.label(1, 'approved');
  assert.deepEqual(hub.labels(1), ['approved', 'help wanted']);
  await hub.comment(1, bob, 'I could /take this');
  assert.equal(hub.one(1).assignees.length, 0);
  await hub.comment(1, bob, ' /take ');
  assert.deepEqual(hub.one(1).assignees, [{ login: 'bob' }]);
  assert.deepEqual(hub.labels(1), ['approved']);
  await hub.comment(1, ann, '/take');
  assert.match(hub.last(1), /@bob is already/);
  await hub.comment(1, ann, '/drop');
  assert.equal(hub.one(1).assignees.length, 1);
  await hub.comment(1, bob, '/drop');
  assert.deepEqual(hub.labels(1), ['approved', 'help wanted']);
});

test('a declined idea is closed with a reason', async () => {
  const hub = github({ number: 1 });
  await hub.open(1);
  await hub.label(1, 'declined');
  assert.equal(hub.one(1).state, 'closed');
  assert.deepEqual(hub.labels(1), ['declined']);
  assert.match(hub.last(1), /decided not to/);
});

test('nobody can hold more than two', async () => {
  const hub = github(...[1, 2, 3].map((number) => ({ number, labels: [{ name: 'approved' }] })));
  for (const number of [1, 2, 3]) await hub.comment(number, bob, '/take');
  assert.equal(hub.one(3).assignees.length, 0);
  assert.match(hub.last(3), /already have #1 and #2/);
});

test('what nobody works on becomes free again, and a sent pull request keeps it', async () => {
  const hub = github({ number: 1, labels: [{ name: 'approved' }] }, { number: 2, labels: [{ name: 'approved' }] });
  await hub.comment(1, bob, '/take');
  await hub.comment(2, ann, '/take');
  await hub.day(13);
  assert.match(hub.last(1), /it is yours/);
  await hub.day(14);
  assert.match(hub.last(1), /are you still on this/);
  const before = hub.count(1);
  await hub.day(15);
  assert.equal(hub.count(1), before);
  await hub.comment(2, ann, 'Yes, almost done');
  await hub.day(21);
  assert.equal(hub.one(1).assignees.length, 0);
  assert.ok(hub.labels(1).includes('help wanted'));
  assert.equal(hub.one(2).assignees.length, 1);
  const sent = github({ number: 1, labels: [{ name: 'approved' }] }, { number: 2, pull_request: {}, user: bob, body: 'Fixes #1' });
  await sent.comment(1, bob, '/take');
  await sent.day(40);
  assert.equal(sent.one(1).assignees.length, 1);
});

test('a pull request that waits for its author is closed in the end, and an answer stops that', async () => {
  const hub = github({ number: 5, pull_request: {}, user: bob, labels: [{ name: 'waiting for author' }] }, { number: 6, pull_request: {}, user: ann, labels: [{ name: 'waiting for author' }] });
  await hub.day(14);
  await hub.comment(5, ann, 'I like this');
  await hub.comment(6, ann, 'I am on it');
  assert.deepEqual(hub.labels(6), []);
  await hub.day(21);
  assert.equal(hub.one(5).state, 'closed');
  assert.equal(hub.one(6).state, 'open');
});

test('the time counts from when it was sent back, and an answer inside the review is seen', async () => {
  const at = (days) => new Date(START + days * DAY).toISOString(), marked = [{ event: 'labeled', label: { name: 'waiting for author' }, created_at: at(20) }];
  const hub = github({ number: 5, pull_request: {}, user: bob, labels: [{ name: 'waiting for author' }] }, { number: 6, pull_request: {}, user: bob, labels: [{ name: 'waiting for author' }] });
  hub.inside.set('5events', marked).set('6events', marked).set('6comments', [{ user: bob, created_at: at(22) }]);
  await hub.day(30);
  assert.equal(hub.count(5), 0);
  assert.deepEqual(hub.labels(6), []);
  await hub.day(34);
  await hub.day(40);
  assert.equal(hub.one(5).state, 'open');
  await hub.day(41);
  assert.equal(hub.one(5).state, 'closed');
});

test('a large change needs an approved issue, and risky files are marked', async () => {
  const pull = { number: 5, pull_request: {}, user: bob, author_association: 'NONE', additions: 900, deletions: 10 };
  const hub = github(pull, { number: 1, labels: [{ name: 'approved' }] }, { number: 2 });
  hub.files.push({ filename: 'src/drawing.cjs', patch: '+a' });
  await hub.pull(5, 'opened', { body: 'Fixes #2' });
  assert.deepEqual(hub.labels(5), ['needs decision']);
  const good = github(pull, { number: 1, labels: [{ name: 'approved' }] });
  good.files.push({ filename: 'src/drawing.cjs', patch: '+a' });
  await good.pull(5, 'opened', { body: 'Fixes #1' });
  assert.deepEqual(good.labels(5), []);
  good.files.push({ filename: 'src/risk.cjs' });
  await good.pull(5, 'reopened');
  assert.deepEqual(good.labels(5), ['sensitive']);
});

test('the words and files are told apart', () => {
  assert.equal(command('/take'), 'take');
  for (const text of ['take', '/take it', 'please /take', '', null]) assert.equal(command(text), undefined);
  assert.deepEqual(solves('Fixes #12, closes: #3 and see #4. fixed #12'), [12, 3]);
  const risky = ['.github/workflows/tests.yml', 'package.json', 'scripts/build-native.cjs', 'plugins/catalog.json', 'src/updater.cjs', 'src/update-swap.ps1', 'src/connect-mail.cjs', 'native/desktop.cs', 'src/UI/card.js', 'src/controller.cjs', 'LICENSE', 'CLA.md', '.gitattributes', 'assets/x.exe'];
  assert.deepEqual(guarded(risky.map((filename) => ({ filename }))), risky);
  assert.deepEqual(guarded(['src/drawing.cjs', 'test/drawing.test.cjs', 'training/requests.json'].map((filename) => ({ filename, patch: '@@\n-fetch(a)\n+const b = 1;' }))), []);
  for (const line of ["require('child_process')", 'await fetch(a)', 'fs.rmSync(a)', 'process.env.X', 'a\u202eb']) assert.equal(guarded([{ filename: 'src/drawing.cjs', patch: '+' + line }]).length, 1, line);
  assert.equal(guarded([{ filename: 'src/drawing.cjs' }]).length, 1, 'Too large to be shown');
  assert.equal(guarded([{ filename: 'src/x.cjs', previous_filename: 'src/risk.cjs' }]).length, 1);
});
