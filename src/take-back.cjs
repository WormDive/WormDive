const { controlRisk } = require('./risk.cjs');

// What each of the last tasks changed, with the exact way back for each thing. “Undo that” then takes a whole task back, over all its apps.
// Only what is still as WormDive left it is changed. What cannot be taken back is said, and never guessed at. All of it is kept in memory only.
const MOST = 10, SOON = 10 * 60_000;
const quote = (text) => '“' + String(text).slice(0, 60) + '”';
const plain = (text) => text.replace(/\r\n?/g, '\n').trimEnd();
const count = (text, part) => part ? text.split(part).length - 1 : 0;
const WINDOWS = new Set(['window', 'open_app', 'open_site', 'search_web']);
const SWITCHES = new Set(['checkbox', 'switch', 'toggle']);
// These change something on the PC or outside it, and there is no way back from here.
const LASTING = new Set(['empty', 'end program', 'priority', 'service', 'install', 'uninstall', 'update', 'cancel prints', 'print', 'default app', 'default printer', 'startup', 'power', 'power plan', 'display', 'join wifi', 'leave wifi', 'clear clipboard', 'clear dns', 'app sound', 'input']);

class TakeBack {
  constructor({ native, now = Date.now }) { Object.assign(this, { native, now, tasks: [] }); }

  of(session) {
    let task = this.tasks.find((one) => one.session === session);
    if (!task) {
      task = { session, items: [], over: false, at: this.now() };
      this.tasks = [...this.tasks, task].slice(-MOST);
    }
    return task;
  }

  // what: what was done. undo({ session, plan, signal }): takes it back and says so, or throws the reason why not. Without undo, it stays.
  note(session, item) { if (!session.takingBack) { const task = this.of(session); task.items.push(item); task.at = this.now(); } }

  // The task has ended. What can only be known now is noted, such as the name of a page that has loaded.
  finish(session) {
    const task = this.tasks.find((one) => one.session === session);
    if (!task) return;
    task.over = true;
    task.at = this.now();
    for (const { settle } of task.items) settle?.().catch(() => {});
  }

  last(session) { return this.tasks.filter((task) => task.over && task.session !== session && task.items.length).at(-1) ?? null; }

  // whole: the user named the whole task, so it does not matter how long ago it was.
  // When the user did something themselves since, plain words such as “undo that” are about that. What only sent the request does not count.
  async ready(session, whole) {
    const task = this.last(session);
    if (!task || this.tasks.some((one) => one.session === session && one.items.length)) return false;
    if (whole) return true;
    if (this.now() - task.at > SOON || /\b(?:I|my)\b/i.test(session.request ?? '') && !/\byou/i.test(session.request)) return false;
    return this.now() - await this.native.request('idle', { firm: true }).catch(() => 0) < task.at + 1000;
  }

