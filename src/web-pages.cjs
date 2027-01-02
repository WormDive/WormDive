const { controlRisk, keyRisk } = require('./risk.cjs');

// What is done on a page of the browser, one step after another. Nothing here moves the mouse, so it also works in a tab behind others.
const KINDS = { click: 'Click', fill: 'Fill in', choose: 'Choose', press: 'Press', open: 'Open', close: 'Close' };
const LOSES = /^(?:(?:don.?t|do not) save|discard|(?:close|leave) without saving)/i;
const short = (text, most = 60) => { const line = String(text ?? '').replace(/\s+/g, ' ').trim(); return line.length > most ? line.slice(0, most - 1) + '…' : line; };

// What a step could do that cannot be taken back, by what the page itself calls the thing
function riskOf(step, item) {
  if (step.do === 'click') return controlRisk({ kind: item.kind === 'tab' ? 'button' : item.kind, name: item.name });
  if (step.do !== 'press' || step.key !== 'Enter') return step.do === 'press' && step.key === 'Space' ? controlRisk(item) : null;
  // Enter in a form presses its button.
  return (item.sends && controlRisk({ kind: 'button', name: item.sends })) || keyRisk(['Return'], { ...item, kind: item.kind });
}

class WebPages {
  // review(session, { risk, reason, detail, must }, signal): asks the user where the settings want that, and gives whether to go on.
  // hint(session): what to do when something takes longer than a step waits.
  constructor({ link, review, always, hint = () => '' }) { Object.assign(this, { link, review, always, hint }); }

