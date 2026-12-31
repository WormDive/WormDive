const { meant, closenessOf, theSense } = require('./nearest.cjs');

// What the words that have just come up in a game say about it. wait: it goes on by itself, such as a replay. over: somebody has to do something first.
const SAYS = {
  wait: ['replay', 'instant replay', 'action replay', 'killcam', 'final kill', 'spectating', 'spectator mode', 'watching replay', 'respawning in', 'respawn', 'you died', 'you were killed by', 'you have been eliminated', 'loading', 'please wait', 'waiting for players', 'next round starts in', 'highlights', 'kill cam', 'loading map', 'spectate player', 'wiederholung', 'repetición'],
  over: ['paused', 'game paused', 'pause menu', 'resume', 'resume game', 'main menu', 'quit game', 'quit to menu', 'exit to menu', 'options', 'game over', 'you win', 'you won', 'you lose', 'you lost', 'victory', 'defeat', 'play again', 'try again', 'retry', 'restart', 'restart level', 'continue playing', 'round over', 'match over', 'time is up', 'mission failed', 'race finished', 'back to lobby', 'final score', 'your score', 'high score', 'new record', 'results', 'level complete', 'next level', 'choose your character', 'select a level', 'click to start', 'press any key', 'press start', 'tap to play', 'match ended', 'round ended', 'exit game', 'return to menu', 'best score', 'new game', 'spiel vorbei', 'nochmal spielen', 'fin del juego', 'jugar de nuevo'],
  // Seen in the middle of a round
  play: ['reload', 'reloading', 'headshot', 'double kill', 'first blood', 'score', 'ammo', 'health', 'time', 'level', 'round', 'kills', 'combo', 'wave', 'boost', 'enemy spotted', 'objective', 'capture the flag', 'checkpoint', 'streak', 'lap', 'accuracy', 'coins', 'new weapon', 'press e to open', 'pick up', 'player joined the game', 'killed', 'you killed him', 'you eliminated him', 'was eliminated', 'round start', 'last round', 'final round', 'loadout', 'points', 'victory points', 'low ammo', 'enemy team', 'team deathmatch', 'critical hit', 'perfect', 'good job', 'drop weapon', 'jump', 'timer', 'unlocked', 'open map'],
};
const CLOSE = 0.8;
const plain = (text) => text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\b\d+\b/g, ' ').replace(/\s+/g, ' ').trim();
const linesOf = (text) => [...new Set(String(text ?? '').split(/\n+/).map(plain).filter((line) => line.length > 2 && line.split(' ').length <= 6))];

function kindOfLine(line) {
  // The own hits. “You were killed” is the other way around.
  if (/^you (?:have )?(?:killed|eliminated|defeated|shot|hit)\b/.test(line)) return 'play';
  for (const kind of ['wait', 'over', 'play']) if (SAYS[kind].includes(line)) return kind;
  if (!theSense()) return SAYS.wait.concat(SAYS.over).some((one) => one.includes(' ') && line.startsWith(one)) ? (SAYS.wait.some((one) => line.startsWith(one)) ? 'wait' : 'over') : null;
  let best = null, most = CLOSE;
  for (const [kind, list] of Object.entries(SAYS)) for (const one of list) {
    const near = closenessOf(meant(line), meant(one));
    if (near > most) [best, most] = [kind, near];
  }
  return best;
}

// before: the lines that stood there while it was played, such as the score. Gives { kind, words, exact } or null.
function whatItSays(text, before = new Set()) {
  const found = linesOf(text).filter((line) => !before.has(line)).map((words) => ({ words, kind: kindOfLine(words), exact: SAYS.wait.includes(words) || SAYS.over.includes(words) }));
  // “Play again” below a replay needs somebody anyway.
  return found.find(({ kind }) => kind === 'over') ?? found.find(({ kind }) => kind === 'wait') ?? null;
}

module.exports = { whatItSays, linesOf };
