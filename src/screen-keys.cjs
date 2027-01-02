const { gameKey } = require('./protocol.cjs');
const { givesUp } = require('./risk.cjs');

// Which keys a game has and what they do, from the words on its screen, and when something like that helps, from what it is called.
// play-plan.cjs reads what a person or the AI says about keys. Here it is what a game writes on its screen, without sentences and with reading mistakes.

// Names that people read easily and that gameKey knows too.
const READABLE = {
  ShiftKey: 'Shift', ControlKey: 'Ctrl', Menu: 'Alt', Return: 'Enter', Back: 'Backspace', LButton: 'LeftMouse', RButton: 'RightMouse', MButton: 'MiddleMouse', LWin: 'Win',
  OemMinus: 'Minus', Oemplus: 'Plus', OemComma: 'Comma', OemPeriod: 'Period', OemQuestion: 'Slash', OemSemicolon: 'Semicolon', OemQuotes: 'Quote', OemPipe: 'Backslash', Oemtilde: 'Tilde', OemOpenBrackets: 'BracketLeft', OemCloseBrackets: 'BracketRight',
};
// As Windows calls it, or null
const windowsKey = (said) => typeof said === 'string' && said.trim() ? gameKey.safeParse(said.trim()).data ?? null : null;
function keyName(said) {
  const found = windowsKey(said);
  return found && (READABLE[found] ?? found.replace(/^D(?=\d$)/, ''));
}

// One press, several together, or several in a row, as the play tool takes its actions: “Q”, “Shift+W”, “J J K”, “L:250”. Empty when it is none.
const WAY = /^(?:toward|away)s?$/i;
function keysOf(said) {
  const text = (Array.isArray(said) ? said.filter((one) => typeof one === 'string').join('+') : typeof said === 'number' ? String(said) : typeof said === 'string' ? said : '').trim();
  if (!text || text.length > 80) return '';
  const whole = keyName(text);
  if (whole) return whole;
  // Several with one meaning: the first of them is enough.
  if (/\S\s*\/\s*\S|\sor\s/i.test(text)) return keysOf(text.split(/\s*\/\s*|\s+or\s+/i)[0]);
  const words = text.replace(/\s*\+\s*/g, '+').replace(/^(?:press|hold|tap|hit)\s+/i, '').split(/[\s,>]+/).filter(Boolean), made = [];
  const part = (word) => WAY.test(word) ? word.toLowerCase().replace(/s$/, '') : words.length > 1 && /^back$/i.test(word) ? 'away' : keyName(word);
  let real = false;
  for (let at = 0; at < words.length;) {
    let found = null, used = 0;
    // “Right mouse button” is one key, and “J K” is two.
    for (const many of words[at].length > 1 ? [3, 2, 1] : [1]) {
      if (at + many > words.length) continue;
      const [, names, time] = /^(.*?)(?::(\d{1,4})(?:ms)?)?$/.exec(words.slice(at, at + many).join(' ')), parts = names.split('+').map(part);
      if (!names || parts.includes(null)) continue;
      found = [...new Set(parts)].join('+') + (time ? ':' + time : ''); used = many;
      real ||= parts.some((one) => !WAY.test(one));
      break;
    }
    if (!found) return '';
    made.push(found); at += used;
  }
  const all = made.join(' ');
  return real && made.length <= 8 && all.length <= 60 ? all : '';
}

// Every letter without its accent, and as many letters as before, so that places in both texts are the same.
const fold = (text) => [...text].map((one) => one.length > 1 ? one : one.normalize('NFD')[0]).join('').toLowerCase();
// * stands for any ending. Scripts without spaces have no edges of words. All letters of Unicode would make the patterns slow to build.
const LETTER = '[a-zßа-я]';
const anyOf = (words, flags = 'u') => {
  const list = fold(words).split(/\s*,\s*/).filter(Boolean).sort((a, b) => b.length - a.length), spaced = list.filter((one) => /[a-zа-я]/.test(one)), joined = list.filter((one) => !/[a-zа-я]/.test(one));
  return new RegExp('(?<!' + LETTER + ')(?:' + spaced.join('|').replace(/\*/g, LETTER + '*').replace(/ /g, '\\s+') + ')(?!' + LETTER + ')' + (joined.length ? '|' + joined.join('|') : ''), flags);
};

