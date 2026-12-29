const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, choose } = require('../src/browsers.cjs');
const { parseCommand, openingStep, knowBrowsers } = require('../src/local-commands.cjs');

const chrome = '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --single-argument %1';
const firefox = '"C:\\Program Files\\Mozilla Firefox\\firefox.exe" -osint -url "%1"';

test('A search uses the engine that is chosen in the browser', () => {
  assert.deepEqual(start(chrome, { query: 'cats --incognito "x"\n%1' }), { file: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', args: ['? cats --incognito "x" %1'] });
  assert.deepEqual(start('C:\\Apps\\Other Browser\\b.exe --profile=2 -- "%1"', { query: 'cats' }), { file: 'C:\\Apps\\Other Browser\\b.exe', args: ['--profile=2', '? cats'] });
  assert.deepEqual(start(firefox, { query: 'cats' }), { file: 'C:\\Program Files\\Mozilla Firefox\\firefox.exe', args: ['-search', 'cats'] });
  assert.equal(start('"C:\\old.exe" %1', { query: 'cats' }), null, 'An unknown browser gets an address instead');
  assert.equal(start('', { query: 'cats' }), null);
});

test('A link opens in the browser the user names', () => {
  const url = 'https://example.com/?a=$&b=1';
  assert.deepEqual(start(chrome, { url }).args, [url]);
  assert.deepEqual(start(firefox, { url }).args, ['-osint', '-url', url]);
  const browsers = [{ name: 'Google Chrome' }, { name: 'Microsoft Edge', standard: true }, { name: 'Mozilla Firefox' }];
  assert.equal(choose(browsers).name, 'Microsoft Edge');
  assert.equal(choose(browsers, 'Chrome browser').name, 'Google Chrome');
  assert.equal(choose(browsers, 'firefox').name, 'Mozilla Firefox');
  assert.throws(() => choose(browsers, 'Netscape'), /not a browser on this PC\. Installed: Google Chrome/);
  assert.equal(choose([]), null);
});

test('A browser named inside a search is left to judgement', () => {
  knowBrowsers(['Google Chrome', 'Microsoft Edge']);
  try {
    for (const text of ['Search the web for cats in Chrome', 'google cats on Google Chrome', 'search the web for cats using my Edge browser', 'search google chrome for cats']) assert.equal(parseCommand(text), null, text);
    assert.deepEqual(parseCommand('search the web for restaurants in Rome'), [{ do: 'search_web', target: 'restaurants in Rome' }]);
    assert.equal(openingStep('google restaurants in'), null, 'A search waits for the whole sentence');
  } finally { knowBrowsers([]); }
});
