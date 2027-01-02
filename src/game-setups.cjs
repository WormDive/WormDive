const fs = require('node:fs');
const path = require('node:path');
const { sortedKeys, withoutPageKeys, walksFreely } = require('./play-keys.cjs');
const { WINDOW, inWindow } = require('./play-places.cjs');
const { windowsKey } = require('./screen-keys.cjs');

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

// The setups without those that take the figure for one that always runs forward by itself, where others of the same game, or what is known about its
// keys, show that it walks freely or fights. controls: of the game that is meant. all: every setup that says something about
// the games, also one that is not good enough to be played again.
const withoutWrongRunners = (items, game, controls = [], all = items) => items.filter((one) => !one.play.runs || !walksFreely({ setups: all.filter((other) => other !== one && other.game === one.game && !other.play.runs).map(({ play }) => play), controls: one.game === game ? controls : [] }));

// Whether a round went well enough to do it the same way again.
function worked({ how, fire, runs }, { viewMeasured, seconds = 0, targetSeenPercent: seen = 0, shots, hits, onTargetPercent: on, ownFigureSeenPercent: own, falls = 0, dodged = 0 } = {}) {
  if (seconds < 20) return false;
  // Nothing that came was dodged: most likely it is no game in which the figure runs by itself.
  if (runs) return dodged > 0;
  // A figure that keeps falling down was seen well and still did not play well.
  if (how === 'keys') return own >= 50 && !(falls > 1 && falls > seconds / 30);
  // A view that never turned was a menu, or a game that is played in another way.
  if (seen < 30 || how === 'camera' && viewMeasured === false) return false;
  return fire === 'tap' ? hits >= 5 && hits >= shots * 0.4 : on === undefined || on === null || on >= 25;
}

// A bar or a part of the screen is only right later when it is known where in the window it is.
const lasts = (place) => place?.of === WINDOW ? place : undefined;

// Places of the display from when nobody noted the window. They are only used after somebody looked whether they still fit: see settle().
const isPlace = (place) => !!place && typeof place === 'object' && [place.x, place.y, place.toX, place.toY].every(Number.isFinite), LOOKS = 3;
function unsure({ health, area, gauges } = {}) {
  const old = (place) => isPlace(place) && place.of !== WINDOW, bars = (Array.isArray(gauges) ? gauges : []).filter(old);
  const made = { ...(old(health) && { health }), ...(old(area) && { area }), ...(bars.length && { gauges: bars }) };
  return Object.keys(made).length ? made : undefined;
}

// A picture of a target and a place in one frame mean nothing later. A color that was taken from a place, or from who stood there, is kept as that color.
function keepable({ how, target = [], avoid = [], me, fire, fireWith, keys, health, area, targetsFrom, runs, actions, abilities, gauges, prefer, seen }, colors = []) {
  let at = 0;
  const lasting = (one) => {
    const color = colors[at++], { object, name, atX, atY, tolerance } = one;
    if (object) return { object };
    if (name) return { name };
    if (atX !== undefined && !one.pick) return { atX, atY, ...(one.of && { of: one.of }) };
    const known = one.color ?? color;
    return known ? { color: known, ...(tolerance !== undefined && { tolerance }) } : null;
  };
  const kept = { how, target: target.map(lasting), avoid: avoid.map(lasting), me: me && lasting(me) };
  if ([...kept.target, ...kept.avoid, me ? kept.me : {}].includes(null)) return null;
  return Object.fromEntries(Object.entries({ ...kept, fire, fireWith, keys, health: lasts(health), area: lasts(area), targetsFrom, runs, actions, abilities: abilities && withoutPageKeys(abilities), gauges: gauges?.filter(lasts), prefer, seen }).filter(([, value]) => value !== undefined && !(Array.isArray(value) && !value.length)));
}