// What an ability is for, by many names for it. The first word decides when it says what is done, otherwise the last one: a fire slash is a slash.
const HELPS = [
  ['hurt', 'heal*, drink*, eat, bandage*, cure*, mend*, regenerat*, heile*, trinken, curar*, soigner, beber', 'healing, medkit*, medpack*, potion*, health, flask*, elixir*, first aid, restore*, recover*, lifesteal, heilung, heiltrank, trank, cura, curacion, pocion*, soin*, vida, лечение, зелье, 回復, 治疗, 治療, 회복'],
  ['danger', 'dodg*, block*, parry*, evad*, deflect*, guard*, defend*, duck*, sidestep*, retreat*, counter*, ausweich*, parier*, esquiv*, bloque*, parer, parar', 'roll*, shield*, barrier*, parade, invulnerab*, invincib*, immun*, reflect*, vanish*, blink, disengage*, backstep*, escape*, cloak*, schild*, rolle, abwehr*, escudo*, bouclier*, roulade*, defen*, уклонение, блок, щит, 回避, 防御, 闪避, 格挡, 회피'],
  ['far', 'shoot*, throw*, toss*, hurl*, launch*, snipe*, lob, werfen, wirf, schiess*, schieß*, disparar*, lanzar*, tirer, lancer, leap*, lunge*, pounce*, grapple*', 'fire, shot*, cast*, spell*, rang*, projectile*, bullet*, arrow*, bow, gun*, rifle*, pistol*, cannon*, missile*, rocket*, grenade*, bomb*, fireball*, firebolt*, frostbolt*, bolt*, beam*, laser*, orb*, meteor*, lightning, hook*, harpoon*, javelin*, dash*, gap closer*, boomerang*, mine*, magic*, blast*, schuss*, wurf*, zauber*, pfeil*, feuerball*, granate*, disparo*, flecha*, hechizo*, tir, fleche*, sort, выстрел, бросок, 射撃, 射击, 投掷, 魔法'],
  ['close', 'attack*, slash*, punch*, bite*, kick*, stab*, strike*, hit*, smash*, slam*, bash*, cut*, chop*, swing*, smack*, claw*, schlag*, trete*, atacar*, golpear*, attaquer, frapper', 'melee, uppercut*, jab*, cleav*, combo*, sword*, blade*, axe, hammer*, fist*, heavy, whirl*, spin*, stomp*, pound*, headbutt*, tackle*, suplex*, execut*, backstab*, sweep*, thrust*, angriff*, hieb*, tritt*, biss*, ataque*, golpe*, patada*, attaque*, coup*, атака, удар, 攻撃, 攻击, 斬, 공격'],
  ['often', 'summon*, buff*, rage*, enrage*, boost*, beschwor*, invoca*', 'berserk*, ult, ulti, ultimate*, power*, aura*, totem*, minion*, turret*, pet, fury, frenzy, taunt*, shout*, overdrive, haste, skill*, ability, abilities, special*, wut, furia, призыв, 召唤, 召喚'],
].map(([when, does, things]) => ({ when, does: anyOf(does), all: anyOf(does + ', ' + things, 'gu') }));
const FAR_OFF = anyOf('from far, from afar, far away, at far, distance, distant, at range, from range, ranged, long range, long-range, fernkampf, aus der ferne, a distancia, a distance'), CLOSE_BY = anyOf('close range, close-range, close combat, up close, when close, melee range, melee, near, nearby, nahkampf, in der nahe, cuerpo a cuerpo, corps a corps');
const OFF = anyOf('away, backward*, back off, out of danger, zuruck, weg, hacia atras, en arriere'), HARMS = anyOf('poison*, acid, explosive, fire, gift, veneno');
const JUMP = anyOf('jump*, hop, spring*, hupf*, salt*, sauter, saut, pular, прыжок, ジャンプ, 跳, 점프'), RELOAD = anyOf('reload*, nachlad*, recarg*, recharger, перезарядка, リロード, 换弹, 装弹, 재장전');
// Not what it is for, but still clearly what a key does
const OTHERS = anyOf('move*, walk*, run, sprint*, crouch*, sneak*, prone, slid*, climb*, swim, fly, interact*, use, open, pick up, pickup, grab*, loot, aim*, zoom*, scope, focus, lock on, target*, swap*, switch*, weapon*, item, flashlight, torch, rotate, steer*, brake*, accelerate, drift*, horn, build, plant, dig, mount, vault, look*, bewegen, laufen, rennen, ducken, schleichen, benutzen, offnen, zielen, mover*, correr, agach*, usar, abrir, apuntar, courir, utiliser, ouvrir, viser, движение, бег, открыть, 移動, 移动, 奔跑, 使用, 이동');
// What opens, closes, buys, or ends something. It must never be pressed while it plays.
const MENU = anyOf('menu*, pause*, unpause, resume, quit*, exit*, settings, options, again, retry, restart*, replay, rematch, continue, respawn*, lobby, leave*, shop*, store, buy*, purchas*, sell*, trade, trading, inventory, backpack, bag, map, minimap, quest*, journal, log, skill tree, talent*, chat*, say, whisper, talk*, scoreboard, leaderboard, scores, help, screenshot, craft*, equipment, loadout, ready up, vote*, claim*, accept, decline, confirm*, cancel*, skip*, surrender, give up, forfeit, emote*, console, erneut, nochmal, neustart*, weiter, beenden, verlassen, einstellungen, optionen, kaufen, verkaufen, inventar, karte, de nuevo, otra vez, reintentar, reiniciar, continuar, salir, tienda, comprar, vender, inventario, mapa, ajustes, recommencer, rejouer, reessayer, continuer, quitter, boutique, acheter, inventaire, carte, parametres, меню, пауза, заново, выход, инвентарь, карта, メニュー, もう一度, 続ける, 终了, 菜单, 重新开始, 继续, 背包, 地图, 메뉴, 다시');
// Words that mean a menu only when nothing else of a game follows: “start”, but not “start engine”.
const MENU_ALONE = /^(?:(?:go )?back|start|begin|next|select|play|close|save|load|return|ready|ok(?:ay)?|yes|no|zuruck|atras|volver|retour|starten|jugar|jouer|spielen)(?:\s+(?:to\b.*|(?:the |a |new )*(?:game|round|level|match|run|race|wave|stage|mission|playing)))?$/;
const LOSES = /\b(?:discard|self.?destruct|suicide|log ?out|disconnect|delete)\b/;