  async read({ what = 'page', tab, browser: name, ...input }, signal) {
    const browser = this.link.choose(name);
    if (what === 'tabs') {
      // What stands behind the question mark of an address is private more often than it is of use.
      const tabs = await this.link.ask(browser, 'tabs', {}, signal);
      return { browser: browser.name, tabs: tabs.map((one) => ({ ...one, url: one.url.split(/[?#]/)[0] })) };
    }
    const page = await this.link.ask(browser, 'read', { tab, ...input }, signal);
    return { ...page, ...(!page.text && { note: input.find ? 'It is not on this page.' : 'This page shows no text that can be read, for example because it draws everything itself. Use the screen for it.' }) };
  }

  // The tab that a window shows, or the one the user named, so that it can be watched. app: the program, such as "msedge".
  async locate({ title, app, named }) {
    const plain = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    for (const browser of [...this.link.browsers].sort((a, b) => b.used - a.used)) {
      if (app && !plain(browser.name).includes(plain(app).replace(/^ms/, ''))) continue;
      const tabs = (await this.link.ask(browser, 'tabs', {}, null, 3000).catch(() => [])).filter((tab) => !tab.private && tab.title && /^https?:/.test(tab.url));
      const found = named ? tabs.find((tab) => plain(tab.title + ' ' + tab.url.split(/[?#]/)[0]).includes(plain(named))) : tabs.find((tab) => tab.active && plain(title).startsWith(plain(tab.title)));
      if (found) return { browser: browser.name, tab: found.id, title: found.title, site: new URL(found.url).hostname };
    }
    return null;
  }

  // The words of that tab, wherever it is. Null: ask again later, the browser does not answer.
  async glance({ browser, tab }) {
    try {
      const page = await this.link.ask(this.link.choose(browser), 'read', { tab, most: 60_000 }, null, 5000);
      return { title: page.tab.title, text: page.text.replace(/<(?:\d+\.)?[a-z]{2}\d+ (?:\w+ ?)?([^>]*)>/g, '$1') };
    } catch (error) { return /tab is closed/.test(error.message) ? { gone: true } : null; }
  }

  // The picture of the video in that tab, also behind other tabs and windows. Null: there is none that can be seen this way.
  async film({ browser, tab }) {
    try {
      const { tab: { title }, video } = await this.link.ask(this.link.choose(browser), 'film', { tab }, null, 5000);
      return video ? { title, image: video.image ?? null, paused: video.paused } : null;
    } catch { return null; }
  }

  async use(session, { tab, browser: name, steps }, signal, check = () => {}) {
    const browser = this.link.choose(name), done = [], ask = (what, input, longest) => this.link.ask(browser, what, input, signal, longest);
    let now = tab, from, first = true, opened, stopped, declined = false, touched = false;
    for (const [i, step] of steps.entries()) {
      check();
      try {
        const said = await this.step(session, step, { ask, tab: now, signal, quick: ['fill', 'choose'].includes(step.do) && ['fill', 'choose'].includes(steps[i + 1]?.do), begin: (url) => { if (first) { from = url; first = false; } } });
        check();
        if (said.declined) { declined = true; stopped = 'The user declined “' + said.what + '”. Do not retry it or do the same in another way.'; break; }
        done.push(said.what);
        if (said.tab !== undefined) now = said.tab;
        if (said.opened) opened = said.opened;
        if (step.do !== 'close') touched = true;
        if (said.page) { from = undefined; first = false; }
      } catch (error) {
        signal?.throwIfAborted();
        stopped = short(KINDS[step.do] ?? step.do, 20) + ' did not work: ' + error.message;
        break;
      }
    }
    // What came of it, so that the page need not be read again.
    const after = touched && (steps.at(-1).do !== 'close' || stopped) ? await ask('news', { tab: now, from }).catch((error) => ({ note: error.message })) : {};
    return { done, ...(stopped && { stopped }), ...(declined && { declined }), ...(opened && { openedTab: opened, note: 'That opened a new tab. Name it in tab to go on there.' }), ...after };
  }

  async step(session, step, { ask, tab, signal, quick, begin }) {
    const agreed = async (reason, more = {}) => !more.risk && !this.always(session) || await this.review(session, { reason, ...more }, signal);
    switch (step.do) {
      case 'open': {
        if (!await agreed('Open ' + step.url + '?')) return { declined: true, what: 'Open ' + step.url };
        const page = await ask('open', { url: step.url, tab, fresh: step.newTab ?? tab === undefined, quiet: !!session.desk || !!step.behind });
        return { what: 'opened ' + short(page.title || page.url), tab: page.id, page: true };
      }
      case 'back': case 'forward': case 'reload': { const page = await ask('go', { tab, where: step.do }); return { what: 'went ' + step.do + ' to ' + short(page.title), tab: page.id, page: true }; }
      case 'show': { const page = await ask('show', { tab }); return { what: 'showed ' + short(page.title), tab: page.id }; }
      case 'mute': case 'unmute': { const page = await ask('mute', { tab, on: step.do === 'mute' }); return { what: step.do + 'd ' + short(page.title), tab: page.id }; }
      case 'close': {
        const tabs = step.tabs ?? (tab === undefined ? null : [tab]);
        if (!tabs) throw new Error('Say which tabs, by their numbers.');
        const what = 'Close ' + (tabs.length === 1 ? 'the tab' : tabs.length + ' tabs');
        if (!await agreed(what + '?')) return { declined: true, what };
        await ask('close', { tabs });
        return { what: 'closed ' + tabs.length + (tabs.length === 1 ? ' tab' : ' tabs') };
      }
      case 'wait': { const { found } = await ask('wait', { tab, text: step.text, seconds: step.seconds ?? 10 }, 75_000); if (!found) throw new Error('“' + short(step.text) + '” did not appear.' + this.hint(session)); return { what: 'saw “' + short(step.text) + '”' }; }
      case 'scroll': { const { atEnd, tab: now } = await ask('act', { tab, what: 'scroll', ref: step.ref, text: step.to ?? 'down' }); return { what: 'scrolled' + (atEnd ? ' to the end' : ''), tab: now }; }
    }
    if (!step.ref) throw new Error('It needs ref, the short name in front of the thing, from read_web.');
    const item = await ask('look', { tab, ref: step.ref });
    begin(item.url);
    const about = '“' + (short(item.name) || 'something without a name') + '”', what = KINDS[step.do] + ' ' + (step.do === 'press' ? step.key + ' in ' : '') + about;
    if (step.do === 'fill' && item.secret) throw new Error('WormDive does not fill in passwords, codes, or cards. Ask the user to do it.');
    const risk = riskOf(step, item);
    const site = new URL(item.url).hostname, reason = risk ? 'This will press ' + (risk.name.includes('“') ? risk.name : '“' + risk.name + '”') + ' on ' + site + ', which may ' + risk.text + (risk.kind === 'send' && item.text ? ' “' + item.text + '”' : '') + '. Allow it?' : what + ' on ' + site + (step.text ? ', with “' + short(step.text) + '”' : '') + '?';
    if (!await agreed(reason, { risk, must: !!risk && LOSES.test(risk.name) })) return { declined: true, what };
    const { tab: now, opened } = await ask('act', { tab: item.tab, what: step.do, ref: step.ref, text: step.do === 'press' ? step.key : step.text ?? '', name: item.name, quick });
    return { what: { click: 'clicked ', fill: 'filled in ', choose: 'chose “' + short(step.text) + '” in ', press: 'pressed ' + step.key + ' in ' }[step.do] + about, tab: now, opened };
  }
}

module.exports = { WebPages, riskOf };
