const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { Restarts } = require('../src/restarts.cjs');
const { beginsWith, harms, refused, restartIn } = require('../src/round-words.cjs');

const box = { x: 0.4, y: 0.4, width: 0.2, height: 0.1 }, lines = (...texts) => texts.map((text, i) => ({ text, box: { ...box, y: 0.1 + i * 0.2 } }));
const pass = (time) => new Promise((resolve) => setTimeout(resolve, time));

test('of several keys in a line, the one that goes on is pressed and never the one that leaves or buys', () => {
  for (const [text, key] of Object.entries({
    'Press Q to quit or R to play again': 'R', 'Press L to leave or Enter to continue': 'Return', 'Press Esc to quit, Space to restart': 'Space', 'Press S for shop or Space to play again': 'Space', '[R] Restart  [Q] Quit': 'R', 'Q = Quit, R = Retry': 'R',
    'To restart press R, to quit press Q': 'R', 'Press Y to buy, N to continue': 'N', 'Press Tab to continue': 'Tab', 'Press Escape to continue': 'Escape', 'Press 1 to play again or 2 to exit': 'D1', 'Press R or Enter to restart': 'R',
    'Drücke Q zum Beenden oder R zum Neustart': 'R', 'Pulsa Q para salir o R para jugar de nuevo': 'R', 'Press any key': 'Space',
  })) assert.deepEqual(restartIn(lines(text)), { keys: [key] }, text);
  for (const text of ['Press M to go to menu', 'Press B to go back', 'Press X to go to shop', 'Press Q or Esc to quit', 'Press any key to return to menu', 'Press Enter to continue for 50 coins', 'Press Enter to continue for $1', 'Hold E to continue', 'Drücke Q zum Beenden', 'Pulsa Q para salir', 'Press E to open'])
    assert.equal(restartIn(lines(text)), null, text);
  assert.deepEqual(restartIn(lines('Press M to go to menu', 'Play again')), { click: { x: 500, y: 350 } });
  assert.deepEqual(beginsWith(lines('Press L to leave or Enter to continue')), { keys: ['Return'] });
  assert.deepEqual(beginsWith(lines('Press Tab to continue')), { keys: ['Tab'] });
  for (const text of ['Tap to watch ad to continue', 'Press Enter to pay to continue']) assert.equal(beginsWith(lines(text)), null, text);
});

test('what leaves or costs something is known in other languages, and what begins a round is not taken for it', () => {
  for (const text of ['Beenden', 'Zurück zum Menü', 'Spiel verlassen', 'Jetzt kaufen', 'Salir', 'Volver al menú', 'Comprar', 'Tienda', 'Quitter', 'Acheter', 'Sair', 'Выйти', 'Купить', '終了', '購入する', '退出', '购买', '나가기', 'Continue $1', 'Revive'])
    assert.ok(harms(text), text);
  for (const text of ['Play again', 'Nochmal spielen', 'Jugar de nuevo', 'Volver a jugar', 'Weiter', 'Neustart', 'Next level', 'Rejouer', 'Continue', 'もう一度', '再来一局']) assert.ok(!harms(text), text);
});

test('a key or a place that was learned is not used where the screen says that it leaves', () => {
  const learned = new Restarts([{ words: ['game over'], way: { keys: ['Q'] } }]);
  assert.deepEqual(learned.for(lines('Game over')), { keys: ['Q'] });
  assert.equal(learned.for(lines('Game over', 'Press Q to quit')), null);
  assert.ok(refused(lines('Salir'), { click: { x: 500, y: 150 } }) && !refused(lines('Salir'), { click: { x: 500, y: 800 } }));
  for (const text of ['Spiel beenden', 'Comprar vidas']) assert.equal(new Restarts().step(lines(text), { click: { x: 500, y: 150 } }), null, text);
});