  // Each input that was really sent. Typing has a way back, and so has nothing else that is only known by its place.
  input(session, { app, foreground, process }, { type, text, control, keys }) {
    if (session.takingBack || !['click', 'type', 'press', 'drag', 'draw'].includes(type)) return;
    const risk = type === 'click' ? controlRisk(control) : null;
    if (risk) return this.note(session, { what: 'pressed ' + quote(risk.name) });
    if (type !== 'type' || !text?.trim()) return this.note(session, { hand: true, app: app || 'the app', window: foreground, what: type === 'press' ? 'pressed ' + keys?.join('+') : type });
    const item = { what: 'typed ' + quote(text), window: foreground, text: plain(text), before: session.replacing };
    delete session.replacing;
    const window = { handle: foreground, process }, written = () => this.native.request('written').catch(() => null);
    item.settle = async () => {
      // Its field can only be read while it is in front.
      const open = (await this.native.request('findWindows', { query: '' })).find(({ handle }) => handle === foreground), text = open?.focused ? await written() : null;
      if (typeof text === 'string' && count(plain(text), item.text)) item.after = plain(text);
    };
    item.undo = async ({ session, plan, signal }) => {
      await plan.controller.focusWindow(session, window, signal).catch((error) => { plan.controller.require(session, signal); throw error; });
      const frame = await plan.ready(session), read = async () => { const text = await written(); return typeof text === 'string' ? plain(text) : null; };
      let now = await read();
      if (now === null) throw new Error('the app does not say what is in its field');
      if (!count(now, item.text)) throw new Error('the text is not there any more');
      if (item.after !== undefined && now !== item.after) throw new Error('the text was changed since');
      const at = now.lastIndexOf(item.text), wanted = typeof item.before === 'string' ? plain(item.before) : plain(now.slice(0, at) + now.slice(at + item.text.length));
      // Some apps take typing back in one piece, and others word by word.
      for (let i = 0, still = 0; now !== wanted && i < 60 && still < 2; i++) {
        await plan.press(session, frame, { type: 'press', keys: ['ControlKey', 'Z'] }, signal, 60);
        const next = await read();
        still = next === now ? still + 1 : 0;
        // It went too far, so the last one is done again.
        if (typeof item.before !== 'string' && next !== null && next.length < wanted.length) { await plan.press(session, frame, { type: 'press', keys: ['ControlKey', 'Y'] }, signal, 60); now = await read(); break; }
        now = next;
      }
      if (now !== wanted) throw new Error(now !== null && count(now, item.text) ? 'the app did not undo it' : 'the app undid only a part of it');
      return 'removed what I typed';
    };
    return this.note(session, item);
  }

  // Called before a step. Gives what has to be called after it, with what it said.
  async before(session, step, plan) {
    if (session.takingBack || session.mode === 'guide') return null;
    const had = this.tasks.find((one) => one.session === session)?.items.length ?? 0;
    // The clicks that a step needed are not told apart from the step.
    const instead = (item) => { const task = this.of(session); task.items = [...task.items.slice(0, had), ...task.items.slice(had).filter(({ hand }) => !hand)]; this.note(session, item); };
    if (WINDOWS.has(step.do)) {
      const look = async () => {
        const [all, front] = await Promise.all([plan.allWindows(), plan.state()]);
        return { all, front, places: await this.native.request('places', { windows: all.map(({ handle }) => handle) }) };
      };
      const was = await look().catch(() => null);
      return was && (async (done) => { const now = await look().catch(() => null); if (now) for (const item of this.windows(step, done, was, now)) instead(item); });
    }
    if (step.do === 'pc' || step.do === 'press' && step.keys?.every((key) => /^Volume(?:Up|Down|Mute)$/.test(key))) {
      const way = await this.pc(step.do === 'pc' ? step : { target: 'volume', amount: 0 }, plan).catch(() => null);
      return way && (async (done) => { const item = await way(done); if (item) instead({ what: done, ...item }); });
    }
    plan.was = null;
    return async (done) => {
      const was = plan.was, window = plan.work?.handle;
      plan.was = null;
      if (step.do === 'send') return instead({ what: 'sent ' + quote(step.text ?? 'a message') });
      const again = (next, said) => instead({ what: done, undo: async ({ session, plan, signal }) => {
        const open = (await plan.allWindows()).find(({ handle }) => handle === window);
        if (!open) throw new Error('its window is closed');
        await plan.controller.focusWindow(session, open, signal);
        await plan.step(session, { ...next, sure: true }, signal);
        return said;
      } });
      if (step.do === 'turn' && done.startsWith('turned ')) { const back = /^on$/i.test(step.text) ? 'off' : 'on'; return again({ do: 'turn', target: step.target, text: back }, 'turned ' + quote(step.target) + ' ' + back + ' again'); }
      if (step.do === 'click' && was?.name && typeof was.on === 'boolean' && SWITCHES.has(was.kind) && !step.button) { const back = was.on ? 'on' : 'off'; return again({ do: 'turn', target: was.name, text: back }, 'turned ' + quote(was.name) + ' ' + back + ' again'); }
      if (step.do === 'set' && typeof was === 'number') return again({ do: 'set', target: step.target, amount: Math.round(was) }, 'set ' + quote(step.target) + ' back to ' + Math.round(was) + '%');
      if (step.do === 'choose' && typeof was === 'string' && was) return again({ do: 'choose', target: step.target, text: was }, 'chose ' + quote(was) + ' in ' + quote(step.target) + ' again');
    };
  }

