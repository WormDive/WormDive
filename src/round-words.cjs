const { meant, closenessOf, theSense } = require('./nearest.cjs');
const { controlRisk } = require('./risk.cjs');

// What the words that have just come up in a game say about it. wait: it goes on by itself, such as a replay. over: somebody has to do something first.
const SAYS = {
  wait: ['replay', 'instant replay', 'action replay', 'killcam', 'final kill', 'spectating', 'spectator mode', 'watching replay', 'respawning in', 'respawn', 'you died', 'you were killed by', 'you have been eliminated', 'loading', 'please wait', 'waiting for players', 'next round starts in', 'highlights', 'kill cam', 'loading map', 'spectate player', 'wiederholung', 'repetición'],
  // Somebody stopped it, or it has not begun. Going on is not for WormDive to decide.
  menu: ['paused', 'game paused', 'pause menu', 'resume', 'resume game', 'main menu', 'quit game', 'quit to menu', 'exit to menu', 'options', 'exit game', 'return to menu', 'back to lobby', 'choose your character', 'select a level'],
  over: ['run again', 'race again', 'spin again', 'game over', 'you win', 'you won', 'you lose', 'you lost', 'victory', 'defeat', 'play again', 'try again', 'retry', 'restart', 'restart level', 'continue playing', 'round over', 'match over', 'time is up', 'mission failed', 'race finished', 'final score', 'your score', 'high score', 'new record', 'results', 'level complete', 'next level', 'click to start', 'press any key', 'press start', 'tap to play', 'match ended', 'round ended', 'best score', 'new game', 'spiel vorbei', 'nochmal spielen', 'fin del juego', 'jugar de nuevo'],
  // Seen in the middle of a round
  play: ['reload', 'reloading', 'headshot', 'double kill', 'first blood', 'score', 'ammo', 'health', 'time', 'level', 'round', 'kills', 'combo', 'wave', 'boost', 'enemy spotted', 'objective', 'capture the flag', 'checkpoint', 'streak', 'lap', 'accuracy', 'coins', 'new weapon', 'press e to open', 'pick up', 'player joined the game', 'killed', 'you killed him', 'you eliminated him', 'was eliminated', 'round start', 'last round', 'final round', 'loadout', 'points', 'victory points', 'low ammo', 'enemy team', 'team deathmatch', 'critical hit', 'perfect', 'good job', 'drop weapon', 'jump', 'timer', 'unlocked', 'open map'],
};
const CLOSE = 0.8;
// Two letters are mostly a reading mistake, but a whole word in these scripts.
const SHORT_WORD = /^[\p{Script=Han}\p{Script=Hangul}\p{Script=Katakana}]{2}$/u;
const plain = (text) => text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\b\d+\b/g, ' ').replace(/\s+/g, ' ').trim();
const linesOf = (text) => [...new Set(String(text ?? '').split(/\n+/).map(plain).filter((line) => (line.length > 2 || SHORT_WORD.test(line)) && line.split(' ').length <= 6))];

function kindOfLine(line) {
  // The own hits. “You were killed” is the other way around.
  if (/^you (?:have )?(?:killed|eliminated|defeated|shot|hit)\b/.test(line)) return 'play';
  if (/^[a-z]+ again$/.test(line) && !/^(?:here|see you|once|you) /.test(line)) return 'over';
  for (const kind of ['wait', 'menu', 'over', 'play']) if (SAYS[kind].includes(line)) return kind;
  if (!theSense()) return SAYS.wait.concat(SAYS.menu, SAYS.over).some((one) => one.includes(' ') && line.startsWith(one)) ? (['wait', 'menu'].find((kind) => SAYS[kind].some((one) => line.startsWith(one))) ?? 'over') : null;
  let best = null, most = CLOSE;
  for (const [kind, list] of Object.entries(SAYS)) for (const one of list) {
    const near = closenessOf(meant(line), meant(one));
    if (near > most) [best, most] = [kind, near];
  }
  return best;
}

