const dns = require('node:dns/promises');
const { z } = require('zod');
const { saveNew, localFile, onThisPc } = require('./connect-local.cjs');

// A mailbox over IMAP, and SMTP to send. Nothing is ever deleted for good: messages only move to the trash.
const SHOWN = 15_000, ATTACHED = 20_000_000;
const address = z.string().trim().toLowerCase().max(254).regex(/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/, 'Enter a whole email address.');
const host = (line, what) => line(250).regex(/^[^\s/@]+$/, 'Enter the ' + what + ' server.');
const port = z.number().int().min(1).max(65535);
const security = z.enum(['tls', 'starttls', 'none']).default('tls');

const fields = (line) => ({
  address, from: line(100).default(''), user: line(254).default(''),
  imapHost: host(line, 'incoming'), imapPort: port.default(993), imapSecurity: security,
  smtpHost: host(line, 'outgoing'), smtpPort: port.default(465), smtpSecurity: security,
});
function check(item) {
  if ((item.imapSecurity === 'none' && !onThisPc(item.imapHost)) || (item.smtpSecurity === 'none' && !onThisPc(item.smtpHost))) throw new Error('Use TLS or STARTTLS, so that nobody can read your password on the way.');
}
const trust = (name) => ({ tls: { rejectUnauthorized: !onThisPc(name) } });
const login = (item, secret) => ({ user: item.user || item.address, pass: secret.password ?? '' });

function refused(error, item) {
  if (!error.authenticationFailed && error.code !== 'EAUTH') return error;
  return new Error('The mail server refused the login. Many providers, such as Gmail, Yahoo, and iCloud, want an “app password” here instead of your normal one. You make it in the security settings of your account.' + (/(?:outlook|office365|hotmail|live)\./i.test(item.imapHost) ? ' Microsoft has turned off passwords for mail programs on most accounts. WormDive can still use your mail in the Outlook app or on its website.' : ''));
}

async function openBox(item, secret, signal) {
  const { ImapFlow } = require('imapflow');
  const box = new ImapFlow({
    host: item.imapHost, port: item.imapPort, secure: item.imapSecurity === 'tls', doSTARTTLS: item.imapSecurity === 'tls' ? undefined : item.imapSecurity === 'starttls', ...trust(item.imapHost), auth: login(item, secret),
    logger: false, clientInfo: { name: 'WormDive' }, connectionTimeout: 20_000, greetingTimeout: 15_000, socketTimeout: 60_000, disableAutoIdle: true,
  });
  box.on('error', () => {});
  signal?.addEventListener('abort', () => box.close(), { once: true });
  try { await box.connect(); } catch (error) { box.close(); throw refused(error, item); }
  return box;
}

async function withBox({ item, secret, signal }, folder, work) {
  const box = await openBox(item, secret, signal);
  try {
    if (!folder) return await work(box);
    const lock = await box.getMailboxLock(await folderOf(box, folder));
    try { return await work(box); } finally { lock.release(); }
  } finally { await box.logout().catch(() => box.close()); }
}

// "sent" or "trash" is what a folder is for, whatever it is called in the language of the mailbox.
const USES = { inbox: '\\Inbox', sent: '\\Sent', trash: '\\Trash', bin: '\\Trash', archive: '\\Archive', junk: '\\Junk', spam: '\\Junk', drafts: '\\Drafts', all: '\\All' };
async function folderOf(box, name = 'inbox') {
  const wanted = name.trim().toLowerCase(), all = await box.list();
  const found = all.find((folder) => folder.path.toLowerCase() === wanted) ?? all.find((folder) => USES[wanted] && folder.specialUse === USES[wanted]) ?? all.find((folder) => folder.name.toLowerCase() === wanted) ?? (wanted === 'archive' ? all.find(({ specialUse }) => specialUse === '\\All') : null);
  if (found) return found.path;
  if (wanted === 'inbox') return 'INBOX';
  throw new Error('There is no mail folder called “' + name + '”. There are: ' + all.map((folder) => folder.path).slice(0, 40).join(', ') + '.');
}

