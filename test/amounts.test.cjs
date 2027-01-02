// Which number on the screen is which, what it is, and when it matters. All windows here are made up.
const assert = require('node:assert/strict');
const test = require('node:test');
const { Amounts, amountsIn, amountsOf, linesFromControls, saidOf } = require('../src/amounts.cjs');
const { kindByWords } = require('../src/amount-words.cjs');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { linesOf } = require('../src/game-words.cjs');
const { useSense } = require('../src/nearest.cjs');
const { WordSense } = require('../src/word-sense.cjs');

const built = path.join(__dirname, '../build/meaning'), ready = existsSync(path.join(built, 'words.bin'));

const STEP = 700;
// Lines as the reader of Windows gives them, in a window of 1600 by 900. parts: [text, x, y], with each word at its place.
const look = (...parts) => linesOf({ inside: { x: 0, y: 0, width: 1600, height: 900 }, words: parts.map(([text, x = 20, y = 20]) => {
  let at = x;
  const words = text.split(' ').map((word) => { const width = word.length * 12, made = { text: word, x: at, y, width, height: 20 }; at += width + 8; return made; });
  return { text, x, y, width: at - 8 - x, height: 20, words };
}) });
// Shows each of the screens once or several times, and gives everything that came of it.
function watch(amounts, screens, from = 0) {
  const all = { changes: [], calls: [], rounds: 0, at: from };
  for (const screen of screens) {
    const { changes, calls, round } = amounts.look(Array.isArray(screen[0]) ? look(...screen) : look([screen]), all.at);
    all.changes.push(...changes); all.calls.push(...calls); all.rounds += round ? 1 : 0;
    all.at += STEP;
  }
  return all;
}
const times = (screen, count = 3) => Array(count).fill(screen);
const read = (text, more) => amountsIn({ text, box: { x: 0, y: 0, width: 0.5, height: 0.03 }, ...more }).map(({ label, value, limit }) => [label, value, ...(limit === undefined ? [] : [limit])]);

test('separators, short forms, and limits are read in the ways that people write them', () => {
  for (const [text, ...wanted] of [
    ['Gold: 1,240', ['Gold', 1240]], ['Saldo: 1.240,50 €', ['Saldo', 1240.5]], ["Budget 1'240", ['Budget', 1240]], ['Solde 1\u202f240', ['Solde', 1240]], ['Total 1,00,000', ['Total', 100000]], ['Rate 0.125', ['Rate', 0.125]],
    ['Views 1.2k', ['Views', 1200]], ['2.5M views', ['views', 2_500_000]], ['Guthaben 3,4 Mio.', ['Guthaben', 3_400_000]], ['金币 3万', ['金币', 30000]], ['所持金 1.2万円', ['所持金', 12000]], ['ذهب ٣٤٥', ['ذهب', 345]], ['Монеты 5 тыс.', ['Монеты', 5000]],
    ['HP 40/100 MP 20/50', ['HP', 40, 100], ['MP', 20, 50]], ['120 Gold 45 Wood', ['Gold', 120], ['Wood', 45]], ['Step 3 of 7', ['Step', 3, 7]], ['3 von 7 Schritten', ['Schritten', 3, 7]], ['Шаг 12 из 30', ['Шаг', 12, 30]],
    ['Inbox (3)', ['Inbox', 3]], ['You have 3 new messages', ['You have new messages', 3]], ['Potion x5', ['Potion', 5]], ['Balance: -$40.25', ['Balance', -40.25]], ['Score 12O', ['Score', 120]],
    // What has just come is not how much there is, and a date is no amount.
    ['+50 gold'], ['12.01.2027'], ['no number here'],
    // Nobody can tell whether this is one number or two.
    ['1 200 coins'],
  ]) assert.deepEqual(read(text), wanted, text);
  assert.equal(amountsOf(look(['1 240 coins']))[0].value, 1240, 'The gap between the words says that it is one number');
});

test('a number without a name on its line takes the words beside it, and none when two are as near', () => {
  const label = (...parts) => amountsOf(look(...parts)).map((one) => one.label);
  assert.deepEqual(label(['Gold', 20, 20], ['120', 84, 20]), ['Gold']);
  assert.deepEqual(label(['Gold', 20, 20], ['120', 20, 44]), ['Gold']);
  assert.deepEqual(label(['120', 20, 20], ['Gold', 20, 44]), ['Gold']);
  assert.deepEqual(label(['Gold', 20, 20], ['120', 20, 44], ['Wood', 20, 68]), ['']);
  assert.deepEqual(label(['Gold', 20, 20], ['120', 900, 600]), ['']);
});

