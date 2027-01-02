const { allowed } = require('./game-notes.cjs');
const { gameOf } = require('./game-setups.cjs');
const { controlRisk } = require('./risk.cjs');
const pictureWords = require('./picture-words.cjs');
const { understand } = require('./app-map.cjs');
const { words: wordsOf } = require('./match.cjs');

// Joins the maps of drawn screens (screen-maps.cjs) to the looking and pressing of WormDive. It learns only from words that were read for
// something else, and it reads by itself only on the way to a screen that the user has asked for.
const STEPS = 6, LOOKS = 4;
// A press long after the last look says little about where it was made.
const FRESH = 30_000;
// A place without words is only the same place while the window has about the same shape.
const SHAPE = 3;

// Words that ask to get to a screen, and words that only say that it is one. Whatever else a request names is work to do there, and that is for the AI:
// “sell my junk” is not done when the list of junk is open.
const GOES = /^(?:open(?: up)?|show(?: me| us)?|view|see|look at|visit|navigate to|pull up|bring up|(?:go|head|jump|hop|switch|get|change|back|return)(?: back| over)? (?:in)?to|(?:take|bring|get) (?:me|us)(?: back| over)? to|let me (?:see|look at)) /;
const ITSELF = new Set('screen menu tab page window panel section list log view overview the a an my our this that of for in to up please again back now real quick quickly'.split(' ')), OWN = /^(?:the|my|our) |\b(?:screen|menu|tab|page|panel)$/;
const contentOf = (text) => wordsOf(text).filter((word) => !ITSELF.has(word) && !/^\d+$/.test(word));
// name: what the screen is called. A single word names it as well, but not when that is something to do.
const DEEDS = new Set('sell buy trade craft build repair upgrade heal equip unequip wear use drop destroy delete fight attack loot sort save load send spend enchant forge cook brew train learn join start play quit leave exit close invite gamble roll summon recruit claim collect donate'.split(' '));
function asksFor(text, name) {
  const verb = GOES.exec(text + ' ')?.[0] ?? '', rest = text.slice(verb.length).trim(), said = contentOf(rest), called = contentOf(name);
  return said.length > 0 && said.length <= Math.max(1, called.length) && (!!verb || OWN.test(rest) && !DEEDS.has(wordsOf(rest)[0]) || said.length === 1 && wordsOf(rest).length === 1 && !DEEDS.has(said[0]));
}

class ScreenWays {
  constructor(plan, maps) { Object.assign(this, { plan, maps, last: null }); }

  // What is known about the window in front: its name, whether it is a game, and which keys the user does not want to be pressed.
  about(seen) {
    const { controller } = this.plan, front = controller.gameFront?.(controller.session ?? {}, seen) ?? seen;
    const game = front !== seen || !!controller.knowsGame?.(front) || !!controller.seemsGame?.(seen), may = allowed(controller.notes?.of(front)?.never ?? []);
    return { front, more: { game, hidden: !!controller.watcher?.hidden?.(seen), may: (step) => !step.keys || may(step.keys) }, page: this.plan.isWeb(seen) && !(game && gameOf(front).includes('/')) };
  }

  // Words that were read from the picture of a window. Everything here is beside the work, so it never stops it.
  saw(seen, words, bounds = seen?.bounds) {
    if (!seen?.app || seen.own || !bounds || !Array.isArray(words)) return;
    try {
      const { front, more, page } = this.about(seen);
      if (page) return;
      this.maps.see(front, pictureWords.listed(words), bounds, more);
      this.last = { window: String(seen.foreground), front, more, at: Date.now(), pressed: false };
    } catch (error) { this.plan.controller.emit?.('problem', error.message); }
  }

  // Just before an input. Only the first one after a look can be the reason for what comes next.
  press({ foreground, bounds }, { type, keys, x, y, count = 1, button = 'left' }, control) {
    const { last } = this;
    if (!last || type === 'move') return;
    try {
      const { front, more } = last, known = last.window === String(foreground) && !last.pressed && Date.now() - last.at < FRESH && !this.plan.controller.playing?.(this.plan.controller.session);
      last.pressed = true;
      if (!known || count > 1 || button !== 'left' || !['press', 'click'].includes(type)) return this.maps.lose(front, more);
      const does = type === 'press' ? this.plan.controller.notes?.of(front)?.controls?.find((one) => one.keys === keys.join('+'))?.does ?? '' : '';
      this.maps.press(front, type === 'press' ? { keys } : control?.name && control.kind !== 'document' ? { click: control.name } : { x: bounds.x + bounds.width * x / 1000, y: bounds.y + bounds.height * y / 1000 }, bounds, { ...more, does });
    } catch (error) { this.plan.controller.emit?.('problem', error.message); }
  }

