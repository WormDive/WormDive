const test = require('node:test');
const assert = require('node:assert/strict');
const { pronounce, plainWords } = require('../src/pronounce.cjs');

const list = { open: 'ˈOpᵊn', want: 'wˈɑnt', file: 'fˈIl', note: 'nˈOt', worm: 'wˈɜɹm', dive: 'dˈIv', p: 'pˈi', d: 'dˈi', f: 'ˈɛf', stop: 'stˈɑp' };
const lookup = (word) => list[word];

test('Numbers, money, times, and years are read as words', () => {
  for (const [text, words] of Object.entries({
    '3 files': 'three files', '1,250,000': 'one million two hundred fifty thousand', 'in 2026': 'in twenty twenty six', '2005': 'two thousand five',
    '$4.50': 'four dollars and fifty', 'at 3:05': 'at three oh five', '21st': 'twenty first', '7.25%': 'seven point two five percent', '007': 'zero zero seven',
    'notes.md': 'notes dot md', 'WormDive': 'Worm Dive', 'C:\\my_file': 'C: my file',
  })) assert.equal(plainWords(text), words, text);
});

test('Words outside the list still get a sound', () => {
  assert.equal(pronounce('Opened.', lookup), 'ˈOpᵊnd.');
  assert.equal(pronounce('wanted stopped', lookup), 'wˈɑntᵻd stˈɑpt');
  assert.equal(pronounce('PDFs', lookup), 'pˈi dˈi ˈɛfs');
  assert.equal(pronounce("WormDive's wormdive", lookup), 'wˈɜɹm dˈIvz wˈɜɹmdˌIv');
  for (const word of ['Zyglorp', 'naïve', 'Kowalski', 'xbox']) assert.match(pronounce(word, lookup), /\S{3,}/, word);
});
