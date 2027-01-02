const { z } = require('zod');
const { Live, LiveWork, Meter, PRICES, Spending, WHY, adapters, dollars, roughly } = require('./live.cjs');
const { heardOver, withoutNods } = require('./echo.cjs');
const { parseAnswer, parseSignal, parseWake } = require('./wake-phrase.cjs');
const { stopsPlay } = require('./play-words.cjs');

const DEFAULTS = { on: false, with: 'openai', model: '', limit: 1 };
// From the settings window.
const LiveRequest = z.discriminatedUnion('what', [
  z.strictObject({ what: z.literal('view') }), z.strictObject({ what: z.literal('stop') }),
  z.strictObject({ what: z.literal('set'), on: z.boolean().optional(), with: z.enum(Object.keys(adapters)).optional(), model: z.string().trim().max(100).regex(/^[\w.:-]*$/, 'Enter the exact model ID.').optional(), limit: z.number().min(0.05).max(1000).optional() }),
]);

// Live talk in the app: who it talks with, what it may cost, what the microphone gives it, and what comes after it.
// The microphone is the one of hands-free. Live talk never opens it.
class LiveTalk {
  // settings, save: its part of the preferences. key: the saved API key of a company, or ''. controller, extraFor, mode: for its tools.
  // capture(known): a picture of the screen, without data when it is the known one. sketch: a small version to compare. send: sound for the speakers.
  // recognize, understand: speech on this PC. answer: gives the answer to an open question. submit: hands a request to the usual AI. tell: says something.
  constructor(options) { Object.assign(this, { Socket: undefined, options: {} }, options); this.spending = new Spending(this.file); this.live = null; }

  get chosen() { const wanted = { ...DEFAULTS, ...this.settings() }; return Object.hasOwn(adapters, wanted.with) ? wanted : { ...wanted, with: DEFAULTS.with, model: '' }; }
  get on() { return !!this.live; }
  // What the bar shows.
  view() { return this.live?.view() ?? null; }

  page() {
    const chosen = this.chosen;
    return {
      ...chosen, today: this.spending.today, active: this.on,
      companies: Object.entries(adapters).map(([id, adapter]) => ({
        id, label: adapter.label, models: adapter.models, sees: !!adapter.pictures, ready: !!this.key(adapter.provider), cost: adapter.models.map((model) => roughly(model, adapter)),
      })),
    };
  }

  manage(raw) {
    const { what, ...input } = LiveRequest.parse(raw);
    if (what === 'stop') this.stop();
    if (what === 'set') {
      // The model of one company means nothing to another.
      const next = { ...this.chosen, ...(input.with && input.with !== this.chosen.with && { model: '' }), ...input };
      this.save(next);
      if (!next.on || input.with || input.model !== undefined) this.stop();
      // A lower limit holds at once.
      else if (this.live) this.live.meter.limit = next.limit;
    }
    return this.page();
  }

  // “Start live talk” and “stop live talk”. Gives what is said about it.
  async turn(change, ask) {
    if (change === 'off') {
      if (!this.live) return 'Live talk is not on.';
      this.stop();
      return WHY.stopped;
    }
    if (this.live || this.starting) return 'Live talk is already on.';
    const { on, with: id, model: wanted, limit } = this.chosen, adapter = adapters[id], model = wanted || adapter.models[0];
    if (!on) throw new Error('Live talk is turned off. It costs money for each minute, so turn it on first under Voice, Live talk.');
    const key = this.key(adapter.provider);
    if (!key) throw new Error('Live talk with ' + adapter.label + ' needs an API key. A plan such as ChatGPT Plus is not enough. Add the key under AI.');
    const spent = this.spending.today;
    if (spent >= limit) throw new Error('Live talk has already cost ' + dollars(spent) + ' today, and your limit is ' + dollars(limit) + '. You can change it under Voice, Live talk.');
    const rough = roughly(model, adapter);
    this.starting = true;
    try {
      const yes = await ask('Start live talk with ' + adapter.label + '? It costs ' + (rough ? 'roughly ' + dollars(rough) + ' for each minute of talking' : 'money for each minute, and how much is not known for this model') +
        ', and ends at ' + dollars(limit) + ' a day. ' + adapter.label + ' gets what the microphone hears while you talk' + (adapter.pictures ? ' and pictures of your screen' : '') + '.');
      if (!yes) throw Object.assign(new Error('The user declined this step. Do not retry it.'), { declined: true });
      const work = new LiveWork({ controller: this.controller, mode: this.mode(), extraFor: this.extraFor, blind: !adapter.pictures });
      const { tools, instructions } = await work.prepare();
      const meter = new Meter({ price: PRICES[model], tokens: adapter.tokens, limit, spent });
      const live = this.live = new Live({ adapter, config: { model, key, address: this.address }, meter, tools, instructions, work, look: (sure) => this.look(sure), ...(this.Socket && { Socket: this.Socket }), ...this.options });
      this.saved = spent;
      live.on('sound', (audio) => this.send({ audio }));
      live.on('hush', () => this.send({ hush: true }));
      live.on('said', (text) => this.controller.message('model', text));
      live.on('trouble', (code) => this.note('Live talk: ' + code));
      live.on('cost', () => { this.spend(live); this.changed(); });
      live.on('state', () => this.changed());
      live.on('ended', (end) => this.ended(live, end));
      live.start();
    } finally { this.starting = false; }
    return 'Live talk is on.' + (this.listens() ? ' Just talk.' : ' Turn on the microphone in the bar, and talk.');
  }