test('what a number is comes from its words in many languages, and unclear words stay unknown', () => {
  for (const [kind, ...labels] of [['stock', 'Gold', 'Münzen', 'Munición', 'Solde', 'Деньги', 'Баланс', '金币', '弾薬', '골드'], ['points', 'Score', 'Punkte', 'Puntuación', 'Очки', 'スコア', '점수'], ['limit', 'Mana', 'Energie', 'Mochila', '背包', '인벤토리'],
    ['progress', 'Level', 'Stufe', 'Nivel', 'Уровень', 'レベル', 'Unread messages'], ['clock', 'Time left', 'Zeit', '时间']]) for (const label of labels) assert.equal(kindByWords(label)?.kind, kind, label);
  for (const label of ['', 'Anna', 'High score', 'Room', 'Gold level', '마을', 'Rekord']) assert.equal(kindByWords(label), null, label);
});

test('other words for the same are understood by their meaning, and others are left alone', { skip: !ready }, () => {
  useSense(new WordSense(built));
  try {
    for (const [label, kind] of [['Golden coins', 'stock'], ['Remaining funds', 'stock'], ['Points earned', 'points'], ['Magic', null], ['Deaths', null], ['Temperature', null], ['Anna', null], ['Followers', null], ['Price', null], ['Page', null]]) assert.equal(kindByWords(label)?.kind ?? null, kind, label);
  } finally { useSense(null); }
});

test('misread digits do not count, also when they are read twice', () => {
  const amounts = new Amounts();
  const { changes } = watch(amounts, ['Gold 1280', 'Gold 1280', 'Gold 1260', 'Gold 1280', 'Gold 12800', 'Gold 12800', 'Gold 1280', 'Gold 128', 'Gold 128', 'Gold 128', 'Gold 1280', 'Gold 7', 'Gold 1280']);
  assert.deepEqual(changes, []);
  assert.equal(amounts.get('gold').value, 1280);
  // What stays is true after all.
  assert.deepEqual(watch(amounts, times('Gold 1260', 2), 20_000).changes.map(({ to }) => to), [1260]);
});

test('a number that never stands still is followed in large and small steps', () => {
  const up = new Amounts(), down = new Amounts();
  watch(up, [0, 0, 50, 100, 150, 200, 250, 250].map((value) => 'Score ' + value));
  watch(down, [30, 30, 29, 20, 28, 27, 26, 25, 25].map((value) => 'Ammo ' + value));
  assert.equal(up.get('score').value, 250);
  assert.equal(down.get('ammo').value, 25, 'The 20 was misread');
});

test('a purchase is no loss, and points that get less are one', () => {
  const amounts = new Amounts(), { changes } = watch(amounts, [...times([['Gold 500'], ['Score 300', 20, 80]]), ...times([['Gold 380'], ['Score 300', 20, 80]], 4), ...times([['Gold 380'], ['Score 250', 20, 80]], 4)]);
  assert.deepEqual(changes.map(({ name, what, change, loss }) => [name, what, change, loss]), [['Gold', 'spent', -120, false], ['Score', 'fell', -50, true]]);
});

test('what nobody knows is neither a loss nor a stock', () => {
  const amounts = new Amounts(), { changes, calls } = watch(amounts, [...times('Zorb 500'), ...times('Zorb 380', 4)]);
  assert.deepEqual(changes.map(({ kind, what, loss }) => [kind, what, loss]), [[null, 'fell', null]]);
  assert.deepEqual(calls, []);
  assert.equal(amounts.told(0), '');
});

test('points that are spent again and again are a stock, and a number between the same ends has a limit', () => {
  const points = new Amounts(), zorb = new Amounts();
  const show = (amounts, name, values) => watch(amounts, values.flatMap((value) => times(name + ' ' + value, 4)));
  show(points, 'Points', [100, 180, 90, 200, 120, 260, 150, 330]);
  assert.equal(points.get('points').kind, 'stock');
  show(zorb, 'Zorb', [100, 60, 100, 40, 100, 70, 100]);
  assert.deepEqual([zorb.get('zorb').kind, zorb.get('zorb').limit], ['limit', 100]);
});

test('a refill, and the rounds in reserve behind the loaded ones', () => {
  const amounts = new Amounts(), { changes, calls } = watch(amounts, [...times('Mana 90/100', 3), ...times('Mana 20/100', 4), ...times('Mana 100/100', 4)]);
  assert.deepEqual(changes.map(({ what }) => what), ['spent', 'refill']);
  assert.deepEqual(calls, [], 'Energy comes and goes, and that is no reason to ask');
  const ammo = new Amounts(), seen = watch(ammo, [...times('Ammo 30/90', 3), ...times('Ammo 4/90', 4), ...times('Ammo 30/64', 4), ...times('Ammo 3/64', 4), ...times('Ammo 30/37', 4)]);
  assert.equal(ammo.get('ammo').limit, null);
  assert.deepEqual(seen.calls, [], 'There is enough in reserve');
  const low = watch(ammo, [...times('Ammo 2/37', 4), ...times('Ammo 30/9', 4)], 90_000);
  assert.deepEqual(low.calls.map(({ what }) => what), ['low']);
});

