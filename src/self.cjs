const { search, closenessOf, meant, theSense } = require('./nearest.cjs');

// What WormDive knows about itself: its guide (README.md) and its own window (ui/index.html), read as they are.
// So a new feature or setting is known as soon as it is written there, and nothing has to be kept up twice.

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' };
const clean = (html) => html.replace(/<(small|span)\b[^>]*>[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&(\w+);/g, (all, name) => entities[name] ?? all).replace(/\s+/g, ' ').trim();
const unmarked = (text) => text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '').trim();

// How it is built and licensed is for people who change the program.
const NOT_FOR_USE = /^Develop$/;

// One entry for each point of the guide: { section, name, text }
function readGuide(markdown) {
  const found = [];
  let section = '', skip = false, columns = null;
  for (const line of String(markdown).split(/\r?\n/)) {
    const heading = /^(#+)\s+(.+)/.exec(line);
    if (heading) { if (heading[1].length < 3) skip = NOT_FOR_USE.test(heading[2]); section = heading[2]; continue; }
    if (skip || !line.trim() || /^\s*(?:```|\|[\s|:-]+$)/.test(line)) continue;
    const row = /^\s*\|(.+)\|\s*$/.exec(line)?.[1].split('|').map((cell) => cell.trim());
    // The first row of a table says what stands in each column.
    if (!row) columns = null;
    else if (!columns) { columns = row; continue; }
    const text = unmarked(row ? row.map((cell, i) => columns[i] + ': ' + cell).join('. ') + '.' : line.replace(/^\s*(?:[-*]|\d+\.)\s+/, ''));
    if (text.length < 20) continue;
    const bold = /^\s*(?:[-*]|\d+\.)\s+\*\*([^*]+)\*\*/.exec(line)?.[1].replace(/[.:]$/, '');
    found.push({ section, name: bold ?? section, text });
  }
  return found;
}

// One entry for each page, heading, box, and button of the window: { name, path: ['Voice', 'Listening'], tab, part, id }
function readWindow(html) {
  const titles = {}, found = [];
  for (const [, kind, id, title] of html.matchAll(/data-(tab|part)="([^"]+)"[^>]*>([^<]+)</g)) titles[kind + id] = clean(title);
  let tab = '', part = '', heading = '';
  const add = (name, id) => {
    if (!tab || !titles['tab' + tab] || name.length < 2 || name.length > 160) return;
    const path = [titles['tab' + tab], ...(part && titles['part' + part] ? [titles['part' + part]] : [])];
    found.push({ name, text: [...path, heading === name ? '' : heading, name].filter(Boolean).join(' '), path, tab, part, id: id ?? '' });
  };
  for (const [, tabId, partId, title, labelTag, label, buttonTag, button] of html.matchAll(/id="tab-([\w-]+)"|class="part" id="part-([\w-]+)"|<h3[^>]*>([\s\S]*?)<\/h3>|<label([^>]*)>([\s\S]*?)<\/label>|<button([^>]*)>([^<]+)<\/button>/g)) {
    if (tabId) { [tab, part, heading] = [tabId, '', '']; add(titles['tab' + tab] ?? ''); }
    else if (partId) { [part, heading] = [partId, '']; add(titles['part' + part] ?? ''); }
    else if (title !== undefined) { heading = clean(title); add(heading); }
    else if (label !== undefined) add(clean(label.replace(/<select[\s\S]*?<\/select>/g, ' ')), /<(?:input|select|textarea)[^>]*\bid="([^"]+)"/.exec(label)?.[1]);
    else if (!/data-(?:tab|part)=/.test(buttonTag)) add(clean(button), /\bid="([^"]+)"/.exec(buttonTag)?.[1]);
  }
  return found;
}

const plain = (text) => String(text).trim().replace(/[’‘]/g, "'").replace(/[.!?\s]+$/, '').replace(/^(?:(?:okay|ok|hey|hi|hello|yo|so|um+|uh+|well|alright|all right|and|but|also)[\s,]+)+/i, '');

// What a question about WormDive wants: 'overview', 'where', or 'can'. Null: it asks nothing about WormDive, as far as the words show.
// “Can you open Paint?” has the form of a question and is a request, so 'can' only means that it may help to know.
const OVERVIEW = /^(?:(?:tell me|show me|explain|list)\s+)?(?:what (?:all )?(?:can|could|do|are) (?:you|wormdive)(?: actually| really)?(?: do| able to do| capable of| good (?:at|for)| for)(?: for me| here| on (?:this|my) (?:pc|computer))?|what (?:are )?your (?:features|abilities|capabilities|skills|functions)(?: are)?|your (?:features|abilities|capabilities)|what (?:is|.s) wormdive(?: for)?|what (?:you|wormdive) can (?:all )?do(?: for me)?|(?:who|what) are you|how (?:do|can) (?:i|you) use (?:you|wormdive|this(?: app| thing)?)|how (?:do you|does (?:this|wormdive)) work|what (?:can|should) i (?:say|ask|tell you)(?: to you)?)$/i;
const OWN = /\b(?:you|your|yours|yourself|wormdive)\b/i;
const WHERE = /^(?:where|(?:can|could) you (?:show|take|bring) me|(?:show|take|bring) me|how (?:do|can|would|could|should) (?:i|you)|how to|(?:i (?:want|need|would like) to|let me|open|go to|change|find))\b/i;
const CAN = /^(?:(?:can|could|do|does|are|is|will|would|did|have|has) (?:you|wormdive|it|this|there|your|my)\b|is it possible|am i able|can i\b|what (?:happens|do you|does|is|are|about|kind|if|languages?|ais?|models?|apps?|games?|browsers?)\b|which\b|why (?:do|does|did|can|is|are|won)|how (?:do|does|much|many|long|well|good|safe|private|are|is)\b)/i;
function asks(text) {
  const said = plain(text);
  if (said.length > 220) return null;
  if (OVERVIEW.test(said)) return 'overview';
  if (WHERE.test(said) && OWN.test(said.replace(/^(?:can|could) you /i, ''))) return 'where';
  return CAN.test(said) || /^(?:where|how)\b/i.test(said) ? 'can' : null;
}

const STOP = /\b(?:hey|please|can|could|do|does|are|is|will|would|you|your|yours|yourself|wormdive|i|me|my|where|how|the|a|an|to|it|there|able|possible|for|show|take|bring|setting|settings|page|tab|change|find|type of thing|stuff|things?|like|also|actually)\b/gi;

// How close something has to be to be opened at once, to be the answer, and to be worth telling the AI. APART: how far behind the next page is.
const TITLED = 0.8, OPEN = 0.74, SAYS = 0.58, HELPS = 0.45, APART = 0.08;
const clip = (text, most) => text.length > most ? text.slice(0, most - 1).trimEnd() + '…' : text;
// asked: what it is about. A long point begins at the sentence that says it.
function brief({ name, section, text }, asked) {
  const said = name !== section && /^(?:: | )/.test(text.slice(name.length)) && text.startsWith(name) && /[:?]$/.test(text.slice(0, name.length + 1).trim()) ? text.slice(name.length + 1).trim() : text, parts = said.match(/[^.!?]+(?:[.!?]+[”"]?|$)\s*/g) ?? [said];
  const wanted = asked.toLowerCase().replace(/\b(?:works?|with|uses?|using|supports?|have|from|this|that)\b/g, ' ').match(/[\p{L}\p{N}]{4,}/gu) ?? [], hits = parts.map((part) => wanted.filter((word) => part.toLowerCase().includes(word.replace(/s$/, ''))).length), most = Math.max(...hits);
  const from = most > hits[0] && parts.slice(0, hits.indexOf(most) + 1).join('').length > 290 ? hits.indexOf(most) : 0;
  let short = '';
  for (const part of parts.slice(from)) { if (short && short.length + part.length > 300) break; short += part; }
  return (name !== section && !name.endsWith('?') && short.length < said.length + 1 && said !== text ? name + ': ' : '') + short.trim();
}
const ABILITIES = 'I open and control your apps, click, type, draw, find and sort files, search the web, and write messages. I also set timers, take screenshots, change volume or brightness, write down and translate meetings, tell you when something happens on your screen, learn a task when you say “watch me” and do it once, and play games. ' +
  'Just say it in your own words, or ask “can you …?” about anything.';

class Self {
  constructor({ guide, window }) {
    this.guide = readGuide(guide);
    this.places = readWindow(window);
    // How each section begins says best what its title is about.
    this.openings = this.guide.filter(({ section, name }, i) => name === section && this.guide[i - 1]?.section !== section);
  }

  // The points of the guide and the places in the window that fit, the best first.
  find(text) {
    const said = plain(text), about = said.replace(STOP, ' ').replace(/[^\p{L}\p{N}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim() || said;
    const guide = search(about, this.guide) ?? [];
    if (theSense()) for (const entry of this.openings) {
      const score = closenessOf(meant(about), meant(entry.section)) / 1.6;
      if (score >= TITLED) guide.push({ entry, score, titled: true });
    }
    guide.sort((a, b) => b.score - a.score);
    return { guide: guide.filter(({ entry }, i) => guide.findIndex((other) => other.entry === entry) === i), places: search(about, this.places) ?? [] };
  }

  // The one place in the window that a “where” question means, or null. It has to be clear, because it is opened at once.
  place(text, found = this.find(text)) {
    const [best] = found.places, other = best && found.places.find(({ entry }) => entry.tab !== best.entry.tab);
    return best && best.score >= OPEN && best.score > (found.guide.find(({ titled }) => !titled)?.score ?? 0) && !(other?.score > best.score - APART)
      // A setting says more than the page it is on.
      ? (best.entry.id ? best : found.places.find(({ entry, score }) => entry.id && entry.tab === best.entry.tab && score > best.score - APART / 2) ?? best).entry : null;
  }

  // What the guide says about it in a few sentences, for when there is no AI to put it into words. Null when it says nothing about it.
  answer(text, found = this.find(text)) {
    // A few words, such as what a button is called, are no answer.
    const best = found.guide.find(({ entry }) => entry.text.length >= 60);
    return best?.score >= SAYS ? brief(best.entry, best.titled ? '' : plain(text).replace(STOP, ' ')) : null;
  }

  // What the AI gets to know for this one request, or '' when it is not about WormDive.
  note(text) {
    if (!asks(text)) return '';
    const { guide, places } = this.find(text), points = guide.filter(({ score }) => score >= HELPS).slice(0, 4), spots = places.filter(({ score }) => score >= HELPS).slice(0, 4);
    if (!points.length && !spots.length && !OWN.test(plain(text).replace(/^(?:can|could|will|would) you /i, ''))) return '';
    return [...points.map(({ entry }) => '- ' + (entry.section === entry.name ? entry.section : entry.section + ', ' + entry.name) + ': ' + clip(entry.text, 420)),
      ...spots.map(({ entry }) => '- In your window under ' + entry.path.join(' > ') + ': ' + clip(entry.name, 90))].join('\n');
  }
}

module.exports = { ABILITIES, Self, asks, plain };
