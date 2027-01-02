# Bringing WormDive to Mac and Linux

WormDive runs on Windows only. This is the list of what another system needs. Nothing here is started yet.

The app in `src` talks to one helper program per system. On Windows that is `WormDiveNative.exe`, made from this folder. It reads one JSON message per line and answers the same way, so a helper for another system can be written in any language as long as it knows the same messages. `Desktop.cs` shows what each one takes and gives back.

## What the helper has to do

| Work | Messages | Mac | Linux |
| --- | --- | --- | --- |
| See the screen | capture (also tells that nothing has changed since the last picture), shot (saves the screen, a window, or all screens as a PNG file), calm (waits until the window in front has answered and stands still, or until it shows something new), ready (waits until something that takes long, such as a page, has loaded), burst, look, seek, glance, colors, swatches, displays, unpainted | ScreenCaptureKit | X11: XShm. Wayland: the ScreenCast portal with PipeWire |
| Watch one window | peek (its title and its text), view (its picture and the words in it, also behind other windows), viewEnd, keepAwake (covered apps go on drawing) | The accessibility API, ScreenCaptureKit for a single window, and the Vision framework for words | AT-SPI, and a text reader such as Tesseract. X11: XComposite. Wayland: the user has to pick the window in the ScreenCast portal |
| Notifications | notices (what is in the list of the system) | No public way to read those of other apps | The D-Bus interface org.freedesktop.Notifications, which only shows new ones |
| Mouse and keyboard | action, react, play | CGEvent | X11: XTEST. Wayland: the RemoteDesktop portal, or uinput |
| Notice the user's own input, and shortcuts | idle, bind, foreground, show (tells each click, key, and typing of the user with its control, see `Shown.cs`) | An event tap | X11: XInput2. Wayland: the GlobalShortcuts portal. Input in other apps is not visible there |
| Use a control without the mouse | operate (presses, switches, or chooses, where the app allows it, and tells whether it did), table (reads all rows of a table) | The accessibility API (AXUIElement) | AT-SPI |
| Read controls (`rest` holds those that are grayed out or have no name) | controls, caret, elementAt, focused, written, selected, locate, setValue | The accessibility API (AXUIElement) | AT-SPI |
| Windows | state, window, activate, findWindows, checkWindow, allowForeground | The accessibility API and NSWorkspace | X11: EWMH. Wayland: differs by desktop, and some allow none of it |
| Apps and files | apps, launch, handlers, browsers, reveal, findFiles | Launch Services and Spotlight | .desktop files, xdg-mime, and the search of the desktop |
| Sound | talking, soundState, volume, outputs, output | Core Audio | PipeWire or PulseAudio |
| Printers | machine: printers, default printer, cancel prints, printable, print, printing | CUPS | CUPS |
| How the PC is | about: graphics card, version and updates, disks, temperatures, battery wear; --space adds up a drive | IOKit, system_profiler, and statfs | sysfs, smartctl, and the package manager |
| The PC itself | machine: busy (what uses the processor and memory), line (checks the internet connection), lock, sleep, signout, empty, battery, theme, brightness, programs, endProgram, frozen and end (apps that do not answer), priority, taskbar, services, startup, opener and registered (which app opens what), installed, uninstall and uninstalled, network and wireless (the address of the PC, and Wi-Fi), power, and mixer and inputs for the sound of single apps and the microphones | IOKit and system events | logind, UPower, and the settings of the desktop |
| Games | glance (the game as a small gray grid, which of the named keys are held, and what the mouse did), play (a tiny net plays by itself, with keys and the mouse), playCheck (what the net answers, to compare with `src/tiny-net.cjs`), see (a small picture for recognizing objects), seen (where they are, for the rules of react), playFor (plays by a goal: targets, what to avoid, the own figure, and keys), tune, playing, tellPlay, playStyle, playGain, playShots (each shot and whether it hit), rehearse (other ways to aim, tried on recorded movement), playNow, moments, samePlace, quit (new rules, state, what the words on the screen say, such as a replay, so that the hands rest, changes to how it plays, such as its style, targets, health bar, and time, where a round of the tiny net is and whether it ends, small pictures of the last seconds, whether a place still looks the same, and the end of a react that runs beside other requests) | As above. `Play.cs` and `PlayMouse.cs` are plain arithmetic apart from looking, pressing, and the raw counts of the mouse. `Pilot.cs` and `Referee.cs` are plain arithmetic | As above. Held keys cannot be read in other apps on Wayland |
| Between two looks | noticed (changes and short messages of the window in front since a time), track (where a thing of an earlier picture is now) | AXObserver | AT-SPI events |
| Windows behind | operate and setValue with beside, launchBehind (starts an app without taking the front), places (reads and gives back the exact place of windows) | Accessibility | AT-SPI, and the window manager |
| The rest | letters (outlines of a font), copied, cursor | Core Text, NSPasteboard | FreeType with fontconfig, the clipboard of X11 or Wayland |