test('the AI hears only when a limit matters, once, and not about what was so from the start', () => {
  const bag = new Amounts(), first = watch(bag, [...times('Bag 17/20'), ...times('Bag 18/20', 3), ...times('Bag 20/20', 6)]);
  assert.deepEqual(first.calls, [{ name: 'Bag', what: 'full', value: 20, limit: 20 }]);
  assert.deepEqual(watch(bag, [...times('Bag 19/20'), ...times('Bag 20/20')], 100_000).calls, [], 'It was hardly emptied');
  assert.deepEqual(watch(bag, [...times('Bag 2/20', 4), ...times('Bag 20/20', 4)], 200_000).calls.map(({ what }) => what), ['full']);
  assert.deepEqual(watch(new Amounts(), times('Bag 20/20', 6)).calls, []);
  assert.deepEqual(watch(new Amounts(), [...times('Stufe 4'), ...times('Stufe 5')]).calls.map(({ name, what }) => [name, what]), [['Stufe', 'up']]);
  assert.deepEqual(watch(new Amounts(), [...times('XP 95/100'), ...times('XP 5/150', 5)]).calls.map(({ what }) => what), ['up']);
  const budget = new Amounts();
  assert.deepEqual(budget.tell(['Spent: at 500']), []);
  assert.deepEqual(watch(budget, [...times('Spent $420'), ...times('Spent $470', 4), ...times('Spent $512', 4), ...times('Spent $530', 4)]).calls.map(({ what, value }) => [what, value]), [['reached', 512]]);
});

test('a new round is nothing lost, whether somebody says it or several numbers begin again', () => {
  const amounts = new Amounts(), screen = (score, xp, gold) => [['Score ' + score], ['XP ' + xp, 20, 80], ['Gold ' + gold, 20, 140]];
  const { changes, rounds } = watch(amounts, [...times(screen(0, 0, 50)), ...times(screen(40, 30, 50), 4), ...times(screen(90, 70, 50), 4), ...times(screen(0, 0, 50), 5)]);
  assert.equal(rounds, 1);
  assert.deepEqual(changes.slice(-2).map(({ what, loss }) => [what, loss]), [['reset', false], ['reset', false]]);
  const told = new Amounts(), before = watch(told, [...times('Gold 50'), ...times('Gold 400', 4)]);
  told.round(before.at);
  assert.deepEqual(watch(told, times('Gold 50', 4), before.at).changes.map(({ what, loss }) => [what, loss]), [['reset', false]]);
  // Two stocks that are used up together are a large purchase.
  const both = new Amounts(), pair = (gold, wood) => [['Gold ' + gold], ['Wood ' + wood, 20, 80]];
  assert.equal(watch(both, [...times(pair(0, 0)), ...times(pair(100, 60), 4), ...times(pair(0, 0), 5)]).rounds, 0);
});

test('numbers keep what they are when they change place, and side by side they stay apart', () => {
  const amounts = new Amounts();
  watch(amounts, [...times([['Gold 120 Wood 45 Stone 3']]), ...times([['Stone 3', 20, 20], ['Wood 45', 700, 500], ['Gold 110', 300, 800]], 3)]);
  assert.deepEqual(['gold', 'wood', 'stone'].map((name) => amounts.get(name).value), [110, 45, 3]);
  assert.equal(amounts.tracks.length, 3);
  // Two of the same name are told apart by their places, but the name alone does not say which one is meant.
  const two = new Amounts(), { changes } = watch(two, [...times([['HP 80/100', 20, 20], ['HP 60/100', 1400, 20]]), ...times([['HP 80/100', 20, 20], ['HP 30/100', 1400, 20]], 4)]);
  assert.deepEqual(changes.map(({ from, to }) => [from, to]), [[60, 30]]);
  assert.equal(two.get('hp'), null);
  // Another menu in the same place shows another number.
  const menu = new Amounts();
  assert.deepEqual(watch(menu, [...times('Gold 120'), ...times('Wood 7', 4)]).changes, []);
  assert.equal(menu.get('wood').value, 7);
});

