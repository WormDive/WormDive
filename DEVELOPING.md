# Developing WormDive

How to run WormDive from source, where things are, and how to test a change. [CONTRIBUTING.md](CONTRIBUTING.md) says how the change gets in.

## Run it

You need 64-bit Windows 10 or 11, [Node.js](https://nodejs.org) 26 or newer, [Git](https://git-scm.com), and the .NET Framework 4 compiler that comes with Windows.

~~~powershell
git clone https://github.com/WormDive/WormDive.git
cd WormDive
npm ci
$env:WORMDIVE_HOME = "$env:TEMP\WormDive-test"
npm start
~~~

To send a change later, clone your own fork instead. `npm ci` installs the packages and builds the Windows helper. The first `npm start` downloads the speech, voice, and word models, about 1 GB.

`WORMDIVE_HOME` gives your copy its own settings and history. Without it, it shares the data of an installed WormDive, and only one of the two can run.

| After a change in | Run |
| --- | --- |
| `native` | `node scripts/build-native.cjs`. A new file also has to be added to the list in that script |
| `training` | `node scripts/setup-meaning.cjs` |
| `plugins` or `games` | `npm run catalog` |

## How a request runs

1. **The words come in**, typed or spoken. `main.cjs` takes them, `voice-worker.cjs` turns speech into text, and `wake-phrase.cjs` decides whether they were meant for WormDive.
2. **Can the PC do it alone?** `local-commands.cjs`, `everyday.cjs`, and `pc-words.cjs` know plain requests, `meaning.cjs` finds the same wish in other words, `recipes.cjs` repeats steps that worked, and `app-map.cjs` finds a button in the open app. Most everyday requests end here. `reckon.cjs` works out numbers, units, dates, and times elsewhere, and `text-work.cjs` changes selected text by fixed rules. Both answer only when the whole sentence fits, and leave the rest to the AI.
3. **Otherwise the AI decides.** `providers.cjs` talks to companies with an API, and `ai-clients.cjs` to programs such as Codex or Claude Code. `protocol.cjs` describes the tools that the AI gets.
4. **The steps are done.** `controller.cjs` runs the tools and asks for approval, `risk.cjs` says what needs one, and `desktop-plan.cjs` finds the controls and uses them. `scene.cjs` tells what has changed.
5. **Windows does it.** `native.cjs` sends one line of JSON to the helper `WormDiveNative.exe`, which is made from `native`.

## Where things are

Most files begin with a comment that says what they are for.

| Part | Files in `src` |
| --- | --- |
| Start, windows, settings | `early`, `main`, `preload`, `ui-feed`, and the pages in `ui` |
| Tasks and tools | `controller`, `desktop-plan`, `protocol`, `more-tools`, `tool-habits`, `tidy-input`, `side-tasks`, `behind`, `take-back`, `ahead`, `commands`, `one-ok` |
| Finding and checking controls | `app-map`, `scene`, `other-ways`, `icons`, `icon-sense`, `picture-words`, `match`, `look-over`, `screen-maps`, `screen-ways` |
| Connecting an AI | `providers`, `provider-router`, `answer-stream`, `ai-clients`, `ai-acp`, `ai-ready`, `ai-setup`, `accounts`, `local-servers`, `local-model`, `model-guide`, `sight` |
| Requests without an AI | `local-commands`, `everyday`, `meaning`, `when`, `files`, `file-work` |
| The PC | `pc` and `pc-words`, with a pair for each subject, such as `network` and `network-words` or `programs` and `program-words`. Also `installed`, `printers`, `displays`, `mixer`, `power`, `startup`, `openers`, `disk-use`, `pc-health` |
| Voice | `voice-input`, `voice-worker`, `voice-watch`, `turn-end`, `echo`, `wake-phrase`, `aside`, `reply-voice`, `pronounce`, `live`, `live-talk` |
| Learning and memory | `memory`, `chat-memory`, `recipes`, `skills`, `showing`, `watch-me`, `lessons`, `did-it-help`, `dictionary`, `personality`, `history`, `goals`, `goal-sense` |
| Watching and reminding | `watcher`, `events`, `reminders`, `downloads`, `offers` |
| Meetings and sound | `meeting`, `meeting-listener`, `speakers`, `talking`, `hearing`, `recorder`, `moments`, `translate` |
| Drawing and pictures | `drawing`, `shapes`, `own-tools`, `picture-fix`, `make-picture` |
| Games | `playing`, `play-plan`, `play-keys`, `play-loot`, `play-places`, `name-tags`, `play-words`, `still-playing`, `game-notes`, `screen-keys`, `play-learning`, `improve`, `action-steps`, `game-words`, `amounts`, `amount-words`, `game-setups`, `restarts`, `trainer`, `games`, `objects` |
| Shared visual timing | `perception`, `controller`, `native/Screen.cs`, `native/FramePace.cs` |
| Connections and plugins | `connections`, the `connect-` files, `browser-link`, `web-pages`, `bridge`, `mcp`, `plugins`, `plugin-store`, `macros` |

| Other folder | What is in it |
| --- | --- |
| `native` | The Windows helper in C# 5: input, screen pictures, controls, and Windows itself. [PORTING.md](native/PORTING.md) describes its messages |
| `extension` | The browser extension |
| `plugins` | Plugins to download, and [the guide to write one](plugins/README.md) |
| `games` | [Trained games](games/README.md) to download |
| `training` | Example requests from which WormDive learns what people mean. [icons](training/icons/README.md) trains the icon recognizer |
| `test` | The tests, with made-up windows and worlds in `fixtures` |
| `benchmark` | Scripts that measure WormDive from outside. [benchmark.md](benchmark.md) explains them |
| `scripts` | Builds and downloads |

## Rules for the code

- **General, never for one case.** No code that knows one app, one website, one game, or one PC by name. Find out at run time what is there. A fault in one app is a sign of a general fault.
- **Any wording.** A new request has to work in many words, also in ones you did not think of. Add varied examples to `training/requests.json`, and others to `test/fixtures/wordings.json` that are only used to test.
- **The PC before the AI.** What the PC can do alone costs no call. What goes to the AI with every request stays short. `test/speed.test.cjs` is the speed guard: it fails when requests get heavier, when the AI can reuse less of what it has read, or when a tool gets out of reach. Add everyday requests of other kinds to it.
- **Done means seen.** A step says what really happened. Look at the result on this PC, without a call to the AI, and only wait longer when nothing seems to have changed. Say nothing when it cannot be told. `test/proof.test.cjs` has right and wrong results for each kind of step.
- **A mistake is made once.** What failed and what worked instead is worked out from the steps after the task (`src/setbacks.cjs`), without a call to the AI. A step that fails says why in its error, because that is what is learned from. Never keep what the user dictated.
- **There is a way back.** A step that changes something notes how to undo it (`src/take-back.cjs`), from the state before it. Something newer of the user is never undone. What has no way back says so in its question.
- **The user stays in control.** Never send, buy, delete, publish, or change an account without the approval that is set. Stop when the user takes the mouse. Never act in another window than the one that was meant.
- **Private stays private.** No key, password, message, or file content in logs, tests, or errors. Anything new that leaves the PC has to be off until the user turns it on, and has to be described under Privacy in [GUIDE.md](GUIDE.md).
- **Few dependencies.** Ask before you add one. Say what it is for and which license it has, and add it to [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
- **Say why, not what.** Comments are short, plain sentences about the reason. Texts for users are plain English without technical terms.
- **Describe it.** What users notice belongs in [GUIDE.md](GUIDE.md). WormDive answers questions about itself from there.

## Local perception and learning

Three different clocks matter. The preview follows the screen and backs off when it is still or expensive to read. A task that asks for a look needs a fresh capture from its own session, regardless of the preview's rate. A local learned player samples at the rate its model was trained for; unchanged GPU frames do not need to be copied or averaged again, and a missed deadline does not cause a burst of input. The preview yields while a session reserves time for real-time work. The training worker also yields based on the native player's observed deadline misses and time spent per decision, not the name of a game.

Do not use a preview frame as an action's fresh observation, or change the model's decision rate merely because the display refresh rate changes. Keeping a model's validated timing is part of keeping its behavior. Only selected pictures and short sequences go to the chosen AI through the existing observation path. Pictures retained for a running game belong to that run, are limited in size and number, and are not saved by this path.

Learned app-tool hints require clear intent and independently observed use across apps. Game tuning hints require matching mechanics and experience from distinct games, and are tried against the existing baseline rather than immediately accepted. Application-specific controls, inputs, and permissions do not transfer. Keep saved models and previous local learning readable across changes. A validation round does not update the learned policy; random baseline play can deliberately collect warm-up experience.

Compare ways to play only in the same unit and over whole rounds. What is learned beside a game needs a limit on its cost and a point at which it gives up. Comparisons are saved, because many plays last one round. A change from outside `improve.cjs` applies at once, but has to prove itself like any other.

A recording is a **.play** file that describes itself: its grid, its keys, and the words that were read. `games.cjs` also reads the two older formats. A file that it does not understand is put aside and never written over. Keys and moves of a saved game are only added at the end of their lists, because recordings and nets name them by their place. A net goes on with a longer list through `refitState` and never with another one. A game with keys alone is still saved as version 1, so older versions of WormDive can read it.

The mouse is recorded and played by `native/PlayMouse.cs` and `native/Play.cs` by one rule: a free cursor moves in pixels, and one that the game hides or holds moves in counts of the mouse. A movement that nobody could measure is unknown and not zero. `test/play-mouse.test.cjs` runs this in a made-up Windows. `test/play-mouse-desktop.test.cjs` uses the real mouse and keyboard, so it only runs with `WORMDIVE_DESKTOP_TESTS=1`.

## Test it

~~~powershell
npm test
node --test test/scene.test.cjs
~~~

The first line runs everything, the second only one file. The tests use made-up windows, companies, and devices. They cost nothing and do not use your mouse. Without the voice and word models, the tests that need them are skipped.

A fix needs a test that fails without it. A new feature needs tests for what it does, for what it must not do, and for other wordings.

To try the real app with the real mouse and keyboard:

~~~powershell
npm run verify:desktop -- --settings-only
~~~

Leave the PC alone while it runs. It starts a separate test profile, opens new windows of real apps, such as Notepad with its own temporary file, and leaves the windows you have open alone. It uses stand-in AI servers and costs nothing. Without an option it runs the basic checks: accounts, desktop control, games, and the bar. `--settings-only` is the shortest. Most other parts run only with an option of their own: `--first-use`, `--general`, `--games`, `--early`, `--follow-up`, `--hands-free`, `--voice-task`, `--voice-only`, `--talk-over`, `--again`, `--corrections`, `--local-tools`, `--meeting`, `--voice`, `--messages`, `--drawing`, `--everyday`, or `--recipes`. Add `--packaged` to test the built app. `WORMDIVE_QA_PACKAGE` can name another `WormDive.exe`.

## Build it

`npm run package` builds the app into `dist/win-unpacked`. You may share a changed copy under the same [license](LICENSE), but not under the WormDive name or logo.