// How a round went, by the words at its end. Lost only when they say so, because “Results” or a menu come after a good round too.
const WENT = {
  won: ['you win', 'you won', 'winner', 'victory', 'you survived', 'level complete', 'level completed', 'level cleared', 'stage clear', 'race finished', 'finish', 'goal reached', 'mission accomplished', 'mission complete', 'new record', 'congratulations', 'sieg', 'gewonnen', 'geschafft', 'neuer rekord', 'has ganado', 'victoria', 'nivel completado'],
  lost: ['game over', 'you lose', 'you lost', 'defeat', 'you died', 'you were killed', 'you have been eliminated', 'mission failed', 'level failed', 'out of lives', 'wasted', 'spiel vorbei', 'verloren', 'du bist tot', 'fin del juego', 'has perdido', 'has muerto', 'derrota'],
};
// Words with opposite meanings are close to each other, so one side has to be clearly closer.
const APART = 0.25;
// “Game over” also stands over the name of the winner.
const MILD = ['game over', 'spiel vorbei', 'fin del juego'];
function outcomeOfLine(line) {
  for (const way of ['won', 'lost']) if (WENT[way].includes(line)) return way;
  const [, how] = /^(?:the )?(?:level|stage|race|mission|round|match|song|track|course|quest|challenge|wave|world|puzzle)(?: \w+)? (complete|completed|cleared?|passed|finished|won|failed|lost)$/.exec(line) ?? [];
  if (how) return /^(?:failed|lost)$/.test(how) ? 'lost' : /^(?:round|match)$/.test(line.split(' ')[0]) && how !== 'won' ? null : 'won';
  if (/^you were (?:killed|eliminated|defeated)\b/.test(line)) return 'lost';
  if (!theSense()) return null;
  const near = (way) => Math.max(...WENT[way].map((one) => closenessOf(meant(line), meant(one)))), won = near('won'), lost = near('lost');
  return Math.max(won, lost) < CLOSE || Math.abs(won - lost) < APART ? null : won > lost ? 'won' : 'lost';
}
// 'won', 'lost', or null when the words do not say it, or say both, as a table of both teams does.
function outcomeOf(lines) {
  const found = lines.filter((line) => !['play', 'menu'].includes(kindOfLine(line)) || WENT.won.includes(line) || WENT.lost.includes(line)).map((line) => [outcomeOfLine(line), MILD.includes(line)]).filter(([way]) => way);
  const clear = found.filter(([, mild]) => !mild), ways = new Set((clear.length ? clear : found).map(([way]) => way));
  return ways.size === 1 ? [...ways][0] : null;
}

// before: the lines that stood there while it was played, such as the score. Gives { kind, words, exact, menu, outcome } or null.
function whatItSays(text, before = new Set()) {
  const fresh = linesOf(text).filter((line) => !before.has(line)), found = fresh.map((words) => ({ words, kind: kindOfLine(words), exact: ['wait', 'menu', 'over'].some((kind) => SAYS[kind].includes(words)) }));
  // “Play again” below a replay needs somebody anyway.
  // menu: it is over, and the round itself said nothing about its end.
  // “Options” also stands in a bag or a shop, so by itself it is no end.
  const menu = found.find(({ kind, words }) => kind === 'menu' && !ANYWHERE.test(words));
  const said = found.find(({ kind }) => kind === 'over') ?? (menu && { ...menu, kind: 'over', menu: true }) ?? found.find(({ kind }) => kind === 'wait');
  return said ? { ...said, outcome: outcomeOf(fresh) } : null;
}

const ANYWHERE = /^(?:options?|settings|controls|help|optionen|einstellungen|opciones|ajustes|reglages|réglages|opzioni|impostazioni|opcje|настройки|オプション|設定|选项|设置|설정|옵션)$/;
// What opens in the middle of a round and goes away again: a pause, and a bag, shop, or map.
const PAUSES = /^(?:(?:game )?paused?|pause menu|resume(?: game)?|unpause|(?:spiel )?pausiert|pause|fortsetzen|(?:juego )?pausado|pausa|reanudar|reprendre|riprendi|пауза|продолжить|一時停止|ポーズ|暂停|暫停|일시정지)$/;
const PLACES = ['inventory', 'backpack', 'bag', 'shop', 'store', 'merchant', 'world map', 'map', 'equipment', 'loadout', 'skill tree', 'crafting', 'quest log', 'character', 'stash', 'storage'];
const PLACES_TOO = /^(?:armou?ry|trader|vendor|blacksmith|journal|quests?|talents?|skills|perks|workbench|minimap|buy menu|item box|inventar|rucksack|tasche|laden|händler|ausrüstung|karte|weltkarte|inventario|mochila|tienda|equipo|mapa|inventaire|sac|boutique|équipement|carte|negozio|mappa|equipaggiamento|ekwipunek|sklep|инвентарь|рюкзак|магазин|карта|снаряжение|インベントリ|持ち物|装備|ショップ|地図|マップ|背包|物品|商店|地图|地圖|装备|裝備|인벤토리|가방|상점|지도|장비)$/u;
// What stands in them beside their name.
const INSIDE = /^(?:equip(?:ped)?|unequip|sell(?: all)?|buy|use|drop|sort|close|back|craft|upgrades?|repair|trade|weapons?|armou?r|helmets?|consumables?|materials?|potions?|accessories|misc|stats|attributes|legend|fast travel|restart|retry|menu|quit(?: game)?|exit(?: game)?|leave|ausrüsten|verkaufen|kaufen|waffen|rüstung|equipar|vender|comprar|armas|équiper|vendre|acheter|armes)$/u;
// Words that stand in a pause menu too. Any other end of a round counts.
const MILD_ENDS = ['restart', 'restart level', 'retry', 'new game', 'continue playing', 'high score', 'best score'];