const plain = (does) => fold(typeof does === 'string' ? does : '').trim();
const inMenu = (does) => { const text = plain(does); return MENU.test(text) || MENU_ALONE.test(text); };
// Selling, dropping, and destroying what one has is told by its meaning. “Drop down” and “destroy the tower” are moves.
const losesThings = (does) => !!plain(does) && (LOSES.test(plain(does)) || !!givesUp(does));
const canHarm = (does) => inMenu(does) || losesThings(does);
const fits = (pattern) => (does) => pattern.test(plain(does));
const reloads = fits(RELOAD), jumps = (does) => JUMP.test(plain(does)) && !/attack|slash|kick|slam/.test(plain(does));

// close, far, danger, hurt, or often, or undefined when no word says it
function helpsWhen(does) {
  const text = plain(does);
  if (FAR_OFF.test(text)) return 'far';
  if (CLOSE_BY.test(text)) return 'close';
  let last, at = -1;
  for (const { when, does: verbs, all } of HELPS) {
    if (verbs.exec(text)?.index === 0) return when;
    for (const found of text.matchAll(all)) if (found.index > at) { at = found.index; last = when; }
  }
  if (last === 'far' && OFF.test(text)) return 'danger';
  return last === 'hurt' && HARMS.test(text) ? 'far' : last;
}
// What looks, stands, opens, or changes what one holds helps at one moment only. Pressed again and again it does harm.
const TURNS = anyOf('change view, change camera, switch view, switch camera, toggle view, toggle camera, camera, perspective, look behind, flashlight, torch, emote*, ping, horn, door*, enter, exit, drop, stance, shoulder');
// Whoever says when it helps knows such a key, but what is sold or destroyed is gone at any moment. A bare “destroy” can also be an attack.
const onceOnly = ({ does, when }) => when && when !== 'menu' ? !!givesUp(does, { alone: when === 'learn' }) : !when && !!plain(does) && (losesThings(does) || !helpsWhen(does)) && (canHarm(does) || OTHERS.test(plain(does)) || TURNS.test(plain(does)));
const known = (does) => !!plain(does) && (inMenu(does) || !!helpsWhen(does) || [JUMP, RELOAD, OTHERS].some((one) => one.test(plain(does))));

