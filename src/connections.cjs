const { mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { z } = require('zod');

// APIs, file servers, and mailboxes that the user has added. The logins are encrypted by Windows and are used only here:
// no AI ever gets to read them, and what a server sends back is searched for them before anyone sees it.
const KINDS = { api: require('./connect-api.cjs'), files: require('./connect-files.cjs'), mail: require('./connect-mail.cjs'), mcp: require('./connect-mcp.cjs') };
const MOST = 50;
const line = (most) => z.string().trim().max(most).regex(/^[^\p{Cc}]*$/u, 'Use a single line.');
const common = { id: z.string().max(40).optional(), name: line(40).min(1, 'Enter a name.'), about: line(300).default(''), readOnly: z.boolean().default(false) };
const inputs = Object.fromEntries(Object.entries(KINDS).map(([kind, { fields }]) => [kind, z.strictObject({ ...common, kind: z.literal(kind), ...fields(line), secret: z.partialRecord(z.enum(KINDS[kind].secrets), z.string().max(8000)).default({}) })]));
const plain = (text) => String(text).trim().toLowerCase();

// Passwords also come back in other spellings, for example in an address or in a header.
function withoutSecrets(text, secret) {
  const values = Object.values(secret).flatMap((value) => value.split('\n').flatMap((part) => [part.trim(), part.replace(/^[\w-]+(?::\s*|=)/, '').trim()])).filter((value) => value.length >= 4);
  const spellings = values.flatMap((value) => [value, encodeURIComponent(value), Buffer.from(value).toString('base64').replace(/=+$/, ''), JSON.stringify(value).slice(1, -1)]);
  return [...new Set(spellings)].sort((a, b) => b.length - a.length).reduce((result, value) => result.replaceAll(value, '[hidden]'), String(text));
}

function readable(error) {
  const text = String(error?.message ?? error), code = error?.code ?? error?.cause?.code;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'That address was not found. Check it for typing mistakes.';
  if (code === 'ECONNREFUSED') return 'The server refused the connection. Check the address and the port.';
  if (['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'ETIMEOUT'].includes(code) || /timed? ?out/i.test(text)) return 'The server did not answer in time. Check the address, the port, and your internet connection.';
  if (/^(?:CERT_|ERR_TLS|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO_(?:VERIFY|GET))/.test(code ?? '') || /certificate/i.test(text)) return 'The server could not prove who it is (' + (code ?? text) + '), so WormDive did not send your login.';
  return text;
}

class Connections {
  // encrypt and decrypt: by Windows, for this user. local: turns a name such as "documents" into a full path.
  // downloads and kept: where files from servers go, and where old versions of replaced files go.
  constructor({ file, encrypt, decrypt, local, downloads, kept, kinds = KINDS }) {
    Object.assign(this, { file, encrypt, decrypt, local, downloads, kept, kinds });
    this.items = this.read();
  }

  read() {
    try {
      const items = JSON.parse(readFileSync(this.file, 'utf8'));
      return Array.isArray(items) ? items.flatMap(({ secret, trusted, known: people, ...item }) => {
        const valid = inputs[item?.kind]?.safeParse(item);
        if (!valid?.success || !item.id) return [];
        const { secret: _none, ...known } = valid.data;
        return [{ ...known, ...(typeof secret === 'string' && { secret }), ...(typeof trusted === 'string' && { trusted }), ...(Array.isArray(people) && { known: people.filter((one) => typeof one === 'string') }) }];
      }).slice(0, MOST) : [];
    } catch { return []; }
  }

  write(items) {
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(this.file + '.tmp', JSON.stringify(items, null, 2), { mode: 0o600 });
    renameSync(this.file + '.tmp', this.file);
    this.items = items;
  }

  // For the page. It says that a login is saved, and never what it is.
  list() {
    return this.items.map(({ secret, trusted, known, ...item }) => {
      let saved = [], problem = '';
      try { saved = Object.entries(this.open({ secret })).filter(([, value]) => value).map(([name]) => name); } catch (error) { problem = error.message; }
      return { ...item, saved, ...(problem && { problem }) };
    });
  }

  open(item) {
    if (!item.secret) return {};
    try { return JSON.parse(this.decrypt(item.secret)); }
    catch { throw new Error('Windows could not open the saved login. Enter it again under Connections.'); }
  }

  // What was entered, with the saved login where nothing new was typed.
  draft(raw) {
    const known = inputs[raw?.kind];
    if (!known) throw new Error('Choose what to connect.');
    const parsed = known.safeParse(raw);
    if (!parsed.success) throw new Error(parsed.error.issues[0].message);
    const { secret: typed, ...item } = parsed.data, kind = this.kinds[item.kind];
    kind.check?.(item);
    const old = item.id ? this.items.find(({ id }) => id === item.id) : null;
    if (item.id && !old) throw new Error('That connection no longer exists.');
    if (this.items.some((other) => other.id !== item.id && plain(other.name) === plain(item.name))) throw new Error('Another connection already has that name.');
    const entered = Object.fromEntries(Object.entries(typed).filter(([, value]) => value));
    const same = old && old.kind === item.kind && kind.place(old) === kind.place(item);
    const kept = old ? this.open(old) : {};
    // A saved login belongs to the server it was entered for.
    if (old && !same && !kind.signsIn && Object.values(kept).some(Boolean) && !Object.keys(entered).length) throw new Error('The server or user has changed. Enter the login again.');
    return { item: { ...item, ...(same && old.trusted && { trusted: old.trusted }), ...(same && old.known && { known: old.known }) }, secret: same ? { ...kept, ...entered } : entered };
  }

  // Tries what was entered without saving it.
  // trusted: the key of a file server that the user has just accepted. Without one, the answer is the key to ask about.
  // open: shows the sign-in page of a service. What it gives is saved together with the connection by signIn.
  async test(raw, signal, trusted) {
    const { item, secret } = this.draft(raw);
    if (trusted) item.trusted = trusted;
    try { return await this.kinds[item.kind].test(item, secret, { signal, local: this.local }); }
    catch (error) { throw new Error(withoutSecrets(readable(error), secret)); }
  }

  // trusted: the key of the file server that the user has seen and accepted.
  save(raw, trusted) {
    const { item, secret } = this.draft(raw);
    return this.store(item, secret, trusted);
  }

  // Connects to a service, with its own sign-in page where it has one, and saves it when that worked.
  async signIn(raw, signal, page) {
    const { item, secret } = this.draft(raw), keep = (more) => { Object.assign(secret, more); };
    if (!item.id && this.items.length >= MOST) throw new Error('There are too many connections. Remove one first.');
    let result;
    try { result = await this.kinds[item.kind].test(item, secret, { signal, keep, open: { page } }); }
    catch (error) { throw new Error(withoutSecrets(readable(error), secret)); }
    signal?.throwIfAborted();
    this.store(item, secret);
    return result;
  }

  store(item, secret, trusted) {
    if (!item.id && this.items.length >= MOST) throw new Error('There are too many connections. Remove one first.');
    const whole = { ...item, id: item.id ?? require('node:crypto').randomUUID(), ...(trusted && { trusted }), ...(Object.values(secret).some(Boolean) && { secret: this.encrypt(JSON.stringify(secret)) }) };
    this.kinds[item.kind].forget?.(whole.id);
    this.write(item.id ? this.items.map((old) => old.id === item.id ? whole : old) : [...this.items, whole]);
    return whole.id;
  }

  // Addresses the user has agreed to write to before.
  knows(item, person) { return !!item.known?.includes(person); }

  know(item, people) {
    this.write(this.items.map((old) => old.id === item.id ? { ...old, known: [...new Set([...old.known ?? [], ...people])].slice(-500) } : old));
  }

  // A service gives new keys from time to time.
  keep(id, secret) { this.write(this.items.map((old) => old.id === id ? { ...old, secret: this.encrypt(JSON.stringify(secret)) } : old)); }

  remove(id) {
    for (const kind of Object.values(this.kinds)) kind.forget?.(id);
    this.write(this.items.filter((item) => item.id !== id));
  }

  // The names and what they are for. Nothing in here is secret.
  about() {
    return this.items.length ? 'For use_connection the user has added: ' + this.items.map((item) => '“' + item.name + '” (' + this.kinds[item.kind].describe(item) + (item.readOnly ? ', only for looking' : '') + (item.about ? '. ' + item.about : '') + ')').join('; ') + '.' : '';
  }

  named(text) {
    const said = ' ' + plain(text).replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ';
    return this.items.some(({ name }) => said.includes(' ' + plain(name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' '));
  }

  find(name, act) {
    const does = (item) => Object.hasOwn(this.kinds[item.kind].acts, act), able = this.items.filter(does);
    const item = name ? this.items.find((one) => plain(one.name) === plain(name)) : able.length === 1 ? able[0] : null;
    if (!item) throw new Error((name ? 'There is no connection called “' + name + '”.' : 'Say which connection.') + ' ' + (this.about() || 'The user can add one under Connections.'));
    if (!does(item)) throw new Error('“' + item.name + '” cannot do ' + act + '. It can do: ' + Object.keys(this.kinds[item.kind].acts).join(', ') + '.');
    return item;
  }

  // What will happen, before it does: { risk: 'read', 'change', 'send', or 'delete', text }
  async plan(input, signal) {
    const item = this.find(input.connection, input.act), deed = this.kinds[item.kind].acts[input.act];
    const context = this.context(item, signal);
    try {
      const { risk, text = '', ...more } = await deed.plan(input, context);
      if (item.readOnly && risk !== 'read') throw new Error('The user allows only looking in “' + item.name + '”. That can be changed under Connections.');
      return { item, risk, text, ...more, run: () => this.guard(context, () => deed.run(input, { ...context, ...more })) };
    } catch (error) { throw new Error(withoutSecrets(readable(error), this.hidden(context))); }
  }

  // A name and password together make up a header of their own.
  // A service may have given a new key since the work began.
  hidden({ item, secret: first }) {
    let secret = first;
    try { secret = { ...first, now: Object.values(this.open(this.items.find(({ id }) => id === item.id) ?? {})).join('\n') }; } catch { /* It cannot be opened, so it was not used either. */ }
    const word = secret.key ?? secret.password; return item.user && word ? { ...secret, both: Buffer.from(item.user + ':' + word).toString('base64') } : secret;
  }

  context(item, signal) {
    const secret = this.open(item);
    return { item, secret, keep: (more) => { Object.assign(secret, more); this.keep(item.id, secret); }, signal, local: this.local, downloads: this.downloads, kept: this.kept };
  }

  async guard(context, work) {
    const clean = (value, secret) => typeof value === 'string' ? withoutSecrets(value, secret) : Array.isArray(value) ? value.map((part) => clean(part, secret)) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([, part]) => part !== undefined).map(([key, part]) => [key, clean(part, secret)])) : value;
    try { const done = await work(); return clean(done, this.hidden(context)); }
    catch (error) { throw new Error(withoutSecrets(readable(error), this.hidden(context))); }
  }

  // New mail in all mailboxes together, or null without one.
  async unread() {
    const boxes = this.items.filter(({ kind }) => kind === 'mail');
    if (!boxes.length) return null;
    const all = await Promise.all(boxes.map((item) => { const context = this.context(item); return this.guard(context, () => this.kinds.mail.unreadOf(item, context.secret, AbortSignal.timeout(30_000))); }));
    return { count: all.reduce((sum, { count }) => sum + count, 0), latest: all.flatMap(({ latest }) => latest).slice(0, 5) };
  }

  close() { for (const kind of Object.values(this.kinds)) kind.closeAll?.(); }
}

module.exports = { Connections, withoutSecrets, readable };
