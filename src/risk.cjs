// A last check on this PC. It does not depend on the model remembering to ask.
const PRESSED = new Set(['button', 'link', 'menu item', 'option', 'checkbox']);
const RULES = [
  { kind: 'send', words: /^(?:send|submit|publish|post|tweet)\b(?! ?code)|\b(?:send|publish|post) (?:now|message|email|mail|reply|comment|anyway|all)\b/i },
  { kind: 'buy', words: /\b(?:buy|purchase|pay|donate|subscribe|order now|place (?:your |my |the )?(?:order|bid)|confirm (?:order|payment|purchase)|transfer (?:money|funds)|withdraw)\b/i },
  { kind: 'delete', words: /\b(?:delete|erase|uninstall|wipe|empty (?:the )?(?:recycle bin|trash|bin)|factory reset|reset this pc|remove (?:permanently|account)|permanently remove)\b|^(?:(?:don.?t|do not) save|discard(?: (?:all|changes|draft|and close))*|(?:close|leave) without saving|format (?:disk|drive))$/i },
  { kind: 'account', words: /\b(?:deactivate|close) (?:my |your )?account\b|\bchange password\b|^(?:i )?(?:agree|accept)(?: (?:and|&|to|all terms).*)?$|\btransfer ownership\b/i },
];
const MESSAGE = /\b(?:message|reply|comment|chat|tweet|what.?s happening|post)\b/i;
const VERBS = { send: 'send or publish', buy: 'pay or order', delete: 'delete or discard', account: 'change an account or accept terms' };
const REASONS = {
  send: /\b(?:send|submit|publish|post|tweet|reply|message|email|share|comment)/i,
  buy: /\b(?:buy|purchase|pay|order|donat|subscri|bid|transfer|withdraw|checkout|check out)/i,
  delete: /\b(?:delet|eras|uninstall|wipe|empty|reset|remov|discard|format|without saving|don.?t save)/i,
  account: /\b(?:account|password|agree|accept|terms|ownership|deactivat)/i,
};

function controlRisk(control) {
  if (!control || !PRESSED.has(control.kind) || !control.name || control.name.length > 80) return null;
  const rule = RULES.find(({ words }) => words.test(control.name.trim()));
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

const covers = (reason, risk) => REASONS[risk.kind].test(reason);

module.exports = { MESSAGE, controlRisk, keyRisk, covers };
