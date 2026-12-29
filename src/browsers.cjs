const { rank } = require('./match.cjs');

const parts = (command) => (command.match(/"[^"]*"|\S+/g) ?? []).map((part) => part.replace(/"/g, ''));

// How to start a browser, from the command that it registered in Windows for opening links.
function start(command, { url, query }) {
  const exe = /^\s*(?:"([^"]+\.exe)"|(.+?\.exe)(?=\s|$))/i.exec(command);
  if (!exe) return null;
  const args = parts(command.slice(exe[0].length));
  const file = exe[1] ?? exe[2];
  if (url) return { file, args: args.length ? args.filter((arg) => arg !== '--single-argument').map((arg) => arg.replace('%1', () => url)) : [url] };
  const text = query.replace(/\s+/g, ' ').trim();
  // Both search with the engine that is chosen in the browser: "? words" in the Chromium family, and -search in the Firefox family.
  if (args.includes('--single-argument') || args.includes('--')) return { file, args: [...args.filter((arg) => !['--single-argument', '--', '%1'].includes(arg)), '? ' + text] };
  if (args.includes('-osint')) return { file, args: [...args.filter((arg) => !['-osint', '-url', '%1'].includes(arg)), '-search', text] };
  return null;
}

// The browser the user named, or the default one.
function choose(browsers, name) {
  if (!name) return browsers.find((browser) => browser.standard) ?? null;
  const [best] = rank(name.replace(/\s+browser$/i, ''), browsers);
  if (!best) throw new Error('“' + name + '” is not a browser on this PC. Installed: ' + browsers.map((browser) => browser.name).join(', ') + '.');
  return best.item;
}

module.exports = { start, choose };