const people = (list) => (list ?? []).map(({ name, address: mail }) => name && name !== mail ? name + ' <' + mail + '>' : mail).join(', ');
const brief = ({ uid, envelope, flags }) => ({ id: uid, from: people(envelope.from), subject: envelope.subject ?? '', date: envelope.date?.toISOString?.().slice(0, 16) ?? '', ...(!flags.has('\\Seen') && { unread: true }) });

async function latest(box, { search, from, subject, unread, since, count = 10 }) {
  const query = { ...(search && { text: search }), ...(from && { from }), ...(subject && { subject }), ...(unread && { seen: false }), ...(since && { since: new Date(since) }) };
  const ids = (await box.search(Object.keys(query).length ? query : { all: true }, { uid: true }) || []).sort((a, b) => b - a), wanted = ids.slice(0, Math.min(count, 50));
  const messages = wanted.length ? (await box.fetchAll(wanted.join(','), { uid: true, envelope: true, flags: true }, { uid: true })).sort((a, b) => b.uid - a.uid) : [];
  return { found: ids.length, messages: messages.map(brief) };
}

async function whole(box, id) {
  const { source } = await box.fetchOne(String(id), { source: true }, { uid: true }) || {};
  if (!source) throw new Error('There is no message ' + id + ' in that folder. List the messages again.');
  return require('mailparser').simpleParser(source, { skipImageLinks: true, skipTextToHtml: true });
}

const listOf = (value) => (Array.isArray(value) ? value : (value ?? '').split(/[,;]\s*(?=[^,;]*@)/)).map((one) => one.trim()).filter(Boolean).map((one) => {
  const mail = /<([^<>]+)>\s*$/.exec(one)?.[1] ?? one, valid = address.safeParse(mail);
  if (!valid.success) throw new Error('“' + one + '” is not an email address. Look it up, or ask the user for it.');
  return valid.data;
});

// The message as it will be sent, with what an answer needs.
async function compose(input, context) {
  const { item } = context, files = await Promise.all((input.files ?? []).map((file) => localFile(file, context.local)));
  if (files.reduce((sum, { size }) => sum + size, 0) > ATTACHED) throw new Error('The attachments are larger than 20 MB together. Most mail servers refuse that.');
  let old = null;
  if (input.id) old = await withBox(context, input.folder ?? 'inbox', (box) => whole(box, input.id));
  const to = listOf(input.to ?? (old ? (old.replyTo ?? old.from)?.value.map((one) => one.address) : [])), cc = listOf(input.cc), bcc = listOf(input.bcc);
  if (![...to, ...cc, ...bcc].length) throw new Error('Give to, the email address it goes to.');
  if (!input.text?.trim() && !files.length) throw new Error('Give text, what the message says.');
  const subject = input.subject ?? (old ? 'Re: ' + (old.subject ?? '').replace(/^(?:re:\s*)+/i, '') : '');
  return {
    message: {
      from: item.from ? { name: item.from, address: item.address } : item.address, to, cc, bcc, subject, text: input.text ?? '', attachments: files.map(({ full, name }) => ({ path: full, filename: name })),
      ...(old?.messageId && { inReplyTo: old.messageId, references: [old.references ?? [], old.messageId].flat() }),
    },
    people: [...to, ...cc, ...bcc],
    text: 'From: ' + item.address + '\nTo: ' + to.join(', ') + (cc.length ? '\nCc: ' + cc.join(', ') : '') + (bcc.length ? '\nBcc: ' + bcc.join(', ') : '') + '\nSubject: ' + (subject || '(none)') + (files.length ? '\nAttached: ' + files.map(({ full }) => full).join(', ') : '') + '\n\n' + (input.text ?? ''),
  };
}

// The same bytes are sent and kept, so the copy in Sent is what went out.
async function bytesOf(message) {
  const MailComposer = require('nodemailer/lib/mail-composer'), made = new MailComposer(message).compile();
  made.keepBcc = false;
  return { raw: await made.build(), envelope: made.getEnvelope(), id: made.messageId() };
}

function sender(item, secret) {
  return require('nodemailer').createTransport({ host: item.smtpHost, port: item.smtpPort, secure: item.smtpSecurity === 'tls', requireTLS: item.smtpSecurity === 'starttls', ignoreTLS: item.smtpSecurity === 'none', ...trust(item.smtpHost), auth: login(item, secret), connectionTimeout: 20_000, greetingTimeout: 15_000, socketTimeout: 60_000, disableFileAccess: true, disableUrlAccess: true });
}