// The names of keys as they are written on screens, also in other languages and as they are often misread.
// sure: nothing else is called that. The others are ordinary words too.
const ON_SCREEN = {
  sure: { LeftMouse: 'lmb, imb, lm8, mouse 1, mouse1, left click, left-click, leftclick, left mouse button, left mouse, linksklick, linke maustaste, clic gauche, clic izquierdo, лкм', RightMouse: 'rmb, rm8, mouse 2, mouse2, right click, right-click, rightclick, right mouse button, right mouse, rechtsklick, rechte maustaste, clic droit, clic derecho, clic direito, пкм',
    MiddleMouse: 'mmb, mouse 3, mouse3, middle click, middle mouse button, middle mouse, mittlere maustaste', Ctrl: 'lctrl, rctrl, left ctrl, right ctrl, left control, right control, ctrl, ctri, ctr1, strg', Escape: 'esc, echap', Shift: 'lshift, rshift, left shift, right shift, umschalttaste, umschalt, shlft, sh1ft', Space: 'spacebar, space bar, leertaste, barra espaciadora, barre espace',
    ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['F' + (i + 1), 'f' + (i + 1)])) },
  word: { Space: 'space, 5pace, spacc, espace, espacio, пробел, スペース, 空格, 스페이스', Shift: 'shift, maj, mayus', Ctrl: 'control', Alt: 'left alt, right alt, alt', Tab: 'tab', Enter: 'enter, return, eingabetaste, eingabe, entree, intro', Escape: 'escape', Backspace: 'backspace', Delete: 'delete, del, entf, supr', Insert: 'insert', Home: 'home', End: 'end', PageUp: 'page up, pgup, bild auf', PageDown: 'page down, pgdn, bild ab',
    Left: 'left arrow, arrow left, ←, left', Right: 'right arrow, arrow right, right', Up: 'up arrow, arrow up, ↑, up', Down: 'down arrow, arrow down, ↓, down', LeftMouse: 'click, klick, clic' },
};
const NAMED = new Map(Object.entries(ON_SCREEN).reverse().flatMap(([kind, keys]) => Object.entries(keys).flatMap(([name, words]) => fold(words).split(', ').map((word) => [word, { name, sure: kind === 'sure' }]))));
const patternOf = (words) => words.sort((a, b) => b.length - a.length).join('|').replace(/ /g, '\\s+');
const ORDINARY = /^(?:left|right|up|down|home|end|enter|return|click|klick|clic)$/;
const NAMES = patternOf([...NAMED.keys()]), CLEAR_NAMES = patternOf([...NAMED.keys()].filter((word) => !/^(?:left|right|up|down|click|klick|clic)$/.test(word)));
const named = (word) => NAMED.get(fold(word).replace(/\s+/g, ' ').trim());
const EDGE = '(?<![a-z0-9а-я])', END = '(?![a-z0-9а-я])';
const ONE = EDGE + '(?:' + NAMES + '|[a-z0-9|])' + END, BETWEEN = '(?:/|,|\\bor\\b|\\band\\b|\\boder\\b|\\bo\\b|\\bou\\b)';
const MANY = ONE + '(?:\\s*(?:\\+|' + BETWEEN + ')\\s*' + ONE + ')*', RANGE = '[1-9]\\s?[-–]\\s?[1-9]' + END;
const TO = '(?:(?:to|for|zum|zur|zu|um|para|pour|per|чтобы)(?![a-zа-я])|で|を押して|来|[:=\\-–—>→,])';
const PRESS = new RegExp('(?:' + EDGE + '(?:' + fold('press and hold, press, hit, tap, push, hold down, hold, use, pulsa, presiona, pulse, manten pulsado, manten, appuyez sur, appuie sur, maintenez, maintiens, drucke, druck, halte, premi, pressione, aperte, segure, druk op, tryck pa, нажмите, нажми, удерживайте').split(', ').join('|').replace(/ /g, '\\s+') + ')\\s+|按住|按)(?:(?:the|die|den|la|le|el|a tecla|tecla|taste|touche|key)\\s+)?'
  + '([\\[({<]\\s*)?(' + RANGE + '|' + MANY + ')(\\s*[\\])}>])?\\s*((?:key|button|taste|tecla)(?![a-z])|键|キー|키)?\\s*(' + TO + '\\s*)*', 'g');
const AND_PRESS = new RegExp('\\s*(?:,|\\bor\\b|\\band\\b|\\boder\\b)\\s+(?=' + ONE + '\\s+(?:to|zum|para|pour)\\s)', 'gi');
const AFTER = new RegExp('^(' + ONE + ')\\s*(?:(?:-?taste\\s+)?(?:gedruckt halten|drucken|halten)|キー|键|키)\\s*(?:' + TO + '\\s*)*');
const IN_BRACKETS = new RegExp('([\\[({<【「])\\s*((?:' + NAMES + ')(?:\\s*\\+\\s*(?:' + NAMES + '|[a-z0-9]))?|[a-z0-9|])\\s*([\\])}>】」])', 'g');
const KEY_THEN = new RegExp('(?<![\\p{L}\\p{N}])(' + CLEAR_NAMES + '|[a-z0-9])(?:\\s*[:=→]\\s*|\\s*[-–—]\\s+)(?=\\S)', 'gu');
const THEN_KEY = new RegExp('^(.*\\p{L}.*?)(?:\\s*[:=→]\\s*|\\s+[-–—]\\s+|\\s*\\.{2,}\\s*)(' + CLEAR_NAMES + '|[a-z0-9])$', 'u');
const KEY_FIRST = new RegExp('^(' + NAMES + '|[a-z0-9])\\s+(?=\\S)');
const MOVES = new RegExp(EDGE + '(?:(w[\\s,/]*a[\\s,/]*s[\\s,/]*d|z[\\s,/]*q[\\s,/]*s[\\s,/]*d)|(arrow keys?|arrows|cursor keys|pfeiltasten|teclas de flecha|flechas|fleches(?: directionnelles)?|стрелки|方向键|矢印キー))' + END);
const MOVING = anyOf('move*, movement, walk*, run, steer*, drive, bewegen, bewegung, laufen, gehen, lenken, mover*, moverse, caminar, deplacer, deplacement*, bouger, движение, ходить, 移動, 移动, 이동');
const PLACES = { w: [['W', 'up'], ['A', 'left'], ['S', 'down'], ['D', 'right']], z: [['Z', 'up'], ['Q', 'left'], ['S', 'down'], ['D', 'right']], a: [['Up', 'up'], ['Left', 'left'], ['Down', 'down'], ['Right', 'right']] };
const ENDED = anyOf('game over, victory, defeat, you died, you win, you won, you lose, you lost, results, paused, round over, match over, mission failed, level complete, spiel vorbei, gewonnen, verloren, fin del juego, derrota, victoria, victoire, defaite');
const ASIAN = /[\u3040-\u9fff\uac00-\ud7af]/, CAPITAL = /^[A-Z0-9]$/, DIGIT = /^\d$/;
const HEAD = new RegExp('^(?:\\s|' + TO + ')+', 'i');

