# WormDive

![WormDive](assets/wormdive.png)

WormDive lets an AI see and control a Windows PC. Ask by voice or text. It opens apps, clicks, types, scrolls, drags, draws pictures, finds files, searches the web, and tells you when it is done.

## Start

1. Download the .zip from [Releases](https://github.com/WormDive/WormDive/releases) and extract all of it to a folder of your own, such as Documents. To build it from this source instead, see [Develop](#develop).
2. Run **WormDive.exe** and keep its companion files in the same folder. WormDive is not code-signed yet, so Windows may show “Windows protected your PC”. If you downloaded it from the Releases page of this repository, choose **More info > Run anyway**.

A small dark bar opens at the top of the screen. Its buttons are icons. Point at one to see what it does:

- **Microphone**: hold to talk
- **Ear**: turn hands-free on or off
- **Gear**: open the WormDive window, with your activity, **History**, and **Settings**

To set it up:

1. Open **Settings**. Under **AI**, choose a company and how to connect. If Codex or Claude Code is already installed and signed in, WormDive finds it and there is nothing to enter.
2. Pick a model and a reasoning level. Both lists come from your own account, with free and best value models first. **Save and test** checks that the model can see and use tools.
3. Hold the microphone and speak, press the ear and say “WormDive, …”, or type in the bar.

### Ways to connect

| Company | Connect with | What it uses |
| --- | --- | --- |
| OpenAI | ChatGPT plan (Codex), or an API key | Your plan's Codex limits, or API billing |
| Claude | Claude plan (Claude Code), or an API key | Your plan's limits, or API billing |
| Google | API key | API billing, with a limited free tier |
| Grok | API key | API billing |
| Nous Portal | API key | API billing, with a free model |
| Local or other server | Found by itself on this PC, or an address, with a key if it needs one | Ollama, LM Studio, or any OpenAI-compatible server whose model can use tools. Set its context length to at least 32,000 |

- **Backup** picks what to switch to if this AI runs out or is unavailable, such as an API key after your plan. Leave it on **Nothing, stop and tell me** to use only one.
- **Compare models** in Settings shows the price and rating of every model, grouped into free, best value, smartest, and models that cannot see the screen. **Use** picks one. Prices and ratings are looked up once a day from public lists. The request says nothing about you. Ratings are the Artificial Analysis intelligence index as OpenRouter publishes it.
- A model that cannot see the screen still works in apps and web pages by the names of their controls. It cannot play games, draw, or judge pictures.
- With an API key you can save several accounts and let WormDive switch between them at a limit.
- With a plan, WormDive starts your own unmodified Codex or Claude Code and gives it WormDive's tools. It never sees, stores, or asks for that sign-in. The client's own file, shell, and connected tools are turned off for these tasks, so WormDive's approvals always apply.
- Claude's terms allow people to use their own Claude Code with their own account. They do not allow an app to offer Claude plan sign-in to its users. Check with Anthropic before you publish a version of WormDive that includes this connection.
- Other AI programs can also control WormDive. Choose **Copy MCP settings** under **Controls** in Settings and paste it into that program. WormDive asks you before each such session.

## What you can say

Nothing is set up per app. WormDive uses what Windows reports about windows and controls, and the screen image for everything else, such as games.

- “Open Notepad and type a shopping list for tacos, then save it to my desktop.”
- “Find the budget spreadsheet I changed last week and open it.”
- “Drag these files into the Photos folder.” “Draw a fox in the snow in Paint.” It plans the picture as shapes, mixes the colors, and paints it with the mouse, usually in a minute or two.
- “Open Discord and join the voice channel in my server.”
- “Look up the three best rated air fryers and write a comparison in a markdown file.”

Simple commands run on this PC and use no AI at all. WormDive often opens the app while you are still speaking.

“Open Notepad” leaves a Notepad that you opened alone. It uses a window that WormDive opened before, or opens a new one. “Open another Notepad” always opens a new one, and “Switch to Notepad” uses the one you have open.

### While it works

- **Use the PC any time.** WormDive pauses its own clicks and typing when you move the mouse, type, or switch windows. When you have been still for a moment it goes back to its window and continues where it stopped. Its voice keeps talking.
- **“Hold on”, “wait”, “pause”** stops its hands at once, even in the middle of a word. **“Continue”** or **“go ahead”** resumes. While it is paused, other talk in the room is ignored.
- **“Also …”** adds to the task. It finishes what it was doing first. “Actually, make it blue” changes it.
- **“Slow down”, “faster”, “say that again”, “be quiet”** work during a task.
- **“Stop”**, the Stop button, **Ctrl+Alt+Esc**, or **Esc** twice ends the task.

It asks before anything that sends, publishes, buys, deletes, or accepts terms. This check depends on what an app reports about its controls, so watch sensitive tasks.

### Keys, voice, and the bar

- **Controls** in Settings sets the keys for the text box, hold to talk, hands-free, and showing or hiding the bar, and where the bar sits. Side mouse buttons work too.
- **Voice** sets the activation term, whether hands-free starts with WormDive, and the reply voice. Voices run on this PC and are free.
- Replies appear in a reply bubble and leave by themselves. Hiding the bar keeps WormDive in the tray. To exit, right-click the tray icon and choose Quit.

### Memory

Say “remember that my notes are in Documents” and later tasks can use it. Ask “what do you remember?” to hear it. **Settings > Memory** lists everything, removes single items, clears all of it, or turns it off. WormDive refuses to remember passwords, codes, and card numbers.

### Plugins and macros

**Plugins** in Settings lists what is installed. **Add plugin** imports a .zip or a plugin folder. WormDive shows what a plugin can do, and it stays off until you allow it. **Open plugins folder** shows each plugin's files. See [plugins/README.md](plugins/README.md) to write one.

**Macros** is the first plugin and the example to copy. A macro is a list of steps in your own words. Run it by name (“run quick note”), repeat it, or schedule it. Scheduled macros wait until you are not using the PC. **History** can turn a finished task into a macro.

### On your screen

While a task can see the screen, its edge glows softly. While a task can move the mouse, a glow and a short trail follow the cursor. They disappear and the glow dims when a task is paused or you use the PC. The AI never sees any of this. Change the color and strength, or turn them off, under **Settings > Controls**.

Talking to WormDive never pauses it, and moving the mouse only pauses a task that is using the mouse or keyboard itself.

### Updates

WormDive asks GitHub for the newest release when it starts and every six hours. When there is one, a **!** appears on the gear, on **Settings**, and on **Updates**. That page shows both version numbers and what is new. **Download and install** checks the download, replaces the program, and starts it again. Settings, keys, and history stay. If anything goes wrong, the old version is put back. You can turn the automatic check off.

## Privacy

- Speech is turned into text on this PC. Hands-free ignores speech that is not addressed to WormDive.
- The AI you choose receives your request and the screen images needed for it. Nothing is sent while no task runs.
- API keys are encrypted with Windows credential protection.
- History keeps about the last 500 tasks in your WormDive data folder, unencrypted. For each task it stores the text of your request, whether you typed or spoke it, and of anything you added to it. It also stores the AI's final reply or the error, the steps, the time, and how much the AI was used. Steps can name apps, windows, controls, and files. For text that WormDive types into apps, the steps record only its length, but your request or the reply may contain the same words. No images or audio are stored. Memory is a separate unencrypted file in the same folder. **Clear history** deletes it, and **Keep a history of tasks on this PC** under **Controls** turns it off.

## Limits

- Windows blocks control of programs that run as administrator, and of sign-in and permission screens.
- Reaction to what appears on screen is fast (about 10 milliseconds) when WormDive knows what to watch for. Decisions by the AI take seconds, so it is not suited to fast competitive games. Some games forbid automation.
- Web searches through an API key cost about 1 cent each. You can turn them off.

## Develop

Needs Windows, Node.js 22.12 or newer, and the .NET Framework 4 compiler that comes with Windows.

~~~powershell
npm ci
npm start
npm test
npm run package
npm run verify:desktop
~~~

**npm start** and **npm run package** download the speech and voice models (about 700 MB) when they are missing.

**npm run verify:desktop** starts a separate test profile and uses the real mouse and keyboard, so leave the PC alone while it runs. It opens new windows of real apps, such as Notepad with its own temporary file, and leaves windows you already have open alone. It uses stand-in AI servers and costs nothing. Add `-- --first-use`, `--general`, `--games`, `--early`, `--follow-up`, `--hands-free`, `--voice-task`, `--voice-only`, or `--local-tools` for one part, and `--packaged` to test the built app. **WORMDIVE_QA_PACKAGE** can name another **WormDive.exe**.

To publish a new version:

1. Raise **version** in package.json, for example to 0.2.0.
2. Run **npm run release**. It makes `dist/WormDive-0.2.0-win.zip`.
3. On GitHub, make a release with the tag **v0.2.0**, write what is new, and attach that .zip. Every WormDive then offers it.

| Folder | Contents |
| --- | --- |
| src | The app. `main.cjs` starts it, `controller.cjs` runs tools, `desktop-plan.cjs` runs plans, `providers.cjs` and `ai-clients.cjs` talk to the AI |
| native | The Windows helper for input, capture, and reading controls |
| plugins | Plugins that ship with WormDive |
| test, scripts | Tests, builds, and downloads |

## License

WormDive is free for personal and educational use, and anyone may try it out, test it, and change its code. Using it for real work in a business or any other organization needs a commercial license. People who contribute can use it in their own small business for 12 months. Each version becomes available under the Apache License 2.0 four years after it is published.

- [LICENSE](LICENSE): Business Source License 1.1, which decides if this summary differs
- [CONTRIBUTING.md](CONTRIBUTING.md) and [CLA.md](CLA.md): how to contribute and what you get for it
- [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md): the work of others that WormDive uses

You may share changed copies under the same license, but not under the WormDive name or logo.

WormDive acts on a real computer and an AI can make mistakes. As far as the law allows, it comes without warranty, and its makers are not liable for damage from using it.
