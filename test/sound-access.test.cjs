const assert = require('node:assert/strict');
const test = require('node:test');
const { SoundAccess, Notices, microphoneAccess, speakerAccess, readConsent, readRegistry } = require('../src/sound-access.cjs');

const mic = (input) => microphoneAccess({ status: 'granted', ...input }).id;

test('each microphone problem is told apart', () => {
  assert.equal(mic({}), 'ok');
  assert.equal(mic({ consent: { device: 'Allow', apps: 'Allow', desktop: 'Allow' }, microphones: 1 }), 'ok');
  assert.equal(mic({ consent: { device: 'Deny', apps: 'Deny' } }), 'microphone-off');
  assert.equal(mic({ consent: { apps: 'Deny', desktop: 'Allow' } }), 'microphone-apps-off');
  assert.equal(mic({ consent: { desktop: 'Deny' } }), 'microphone-desktop-off');
  assert.equal(mic({ status: 'denied' }), 'microphone-apps-off');
  assert.equal(mic({ status: 'restricted' }), 'microphone-managed');
  assert.equal(mic({ microphones: 0 }), 'microphone-missing');
  assert.equal(mic({ error: 'NotFoundError' }), 'microphone-missing');
  assert.equal(mic({ error: 'NotReadableError', microphones: 1 }), 'microphone-busy');
});

test('a policy counts only when Windows refused, and a blocked microphone is not called busy', () => {
  assert.equal(mic({ consent: { managed: true } }), 'ok');
  assert.equal(mic({ consent: { managed: true }, error: 'NotAllowedError' }), 'microphone-managed');
  assert.equal(mic({ consent: { managed: true, apps: 'Deny' }, status: 'denied' }), 'microphone-managed');
  assert.equal(mic({ consent: { desktop: 'Deny' }, error: 'NotReadableError' }), 'microphone-desktop-off');
  assert.equal(mic({ error: 'NotAllowedError' }), 'ok');
  assert.equal(mic({ consent: { desktop: 'Deny' }, opened: true }), 'ok');
});

test('each speaker problem is told apart, and unknown is not a problem', () => {
  assert.equal(speakerAccess({ speakers: 0 }).id, 'speakers-missing');
  assert.equal(speakerAccess({ speakers: 1, muted: true, volume: 1 }).id, 'speakers-muted');
  assert.equal(speakerAccess({ speakers: 1, muted: false, volume: 0 }).id, 'speakers-muted');
  assert.equal(speakerAccess({ speakers: 1, muted: false, volume: 0.01, appMuted: true }).id, 'app-muted');
  assert.equal(speakerAccess({ speakers: 1, muted: false, volume: 0.4, appMuted: null }).id, 'ok');
  assert.equal(speakerAccess({}).id, 'ok');
});

test('every problem has a title, one sentence, and a settings page', () => {
  const results = [microphoneAccess({ status: 'denied' }), microphoneAccess({ microphones: 0 }), speakerAccess({ muted: true }), speakerAccess({ appMuted: true })];
  for (const { title, text, page } of results) {
    assert.ok(title && title.length < 64);
    assert.match(text, /^[^.]+\.$/);
    assert.match(page, /^ms-settings:(?:privacy-microphone|sound|apps-volume)$/);
  }
});

test('one problem is told at most once a week, also after a restart', () => {
  const day = 24 * 60 * 60_000, now = Date.now();
  let saved;
  const notices = new Notices(undefined, (shown) => { saved = shown; });
  assert.equal(notices.due({ id: 'ok' }, now), false);
  assert.equal(notices.due({ id: 'a' }, now), true);
  assert.equal(notices.due({ id: 'a' }, now + day), false);
  assert.equal(notices.due({ id: 'ok' }, now + day), false);
  assert.equal(notices.due({ id: 'a' }, now + 2 * day), false, 'It came back within the week');
  assert.equal(notices.due({ id: 'b' }, now + 2 * day), true);
  const restarted = new Notices(saved);
  assert.equal(restarted.due({ id: 'a' }, now + 6 * day), false);
  assert.equal(restarted.due({ id: 'a' }, now + 8 * day), true);
});

test('settings are read from the registry, and missing values stay unknown', async () => {
  const values = { 'HKLM/Value': 'Allow', 'HKCU/Value': 'Deny', 'HKLM/LetAppsAccessMicrophone': '0x2' };
  const consent = await readConsent(async (key, name) => key.endsWith('NonPackaged') ? undefined : values[key.slice(0, 4) + '/' + name]);
  assert.deepEqual(consent, { device: 'Allow', apps: 'Deny', desktop: undefined, managed: true });
});

test('the real registry reader finds a value and survives a missing one', { skip: process.platform !== 'win32' }, async () => {
  const key = 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion';
  assert.match(await readRegistry(key, 'CurrentBuild'), /^\d+$/);
  assert.equal(await readRegistry(key, 'WormDiveDoesNotExist'), undefined);
});

test('checks notify through what they are given and survive a helper that fails', async () => {
  const shown = [];
  let state = { speakers: 1, muted: true };
  const access = new SoundAccess({
    mediaStatus: () => 'granted', read: async () => undefined, notify: ({ id }) => shown.push(id),
    audio: async () => { if (!state) throw new Error('stopped'); return state; },
  });
  await access.speakers();
  await access.speakers();
  await access.microphone({ error: 'NotReadableError' });
  await access.microphone({ opened: true });
  state = null;
  assert.equal((await access.speakers()).id, 'ok');
  assert.equal((await access.microphone()).id, 'ok');
  assert.deepEqual(shown, ['speakers-muted', 'microphone-busy']);
});