const wordsIn = (text) => text.split(/\s+/).filter(Boolean).length;
// What a key does, without counts that change, such as a cooldown or how many are left.
function doing(text) {
  const made = text.replace(HEAD, '').replace(/^[^\p{L}\p{N}]+/u, '').replace(/(?:\s+|^)[([]?(?:x\s?)?\d+(?:[.,:]\d+)*\s?(?:s|sec|secs|seconds|%|x)?[)\]]?$/i, '').replace(/[^\p{L}\p{N})!]+$/u, '').replace(/\s+/g, ' ').trim();
  return /\p{L}{2}/u.test(made) || ASIAN.test(made) ? made.slice(0, 60).trim() : '';
}

// Gives [{ raw, does, kind, shape }] for one line. kind: sure, or known, which counts only when what it does is clear or when several stand
// together. group: only together. shape: on which side of the words the key is.
function inLine(text) {
  const found = [], add = (raw, does, kind, shape = 'before') => found.push({ raw, does: doing(does), kind, shape });
  for (const given of text.split(/\s+[|•·;]\s+|\s*[•·;]\s*|\s{3,}|\t/)) {
    let part = given.trim(), low = fold(part);
    if (!part) continue;
    const moves = MOVES.exec(low);
    if (moves) {
      const rest = (low.slice(0, moves.index) + ' ' + low.slice(moves.index + moves[0].length)).replace(/^\s*(?:use|press|with|mit)\s/, ' '), moving = MOVING.test(rest) && !/\b(?:camera|view|kamera|ansicht|camara|map|cursor|menu)\b/.test(rest);
      if (moving || moves[1] && !doing(rest)) for (const [key, way] of PLACES[moves[1]?.[0] ?? 'a']) add(key, 'move ' + way, 'sure', 'move');
      // “Arrows 12” is what the bow has left.
      if (moving || moves[1]) continue;
    }
    // “Press Q to dash or E to heal” says press only once.
    if (low.search(PRESS) >= 0) part = part.replace(AND_PRESS, (all, at) => /\s(?:to|zum|para|pour)\s/.test(low.slice(low.search(PRESS), at)) ? '\u0001press ' : all);
    let pressed = false;
    for (const piece of part.split('\u0001')) {
      const words = fold(piece), hits = [...words.matchAll(PRESS)].filter((hit) => {
        const [all, open, keys, close, word, to] = hit, rest = words.slice(hit.index + all.length).trim();
        // “Press a button” and “hit 3 targets” name no key.
        if (/^a$/.test(keys) && word && !open) return false;
        return to || open && close || !rest || /^[.!]/.test(rest) || ASIAN.test(rest[0]) || named(keys)?.sure && !/^(?:on|the|here|a|anywhere|in|and)\b/.test(rest);
      });
      hits.forEach((hit, i) => {
        pressed = true;
        const does = piece.slice(hit.index + hit[0].length, hits[i + 1]?.index).split(/[.!?](?:\s|$)|,\s/)[0], range = /^([1-9])\s?[-–]\s?([1-9])$/.exec(hit[2]);
        if (range) for (let one = Number(range[1]); one <= Number(range[2]); one++) add(String(one), does, 'sure');
        else for (const raw of hit[2].split(new RegExp('\\s*' + BETWEEN + '\\s*'))) if (raw) add(raw, does, 'sure');
      });
    }
    if (pressed) continue;
    const after = AFTER.exec(low);
    if (after) { add(after[1], part.slice(after[0].length), 'sure'); continue; }
    // In brackets. Reading often takes one of them for an I, an l, or a 1.
    let marks = [...low.matchAll(IN_BRACKETS)].map((hit) => ({ at: hit.index, end: hit.index + hit[0].length, raw: part.slice(hit.index + hit[0].indexOf(hit[2]), hit.index + hit[0].indexOf(hit[2]) + hit[2].length), round: hit[1] === '(' && hit[3] === ')' }));
    if (!marks.length) marks = [...part.matchAll(/(?<![A-Za-z0-9])[|Il1(]?([A-Z0-9])[\]}](?=\s|$)|[[{]([A-Z0-9])[|Il1J)]?(?=\s|$)/g)].map((hit) => ({ at: hit.index, end: hit.index + hit[0].length, raw: hit[1] ?? hit[2] }));
    if (!marks.length) {
      const hit = /^[|Il1]([A-HJ-Z])[|Il1](?=\s+\S)|^([A-Z0-9])\)(?=\s*\S)/.exec(part);
      if (hit) marks = [{ at: 0, end: hit[0].length, raw: hit[1] ?? hit[2], round: true }];
    }
    if (marks.length) {
      const first = marks[0].at === 0;
      marks.forEach(({ at, end, raw, round }, i) => {
        const does = first ? part.slice(end, marks[i + 1]?.at) : part.slice(marks[i - 1]?.end ?? 0, at) + (marks.length === 1 ? ' ' + part.slice(end) : '');
        // “Potion (3)” and “Ammo [3]” are counts.
        if (DIGIT.test(raw) && (round || !first) || wordsIn(does) > 6 || /\S:\s/.test(does)) return;
        if (does.trim()) add(raw, does, round ? 'known' : 'sure', first ? 'before' : 'behind');
        else if (!round) add(raw, '', 'sure', 'cap');
      });
      continue;
    }
    // “Q: Dash E: Heal” in one line
    const starts = [...low.matchAll(KEY_THEN)].filter(({ index, 1: raw }) => raw.length > 1 || CAPITAL.test(part[index]));
    if (starts[0]?.index === 0) {
      starts.forEach((hit, i) => {
        const does = part.slice(hit.index + hit[0].length, starts[i + 1]?.index).trim();
        if (!/^[\d+-]/.test(does) && wordsIn(does) <= 5) add(hit[1], does, named(hit[1])?.sure ? 'sure' : 'known');
      });
      continue;
    }
    const behind = THEN_KEY.exec(low);
    if (behind) { if ((behind[2].length > 1 || /[A-Z]$/.test(part)) && wordsIn(behind[1]) <= 4) add(behind[2], part.slice(0, behind[1].length), 'known', 'behind'); continue; }
    // “Q Dash E Heal R Smoke” in one line
    const words = part.split(/\s+/), caps = words.flatMap((word, i) => CAPITAL.test(word) || named(word)?.sure ? [i] : []);
    if (caps.length > 1 && caps[0] === 0 && caps.every((at, i) => { const many = (caps[i + 1] ?? words.length) - at; return many > 1 && many < 5; })) {
      const all = caps.map((at, i) => [words[at], words.slice(at + 1, caps[i + 1]).join(' ')]);
      if (all.filter(([, does]) => known(does)).length * 2 >= all.length) for (const [raw, does] of all) add(raw, does, 'sure');
      continue;
    }
    const bare = KEY_FIRST.exec(low);
    if (bare && (bare[1].length > 1 || CAPITAL.test(part[0]))) {
      const does = part.slice(bare[0].length), rest = fold(does), name = named(bare[1]), to = /^(?:to|zum|para|pour)\s/.test(rest);
      if (/^(?:on|the|here|a|an|of|and|in|is|or|anywhere)\b/.test(rest) || wordsIn(does) > (to || name?.sure ? 6 : 3)) continue;
      // “Return to base” and “A shield” are ordinary words. “Click to start” and “F to open” are not.
      if (name) { if (!ORDINARY.test(bare[1]) || to && /^[ck]li/.test(bare[1])) add(bare[1], does, name.sure ? 'sure' : 'known'); }
      else add(part[0], does, DIGIT.test(part[0]) || /[AI]/.test(part[0]) && !(part[0] === 'I' && /invent/.test(rest)) ? 'group' : 'known');
      continue;
    }
    const last = /^(\p{L}[\p{L} ]*?)\s+([B-HJ-Z]|\S{2,})$/u.exec(part);
    if (last && (last[2].length === 1 || named(last[2])?.sure) && wordsIn(last[1]) <= 3) add(last[2], last[1], 'known', 'behind');
  }
  return found;
}