  // Whether the request only asks for a screen of the app in front that was seen before. Nothing is read for that.
  wants(request, seen) {
    if (!seen?.app || seen.own) return false;
    const { front, more, page } = this.about(seen);
    if (more.hidden) { this.maps.see(front, null, null, more); return false; }
    const wanted = page ? null : this.maps.wanted(request, front, more);
    return !!wanted && asksFor(understand(request)?.text ?? '', wanted.text);
  }

  // For the AI, when it was just seen where this is and the way from there helps with what the user wants.
  hint(session, foreground) {
    const { last } = this;
    if (!last || last.pressed || last.window !== String(foreground) || Date.now() - last.at > FRESH) return '';
    try { return this.maps.hint((session?.request ?? '').split('\n').at(-1), last.front, last.more); } catch { return ''; }
  }

  // Goes to the screen that the request names, and looks after each step. Gives what was done, or null when no way is known from here.
  async go(session, request, signal) {
    const { plan, maps } = this, { controller } = plan, done = [];
    let wrong = 0;
    const look = async () => {
      // While a game is being played, its keys belong to the play.
      if (controller.playing?.(session)) return null;
      const seen = await plan.controls(false, false);
      if (seen.own) return null;
      const picture = await plan.picture(seen).catch(() => null);
      return picture && { seen, picture, ...this.about(seen) };
    };
    const fail = (why) => { if (done.length) throw new Error('Done so far: ' + done.join(', then ') + '. ' + why); return null; };
    for (let now = await look(); ;) {
      controller.require(session, signal);
      const way = now && !now.page && maps.find(request, now.front, now.more);
      if (!way) return fail('The way to it is not known from here, so look at the screen.');
      if (!way.path.length) return done.length ? done.join(', then ') : '“' + way.name + '” was open already';
      if (done.length >= STEPS) return fail('The way to it has changed.');
      const [step] = way.path, before = maps.where(now.front, now.more);
      if (!maps.isSafe(now.front, step, now.more)) return fail('What is there now can cost or delete something, so look at the screen.');
      const did = await this.take(session, step, now, signal);
      // It is not where it was.
      if (!did) { maps.missed(now.front, step.to, step, now.more); return fail('What leads on to it is not there.'); }
      done.push(did);
      const from = now;
      for (let looks = 0; looks < LOOKS; looks++) {
        await plan.news(session, signal, looks ? 500 : 350);
        now = await look();
        // Something can be in between for a moment, so it looks a few times before it says that the way has changed.
        if (!now || now.seen.foreground !== from.seen.foreground || maps.where(now.front, now.more) === step.to) break;
      }
      const here = now && maps.where(now.front, now.more);
      if (here === step.to) continue;
      // What leads elsewhere by now was noted when the other screen was seen.
      if (here === before) maps.missed(now.front, step.to, step, now.more);
      if (here === before || ++wrong > 1) return fail('It did not lead where it did before.');
    }
  }

  async take(session, step, { seen, picture }, signal) {
    const { plan } = this, { bounds } = seen;
    if (step.keys) {
      await plan.press(session, seen, { type: 'press', keys: step.keys.split('+') }, signal);
      return 'pressed ' + step.keys;
    }
    if (step.click) {
      const control = await plan.spot(step.click, picture, seen).catch(() => null);
      return control && !controlRisk(control) ? plan.clickOn(session, { do: 'click' }, { control, seen }, signal) : null;
    }
    if (Math.abs(Math.round(bounds.width / Math.max(1, bounds.height) * 100) - step.wide) > SHAPE) return null;
    // Without words of the AI for it, what is drawn there is read before the press, as always.
    await plan.press(session, seen, { type: 'click', x: step.x, y: step.y, count: 1, said: '' }, signal);
    return 'clicked the place for it';
  }
}

module.exports = { ScreenWays };
