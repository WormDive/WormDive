// Small stand-ins for the servers that people connect to. They keep everything in memory and listen only on this PC.
const { once } = require('node:events');
const net = require('node:net');
const path = require('node:path').posix;

const listen = async (server) => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return server.address().port; };

// files: path to contents. A folder has null.
const inside = (files, folder) => Object.keys(files).filter((file) => file !== folder && path.dirname(file) === folder);

async function sftpServer({ files, password = 'secret-pass-1' }) {
  const { Server, utils } = require('ssh2'), { STATUS_CODE: S } = utils.sftp, seen = { logins: 0 };
  const attrs = (value) => ({ mode: value === null ? 0o40755 : 0o100644, uid: 0, gid: 0, size: value?.length ?? 0, atime: 1.7e9, mtime: 1.7e9 });
  const server = new Server({ hostKeys: [utils.generateKeyPairSync('ed25519').private] }, (client) => {
    client.on('error', () => {}).on('authentication', (context) => {
      if (context.method === 'none') return context.reject(['password']);
      seen.logins++;
      if (context.method === 'password' && context.password === password) context.accept(); else context.reject(['password']);
    }).on('session', (accept) => accept().on('sftp', (open) => {
      const sftp = open(), handles = [];
      const handle = (id, value) => { const made = Buffer.alloc(4); made.writeUInt32BE(handles.push(value) - 1); sftp.handle(id, made); }, of = (made) => handles[made.readUInt32BE()];
      const stat = (id, file) => file in files ? sftp.attrs(id, attrs(files[file])) : sftp.status(id, S.NO_SUCH_FILE);
      sftp.on('REALPATH', (id, file) => sftp.name(id, [{ filename: path.resolve('/home', file), longname: '', attrs: {} }]))
        .on('STAT', stat).on('LSTAT', stat).on('FSTAT', (id, made) => stat(id, of(made).file))
        .on('OPENDIR', (id, file) => files[file] === null ? handle(id, { file }) : sftp.status(id, S.NO_SUCH_FILE))
        .on('READDIR', (id, made) => { const at = of(made); if (at.done) return sftp.status(id, S.EOF); at.done = true; sftp.name(id, inside(files, at.file).map((file) => ({ filename: path.basename(file), longname: '', attrs: attrs(files[file]) }))); })
        .on('OPEN', (id, file, flags) => { const writes = flags & utils.sftp.OPEN_MODE.WRITE; if (!writes && !files[file]) return sftp.status(id, S.NO_SUCH_FILE); if (writes) files[file] = Buffer.alloc(0); handle(id, { file }); })
        .on('READ', (id, made, from, size) => { const data = files[of(made).file]; if (from >= data.length) sftp.status(id, S.EOF); else sftp.data(id, data.subarray(from, from + size)); })
        .on('WRITE', (id, made, from, data) => { const { file } = of(made); files[file] = Buffer.concat([files[file].subarray(0, from), data]); sftp.status(id, S.OK); })
        .on('FSETSTAT', (id) => sftp.status(id, S.OK)).on('CLOSE', (id) => sftp.status(id, S.OK))
        .on('MKDIR', (id, file) => { files[file] = null; sftp.status(id, S.OK); })
        .on('RENAME', (id, from, to) => { files[to] = files[from]; delete files[from]; sftp.status(id, S.OK); })
        .on('REMOVE', (id, file) => { delete files[file]; sftp.status(id, S.OK); })
        .on('RMDIR', (id, file) => { if (inside(files, file).length) return sftp.status(id, S.FAILURE, 'Not empty'); delete files[file]; sftp.status(id, S.OK); });
    }));
  });
  return { port: await listen(server), seen, close: () => server.close() };
}