// A setup as it is played now. Former versions kept keys that attack as quick, and places that were only right as long as the window stood still. A file
// can also be damaged. What cannot be used is left out, and the rest stays. Null when nothing is left to play by.
function restored(one) {
  const play = one?.play, isMap = (value) => !!value && typeof value === 'object' && !Array.isArray(value), lists = (value, fits) => (Array.isArray(value) ? value : []).filter(fits);
  if (!Number.isInteger(one?.id) || typeof one.game !== 'string' || !isMap(play) || typeof play.how !== 'string') return null;
  const made = { ...play, target: lists(play.target, isMap), avoid: lists(play.avoid, isMap), me: isMap(play.me) ? play.me : undefined, health: lasts(play.health), area: lasts(play.area), gauges: lists(play.gauges, lasts),
    actions: lists(play.actions, (keys) => typeof keys === 'string' && keys.trim()), abilities: lists(play.abilities, (ability) => typeof ability?.keys === 'string') };
  const keys = isMap(play.keys) ? Object.fromEntries(Object.entries(play.keys).map(([way, list]) => [way, lists(list, (key) => typeof key === 'string')]).filter(([, list]) => list.length)) : undefined;
  const sorted = sortedKeys({ keys, abilities: made.abilities, how: play.how }, windowsKey);
  // Where it learns by trying, they are learned in the same way.
  if (made.actions.length) { made.actions = [...new Set([...made.actions, ...sorted.moved])].slice(0, 12); made.abilities = []; } else made.abilities = withoutPageKeys(sorted.abilities);
  if (keys) made.keys = sorted.keys; else delete made.keys;
  // Without any of its targets it would be another way to play.
  if (Array.isArray(play.target) && play.target.length && !made.target.length || made.target.length && aimless({ ...made, actions: made.actions.length ? made.actions : undefined })) return null;
  const given = ([name, value]) => value !== undefined && (!Array.isArray(value) || value.length || ['target', 'avoid'].includes(name) && Array.isArray(play[name]));
  const old = { ...unsure(play), ...unsure(isMap(one.old) ? one.old : {}) }, { old: _, ...rest } = one;
  return { ...rest, ...(Object.keys(old).length && { old: { ...old, looks: Number.isInteger(one.old?.looks) ? one.old.looks : 0 } }), play: Object.fromEntries(Object.entries(made).filter(given)) };
}

const wentHow = ({ seconds, shots, hits, onTargetPercent: on }) => Math.round(seconds) + ' s' + (shots ? ', ' + hits + ' of ' + shots + ' shots hit' : typeof on === 'number' ? ', ' + on + '% on target' : '');

