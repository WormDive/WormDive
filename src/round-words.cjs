const { meant, closenessOf, theSense } = require('./nearest.cjs');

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
const plain = (text) => text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\b\d+\b/g, ' ').replace(/\s+/g, ' ').trim();
const linesOf = (text) => [...new Set(String(text ?? '').split(/\n+/).map(plain).filter((line) => line.length > 2 && line.split(' ').length <= 6))];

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

// before: the lines that stood there while it was played, such as the score. Gives { kind, words, exact, menu } or null.
function whatItSays(text, before = new Set()) {
  const found = linesOf(text).filter((line) => !before.has(line)).map((words) => ({ words, kind: kindOfLine(words), exact: ['wait', 'menu', 'over'].some((kind) => SAYS[kind].includes(words)) }));
  // “Play again” below a replay needs somebody anyway.
  // menu: it is over, and the round itself said nothing about its end.
  const menu = found.find(({ kind }) => kind === 'menu');
  return found.find(({ kind }) => kind === 'over') ?? (menu && { ...menu, kind: 'over', menu: true }) ?? found.find(({ kind }) => kind === 'wait') ?? null;
}

// The words that begin the next round, best first.
const AGAIN = ['play again', 'run again', 'try again', 'retry', 'restart', 'replay level', 'next round', 'next level', 'new game', 'start again', 'rematch', 'click to start', 'tap to play', 'press start', 'start game', 'play', 'start', 'continue', 'nochmal spielen', 'jugar de nuevo'];
const KEY_NAMES = { space: 'Space', 'space bar': 'Space', spacebar: 'Space', enter: 'Return', return: 'Return', 'any key': 'Space', 'any button': 'Space' };

// How a new round begins, by what stands there: a key that the game names, or the place to click. lines: [{ text, box }]. Null when nothing says it.
function restartIn(lines) {
  let best = null, most = 0.8;
  for (const { text, box } of lines) {
    const line = plain(text), [, key] = /\b(?:press|hit|push|tap)\b (?:the )?(space ?bar|space|enter|return|any key|any button|[a-z])\b(?: key)?(?= to\b| for\b|$)/.exec(line) ?? [];
    if (key && /\b(?:start|play|again|retry|restart|continue|go|begin|next)\b|any/.test(line)) return { keys: [KEY_NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : 'Space')] };
    if (line.split(' ').length > 5) continue;
    const place = AGAIN.indexOf(line), near = place >= 0 ? 3 - place / 100 : theSense() ? Math.max(...AGAIN.slice(0, 15).map((one) => closenessOf(meant(line), meant(one)))) : 0;
    // “Continue” in a menu goes on with what was paused, and “quit” is close to “restart” for the word model.
    if (near > most && !/\b(?:quit|exit|menu|resume|settings|options|leave|buy|shop|share|watch|revive|extra life|robux|ad)\b/.test(line)) { most = near; best = { click: { x: Math.round((box.x + box.width / 2) * 1000), y: Math.round((box.y + box.height / 2) * 1000) } }; }
  }
  return best;
}

// The round waits for the player: “Click to begin”, “Press any key to start”. Gives the key or the place, or null.
const WAITS = /^(?:(?:left )?(?:click|tap|touch|press|hit|push)\b.{0,24}\bto (?:begin|start|play|continue|deploy|spawn|respawn)|(?:click|tap) (?:anywhere|here|the screen)|press any (?:key|button))$/;
function beginsWith(lines) {
  for (const line of lines) {
    const words = plain(line.text);
    if (!WAITS.test(words)) continue;
    const { box } = line, key = /^(?:press|hit|push)/.test(words) ? restartIn([line])?.keys : null;
    return key ? { keys: key } : { click: { x: Math.round((box.x + box.width / 2) * 1000), y: Math.round((box.y + box.height / 2) * 1000) } };
  }
  return null;
}

module.exports = { beginsWith, restartIn, whatItSays, linesOf };