async function ftpServer({ files, password = 'secret-pass-1' }) {
  const open = new Set(), server = net.createServer((socket) => {
    open.add(socket);
    let folder = '/home', passive, waiting, renamed;
    const say = (text) => socket.write(text + '\r\n'), at = (file) => path.resolve(folder, file);
    const transfer = async (work) => { const data = await waiting; say('150 Here it comes'); await work(data); say('226 Done'); };
    socket.on('error', () => {}).setEncoding('utf8').on('data', async (text) => {
      for (const line of text.split('\r\n').filter(Boolean)) {
        const [, verb, rest] = /^(\S+)\s?(.*)$/.exec(line), file = at(rest);
        if (verb === 'USER') say('331 Password'); else if (verb === 'PASS') say(rest === password ? '230 Welcome' : '530 No');
        else if (verb === 'PWD') say('257 "' + folder + '"'); else if (['TYPE', 'STRU', 'OPTS'].includes(verb)) say('200 Fine');
        else if (verb === 'EPSV' || verb === 'PASV') {
          passive?.close();
          passive = net.createServer();
          const mine = passive;
          waiting = once(mine, 'connection').then(([data]) => { mine.close(); return data.on('error', () => {}); });
          const port = await listen(passive);
          say(verb === 'EPSV' ? '229 Extended (|||' + port + '|)' : '227 Passive (127,0,0,1,' + (port >> 8) + ',' + (port & 255) + ')');
        } else if (verb === 'LIST') {
          const where = at(rest.replace(/^-a\s*/, ''));
          if (files[where] !== null) say('550 No such folder');
          else await transfer((data) => new Promise((done) => data.end(inside(files, where).map((one) => (files[one] === null ? 'd' : '-') + 'rw-r--r-- 1 me me ' + (files[one]?.length ?? 0) + ' Jan 01 2025 ' + path.basename(one) + '\r\n').join(''), done)));
        } else if (verb === 'RETR') { if (files[file]) await transfer((data) => new Promise((done) => data.end(files[file], done))); else say('550 Not there'); }
        else if (verb === 'STOR') await transfer(async (data) => { const parts = []; for await (const part of data) parts.push(part); files[file] = Buffer.concat(parts); });
        else if (verb === 'MKD') { files[file] = null; say('257 Made'); } else if (verb === 'DELE') { delete files[file]; say('250 Gone'); }
        else if (verb === 'RMD') { if (inside(files, file).length) say('550 Not empty'); else { delete files[file]; say('250 Gone'); } }
        else if (verb === 'RNFR') { renamed = file; say('350 Go on'); } else if (verb === 'RNTO') { files[file] = files[renamed]; delete files[renamed]; say('250 Moved'); }
        else say('502 Not here');
      }
    });
    say('220 Hello');
  });
  return { port: await listen(server), close: () => { for (const socket of open) socket.destroy(); server.close(); } };
}