  stop() { this.live?.stop(); }
  deaf() { this.live?.deaf(); }

  // Kept now and then, so that a crash does not forget what was spent.
  spend(live, all = false) {
    const { today } = live.meter;
    if (!all && today - this.saved < 0.01) return;
    try { this.spending.set(today); this.saved = today; } catch (error) { this.note('What live talk cost could not be saved: ' + error.code); }
  }

  ended(live, { reason, detail, unanswered, unfinished, cost }) {
    if (this.live !== live) return;
    this.spend(live, true);
    this.live = null;
    this.send({ hush: true });
    this.controller.message('event', 'Live talk ended. It cost about ' + dollars(cost) + (live.meter.known ? '.' : ', counted with the highest known prices.'));
    this.changed();
    if (reason === 'stopped') return;
    this.tell(WHY[reason] + (unfinished ? ' I was in the middle of something. Say what is left, and I’ll finish it.' : ''));
    if (detail) this.note('Live talk: ' + detail);
    if (unanswered) this.submit(unanswered);
  }

  async look(sure) {
    const { stamp, data } = await this.capture(sure ? undefined : this.stamp) ?? {};
    if (!data) return null;
    this.stamp = stamp;
    return { data, sketch: this.sketch(data) };
  }

  // Every block of sound, as long as hands-free is on. An open question is answered to WormDive alone, so the company does not get to hear that.
  sound(audio, voice) {
    if (!this.live || this.controller.review) return;
    if (!(audio instanceof ArrayBuffer) || !audio.byteLength || audio.byteLength % 4 !== 0 || audio.byteLength > 64_000) throw new Error('Invalid sound.');
    this.live.hear(new Float32Array(audio), voice);
  }

  // The same words, understood on this PC: to stop at once, to answer a question, and to wake it up when it rests.
  async hear({ audio, part, nodded, began, still }) {
    const { live, controller } = this;
    if (part || !live) return;
    const ended = Date.now(), text = withoutNods(await this.recognize(audio).catch(() => ''), nodded);
    if (!text || this.live !== live || !still()) return;
    const over = live.aloud(began), own = over ? heardOver(text, over, this.name())?.text : text;
    if (!own) return;
    const { review } = controller, named = parseWake(own, false, this.name()).kind !== 'ignore', said = parseWake(own, true, this.name());
    const playing = controller.playing?.(controller.session), ends = !playing ? null : said.kind === 'stop' && !said.text ? /never ?mind/i.test(own) ? 'maybe' : 'stop' : stopsPlay(said.text ?? own);
    if (playing ? ends === 'stop' : said.kind === 'stop') {
      live.hush(true);
      if (controller.session) controller.stop('Stopped by voice');
      return;
    }
    if (review) {
      // As always: with a name set, only an answer that says it counts, and only when it was said after the question.
      if (began >= review.asked && (named || !this.needsName())) this.answer(review, said.text ?? own, parseAnswer(said.text ?? own));
      return;
    }
    if (parseSignal(said.text ?? own) === 'quiet') return live.hush(true);
    if (this.ends(said.text ?? own)) return this.stop();
    if (live.phase !== 'resting') {
      if (ends === 'maybe') controller.letGo?.(controller.session, 15_000);
      if (controller.session) controller.heard?.(controller.session, own).catch((error) => this.note('What was said about the game could not be kept: ' + error.message));
      controller.message('user', own);
      return live.heard(own, ended);
    }
    // While it rests, nothing leaves this PC unless it is meant for WormDive.
    const heard = this.understand(own, began);
    if (heard.kind === 'wake') live.wake();
    if (heard.kind !== 'command') return;
    controller.message('user', heard.text);
    live.say(heard.text);
  }
}

module.exports = { LiveTalk };