// Whether a bag, shop, map, or pause lies over the game: { words, sure }, or null. One word can also stand over a door in the game, and then it is not sure.
function awayIn(text, before = new Set()) {
  const fresh = linesOf(text).filter((line) => !before.has(line)), kinds = new Map(fresh.map((line) => [line, kindOfLine(line)])), pause = fresh.find((line) => PAUSES.test(line));
  const isPlace = (line) => kinds.get(line) !== 'play' && line.split(' ').length <= 3 && (PLACES.includes(line) || PLACES_TOO.test(line) || !!theSense() && PLACES.some((one) => closenessOf(meant(line), meant(one)) > 0.9));
  if (!fresh.length || outcomeOf(fresh) || fresh.some((line) => kinds.get(line) === 'over' && !(pause && MILD_ENDS.includes(line)))) return null;
  if (pause) return { words: pause, sure: true };
  const places = fresh.filter(isPlace), beside = fresh.filter((line) => INSIDE.test(line) || ANYWHERE.test(line));
  // A lobby between two rounds has a shop too.
  if (fresh.some((line) => kinds.get(line) === 'menu' && !ANYWHERE.test(line) && !INSIDE.test(line))) return null;
  if (places.length) return { words: places[0], sure: new Set([...places, ...beside]).size > 1 };
  const words = fresh.find((line) => ANYWHERE.test(line)) ?? (beside.length > 2 ? beside[0] : null);
  return words ? { words, sure: false } : null;
}

// The words that begin the next round, best first.
const AGAIN = ['play again', 'run again', 'try again', 'retry', 'restart', 'replay level', 'next round', 'next level', 'new game', 'start again', 'rematch', 'click to start', 'tap to play', 'press start', 'start game', 'play', 'start', 'continue', 'nochmal spielen', 'jugar de nuevo'];

// Whether a button begins the same round once more, and not the next one or just any.
const SAME_AGAIN = new Set(['play again', 'run again', 'try again', 'retry', 'restart', 'replay', 'replay level', 'start again', 'rematch', 'restart level', 'nochmal spielen', 'jugar de nuevo']);
const startsAgain = (text) => SAME_AGAIN.has(plain(String(text ?? '')));

// Letters without their accents, so that every way to write a word is the same.
const bare = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
const LETTER = '[\\p{L}\\p{N}]', anyWord = (words) => '(?<!' + LETTER + ')(?:' + bare(words).replace(/ /g, '\\s+') + ')(?!' + LETTER + ')';
// What leaves the game, costs something, or opens another place. Nobody but the user presses that, in whatever language it stands there.
const ELSEWHERE = new RegExp(anyWord([
  'quit|quits|quitting|exit|leave|menu|main menu|title screen|desktop|lobby|go back|back|return to (?:title|lobby|base|hub)|home|home screen|give up|surrender|forfeit|settings|options|resume|unpause|log ?in|log ?out|log|sign|sign ?in|sign ?out|delete|reset (?:save|progress|data)|share|invite|subscribe|rate',
  'buy|purchase|unlock|upgrade|shop|store|market|pay|price|cost|costs|spend|robux|gems?|coins?|credits?|tokens?|diamonds?|cash|revive|extra life|watch|ads?|advert|video',
  'beenden|verlassen|zurück|aufgeben|hauptmenü|menü|spielmenü|einstellungen|optionen|fortsetzen|abmelden|anmelden|löschen|teilen|startseite|kaufen|kauf|bezahlen|geschäft|laden|münzen?|edelsteine?|wiederbeleben|werbung|ansehen|anschauen',
  'salir|abandonar|volver al|volver atrás|atrás|regresar|rendirse|menú|ajustes|opciones|configuración|reanudar|cerrar sesión|iniciar sesión|borrar|eliminar|compartir|comprar|compra|pagar|tienda|precio|monedas?|gemas?|revivir|anuncios?|ver',
  'quitter|sortir|retour|abandonner|paramètres|reprendre|supprimer|partager|acheter|achat|payer|boutique|magasin|pièces?|gemmes?|publicité|pub|regarder',
  'sair|voltar ao|excluir|configurações|loja|moedas?|anúncios?|esci|uscire|indietro|impostazioni|negozio|acquista|acquistare|monete|pubblicità|afsluiten|verlaten|terug|winkel|kopen|wyjdź|wyjście|wstecz|sklep|kup|avsluta|tillbaka|köp',
  'выйти|выход|назад|меню|настройки|купить|магазин|реклама',
].join('|')) + '|終了|やめる|戻る|メニュー|設定|購入|買う|ショップ|広告|退出|离开|離開|返回|菜单|選單|设置|設置|购买|購買|商店|广告|廣告|종료|나가기|메뉴|설정|구매|상점|광고', 'iu');
const PRICE = /[$€£¥₩₽]\s?\d|\d\s?[$€£¥₩₽]/;
const harms = (text) => ELSEWHERE.test(bare(text)) || PRICE.test(text) || !!controlRisk({ kind: 'button', name: text.trim() });

