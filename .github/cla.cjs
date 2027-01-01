// The CLA check. Somebody signs with one comment in their pull request. The signature is then written down in an issue of this
// repository, by GitHub's own bot, so the signer cannot take it back or change it there. A commit status named CLA says whether all have signed.
const { BOT, everything, run } = require('./github.cjs');

// Raise it when CLA.md changes in a way that everybody has to sign again.
const VERSION = 1;
const SENTENCE = 'I have read the CLA and I agree to it.';
const TITLE = 'CLA signatures', MARK = '<!-- cla -->';

const words = (text) => String(text ?? '').toLowerCase().replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
// Only the sentence itself. A quote of it, or "I do not agree", is no signature.
const signs = (text) => words(text) === words(SENTENCE) && !/^\s*>/.test(text);
const record = ({ id, login }, pull, when) => '<!-- signed ' + id + ' v' + VERSION + ' -->\n**' + login + '** (account ' + id + ') signed version ' + VERSION + ' of CLA.md in #' + pull + ' on ' + when + ', with the comment “' + SENTENCE + '”';
const signedIn = (comments) => new Set(comments.filter(({ user }) => user?.login === BOT && user.type === 'Bot').map(({ body }) => /^<!-- signed (\d+) v(\d+) -->/.exec(body)).filter((found) => found && Number(found[2]) === VERSION).map((found) => Number(found[1])));

// Who has to sign: whoever opened the pull request, the author of each commit, and everybody named as a co-author there.
// nameless: commits with somebody who belongs to no GitHub account. Nobody reads the mail of a noreply address, so it is a program.
function peopleOf(pull, commits) {
  const people = new Map([[pull.user.id, pull.user]]), nameless = [];
  for (const { sha, author, commit } of commits) {
    const named = [...String(commit?.message ?? '').matchAll(/^\s*co-authored-by:.*<([^<>]*)>\s*$/gim)].map((found) => found[1].trim()).filter((mail) => !/^no-?reply@/i.test(mail));
    const known = named.map((mail) => /^(\d+)\+([^@]+)@users\.noreply\.github\.com$/i.exec(mail));
    for (const found of known) if (found && !people.has(Number(found[1]))) people.set(Number(found[1]), { id: Number(found[1]), login: found[2], type: /\[bot\]$/.test(found[2]) ? 'Bot' : 'User' });
    if (author?.id) people.set(author.id, author);
    if (!author?.id || known.includes(null)) nameless.push(sha.slice(0, 7));
  }
  return { people: [...people.values()].filter(({ type }) => type !== 'Bot'), nameless };
}

async function check({ api, event }) {
  const number = event.pull_request?.number ?? event.issue.number, all = everything(api);
  const pull = await api('GET', '/pulls/' + number);
  if (pull.state !== 'open') return;
  const commits = await all('/pulls/' + number + '/commits'), { people, nameless } = peopleOf(pull, commits);
  // The result belongs to the commit, and another pull request can offer the same one. Then whoever opened that has to sign as well.
  for (const other of await all('/pulls?state=open')) if (other.head.sha === pull.head.sha && other.user.type !== 'Bot' && !people.some(({ id }) => id === other.user.id)) people.push(other.user);
  // Two pull requests at the same moment could have begun two lists, so each of them counts.
  const lists = (await all('/issues?state=all&creator=' + encodeURIComponent(BOT))).filter(({ title, user, pull_request: isPull }) => title === TITLE && user.login === BOT && !isPull).sort((a, b) => a.number - b.number);
  if (!lists.length) lists.push(await api('POST', '/issues', { title: TITLE, body: 'GitHub’s bot writes down here who has signed [CLA.md](../blob/main/CLA.md). Please leave this issue as it is. To sign, comment in your own pull request.' }));
  const signed = signedIn((await Promise.all(lists.map((list) => all('/issues/' + list.number + '/comments')))).flat());
  const said = await all('/issues/' + number + '/comments');
  // All comments are read, not only the newest, so none is missed when several come at once. One that was changed later is no signature.
  for (const comment of said) if (signs(comment.body) && comment.created_at === comment.updated_at && people.some(({ id }) => id === comment.user?.id) && !signed.has(comment.user.id)) {
    await api('POST', '/issues/' + lists[0].number + '/comments', { body: record(comment.user, number, comment.created_at) });
    signed.add(comment.user.id);
  }
  const missing = people.filter(({ id }) => !signed.has(id));
  // GitHub lists at most 250 commits, so the rest could not be checked.
  const many = commits.length >= 250, done = !missing.length && !nameless.length && !many;
  await api('POST', '/statuses/' + pull.head.sha, { context: 'CLA', state: done ? 'success' : 'failure', description: done ? 'Everybody has signed' : missing.length ? 'Not signed yet: ' + missing.map(({ login }) => login).join(', ').slice(0, 110) : many ? 'Too many commits to check' : 'Commits without a GitHub account',
    target_url: pull.html_url });
  const body = MARK + '\n' + (done ? 'Everybody has signed the [CLA](../blob/main/CLA.md). Thank you!' : [
    missing.length && 'Thank you for your work! Before it can be merged, ' + missing.map(({ login }) => '@' + login).join(', ') + ' needs to read [CLA.md](../blob/main/CLA.md) and, to sign it, write a comment here with exactly this sentence:\n\n> ' + SENTENCE + '\n\nYou do this once. If you are under 18, or your employer could own the work, tell us before you sign.',
    nameless.length && 'These commits name somebody without a GitHub account: ' + nameless.slice(0, 20).join(', ') + '. Add the email address of the commits to your GitHub account, or make them again with one that is there. A co-author needs the noreply address that GitHub shows under Settings > Emails.',
    many && 'This pull request has too many commits to check. Please combine them.',
  ].filter(Boolean).join('\n\n'));
  const before = said.find(({ user, body: text }) => user?.login === BOT && text.startsWith(MARK));
  // Somebody who signed long ago needs no message.
  if (before ? before.body !== body : !done) await api(before ? 'PATCH' : 'POST', before ? '/issues/comments/' + before.id : '/issues/' + number + '/comments', { body });
  return done;
}

module.exports = { check, signs, signedIn, record, peopleOf, SENTENCE };

if (require.main === module) run(check);
