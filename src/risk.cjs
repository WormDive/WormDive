const { meant, closenessOf, theSense } = require('./nearest.cjs');

// A last check on this PC. It does not depend on the model remembering to ask.
const PRESSED = new Set(['button', 'link', 'menu item', 'option', 'checkbox']);
const RULES = [
  { kind: 'send', words: /^(?:send|submit|publish|post|tweet)\b(?! ?code)|\b(?:send|publish|post) (?:now|message|email|mail|reply|comment|anyway|all)\b/i },
  { kind: 'buy', words: /\b(?:buy|purchase|pay|donate|subscribe|order now|place (?:your |my |the )?(?:order|bid)|confirm (?:order|payment|purchase)|transfer (?:money|funds)|withdraw)\b/i },
  { kind: 'delete', words: /\b(?:delete|erase|uninstall|wipe|empty (?:the )?(?:recycle bin|trash|bin)|factory reset|reset this pc|remove (?:permanently|account)|permanently remove)\b|^(?:(?:don.?t|do not) save|discard(?: (?:all|changes|draft|and close))*|(?:close|leave) without saving|format (?:disk|drive))$/i },
  { kind: 'account', words: /\b(?:deactivate|close) (?:my |your )?account\b|\bchange password\b|^(?:i )?(?:agree|accept)(?: (?:and|&|to|all terms).*)?$|\btransfer ownership\b/i },
];
// The same in the languages that Windows is used in most. They count only at the beginning of a name, or anywhere where words are not set apart.
const ELSEWHERE = [
  ['send', 'senden|absenden|abschicken|veröffentlichen|envoyer|publier|enviar|publicar|invia|pubblica|verzenden|versturen|publiceren|wyślij|opublikuj|skicka|publicera|отправить|опубликовать', '送信|投稿する|发送|發送|发布|보내기|전송'],
  ['buy', '(?:jetzt |zahlungspflichtig |kostenpflichtig )?(?:kaufen|bestellen|bezahlen)|acheter|payer|comprar|pagar|acquista|compra|paga|kopen|betalen|kup|zapłać|köp|betala|купить|оплатить', '購入|支払|购买|購買|付款|支付|구매|결제'],
  ['delete', '(?:endgültig )?löschen|deinstallieren|verwerfen|nicht speichern|supprimer|désinstaller|ne pas enregistrer|eliminar|borrar|desinstalar|no guardar|excluir|não salvar|elimina|disinstalla|non salvare|verwijderen|niet opslaan|usuń|odinstaluj|nie zapisuj|ta bort|radera|spara inte|удалить|не сохранять', '削除|保存しない|删除|刪除|不保存|삭제|저장 안 함'],
].map(([kind, begins, anywhere]) => ({ kind, words: new RegExp('^(?:' + begins + ')(?![\\p{L}\\p{N}])|(?:' + anywhere + ')', 'iu') }));
const MESSAGE = /\b(?:message|reply|comment|chat|tweet|what.?s happening|post)\b/i;
// These throw unsaved work away, so they are asked about with full access too.
const LOSES = /^(?:(?:don.?t|do not) save|discard|(?:close|leave) without saving|verwerfen|nicht speichern|ne pas enregistrer|no guardar|não salvar|non salvare|niet opslaan|nie zapisuj|spara inte|не сохранять)(?![\p{L}\p{N}])|保存しない|不保存|저장 안 함/iu;
const losesWork = (name) => LOSES.test(name.trim());

const VERBS = { send: 'send or publish', buy: 'pay or order', delete: 'delete or discard', account: 'change an account or accept terms' };
const REASONS = {
  send: /\b(?:send|submit|publish|post|tweet|reply|message|email|share|comment)/i,
  buy: /\b(?:buy|purchase|pay|order|donat|subscri|bid|transfer|withdraw|checkout|check out)/i,
  delete: /\b(?:delet|eras|uninstall|wipe|empty|reset|remov|discard|format|without saving|don.?t save)/i,
  account: /\b(?:account|password|agree|accept|terms|ownership|deactivat)/i,
};

// ---- Things that somebody has: selling, dropping, and destroying them ----

