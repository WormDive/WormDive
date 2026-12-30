const net = require('node:net');
const path = require('node:path');
const fs = require('node:fs/promises');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { createInterface } = require('node:readline');
const { z } = require('zod');
const { desktopTools } = require('./protocol.cjs');

const home = process.env.WORMDIVE_HOME ?? path.join(process.env.LOCALAPPDATA, 'WormDive');
const address = path.join(home, 'connection.json');
const sessionRequest = z.strictObject({
  task: z.string().trim().min(1).max(1200),
  mode: z.enum(['guide', 'control']),
});
const finished = z.strictObject({ summary: z.string().trim().min(1).max(2400) });

async function startBridge(controller) {
  await fs.mkdir(home, { recursive: true });
  const pipe = '\\\\.\\pipe\\wormdive-' + randomBytes(20).toString('hex');
  const token = randomBytes(32).toString('hex');
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.setEncoding('utf8');
    socket.setTimeout(70_000);
    socket.on('timeout', () => {
      if (!session && requests.size === 0) socket.destroy();
    });
    socket.on('error', () => socket.destroy());
    let allowed = false;
    let session;
    const requests = new Map();
    const source = 'MCP client';
    const send = (body) => { if (!socket.destroyed) socket.write(JSON.stringify(body) + '\n'); };

    socket.once('close', () => {
      sockets.delete(socket);
      for (const request of requests.values()) request.abort();
      if (session && controller.session === session) controller.stop('MCP client disconnected');
    });

    createInterface({ input: socket }).on('line', (line) => {
      if (line.length > 1_000_000) return socket.destroy();
      let request;
      try { request = JSON.parse(line); } catch { return socket.destroy(); }
      if (!allowed) {
        const presented = request?.token;
        if (typeof presented !== 'string' || Buffer.byteLength(presented) !== token.length ||
            !timingSafeEqual(Buffer.from(token), Buffer.from(presented))) return socket.destroy();
        allowed = true;
        send({ ready: true });
        return;
      }
      const { id, name, args } = request ?? {};
      if (request?.cancel) return requests.get(request.cancel)?.abort();
      if (!Number.isSafeInteger(id) || requests.has(id) || requests.size > 12) return socket.destroy();
      const abort = new AbortController();
      requests.set(id, abort);
      Promise.resolve().then(async () => {
        if (name === 'begin_session') {
          const input = sessionRequest.parse(args);
          session = await controller.requestedSession(source, input.task, input.mode, abort.signal);
          session.steering = [];
          return { text: { approved: true, mode: session.mode } };
        }
        if (name === 'get_updates') {
          controller.require(session, abort.signal);
          const updates = session.steering.splice(0);
          return { text: { messages: updates } };
        }
        if (session?.steering?.length) throw new Error('Read the latest user instructions with get_updates before continuing.');
        if (name === 'finish_session') {
          controller.require(session, abort.signal);
          const { summary } = finished.parse(args);
          controller.message('model', summary);
          controller.end(session, 'Finished', true);
          return { text: { finished: true } };
        }
        if (!Object.hasOwn(desktopTools, name)) throw new Error('Unknown WormDive tool.');
        return controller.runTool(session, name, args, abort.signal);
      }).then((result) => send({ id, result }), (error) => send({ id, error: error.message }))
        .finally(() => requests.delete(id));
    });
  });
  await new Promise((resolve, reject) => server.listen(pipe, resolve).once('error', reject));
  try {
    await fs.writeFile(address, JSON.stringify({ pipe, token }), { mode: 0o600 });
  } catch (error) {
    server.close();
    throw error;
  }
  return async () => {
    for (const socket of sockets) socket.destroy();
    server.close();
    await fs.rm(address, { force: true });
  };
}

class PipeClient {
  constructor() {
    this.pending = new Map();
    this.nextId = 0;
  }

  async connect() {
    if (this.connection) return this.connection;
    this.connection = (async () => {
      let descriptor;
      try { descriptor = JSON.parse(await fs.readFile(address, 'utf8')); }
      catch { throw new Error('Open the WormDive desktop app first.'); }
      if (!/^\\\\\.\\pipe\\wormdive-[a-f0-9]{40}$/.test(descriptor.pipe ?? ''))
        throw new Error('Invalid WormDive connection data.');
      const socket = net.createConnection(descriptor.pipe);
      this.socket = socket;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => socket.destroy(new Error('WormDive connection timed out.')), 4000);
        socket.setEncoding('utf8');
        socket.once('connect', () => socket.write(JSON.stringify({ token: descriptor.token }) + '\n'));
        socket.on('error', (error) => reject(error));
        socket.once('close', () => {
          clearTimeout(timer);
          if (this.socket === socket) {
            this.connection = null;
            this.socket = null;
          }
          const error = new Error('WormDive disconnected. Open the desktop app and start a new session.');
          reject(error);
          for (const pending of this.pending.values()) pending.reject(error);
          this.pending.clear();
        });
        createInterface({ input: socket }).on('line', (line) => {
          let message;
          try { message = JSON.parse(line); } catch { return socket.destroy(); }
          if (message.ready) {
            clearTimeout(timer);
            resolve(socket);
            return;
          }
          const waiting = this.pending.get(message.id);
          if (!waiting) return;
          this.pending.delete(message.id);
          if (message.error) waiting.reject(new Error(message.error));
          else waiting.resolve(message.result);
        });
      });
    })();
    try { return await this.connection; }
    catch (error) { this.connection = null; throw error; }
  }

  async call(name, args, signal) {
    const socket = await this.connect();
    signal?.throwIfAborted();
    const id = ++this.nextId;
    let cancel;
    let timeout;
    try {
      return await new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        cancel = () => {
          this.pending.delete(id);
          if (!socket.destroyed) socket.write(JSON.stringify({ cancel: id }) + '\n');
          reject(new Error('WormDive request cancelled or expired.'));
        };
        signal?.addEventListener('abort', cancel, { once: true });
        // A large picture and a long command take minutes. What repeats goes on until it is done or stopped.
        const endless = args?.repeat || ['react', 'play'].includes(name) && !(args?.seconds <= 60);
        if (!endless) timeout = setTimeout(cancel, name === 'draw_picture' || name === 'run_command' ? 11 * 60_000 : 125_000);
        socket.write(JSON.stringify({ id, name, args }) + '\n');
      });
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
    }
  }

  close() { this.socket?.destroy(); }
}

module.exports = { startBridge, PipeClient, home, sessionRequest, finished };

