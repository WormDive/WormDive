# Write a WormDive plugin

A plugin is a folder with a `plugin.json` file. It can add macros, advice for the AI, and tools that run as small programs. You can write a useful one without any code.

WormDive keeps installed plugins as ordinary folders next to this page, so you can open them and read everything they contain. **Macros**, which you can download under **Get more**, is a good one to copy.

## Your first plugin

Make a folder called `my-first-plugin` and put this in it as `plugin.json`:

```json
{
  "id": "my-first-plugin",
  "name": "My first plugin",
  "version": "1.0.0",
  "description": "Opens a blank page to write on.",
  "authors": [{ "name": "Your name", "github": "your-github-name" }],
  "macros": [
    { "name": "Blank page", "steps": ["Open Notepad with a new, empty document."] }
  ]
}
```

In WormDive, open **Plugins** and choose **Add from file**. Pick the `plugin.json` in your folder. Check what it can do, then choose **Allow and turn on**.

## Folder layout

```text
my-plugin/
  plugin.json      required
  README.md        optional, for people
  skills/          optional, text files for the AI
  server.cjs       optional, a program that offers tools
```

Only `plugin.json` has a fixed name. The rest can be arranged as you like.

## Fields

Unknown fields are refused, so a spelling mistake shows up at once. The first four are required.

| Field | What it is | Limits |
| --- | --- | --- |
| `id` | Permanent name, the same as the folder name | 1 to 40 lowercase letters, numbers, and hyphens. It cannot start with a hyphen |
| `name` | Name people see | 60 characters |
| `version` | For example `1.2.0` | 30 characters |
| `description` | What it is for | 500 characters |
| `authors` | The people who made it, each with a `name` and, if you like, a `github` account name. They are shown next to the version | 10 people, 60 characters for each name |
| `icon` | A picture in the plugin | A `.svg` or `.png` file up to 64 KB. A square one looks best |
| `needs` | The oldest WormDive that can use it | For example `1.2.0` |
| `features` | Parts of WormDive to turn on | `"macros"`, `"learning"`, `"games"`, and `"dictionary"` |
| `words` | Other ways to say something, each with `say` and `means`. A `*` stands for a few words | `[{ "say": "fire up *", "means": "open *" }]` |
| `macros` | Ready-made tasks | 50 |
| `skills` | Advice the AI can read | 50 |
| `mcpServers` | Programs or services with tools | 10 |

**Each macro** has a `name` (60 characters) and `steps` (1 to 50 plain requests of up to 2000 characters). It can have `repeat` (1 to 100, or in plugins from the list of WormDive any number, with 0 for until the user stops it) and a `schedule`: `{ "every": 30 }` in minutes, or `{ "at": "09:00", "days": [1, 5] }` with a 24-hour time and days from 0 for Sunday to 6 for Saturday.

**Each skill** has a `name` (60 characters), a `description` (500 characters) that says when to use it, and a `file`: a `.md` or `.txt` file inside the plugin of up to 200 KB.

**Each server** has a name of up to 30 letters, numbers, hyphens, and underscores, and one of these:

- `command`, with optional `args` (50) and `env` (50 settings). The program starts inside the plugin folder, so `args` can name your own files directly. It must speak the Model Context Protocol over standard input and output.
- `url`, the address of a Model Context Protocol service. It must start with `https://`. Plain `http://` works only for this PC, such as `http://localhost:3000/mcp`.

Do not put passwords or keys in a plugin you share. WormDive hides `env` values on its screens, but anyone with the folder can read them.

A whole plugin can have 2000 files and 50 MB, and a .zip 20 MB. Shortcuts and links to other folders are refused, and so are hidden characters in names and descriptions.

## Only a skill

Advice for the AI needs no plugin. WormDive takes skills in the form that other AI programs use: a folder with a `SKILL.md` that starts like this.

```markdown
---
name: meeting-notes
description: Turns rough notes into clear minutes. Use when the user asks for minutes.
---
Write the decisions first, then who does what by when.
```

