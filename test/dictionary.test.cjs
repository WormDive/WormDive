const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Dictionary } = require('../src/dictionary.cjs');
const { parseCommand } = require('../src/local-commands.cjs');
const { words } = require('../plugins/dictionary/plugin.json');

function dictionary(t) {
  const folder = mkdtempSync(join(tmpdir(), 'wormdive-words-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const made = new Dictionary(join(folder, 'words.json'));
  made.use(true, words);
  return made;
}

test('every entry of the plugin leads to something that needs no AI', (t) => {
  const made = dictionary(t);
  const fill = ({ say, means }, text) => text.replace('*', /volume|crank it/.test(say) ? '40' : means.startsWith('press') ? 'escape' : means.startsWith('draw') ? 'a circle' : 'Discord');
  for (const entry of words) {
    const said = fill(entry, entry.say);
    // Older versions still need an entry that the app has learned since. It has to mean the same there.
    const known = parseCommand(said);
    if (known) assert.deepEqual(known, parseCommand(fill(entry, entry.means)), said + ' means something else without the dictionary');
    assert.ok(made.understand(said, parseCommand), said);
    assert.ok(made.understand('Hey, can you ' + said + ' please?', parseCommand) || made.understand(said + ' please', parseCommand), said + ' in a polite sentence');
  }
  assert.equal(new Set(words.map(({ say }) => say)).size, words.length);
});

test('slang does what it means, and leaves everything else alone', (t) => {
  const made = dictionary(t), does = (text) => made.understand(text, parseCommand);
  assert.deepEqual(does('fire up Chrome'), parseCommand('open Chrome'));
  assert.deepEqual(does('yeet this tab and grab a screenshot'), parseCommand('close this tab and take a screenshot'));
  assert.deepEqual(does('kill the music'), parseCommand('pause the music'));
  assert.deepEqual(does('crank the volume to 40'), parseCommand('set the volume to 40'));
  assert.deepEqual(does('type yeet this tab'), parseCommand('type yeet this tab'));
  for (const text of ['Write a story about how to fire up a grill', 'What does yeet mean?', 'Tell Dan to kill the music', 'Find out who sang kill the lights']) assert.equal(does(text), null, text);
});

test('the user’s own words count in every request, but not in what is typed or sent', (t) => {
  const made = dictionary(t);
  assert.deepEqual(made.taught('When I say lab, I mean Visual Studio Code.'), { say: 'lab', means: 'Visual Studio Code' });
  assert.deepEqual(made.taught('By “the usual” I mean open Discord and Spotify'), { say: 'the usual', means: 'open Discord and Spotify' });
  assert.equal(made.taught('What do you mean when I say hello'), null);
  made.add(made.taught('When I say lab, I mean Visual Studio Code.'));
  made.add({ say: 'lights out', means: 'lock the PC' });
  assert.equal(made.meant('Open Lab, please'), 'Open Visual Studio Code, please');
  assert.equal(made.meant('open the label maker'), 'open the label maker');
  assert.equal(made.meant('open lab and type see you at the lab'), 'open Visual Studio Code and type see you at the lab');
  assert.deepEqual(parseCommand(made.meant('lights out')), parseCommand('lock the PC'));
  made.add({ say: 'LAB', means: 'Krita' });
  assert.equal(made.list().length, 2, 'A new meaning takes the place of the old one');
  const again = new Dictionary(made.file);
  assert.equal(again.meant('open lab'), 'open lab', 'Off until the plugin is on');
  again.use(true, []);
  assert.equal(again.meant('open lab'), 'open Krita');
  made.add({ say: 'uno', means: 'dos three' });
  made.add({ say: 'dos', means: 'uno' });
  assert.equal(made.meant('uno dos'), 'dos three uno', 'Entries do not run in circles');
  for (const entry of [{ say: 'it', means: 'x' }, { say: '', means: 'x' }, { say: 'a', means: 'x' }, { say: 'key', means: 'sk-proj-abcdefghijklmnop1234' }]) assert.throws(() => made.add(entry));
  made.remove(made.list()[0].id);
  assert.equal(made.list().length, 3);
});
