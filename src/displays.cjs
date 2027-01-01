const { placeDisplays, chooseDisplay } = require('./desktop-plan.cjs');

// What the displays are set to, and changes to it. Every change is a try: the user is asked whether to keep it, and without
// an answer it goes back by itself. The Windows helper has a clock of its own for that, should this part not get to it.
const WAIT = 15_000, LATE = 5;
const KEEP = 'Keep it', BACK = 'Go back';
const ORDER = { first: 1, second: 2, third: 3, fourth: 4, one: 1, two: 2, three: 3, four: 4 };

const long = ({ width, height }) => width >= height ? [width, height] : [height, width];
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const shape = ([width, height]) => width / height;
const called = ([width, height]) => width + ' × ' + height;
const list = (items) => items.length < 2 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items.at(-1);

// The sizes a display offers, the long side first, from large to small.
const sizesOf = (display) => [...new Map(display.modes.map(([width, height]) => long({ width, height })).map((one) => [one.join(), one])).values()].sort((a, b) => b[0] * b[1] - a[0] * a[1]);
const ratesOf = (display, wanted) => [...new Set(display.modes.filter(([width, height]) => same(long({ width, height }), wanted)).map(([, , hertz]) => hertz))].sort((a, b) => b - a);
// 59 and 143 are what older parts of Windows call 59.94 and 143.98.
const near = (rates, wanted) => rates.find((rate) => rate === wanted) ?? rates.find((rate) => rate === wanted - 1) ?? rates.find((rate) => rate === wanted + 1);
const offered = (rates) => list([...new Set(rates.map((rate) => rates.includes(rate + 1) ? rate + 1 : rate))].map(String)) + ' Hz';

class Displays {
  // current: () => the display that is in use
  constructor({ native, current = () => null, wait = WAIT }) { Object.assign(this, { native, current, wait, busy: false }); }

  request(order, more) { return this.native.request('machine', { act: 'display', order, ...more }); }

  async read() {
    const { displays, connected, before } = await this.request('read');
    if (!displays.length) throw new Error('Windows reports no display.');
    // Duplicated displays share one place.
    const places = placeDisplays(displays.filter(({ id }, index) => displays.findIndex((other) => other.id === id) === index));
    return { displays: displays.map((display) => ({ ...display, position: places.find(({ id }) => id === display.id).position })), places, connected, before };
  }

  pick({ displays, places }, wanted) {
    // "PC screen only" is what Windows calls it, also on a PC without a built-in one.
    if (wanted === 'pc') wanted = displays.some((display) => display.inside) ? 'internal' : 'main';
    // People call the one that is not the main one the second, whatever Windows counts.
    if (wanted === 'second' && places.length === 2) wanted = 'other';
    if (wanted === 'other' && places.length === 2 && !this.current()) wanted = places.find(({ primary }) => !primary)?.id;
    const inside = /^(?:laptop|notebook|built-?in|internal)$/.test(wanted ?? ''), outside = /^(?:external|extra)$/.test(wanted ?? '');
    if (inside || outside) {
      const [found, second] = displays.filter((display) => display.inside === inside);
      if (!found) throw new Error(inside ? 'No built-in display is in use.' : 'No external display is in use.');
      if (second) throw new Error('There is more than one of those. Say left, right, or main.');
      return found;
    }
    const id = !wanted || wanted === 'this' ? places.find((one) => one.id === this.current())?.id ?? places.find(({ primary }) => primary)?.id ?? places[0].id
      : chooseDisplay(places, String(ORDER[wanted] ?? wanted), this.current()).id;
    return displays.find((display) => display.id === id);
  }

  name({ places }, display) { return places.length < 2 ? 'the screen' : 'the ' + display.position + ' screen'; }

