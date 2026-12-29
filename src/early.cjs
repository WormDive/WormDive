// The first thing that runs. When a part of WormDive cannot be loaded, the user learns why instead of seeing nothing or a
// stack trace. It uses nothing but Electron, because anything else could be the part that is missing.
const path = require('node:path');

const HOME = 'https://wormdive.github.io/';
let loaded = false, failing = false;

function reason(error, folder = path.join(__dirname, '..')) {
  const code = error?.code, message = String(error?.message ?? error).split('\n')[0].slice(0, 300);
  const place = error?.path ? ' (' + error.path + ')' : '';
  if (code === 'ENOSPC') return { title: 'The disk is full', text: 'WormDive could not save its settings. Free some space, then start it again.' };
  if (['EACCES', 'EPERM', 'EROFS'].includes(code) && error.syscall !== 'spawn')
    return { title: 'WormDive cannot use its folder', text: 'Your account or an antivirus does not let WormDive use this place' + place + '. Allow it there, then start WormDive again.' };
  // Missing files, and files that are there but damaged or not allowed to run.
  if (['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND', 'ERR_DLOPEN_FAILED', 'ENOENT'].includes(code) || /^Cannot find/.test(message) || error instanceof SyntaxError)
    return { title: 'Some files of WormDive are missing', text: 'If you started WormDive inside a zip file, extract all of it into a folder first and start it from there. If you did that already, download WormDive again. An antivirus can also take files away.\n\nWormDive is here: ' + folder, again: true };
  return { title: 'WormDive could not start', text: 'Restart your PC and try again. If that does not help, download WormDive again.', again: true };
}

async function fail(error) {
  if (failing) return;
  failing = true;
  const { app, dialog, shell } = require('electron');
  const { title, text, again } = reason(error), detail = String(error?.message ?? error).split('\n')[0].slice(0, 300);
  console.error(title + '. ' + detail);
  try {
    if (!process.env.WORMDIVE_QUIET) {
      await app.whenReady();
      const buttons = [...(again ? ['Open the download page'] : []), 'Close'];
      const { response } = await dialog.showMessageBox({ type: 'error', title: 'WormDive', message: title, detail: text + '\n\nFor a bug report: ' + detail, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true });
      if (again && response === 0) await shell.openExternal(HOME);
    }
  } finally { app.exit(1); }
}

const early = (error) => { if (!loaded) fail(error); };

// Until everything is loaded, every error ends here.
function watch() {
  process.on('uncaughtException', early);
  process.on('unhandledRejection', early);
}

function done() {
  loaded = true;
  process.removeListener('uncaughtException', early);
  process.removeListener('unhandledRejection', early);
}

module.exports = { watch, done, fail, reason };