const need = (id) => { if (!id) throw new Error('Give id, from the list of messages.'); return String(id); };
const read = (run) => ({ plan: () => ({ risk: 'read' }), run });
const acts = {
  list_mail: read((input, context) => withBox(context, input.folder ?? 'inbox', (box) => latest(box, input))),
  mail_folders: read((_input, context) => withBox(context, null, async (box) => ({ folders: (await box.list()).map(({ path }) => path) }))),
  read_mail: read(({ id, folder }, context) => withBox(context, folder ?? 'inbox', async (box) => {
    const mail = await whole(box, need(id)), text = (mail.text ?? '').trim();
    return { from: mail.from?.text, to: mail.to && [mail.to].flat().map((one) => one.text).join(', '), ...(mail.cc && { cc: [mail.cc].flat().map((one) => one.text).join(', ') }), subject: mail.subject, date: mail.date?.toISOString(), text: text.slice(0, SHOWN), ...(text.length > SHOWN && { cut: 'Only the first part.' }), ...(mail.attachments.length && { attachments: mail.attachments.map(({ filename, size }) => (filename ?? 'unnamed') + ' (' + size + ' bytes)') }) };
  })),
  save_attachment: read(({ id, folder, name }, context) => withBox(context, folder ?? 'inbox', async (box) => {
    const { attachments } = await whole(box, need(id)), found = name ? attachments.filter(({ filename }) => filename?.toLowerCase() === name.toLowerCase()) : attachments;
    if (!found.length) throw new Error(attachments.length ? 'It is not called that. There are: ' + attachments.map(({ filename }) => filename).join(', ') + '.' : 'That message has no attachments.');
    const saved = [];
    for (const { filename, content } of found) saved.push(await saveNew(context.downloads, filename ?? 'attachment', content));
    return { performed: true, saved };
  })),
  send_mail: {
    plan: async (input, context) => ({ risk: 'send', ...await compose(input, context) }),
    async run(_input, context) {
      const { item, secret } = context, { raw, envelope, id } = await bytesOf(context.message), post = sender(item, secret);
      let result;
      try { result = await post.sendMail({ envelope, raw }); } catch (error) { throw refused(error, item); } finally { post.close(); }
      // Some servers keep a copy by themselves. The message is out by now, so a problem here is only a note.
      const copy = await withBox(context, 'sent', async (box) => {
        for (let i = 0; i < 2; i++) { if ((await box.search({ header: { 'message-id': id } }, { uid: true }))?.length) return true; await new Promise((resolve) => setTimeout(resolve, 700)); }
        await box.append(box.mailbox.path, raw, ['\\Seen']);
        return true;
      }).catch(() => false);
      return { performed: true, sentTo: result.accepted, ...(result.rejected?.length && { warning: 'The server refused these addresses: ' + result.rejected.join(', ') + '.' }), ...(!copy && { copy: 'It was sent, but no copy could be put into the Sent folder.' }) };
    },
  },
  draft_mail: {
    plan: async (input, context) => ({ risk: 'change', ...await compose(input, context), people: [] }),
    run: (_input, context) => withBox(context, null, async (box) => { await box.append(await folderOf(box, 'drafts'), (await bytesOf(context.message)).raw, ['\\Draft', '\\Seen']); return { performed: true, draft: 'It is in the drafts of the mailbox.' }; }),
  },
  move_mail: {
    plan: ({ id, to, folder = 'inbox' }) => { if (!to) throw new Error('Give to, the folder. trash, archive, and junk always work.'); return { risk: 'change', text: 'Move message ' + need(id) + ' from ' + folder + ' to ' + to }; },
    run: ({ id, to, folder }, context) => withBox(context, folder ?? 'inbox', async (box) => { const target = await folderOf(box, to); if (!await box.messageMove(need(id), target, { uid: true })) throw new Error('The message was not moved.'); return { performed: true, to: target }; }),
  },
  mark_mail: {
    plan: ({ id, as }) => { if (!as) throw new Error('Give as: read, unread, flagged, or unflagged.'); return { risk: 'change', text: 'Mark message ' + need(id) + ' as ' + as }; },
    run: ({ id, as, folder }, context) => withBox(context, folder ?? 'inbox', async (box) => { const flag = /read/.test(as) ? '\\Seen' : '\\Flagged'; await box[/^un/.test(as) ? 'messageFlagsRemove' : 'messageFlagsAdd'](need(id), [flag], { uid: true }); return { performed: true }; }),
  },
};

