// Long work in parts. The AI needs a while to write a large picture or a long text, and nothing would happen until it is done.
// So it sends a small first part with more. That part is carried out while the AI already writes the next one.
const PARTS = new Set(['run_plan', 'draw_picture']);
const NEXT = 'This part is being carried out now. Send the next part at once, without looking first. The last part goes without more, and its result shows how everything came out.';

const read = (text) => { try { return JSON.parse(text); } catch { return {}; } };
const failed = (result) => { const { performed, stopped, declined } = read(result.text); return !!(result.error || performed === false || stopped || declined); };

class Ahead {
  // run(name, read, feed): carries out one call and gives its result. again(frame): a new frame of the same window.
  // front(): the window in front. done(name, ms): a part is finished.
  constructor({ run, again, front, frame, done = () => {} }) {
    Object.assign(this, { run, again, front, frame, done, open: 0, notes: [], last: null });
    this.tail = this.before = Promise.resolve(null);
  }

  // Whether something is still being carried out.
  get busy() { return this.open > 0; }

  // Waits for all parts. Gives the result of the one that failed, if any. What was sent after it was left out.
  async rest() {
    const { tail } = this, bad = await tail;
    if (bad && this.tail === tail) this.tail = this.before = Promise.resolve(null);
    if (bad) this.last = null;
    return bad;
  }

  async call(name, get, feed) {
    let args;
    // What cannot be read is reported by run.
    if (!feed) try {
      args = get();
      // Tools that wait behind more_tools work the same way.
      if (name === 'more_tools' && PARTS.has(args.tool) && args.input) {
        const { tool, input } = args;
        args = typeof input === 'string' ? JSON.parse(input) : input;
        name = tool;
      }
    } catch {}
    if (feed || !PARTS.has(name) || !args?.more) {
      const bad = await this.rest();
      if (bad) return this.refused(bad);
      const work = this.part(name, args ? () => args : get, feed);
      // A plan that is still being written says at its end whether more follows.
      const whole = feed && await Promise.race([feed.whole, work.then(() => null, () => null)]);
      if (whole?.more) return this.follow(() => work);
      const result = await work;
      this.last = null;
      return this.noted(result);
    }
    return this.follow(() => this.part(name, () => args));
  }

  // One part is carried out and one may wait. The AI does not get further ahead than that.
  async follow(work) {
    const { tail, before } = this;
    this.open++;
    this.before = tail;
    this.tail = (async () => {
      const bad = await tail;
      if (bad) { this.open--; return bad; }
      const began = Date.now(), result = await work();
      this.open--;
      this.done(Date.now() - began, result);
      if (failed(result)) return result;
      const { warning, note } = read(result.text);
      this.notes.push(...[warning, note].filter(Boolean));
      return null;
    })();
    // Whoever waits for it gets the error. Until then it must not count as unhandled.
    this.tail.catch(() => {});
    if (await before) return this.refused(await this.rest());
    return this.noted({ text: JSON.stringify({ started: true, next: NEXT }), part: true });
  }

  // Each part goes on in the window of the one before.
  async part(name, get, feed) {
    const { last } = this;
    let canvas = last?.canvas ?? null;
    const args = async () => {
      const args = get();
      if (name === 'draw_picture') {
        if (canvas) return { ...args, frameId: await this.again(canvas) };
        canvas = this.frame();
      }
      const [step] = name === 'run_plan' && args?.steps || [];
      // Keys without a target go to whatever is in front.
      if (last?.front && ['type', 'press'].includes(step?.do) && !step.target && await this.front() !== last.front)
        throw new Error('Another window came to the front after the part before, so nothing of this part was done.');
      return args;
    };
    const result = await this.run(name, args, feed);
    this.last = { canvas, front: PARTS.has(name) ? await this.front() : null };
    return result;
  }

  refused(bad) {
    const { error, ...rest } = read(bad.text);
    return { ...bad, error: true, text: JSON.stringify({ error: 'A part you sent before did not finish, so this call and every part after that one were not carried out. ' + (error ?? ''), ...rest }) };
  }

  // What was odd about earlier parts goes along with the next result.
  noted(result) {
    if (!this.notes.length) return result;
    const { reply, ...rest } = result;
    return { ...rest, text: JSON.stringify({ ...read(result.text), earlier: this.notes.splice(0) }) };
  }
}

module.exports = { Ahead, PARTS };