const screen = { x: 0, y: 0, width: 1921, height: 1081 }, outer = { x: 100, y: 100, width: 816, height: 639 }, inner = { x: 108, y: 131, width: 800, height: 600 };
async function after(inside, { covered = 0, words = ['Game over', 'Play again'], first, steps = [], again } = {}) {
  const sent = [], learner = { window: { handle: '1', area: outer, begun: inner }, saved: {}, restarts: new Restarts(steps), wait: () => pass(1), owner: { clock: 100 } };
  const controller = new Controller(Object.assign(new EventEmitter(), { arm() {}, request: async () => ({ inside, words: words.map((text, i) => ({ text, x: inside.x + 300, y: inside.y + 100 + i * 100, width: 200, height: 40 })) }) }), {});
  Object.assign(controller, { shownRound: async () => 'asks', input: async (_session, _frame, action) => {
    if (covered-- > 0) throw new Error('Another window covers that place.');
    sent.push(action);
    return true;
  } });
  await controller.nextRound({ session: { again }, frame: { bounds: screen, foreground: '1' }, play: { usual: new Set(['score']) }, learner, first, signal: new AbortController().signal });
  return sent;
}
const at = ([{ x, y }], right, down) => assert.ok(Math.abs(x * 1.92 - right) <= 2 && Math.abs(y * 1.08 - down) <= 2, [x * 1.92, y * 1.08] + ' is not ' + [right, down]);

test('the next round is begun where the button is now, and never in another window', async () => {
  at(await after(inner), 508, 351);
  const moved = await after({ ...inner, x: 908, y: 331 });
  at(moved, 1308, 551);
  assert.equal(moved[0].named, true, 'Only when nothing else lies there');
  // The first click of the play moves along with the window.
  at(await after({ ...inner, x: 308 }, { words: ['Game over'], first: { x: 508 / 1.92, y: 431 / 1.08 } }), 708, 431);
  assert.equal((await after(inner, { covered: 1 })).length, 1, 'It waits and tries once more');
  assert.deepEqual(await after({ ...inner, x: 3000 }), [], 'Not on this display');
});

test('a place that was learned without a word never comes before a button that plays the same round again', async () => {
  const steps = [{ words: ['game over', 'play again'], way: { click: { x: 900, y: 900 } } }], again = { foreground: '1', time: Date.now(), x: 608 / 1.92, y: 401 / 1.08 };
  at(await after(inner, { steps }), 508, 351);
  // The word cannot be read this time, but the button was pressed by its name before.
  steps[0].words = ['game over'];
  at(await after(inner, { steps, words: ['Game over'], again }), 608, 401);
  at(await after(inner, { steps, words: ['Game over'] }), 828, 671);
});

const view = { x: 0, y: 0, width: 1001, height: 1001 }, win = (handle, process, title, app) => ({ handle, process, title, app, focused: false, minimized: false });
// A pretend PC. shows: what is open so many milliseconds after the launch, the one in front first.
function pc(apps, shows, { text = '', title } = {}) {
  const log = [], launches = () => log.filter((one) => one === 'launch').length;
  let began = 0, front = null;
  const open = () => shows(began ? Date.now() - began : -1, launches()).toSorted((a, b) => (b.handle === front) - (a.handle === front));
  const native = Object.assign(new EventEmitter(), { arm() {}, async request(method, fields = {}) {
    const list = open(), now = { foreground: list[0].handle, process: list[0].process, title: title ?? list[0].title, app: list[0].app, own: false, here: true, bounds: view };
    if (method === 'apps') return apps;
    if (method === 'findWindows') return list;
    if (method === 'state') return now;
    if (method === 'controls') return { ...now, controls: [], text };
    if (method === 'launch') { log.push('launch'); began ||= Date.now(); }
    if (method === 'activate') { front = fields.window; log.push('to ' + front); }
    if (method === 'action') log.push((fields.action.keys ?? [fields.action.type]).join('+') + ' in ' + fields.foreground);
    return method === 'idle' ? 60_000 : ['view', 'focused', 'elementAt'].includes(method) ? null : method === 'browsers' ? [] : true;
  } });
  const controller = Object.assign(new Controller(native, { speed: 'fast' }), { display: 'D', pump: async () => {}, activateWindow: async (_target, check, activate) => { await check(); await activate(); } }), session = controller.start('Test', 'Test', 'control');
  return { controller, session, log, launches, plan: (...steps) => controller.runTool(session, 'run_plan', { steps }).then((result) => result.text) };
}
const desk = win('9', 9, 'Desk', 'desk'), other = win('5', 50, 'Something', 'something'), game = win('3', 30, 'Star Miner', 'StarMiner'), store = win('2', 20, 'Launching', 'store');

