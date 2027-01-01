// What WormDive says after a task it did on its own: how a person would put it, not a list of steps.
const SHORTCUTS = { 'Ctrl+C': 'copied it', 'Ctrl+V': 'pasted it', 'Ctrl+X': 'cut it', 'Ctrl+Z': 'undid that', 'Ctrl+Y': 'redid that', 'Ctrl+A': 'selected everything',
  'Ctrl+T': 'opened a new tab', 'Alt+Left': 'went back', 'Alt+Right': 'went forward', F5: 'refreshed the page', 'Ctrl+W': 'closed the tab', 'Ctrl+Shift+T': 'opened the last tab again', 'Ctrl+Tab': 'went to the next tab', 'Ctrl+Shift+Tab': 'went to the previous tab',
  'Ctrl++': 'zoomed in', 'Ctrl+-': 'zoomed out', 'Ctrl+0': 'set the zoom back', F11: 'switched full screen', 'Ctrl+N': 'opened a new one', 'Ctrl+P': 'opened the print window', 'Windows+D': 'showed the desktop',
  'Alt+Tab': 'switched windows', 'Windows+Left': 'put it on the left', 'Windows+Right': 'put it on the right', 'Windows+Shift+S': 'opened the screenshot tool', 'Volume up': 'turned the sound up', 'Volume down': 'turned the sound down',
  'Windows+M': 'minimized everything', 'Windows+Shift+M': 'brought the windows back', 'Windows+Tab': 'showed all windows', 'Ctrl+B': 'switched bold', 'Ctrl+I': 'switched italics', 'Ctrl+U': 'switched underlining',
  'Ctrl+Backspace': 'deleted the last word', 'Ctrl+End': 'went to the end', 'Ctrl+Home': 'went to the beginning', 'Shift+Enter': 'started a new line', 'Ctrl+Shift+V': 'pasted it as plain text', 'Ctrl+D': 'added a bookmark', 'Ctrl+F': 'opened the search',
  Backspace: 'deleted it', Delete: 'deleted it',
  Mute: 'switched the sound off or on', 'Play/Pause': 'pressed play or pause', 'Next track': 'went to the next one', 'Previous track': 'went to the previous one' };
const short = (title) => title.replace(/^\*/, '').replace(/^.*[\\/](?=[^\\/]+$)/, '');

function natural(done) {
  const pressed = /^pressed (.+?)(?: \d+ times)?$/.exec(done);
  if (pressed) return SHORTCUTS[pressed[1]] ?? done;
  return done.replace(/“([^”]*)”/g, (_, title) => '“' + short(title) + '”');
}

// unsure: what was tried, and why it may not have worked. Only what comes first in it is for a person.
function describe(completed, name = '', opening = 'Done.', unsure = []) {
  if (unsure.length) {
    const told = unsure.map((why) => 'I ' + natural(why.split(/\. /)[0]) + '.').join(' ');
    return completed.length ? describe(completed, name, opening) + ' ' + told : told;
  }
  const done = name ? opening.replace(/\.$/, ', ' + name + '.') : opening;
  // Answers are whole sentences already.
  const said = completed.filter((done) => /^[A-Z]/.test(done)).join(' ');
  const parts = completed.filter((done) => done !== 'waited' && !/^[A-Z]/.test(done)).map(natural);
  if (!parts.length) return said || done;
  const last = parts.pop();
  return done + ' I ' + (parts.length ? parts.join(', ') + (parts.length > 1 ? ',' : '') + ' and ' : '') + last + '.' + (said && ' ' + said);
}

// Technical reports stay in the history. The person hears what it means for them.
function explain(message, provider = 'your AI provider') {
  if (/^Add an API key for (.+) under AI/.test(message)) return 'I need the AI for that one, and there is no key for ' + /for (.+) under AI/.exec(message)[1] + ' yet. You can add it in the WormDive window, under AI.';
  if (/usage limit|(?:hit|reached) your limit|weekly limit|session limit/i.test(message)) {
    const reset = /\b(?:resets?|try again) (?:at |in )?[^.·\n]{2,40}/i.exec(message)?.[0];
    return 'Your ' + provider + ' plan is used up for now' + (reset ? ' (' + reset.trim() + ')' : '') + '. Simple commands still work. In the WormDive window, under AI, you can choose what I use when that happens.';
  }
  if (/not (?:logged|signed) in|run \/login/i.test(message)) return provider + ' is not signed in on this PC yet. Open the WormDive window, choose AI, then “Set it up step by step”. Being signed in to its own app may not be enough.';
  if (/quota|credit balance|insufficient|billing|payment required/i.test(message)) return 'Your ' + provider + ' account is out of credit, so I can’t use the AI right now. Simple commands still work. Add credit, or switch accounts in the WormDive window, under AI.';
  if (/\b429\b|rate limit/i.test(message)) return provider + ' is asking me to slow down. Try again in a minute.';
  if (/\b401\b|invalid.*api key|incorrect api key/i.test(message)) return provider + ' did not accept your API key. Check it in the WormDive window, under AI.';
  if (/fetch failed|ENOTFOUND|ECONNRE|network/i.test(message)) return 'I couldn’t reach ' + provider + '. Check your internet connection and try again.';
  const plain = message.replace(/^Step \d+ of \d+ \([a-z_]+\): /, '').replace(/ (?:Nothing was sent|Characters typed: \d+)\./g, '').replace(/ ?(?:Wait for the user, then )?[Oo]bserve again\./g, '');
  return plain === message ? message : 'I couldn’t finish that. ' + plain;
}

module.exports = { describe, explain };