  async tell({ act, display }) {
    const now = await this.read(), { displays, places, connected } = now, few = display ? [this.pick(now, display)] : places;
    const each = (say) => few.map((one) => { const text = say(one), name = this.name(now, one); return (name[0].toUpperCase() + name.slice(1)) + text + '.'; }).join(' ');
    const sized = (one) => called([one.bounds.width, one.bounds.height]);
    switch (act) {
      case 'resolution': return each((one) => ' is at ' + sized(one) + (one.own && !same(one.own, long(one.bounds)) ? '. Its own resolution is ' + called(one.own) : ''));
      case 'rate': return each((one) => ' runs at ' + one.rate + ' Hz');
      case 'rates': return each((one) => ' offers ' + offered(ratesOf(one, long(one.bounds))) + ' at ' + sized(one));
      case 'sizes': return each((one) => { const sizes = sizesOf(one); return ' offers ' + list(sizes.slice(0, 8).map(called)) + (sizes.length > 8 ? ', and ' + (sizes.length - 8) + ' smaller ones' : ''); });
      case 'main': return places.length < 2 ? 'There is only one screen in use.' : 'The main screen is at ' + sized(places.find(({ primary }) => primary) ?? places[0]) + '. The others are ' + list(places.filter(({ primary }) => !primary).map(({ position }) => position)) + ' of it.';
      case 'hdr': return each((one) => one.hdr === 'on' ? ' has HDR on' : one.hdr === 'off' ? ' can show HDR, and it is off' : one.hdr === 'none' ? ' does not offer HDR' : ' does not tell whether HDR is on');
      default: {
        const shared = displays.length > places.length;
        const text = few.map((one) => this.name(now, one) + ' at ' + sized(one) + ' and ' + one.rate + ' Hz' + (one.turned % 2 ? ', upright' : one.turned ? ', upside down' : '') + (one.hdr === 'on' ? ', with HDR' : ''));
        return (connected === 1 ? 'One display is connected' : connected + ' displays are connected') + (shared ? ', and they show the same' : connected > displays.length ? ', and ' + displays.length + (displays.length === 1 ? ' is' : ' are') + ' in use' : '') + ': ' + list(text) + '.';
      }
    }
  }

  // What to ask Windows for, and what is true then. Only said: it is so already.
  plan(now, step) {
    const { displays, places, connected } = now, { act } = step;
    if (act === 'extend' || act === 'duplicate') {
      if (connected < 2) throw new Error('Only one display is connected, so there is nothing to ' + act + '.');
      const extended = places.length === connected, duplicated = places.length === 1 && displays.length === connected;
      return act === 'extend' ? { said: extended ? 'Every display is in use already.' : 'The desktop now goes across your displays', ...(!extended && { order: 'extend' }) }
        : { said: duplicated ? 'The displays show the same already.' : 'The displays now show the same', ...(!duplicated && { order: 'duplicate' }) };
    }
    if (act === 'only' || act === 'off') {
      const kind = /^(?:pc|laptop|notebook|built-?in|internal)$/.test(step.display) ? 'inside' : /^(?:external|extra|second|other)$/.test(step.display) ? 'outside' : null;
      // One that is not in use has no place yet. Windows knows the built-in one from the others.
      if (act === 'only' && kind && connected > 1 && displays.length === 1 && displays[0].inside === (kind === 'outside')) return { order: kind, said: 'Only the ' + (kind === 'inside' ? 'built-in' : 'external') + ' screen is in use now' };
      if (displays.length < 2) {
        if (act === 'off') throw new Error('Only one display is in use, so it stays on.');
        this.pick(now, step.display);
        return { said: 'Only that screen is in use already.' };
      }
      // Duplicated displays have no left and right.
      if (places.length < 2 && !kind) throw new Error('The displays show the same now, so it is not clear which one is meant. Say “extend my displays” first.');
      const [inner, outer] = [displays.filter(({ inside }) => inside), displays.filter(({ inside }) => !inside)];
      if (places.length < 2 && !(inner.length && outer.length)) throw new Error('The displays show the same now, so it is not clear which one is meant. Say “extend my displays” first.');
      const one = places.length < 2 ? (kind === 'inside' ? inner : outer)[0] : this.pick(now, step.display);
      const rest = displays.filter((display) => act === 'only' ? display.target === one.target : display.target !== one.target), name = places.length < 2 ? 'the ' + (one.inside ? 'built-in' : 'external') + ' screen' : this.name(now, one);
      return { order: 'only', more: { targets: rest.map(({ target }) => target) }, said: act === 'only' ? 'Only ' + name + ' is in use now' : name[0].toUpperCase() + name.slice(1) + ' is not in use now' };
    }
    const one = this.pick(now, step.display), name = this.name(now, one), Name = name[0].toUpperCase() + name.slice(1), is = long(one.bounds);
    if (act === 'main') {
      if (places.length < 2) throw new Error('Only one display is in use, so it is the main one.');
      return one.primary ? { said: Name + ' is the main one already.' } : { order: 'main', more: { display: one.id }, said: Name + ' is the main one now' };
    }
    // Width and height as the display lists them, which depends on how it is turned now.
    const tall = one.bounds.height > one.bounds.width, mode = ([width, height], hertz, turned = one.turned) => ({ display: one.id, width: tall ? height : width, height: tall ? width : height, hertz, turned });
    if (act === 'turn') {
      const base = one.turned % 2 ? !tall : tall;
      // Most displays are wide. One that stands by itself is turned the other way.
      const wanted = step.by !== undefined ? (one.turned + 4 - step.by) % 4 : step.way === 'over' ? (one.turned + 2) % 4 : step.way === 'side' ? (one.turned % 2 ? 0 : 1) : (step.way === 'portrait') !== base ? (one.turned % 2 ? one.turned : 1) : 0;
      if (wanted === one.turned) return { said: Name + ' is turned that way already.' };
      return { order: 'mode', more: mode(is, one.hertz, wanted), said: Name + ' is turned now' };
    }
    const sizes = sizesOf(one);
    let size = is;
    if (act === 'resolution') {
      const alike = sizes.filter((other) => Math.abs(shape(other) - shape(one.own ?? is)) < 0.02), area = ([width, height]) => width * height;
      if (Array.isArray(step.size)) {
        const wanted = long({ width: step.size[0], height: step.size[1] });
        size = sizes.find((other) => same(other, wanted));
        if (!size) throw new Error(Name + ' does not offer ' + called(wanted) + '. It offers ' + list(sizes.slice(0, 6).map(called)) + (sizes.length > 6 ? ', and smaller ones' : '') + '.');
      } else size = step.size === 'most' ? sizes[0] : step.size === 'least' ? sizes.at(-1) : step.size === 'own' ? sizes.find((other) => one.own && same(other, long({ width: one.own[0], height: one.own[1] }))) ?? sizes[0]
        : step.size === 'up' ? alike.filter((other) => area(other) > area(is)).at(-1) : alike.find((other) => area(other) < area(is));
      if (!size) throw new Error(Name + ' offers no ' + (step.size === 'up' ? 'higher' : 'lower') + ' resolution.');
    }
    const rates = ratesOf(one, size), rate = step.rate === 'most' ? rates[0] : step.rate === 'least' ? rates.at(-1)
      : step.rate ? near(rates, step.rate) : near(rates, one.hertz) ?? rates.find((other) => other < one.hertz) ?? rates.at(-1);
    if (!rate) throw new Error(Name + ' does not offer ' + step.rate + ' Hz at ' + called(size) + '. It offers ' + offered(rates) + '.');
    const told = step.rate === undefined ? '' : ' and ' + (typeof step.rate === 'number' ? step.rate : rate) + ' Hz';
    if (same(size, is) && (rate === one.hertz)) return { said: Name + ' is at ' + called(size) + ' and ' + one.rate + ' Hz already.' };
    return { order: 'mode', more: mode(size, rate), said: Name + ' is at ' + called(size) + told + ' now' };
  }

