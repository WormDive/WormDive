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

function controlRisk(control) {
  if (!control || !PRESSED.has(control.kind) || !control.name || control.name.length > 80) return null;
  const rule = [...RULES, ...ELSEWHERE].find(({ words }) => words.test(control.name.trim()));
  return rule ? { kind: rule.kind, text: VERBS[rule.kind], name: control.name.trim() } : null;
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

const covers = (reason, risk) => REASONS[risk.kind].test(reason) || !!risk.name && ELSEWHERE.some(({ kind, words }) => kind === risk.kind && words.test(risk.name)) && reason.toLowerCase().includes(risk.name.toLowerCase());

// What nobody can take back later, so the question says it beforehand.
const forGood = (risk) => ['send', 'buy'].includes(risk.kind) || losesWork(risk.name) || risk.kind === 'delete' && /permanent|shift|recycle bin|trash|\bbin\b|wipe|erase|factory|reset/i.test(risk.name);

module.exports = { MESSAGE, forGood, losesWork, controlRisk, keyRisk, covers };
