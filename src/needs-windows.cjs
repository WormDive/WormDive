const os = require('node:os');
const path = require('node:path');
const { existsSync } = require('node:fs');
const { readRegistry, readConsent, microphoneAccess } = require('./sound-access.cjs');

// What only Windows can answer. Another system gets a file like this one with the same functions.
const SECURITY = { url: 'windowsdefender://appbrowser' }, HISTORY = { url: 'windowsdefender://history' };
const windows = () => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');

function windowsNeeds({ read = readRegistry, release = os.release(), exists = existsSync, temp = os.tmpdir(), mediaStatus = () => undefined } = {}) {
  return {
    // Windows 10 version 2004. Older ones start WormDive but miss some of what it uses.
    system() {
      const build = Number(release.split('.')[2]);
      return build && build < 19041 ? { text: 'WormDive is made for Windows 10 version 2004 and newer. Yours is older.', works: 'Much of it may work, but not the sound of this PC, and nothing here is tested.', button: 'Open Windows Update', go: { url: 'ms-settings:windowsupdate' } } : null;
    },

    // Explorer unpacks only the file that was clicked, into a temporary folder with the name of the zip.
    insideZip(program) {
      const below = path.relative(temp, program);
      return !below.startsWith('..') && !path.isAbsolute(below) && /\.zip\b/i.test(below);
    },

    // Why the helper does not run, as far as Windows tells.
    async helper(error) {
      const code = error?.code ?? '';
      const [release4, control] = await Promise.all([
        read('HKLM\\SOFTWARE\\Microsoft\\NET Framework Setup\\NDP\\v4\\Full', 'Release'), read('HKLM\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy', 'VerifiedAndReputablePolicyState'),
      ]);
      if (!release4 && !exists(path.join(windows(), 'mscoree.dll'))) return { text: '.NET Framework 4 is turned off or missing in Windows, and WormDive needs it. Turn it on, then restart WormDive.', button: 'Open Windows features', go: { program: path.join(windows(), 'optionalfeatures.exe') } };
      if (['EPERM', 'EACCES', 'UNKNOWN'].includes(code)) return Number(control) === 1
        ? { text: 'Smart App Control in Windows blocks it. It has no exceptions for single apps, so whether to keep it on is your decision.', button: 'Open Windows Security', go: SECURITY }
        : { text: 'Windows or an antivirus blocks it. If you trust WormDive, allow it there, then restart WormDive.', button: 'Open protection history', go: HISTORY };
      return null;
    },
    missingHelper: { text: 'It is not in the folder of WormDive. The zip may not be fully extracted, or an antivirus took the file away.', button: 'Open protection history', go: HISTORY },

    async microphone() {
      const { id, title, text, page } = microphoneAccess({ status: mediaStatus(), consent: await readConsent(read) });
      // How Windows describes it is written for a notification that is clicked.
      return id === 'ok' ? null : { title, text: text.replace(/\b[Cc]lick here(?:,| and) (\w)/, (_all, letter) => letter.toUpperCase()), button: 'Open microphone settings', go: { url: page } };
    },
  };
}

module.exports = { windowsNeeds };
