// How the PC and its parts are, in words. The numbers come from native/Health.cs, and what Windows does not tell is said as such.
const { size } = require('./disk-use.cjs');
const list = (names) => names.length < 3 ? names.join(' and ') : names.slice(0, -1).join(', ') + ', and ' + names.at(-1);
const memory = (bytes) => bytes / 2 ** 30 >= 9.95 ? String(Math.round(bytes / 2 ** 30)) : (bytes / 2 ** 30).toFixed(1).replace(/\.0$/, '');
const day = (time) => new Date(time).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
// From here on, makers of these parts call it hot.
const HOT = { card: 88, disk: 68, board: 97 };

const words = {
  graphics(cards) {
    if (!cards.length) return 'Windows names no graphics card in this PC.';
    return cards.map(({ name, memory: own, used, load, apps }, i) => {
      // A processor with graphics in it has next to no memory of its own.
      const shares = own <= 256 * 2 ** 20;
      return (i ? 'There is also ' : 'Your graphics card is ') + name + (shares ? ', which shares the memory of the PC' : ' with ' + Math.round(own / 2 ** 30) + ' GB of memory') + '.' +
        (load === null ? '' : ' It’s at ' + load + '%' + (apps.length ? ', mostly for ' + list(apps.map((one) => one.name + ' (' + one.amount + '%)')) : '') + (used ? ', and ' + memory(used) + ' GB of memory is in use' : '') + '.');
    }).join(' ');
  },
  version({ name, release, build, patch }) {
    // Windows 11 still calls itself 10 in its own list.
    return 'This PC has ' + (build >= 22000 ? name.replace('Windows 10', 'Windows 11') : name) + (release ? ', version ' + release : '') + ' (build ' + build + (patch ? '.' + patch : '') + ').';
  },
  updates({ updated, restart }, text) {
    const last = updated ? 'Windows was last updated on ' + day(updated) + '.' : 'Windows does not tell when it was last updated.', waits = restart ? 'A restart is waiting, to finish an update.' : 'No restart is waiting.';
    return text === 'restart' ? waits + ' ' + last : last + ' ' + waits;
  },
  disks(disks) {
    if (!disks.length) return 'Windows does not tell how the disks of this PC are.';
    return disks.map(({ name, size: bytes, solid, outside, health, worn, alarm, hours }) => {
      const which = 'Your ' + (outside ? 'external ' : '') + (solid ? 'SSD' : solid === false ? 'hard disk' : 'disk') + (name ? ' ' + name : '') + (bytes ? ' (' + size(bytes) + ')' : ''), ill = health === 'bad' || health === 'warning' || alarm;
      const more = [worn !== null && (worn >= 100 ? 'has used up the life that its maker planned for' : 'has used ' + worn + '% of its planned life'), hours && 'has run for ' + hours.toLocaleString('en-US') + ' hours'].filter(Boolean);
      return which + (ill ? health === 'bad' ? ' is failing' : ' reports a problem' : health ? ' is healthy' : more.length ? '' : ' does not tell how healthy it is') + (more.length ? (ill || health ? ', ' : ' ') + more.join(' and ') : '') + '.' + (ill ? ' Copy what matters to you to another disk soon.' : '');
    }).join(' ');
  },
  heat({ graphics, disks, board }) {
    const degrees = (value) => Math.round(value) + ' °C', cards = graphics.filter(({ heat }) => heat !== null), warm = disks.filter(({ heat }) => heat !== null);
    const known = [...cards.map(({ name, heat }) => (cards.length > 1 ? name : 'the graphics card') + ' is at ' + degrees(heat)), ...warm.map(({ name, heat }) => (warm.length > 1 ? 'the disk ' + name : 'the disk') + ' is at ' + degrees(heat)), ...(board !== null ? ['a sensor on the main board is at ' + degrees(board)] : [])];
    const processor = 'The processor’s own temperature can’t be read without an extra driver.';
    if (!known.length) return 'This PC does not tell any temperature. ' + processor;
    const hot = cards.some(({ heat }) => heat >= HOT.card) || warm.some(({ heat }) => heat >= HOT.disk) || board >= HOT.board, said = list(known);
    return said[0].toUpperCase() + said.slice(1) + '. ' + (hot ? 'That is hot, so give the PC some air or close what keeps it busy.' : 'None of that is too hot.') + ' ' + processor;
  },
  wear({ battery, made, holds }) {
    if (!battery) return 'This PC has no battery.';
    if (!made || !holds) return 'Windows does not tell how worn this battery is.';
    const left = Math.min(100, Math.round(holds / made * 100));
    return 'Your battery still holds ' + left + '% of what it held when it was new, which is ' + Math.round(holds / 1000) + ' of ' + Math.round(made / 1000) + ' watt-hours.' + (left < 60 ? ' A new one would last clearly longer.' : '');
  },
};

// What each request reads, and how it is told
const HEALTH = { 'graphics card': ['graphics', words.graphics], 'windows version': ['windows', words.version], 'windows updates': ['windows', words.updates], 'disk health': ['disks', words.disks], temperature: ['heat', words.heat], 'battery wear': ['wear', words.wear] };
const health = async (native, target, text) => { const [what, tell] = HEALTH[target]; return tell(await native.request('about', { what }), text); };

module.exports = { health, words, HEALTH };