class GameSetups {
  constructor(file) {
    this.file = file;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      this.items = withoutWrongRunners(saved.map(restored).filter(Boolean), '', [], saved.filter((one) => one?.play && typeof one.play === 'object'));
    } catch { this.items = []; }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.items, null, 1), { mode: 0o600 });
    fs.renameSync(this.file + '.tmp', this.file);
  }

  // front: { app, title } of the game. asked: what the user wanted.
  note(front, asked, play, result, learned = {}) {
    const game = gameOf(front), kept = worked(play, result) && game ? keepable(play, learned.colors) : null;
    // Without any target it goes for what moves. With only fixed places it would walk there and stand.
    if (!kept || kept.target?.length && aimless(kept)) return null;
    const about = String(asked ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const same = this.items.find((one) => one.game === game && JSON.stringify([one.play.how, one.play.target, !!one.play.runs]) === JSON.stringify([kept.how, kept.target, !!kept.runs]));
    // What a short round did not find out again stays known.
    const old = Object.fromEntries(Object.entries({ ...same?.old, ...unsure(play) }).filter(([name]) => name === 'looks' || !kept[name])), places = unsure(old);
    const made = { id: Math.max(0, ...this.items.map(({ id }) => id)) + 1, game, name: BROWSER.test(front.app) ? front.title : front.app, asked: about || same?.asked || '', play: kept,
      view: learned.view ?? same?.view ?? null, jump: learned.jump ?? same?.jump ?? null, result: wentHow(result), when: new Date().toISOString().slice(0, 10), ...(places && { old: { ...places, looks: old.looks ?? 0 } }) };
    this.items = withoutWrongRunners([made, ...this.items.filter((one) => one !== same)]).slice(0, MOST);
    this.save();
    return this.items.includes(made) ? made : null;
  }

  // Whether a request names one of them, however it is written: Star Miner, starminer.
  named(said) {
    const letters = (text) => clean(text).replace(/[^\p{L}\p{N}]+/gu, ''), text = letters(said);
    return this.items.some(({ name }) => { const own = letters(String(name).split(/_|\s[-–—|:]\s/)[0]); return own.length > 4 && text.includes(own); });
  }

  // Takes out what cannot be right by what is known about the keys of this game, so that it is neither offered nor played again.
  check(front, controls) {
    const left = controls?.length ? withoutWrongRunners(this.items, gameOf(front), controls) : this.items;
    if (left.length !== this.items.length) { this.items = left; this.save(); }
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

  // What to look for before the old places of a setup are used. Null when there are none.
  toSettle(one) { return one?.old ? [...(one.old.health ? [one.old.health] : []), ...(one.old.gauges ?? [])] : null; }

  // seen: what native/Bars.cs found of toSettle(), each a place in the window with how it was found, or null. What fits is kept as a place in the window, and
  // what was looked for in vain several times is dropped. counts: this look was made in a round that goes on. Behind a menu or while the game loads, a bar
  // that is not there says nothing. Gives what can be used now, and whether something is still missing.
  settle(one, { inside, places }, bounds, counts = true) {
    const { health, area, gauges = [], looks = 0 } = one.old, bars = [...places], usable = {}, left = {}, place = ({ found: _, ...rest }) => ({ ...rest, of: WINDOW });
    if (health) { const seen = bars.shift(); if (seen) usable.health = place(seen); else left.health = health; }
    const back = gauges.map((gauge, i) => bars[i] && { ...gauge, ...place(bars[i]) }), lost = gauges.filter((_, i) => !bars[i]);
    if (back.some(Boolean)) usable.gauges = [...one.play.gauges ?? [], ...back.filter(Boolean)];
    if (lost.length) left.gauges = lost;
    if (area) {
      // The bars show how the places of that time are meant. Without them it has to lie in the window where it was on the display.
      const how = places.filter(Boolean).map(({ found }) => found), same = how.includes('window') && !how.includes('display');
      const there = same ? { ...area, of: WINDOW } : inWindow({ area }, inside, bounds).area, [x, toX] = [there.x, there.toX].sort((a, b) => a - b), [y, toY] = [there.y, there.toY].sort((a, b) => a - b);
      const clear = { x: Math.max(0, x), y: Math.max(0, y), toX: Math.min(1000, toX), toY: Math.min(1000, toY), of: WINDOW };
      if (there.of === WINDOW && Math.min(x, y) >= -15 && Math.max(toX, toY) <= 1015 && clear.toX - clear.x >= 100 && clear.toY - clear.y >= 100) usable.area = clear;
      else if (!places.length || places.includes(null)) left.area = area;
    }
    Object.assign(one.play, usable);
    if (Object.keys(left).length && (!counts || looks + 1 < LOOKS)) one.old = { ...left, looks: looks + (counts ? 1 : 0) }; else delete one.old;
    if (this.items.includes(one)) this.save();
    return { usable, missing: !!(left.health || left.gauges) };
  }

  get(id) { return this.items.find((one) => one.id === id) ?? null; }
  list() { return this.items.map(({ id, name, asked, result, when }) => ({ id, name, asked, result, when })); }
  remove(id) { this.items = id === undefined ? [] : this.items.filter((one) => one.id !== id); this.save(); }
}

module.exports = { GameSetups, gameOf, worked, keepable };