  windows(step, done, was, now) {
    const items = [], before = new Map(was.all.map((window) => [window.handle, window])), after = new Map(now.all.map((window) => [window.handle, window]));
    const name = (window) => window.app || window.title;
    for (const window of now.all) if (!before.has(window.handle) && !before.has(window.owner)) items.push({ what: 'opened ' + name(window), opens: window.handle, undo: async ({ session, plan, signal }) => {
      const all = await plan.allWindows(), open = all.find(({ handle, process }) => handle === window.handle && process === window.process);
      if (!open) return null;
      return await plan.close(session, open, all, undefined, signal) && 'closed ' + name(window);
    } });
    if (!items.length && ['open_site', 'search_web'].includes(step.do) && now.front.foreground !== '0' && !now.front.own) {
      const page = { handle: now.front.foreground, process: now.front.process, title: now.front.title };
      items.push({ what: done, settle: async () => { page.title = (await this.native.request('findWindows', { query: '' })).find(({ handle }) => handle === page.handle)?.title ?? page.title; }, undo: async ({ session, plan, signal }) => {
        const open = (await plan.allWindows()).find(({ handle }) => handle === page.handle);
        if (!open) return null;
        // The tab in front may be another one by now, and that is not WormDive's to close.
        if (open.title !== page.title) throw new Error('another page is in front in that window now');
        await plan.controller.focusWindow(session, open, signal);
        await plan.press(session, await plan.ready(session), { type: 'press', keys: ['ControlKey', 'W'] }, signal, 200);
        return 'closed the page';
      } });
    }
    for (const window of was.all) if (!after.has(window.handle) && !window.owner && step.do === 'window') items.push({ what: 'closed ' + name(window), undo: async ({ session, plan, signal }) => {
      await plan.step(session, { do: 'open_app', target: window.app || window.title, new: true }, signal);
      return 'opened ' + name(window) + ' again, but not what was open in it';
    } });
    for (const [handle, place] of Object.entries(was.places)) {
      const next = now.places[handle];
      if (!next || next === place || !after.has(handle)) continue;
      items.push({ what: 'moved ' + name(after.get(handle)), undo: async ({ session }) => {
        const here = (await this.native.request('places', { windows: [handle] }))[handle];
        if (!here) return null;
        if (here !== next) throw new Error('it was moved since');
        await this.native.request('places', { window: handle, place, generation: session.generation });
        return 'put ' + name(after.get(handle)) + ' back where it was';
      } });
    }
    const front = before.get(was.front.foreground);
    if (!items.length && front && now.front.foreground !== front.handle && after.has(front.handle)) items.push({ what: done, undo: async ({ session, plan, signal }) => {
      if (!(await plan.allWindows()).some(({ handle }) => handle === front.handle)) return null;
      await plan.controller.focusWindow(session, front, signal);
      return 'went back to ' + name(front);
    } });
    return items;
  }