  async do(step, ask) {
    if (this.busy) throw new Error('Another change of the display still waits for an answer.');
    this.busy = true;
    try {
      const now = await this.read(), { order, more, said } = this.plan(now, step), { before } = now;
      if (!order) return said;
      let kept = false;
      try {
        await this.request(order, { ...more, seconds: Math.round(this.wait / 1000) + LATE });
        const answer = await this.answer(ask, said + '. Keep it? Without an answer it goes back in ' + Math.round(this.wait / 1000) + ' seconds.');
        if (answer === KEEP) {
          const stays = await this.request('keep');
          kept = true;
          return stays ? said + '.' : 'The time was up, so the display is back as it was.';
        }
        return answer === BACK ? 'The display is back as it was.' : 'There was no answer, so the display is back as it was.';
      } finally { if (!kept) await this.back(before); }
    } finally { this.busy = false; }
  }

  // The helper may have been started again meanwhile, so it gets the old arrangement along. It does this by itself when it cannot be reached.
  async back(before) { await this.request('back', { before }).catch(() => this.request('back', { before })); }

  // Also when the question has to wait behind another one, the time runs.
  async answer(ask, question) {
    const late = new AbortController();
    let timer;
    const over = new Promise((resolve) => { timer = setTimeout(() => { resolve(null); late.abort(); }, this.wait); });
    try { return await Promise.race([Promise.resolve().then(() => ask(question, true, { choices: [KEEP, BACK], signal: late.signal })), over]); }
    finally { clearTimeout(timer); }
  }
}

module.exports = { Displays };