const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
// Those that stand in one row or one column, each of them with its neighbors not too far away
function together(items, across) {
  const same = (a, b) => across ? Math.abs(a.cy - b.cy) <= Math.max(10, Math.min(a.height, b.height) * 0.6) : ['x', 'cx', 'right'].some((side) => Math.abs(a[side] - b[side]) <= 12);
  const rows = [];
  for (const one of [...items].sort((a, b) => across ? a.cx - b.cx : a.cy - b.cy)) {
    const row = rows.find((other) => same(other.at(-1), one) && (across ? one.cx - other.at(-1).cx <= 260 : one.cy - other.at(-1).cy <= 130));
    if (row) row.push(one); else rows.push([one]);
  }
  return rows.filter((row) => row.length > 1);
}
// Digits beside keys go up one by one: 1 2 3 4. Scores, counts, and boards do not.
const climbs = (digits) => digits.every((one, i) => !i || (one || 10) > digits[i - 1]) && digits[0] >= 1 && digits[0] <= 2 && (digits.at(-1) || 10) - digits[0] < digits.length + 2;
// In the company of digits an I is a 1 and an O a 0. Among letters it is the other way around.
function readAs(row) {
  const digits = row.some(({ raw }) => /^[2-9]$/.test(raw));
  for (const one of row) {
    const pack = /invent/i.test(one.does);
    if (/^[Il|i]$/.test(one.raw)) one.raw = digits && !pack ? '1' : 'I';
    else if (one.raw === '1' && pack) one.raw = 'I';
    else if (/^[Oo0]$/.test(one.raw)) one.raw = digits ? '0' : 'O';
  }
}
// The beginning or the end of the alphabet: answers to choose from, grades, or axes
const ALPHABET = /^ABC|XYZ$/i;
const lineOf = (row) => row.map(({ raw }) => raw).join(''), twice = (row) => new Set(row.map(({ raw }) => raw)).size < row.length;