const KEY_NAMES = { 'space bar': 'Space', spacebar: 'Space', space: 'Space', leertaste: 'Space', espacio: 'Space', espace: 'Space', enter: 'Return', return: 'Return', eingabetaste: 'Return', eingabe: 'Return', intro: 'Return', entree: 'Return',
  escape: 'Escape', esc: 'Escape', tab: 'Tab', tabulator: 'Tab', backspace: 'Back', shift: 'ShiftKey', 'any key': 'Space', 'any button': 'Space', 'eine beliebige taste': 'Space', 'beliebige taste': 'Space', 'cualquier tecla': 'Space' };
const PRESS = 'press and hold|press|hit|push|tap|hold down|hold|drucke|druck|halte|pulsa|presiona|pulse|manten|appuyez sur|appuie sur', JOINS = 'or|and|oder|und|o|y|ou|et', TO = '(?:to|for|zum|zur|um|para|pour)(?!' + LETTER + ')|[:=→–-]';
const KEYS = Object.keys(KEY_NAMES).sort((a, b) => b.length - a.length).join('|').replace(/ /g, '\\s+');
// A key counts after a word for pressing, in brackets, or where “to” or a sign follows. A letter alone is often only a word.
const KEY = new RegExp('(?:(?<!' + LETTER + ')(?<press>' + PRESS.replace(/ /g, '\\s+') + ')\\s+(?:(?:the|die|la|le)\\s+)?)?(?:[\\[({<]\\s*(?<marked>' + KEYS + '|[a-z0-9])\\s*[\\])}>]|(?<!' + LETTER + ')(?<plain>' + KEYS + '|[a-z0-9])(?!' + LETTER + '))(?:\\s*-?(?:key|button|taste|tecla)(?!' + LETTER + '))?(?<to>\\s*(?:' + TO + '))?', 'gu');

// Every key that a line names, with what it is for: “Press Q to quit or R to play again” has two. hold: it has to stay down, so a press is not enough.
function keysIn(text) {
  const line = bare(String(text ?? '').normalize('NFKC').toLowerCase()).replace(/\s+/g, ' ').trim(), found = [];
  for (const { index, 0: all, groups: { press, marked, plain: word, to } } of line.matchAll(KEY)) {
    const before = line.slice(0, index).trim(), name = (marked ?? word).replace(/\s+/g, ' ');
    // “Any key to return to the menu” names one.
    if (!press && !marked && / (?:to|zum|zur|para|pour)$/.test(' ' + before)) continue;
    if (!press && !marked && !(to && (name.length > 1 || !before || /[,;/|•·.]$/.test(before) || new RegExp('(?:^|\\s)(?:' + JOINS + ')$').test(before)))) {
      // “Q or Esc to quit”
      if (!new RegExp('^\\s*(?:/|,|(?:' + JOINS + ')\\s)').test(line.slice(index + all.length)) || !found.length && before) continue;
    }
    // “Press a button” names no key.
    if (name === 'a' && !marked && /\b(?:key|button)\b/.test(all)) continue;
    found.push({ key: KEY_NAMES[name] ?? name.toUpperCase().replace(/^(\d)$/, 'D$1'), any: /^(?:any |beliebige |eine |cualquier )/.test(name), from: index, to: index + all.length, led: !!to, hold: /^(?:press and hold|hold|halte|manten)/.test(press ?? '') });
  }
  const end = new RegExp('(?:^|[\\s,;/|])(?:' + JOINS + ')?\\s*$');
  for (const [i, one] of found.entries()) one.does = line.slice(one.to, found[i + 1]?.from).replace(end, '').trim();
  // From the end, so that what belongs to a later key is taken away from the one before it first.
  for (let i = found.length - 1; i >= 0; i--) {
    const one = found[i];
    if (!one.does && found[i + 1] && !one.led) one.shares = true;
    // “To restart press R”
    const before = line.slice(i ? found[i - 1].to : 0, one.from), turned = !one.led && /(?:^|\s)(?:to|zum|um|para|pour)\s+(\S.*)$/.exec(before);
    if (turned && (!one.does || found[i + 1])) { one.does = turned[1].replace(/[,:]$/, ''); one.shares = false; if (i) found[i - 1].does = found[i - 1].does.slice(0, Math.max(0, found[i - 1].does.length - turned[0].trim().length)).trim(); }
  }
  for (let i = found.length - 2; i >= 0; i--) if (found[i].shares) found[i].does = found[i + 1].does;
  return found.map(({ key, any, does, hold }) => ({ key, any, does, hold }));
}