// boxes: name to { use, messages: [{ uid, flags, raw }] }
async function imapServer({ boxes, password = 'secret-pass-1' }) {
  const open = new Set(), server = net.createServer((socket) => {
    open.add(socket);
    let box, buffer = Buffer.alloc(0), literal = null, chosen;
    const say = (text) => socket.write(text + '\r\n'), quote = (text) => '"' + text.replace(/["\\]/g, '\\$&') + '"';
    const header = (raw, name) => new RegExp('^' + name + ': *(.*)$', 'im').exec(raw.split('\r\n\r\n')[0])?.[1] ?? '';
    const who = (text) => { const [, name, user, host] = /^(?:"?([^"<]*?)"?\s*<)?([^@<\s]+)@([^>\s]+)>?$/.exec(text.trim()) ?? []; return user ? '((' + (name ? quote(name) : 'NIL') + ' NIL ' + quote(user) + ' ' + quote(host) + '))' : 'NIL'; };
    const envelope = (raw) => '(' + [quote(header(raw, 'Date')), quote(header(raw, 'Subject')), ...['From', 'From', 'From', 'To'].map((name) => who(header(raw, name))), 'NIL', 'NIL', 'NIL', quote(header(raw, 'Message-ID'))].join(' ') + ')';
    const picked = (set) => boxes[box].messages.filter(({ uid }) => set.split(',').some((part) => { const [from, to = from] = part.split(':'); return uid >= Number(from) && (to === '*' || uid <= Number(to)); }));
    const act = (line, data) => {
      const [, tag, verb, rest = ''] = /^(\S+) (?:UID )?(\S+) ?(.*)$/i.exec(line), names = [...rest.matchAll(/"([^"]*)"|(\S+)/g)].map(([, one, other]) => one ?? other), done = (text = 'Done') => say(tag + ' OK ' + text);
      switch (verb.toUpperCase()) {
        case 'CAPABILITY': say('* CAPABILITY IMAP4rev1 MOVE SPECIAL-USE UIDPLUS'); return done();
        case 'LOGIN': return names[1] === password ? done() : say(tag + ' NO [AUTHENTICATIONFAILED] Wrong');
        case 'LIST': case 'LSUB': if (!names[1]) { say('* LIST (\\Noselect) "/" ""'); return done(); } for (const [name, { use }] of Object.entries(boxes)) say('* ' + verb + ' (\\HasNoChildren' + (use ? ' ' + use : '') + ') "/" ' + quote(name)); return done();
        case 'STATUS': say('* STATUS ' + quote(names[0]) + ' (UNSEEN ' + boxes[names[0]].messages.filter(({ flags }) => !flags.includes('\\Seen')).length + ')'); return done();
        case 'SELECT': case 'EXAMINE': box = names[0]; say('* ' + boxes[box].messages.length + ' EXISTS'); say('* FLAGS (\\Seen \\Flagged)'); say('* OK [UIDVALIDITY 1] ok'); say('* OK [UIDNEXT 1000] ok'); return done('[READ-WRITE] Ready');
        case 'SEARCH': {
          let found = boxes[box].messages;
          if (/UNSEEN/i.test(rest)) found = found.filter(({ flags }) => !flags.includes('\\Seen'));
          for (const [, name, one, other] of rest.matchAll(/(FROM|SUBJECT|TEXT|MESSAGE-ID)"? (?:"([^"]*)"|(\S+))/gi)) found = found.filter(({ raw }) => (name.toUpperCase() === 'TEXT' ? raw : header(raw, name)).toLowerCase().includes((one ?? other).toLowerCase()));
          say('* SEARCH ' + found.map(({ uid }) => uid).join(' ')); return done();
        }
        case 'FETCH': for (const { uid, flags, raw } of picked(names[0])) { const parts = ['UID ' + uid, 'FLAGS (' + flags.join(' ') + ')', ...(/ENVELOPE/i.test(rest) ? ['ENVELOPE ' + envelope(raw)] : []), ...(/BODY/i.test(rest) ? ['BODY[] {' + Buffer.byteLength(raw) + '}\r\n' + raw] : [])]; say('* ' + (boxes[box].messages.findIndex((one) => one.uid === uid) + 1) + ' FETCH (' + parts.join(' ') + ')'); } return done();
        case 'STORE': for (const message of picked(names[0])) { const flag = /\((.*?)\)/.exec(rest)[1]; message.flags = message.flags.filter((one) => one !== flag); if (rest.includes('+FLAGS')) message.flags.push(flag); } return done();
        case 'MOVE': { const gone = picked(names[0]); boxes[box].messages = boxes[box].messages.filter((one) => !gone.includes(one)); boxes[names[1]].messages.push(...gone); say('* OK [COPYUID 1 ' + names[0] + ' 1] ok'); return done(); }
        case 'APPEND': boxes[names[0]].messages.push({ uid: 500 + boxes[names[0]].messages.length, flags: /\((.*?)\)/.exec(rest)?.[1].split(' ') ?? [], raw: data.toString() }); return done('[APPENDUID 1 500] Done');
        case 'LOGOUT': say('* BYE'); done(); return socket.end();
        default: return done();
      }
    };
    socket.on('error', () => {}).on('data', (part) => {
      buffer = Buffer.concat([buffer, part]);
      while (buffer.length) {
        if (literal !== null) { if (buffer.length < literal + 2) return; const data = buffer.subarray(0, literal); buffer = buffer.subarray(literal + 2); literal = null; act(chosen, data); continue; }
        const end = buffer.indexOf('\r\n');
        if (end < 0) return;
        const line = buffer.subarray(0, end).toString();
        buffer = buffer.subarray(end + 2);
        const size = /\{(\d+)\}$/.exec(line);
        if (size) { literal = Number(size[1]); chosen = line; say('+ go on'); } else act(line);
      }
    });
    say('* OK Hello');
  });
  return { port: await listen(server), close: () => { for (const socket of open) socket.destroy(); server.close(); } };
}

async function smtpServer({ sent, password = 'secret-pass-1' }) {
  const { SMTPServer } = require('smtp-server');
  const server = new SMTPServer({
    disabledCommands: ['STARTTLS'], allowInsecureAuth: true, logger: false,
    onAuth: (auth, _session, done) => auth.password === password ? done(null, { user: auth.username }) : done(new Error('Wrong')),
    async onData(stream, session, done) { const parts = []; for await (const part of stream) parts.push(part); sent.push({ to: session.envelope.rcptTo.map(({ address }) => address), raw: Buffer.concat(parts).toString() }); done(); },
  });
  server.on('error', () => {});
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.server.address().port, close: () => server.close() };
}

module.exports = { listen, sftpServer, ftpServer, imapServer, smtpServer };
