// The tools that wait behind more_tools. Asking how one works costs a whole call of the AI, which takes seconds. So the list says in
// short what each one wants, and a call that is nearly right is understood.
const LONGEST = 420, MANY = 24;
// How every refusal of an input ends. See plainly in tidy-input.cjs.
const REFUSED = 'Nothing was performed.';

// The kind of a field in a few signs, such as number, left|right, or [text]. Null when it cannot be said in short.
function kindOf(part) {
  if (!part || typeof part !== 'object') return null;
  if (part.enum) return part.enum.length > MANY ? null : part.enum.join('|');
  if (part.type === 'array') { const one = kindOf(part.items); return one && '[' + one + ']'; }
  if (part.properties) return fieldsOf(part, '{', '}');
  return { string: 'text', integer: 'number', number: 'number', boolean: 'yes/no' }[part.type] ?? null;
}
function fieldsOf({ properties = {}, required = [] }, open, close) {
  const fields = Object.entries(properties).map(([name, part]) => {
    const kind = kindOf(part), needed = required.includes(name);
    // What can be left out may stay unclear.
    return !kind && needed ? null : name + (needed ? '' : '?') + (!kind || kind === 'text' ? '' : ': ' + kind);
  });
  return fields.includes(null) ? null : open + fields.join(', ') + close;
}

// What a tool wants, or null when that is too much to be used without reading about it first.
function inShort({ name, schema }) {
  const fields = fieldsOf(schema, '(', ')');
  return fields && name.length + fields.length <= LONGEST ? name + fields : null;
}

const plainName = (name) => String(name ?? '').toLowerCase().replace(/[^a-z\d]+/g, '');
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

function parsed(text) {
  const bare = text.trim().replace(/^```\w*\s*|\s*```$/g, '');
  if (!bare || bare === 'null') return undefined;
  try { return JSON.parse(bare); } catch (error) {
    throw new Error('input has to be JSON text, such as {"name":"value"}. ' + error.message + '. ' + REFUSED);
  }
}

// { tool, input } of a call, also when its fields stand beside the tool, in a layer too many, or under a slightly different name.
// tools: what can be reached. Nothing is guessed: a field keeps its name and value.
function reached(given, tools) {
  const { tool: name, input: raw, ...beside } = isObject(given) ? given : {};
  const same = tools.filter((entry) => plainName(entry.name) === plainName(String(name ?? '').replace(/^.*(?:__|[.:/])/, '')));
  const tool = tools.find((entry) => entry.name === name) ?? (same.length === 1 ? same[0] : null);
  if (!tool) return { tool: name };
  let input = typeof raw === 'string' ? parsed(raw) : raw ?? undefined;
  const own = tool.schema?.properties ?? {};
  for (let layers = 0; layers < 2 && isObject(input); layers++) {
    const keys = Object.keys(input), { tool: inner, input: inside } = input;
    const [only] = keys;
    if (keys.length === 2 && inner === tool.name && inside !== undefined && !own.tool && !own.input) input = inside;
    else if (keys.length === 1 && !own[only] && [tool.name, 'input', 'arguments', 'args', 'parameters'].includes(only)) input = input[only];
    else break;
    if (typeof input === 'string') input = parsed(input);
  }
  // A field of the tool that stands outside counts only when it is not inside too.
  if (Object.keys(beside).length && (input === undefined || isObject(input))) input = { ...beside, ...input };
  return { tool: tool.name, input };
}

module.exports = { inShort, reached, REFUSED };