### Messages that look and watch

Windows are named by their number, as text. Places are in pixels of the screen, and pictures are in base64. `Screen.cs`, `Watch.cs`, `Eyes.cs`, `Objects.cs`, `Awake.cs`, `Game.cs`, and `Skills.cs` have the code. `Pilot.cs`, `Tactics.cs`, `Actions.cs`, and `Kit.cs` (when each ability of a game is used) only calculate, so they can be taken over as they are.

| Message | Takes | Gives | On another system |
| --- | --- | --- | --- |
| capture | display, maxWidth, pixels (the most the picture may have), known (the stamp of the picture that the app already has, optional) | width, height, foreground (the window in front), active (its display), bounds, stamp, and data as a JPEG. data is null when the picture with the stamp known is still right. foregroundChanged is true if the window changed during the capture | The stamp can be any text that changes with the picture. A helper that never leaves out data works too, only slower. A look that changed focus is not used for input |
| calm | limit and quiet in milliseconds. again: the wait for this input was already done once, so only the rest of the quiet time is left. change: wait for anything new since the last call with change, not for the answer to an input. For both it only counts whether they are there | calm (it stood still for the quiet time before the limit), changed (something moved), waited | Needs quick pictures of the window in front, one from right before each input, and a way to ask an app whether it is still busy |
| peek | window (without it the one in front, or the last one before WormDive), text (whether to read what is in it) | window, process, title, app, full (the name a browser gives its window, which tells whether it is private), stuck (the app does not answer), page (the text is that of a page), web (made from Chromium), text. Or only gone, or own for a window of WormDive | Without full, the app takes every window of a Chromium browser for a private one and does not watch it |
| view | window, or picture with a name for what it shows. read: "all" (every way of reading), any other text (cheaper, with a part of them in turn), or null. area: a part of the window as shares from 0 to 1. places: true for the places of the words. keep: a name under which a small copy is kept, the last nine for each. send: "one" for the picture, "kept" for the kept ones side by side with numbers | process, covered (nothing of it can be seen), black (only one color), stuck, sign, text, ocr (false when no words can be read here), image as a JPEG. With places: inside (the inside of the window) and words (each line with text, times, its place, and its single words). Or only gone, own, or minimized | sign is a gray picture of 32 by 18 points, one byte each, that tells whether something moved. Nothing of other windows may get into the picture |
| machine with act display | order: read, mode (display, width, height, hertz, turned), main (display), only (targets), extend, duplicate, inside, outside, keep, or back (before from read). seconds: how long a change holds without keep | read: displays (each with id, target, primary, bounds, hertz, rate, turned in quarters, inside for a built-in one, own resolution, hdr, modes), connected, before. The others: whether it was done | The helper itself takes a change back when nobody says keep in time, and when it ends |
| icons | window, boxes, colors | items: the points of small areas of that window (boxes), of everything in it that could be an icon (no boxes), or its small areas of one color with that color (colors) | Used to recognize icons |
| tip | | The text of the tip that shows near the pointer, or null | Used once for an icon that nobody knows |
| windowPicture | window | picture: the inside of that window as a JPEG, without other windows that lie over it, or null when it cannot be seen | Used to mark objects in a game |
| viewEnd | keep | true. The kept pictures are gone | Kept pictures also have to go when nobody asked for them for three minutes |
| notices | nothing | allowed, and items with id, app, and text | An id has to stay the same as long as the notification is there. Without access, allowed is false, and the app tells the user |
| keepAwake | on | whether it is on | On Windows, Chromium goes on drawing covered windows while the taskbar shows previews, and the helper has a tiny hidden window that passes for one. Another system needs its own way, or the setting for it has to be hidden. It has to end by itself when it was not asked for again within 30 seconds, and when the helper ends |
| see | display, foreground, generation, area, width, height | data (blue, green, and red of each point, one byte each), at (when it was taken), area (the part that lies on the display) | Has to be fast. It fails when the task was stopped or another window is in front |
| glance | display, foreground, generation, area, columns, rows. keys: the keys to watch. clicks: whether to tell where a click was. mouseCapture: whether to follow the mouse. recordInjected: whether WormDive's own input counts too | grid (one gray byte for each cell), foreground, at, held, click, and mouse with dx, dy, buttons, x and y (the cell of a cursor that can be seen, otherwise -1), and raw. held, click, and mouse are null when another window is or comes in front | dx and dy are what happened since the last look: pixels for a free cursor, and counts of the mouse for one that the game hides, holds, or puts back. They are null when nobody can tell, as in the first look, after a gap, or without raw counts (raw is false). Never give 0 then. Listen to the mouse only while looks follow each other |
| play | display, bounds, foreground, generation, protectedWindows, area, columns, rows, frames, rate, duration, base, net, over, explore, hold, record, and moves: each one a list of keys, or keys, dx, dy, and buttons | ended (time, over, read, window, or stopped), reason, ticks, late, seconds, grids, and moves | dx and dy mean the same as in glance. A move goes in even parts until the next decision, and at once when a button goes down after it. Whatever ends a round lets go of every button and then every key, also when the app ends |
| walk | generation, foreground, display, bounds, protectedWindows, picture, how (camera or keys), keys (left, right, up, down, jump), view (from before, optional), and steps: each with toX and toY or turn, go, jump, press, ms, until | ended (done, stuck, time, or why), steps (done, stuck, lost, freed, ms), moved, view | A short route without a look of the AI in between. Every ending lets go of every key. It ends when the user takes the mouse, because the rest of the way then begins at another place. playing, moments, tellPlay, and quit work meanwhile |
| playFor, the part for abilities | abilities: buttons (a list of keys each) and list (name, steps of flags and milliseconds, when: close, far, danger, hurt, or often, every: its waiting time in milliseconds or 0, reach in sizes of a figure or null). gauges: places with better. kit: what was learned in an earlier play. moving: what moves is the target, and what follows the keys is the own figure, as far as the request names none. playStyle takes abilities, gauges, and moving too | in its state: abilities (name, used, gained), ownHurtPercent, closeTargets, struck, and fixedTarget. learned.kit comes back as kit | `Kit.cs` decides, and `Skills.cs` presses. Whatever ends, pauses, or changes a play lets go of every key of an ability |
| seen | at from see, and things with name, x, y, left, top, right, bottom | true | react uses them for a second and a half, and only if the picture is newer than its last input |