// The servers for an address, from the public list that Thunderbird keeps, or from the provider itself. Only the part after the @ is sent.
async function settingsFor(mail, { fetcher = fetch, mx = dns.resolveMx, signal } = {}) {
  const domain = address.parse(mail).split('@')[1];
  const ask = async (url) => {
    const answer = await fetcher(url, { signal: AbortSignal.any([AbortSignal.timeout(6000), ...(signal ? [signal] : [])]), redirect: 'error' }).catch(() => null), text = answer?.ok ? (await answer.text()).slice(0, 100_000) : '';
    const server = (kind, type) => {
      for (const [, block] of text.matchAll(new RegExp('<' + kind + '\\s[^>]*type="' + type + '"[^>]*>([\\s\\S]*?)</' + kind + '>', 'gi'))) {
        const value = (name) => new RegExp('<' + name + '>\\s*([^<\\s]+)\\s*</' + name + '>', 'i').exec(block)?.[1];
        const how = { SSL: 'tls', STARTTLS: 'starttls' }[value('socketType')?.toUpperCase()];
        if (how && /^[\w.-]+$/.test(value('hostname') ?? '')) return { host: value('hostname'), port: Number(value('port')), security: how, user: value('username') };
      }
      return null;
    };
    const [incoming, outgoing] = [server('incomingServer', 'imap'), server('outgoingServer', 'smtp')];
    return incoming && outgoing && { imapHost: incoming.host, imapPort: incoming.port, imapSecurity: incoming.security, smtpHost: outgoing.host, smtpPort: outgoing.port, smtpSecurity: outgoing.security, user: incoming.user === '%EMAILLOCALPART%' ? mail.split('@')[0] : '' };
  };
  const list = (name) => ask('https://autoconfig.thunderbird.net/v1.1/' + encodeURIComponent(name));
  const [listed, own] = await Promise.all([list(domain), ask('https://autoconfig.' + domain + '/mail/config-v1.1.xml')]);
  if (listed || own) return { ...(listed ?? own), sure: true };
  // A domain of one's own is often looked after by a large provider.
  const by = (await mx(domain).catch(() => [])).sort((a, b) => a.priority - b.priority)[0]?.exchange.toLowerCase().split('.').slice(-2).join('.');
  const theirs = by && by !== domain && await list(by);
  return theirs ? { ...theirs, sure: true } : { imapHost: 'imap.' + domain, imapPort: 993, imapSecurity: 'tls', smtpHost: 'smtp.' + domain, smtpPort: 465, smtpSecurity: 'tls', user: '', sure: false };
}

// For “do I have new mail?”, without the AI.
const unreadOf = (item, secret, signal) => withBox({ item, secret, signal }, 'inbox', async (box) => {
  const { found, messages } = await latest(box, { unread: true, count: 5 });
  return { count: found, latest: messages.map(({ from, subject }) => ({ from: from.replace(/\s*<[^>]*>$/, ''), subject })) };
});

module.exports = {
  fields, check, acts, unreadOf, settingsFor, secrets: ['password'],
  place: (item) => [item.imapHost, item.imapPort, item.smtpHost, item.smtpPort, item.user || item.address].join('\n').toLowerCase(),
  describe: () => 'mailbox',
  async test(item, secret, { signal }) {
    const unread = await withBox({ item, secret, signal }, 'inbox', async (box) => (await box.status(box.mailbox.path, { unseen: true })).unseen);
    const post = sender(item, secret);
    try { await post.verify(); } catch (error) { throw new Error('Reading mail works, but sending does not. ' + refused(error, item).message); } finally { post.close(); }
    return { text: 'It works. The inbox has ' + (unread === 1 ? 'one unread message.' : unread + ' unread messages.') };
  },
};
