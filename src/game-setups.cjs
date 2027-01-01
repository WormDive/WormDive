const fs = require('node:fs');
const path = require('node:path');

// What worked in a game, so that the next round there begins with it: what to go for, the keys, how far the view turns, and when to jump.
const MOST = 60, SHOWN = 3;
const BROWSER = /^(?:chrome|msedge|firefox|brave|opera|vivaldi|arc|zen)(?:\.exe)?$|\b(?:google chrome|microsoft edge|mozilla firefox|brave|opera|vivaldi)\b/i;
const clean = (text) => String(text ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

// The same game under this name again. In a browser that is the page, without the name of the browser and without counts that change.
function gameOf({ app, title }) {
  const name = clean(app).replace(/\.exe$/, '');
  if (!name) return '';
  if (!BROWSER.test(name)) return name;
  return name + '/' + clean(title).replace(/\s[-–—|]\s(?:google chrome|microsoft.? edge|mozilla firefox|brave|opera|vivaldi)[^-–—|]*$/, '').replace(/[\d.,:%()]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// With keys, a place on the screen as the only goal: the figure just walked there. Older versions kept that as a way to play.
const aimless = ({ how, runs, actions, target = [], avoid = [] }) => how === 'keys' && !runs && !actions && !avoid.length && target.every((one) => one.atX !== undefined);

// Whether a round went well enough to do it the same way again.
function worked({ how, fire, runs }, { seconds = 0, targetSeenPercent: seen = 0, shots, hits, onTargetPercent: on, ownFigureSeenPercent: own } = {}) {
  if (seconds < 20) return false;
  if (runs) return true;
  if (how === 'keys') return own >= 50;
  if (seen < 30) return false;
  return fire === 'tap' ? hits >= 5 && hits >= shots * 0.4 : on === undefined || on === null || on >= 25;
}

// A picture of a target and a place in one frame mean nothing later. A color that was taken from a place is kept as that color.
function keepable({ how, target = [], avoid = [], me, fire, fireWith, keys, health, area, targetsFrom, runs, actions, gauges, prefer }, colors = []) {
  let at = 0;
  const lasting = (one) => {
    const color = colors[at++], { object, atX, atY, tolerance } = one;
    if (object) return { object };
    if (atX !== undefined) return { atX, atY };
    const known = one.color ?? color;
    return known ? { color: known, ...(tolerance !== undefined && { tolerance }) } : null;
  };
  const kept = { how, target: target.map(lasting), avoid: avoid.map(lasting), me: me && lasting(me) };
  if ([...kept.target, ...kept.avoid, me ? kept.me : {}].includes(null)) return null;
  return Object.fromEntries(Object.entries({ ...kept, fire, fireWith, keys, health, area, targetsFrom, runs, actions, gauges, prefer }).filter(([, value]) => value !== undefined && !(Array.isArray(value) && !value.length)));
}

const wentHow = ({ seconds, shots, hits, onTargetPercent: on }) => Math.round(seconds) + ' s' + (shots ? ', ' + hits + ' of ' + shots + ' shots hit' : typeof on === 'number' ? ', ' + on + '% on target' : '');

class GameSetups {
  constructor(file) {
    this.file = file;
    try { this.items = JSON.parse(fs.readFileSync(file, 'utf8')).filter((one) => Number.isInteger(one?.id) && typeof one.game === 'string' && one.play?.how && !aimless(one.play)); } catch { this.items = []; }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.items, null, 1), { mode: 0o600 });
    fs.renameSync(this.file + '.tmp', this.file);
  }

  // front: { app, title } of the game. asked: what the user wanted.
  note(front, asked, play, result, learned = {}) {
    const game = gameOf(front), kept = worked(play, result) && game ? keepable(play, learned.colors) : null;
    if (!kept) return null;
    const about = String(asked ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const same = this.items.find((one) => one.game === game && JSON.stringify([one.play.how, one.play.target]) === JSON.stringify([kept.how, kept.target]));
    // What a short round did not find out again stays known.
    const made = { id: Math.max(0, ...this.items.map(({ id }) => id)) + 1, game, name: BROWSER.test(front.app) ? front.title : front.app, asked: about || same?.asked || '', play: kept,
      view: learned.view ?? same?.view ?? null, jump: learned.jump ?? same?.jump ?? null, result: wentHow(result), when: new Date().toISOString().slice(0, 10) };
    this.items = [made, ...this.items.filter((one) => one !== same)].slice(0, MOST);
    this.save();
    return made;
  }

  // Whether a request names one of them, however it is written: Star Miner, starminer.
  named(said) {
    const letters = (text) => clean(text).replace(/[^\p{L}\p{N}]+/gu, ''), text = letters(said);
    return this.items.some(({ name }) => { const own = letters(String(name).split(/_|\s[-–—|:]\s/)[0]); return own.length > 4 && text.includes(own); });
  }

  // The newest first. Some programs run many games, so there can be more than one.
  of(front) { const game = gameOf(front); return game ? this.items.filter((one) => one.game === game).slice(0, SHOWN) : []; }

  // For the AI
  told(front) {
    const found = this.of(front);
    return found.length ? { setups: found.map(({ id, asked, play, result, when }) => ({ asBefore: id, asked, how: play.how, result, when })), next: 'If it is the same game and goal, call play with asBefore and the number right away, with first if a button begins the round. Everything else is known.' } : null;
  }

  // How far the view turns is measured again. games: as gameOf() names them, or all without it.
  forgetView(games) {
    const known = this.items.filter(({ game, view }) => view && (!games || games.includes(game)));
    for (const one of known) one.view = null;
    if (known.length) this.save();
  }

  get(id) { return this.items.find((one) => one.id === id) ?? null; }
  list() { return this.items.map(({ id, name, asked, result, when }) => ({ id, name, asked, result, when })); }
  remove(id) { this.items = id === undefined ? [] : this.items.filter((one) => one.id !== id); this.save(); }
}

module.exports = { GameSetups, gameOf, worked, keepable };
