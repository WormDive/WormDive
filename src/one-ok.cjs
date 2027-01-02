// One yes for a whole job: these things, what stays, and the most to spend. Each step is compared with that yes before it is clicked, by what stands on the
// screen then and not by what the AI says. Whatever is different or not clear is asked. Nothing here knows an app or a game, and nothing here touches the PC.
//
// Also here: whether a purchase in a game is paid with money of the game. Only what clearly is counts as that.
const { amountsIn, amountsOf, nameKey, sameName } = require('./amounts.cjs');
const { distance } = require('./match.cjs');
const { markOf, numbersIn } = require('./look-over.cjs');
const { askedFor, controlRisk, forGood, givesUp, losesWork } = require('./risk.cjs');

const plain = (text) => String(text ?? '').normalize('NFKD').replace(/\p{Mn}/gu, '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const letters = (text) => (String(text).match(/\p{L}/gu) ?? []).length;
const digits = (text) => (text.match(/\p{N}+/gu) ?? []).join();
const clean = (text, most = 80) => String(text ?? '').replace(/[\s\p{Cc}“”"]+/gu, ' ').trim().slice(0, most);
const words = (spaced, joined) => new RegExp('(?<![\\p{L}\\p{N}])(?:' + spaced + ')(?![\\p{L}\\p{N}])' + (joined ? '|' + joined : ''), 'iu');

// ---- Money ----

const CODES = 'USD|EUR|GBP|JPY|CNY|RMB|KRW|INR|RUB|BRL|CAD|AUD|NZD|CHF|SEK|NOK|DKK|PLN|CZK|HUF|TRY|MXN|ARS|CLP|COP|ZAR|SGD|HKD|TWD|THB|PHP|IDR|MYR|VND|UAH|ILS|AED|SAR';
// 4.99 alone is a price of a shop too, because the sign is often read wrong.
const REAL = new RegExp('\\p{Sc}\\s?\\d|\\d\\s?\\p{Sc}|(?<![\\p{L}])(?:' + CODES + ')\\s?\\d|\\d\\s?(?:' + CODES + ')(?![\\p{L}])|\\d\\s?(?:円|元|원|zł|Kč|kr|Ft|руб)(?![\\p{L}])|\\d\\s?(?:dollars?|euros?|cents?|pounds?)(?![\\p{L}])', 'iu');
const CENTS = /^[^\p{L}\d]{0,3}\d{1,3}[.,]\d9[^\p{L}\d%]{0,3}$/u;
const PAYS = words('real money|in.?app purchases?|checkout|check out|proceed to (?:payment|pay)|payment (?:method|details)|credit card|debit card|card number|billing|subscri(?:be|ption)|top.?up|add funds|echtgeld|zahlungsart|kreditkarte|zur kasse|abonnement|dinero real|tarjeta de credito|tarjeta de crédito|metodo de pago|método de pago|argent reel|argent réel|carte bancaire|moyen de paiement|denaro reale|carta di credito|dinheiro real|cartão de crédito|оплат\\p{L}*|банковск\\p{L}*', '支付方式|信用卡|充值|儲值|課金|クレジットカード|お支払い|결제|충전');
// What is mostly sold for money. Nobody can see whether it was earned.
const SOLD = 'gems?|diamonds?|crystals?|rub(?:y|ies)|emeralds?|premium \\p{L}+|edelsteine?|juwelen|diamanten|kristalle?|gemas?|diamantes?|cristal(?:es)?|gemmes?|diamants?|cristaux|gemme|diamanti|cristalli|алмаз\\p{L}*|кристалл\\p{L}*|самоцвет\\p{L}*';
const PREMIUM = new RegExp('\\d\\s?(?:' + SOLD + ')(?![\\p{L}])|(?<![\\p{L}])(?:' + SOLD + ')\\s?[:x×]?\\s?\\d|\\d\\s?(?:钻石|鑽石|宝石|寶石|ダイヤ|ジェム|다이아|보석)|(?<![\\p{L}])premium (?:currency|pass|pack)|(?<![\\p{L}])(?:battle|season) ?pass(?![\\p{L}])', 'iu');
const OWN = words('gold|golds|silver|copper|bronze|coins?|wood|stone|iron|ore|scraps?|food|materials?|parts|münzen|munzen|silber|holz|stein|oro|plata|monedas|madera|piedra|pièces|pieces|bois|pierre|monete|argento|legno|moedas|prata|madeira|монет\\p{L}*|золот\\p{L}*|серебр\\p{L}*|дерев\\p{L}*', '金币|金幣|银币|銀幣|木材|コイン|ゴールド|골드|코인');
const ownMoney = (text) => OWN.test(text ?? '') && !PREMIUM.test('1 ' + text) && !REAL.test(text);
const realMoney = (text) => REAL.test(text ?? '') || CENTS.test(text ?? '') || PREMIUM.test(text ?? '') || PAYS.test(text ?? '');

// Which money a purchase costs: 'real', 'own', or 'unclear'. near: the words at the button. said: the word of the AI, which can only make it stricter.
function moneyOf({ near = [], all = [], said = '' }) {
  if ([...near, said].some(realMoney) || all.some((text) => PAYS.test(text))) return 'real';
  const prices = near.flatMap((text) => amountsIn({ text, box: NOWHERE })).filter(({ value, percent, time }) => value > 0 && !percent && !time);
  if (!prices.length) return 'unclear';
  if (near.some((text) => ownMoney(text) && /\d/.test(text))) return 'own';
  // A bare number is paid with the gold that stands on the screen, if there is nothing else that it could mean.
  return !all.some(realMoney) && all.some((text) => ownMoney(text) && amountsIn({ text, box: NOWHERE }).some(({ value }) => value >= Math.min(...prices.map((one) => one.value)))) ? 'own' : 'unclear';
}

// ---- Which thing a button is about ----

const NOWHERE = { x: 0, y: 0, width: 1, height: 1 };
const RARE = words('rare|very rare|epic|legendary|mythic|unique|exotic|quest item|favou?rites?|starred|flagged|pinned|important|bound|selten|episch|legendär|einzigartig|favorit|wichtig|raro|rara|épico|legendario|único|favorito|importante|épique|légendaire|favori|leggendario|preferito|lendário|редк\\p{L}*|легендарн\\p{L}*|эпическ\\p{L}*|важн\\p{L}*', '稀有|传说|傳說|史诗|史詩|レア|伝説|重要|희귀|전설');
const marksIn = (text) => [...String(text).split(/[,;:|•·()[\]\n\t–—]+/).map((part) => markOf(part)).filter((mark) => ['worn', 'locked'].includes(mark)), ...(RARE.exec(text) ?? []).slice(0, 1).map((word) => word.toLowerCase())];
const HEADER = words('details?|items?|inventory|bag|backpack|shop|store|info|information|equipment|selected|compared? with|inventar|ausrüstung|inventario|inventaire|tienda|背包|商店');
const PRICE = words('price|cost|costs|value|worth|preis|kostet|wert|precio|cuesta|valor|prix|coûte|valeur|prezzo|costa|valore|preço|custa|цена|стоит', '价格|價格|価格|値段|가격');
const COMMON = words('for|to|do|you|really|want|sure|are|is|will|be|would|like|please|now|this|that|the|a|an|your|my|item|items|x|permanently|and|get|möchtest|willst|wirklich|für|den|die|das|dein|deinen|du|quieres|seguro|el|la|los|las|por|tu|voulez|vous|vraiment|le|les|pour|ce|cette|vuoi|il|lo|per|o|os|as|quer');
const DEED = words('sell|drop|destroy|discard|throw|away|out|salvage|dismantle|disassemble|disenchant|scrap|recycle|buy|purchase|delete|remove|trash|verkaufen?|zerlegen|zerstören|wegwerfen|kaufen|löschen|entfernen|vender|tirar|destruir|comprar|eliminar|borrar|vendre|jeter|détruire|acheter|supprimer|vendere|comprare|eliminare|продать|купить|удалить|выбросить', '出售|卖出|丢弃|购买|删除|売却|売る|捨てる|購入|削除|판매|버리기|구매|삭제');

// A letter or two can be read wrong in a long name, and a number never.
const alike = (a, b) => a === b || Math.min(a.length, b.length) > 6 && digits(a) === digits(b) && distance(a, b) <= 1;
// Whether a text names this thing and no other one that only begins like it. “Old Sword of Kings” is no “Old Sword”.
function names(text, thing) {
  const wanted = plain(thing);
  if (!wanted) return false;
  const bare = (part) => plain(part.replace(/(?:^|\s)[x×]\s?\d+(?=\s|$)|(?:^|\s)\d+\s?[x×](?=\s|$)/giu, ' '));
  return alike(plain(text), wanted) || alike(bare(text), wanted) || plain(text).startsWith(wanted) && /^\s*[,;:|(–—]/u.test(text.slice(thing.trim().length)) || text.split(/[,;:|•·()[\]\n\t–—]+/).some((part) => alike(bare(part), wanted));
}
// The same in the middle of a sentence, such as a question. true, false, or null when the words around it could belong to the name.
function within(text, thing) {
  const at = ' ' + plain(text) + ' ', wanted = ' ' + plain(thing) + ' ', from = wanted.trim() ? at.indexOf(wanted) : -1;
  // Some languages write without spaces. There, only a sign beside the name shows where it ends.
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(wanted)) {
    const near = String(text).indexOf(thing.trim());
    return near < 0 ? false : /[^\p{L}]|^$/u.test(String(text)[near - 1] ?? '') && /[^\p{L}]|^$/u.test(String(text)[near + thing.trim().length] ?? '') ? true : null;
  }
  if (from < 0) return false;
  const fills = (word) => !word || /^\d+$/.test(word) || COMMON.test(word) || DEED.test(word), before = at.slice(0, from).trim().split(' ').at(-1), after = at.slice(from + wanted.length - 1).trim().split(' ')[0];
  return fills(before) && fills(after) ? true : null;
}
// What a button can say without naming one thing
const GENERIC = words('all|selected|selection|ok|yes|one|messages?|e.?mails?|mails?|files?|conversations?|chats?|photos?|pictures?|auswahl|ausgewählte\\p{L}*|nachricht(?:en)?|datei(?:en)?|alles?|todos?|mensajes?|archivos?|correos?|tout|sélection|messages?|fichiers?|tutto|messaggi[o]?', '选中|選択|メール|邮件');
const isButtonText = (text) => text.length < 30 && (!!controlRisk({ kind: 'button', name: text }) || !!givesUp(text));
// “40 gold” is a price and no name.
const onlyMoney = (text) => /\d/.test(text) && letters(text.replace(OWN, '').replace(PREMIUM, '').replace(REAL, '')) < 2;
const nameLike = (text) => letters(text) > 2 && !onlyMoney(text) && !markOf(text) && !isButtonText(text) && !PRICE.test(text) && !(numbersIn(text) && !/^\s*\d+\s?[x×]/iu.test(text)) && !(RARE.test(text) && plain(text).split(' ').length < 3) && !(HEADER.test(text) && plain(text).split(' ').length < 3);

// What is pressed here, by the screen: { things, texts, unsure }. phrases and on come from one look: words with their places in pixels, and what is selected.
function aboutPress({ point, label = '', question = '', phrases = [], on = [], known = [] }) {
  const fit = (text, how = names) => known.filter((one) => how(text, one));
  const nearly = (found, texts) => ({ things: found, texts });
  // The button says it itself.
  const own = plain(label).split(' ').filter((word) => word && !/^\d+$/.test(word) && !DEED.test(word) && !COMMON.test(word) && !GENERIC.test(word)).join(' ');
  const row = phrases.filter(({ name, y, height }) => point && name !== label && Math.abs(y + height / 2 - point.y) < Math.max(height, 12) * 0.9), beside = ({ x, width }) => Math.max(0, x - point.x, point.x - x - width);
  if (letters(own) > 2 && !ownMoney(own)) {
    const found = known.filter((one) => within(label, one));
    return found.length ? nearly(found, [label]) : { things: [], other: clean(label), texts: [label] };
  }
  if (question) {
    const found = known.filter((one) => within(question, one) !== false), longest = found.filter((one) => !found.some((other) => other !== one && plain(other).includes(plain(one))));
    return longest.length === 1 && within(question, longest[0]) ? nearly(longest, [question]) : { things: [], texts: [question], unsure: true };
  }
  if (on.length) {
    // Folders and tabs are selected too, so only what stands in one list with something known counts.
    const lists = on.filter((one) => fit(one.name).length), listed = on.filter((one) => lists.some((other) => one.kind === other.kind && Math.abs(one.x - other.x) < 12));
    if (listed.length) { const other = listed.find((one) => !fit(one.name).length); return { things: listed.flatMap((one) => fit(one.name).slice(0, 1)), ...(other && { other: clean(other.name) }), texts: listed.map(({ name }) => name) }; }
  }
  if (!point) return { things: [], texts: [], unsure: true };
  const named = row.filter(({ name }) => nameLike(name)), left = named.filter(({ x }) => x < point.x), [nearest] = (left.length ? left : named).toSorted((a, b) => beside(a) - beside(b));
  if (nearest) {
    const found = fit(nearest.name), texts = row.filter((one) => beside(one) <= beside(nearest) + 1 || one.x > point.x && !left.length).map(({ name }) => name);
    if (found.length) return nearly(found, texts);
    // A word about the thing may stand between its name and the button, and that is not to be told apart from another name.
    return named.some(({ name }) => fit(name).length) ? { things: [], texts, unsure: true } : { things: [], other: clean(nearest.name), texts };
  }
  // A card or a panel has its name above the button. Another button above it belongs to another thing.
  const column = [];
  let last = point.y;
  for (const phrase of phrases.filter((one) => one.y + one.height / 2 < point.y && !row.includes(one) && one.x < point.x + one.height * 10 && one.x + one.width > point.x - one.height * 10).toSorted((a, b) => b.y - a.y)) {
    if (last - phrase.y - phrase.height > phrase.height * 4 || isButtonText(phrase.name) || label && plain(phrase.name) === plain(label)) break;
    column.push(phrase);
    last = phrase.y;
  }
  const above = column.filter(({ name }) => nameLike(name)), texts = [...row, ...column].map(({ name }) => name), found = above.filter(({ name }) => fit(name).length), title = above.at(-1);
  if (title && found.length === 1 && found[0] === title) return nearly(fit(title.name), texts);
  return above.length && !found.length ? { things: [], other: clean(title.name), texts } : { things: [], texts, unsure: true };
}

// The prices among such words. clear: it stands beside a word such as “price” or is all there is.
function pricesIn(texts, phrases = []) {
  const unsure = (text) => phrases.some((one) => one.unsure && one.name === text);
  return texts.flatMap((text) => amountsIn({ text, box: NOWHERE }).filter(({ value, percent, time }) => value > 0 && !percent && !time).map((one) => ({ value: one.value, unsure: one.unsure || unsure(text),
    clear: PRICE.test(text) || isButtonText(text) || DEED.test(text) || !!one.unit || ownMoney(text) || !letters(text.replace(/(?<=\d)[kKM]/g, '')) && !/[x×]/i.test(text) })));
}

// ---- The job ----

const DOES = { sell: 'Sell', drop: 'Drop', destroy: 'Destroy', buy: 'Buy', delete: 'Delete' };
const kindOf = (risk) => risk.kind === 'part' ? risk.deed : risk.kind;
const NO = words('not|never|dont|don.t|without|keep|except|but|nicht|ohne|behalte?|ausser|außer|no|sin|guarda|excepto|pas|sans|garde|sauf|tranne|tieni|kein\\p{L}*');

class OneOk {
  // window: where it counts. request: the words of the user it is for. table: what look_over has read: [{ name, marks }]
  constructor({ does, things, keep = [], most, money = '' }, { window, request = '', table = [] }) {
    Object.assign(this, { does: [...new Set(does)], keep: keep.map((one) => clean(one)).filter(Boolean), most: most ?? null, money: clean(money, 30), window: String(window), request: String(request ?? ''), spent: 0, last: null, settled: false });
    this.things = things.map(({ name, price, count = 1, is }) => {
      const seen = table.filter((one) => names(one.name, name));
      return { name: clean(name), price: price ?? null, count, done: 0, marks: [...new Set([...(is ? [clean(is, 40).toLowerCase()] : []), ...seen.flatMap(({ marks }) => [...marks]).filter((mark) => ['worn', 'locked'].includes(mark))])] };
    });
    // What the table shows as worn or locked stays, also when the AI forgets to say so.
    for (const { name, marks } of table) if (name && [...marks].some((mark) => ['worn', 'locked'].includes(mark)) && ![...this.keep, ...this.things.map((one) => one.name)].some((one) => names(name, one))) this.keep.push(clean(name));
    for (const { name } of this.things) {
      if (!letters(name)) throw new Error('Every thing of a job needs its name from the screen.');
      if (this.keep.some((one) => alike(plain(one), plain(name)))) throw new Error('“' + name + '” is in the job and also among what stays. Say which one it is.');
    }
    if (new Set(this.things.map(({ name }) => plain(name))).size < this.things.length) throw new Error('A thing is in this job twice. Give it once, with count.');
    if (this.does.includes('buy') && this.most === null) throw new Error('A job that buys needs most, the most to spend.');
  }

  over({ window, request = '' }) { return String(window) !== this.window || String(request ?? '') !== this.request; }

  // Unsaved work and what is gone for good are asked about each time.
  covers(risk) { return this.does.includes(kindOf(risk)) && !(risk.kind === 'delete' && (losesWork(risk.name) || forGood(risk))); }

  get marked() { return this.things.some(({ marks }) => marks.length); }

  // All of it stands there, because nobody can agree to what is left out.
  question() {
    const one = ({ name, price, count, marks }) => '“' + name + '”' + (count > 1 ? ' ×' + count : '') + (price === null && !marks.length ? '' : ' (' + [...(price === null ? [] : [String(price)]), ...marks].join(', ') + ')');
    return this.does.map((deed, i) => i ? deed : DOES[deed]).join(' and ') + ' ' + (this.things.length > 1 ? 'these ' + this.things.length + ' things' : 'this') + '?\n' + this.things.map(one).join(', ') +
      (this.keep.length ? '\nThis stays: ' + this.keep.join(', ') : '') + (this.most === null ? '' : '\nSpend at most ' + this.most + (this.money ? ' ' + this.money : '')) +
      '\nYour yes covers all of this. I ask again if a price or a thing is different.' + (this.does.some((deed) => ['destroy', 'buy'].includes(deed)) ? ' This cannot be undone.' : '');
  }

  // Whether the user has asked for just that already. Only for what would not be asked today either, and never for what is marked or bought.
  plainly(request) {
    const clauses = String(request ?? '').split(/[.!?;,\n]+|\s(?:but|aber|pero|mais|and|und|y|et)\s/iu);
    return this.does.every((deed) => ['sell', 'drop', 'destroy'].includes(deed) && askedFor(request, { deed, all: false })) && !this.marked && !clauses.some((clause) => NO.test(clause) && this.things.some(({ name }) => within(clause, name) !== false));
  }

  // Whether the money was named by the user and is none that is bought.
  get known() { return !this.does.includes('buy') || ownMoney(this.money) && plain(this.request).split(' ').some((word) => plain(this.money).split(' ').includes(word)); }

  wider(old) {
    return this.does.some((deed) => !old.does.includes(deed)) || (this.most ?? 0) > (old.most ?? 0) - old.spent || this.window !== old.window || plain(this.money) !== plain(old.money) ||
      this.things.some((one) => { const had = old.things.find((other) => plain(other.name) === plain(one.name)); return !had || one.count > had.count - had.done || one.price !== had.price || one.marks.some((mark) => !had.marks.includes(mark)); }) ||
      old.keep.some((name) => !this.keep.some((other) => plain(other) === plain(name)));
  }

  // How much there is of the money, or null when that is not clear.
  amountIn(phrases, bounds) {
    const key = nameKey(this.money);
    if (!key) return null;
    // “40 gold” beside a thing or its button is a price.
    const offers = phrases.filter(({ name }) => isButtonText(name) || nameLike(name)), price = (one) => offers.some((other) => other !== one && Math.abs(other.y - one.y) < one.height * 3 && Math.max(other.x - one.x - one.width, one.x - other.x - other.width) < one.height * 20);
    const lines = phrases.filter((one) => !/\d/.test(one.name) || !price(one)).map(({ name, x, y, width, height }) => ({ text: name, box: { x: (x - bounds.x) / bounds.width, y: (y - bounds.y) / bounds.height, width: width / bounds.width, height: height / bounds.height } }));
    const found = amountsOf(lines).filter(({ label, unsure, percent }) => !unsure && !percent && sameName(nameKey(label), key) && !PRICE.test(label));
    return new Set(found.map(({ value }) => value)).size === 1 ? found[0].value : null;
  }

  // Before a step. again: it only confirms the step right before. Gives { ok } or { why }, and what it would count as.
  check(risk, seen) {
    const { phrases = [], bounds } = seen, about = aboutPress({ ...seen, known: [...this.things, ...this.keep.map((name) => ({ name }))].map(({ name }) => name) }), buys = risk.kind === 'buy', step = { things: [], price: null, amount: null, again: !!risk.again };
    const no = (why) => ({ why, step });
    if (risk.all) return no('this is about everything and not only about the list');
    if (about.other) return no('“' + about.other + '” is not on the list');
    const found = [...new Set(about.things)], kept = found.find((name) => this.keep.includes(name) && !this.things.some((one) => one.name === name));
    if (kept) return no('“' + kept + '” is among what stays');
    if (about.unsure || !found.length || found.length > 1 && !seen.on?.length) return no('I can’t tell which thing this is about');
    step.things = about.things.map((name) => this.things.find((one) => one.name === name));
    const mark = about.texts.flatMap(marksIn).find((one) => !step.things.some(({ name, marks }) => plain(name).includes(plain(one)) || marks.some((known) => plain(known).includes(plain(one)) || plain(one).includes(plain(known)))));
    if (mark) return no('“' + found[0] + '” is marked as ' + mark);
    if (risk.again) return this.last && step.things.every((one) => this.last.things.includes(one)) ? this.priced(risk, about, phrases, step, no) : no('this is not the thing from the step before');
    step.amount = bounds ? this.amountIn(phrases, bounds) : null;
    const undone = this.failed(step) ? this.last.things : [], left = (one) => one.count - one.done + undone.filter((other) => other === one).length;
    for (const one of step.things) if (step.things.filter((other) => other === one).length > left(one)) return no('“' + one.name + '” was already done' + (one.count > 1 ? ' ' + one.count + ' times' : ''));
    const priced = this.priced(risk, about, phrases, step, no);
    if (priced.why) return priced;
    if (buys) {
      if (this.last?.amount !== null && this.last?.amount !== undefined) {
        if (step.amount === null) return no('I can’t read any more how much ' + this.money + ' is left');
        if (step.amount < this.last.amount - (this.last.cost ?? 0)) return no('the last step took more than it should have');
      }
      if (this.spentBy(step) + step.price > this.most) return no('it would come to ' + (this.spentBy(step) + step.price) + ', and the limit is ' + this.most);
      if (step.amount !== null && step.amount < step.price) return no('it costs ' + step.price + ', and there is only ' + step.amount);
    }
    return { ok: true, step };
  }

  priced(risk, about, phrases, step, no) {
    const buys = risk.kind === 'buy', wanted = step.things.length === 1 ? step.things[0].price : null, prices = pricesIn(about.texts, phrases), clear = prices.filter((one) => one.clear), values = [...new Set(clear.map(({ value }) => value))];
    if (!buys && wanted === null) return { ok: true, step };
    if (!clear.length) return buys && !(risk.again && this.last?.cost) ? no('I can’t read its price') : { ok: true, step };
    if (clear.some((one) => one.unsure) || values.length > 1) return no('I can’t read its price clearly');
    if (wanted !== null && values[0] !== wanted) return no('it says ' + values[0] + ' and not ' + wanted);
    if (risk.again && buys && values[0] !== this.last?.cost) return no('it says ' + values[0] + ' and not ' + this.last?.cost);
    step.price = values[0];
    return { ok: true, step };
  }

  // A purchase that has changed nothing was none.
  failed({ amount }) { const { last } = this; return !!last?.cost && last.amount !== null && amount === last.amount; }
  spentBy(step) { return this.spent - (this.failed(step) ? this.last.cost : 0); }

  // It is done now, also when the user has said yes to something different.
  took(risk, step) {
    if (step.again && this.last) return;
    this.spent = this.spentBy(step);
    if (this.failed(step)) for (const one of this.last.things) one.done--;
    for (const one of step.things) if (one) one.done++;
    const cost = risk.kind === 'buy' ? step.price ?? 0 : 0;
    this.spent += cost;
    this.last = { things: step.things, amount: step.amount, cost };
  }
}

// ---- Where a thing is dropped ----

const PLACES = [
  { deed: 'sell', text: 'sell or trade something that you have', words: words('sell|selling|buyback|shop|store|trade|trading|trader|vendor|merchant|market|auction|verkaufen|verkauf|laden|händler|handel|tauschen|vender|venta|tienda|comercio|comerciante|intercambio|vendre|boutique|marchand|échange|vendere|negozio|mercante|scambio|loja|comerciante|troca|sprzedaj|sklep|продать|магазин|торговец|обмен', '出售|商店|交易|売却|ショップ|取引|판매|상점|거래') },
  { deed: 'drop', text: 'drop something or throw it away', words: words('trash|trash can|bin|rubbish|garbage|discard|throw away|drop|junk|müll|papierkorb|mülleimer|wegwerfen|ablegen|basura|papelera|tirar|descartar|poubelle|corbeille|jeter|cestino|spazzatura|getta|lixo|lixeira|kosz|wyrzuć|мусор|корзина|выбросить', '垃圾桶|丢弃|ゴミ箱|捨てる|쓰레기통|버리기') },
  { deed: 'destroy', text: 'destroy something that you have, or take it apart', words: words('destroy|salvage|dismantle|disassemble|disenchant|scrap|recycle|recycler|zerlegen|zerstören|desmontar|destruir|détruire|démonter|distruggere|smontare|разобрать|уничтожить', '分解|销毁|破壊|분해') },
  { deed: null, words: words('inventory|backpack|bag|equipment|equipped|stash|storage|chest|bank|character|hotbar|quick slots?|crafting|inventar|rucksack|tasche|ausrüstung|lager|truhe|inventario|mochila|equipo|cofre|inventaire|sac|équipement|coffre|zaino|equipaggiamento|inventário|equipamento|ekwipunek|plecak|инвентарь|рюкзак|снаряжение', '背包|装备|仓库|持ち物|インベントリ|装備|인벤토리|가방|장비') },
];
// The nearest word at the place or over it that says what this part of the screen is for: { kind, deed, text, name }, or null.
function placeRisk(lines, { x, y }) {
  const near = lines.filter(({ text }) => text.length < 40).flatMap((line) => {
    const place = PLACES.find((one) => one.words.test(line.text)), aside = Math.max(0, line.x - x, x - line.x - line.width), above = y - line.y - line.height / 2;
    return place && above > -line.height * 3 ? [{ place, line, far: Math.hypot(aside * 1.5, above) }] : [];
  }).sort((a, b) => a.far - b.far)[0];
  return near?.place.deed ? { kind: 'part', deed: near.place.deed, text: near.place.text, all: false, name: near.line.text.trim().slice(0, 40) } : null;
}

// A button that shows nothing but a price
const onlyPrice = (text) => text.length < 30 && onlyMoney(text) && ownMoney(text);

module.exports = { OneOk, aboutPress, moneyOf, onlyPrice, placeRisk, realMoney, ownMoney };