// A row or column of keys with what each does, or nothing when it is something else with single letters: a compass, grades, a word game.
function capsIn(row, across, labels, crowded) {
  readAs(row);
  const digits = row.filter(({ raw }) => DIGIT.test(raw)), caps = digits.length && !climbs(digits.map(({ raw }) => Number(raw))) ? row.filter(({ raw }) => !DIGIT.test(raw)) : row;
  if (caps.length < 2 || caps.length > 12 || twice(caps)) return [];
  const gap = median(caps.slice(1).map((one, i) => across ? one.cx - caps[i].cx : one.cy - caps[i].cy)), beside = (cap, label) => Math.abs(label.cy - cap.cy) <= Math.max(10, cap.height * 0.6), reach = across ? gap : 500;
  const over = (cap, label) => across && Math.abs(label.cx - cap.cx) <= gap / 2 && Math.abs(label.cy - cap.cy) <= Math.max(70, cap.height * 3);
  // How far the words are from the key on each side, or null
  const sides = {
    below: (cap, label) => over(cap, label) && label.cy > cap.cy ? label.cy - cap.cy : null,
    above: (cap, label) => over(cap, label) && label.cy < cap.cy ? cap.cy - label.cy : null,
    right: (cap, label) => beside(cap, label) && label.x >= cap.cx && label.x - cap.right < reach ? label.x - cap.right : null,
    left: (cap, label) => beside(cap, label) && label.right <= cap.cx && cap.x - label.right < reach ? cap.x - label.right : null,
  };
  let best = null;
  for (const [side, far] of Object.entries(sides)) {
    const does = new Map();
    let sum = 0;
    for (const cap of caps) {
      let near = null;
      for (const label of labels) { const away = far(cap, label); if (away !== null && (!near || away < near.away)) near = { away, label }; }
      if (near && doing(near.label.text)) { does.set(cap, near.label.text); sum += near.away; }
    }
    // One line below or above all keys, with a word for each
    if (across && does.size < caps.length && (side === 'below' || side === 'above')) for (const label of labels) {
      const words = label.text.split(/\s+/);
      if (words.length === caps.length && label.x < caps[0].right && label.right > caps.at(-1).x && Math.abs(label.cy - caps[0].cy) <= 70 && label.cy > caps[0].cy === (side === 'below')) { caps.forEach((cap, i) => does.set(cap, words[i])); sum = 0; }
    }
    const clear = [...does.values()].filter((one) => known(doing(one))).length, worth = (does.size + clear) * 1000 - sum / caps.length;
    if (does.size * 2 >= caps.length && (!best || worth > best.worth)) best = { does, clear, worth };
  }
  const line = lineOf(caps), only = caps.every(({ raw }) => DIGIT.test(raw));
  // Ranks with the names of players look the same as keys with what they do.
  if (best && (only && !across ? best.clear * 2 >= caps.length : best.clear || across && caps.length > 2 && !ALPHABET.test(line))) return caps.map((cap) => ({ ...cap, does: doing(best.does.get(cap) ?? '') }));
  if (crowded || caps.length < 3 || ALPHABET.test(line) || only && !across || /^[NESW]+$/.test(line)) return [];
  return caps.map((cap) => ({ ...cap, does: '' }));
}

