// Key bindings are written like "Control+Alt+H", "F8", "RightControl", or "Mouse4".
const KEYS = {
  Space: 32, Insert: 45, Home: 36, End: 35, PageUp: 33, PageDown: 34, Pause: 19, ScrollLock: 145, CapsLock: 20, NumLock: 144,
  Left: 37, Up: 38, Right: 39, Down: 40, Mouse4: 5, Mouse5: 6, RightControl: 163, RightShift: 161, RightAlt: 165,
  ...Object.fromEntries(Array.from({ length: 24 }, (_, i) => ['F' + (i + 1), 112 + i])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => ['Numpad' + i, 96 + i])),
  ...Object.fromEntries(Array.from({ length: 26 }, (_, i) => [String.fromCharCode(65 + i), 65 + i])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [String(i), 48 + i])),
};
const MODIFIERS = { Control: 'control', Alt: 'alt', Shift: 'shift', Super: 'windows' };
const ALONE = /^(?:F\d+|Mouse[45]|Right(?:Control|Shift|Alt)|Insert|Pause|ScrollLock|Numpad\d)$/;

function parseBinding(text) {
  const parts = text.split('+');
  const name = parts.pop();
  const result = { key: KEYS[name], control: false, alt: false, shift: false, windows: false };
  if (!result.key || parts.some((part) => !MODIFIERS[part])) throw new Error('“' + text + '” is not a key WormDive can use.');
  for (const part of parts) result[MODIFIERS[part]] = true;
  // A plain letter would stop working everywhere else.
  if (!result.control && !result.alt && !result.windows && !ALONE.test(name))
    throw new Error('“' + text + '” is needed for normal typing. Add Ctrl or Alt, or use a function key or a side mouse button.');
  return result;
}

// Empty bindings are off. Returns what the Windows helper should watch for.
function checkBindings(bindings, taken = []) {
  const used = new Set(['Control+Alt+Escape', ...taken]);
  return Object.entries(bindings).filter(([, text]) => text).map(([name, text]) => {
    if (used.has(text)) throw new Error('“' + text + '” is already used for something else in WormDive.');
    used.add(text);
    return { name, ...parseBinding(text) };
  });
}

module.exports = { parseBinding, checkBindings };
