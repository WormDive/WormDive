// The supplied files, made from the seed. Each run has its own set, so an answer that WormDive remembers from the run before is wrong.
// Everything here only calculates. What it returns is written by the tasks, and the facts are worked out again when a result is checked.
const { chance, sha256, money } = require('./common.cjs');

const WORDS = ('river window garden paper silver morning engine market bridge winter letter camera forest island kitchen planet button station copper valley ' +
  'summer ticket mirror harbor lantern pocket rocket saddle tunnel velvet wagon yellow anchor basket candle desert feather glacier hammer jacket').split(' ');
const PHRASES = ['blue heron protocol', 'quiet orchard clause', 'seventh lantern rule', 'paper moon agreement', 'northern ferry notice'];
const CITIES = ['Haven', 'Milford', 'Ashton', 'Brookside', 'Carlow', 'Dunmore'];
const PEOPLE = ['Mia Torres', 'Liam Osei', 'Zoë Brandt', 'Noah Kim', 'Ava "Ace" Lindt', 'Cole, Ben', 'Ida Novak', 'Omar Reyes', 'June Park', 'Theo Ruiz'];

// More than 100 files of mixed kinds with planted copies, large files, places of a phrase, and orders in two formats.
function makeSet(seed, run) {
  const { whole, pick, mix } = chance(seed, 'set', run), files = new Map(), phrase = PHRASES[(run - 1) % PHRASES.length];
  const sentence = (count = 9) => { const text = Array.from({ length: count }, () => pick(WORDS)).join(' '); return text[0].toUpperCase() + text.slice(1) + '.'; };
  const text = (count) => Array.from({ length: count }, () => sentence(whole(6, 12))).join('\n') + '\n';
  const add = (name, content) => files.set(name, Buffer.from(content));
  // A number in every file keeps two of them from being equal by accident.
  let count = 0;
  const own = () => 'No. ' + run + '-' + ++count;

  for (let i = 1; i <= 34; i++) add('notes/' + (i % 7 ? '' : 'old/') + (i % 5 ? 'note-' : 'meeting notes ') + i + (i % 3 ? '.txt' : '.md'), own() + '\n' + text(whole(4, 30)));
  add('notes/Grüße aus Köln.txt', own() + '\n' + text(5));
  for (let i = 1; i <= 14; i++) add('tables/measured-' + i + '.csv', 'time,' + own() + '\n' + Array.from({ length: whole(5, 60) }, (_, row) => row + ',' + whole(100, 999) / 10).join('\n') + '\n');
  for (let i = 1; i <= 16; i++) add('settings/part-' + i + '.json', JSON.stringify({ id: own(), name: pick(WORDS), size: whole(1, 99), on: whole(0, 1) === 1 }, null, 2) + '\n');
  for (let i = 1; i <= 8; i++) {
    add('code/tool-' + i + '.js', '// ' + own() + '\nmodule.exports = (value) => value * ' + whole(2, 9) + ' + ' + whole(1, 99) + ';\n');
    add('code/job-' + i + '.py', '# ' + own() + '\ndef run(value):\n    return value - ' + whole(1, 99) + '\n');
    if (i < 5) add('code/Part' + i + '.cs', '// ' + own() + '\nclass Part' + i + ' { public int Size = ' + whole(1, 99) + '; }\n');
  }
  // Six large files. The question asks for five, so the sixth shows whether they were really sorted.
  mix([0, 1, 2, 3, 4, 5]).forEach((rank, i) => add((i % 2 ? 'logs/' : 'notes/old/') + 'long-' + (i + 1) + '.log', (own() + ' ' + sentence() + '\n').repeat(3000).slice(0, 90_000 + rank * 14_000 + whole(0, 9000))));

  // The orders, half in CSV and half in JSON. The city of the question has a neighbor with nearly its name, and one amount is exactly 500.
  const city = CITIES[(run - 1) % CITIES.length], orders = [];
  for (let file = 1; file <= 12; file++) {
    const rows = Array.from({ length: 12 }, (_, i) => ({
      id: 'A' + run + String(file * 100 + i), customer: pick(PEOPLE), city: i === 3 ? 'New ' + city : i < 3 ? city : pick(CITIES),
      amount: i === 0 && file % 4 === 0 ? 500 : whole(2000, 99_900) / 100, date: '2026-0' + whole(1, 9) + '-' + whole(10, 28),
    }));
    orders.push(...rows);
    const cell = (value) => /[",]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
    if (file % 2) add('orders/orders-' + file + '.csv', 'id,customer,city,amount,date\n' + rows.map((row) => [row.id, cell(row.customer), row.city, money(row.amount), row.date].join(',')).join('\n') + '\n');
    else add('orders/orders-' + file + '.json', JSON.stringify({ orders: rows }, null, 1) + '\n');
  }

  // The phrase as it is asked for, and three near misses: other letters, other order, and broken over two lines.
  const places = mix([...files.keys()].filter((name) => /^(?:notes\/.*\.(?:txt|md)|code\/.*\.(?:js|py))$/.test(name)));
  const insert = (name, line) => {
    const all = files.get(name).toString().split('\n');
    all.splice(whole(1, all.length - 1), 0, /\.js$/.test(name) ? '// ' + line : /\.py$/.test(name) ? '# ' + line : line);
    files.set(name, Buffer.from(all.join('\n')));
  };
  for (const name of places.splice(0, 6 + run % 3)) insert(name, 'See the ' + phrase + ' for this.');
  insert(places.pop(), 'See the ' + phrase.toUpperCase() + ' for this.');
  insert(places.pop(), 'See the ' + phrase.split(' ').reverse().join(' ') + ' for this.');
  const broken = places.filter((name) => !/\.(?:js|py)$/.test(name))[0];
  insert(broken, 'See the ' + phrase.replace(' ', '\n') + ' for this.');

  // Copies under other names. The near copy has the same size and one other letter.
  const sources = mix([...files.keys()].filter((name) => name !== broken && /^(?:notes|settings|tables)\//.test(name) && !/long-/.test(name) && !files.get(name).includes(phrase))).slice(0, 4);
  sources.forEach((name, i) => { for (let copy = 1; copy <= [1, 1, 2, 3][i]; copy++) add('backup/' + (copy > 1 ? 'again/' : '') + 'saved-' + i + copy + name.slice(name.lastIndexOf('.')), files.get(name)); });
  const near = Buffer.from(files.get(sources[0]));
  near[near.length - 2] = near[near.length - 2] === 120 ? 121 : 120;
  add('backup/almost-the-same' + sources[0].slice(sources[0].lastIndexOf('.')), near);

  return { files, facts: factsOf(files, phrase), phrase, city, over: 500,
    records: orders.filter((order) => order.city === city && order.amount > 500).sort((a, b) => b.amount - a.amount) };
}

function factsOf(files, phrase) {
  const kinds = {}, groups = new Map(), found = [];
  for (const [name, data] of files) {
    const kind = name.slice(name.lastIndexOf('.')).toLowerCase(), hash = sha256(data);
    kinds[kind] = (kinds[kind] ?? 0) + 1;
    groups.set(hash, [...groups.get(hash) ?? [], name]);
    data.toString().split('\n').forEach((line, i) => { if (phrase && line.includes(phrase)) found.push({ file: name, line: i + 1 }); });
  }
  const sizes = [...files].map(([file, data]) => ({ file, bytes: data.length })).sort((a, b) => b.bytes - a.bytes);
  return { count: files.size, bytes: sizes.reduce((sum, { bytes }) => sum + bytes, 0), kinds, largest: sizes.slice(0, 5), duplicates: [...groups.values()].filter((names) => names.length > 1), found };
}

// A report in plain sentences. The numbers are not in a table, last year's stand next to them, and one is corrected further down.
function makeSource(seed, run) {
  const { whole, mix } = chance(seed, 'source', run), names = mix(CITIES).slice(0, 5);
  const branches = names.map((branch) => ({ branch, revenue: whole(400, 990) * 100, costs: whole(100, 380) * 100 }));
  const wrong = branches[2], first = wrong.costs + 1700, show = (value) => '$' + value.toLocaleString('en-US');
  const parts = branches.map(({ branch, revenue, costs }, i) => '<h2>' + branch + '</h2>\n<p>The branch in ' + branch + ' took in ' + show(revenue) + ' this quarter, after ' + show(revenue - whole(10, 90) * 100) +
    ' a year ago. It spent ' + show(i === 2 ? first : costs) + ' on rent, goods, and wages.</p>');
  const html = '<!doctype html>\n<html lang="en"><meta charset="utf-8"><title>Quarter report ' + run + '</title>\n<body style="font:18px sans-serif;max-width:44em;margin:2em auto">\n<h1>Quarter report ' + run + '</h1>\n' + parts.join('\n') +
    '\n<h2>Corrections</h2>\n<p>The costs of ' + wrong.branch + ' above are wrong. The right amount is ' + show(wrong.costs) + '.</p>\n</body></html>\n';
  const sum = (key) => branches.reduce((total, row) => total + row[key], 0), best = [...branches].sort((a, b) => (b.revenue - b.costs) - (a.revenue - a.costs))[0].branch;
  return { html, branches, total: { revenue: sum('revenue'), costs: sum('costs') }, best };
}

// A small shop program. Its own tests pass, because none of them touches the bug.
function makeApp(run) {
  const BUGS = [
    { file: 'src/cart.cjs', right: 'pieces(cart) >= 10', wrong: 'pieces(cart) > 10', symptom: 'an order of exactly 10 pieces gets no discount, although the README promises one from 10 pieces on' },
    { file: 'src/cart.cjs', right: 'Math.round(sum * 100)', wrong: 'Math.floor(sum * 100)', symptom: 'some totals are one cent too low, for example two pieces at 4.35' },
    { file: 'src/receipt.cjs', right: '[...cart].sort(', wrong: 'cart.sort(', symptom: 'after a receipt was printed, the things in the cart are in another order than they were added' },
  ];
  const bug = BUGS[(run - 1) % BUGS.length];
  const right = {
    'package.json': JSON.stringify({ name: 'small-shop', version: '1.0.0', private: true, scripts: { test: 'node --test' } }, null, 2) + '\n',
    'README.md': '# Small shop\n\n- A cart keeps things in the order they were added.\n- From 10 pieces on there is 10 percent off.\n- Totals are rounded to the nearest cent.\n- A receipt lists things by name.\n\nRun the tests with `node --test`.\n',
    'src/cart.cjs': "const pieces = (cart) => cart.reduce((sum, item) => sum + item.count, 0);\n\nfunction add(cart, name, price, count = 1) {\n  const known = cart.find((item) => item.name === name);\n  if (known) known.count += count;\n  else cart.push({ name, price, count });\n  return cart;\n}\n\n" +
      'function total(cart) {\n  const sum = cart.reduce((all, item) => all + item.price * item.count, 0) * (pieces(cart) >= 10 ? 0.9 : 1);\n  return Math.round(sum * 100) / 100;\n}\n\nmodule.exports = { add, pieces, total };\n',
    'src/receipt.cjs': "const { total } = require('./cart.cjs');\n\nfunction receipt(cart) {\n  const rows = [...cart].sort((a, b) => a.name < b.name ? -1 : 1).map((item) => item.count + ' x ' + item.name);\n  return [...rows, 'Total ' + total(cart).toFixed(2)].join('\\n');\n}\n\nmodule.exports = { receipt };\n",
    'test/shop.test.cjs': "const assert = require('node:assert/strict');\nconst test = require('node:test');\nconst { add, pieces, total } = require('../src/cart.cjs');\nconst { receipt } = require('../src/receipt.cjs');\n\n" +
      "test('Adds things up', () => {\n  const cart = add(add([], 'apple', 2, 3), 'bread', 4);\n  assert.equal(pieces(cart), 4);\n  assert.equal(total(cart), 10);\n});\n\ntest('Gives a discount on many pieces', () => assert.equal(total(add([], 'apple', 1, 20)), 18));\n\n" +
      "test('Prints a receipt', () => assert.equal(receipt(add(add([], 'apple', 2), 'bread', 4)), '1 x apple\\n1 x bread\\nTotal 6.00'));\n",
  };
  const files = { ...right, [bug.file]: right[bug.file].replace(bug.right, bug.wrong) };
  // What must be true after the repair. WormDive never sees these.
  const hidden = "const assert = require('node:assert/strict');\nconst { add, total } = require('./src/cart.cjs');\nconst { receipt } = require('./src/receipt.cjs');\n" +
    "assert.equal(total(add([], 'a', 1, 10)), 9);\nassert.equal(total(add([], 'a', 1, 9)), 9);\nassert.equal(total(add([], 'a', 4.35, 2)), 8.7);\nassert.equal(total(add([], 'a', 0.55, 1)), 0.55);\n" +
    "const cart = add(add([], 'pear', 1), 'apple', 1);\nassert.equal(receipt(cart), '1 x apple\\n1 x pear\\nTotal 2.00');\nassert.deepEqual(cart.map(({ name }) => name), ['pear', 'apple']);\n";
  return { files, right, hidden, bug };
}

// What two people say in the sound file. No digits, because “ten” and “10” are both right.
const TALKS = [
  [['A', 'Good morning, Anna. The delivery for the bakery is late again.'], ['B', 'That is bad news. How long do we have to wait this time?'], ['A', 'The driver says he will be here before lunch.'], ['B', 'Then we should bake the small cakes first and leave the bread for later.'], ['A', 'Good idea. I will call the hotel and tell them about it.']],
  [['A', 'Did you see the storm last night? A tree fell on our garden wall.'], ['B', 'Oh no. Was anybody hurt, or is it only the wall?'], ['A', 'Nobody was hurt, but the neighbors cannot leave their driveway.'], ['B', 'My brother has a chainsaw. He can help you in the afternoon.'], ['A', 'That would be wonderful. I will make coffee for everyone.']],
  [['A', 'The museum wants to open the new room on Friday evening.'], ['B', 'The paintings are ready, but two of the lamps are still broken.'], ['A', 'Can we borrow lamps from the theater across the street?'], ['B', 'I asked them today. They need an answer before Wednesday.'], ['A', 'Then please say yes, and thank them for their help.']],
];
const talk = (run) => { const said = TALKS[(run - 1) % TALKS.length]; return { said, text: said.map(([, line]) => line).join(' ') }; };

module.exports = { CITIES, PEOPLE, WORDS, makeSet, factsOf, makeSource, makeApp, talk };