const BEGINS = new RegExp(anyWord('start|starting|play|again|retry|restart|continue|begin|next|go|ready|rematch|new game|new round|starten|neustart|neu|nochmal|erneut|weiter|beginnen|spielen|nächste|empezar|comenzar|iniciar|jugar|reiniciar|continuar|seguir|de nuevo|otra vez|reintentar|siguiente|commencer|jouer|rejouer|recommencer|continuer|suivant'), 'u');
const ENTERS = new RegExp(anyWord('deploy|spawn|respawn'), 'u');
const keyFor = (pairs, more) => pairs.find(({ any, does, hold }) => !hold && !harms(does) && (any && !does || BEGINS.test(does) || more?.test(does)))?.key;

// Whether the screen itself says that a key or a place leaves the game or costs something, whoever found it before. Nobody presses it then.
function refused(lines, { keys, click }) {
  if (keys) return lines.some(({ text }) => keysIn(text).some(({ key, does }) => keys.includes(key) && harms(does)));
  return !!click && lines.some(({ text, box }) => box && click.x >= box.x * 1000 - 12 && click.x <= (box.x + box.width) * 1000 + 12 && click.y >= box.y * 1000 - 12 && click.y <= (box.y + box.height) * 1000 + 12 && harms(text));
}

// How a new round begins, by what stands there: a key that the game names, or the place to click. lines: [{ text, box }]. Null when nothing says it.
function restartIn(lines) {
  let best = null, most = 0.8;
  for (const { text, box } of lines) {
    const line = plain(text), pairs = keysIn(text), key = keyFor(pairs);
    if (key && !refused(lines, { keys: [key] })) return { keys: [key] };
    // A line about keys is no button.
    if (pairs.length || line.split(' ').length > 5 || harms(text)) continue;
    const place = AGAIN.indexOf(line), near = place >= 0 ? 3 - place / 100 : theSense() ? Math.max(...AGAIN.slice(0, 15).map((one) => closenessOf(meant(line), meant(one)))) : 0;
    // “Continue” in a menu goes on with what was paused, and “quit” is close to “restart” for the word model.
    if (near > most) { most = near; best = { click: { x: Math.round((box.x + box.width / 2) * 1000), y: Math.round((box.y + box.height / 2) * 1000) } }; }
  }
  return best;
}

// The round waits for the player: “Click to begin”, “Press any key to start”. Gives the key or the place, or null.
const WAITS = /^(?:(?:left )?(?:click|tap|touch|press|hit|push)\b.{0,40}\bto (?:begin|start|play|continue|deploy|spawn|respawn)|(?:click|tap) (?:anywhere|here|the screen)|press any (?:key|button))\b/;
function beginsWith(lines) {
  for (const line of lines) {
    if (!WAITS.test(plain(line.text))) continue;
    const { box } = line, pairs = keysIn(line.text), key = keyFor(pairs, ENTERS);
    if (key && !refused(lines, { keys: [key] })) return { keys: [key] };
    if (!pairs.length && !harms(line.text)) return { click: { x: Math.round((box.x + box.width / 2) * 1000), y: Math.round((box.y + box.height / 2) * 1000) } };
  }
  return null;
}

module.exports = { beginsWith, restartIn, startsAgain, refused, harms, whatItSays, awayIn, linesOf };