test('the AI says once what a number is, by its name or by what it shows, and that is kept without any value', () => {
  for (const [text, wanted] of [['Zorb: stock', { name: 'Zorb', kind: 'stock' }], ['1240: gems', { now: 1240, name: 'gems', kind: 'stock' }], ['Arrows: stock, low 10', { name: 'Arrows', kind: 'stock', watch: 'low', at: 10 }], ['Satchel: room', { name: 'Satchel', kind: 'limit', watch: 'full' }],
    ['7: level', { now: 7, name: 'level', kind: 'progress', watch: 'up' }], ['Q: costs 30 mana', { ability: 'Q', much: 30, of: 'mana' }], ['nothing', null], ['Password: stock', null]]) assert.deepEqual(saidOf(text), wanted, text);
  const amounts = new Amounts(), at = watch(amounts, times([['1240', 800, 20], ['55', 1200, 20], ['55', 1400, 20], ['Zorb 9', 20, 500]])).at;
  assert.deepEqual(amounts.tell(['1240: gems', '55: wood', '999: gold', 'Zorb: points']), ['55: wood', '999: gold']);
  assert.equal(amounts.told(at), 'gems 1240, Zorb 9');
  const kept = JSON.parse(JSON.stringify(amounts.kept()));
  assert.doesNotMatch(JSON.stringify(kept.amounts.map(({ box, ...one }) => one)), /\d/);
  const again = new Amounts({ saved: kept });
  watch(again, times([['870', 812, 20], ['Zorb 2', 900, 700]]));
  assert.deepEqual([again.get('gems').value, again.get('gems').kind, again.get('zorb').kind], [870, 'stock', 'points']);
  assert.doesNotThrow(() => new Amounts({ saved: { amounts: [null, { name: 5 }, { name: 'a', kind: 'x' }], costs: [7, { ability: 'Q', of: 'mana', much: -1 }] } }));
});

test('an ability is held back only when its cost is known and missing', () => {
  const amounts = new Amounts();
  let at = 0, mana = 100;
  const show = (count = 3) => { for (let i = 0; i < count; i++, at += STEP) amounts.look(look(['Mana ' + mana + '/100']), at); };
  show();
  for (let i = 0; i < 3; i++) {
    assert.equal(amounts.affords('Q', at), null, 'Once or twice can be chance');
    // E costs nothing.
    amounts.used('E', at); show(4);
    amounts.used('Q', at); mana -= 30; show(5);
  }
  assert.equal(amounts.affords('Q', at), false);
  assert.equal(amounts.affords('E', at), null);
  assert.deepEqual(amounts.withhold(['Q', 'E'], at), ['Q']);
  assert.equal(amounts.affords('Q', at + 15_500), null, 'An old reading holds nothing back');
  at += 15_000; show(2);
  assert.deepEqual(amounts.withhold(['Q'], at), [], 'One try, in case the cost is wrong');
  mana = 60; show(4);
  assert.equal(amounts.affords('Q', at), true);
  assert.deepEqual(amounts.kept().costs, [{ ability: 'Q', of: 'Mana', much: 30 }]);
  const said = new Amounts();
  said.tell(['R: costs 50 mana']);
  watch(said, times('Mana 20/100'));
  assert.equal(said.affords('R', STEP * 3), false);
});

test('what an app reports counts at once, and hidden or secret values are not looked at', () => {
  const inside = { x: 100, y: 100, width: 800, height: 600 }, control = (name, more) => ({ name, x: 120, y: 120, width: 200, height: 20, ...more });
  const lines = linesFromControls([control('Unread', { value: '12' }), control('Code', { value: '5521', secret: true, y: 200 }), control('Gold 5', { hidden: true })], inside);
  assert.deepEqual(lines.map(({ text }) => text), ['Unread: 12', 'Code']);
  const amounts = new Amounts();
  amounts.look(lines, 0, { exact: true });
  assert.equal(amounts.get('unread').value, 12);
  amounts.look(linesFromControls([control('Unread', { value: '9' })], inside), 5000, { exact: true });
  assert.equal(amounts.get('unread').value, 9);
  // Names in other programs can be private, so only what the AI said is kept there.
  assert.deepEqual(amounts.kept(), { amounts: [], costs: [] });
});

test('a full screen of numbers costs little', () => {
  const amounts = new Amounts(), cells = Array.from({ length: 300 }, (_, i) => [String(i * 7), 20 + i % 15 * 100, 20 + Math.floor(i / 15) * 40]), lines = look(...cells), began = performance.now();
  for (let i = 0; i < 20; i++) amounts.look(lines, i * STEP);
  assert.ok((performance.now() - began) / 20 < 40, 'One look takes a few milliseconds');
  assert.ok(amounts.tracks.length <= 40);
});
