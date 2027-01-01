// What a game lets one do besides walking, written as short words: “J”, “Shift+J”, “L:250”, “down toward+J”. It becomes steps for
// native/Actions.cs, which finds out by itself when each of them helps.
const FLAGS = { up: 4, down: 8, toward: 1 << 20, away: 1 << 21 }, BUTTON = 16, MOST_KEYS = 8, STEP = 50;
const WAYS = { toward: 'toward', towards: 'toward', forward: 'toward', forwards: 'toward', away: 'away', back: 'away', backward: 'away', backwards: 'away', up: 'up', down: 'down' };

// keys: the keys that move the figure. keyFor: a name of a key as Windows calls it, or null. Gives buttons, a list of keys each, and list,
// the actions with their steps of flags and milliseconds.
function stepsFrom(actions, keys = {}, keyFor) {
  const buttons = [], list = [], vertical = { [keys.up?.[0]]: 'up', [keys.down?.[0]]: 'down' };
  const flagOf = (part, said) => {
    const way = WAYS[part.toLowerCase()], key = way ? null : keyFor(part);
    if (way) return FLAGS[way];
    if (!key) throw new Error('“' + part + '” in the action “' + said + '” is no key. Write keys, or toward, away, up, and down, with + for together and a space for one after the other. Nothing was performed.');
    if (Object.hasOwn(vertical, key)) return FLAGS[vertical[key]];
    if (!buttons.includes(key)) buttons.push(key);
    if (buttons.length > MOST_KEYS) throw new Error('Actions can use at most ' + MOST_KEYS + ' different keys. Nothing was performed.');
    return BUTTON << buttons.indexOf(key);
  };
  for (const said of actions) {
    const steps = said.trim().split(/[\s,>]+/).filter(Boolean).map((token) => {
      const [, words, time] = /^(.*?)(?::(\d{1,4})(?:ms)?)?$/.exec(token);
      return [words.split('+').filter(Boolean).reduce((sum, part) => sum | flagOf(part, said), 0), time ? Math.min(3000, Math.max(36, Number(time))) : STEP];
    });
    if (!list.some((one) => JSON.stringify(one.steps) === JSON.stringify(steps))) list.push({ name: said.trim().replace(/[|\t]/g, ''), steps });
  }
  return { buttons: buttons.map((key) => [key]), list };
}

module.exports = { stepsFrom };