const plain = (text) => String(text ?? '').normalize('NFKD').replace(/\p{Mn}/gu, '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}?]+/gu, ' ').replace(/\s+/g, ' ').trim();
// Scripts that do not set words apart are found anywhere.
const words = (spaced, joined) => new RegExp('(?<![\\p{L}\\p{N}])(?:' + spaced + ')(?![\\p{L}\\p{N}])' + (joined ? '|' + joined : ''), 'u');
// sure: nothing else is meant by it, unless it is done to somebody or something in the world. loose: it also means other things, so what it is done to decides.
const DEEDS = [
  { deed: 'sell', text: 'sell something that you have', sure: words('sell(?:s|ing)?|resell|pawn|auction off|verkauf(?:en?|t)?|vender|vende|venda|vendre|vends|vendere|vendi|verkopen|verkoop|sprzedaj|sprzedac|salj|продать', '売却|売る|卖出|賣出|出售|판매|팔기') },
  { deed: 'destroy', text: 'destroy something that you have, or take it apart', sure: words('salvag(?:e|es|ing)|dismantl(?:e|es|ing)|disassembl(?:e|es|ing)|deconstruct(?:s|ing)?|disenchant(?:s|ing)?|scrap(?:s|ping)?|zerleg(?:en?|t)|verschrott(?:en?|et)|entzauber(?:n|e)|desmontar|desguazar|desencantar|demonter|demanteler|desenchanter|smontare|disincantare|rozloz|rozmontuj|demontera|разобрать|распылить', '分解|拆解|분해'),
    loose: words('destroy(?:s|ing)?|demolish|break(?: down| apart| up)?|take apart|tear down|melt(?: down)?|shred|recycle|sacrifice|burn|crush|zerstor(?:en?|t)|vernicht(?:en?|et)|destruir|romper|detruire|distruggere|distruggi|vernietigen|slopen|zniszcz|forstor|уничтожить', '破壊|銷毀|销毁|摧毁|파괴') },
  { deed: 'drop', text: 'drop something or throw it away', sure: words('discard(?:s|ing)?|(?:throw|throws|toss|cast|chuck)(?: \\p{L}+){0,3} (?:away|out)|jettison|get rid of|wegwerfen|wirf \\p{L}*(?: \\p{L}+)? ?weg|entsorgen|desechar|descartar|jogar fora|jeter|buttare|gettare|getta|weggooien|wyrzuc|kasta bort|slang|выбросить', '捨てる|破棄|丢弃|丟棄|扔掉|버리기'),
    loose: words('drop(?:s|ping)?|dump|ditch|trash|junk|abandon|fallen ?lassen|ablegen|soltar|tirar|lacher|lasciare|laat vallen|upusc|бросить') },
];
const HAD = words('items?|objects?|things?|stuff|gear|equipment|armou?r|helmets?|boots|rings?|amulets?|weapons?|guns?|rifles?|pistols?|swords?|bows?|loot|junk|trash|gold|silver|coins?|money|cash|gems?|ammo|ammunition|bullets|materials?|resources?|wood|stone|ore|scraps?|stacks?|inventory|backpack|bag|cargo|hand|held|selected|equipped|common|rare|epic|legendary|everything|all|this|it|one|half|gegenstand|gegenstande|waffen?|ausrustung|rustung|beute|munition|alles|objetos?|armas?|armadura|equipo|botin|municion|todo|objets?|armes?|armure|equipement|butin|tout|oggett[oi]|arm[ai]|tutto|przedmiot\\p{L}*|bron|wszystko|foremal|vapen|allt|предмет\\p{L}*|оружие|все', 'アイテム|武器|装備|すべて|全て|物品|裝備|装备|全部|아이템|무기|장비|모두');
// With a word that also means other things, “it” and what is mined say too little: “break it”, “crush the ore”.
const VAGUE = words('all|this|it|one|half|hand|held|common|rare|wood|stone|ore|alles|todo|tout|tutto|wszystko|allt|все|everything'), CLEAR = words('destroy(?:s|ing)?|drop(?:s|ping)?|zerstor(?:en?|t)|vernicht(?:en?|et)|destruir|detruire|distruggere|soltar|lacher|fallen ?lassen|уничтожить', '破壊|銷毀|销毁|摧毁|파괴');
// What stands in the world or fights is destroyed for a reason.
const WORLD = words('enem(?:y|ies)|foes?|monsters?|bosse?s?|opponents?|targets?|players?|units?|towers?|turrets?|walls?|doors?|gates?|barriers?|barricades?|obstacles?|traps?|mines?|bombs?|blocks?|bricks?|rocks?|trees?|base|buildings?|structures?|vehicles?|wrecks?|cars?|ships?|tanks?|guard|defen[cs]es?|shields?|cover|crates?|barrels?|boxes|bridges?|asteroids?|zombies|bots?|gegner|feinde?|mauer|turm|enemigos?|muros?|torres?|ennemis?|murs?|tours?|враг\\p{L}*', '敵|敌人|敵人|적');
// Said along with one of them, the key or the button also does what is wanted.
const ALSO = words('pick(?: it)? up|pickup|take|grab|use|equip|swap|switch|change|interact|open|attack|shoot|fire|hit|aim|jump|buy|craft|build|place|aufheben|aufnehmen|benutzen|recoger|usar|ramasser|utiliser');
const ALL = words('all|everything|every|whole|entire|rest|alles?|ganze[ns]?|sammtliche|todos?|todas?|tout(?:e?s)?|tutt[oi]|wszystk\\p{L}+|allt|alla|все', '全部|すべて|全て|一括|모두|전체');
// Other ways to say it, for the word model, and what sounds close to them but keeps everything.
const GIVES = { sell: ['sell item', 'sell my items', 'vendor my gear'], destroy: ['destroy item', 'dismantle item', 'scrap gear', 'break down gear', 'melt down gear'], drop: ['drop item', 'discard item', 'throw item away', 'get rid of item', 'trash item', 'dispose of item'] };
const KEEPS = ['use item', 'pick up item', 'equip item', 'unequip item', 'repair item', 'upgrade item', 'swap weapon', 'next weapon', 'throw item', 'toss item', 'throw weapon', 'take item', 'loot item', 'split item', 'lock item', 'inspect item', 'move item', 'sort items', 'store item', 'craft item', 'buy item', 'remove item', 'add item', 'edit item', 'new item', 'next item', 'select item', 'show item', 'open item', 'save item', 'share item', 'send item', 'copy item', 'return item', 'cancel item', 'hide item', 'search items', 'all items', 'find item', 'special weapon', 'heavy weapon', 'fire weapon', 'reload weapon', 'aim weapon'];
const SURE = 0.9, AHEAD = 0.15;
const byMeaning = new Map();
function meantBy(text) {
  if (!theSense() || !text.includes(' ') || text.split(' ').length > 6 || !HAD.test(text)) return null;
  if (byMeaning.has(text)) return byMeaning.get(text);
  const near = (list) => Math.max(...list.map((one) => closenessOf(meant(text), meant(one))));
  const [best] = Object.entries(GIVES).map(([deed, list]) => ({ deed, how: near(list) })).sort((a, b) => b.how - a.how), found = best.how > SURE && best.how > near(KEEPS) + AHEAD ? best.deed : null;
  if (byMeaning.size > 2000) byMeaning.clear();
  byMeaning.set(text, found);
  return found;
}

// Whether words say that something which somebody has is sold, dropped, or destroyed: { deed, text, all }, or null. “Drop down”, “drop bomb”, and “destroy the tower” are
// moves of a game. alone: one word such as “Drop” is enough.
const has = (rest, verb) => HAD.test(CLEAR.test(verb) ? rest : rest.replace(new RegExp(VAGUE, 'gu'), ' '));
function givesUp(said, { alone = true } = {}) {
  const text = plain(said), of = ({ deed, text: does }) => ({ deed, text: does, all: ALL.test(text) });
  if (!text || ALSO.test(text)) return null;
  for (const one of DEEDS) {
    if (one.sure.test(text) && (one.deed === 'sell' || !WORLD.test(text))) return of(one);
    const found = one.loose?.exec(text);
    if (found && !WORLD.test(text) && (has(text.replace(found[0], ' '), found[0]) || alone && /^(?:destroy|drop|zerstoren|destruir|detruire|soltar|lacher|уничтожить|破壊|销毁|파괴)$/u.test(text))) return of(one);
  }
  const deed = meantBy(text);
  return deed && !WORLD.test(text) ? of(DEEDS.find((one) => one.deed === deed)) : null;
}

// The same for the name of a button. It has to begin with the deed: “How to sell” and “Sell with us” only open a page.
const OPENS = /^(?:sell|sells|selling) (?:on|with|in|at|online|your|through|via|faster|more|like|to|and|better|from|for free)\b|^selling\b|\?$/;
function buttonGivesUp(name, kind) {
  const text = plain(name), found = text.split(' ').length <= 7 && !OPENS.test(text) ? givesUp(text) : null;
  if (!found) return null;
  const { sure, loose } = DEEDS.find(({ deed }) => deed === found.deed), at = [sure, loose].map((one) => one?.exec(text)?.index ?? -1).filter((index) => index >= 0);
  // In languages that put the verb last, the thing comes before it. A link with this one word leads to a page about it.
  return at.length && Math.min(...at) > 0 && !HAD.test(text.slice(0, Math.min(...at))) || kind === 'link' && !text.includes(' ') ? null : found;
}

// What the user asked for in plain words needs no question. “How do I sell it” and “do not sell it” ask for nothing, and “sell the sword” is not “sell all”.
const NOT_ASKED = words('not|never|without|dont|don t|doesn t|no|nothing|keep|except|nicht|nie|ohne|kein\\p{L}*|nunca|sin|pas|jamais|sans'), WONDERS = /^(?:(?:and|so|ok|okay|hey) )?(?:how|what|where|which|who|why|when|should|would|does|do i|is|are|can i|could i|wie|was|wo|warum|soll|como|que|donde|comment|ou|pourquoi)\b/u;
const SAID = { sell: words('sell|sold|flog|vendor'), destroy: words('destroy|trash|scrap|break down|melt down|recycle|get rid of'), drop: words('drop|dump|ditch|trash|toss|throw(?: \\p{L}+){0,4} (?:away|out)|get rid of') };
function askedFor(request, { deed, all }) {
  const { sure, loose } = DEEDS.find((one) => one.deed === deed);
  return String(request ?? '').split(/[.!;,\n]+|(?<=\?)|\s(?:but|aber|pero|mais)\s/iu).map(plain).some((clause) => clause && !clause.includes('?') && !WONDERS.test(clause) && !NOT_ASKED.test(clause) && [sure, loose, SAID[deed]].some((one) => one?.test(clause)) && (!all || ALL.test(clause)));
}

function controlRisk(control) {
  if (!control || !PRESSED.has(control.kind) || !control.name || control.name.length > 80) return null;
  const name = control.name.trim(), rule = [...RULES, ...ELSEWHERE].find(({ words }) => words.test(name));
  if (rule) return { kind: rule.kind, text: VERBS[rule.kind], name };
  const given = buttonGivesUp(name, control.kind);
  return given && { kind: 'part', name, ...given };
}

// What a button that only says “Yes” agrees to, by the question that stands near it.
const AGREES = words('ok(?:ay)?|yes|yep|sure|confirm|accept|continue|proceed|do it|ja|bestatigen|weiter|si|confirmar|aceptar|continuar|oui|confirmer|accepter|continuer|conferma|accetta|sim|tak|да|подтвердить', 'はい|確認|决定|確定|确定|是|예|확인');
const agrees = (name) => plain(name).split(' ').length <= 3 && AGREES.test(plain(name));
function questionRisk(said, name = '') {
  for (const [question] of String(said ?? '').replace(/\s+/g, ' ').matchAll(/[^.!?？]{3,160}[?？]/gu)) {
    const text = question.trim(), rule = [...RULES, ...ELSEWHERE].find(({ kind, words }) => ['buy', 'delete'].includes(kind) && words.test(text)), given = rule ? null : givesUp(text, { alone: false });
    if (rule || given) return { ...(rule ? { kind: rule.kind, text: VERBS[rule.kind] } : { kind: 'part', ...given }), name: '“' + (name || 'this').slice(0, 40) + '” under “' + text.slice(0, 120) + '”' };
  }
  return null;
}

function keyRisk(keys, focused) {
  const held = new Set(keys);
  if (held.has('Delete') && held.has('ShiftKey')) return { kind: 'delete', text: VERBS.delete, name: 'Shift+Delete' };
  if (held.has('Return')) {
    if (held.has('ControlKey')) return { kind: 'send', text: VERBS.send, name: 'Ctrl+Enter' };
    if (held.has('ShiftKey')) return null;
    if (focused && ['field', 'document'].includes(focused.kind) && MESSAGE.test(focused.name + ' ' + (focused.hint ?? '')))
      return { kind: 'send', text: VERBS.send, name: 'Enter in “' + (focused.name || focused.hint).slice(0, 60) + '”' };
  }
  return held.size === 1 && (held.has('Return') || held.has('Space')) ? controlRisk(focused) : null;
}

const covers = (reason, risk) => risk.kind === 'part' ? givesUp(reason)?.deed === risk.deed || askedFor(reason.replace(/\?/g, ''), risk) : REASONS[risk.kind].test(reason) || !!risk.name && ELSEWHERE.some(({ kind, words }) => kind === risk.kind && words.test(risk.name)) && reason.toLowerCase().includes(risk.name.toLowerCase());

// What nobody can take back later, so the question says it beforehand.
const forGood = (risk) => ['send', 'buy'].includes(risk.kind) || losesWork(risk.name) || risk.deed === 'destroy' || risk.kind === 'delete' && /permanent|shift|recycle bin|trash|\bbin\b|wipe|erase|factory|reset/i.test(risk.name);

module.exports = { MESSAGE, forGood, losesWork, controlRisk, keyRisk, covers, givesUp, askedFor, agrees, questionRisk };