test('words are waited for as whole words, in every script', async () => {
  const seen = async (text, target, title = 'Window') => { const { controller, session } = pc([], () => [desk], { text, title }); return controller.plan.shows(session, target); };
  for (const [text, target, title] of [['', 'Play', 'Display settings'], ['Players online: 41', 'Play'], ['', 'OK', 'Facebook'], ['Restarting service', 'Start'], ['Level 10', 'Level 1'], ['Loading', 'Ad', 'Adventure']]) assert.equal(await seen(text, target, title), false, target);
  for (const [text, target, title] of [['Click OK now', 'ok'], ['Sign-in', 'Sign in'], ['Inbox12 unread', 'Inbox'], ['', 'Star Miner', 'Star Miner - Page'], ['ゲームを開始します', '開始'], ['下载完成了', '完成'], ['저장되었습니다', '저장'], ['Level 1', 'level1'], ['Done ✓', '✓']]) assert.equal(await seen(text, target, title), true, target);
});

test('the window of a store is not taken for the game, and keys go to the game', async () => {
  const shows = (time) => time < 0 ? [desk] : time < 700 ? [store, desk] : [game, store, desk];
  const task = pc([{ id: 'store://run/1', name: 'Star Miner' }], shows), result = await task.plan({ do: 'open_app', target: 'Star Miner' }, { do: 'press', keys: ['Return'] });
  assert.deepEqual(result.completed, ['opened Star Miner', 'pressed Enter']);
  assert.ok(task.log.includes('Return in 3') && task.launches() === 1, task.log.join());
  // A program of its own is no store, so nobody waits for more. What comes later is still the game.
  const own = pc([{ id: 'x', name: 'Star Miner' }], shows), began = Date.now();
  assert.deepEqual((await own.plan({ do: 'open_app', target: 'Star Miner' })).completed, ['opened Star Miner']);
  assert.ok(own.log.length === 1 && Date.now() - began < 1200, 'As fast as before');
  await pass(700);
  assert.equal((await own.plan({ do: 'press', keys: ['Return'] })).stopped, undefined);
  assert.ok(own.log.includes('Return in 3'));
  // Anything else that comes forward still gets no keys.
  const wrong = pc([{ id: 'x', name: 'Star Miner' }], (time) => time < 0 ? [desk] : time < 700 ? [store, desk] : [other, store, desk]);
  await wrong.plan({ do: 'open_app', target: 'Star Miner' });
  await pass(700);
  assert.match((await wrong.plan({ do: 'press', keys: ['Return'] })).stopped, /came forward/);
});

test('what is still starting is not started twice, and another window can still be opened', { timeout: 60_000 }, async () => {
  const slow = pc([{ id: 'store://run/1', name: 'Star Miner' }], (time) => time > 16_500 ? [desk, game] : [desk]);
  assert.match((await slow.plan({ do: 'open_app', target: 'Star Miner' })).stopped, /no window appeared yet\. It may still be starting/);
  assert.deepEqual((await slow.plan({ do: 'open_app', target: 'Star Miner' })).completed, ['opened Star Miner']);
  assert.equal(slow.launches(), 1);
  const second = pc([{ id: 'x', name: 'Star Miner' }], (_time, count) => [...Array.from({ length: count }, (_, i) => win(String(30 + i), 300 + i, 'Star Miner', 'StarMiner')).reverse(), desk]);
  await second.plan({ do: 'open_app', target: 'Star Miner' });
  await second.plan({ do: 'open_app', target: 'Star Miner', new: true });
  assert.equal(second.launches(), 2);
});

test('a running app is known by a part of its name, and never mixed up with a similar one', async () => {
  const apps = ['Star Miner Player', 'Studio Code', 'Studio', 'Moon Racer', 'Moon Racer Editor'].map((name) => ({ id: name, name })), open = win('7', 70, 'Star Miner', 'StarMinerPlayerBeta');
  const found = async (name, ...windows) => { const { controller } = pc(apps, () => [...windows, desk]); await controller.plan.apps(); return (await controller.plan.openWindows(name)).length; };
  assert.equal(await found('Star Miner Player', open), 1);
  assert.equal(await found('Moon Racer', win('7', 70, 'Moon Racer v1.2', 'MoonRacer-Win64')), 1);
  assert.equal(await found('Studio Code', win('7', 70, 'Studio', 'studio')), 0);
  assert.equal(await found('Moon Racer', win('7', 70, 'Level - Moon Racer Editor', 'MoonRacerEditor')), 0);
  assert.equal(await found('Moon Racer', win('7', 70, 'Moon Racer 2', 'MoonRacer2')), 0);
  const task = pc(apps, () => [desk, open]);
  assert.match((await task.plan({ do: 'open_app', target: 'Star Miner Player', new: false })).completed[0], /switched to/);
  assert.deepEqual(task.log, ['to 7']);
});