Other files can go next to it, such as `references/` with more to read or `scripts/` with programs. Open **Plugins**, **Skills** and choose **Add folder**, or **Add from file** for a `.zip`, a `.skill` file, or the `SKILL.md` itself. A folder or zip with several skills adds each of them. The AI always sees the name and a short form of the description, and reads the rest when a request fits. Each skill is allowed, turned off, and removed like a plugin. Its folder here begins with `skill-`.

## A plugin with its own tool

This one rolls a die. It needs [Node.js](https://nodejs.org) on the PC. Put both files in a folder called `dice`.

`plugin.json`:

```json
{
  "id": "dice",
  "name": "Dice",
  "version": "1.0.0",
  "description": "Rolls a die with any number of sides.",
  "authors": [{ "name": "Your name" }],
  "mcpServers": {
    "roller": { "command": "node", "args": ["server.cjs"] }
  }
}
```

`server.cjs`:

```js
// WormDive sends one JSON message per line and reads the answers the same way.
// Use console.error for your own messages. They appear under About > Troubleshooting > Plugins.
// Anything else on standard output breaks the conversation.
const readline = require('node:readline');

const roll = {
  name: 'roll',
  description: 'Roll a die and say the result.',
  inputSchema: { type: 'object', properties: { sides: { type: 'integer', minimum: 2 } }, required: ['sides'] },
  annotations: { readOnlyHint: true }, // It only answers. It changes nothing.
};

function answer(method, params) {
  if (method === 'initialize') return {
    protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'dice', version: '1.0.0' },
  };
  if (method === 'tools/list') return { tools: [roll] };
  if (method === 'tools/call') {
    const { sides } = params.arguments;
    if (!Number.isInteger(sides) || sides < 2) return { isError: true, content: [{ type: 'text', text: 'Choose at least 2 sides.' }] };
    return { content: [{ type: 'text', text: 'You rolled ' + (1 + Math.floor(Math.random() * sides)) + '.' }] };
  }
  return {};
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  // Messages without an id are notices and get no answer.
  if (id !== undefined) console.log(JSON.stringify({ jsonrpc: '2.0', id, result: answer(method, params) }));
});
```

The AI sees this tool as `dice__roller__roll`. For larger servers, the official Model Context Protocol packages do the message handling for you.

## Import and approval

1. Choose **Add from file** and pick a `.zip`, or the `plugin.json` in a plugin folder. WormDive copies the plugin here. You can also put a folder here yourself. **Open folder** brings you here.
2. The plugin is listed but turned off. The page shows what it can do. None of its programs run yet.
3. Choose **Allow and turn on** if you trust it. A program in a plugin can do anything you can do on this PC.

WormDive remembers exactly what you approved. If one of those files changes, the plugin turns off and is marked as changed until you approve it again. Files that a plugin adds later do not count until your next approval, which includes everything in the folder. A plugin that saves data or a log should therefore keep it somewhere else. If you add a file, mention it in `plugin.json` or in a file you already approved.

Plugins under **Get more** come from the WormDive project. The page shows what each one can do before you choose **Download**, so it is turned on right away. An update stays on only when it can do the same as before. To build on one, copy it under a new `id`, or the next update replaces your changes.

To offer a plugin there, add its folder to `plugins` in the WormDive source code, run `npm run catalog`, and open a pull request. Raise `version` with every change. A plugin there must name its `authors`. When you improve someone else's, keep their name and add yours. The names of plugins that somebody adds from a file are marked “name not checked”, because anyone can write any name there.

## Test it

- Import it. A mistake in `plugin.json` is reported with the name of the field.
- For a server, first run its command in a terminal inside the plugin folder. It should wait quietly without an error.
- Turn it on and ask for something it does, such as "roll a 20-sided die". If a server could not start, its plugin shows why.
- After an edit, turn it on again. That also restarts its programs.

WormDive replaces this page when the app has a newer one, so keep your own notes in another file.
