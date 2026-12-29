// APIs, file servers, and mailboxes. A saved login never comes back to this page. It only says that there is one.
const connectionPage = (() => {
  const { call } = window.wormdive;
  const byId = (id) => document.getElementById(id);
  const SECURITY = [['tls', 'TLS'], ['starttls', 'STARTTLS'], ['none', 'None (only for a server on this PC)']];
  // [name, label, and what kind of field it is]. show: only with these values of the others. more: under “More settings”.
  const KINDS = {
    api: { title: 'API', fields: [
      ['name', 'Name', { hint: 'My shop' }],
      ['url', 'Address', { hint: 'https://api.example.com/v1' }],
      ['auth', 'Login', { choices: [['bearer', 'Key (bearer token)'], ['header', 'Key in a header'], ['query', 'Key in the address'], ['basic', 'Name and password'], ['none', 'None']] }],
      ['field', 'Name of the header or parameter', { hint: 'X-API-Key', show: ({ auth }) => ['header', 'query'].includes(auth) }],
      ['user', 'User name', { show: ({ auth }) => auth === 'basic' }],
      ['key', 'Key or password', { secret: true, show: ({ auth }) => auth !== 'none' }],
      ['test', 'Path to test with', { hint: '/me', more: true }],
      ['headers', 'Extra headers, one per line', { secret: true, lines: true, hint: 'X-Account: 1234', more: true }],
    ] },
    files: { title: 'File server', fields: [
      ['name', 'Name', { hint: 'My website' }],
      ['protocol', 'Type', { choices: [['sftp', 'SFTP'], ['ftps', 'FTPS (encrypted FTP)'], ['ftp', 'FTP (not encrypted)']] }],
      ['host', 'Server', { hint: 'ftp.example.com' }],
      ['user', 'User name', {}],
      ['password', 'Password', { secret: true }],
      ['folder', 'Only this folder', { hint: 'Everything', more: true }],
      ['port', 'Port', { number: true, hint: 'Automatic', more: true }],
      ['keyFile', 'Key file on this PC', { hint: 'Its password goes above', show: ({ protocol }) => protocol === 'sftp', more: true }],
    ] },
    mail: { title: 'Email', fields: [
      ['name', 'Name', { hint: 'My mail' }],
      ['address', 'Email address', { hint: 'name@example.com' }],
      ['password', 'Password', { secret: true }],
      ['from', 'Your name in messages', {}],
      ['imapHost', 'Incoming server (IMAP)', { server: true }], ['smtpHost', 'Outgoing server (SMTP)', { server: true }],
      ['imapPort', 'Incoming port', { number: true, server: true, start: 993 }], ['smtpPort', 'Outgoing port', { number: true, server: true, start: 465 }],
      ['imapSecurity', 'Incoming encryption', { choices: SECURITY, server: true }], ['smtpSecurity', 'Outgoing encryption', { choices: SECURITY, server: true }],
      ['user', 'User name, if it is not the address', { server: true }],
    ] },
  };
  let items = [], editing = null, busy = false, anyway = false;
  const make = (tag, values = {}, ...inside) => { const made = Object.assign(document.createElement(tag), values); made.append(...inside); return made; };
  const input = (name) => byId('connection-' + name);
  const note = (text) => { byId('connection-note').textContent = text; };

  // One small picture for each kind
  const SHAPES = {
    api: ['M8 5 3 12l5 7M16 5l5 7-5 7M13.5 4l-3 16'],
    files: ['M4 4h16v7H4zM4 13h16v7H4z', 'M7.5 7.5h.01M7.5 16.5h.01'],
    mail: ['M3 5.5h18v13H3z', 'm3.5 6.5 8.5 7 8.5-7'],
  };
  function icon(kind) {
    const SVG = 'http://www.w3.org/2000/svg', made = document.createElementNS(SVG, 'svg');
    for (const [name, value] of Object.entries({ viewBox: '0 0 24 24', class: 'kind', 'aria-hidden': 'true' })) made.setAttribute(name, value);
    for (const d of SHAPES[kind]) { const path = document.createElementNS(SVG, 'path'); path.setAttribute('d', d); made.append(path); }
    return made;
  }

  function renderList() {
    byId('connection-list').replaceChildren(...items.map((item) => {
      const button = (label, act) => {
        const made = make('button', { type: 'button', className: label === 'Remove' ? 'plain remove' : 'plain', textContent: label });
        made.setAttribute('aria-label', label + ' “' + item.name + '”');
        made.addEventListener('click', act);
        return made;
      };
      const where = { api: item.url, files: item.host + (item.folder ? ', ' + item.folder : ''), mail: item.address }[item.kind];
      const about = make('span', {}, item.name, make('small', { className: 'muted', textContent: ' ' + KINDS[item.kind].title + ', ' + where + (item.readOnly ? ', only looks' : '') + (item.problem ? '. ' + item.problem : '') }));
      return make('li', {}, icon(item.kind), about, button('Edit', () => edit(item)), button('Remove', () => remove(item)));
    }));
    byId('connection-empty').hidden = items.length > 0;
  }

  function values() {
    const result = {};
    for (const [name, , { number, secret }] of KINDS[editing.kind].fields) if (!secret) result[name] = number ? Number(input(name).value) || undefined : input(name).value.trim();
    return result;
  }

  function showFields() {
    const now = values();
    for (const [name, , { show }] of KINDS[editing.kind].fields) if (show) input(name).closest('label').hidden = !show(now);
  }

  function edit(item) {
    editing = item;
    const { title, fields } = KINDS[item.kind], places = { main: [], more: [] };
    for (const [name, label, { hint = '', choices, secret, lines, number, more, server, start = '' }] of fields) {
      const field = make(choices ? 'select' : lines ? 'textarea' : 'input', { id: 'connection-' + name });
      if (choices) field.append(...choices.map(([value, text]) => make('option', { value, textContent: text })));
      else {
        const saved = secret && item.saved?.includes(name);
        Object.assign(field, { placeholder: saved ? 'Saved. Leave empty to keep it.' : hint, spellcheck: false, autocomplete: 'off', maxLength: lines ? 8000 : secret ? 4000 : 500 });
        if (lines) field.rows = 2; else field.type = secret ? 'password' : 'text';
        if (number) field.inputMode = 'numeric';
      }
      if (!secret) field.value = item[name] ?? (choices ? choices[0][0] : start);
      places[more || server ? 'more' : 'main'].push(make('label', {}, label + ' ', field));
    }
    byId('connection-title').textContent = (item.id ? 'Edit ' : 'Add ') + (item.id ? '“' + item.name + '”' : { api: 'an API', files: 'a file server', mail: 'an email account' }[item.kind]);
    byId('connection-fields').replaceChildren(...places.main);
    byId('connection-more-fields').replaceChildren(...places.more);
    byId('connection-more-title').textContent = title === 'Email' ? 'Mail servers' : 'More settings';
    byId('connection-more').open = false;
    byId('connection-about').value = item.about ?? '';
    byId('connection-read-only').checked = !!item.readOnly;
    byId('connection-hint').textContent = { api: 'The key is sent only to this address.', files: '', mail: 'Many providers, such as Gmail, Yahoo, and iCloud, want an “app password” here. You make it in the security settings of your account. The servers are looked up by the part after the @.' }[item.kind];
    byId('connection-editor').hidden = false;
    byId('connection-add').hidden = true;
    note('');
    ready();
    showFields();
    input('name').focus();
  }

  function close() {
    // What was typed does not stay in the page.
    byId('connection-fields').replaceChildren();
    byId('connection-more-fields').replaceChildren();
    byId('connection-editor').hidden = true;
    byId('connection-add').hidden = false;
    editing = null;
    note('');
  }

  function ready() {
    anyway = false;
    byId('connection-save').textContent = 'Save';
  }

  function entered() {
    const secret = Object.fromEntries(KINDS[editing.kind].fields.filter(([, , { secret: is }]) => is).map(([name]) => [name, input(name).value]).filter(([, value]) => value));
    return { kind: editing.kind, ...(editing.id && { id: editing.id }), ...values(), about: byId('connection-about').value.trim(), readOnly: byId('connection-read-only').checked, secret };
  }

  // Finds the mail servers, so that an address and a password are enough.
  async function lookUp() {
    if (editing?.kind !== 'mail' || input('imapHost').value.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input('address').value.trim())) return;
    const mine = editing;
    note('Looking for the mail servers…');
    const found = await call('connections', { what: 'mail-servers', address: input('address').value.trim() });
    if (editing !== mine || input('imapHost').value.trim()) return;
    for (const [name, value] of Object.entries(found)) if (input(name)) input(name).value = value;
    byId('connection-more').open = !found.sure;
    note(found.sure ? '' : 'The mail servers are a guess. Compare them with what your provider says.');
  }

  // Asks about the key of a new file server, so that the login never goes to somebody in between.
  async function attempt(connection) {
    const result = await call('connections', { what: 'test', connection });
    if (!result.key) return result;
    const question = (result.changed ? 'The server shows a different key than before. Continue only if you know why, for example because it was set up anew.' : 'This is the key of the server. If its owner gave you one, compare them.') + '\n\n' + result.key + '\n\nTrust this server?';
    if (!window.confirm(question)) throw new Error('Nothing was sent to the server.');
    return { ...await call('connections', { what: 'test', connection, trusted: result.key }), trusted: result.key };
  }

  async function work(save) {
    if (busy || !editing) return;
    busy = true;
    for (const id of ['connection-save', 'connection-test']) byId(id).disabled = true;
    const mine = editing;
    try {
      await lookUp();
      const connection = entered();
      let result = {};
      if (!save || !anyway) {
        note('Trying it…');
        try { result = await attempt(connection); }
        catch (error) {
          if (editing !== mine) return;
          note(errorText(error));
          if (save) { anyway = true; byId('connection-save').textContent = 'Save anyway'; }
          return;
        }
      }
      if (editing !== mine) return;
      note(result.text ?? '');
      if (!save) return;
      items = await call('connections', { what: 'save', connection, ...(result.trusted && { trusted: result.trusted }) });
      close();
      renderList();
      note('“' + connection.name + '” is saved. ' + (result.text ?? ''));
    } catch (error) { note(errorText(error)); }
    finally { busy = false; for (const id of ['connection-save', 'connection-test']) byId(id).disabled = false; }
  }

  async function remove(item) {
    if (!window.confirm('Remove “' + item.name + '” and its saved login from WormDive?')) return;
    try {
      items = await call('connections', { what: 'remove', id: item.id });
      if (editing?.id === item.id) close();
      renderList();
    } catch (error) { note(errorText(error)); }
  }

  for (const button of document.querySelectorAll('[data-connect]')) button.prepend(icon(button.dataset.connect));
  for (const button of document.querySelectorAll('[data-connect]')) button.addEventListener('click', () => edit({ kind: button.dataset.connect }));
  const editor = byId('connection-editor');
  editor.addEventListener('input', () => { ready(); showFields(); });
  editor.addEventListener('change', ({ target }) => { if (target.id === 'connection-address') lookUp().catch((error) => note(errorText(error))); });
  editor.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.target.tagName !== 'INPUT') return;
    // Enter would save the other settings.
    event.preventDefault();
    work(true);
  });
  byId('connection-save').addEventListener('click', () => work(true));
  byId('connection-test').addEventListener('click', () => work(false));
  byId('connection-cancel').addEventListener('click', close);
  return { load: async () => { try { items = await call('connections', { what: 'list' }); renderList(); } catch (error) { note(errorText(error)); } } };
})();