  // The state before, for what the PC itself keeps
  async pc(step, plan) {
    const { target } = step, { pc } = plan, ask = (fields) => this.native.request('machine', fields);
    const level = (what, read, write, said) => read().then((was) => was === null || was === undefined ? null : async () => {
      const made = await read();
      return JSON.stringify(made) === JSON.stringify(was) ? null : { what, undo: async () => {
        if (JSON.stringify(await read()) !== JSON.stringify(made)) throw new Error('it was changed since');
        await write(was);
        return said(was);
      } };
    });
    const sound = (microphone) => async () => { const now = await ask({ act: 'volume', ...(microphone && { microphone }) }); return now && { level: now.level, muted: now.muted }; };
    switch (target) {
      case 'volume': case 'mute':
        if (target === 'volume' && step.amount === undefined) return null;
        return level('changed the volume', sound(false), (was) => ask({ act: 'volume', to: was.level, mute: was.muted }), (was) => 'set the volume back to ' + was.level + '%' + (was.muted ? ', muted' : ''));
      case 'microphone': return level('changed the microphone', sound(true), (was) => ask({ act: 'volume', microphone: true, mute: was.muted }), (was) => 'turned the microphone ' + (was.muted ? 'off' : 'on') + ' again');
      case 'brightness': return level('changed the brightness', async () => (await ask({ act: 'brightness', by: 0 })).level, (was) => ask({ act: 'brightness', to: was }), (was) => 'set the brightness back to ' + was + '%');
      case 'dark mode': case 'light mode': return level('changed the colors of Windows', async () => (await ask({ act: 'theme' })).light, (was) => ask({ act: 'theme', light: was }), (was) => 'turned ' + (was ? 'light' : 'dark') + ' mode on again');
      case 'speakers': {
        const current = async () => (await ask({ act: 'outputs' })).find(({ current }) => current) ?? null, was = await current();
        return was && level('changed where the sound comes from', async () => (await current())?.id, (id) => ask({ act: 'output', output: id }), () => 'sent the sound to ' + was.name + ' again');
      }
      case 'wifi': case 'bluetooth': return async () => {
        const was = pc.radioWas;
        if (!was || was.which !== target || was.state === was.now) return null;
        return { undo: async () => { await pc.radio(target, was.state); return 'turned ' + (target === 'wifi' ? 'Wi-Fi' : 'Bluetooth') + ' ' + was.state.toLowerCase() + ' again'; } };
      };
      case 'remind': {
        const had = new Set(pc.reminders.items.map(({ id }) => id));
        return async (done) => { const made = pc.reminders.items.find(({ id }) => !had.has(id)); return made && { what: done, undo: async () => pc.reminders.drop(made.id) ? 'canceled the ' + made.kind : null }; };
      }
      case 'files': {
        const had = pc.files.last;
        return async () => {
          const made = pc.files.last;
          return made && made !== had && made.length ? { what: 'changed files', undo: async () => { const said = await pc.files.back(made); if (!/^Put/.test(said)) throw new Error('the files were changed since'); return said.slice(0, 1).toLowerCase() + said.slice(1).replace(/\.$/, ''); } } : null;
        };
      }
      default: return LASTING.has(target) ? async () => ({}) : null;
    }
  }

  // Takes back the last task, newest change first. Null when there is nothing with a way back, and the undo of the app itself is the better one.
  async back(session, plan, signal) {
    const task = this.last(session), done = [], left = [], closed = new Set();
    if (!task.items.some(({ hand }) => !hand)) { this.tasks = this.tasks.filter((one) => one !== task); return null; }
    session.takingBack = true;
    try {
      while (task.items.length) {
        const item = task.items.at(-1);
        signal?.throwIfAborted();
        // What was typed or switched in a window that this task opened goes with the window. An app with unsaved work still asks.
        const own = item.window && task.items.find(({ opens }) => opens === item.window);
        if (item.hand) { if (!own) left.push({ app: item.app }); }
        else if (!item.undo) left.push({ what: item.what });
        else try {
          const said = await item.undo({ session, plan, signal });
          if (said) done.push(said);
          if (item.opens) closed.add(item.opens);
        } catch (error) {
          plan.controller.require(session, signal);
          // A question of an app, or a no of the user, ends it here. The rest can still be taken back.
          if (error.question || error.declined) throw error;
          if (!own) left.push({ what: item.what, why: error.message.replace(/\.$/, '') });
        }
        task.items.pop();
      }
    } finally {
      session.takingBack = false;
      if (!task.items.length) this.tasks = this.tasks.filter((one) => one !== task);
    }
    const apps = [...new Set(left.filter(({ app }) => app).map(({ app }) => app))], stays = left.filter(({ what }) => what);
    const said = [...new Set(done)], list = (parts) => parts.length < 2 ? parts.join('') : parts.slice(0, -1).join(', ') + ' and ' + parts.at(-1);
    const rest = [...stays.map(({ what, why }) => what.replace(/\.$/, '') + (why ? ' (' + why + ')' : '')), ...(apps.length ? ['what I clicked in ' + list(apps)] : [])];
    return (said.length ? list(said) : 'could not take anything back') + (rest.length ? '. This stays: ' + rest.join('; ') : '');
  }
}

module.exports = { TakeBack };
