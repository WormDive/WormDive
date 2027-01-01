// Moves issues and pull requests along, so that maintainers only have to decide. An issue waits for a decision, an approved one can be
// taken by anybody, and whatever nobody works on becomes free again. It never merges, approves, or runs anything from a pull request.
const { BOT, everything, run } = require('./github.cjs');

const WAITS = 'needs decision', APPROVED = 'approved', DECLINED = 'declined', OPEN = 'help wanted', AUTHOR = 'waiting for author', SENSITIVE = 'sensitive';
const DAY = 86_400_000, REMIND = 14, GIVE_UP = 21, MOST = 2, LARGE = 200, TEAM = ['OWNER', 'MEMBER', 'COLLABORATOR'];
// A mistake or a bad intention here reaches every user, or the accounts and keys of one. A person decides about these, not only an AI.
// Windows knows no difference between small and large letters in file names, so neither do these.
const GUARDED = [/^(?:\.github|scripts|plugins|games|extension|native|src\/ui)\//i, /^package(?:-lock)?\.json$/i, /^(?:LICENSE|[A-Z-]+\.md)$/i, /(?:^|\/)\.[^/]+$/, /\.(?:exe|dll|node|wasm|bin|onnx|zip|ps1|bat|cmd)$/i,
  /^src\/(?:main|preload|early|native|controller|risk|commands|messages|memory|bridge|mcp|tools-pipe|accounts|providers|ai-[^/]*|local-[^/]*|plugins|plugin-store|model-download|needs|needs-windows|browser-link|web-pages|installed|live|live-talk|watch-me|showing|problems|history|protocol|file-work|pc|disk-use|sound-access)\.cjs$/i,
  /^src\/(?:connect|update)[^/]*$/i];
