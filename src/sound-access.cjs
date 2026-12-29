const path = require('node:path');
const { execFile } = require('node:child_process');

const PRIVACY = 'ms-settings:privacy-microphone';
const SOUND = 'ms-settings:sound';
const MIXER = 'ms-settings:apps-volume';
const CONSENT = 'Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone';
const OK = { id: 'ok' };

const problems = {
  'microphone-off': { title: 'Microphone access is off', text: 'Click here and turn on microphone access for this device.', page: PRIVACY },
  'microphone-apps-off': { title: 'Apps may not use the microphone', text: 'Click here and let apps access your microphone, desktop apps included.', page: PRIVACY },
  'microphone-desktop-off': { title: 'Desktop apps may not use the microphone', text: 'Click here, scroll down, and let desktop apps access your microphone.', page: PRIVACY },
  'microphone-managed': { title: 'Your organization blocks the microphone', text: 'Ask the person who manages this PC to let apps use the microphone.', page: PRIVACY },
  'microphone-missing': { title: 'No microphone found', text: 'Connect a microphone or headset, or click here to check that it is turned on.', page: SOUND },
  'microphone-busy': { title: 'The microphone does not respond', text: 'Close other apps that use it or plug it in again, or click here to choose another one.', page: SOUND },
  'speakers-missing': { title: 'No speakers found', text: 'Connect speakers or a headset, or click here to check that they are turned on.', page: SOUND },
  'speakers-muted': { title: 'Your sound is off', text: 'Unmute your speakers or turn up the volume to hear WormDive, or click here to open sound settings.', page: SOUND },
  'app-muted': { title: 'WormDive is muted', text: 'Click here and turn up WormDive in the volume mixer.', page: MIXER },
};
const problem = (id) => ({ id, ...problems[id] });

// One registry value, or undefined when it is absent or cannot be read. It only reads.
function readRegistry(key, name) {
  const file = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  return new Promise((resolve) => execFile(file, ['query', key, '/v', name], { windowsHide: true, timeout: 5000 }, (error, output) =>
    resolve(error ? undefined : /\sREG_\w+\s+(.*?)\s*$/m.exec(output)?.[1])));
}

async function readConsent(read = readRegistry) {
  const [device, apps, desktop, policy] = await Promise.all([
    read('HKLM\\' + CONSENT, 'Value'), read('HKCU\\' + CONSENT, 'Value'), read('HKCU\\' + CONSENT + '\\NonPackaged', 'Value'),
    read('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\AppPrivacy', 'LetAppsAccessMicrophone'),
  ]);
  return { device, apps, desktop, managed: Number(policy) === 2 };
}

// status: from Electron. error: the name of the getUserMedia error. opened: it just worked, which outranks every setting.
function microphoneAccess({ status, consent = {}, microphones, error, opened }) {
  if (opened) return OK;
  // The policy is written for Store apps, so it counts only when something was refused.
  const refused = ['denied', 'restricted'].includes(status);
  if (consent.managed && (refused || error === 'NotAllowedError')) return problem('microphone-managed');
  // Blocked comes first: Windows can also report a blocked microphone as one that does not respond.
  if (consent.device === 'Deny') return problem('microphone-off');
  if (consent.apps === 'Deny') return problem('microphone-apps-off');
  if (consent.desktop === 'Deny') return problem('microphone-desktop-off');
  if (status === 'restricted') return problem('microphone-managed');
  if (status === 'denied') return problem('microphone-apps-off');
  if (microphones === 0 || error === 'NotFoundError') return problem('microphone-missing');
  if (['NotReadableError', 'AbortError', 'TimeoutError'].includes(error)) return problem('microphone-busy');
  // NotAllowedError alone means WormDive itself said no, for example because Talk was let go early.
  return OK;
}

// What could not be read is not a problem to tell the user about.
function speakerAccess({ speakers, muted, volume, appMuted } = {}) {
  if (speakers === 0) return problem('speakers-missing');
  if (muted || (typeof volume === 'number' && volume < 0.005)) return problem('speakers-muted');
  if (appMuted) return problem('app-muted');
  return OK;
}

const WEEK = 7 * 24 * 60 * 60_000;

// Says each problem at most once a week, also after a restart. shown: when each one was last said.
class Notices {
  constructor(shown = {}, onShown = () => {}) { Object.assign(this, { shown: { ...shown }, onShown }); }

  due({ id }, now = Date.now()) {
    if (id === 'ok' || now - (this.shown[id] ?? -Infinity) < WEEK) return false;
    this.shown[id] = now;
    this.onShown({ ...this.shown });
    return true;
  }
}

// mediaStatus() gives Electron's answer, audio() the helper's soundState, and notify(result) shows the notification.
class SoundAccess {
  constructor({ mediaStatus, audio, notify, read = readRegistry, shown, onShown }) {
    Object.assign(this, { mediaStatus, audio, notify, read });
    this.notices = new Notices(shown, onShown);
  }

  async microphone({ error, opened = false } = {}) {
    const [consent, sound] = opened ? [] : await Promise.all([readConsent(this.read), this.sound()]);
    return this.tell(microphoneAccess({ status: opened ? undefined : this.mediaStatus(), consent, microphones: sound?.microphones, error, opened }));
  }

  async speakers() {
    return this.tell(speakerAccess(await this.sound()));
  }

  // A failed check must never stop WormDive from listening or speaking.
  async sound() {
    try { return await this.audio() ?? {}; } catch { return {}; }
  }

  tell(result) {
    if (this.notices.due(result)) this.notify(result);
    return result;
  }
}

module.exports = { SoundAccess, Notices, microphoneAccess, speakerAccess, readConsent, readRegistry };