// lines: [{ text, x, y, width, height }] in thousandths of the window, x and y at the upper left. Gives [{ keys, does, when }], with when only for menus.
function hintsFrom(lines) {
  const all = (Array.isArray(lines) ? lines : []).slice(0, 400).flatMap((line, i) => {
    const text = typeof line?.text === 'string' ? line.text.normalize('NFKC').replace(/[\u0000-\u0008\u000a-\u001f]/g, ' ').trim().slice(0, 300) : '';
    if (!text) return [];
    // Without a place it stands together with nothing.
    const placed = Number.isFinite(line.x) && Number.isFinite(line.y), x = placed ? line.x : -10_000 * (i + 1), y = placed ? line.y : x, width = line.width > 0 ? line.width : text.length * 8, height = line.height > 0 ? line.height : 20;
    return [{ text, x, y, width, height, right: x + width, cx: x + width / 2, cy: y + height / 2 }];
  });
  const caps = [], labels = [], grouped = [], sure = [], keep = (one) => sure.push(one);
  for (const line of all) {
    const words = line.text.split(/\s+/), single = (word) => /^[A-Z0-9|l]$/.test(word);
    if (single(line.text) || named(line.text) && !/^[ck]lic?k?$/i.test(line.text)) { caps.push({ ...line, raw: line.text, does: '' }); continue; }
    if (words.length > 2 && !MOVES.test(fold(line.text)) && words.every(single)) {
      // The reading takes a row of keys for one line.
      const step = line.width / words.length;
      words.forEach((raw, i) => { const x = line.x + i * step; caps.push({ ...line, raw, does: '', x, width: step * 0.6, right: x + step * 0.6, cx: x + step * 0.3 }); });
      continue;
    }
    const found = inLine(line.text);
    for (const one of found) {
      const placed = { ...line, ...one };
      if (one.shape === 'cap') caps.push({ ...placed, sure: true });
      else if (one.kind === 'sure' || one.kind === 'known' && known(one.does)) keep(placed);
      else grouped.push(placed);
    }
    if (!found.length && words.length < 5) labels.push(line);
  }

  // Several alike below or beside each other are a list of keys, even if nobody knows what some of the words mean.
  const listed = [...grouped, ...sure];
  for (const shape of ['before', 'behind']) for (const across of [true, false]) for (const row of together(listed.filter((one) => one.shape === shape), across)) {
    readAs(row);
    const digits = row.filter(({ raw }) => DIGIT.test(raw)).map(({ raw }) => Number(raw)), clear = row.filter(({ does }) => known(does)).length;
    if (digits.length && !climbs(digits) || twice(row) || ALPHABET.test(lineOf(row)) || row.some(({ does }) => !does)) continue;
    if (clear * 2 >= row.length || clear && shape === 'before' && !digits.length || digits.length > 2 && across && shape === 'before') row.forEach(keep);
  }

  const rows = together(caps, true), crowded = caps.length > 24 || rows.filter((row) => row.length > 3).length > 2, taken = new Set();
  // W stands alone above A S D.
  const block = rows.find((row) => lineOf(row) === 'ASD'), above = block && caps.find(({ raw, cx, cy }) => raw === 'W' && Math.abs(cx - block[1].cx) < 40 && cy < block[1].cy && block[1].cy - cy < 120);
  if (above) { for (const one of [...block, above]) taken.add(one); for (const [raw, way] of PLACES.w) keep({ raw, does: 'move ' + way }); }
  for (const [list, across] of [...rows.map((row) => [row, true]), ...together(caps, false).map((row) => [row, false])].sort(([a], [b]) => b.length - a.length)) {
    for (const one of capsIn(list.filter((cap) => !taken.has(cap)).map((cap) => ({ ...cap, from: cap })), across, labels, crowded)) { taken.add(one.from); keep(one); }
  }
  // One key alone in brackets, with the words beside or below it
  for (const cap of caps) if (cap.sure && !taken.has(cap) && !DIGIT.test(cap.raw)) {
    const near = labels.find((label) => Math.abs(label.cy - cap.cy) <= Math.max(10, cap.height * 0.6) && label.x >= cap.cx && label.x - cap.right < 80 || Math.abs(label.cx - cap.cx) < 40 && label.cy > cap.cy && label.cy - cap.cy < 60);
    keep({ ...cap, does: near ? doing(near.text) : '' });
  }

  readAs(sure);
  const ended = all.some(({ text }) => wordsIn(text) < 5 && ENDED.test(fold(text))), made = new Map();
  for (const { raw, does } of sure) {
    const keys = keysOf(raw.split(/\s*\+\s*/).map((one) => named(one)?.name ?? one).join('+'));
    if (!keys) continue;
    const menu = inMenu(does) || ended && !known(does), id = keys + menu, before = made.get(id);
    if (!before || !before.does && does || !known(before.does) && known(does)) made.set(id, { keys, ...(does && { does }), ...(menu && { when: 'menu' }) });
  }
  // The same key seen without words beside one with words says nothing more.
  const list = [...made.values()];
  return list.filter((one) => one.does || !list.some((other) => other.keys === one.keys && other.does)).slice(0, 30);
}

module.exports = { hintsFrom, keyName, windowsKey, keysOf, helpsWhen, inMenu, onceOnly, canHarm, jumps, reloads, known, fold };