An app can take many seconds to describe its controls. controls gives such a window up after 2.5 seconds and answers with empty lists and slow: true, at once, for the next half minute or longer.

arm has no id and gets no answer. It gives or takes away control of the mouse and keyboard, and its generation number has to fit that of each input, so that nothing old is carried out after a stop.

capture, calm, peek, view, viewEnd, notices, see, and seen run beside other messages, so that a slow look does not hold up an input.

When a helper stops by itself, WormDive starts it again with `again` as its second argument. It then lets go of keys and buttons that are still down.

The two rules that keep the user safe belong in every helper: it stops at once when the user moves the mouse or types, and it never acts in a window other than the one it was told about.

## What has to change in `src`

- `main.cjs` names the helper `WormDiveNative.exe` and calls `user32.dll` directly. `bridge.cjs` keeps its files in `LOCALAPPDATA`.
- `ai-clients.cjs` looks for Codex, Claude Code, and OpenCode in Windows folders, and opens their sign-in with `cmd.exe`.
- `browsers.cjs` and `desktop-plan.cjs` expect programs that end in `.exe`, and Explorer as the app for files.
- `pc.cjs` and `sound-access.cjs` open pages of Windows Settings. `sound-access.cjs`, `commands.cjs`, and `browser-link.cjs` use the registry, the last one to register the browser extension.
- `watcher.cjs` names pages of Windows Settings in what it tells the user, and knows browsers by the names of their Windows programs.
- `installed.cjs` finds newer versions and new apps with winget, and opens pages of the Microsoft Store.
- `file-work.cjs` and `updater.cjs` use PowerShell and the `tar.exe` of Windows.
- Keys carry their Windows names, such as `ControlKey`. On a Mac most shortcuts use Command, so the helper or one table has to translate them.
- What the AI is told about the PC says Windows, for example in `protocol.cjs`.
- `package.json` builds for Windows only, and `extraResources` ships the Windows helper.

## What the system does not allow

- **Mac:** the user has to turn on Screen Recording, Accessibility, and Input Monitoring for WormDive. The app has to be signed and checked by Apple, or people get a warning.
- **Linux:** X11 allows everything above. Wayland asks the user before an app sees the screen or sends input, and keeps windows and input of other apps private. Start with X11, then GNOME and KDE on Wayland.

## A sensible order

1. Move the Windows names in `src` behind one file for each system. This changes nothing on Windows and can be checked there.
2. Mac helper: displays, capture, state, and action. With these the AI can already work by looking.
3. Mac helper: controls, apps, and windows. With these, plans and requests without AI work.
4. The rest of the messages, then Linux in the same order.