// Any other file can do harm too when it starts programs, reaches the network or the keys, hides something, or deletes files.
const POWER = /child_process|\b(?:spawn|exec|execFile|fork|eval|Function|fetch|WebSocket|importScripts)\b|process\.(?:env|binding|dlopen)|\bhttps?\b|node:(?:net|tls|dgram|dns|vm|worker)|safeStorage|\b(?:rm|unlink|rmdir)(?:Sync)?\(|\\x[0-9a-f]{2}|\\u\{?[0-9a-f]{4}|fromCharCode|atob|base64|[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/i;
const added = (patch) => patch.split('\n').filter((line) => line.startsWith('+')).join('\n');
const guarded = (files) => files.filter(({ filename, previous_filename: old, patch, status }) => GUARDED.some((rule) => rule.test(filename) || old && rule.test(old)) ||
  // GitHub leaves out what is too large to show, so nobody has seen it.
  /\.[cm]?js$/i.test(filename) && status !== 'removed' && (patch === undefined ? status !== 'renamed' : POWER.test(added(patch)))).map(({ filename }) => filename);
const names = (issue) => issue.labels.map((label) => label.name ?? label);
const command = (text) => /^\s*\/(take|drop)\s*$/i.exec(text ?? '')?.[1].toLowerCase();
// The issues that a pull request says it solves
const solves = (text) => [...new Set([...String(text ?? '').matchAll(/\b(?:fix(?:e[sd])?|close[sd]?|resolve[sd]?)[ :]+#(\d+)/gi)].map((found) => Number(found[1])))];

function helper(api) {
  const all = everything(api);
  return {
    all, get: (number) => api('GET', '/issues/' + number),
    say: (number, body) => api('POST', '/issues/' + number + '/comments', { body }),
    add: (number, ...labels) => api('POST', '/issues/' + number + '/labels', { labels }),
    // It may be gone already.
    remove: (number, label) => api('DELETE', '/issues/' + number + '/labels/' + encodeURIComponent(label)).catch((error) => { if (error.status !== 404) throw error; }),
    close: (number) => api('PATCH', '/issues/' + number, { state: 'closed' }),
    assign: (number, login) => api('POST', '/issues/' + number + '/assignees', { assignees: [login] }),
    release: (number, ...logins) => api('DELETE', '/issues/' + number + '/assignees', { assignees: logins }),
  };
}

async function onIssue({ hub, event: { action, issue, label } }) {
  const now = names(issue);
  if (action === 'opened' && issue.user.login !== BOT && !now.includes(APPROVED)) return hub.add(issue.number, WAITS);
  // Only people with rights in this repository can set a label, so a label is a decision.
  if (action !== 'labeled' || issue.state !== 'open') return;
  if (label.name === APPROVED) {
    for (const old of [WAITS, DECLINED]) if (now.includes(old)) await hub.remove(issue.number, old);
    if (issue.assignees.length) return;
    await hub.add(issue.number, OPEN);
    return hub.say(issue.number, 'A maintainer approved this, so it is ready to be built. Do you want to do it? Write a comment with only `/take`. [CONTRIBUTING.md](../blob/main/CONTRIBUTING.md) explains the rest.');
  }
  if (label.name === DECLINED) {
    for (const old of [WAITS, APPROVED, OPEN]) if (now.includes(old)) await hub.remove(issue.number, old);
    await hub.say(issue.number, 'Thank you for the suggestion. The maintainers decided not to add this to WormDive. You are free to build it as a [plugin](../blob/main/plugins/README.md) or in your own copy.');
    return hub.close(issue.number);
  }
}

async function onComment({ hub, event: { issue, comment } }) {
  const who = comment.user.login;
  if (comment.user.type !== 'User') return;
  if (issue.pull_request) { if (who === issue.user.login && names(issue).includes(AUTHOR)) await hub.remove(issue.number, AUTHOR); return; }
  const wants = command(comment.body);
  if (!wants || issue.state !== 'open') return;
  // Somebody else may have taken it a moment ago.
  issue = await hub.get(issue.number);
  const alone = issue.assignees.length === 1, mine = issue.assignees.some(({ login }) => login === who);
  if (wants === 'drop') {
    if (!mine) return;
    await hub.release(issue.number, who);
    if (alone) await hub.add(issue.number, OPEN);
    return hub.say(issue.number, 'Okay, this is free again.');
  }
  if (mine) return;
  if (!names(issue).includes(APPROVED)) return hub.say(issue.number, 'This is not approved yet. Please wait for a maintainer, so that you do no work that cannot be merged.');
  if (issue.assignees.length) return hub.say(issue.number, '@' + issue.assignees[0].login + ' is already working on this.');
  const has = (await hub.all('/issues?state=open&assignee=' + encodeURIComponent(who))).filter((one) => !one.pull_request);
  if (has.length >= MOST) return hub.say(issue.number, '@' + who + ', you already have ' + has.map(({ number }) => '#' + number).join(' and ') + '. Please finish one first, or write `/drop` there.');
  await hub.assign(issue.number, who);
  await hub.remove(issue.number, OPEN);
  return hub.say(issue.number, '@' + who + ', it is yours. Write `Fixes #' + issue.number + '` in your pull request. Without news for ' + REMIND + ' days I will ask, and a week later it becomes free again. Write `/drop` if you change your mind.');
}

async function onPull({ hub, event: { action, pull_request: pull } }) {
  const files = await hub.all('/pulls/' + pull.number + '/files'), marked = names(pull).includes(SENSITIVE);
  // GitHub lists at most 3000 files. What was not seen is not harmless. The mark stays when a later change takes such a file out again.
  if (!marked && (guarded(files).length || files.length >= 3000)) await hub.add(pull.number, SENSITIVE);
  if (action !== 'opened') return names(pull).includes(AUTHOR) ? hub.remove(pull.number, AUTHOR) : undefined;
  if (pull.user.type !== 'User' || TEAM.includes(pull.author_association)) return;
  const linked = await Promise.all(solves(pull.body).slice(0, 5).map((number) => hub.get(number).catch(() => null)));
  if (pull.additions + pull.deletions <= LARGE || linked.some((issue) => issue && !issue.pull_request && names(issue).includes(APPROVED))) return;
  await hub.add(pull.number, WAITS);
  return hub.say(pull.number, 'This is a larger change, and it names no approved issue. A maintainer first has to decide whether it fits. To help with that, open an issue about the problem and write `Fixes #` with its number in the description here.');
}

// Once a day: who has not been heard from?
async function onDay({ hub, now = Date.now() }) {
  const open = await hub.all('/issues?state=open'), pulls = open.filter((one) => one.pull_request);
  const time = (list, field = 'created_at') => Math.max(0, ...list.map((one) => Date.parse(one[field]) || 0));
  // When the people it is about, or a maintainer, last said something. asked: when this helper asked whether it goes on.
  const news = async (one, people) => {
    const said = await hub.all('/issues/' + one.number + '/comments'), ours = said.filter(({ user }) => user?.login === BOT);
    return { said: Math.max(Date.parse(one.created_at), time(said.filter(({ user, author_association: role }) => people.includes(user?.login) || TEAM.includes(role)))),
      taken: time(ours.filter(({ body }) => /, it is yours\./.test(body))), asked: time(ours.filter(({ body }) => body.includes('<!-- still there -->'))) };
  };
  const late = async (one, people, from, ask, end) => {
    const { said, taken, asked } = await news(one, people), since = Math.max(said, taken, from), days = (now - since) / DAY;
    if (asked > since) { if (days >= GIVE_UP && now - asked >= (GIVE_UP - REMIND - 1) * DAY) await end(); }
    else if (days >= REMIND) await hub.say(one.number, '<!-- still there -->\n' + ask);
  };
  for (const issue of open) {
    if (issue.pull_request || !issue.assignees.length || !names(issue).includes(APPROVED)) continue;
    const people = issue.assignees.map(({ login }) => login);
    // Somebody who has sent the work is waiting for us.
    if (pulls.some((pull) => people.includes(pull.user.login) && solves(pull.body).includes(issue.number))) continue;
    await late(issue, people, 0, people.map((login) => '@' + login).join(', ') + ', are you still on this? Any answer keeps it yours. Without one, it becomes free in a week.', async () => {
      await hub.release(issue.number, ...people);
      await hub.add(issue.number, OPEN);
      await hub.say(issue.number, 'This is free again. Write `/take` to take it.');
    });
  }
  for (const pull of pulls) {
    if (!names(pull).includes(AUTHOR)) continue;
    const who = pull.user.login, set = time((await hub.all('/issues/' + pull.number + '/events')).filter(({ event, label }) => event === 'labeled' && label?.name === AUTHOR));
    // An answer inside the review starts nothing by itself, so it is found here.
    const inside = [...await hub.all('/pulls/' + pull.number + '/comments'), ...(await hub.all('/pulls/' + pull.number + '/reviews')).map((review) => ({ ...review, created_at: review.submitted_at }))];
    if (time(inside.filter(({ user }) => user?.login === who)) > set) { await hub.remove(pull.number, AUTHOR); continue; }
    await late(pull, [who], Math.max(set, time(inside.filter(({ author_association: role }) => TEAM.includes(role)))), '@' + who + ', this waits for you. Without an answer it will be closed in a week.', async () => {
      await hub.say(pull.number, 'Closed, because there was no answer. Write a comment when you have time again, and a maintainer opens it.');
      await hub.close(pull.number);
    });
  }
}

function loop({ api, event, now }) {
  const hub = helper(api);
  return Promise.resolve(event.schedule ? onDay({ hub, now }) : event.comment ? onComment({ hub, event }) : event.pull_request ? onPull({ hub, event }) : event.issue ? onIssue({ hub, event }) : onDay({ hub, now }));
}

module.exports = { loop, command, solves, guarded };

if (require.main === module) run(loop);
