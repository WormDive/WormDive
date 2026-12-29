const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Attached, pictures, about } = require('../src/attached.cjs');
const { configFor, prepare } = require('../src/providers.cjs');

const picture = (name = 'cat.png') => ({ name, type: 'image/png', mime: 'image/png', file: new Uint8Array([1, 2, 3]), small: new Uint8Array([4, 5]) });
const folder = (t) => {
  const place = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-attached-'));
  t.after(() => fs.rmSync(place, { recursive: true, force: true }));
  return path.join(place, 'attached');
};

test('an attached picture is kept as a file inside its own folder, whatever its name says', (t) => {
  const place = folder(t), attached = new Attached(place);
  const kept = attached.keep([picture('..\\..\\evil:name?.png'), picture('')]);
  for (const { file } of kept) assert.equal(path.dirname(file), place);
  assert.deepEqual([...fs.readFileSync(kept[0].file)], [1, 2, 3]);
  assert.equal(kept[0].image, Buffer.from([4, 5]).toString('base64'));
  assert.equal(kept[1].name, 'Picture');
  assert.ok(about(kept).includes(kept[0].file));
  new Attached(place);
  assert.equal(fs.existsSync(kept[0].file), false);
});

test('a follow-up about the picture gets it again, but not another request or a late one', (t) => {
  const attached = new Attached(folder(t)), now = Date.now();
  attached.last = { pictures: ['p'], at: now };
  assert.deepEqual(attached.later('what color is it?', now + 1000), ['p']);
  assert.equal(attached.later('open Spotify', now + 1000), undefined);
  assert.equal(attached.later('what color is it?', now + 700_000), undefined);
});

test('too many pictures and other kinds of files are refused', () => {
  assert.equal(pictures.safeParse([picture()]).success, true);
  assert.equal(pictures.safeParse(Array(5).fill(picture())).success, false);
  assert.equal(pictures.safeParse([{ ...picture(), type: 'image/svg+xml' }]).success, false);
});

for (const provider of ['openai', 'anthropic', 'nous']) test(provider + ' keeps an attached picture when a newer screen replaces the old one', () => {
  const history = [{ text: 'task', image: 'OLDSCREEN', pictures: [{ image: 'GIVEN', mime: 'image/png' }] }, { results: [{ id: 'c', text: 'seen', image: 'NEWSCREEN' }] }];
  const config = configFor(provider, { model: 'm' }, 'k'), sent = JSON.stringify(prepare(config, history, 's', []));
  assert.match(sent, /GIVEN/);
  assert.match(sent, /NEWSCREEN/);
  assert.doesNotMatch(sent, /OLDSCREEN/);
  assert.doesNotMatch(JSON.stringify(prepare({ ...config, blind: true }, history, 's', [])), /GIVEN/);
});
