const { setTimeout: delay } = require('node:timers/promises');
const { hintsFrom, keyName, canHarm, helpsWhen, windowsKey } = require('./screen-keys.cjs');
const { givesUp } = require('./risk.cjs');
const { harms, linesOf } = require('./round-words.cjs');

// Picks things up while a game is played: reads the screen when there is a reason, and presses the key that a prompt names for taking, opening, or using
// something. native/Finds.cs notices the reasons and goes to things that are taken by walking over them. Nothing here knows what kind of game it is.

// Every way to write a letter is the same. A word with * may go on, and scripts without spaces have no edges of words.
const plain = (text) => String(text ?? '').normalize('NFKD').replace(/\p{Mn}/gu, '').normalize('NFC').replace(/[’‘`´]/g, "'").toLowerCase();
const words = (list, flags = 'u') => {
  const all = plain(list).split(/\s*,\s*/).filter(Boolean).sort((a, b) => b.length - a.length), joined = all.filter((one) => /[\u3040-\u9fff\uac00-\ud7af]/.test(one)), spaced = all.filter((one) => !joined.includes(one));
  return new RegExp('(?<![\\p{L}\\p{N}])(?:' + spaced.join('|').replace(/\*/g, '\\p{L}*').replace(/ /g, '\\s+') + ')(?![\\p{L}\\p{N}])' + (joined.length ? '|' + joined.join('|') : ''), flags);
};

const TAKE = words('pick* up, pickup, loot*, take, takes, taking, grab*, collect*, gather*, scoop* up, snatch*, hoover* up, aufheben, heb* auf, aufnehmen, nehmen, nimm, einsammeln, sammel*, aufsammeln, mitnehmen, plunder*, einstecken, recoger, recoge*, recoja*, coger, coge, tomar, agarrar, saquear, saquea, recolectar, ramass*, prendre, prends, recuperer, fouiller, raccogli*, prendi, prendere, pegar, pega, apanhar, coletar, oppakken, pak* op, rapen, podnies*, podnos*, zbieraj, zbierz, wez, plocka*, ta upp, подобрать, подбери*, подбирай*, взять, возьми*, собрать, собери*, собирай*, поднять, обыскать, topla*, al, 拾う, 拾って, 拾え, 取る, 集めて, 拾取, 捡起, 撿起, 捡, 拿取, 收集, 줍기, 주워, 획득');
const OPEN = words('open, search, offne*, durchsuchen, abrir, registrar, ouvrir, apri, aprire, openen, otworz, oppna, открыть, ac, 開ける, 開く, 打开, 打開, 열기');
const USE = words('use, interact, activate, touch, drink, eat, heal, benutzen, verwenden, interagieren, aktivieren, trinken, usar, interactuar, activar, beber, utiliser, interagir, activer, boire, usa, interagisci, gebruiken, uzyj, anvand, использовать, взаимодействовать, kullan, 使う, 調べる, 使用, 互动, 互動, 交互, 사용, 상호작용');
// What costs or gives away something, leaves the place, or begins to talk with somebody. It stays with the user and the AI.
const NOT = words('buy*, purchas*, sell*, trade*, trading, barter, pay*, cost*, price*, spend, donate*, offer, sacrific*, swap*, replace*, exchang*, steal*, pickpocket, drop*, destroy*, discard*, salvag*, dismantl*, upgrade*, craft*, repair*, accept*, agree*, sign*, join*, vote*, hire, recruit, challenge*, duel, surrender, quit, exit*, leave*, enter*, travel*, teleport*, portal*, depart*, next level, next floor, next area, next stage, go to, climb*, ride, mount, drive, board, talk*, speak*, chat*, ask, greet, merchant*, vendor*, trader*, shop*, store, dealer, seller*, innkeeper, blacksmith, quest*, bomb*, trap*, self destruct, reset*, restart*, save, '
  + 'kauf*, verkauf*, handel*, tausch*, bezahl*, kosten, preis, spend*, opfern, ersetzen, stehlen, fallen lassen, zerstor*, wegwerfen, verlassen, betreten, reisen, reden, sprechen, rede*, sprich, ansprechen, handler*, annehmen, kampfen, comprar, compra, vender, venta, pagar, coste, precio, cambiar, intercambiar, robar, soltar, destruir, salir, entrar, viajar, hablar, habla*, mercader*, aceptar, acheter, achat, vendre, payer, cout, prix, echanger, remplacer, voler, jeter, detruire, sortir, quitter, entrer, voyager, parler, parle*, marchand*, accepter, '
  + 'comprare, vendere, scambia*, parla*, esci, entra, falar, trocar, sair, kopen, verkopen, praten, verlaten, kup, sprzedaj, rozmawiaj, wyjdz, kopa, salj, prata, купить, продать, обменять, украсть, выбросить, выйти, войти, говорить, поговорить, торгов*, satin, sat, konus*, 買う, 売る, 捨てる, 話す, 入る, 出る, 交換, 盗む, 购买, 購買, 出售, 交易, 丢弃, 交谈, 對話, 对话, 离开, 離開, 进入, 進入, 替换, 偷, 구매, 판매, 버리기, 대화, 나가기, 입장, 교환');
const MONEY = 'gold, coin*, gem*, credit*, cash, dollar*, token*, silver, crystal*, diamond*, soul*, points, money, munze*, moneda*, piece*, monet*, монет*, 金币, コイン, 골드';
const PRICE = new RegExp('[$€£¥₩₽]\\s?\\d|\\d\\s?[$€£¥₩₽]|(?:\\bfor|\\bfur|\\bpor|\\bpour|[:(\\[-])\\s*\\d+\\s*(?:\\)|\\]|$|' + words(MONEY).source + ')|\\p{L}.*\\s\\d[\\d.,]*\\s*(?:' + words(MONEY).source + ')', 'u');
const HOLD = words('hold, holding, press and hold, halten, halte, gedruckt*, manten*, mantener, maintenir, maintenez, maintiens, tieni, tenere, segure, segurar, houd, przytrzymaj, hall, удерживайте, удерживай, удерживать, basili, 長押し, 按住, 长按, 長按, 길게');
const HELPS = words('health, heal*, medkit*, med kit*, first aid, potion*, bandage*, life, hp, heilung, heiltrank, leben, salud, vida, soin*, vie, vita, cura, здоровье, аптечк*, 回復, 生命, 血包, 체력');

// What taking something says when there is no more room.
const BAG = 'inventory, bag, bags, backpack, pack, storage, pouch, satchel, pockets, slots, stash, weight, inventar, rucksack, tasche, taschen, beutel, inventario, mochila, bolsa, inventaire, sac, zaino, borsa, rugzak, inventaris, tas, ekwipunek, plecak, ryggsack, vaska, инвентарь, рюкзак, сумка, envanter, canta', FILLED = 'full, overflowing, maxed, voll, lleno, llena, plein, pleine, pieno, piena, cheio, cheia, vol, pelny, pelna, full, полон, полна, заполнен, переполнен, dolu';
const FULL = [new RegExp(words(BAG).source + '.{0,20}?' + words(FILLED).source, 'u'), new RegExp(words(FILLED).source + '.{0,12}?' + words(BAG).source, 'u'), /(?:持ち物|インヘントリ|ハック|かはん|荷物|背包|物品栏|物品欄|行囊|包裹|가방|인벤토리|배낭).{0,8}(?:いっはい|満杯|一杯|已?满|已?滿|가득|꽉)|これ以上.{0,4}持てません|空间不足|空間不足|공간이? ?부족/u,
  words("no room, no more room, not enough room, not enough space, no space, no more space, no free slot*, no empty slot*, out of space, can't carry, cannot carry, can not carry, can't hold any, cannot hold any, too heavy, overencumbered, over encumbered, encumbered, overburdened, carry limit, kein platz, keinen platz, nicht genug platz, zu schwer, sin espacio, no hay espacio, no queda espacio, no puedes llevar, plus de place, pas assez de place, trop lourd, nessuno spazio, spazio insufficiente, sem espaco, geen ruimte, brak miejsca, ingen plats, нет места, недостаточно места, перегруз*")].map((one) => new RegExp(one.source.normalize('NFC'), 'u'));
const fullIn = (lines) => lines.find((text) => FULL.some((one) => one.test(plain(text)))) ?? null;
// A line that says that something was taken. What others do in the same moment says nothing about that.
const GOT = new RegExp('^\\s*[+＋]\\s?\\d|' + words('picked up, obtained, received, acquired, looted, collected, added to, you got, you found, erhalten, aufgehoben, gefunden, obtenido, recogido, has recibido, obtenu, ramasse, recu, ottenuto, obtido, ontvangen, zdobyto, получено, подобрано, 手に入れた, 入手した, 获得, 獲得, 획득했').source, 'u');

// ---- What the user says ----

const THINGS = words("loot, stuff, item*, thing*, drop, drops, goodies, pickup*, pick-up*, treasure*, chest*, crate*, supplies, ammo, coins, gold, money, gems, resources, materials, gear, equipment, weapons, powerup*, power-up*, medkit*, potion*, junk, trash, beute, zeug, sachen, kram, gegenstand*, dinge, munition, munzen, truhen, schatz*, ausrustung, botin, objetos, cosas, tesoro*, monedas, cofres, municion, butin, objets, truc*, affaires, tresor*, pieces, coffres, bottino, oggetti, cose, monete, itens, coisas, moedas, saque, spullen, voorwerpen, buit, munten, lup*, przedmioty, rzeczy, skarb*, monety, saker, foremal, mynt, лут*, вещи, предмет*, добыч*, монет*, ganimet*, esya*, アイテム, 道具, お宝, 宝箱, コイン, 战利品, 戰利品, 东西, 東西, 物品, 道具, 宝箱, 金币, 아이템, 전리품, 물건");
const ALL = words('everything, all, all of it, anything, whatever, each, every, alles, was du findest, todo, todos, todas, tout, toutes, tous, tutto, tudo, wszystko, allt, все, всё, hepsini, her sey*, 全部, すべて, 全て, 所有, 모두, 전부'), POINTS = words('it, them, that, those, this, these, das, die, es, sie, eso, lo, los, las, ca, les, le, la, quello, isso, dat, to, det, это, их');
const NEVER = words("don't, dont, do not, never, stop, stops, quit, no more, without, not, nothing, no need, enough, nicht, nichts, kein, keine, keinen, hor auf, aufhoren, no, nunca, nada, deja de, para de, pare de, ne, pas, rien, arrete, jamais, non, niente, smetti, nao, niet, niets, stop met, nie, przestan, inte, sluta, не, ничего, хватит, перестань, hicbir, birak, 拾わないで, やめて, 不要, 别, 別, 停止, 하지마, 그만");
const LEAVE = words('leave, leaving, ignore, ignoring, skip*, forget, miss, missing, pass up, walk past, lass, lasse, lassen, ignorier*, vergiss, liegen, liegenlassen, deja, dejar, ignora*, olvida, laisse*, ignore*, oublie, lascia, lasciare, deixa, deixe, laat, negeer, zostaw, ignoruj, strunta, lamna, оставь, игнорируй, забудь, birak, 無視, 忽略, 무시');
// Words with another meaning: “take them all out”, “take cover”, “grab him”.
const OTHER = /\btake\b.{0,24}\bout\b|\btake (?:cover|aim|care|over|off|down|him|her|a (?:break|look|screenshot|picture))\b|\b(?:let|letting|before) (?:him|her|them|anyone|anybody|enemies|the (?:enem|other)\w*)\b|\bpick\w* up (?:the )?(?:pace|speed|phone|call)\b/;
const ASKS = /^(?:did|have|has|had|was|were|why|what|where|how|which|who|when|is|are|does|hast|hat|warum|wieso|was hast|has recog|por que|pourquoi|as-tu|почему)\b/;

// “Pick that up” is the same as “pick up that”.
const together = (clause) => clause.replace(/(?<!\p{L})((?:pick|scoop|snap|heb|sammel|pak)\p{L}*)((?:\s\p{L}+){1,3})\s(up|auf|op)(?!\p{L})/u, '$1 $3$2');

// Whether somebody wants things to be picked up: all, none, or null when it is about something else.
function wishOf(said) {
  for (let clause of plain(said).split(/[.;!?\n]+|,\s|\s(?:but|aber|pero|mais|но)\s/).map((one) => one.trim()).filter(Boolean)) {
    clause = together(clause);
    if (OTHER.test(clause) || ASKS.test(clause) || givesUp(clause)) continue;
    const take = TAKE.test(clause), thing = THINGS.test(clause), leave = LEAVE.test(clause), never = NEVER.test(clause.replace(/\bno matter\b|\bwhy not\b/g, ' '));
    // “Loot” alone is meant as well. “Take it” can be anything, but “pick it up” cannot.
    const meant = take && (thing || ALL.test(clause) || never && /^(?:\p{L}+\s){1,2}\p{L}+$/u.test(clause) || /^(?:\p{L}+\s)?loot\p{L}*(?:\s\p{L}+)?$/u.test(clause) || POINTS.test(clause) && /\bup\b|auf|ramass|recog|raccog|подб|拾/.test(clause)) || leave && (thing || never && /\bbehind\b/.test(clause) || POINTS.test(clause) && /\b(?:there|lying|on the (?:ground|floor)|liegen|liegenlassen|par terre|en el suelo|a terra)\b/.test(clause));
    if (meant) return leave !== never ? 'none' : 'all';
  }
  return null;
}

// ---- What the screen says ----

const middle = ({ x = 0, y = 0, width = 0, height = 0 }) => [x + width / 2, y + height / 2];
const aroundOf = (...all) => { const list = all.filter((one) => Number.isFinite(one.x)), right = Math.max(...list.map(({ x, width }) => x + width)), bottom = Math.max(...list.map(({ y, height }) => y + height)), x = Math.min(...list.map((one) => one.x)), y = Math.min(...list.map((one) => one.y)); return list.length ? { x, y, width: right - x, height: bottom - y } : null; };
const beside = (a, b) => { const [ax, ay] = middle(a), [bx, by] = middle(b); return Math.abs(ay - by) < Math.max(12, a.height * 0.7) ? Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width) < 60 : Math.abs(ax - bx) < Math.max(a.width, b.width) / 2 + 15 && Math.abs(ay - by) < 70; };
const KEY_ALONE = /^[\[({<【「|]?\s*([\p{L}\p{N}]{1,12}|[^\s\p{L}\p{N}])\s*[\])}>】」|]?$/u;

// What a prompt does: take, open, use, or null for everything that is not surely harmless. near: what stands around it.
function deedOf(does, near = []) {
  const text = plain(does), rest = text.replace(TAKE, ' ').replace(/^[^\p{L}\p{N}$€£¥₩₽(]+/u, '').trim(), deed = TAKE.test(text) ? 'take' : OPEN.test(text) ? 'open' : USE.test(text) ? 'use' : null;
  if (!deed || NOT.test(text) || PRICE.test(rest) || givesUp(does)) return null;
  // What is taken can be called a map or a bag of coins. What is opened or used must not be one.
  if (deed !== 'take' && (canHarm(does) || harms(does))) return null;
  return near.some((line) => NOT.test(plain(line)) || PRICE.test(plain(line)) || givesUp(line)) ? null : deed;
}

// lines: as the notes of a game take them, in thousandths of the window. Gives { keys, does, deed, hold, helps, line, box } for each thing that can be taken, opened,
// or used right now, what helps first.
function promptsIn(lines) {
  const given = lines.filter(({ text }) => typeof text === 'string' && text.trim() && text.length < 120).slice(0, 200), found = [];
  const add = (keys, does, text, ...of) => {
    const box = aroundOf(...of), close = given.filter((one) => !of.includes(one) && box && Number.isFinite(one.x) && beside(box, one) && !keyName(KEY_ALONE.exec(one.text.trim())?.[1])).map((one) => one.text), deed = windowsKey(keys) && deedOf(does, close);
    if (deed && !found.some((one) => one.keys === keys && one.does === does)) found.push({ keys, does: does.trim(), deed, hold: HOLD.test(plain(text)), helps: HELPS.test(plain(does)) || helpsWhen(does) === 'hurt', line: text, box });
  };
  for (const line of given) {
    const alone = KEY_ALONE.exec(line.text.trim()), key = alone && keyName(alone[1]);
    if (key && !TAKE.test(plain(line.text)) && !OPEN.test(plain(line.text))) {
      // The key is a picture of its own, and the words stand beside or below it.
      const label = Number.isFinite(line.x) && given.filter((one) => one !== line && beside(line, one) && deedOf(one.text)).sort((a, b) => Math.hypot(...middle(a).map((at, i) => at - middle(line)[i])) - Math.hypot(...middle(b).map((at, i) => at - middle(line)[i])))[0];
      if (label) add(key, label.text, label.text, line, label);
      continue;
    }
    const hints = hintsFrom([line]).filter(({ does }) => does);
    for (const { keys, does } of hints) add(keys, does, line.text, line);
    if (hints.length) continue;
    // Some languages say the key first and then that it is pressed.
    const first = /^[\[「【]?([A-Z0-9])[\]」】]?\s*(?:キー|ボタン)?\s*(?:を?(?:長押し|押し)(?:して|て)?|を?ホールド(?:して)?|키?를?\s*(?:길게\s*)?눌러(?:서)?)\s*(.+)$/u.exec(line.text.trim());
    if (first) { add(first[1], first[2], line.text, line); continue; }
    // “E Aufheben” and “Ramasser F”: a key is a capital letter, a digit, or a name of its own.
    const parts = line.text.trim().split(/\s+/), isKey = (part) => /^[\[({<|]?(?:[A-ZА-Я]|\d)[\])}>|]?$/u.test(part) || part.length > 1 && !TAKE.test(plain(part)) && !USE.test(plain(part)) && !!keyName(part);
    for (const [at, rest] of [[0, parts.slice(1)], [parts.length - 1, parts.slice(0, -1)]]) if (rest.length && rest.length < 7 && isKey(parts[at])) { const name = keyName(parts[at].replace(/[^\p{L}\p{N}]/gu, '')); if (name) { add(name, rest.join(' '), line.text, line); break; } }
  }
  const rank = { take: 1, open: 2, use: 3 };
  return found.sort((a, b) => b.helps - a.helps || rank[a.deed] - rank[b.deed]);
}

// ---- While it plays ----

const PACE = 250, SOONEST = 600, LATEST = 6000, TRIES = 3;
const nameOf = ({ keys, does }) => keys + ' ' + plain(does).replace(/\d+/g, '#').slice(0, 50), lineKey = (text) => linesOf(text)[0] ?? plain(text).trim();

class PickUps {
  // ask: native's playAround. read: the lines of the window. may: whether a key may be pressed. tell: says something to the AI once. saved: what was learned about
  // this game, as { [prompt]: { worked, failed, hold } }. save: keeps it. usual: lines that always stand there.
  constructor({ ask, read, may, tell, saved = {}, save = () => {}, usual = () => null, wish = null, now = Date.now, rest = (time) => delay(time) }) {
    Object.assign(this, { ask, read, may, tell, saved, save, usual, wish, now, rest, due: false, gap: SOONEST, readAt: -Infinity, cameAt: -Infinity, danger: false, moved: false, inVain: 0, stopped: false, began: null, tried: new Map(), gone: new Set(), gave: false, taken: 0 });
  }

  // What the user wants from now on. It also begins again after a full bag.
  wants(wish) { Object.assign(this, { wish, changed: true, due: wish === 'all', gap: SOONEST, inVain: 0, stopped: false }); this.tried.clear(); }

  stop(why) {
    Object.assign(this, { stopped: true, changed: true });
    this.tell(why + ' It picks up nothing more in this play until the user wants it. The play goes on.');
  }

  request(more) {
    const fields = { ...((this.changed || more?.first) && { pickUp: this.stopped ? 'none' : this.wish }), ...(this.gave && { gave: true }), ...(more?.use && { use: more.use }) };
    this.changed = this.gave = false;
    return this.ask(fields);
  }

  async step() {
    const seen = await this.request();
    if (!seen) return;
    const now = this.now();
    if (seen.began !== this.began) { Object.assign(this, { began: seen.began, due: false, danger: false, gains: seen.gains, changed: true }); this.tried.clear(); }
    if (seen.resting || seen.pressing) return;
    const came = seen.came === null || seen.came === undefined ? -Infinity : now - seen.came, still = seen.still !== null && seen.still !== undefined && seen.still > 500;
    // Something came up, a fight is over, the figure has stopped, something was gained, or the user wants everything.
    if (came > this.cameAt + 150) { this.cameAt = came; this.due = true; }
    if (this.danger && !seen.danger || still && this.moved || seen.gains > (this.gains ?? 0) || this.wish === 'all' && now - this.readAt > 4000) this.due = true;
    Object.assign(this, { danger: seen.danger, moved: seen.still !== null && !still, gains: seen.gains });
    const needy = typeof seen.health === 'number' && seen.health < 0.6;
    if (this.wish === 'none' || this.stopped || !this.due || seen.danger && !needy || now - this.readAt < this.gap) return;
    this.due = false; this.readAt = now;
    const lines = await this.read();
    if (!lines || this.wish === 'none' || this.now() - now > 2000) return;
    const texts = lines.map(({ text }) => text), full = fullIn(texts.filter((text) => !this.always(text)));
    this.sawGone(texts);
    if (full && this.taken + this.inVain > 0) return this.stop('The game says “' + full.trim().slice(0, 60) + '”.');
    const prompt = promptsIn(lines).find((one) => !this.always(one.line) && (!seen.danger || one.helps) && this.worth(one) && this.may(one.keys) !== false);
    // Reading that finds nothing becomes rare, for example while a view with much in it turns.
    if (!prompt) { this.gap = Math.min(this.gap * 1.6, this.wish === 'all' ? 2000 : LATEST); return; }
    this.gap = SOONEST;
    await this.use(prompt, seen, texts);
  }

  // A line that stood there from the start says nothing, until it was gone once.
  always(text) { const line = lineKey(text); return !!this.usual()?.has(line) && !this.gone.has(line); }
  sawGone(texts) { const now = new Set(texts.map(lineKey)); for (const line of this.usual() ?? []) if (!now.has(line)) this.gone.add(line); }

  worth(one) {
    const known = this.saved[nameOf(one)], tries = this.tried.get(nameOf(one)) ?? 0;
    return tries < (known && !known.worked && known.failed >= TRIES ? 1 : TRIES);
  }

  async use(prompt, before, texts) {
    const name = nameOf(prompt), known = this.saved[name], tries = this.tried.get(name) ?? 0;
    if (!await this.may(prompt.keys, true)) { this.tried.set(name, TRIES); return; }
    // Many games want a key to be held and do not say it. So the second try holds it.
    const hold = prompt.hold || (known?.hold ? tries !== 1 : tries === 1), { x, y, width, height } = prompt.box ?? {};
    const pressed = await this.request({ use: { keys: [windowsKey(prompt.keys)], ms: hold ? 1800 : 90, helps: prompt.helps, ...(prompt.box && { box: [x, y, x + width, y + height].map((one) => one / 1000) }) } });
    if (!pressed || pressed.refused) { this.due = !!pressed; return; }
    for (let waited = 0; waited < (hold ? 2200 : 0); waited += 200) { await this.rest(200); if (!(await this.request())?.pressing) break; }
    await this.rest(450);
    const lines = await this.read(), now = await this.request();
    if (!lines || !now || now.began !== before.began) return;
    this.readAt = this.now();
    const after = lines.map(({ text }) => text), fresh = after.filter((text) => !texts.includes(text)), full = fullIn(fresh), same = promptsIn(lines).some((one) => nameOf(one) === name);
    const worked = !full && (!same || now.gains > before.gains || fresh.some((text) => GOT.test(plain(text))));
    const kept = this.saved[name] = { worked: 0, failed: 0, ...known };
    if (worked) { kept.worked = Math.min(99, kept.worked + 1); kept.failed = 0; if (hold) kept.hold = true; else delete kept.hold; this.tried.delete(name); Object.assign(this, { inVain: 0, taken: this.taken + 1, gave: prompt.deed === 'take', due: true }); }
    else if (!full) { kept.failed = Math.min(99, kept.failed + 1); this.tried.set(name, tries + 1); this.inVain++; this.due = true; }
    const names = Object.keys(this.saved);
    for (const old of names.slice(0, Math.max(0, names.length - 40))) delete this.saved[old];
    this.save();
    if (full) return this.stop('The game says “' + full.trim().slice(0, 60) + '”.');
    if (this.inVain >= TRIES) this.stop('“' + prompt.does.slice(0, 60) + '” with ' + prompt.keys + ' was tried ' + TRIES + ' times and nothing changed, so there may be no room or something is missing for it.');
  }

  async run(over) {
    for (let bad = 0; !over() && bad < 20;) {
      await this.rest(PACE);
      if (over()) return;
      // Between two rounds nothing plays, and then there is nothing to ask.
      try { await this.step(); bad = 0; } catch (error) { if (!/^Nothing is (?:playing|being played)/.test(error?.message ?? '')) bad++; }
    }
  }
}

module.exports = { PickUps, promptsIn, deedOf, wishOf, fullIn };
