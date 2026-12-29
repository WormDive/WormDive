# Bringing WormDive to Mac and Linux

WormDive runs on Windows only. This is the list of what another system needs. Nothing here is started yet.

The app in `src` talks to one helper program per system. On Windows that is `WormDiveNative.exe`, made from this folder. It reads one JSON message per line and answers the same way, so a helper for another system can be written in any language as long as it knows the same messages. `Desktop.cs` shows what each one takes and gives back.

## What the helper has to do

| Work | Messages | Mac | Linux |
| --- | --- | --- | --- |
| See the screen | capture, shot (saves the screen, a window, or all screens as a PNG file), calm (waits until the window in front has answered and stands still), burst, look, seek, glance, colors, swatches, displays, unpainted | ScreenCaptureKit | X11: XShm. Wayland: the ScreenCast portal with PipeWire |
| Mouse and keyboard | action, react, play | CGEvent | X11: XTEST. Wayland: the RemoteDesktop portal, or uinput |
| Notice the user's own input, and shortcuts | idle, bind, foreground | An event tap | X11: XInput2. Wayland: the GlobalShortcuts portal. Input in other apps is not visible there |
| Read controls | controls, caret, elementAt, focused, written, selected, locate, setValue | The accessibility API (AXUIElement) | AT-SPI |
| Windows | state, window, activate, findWindows, checkWindow, allowForeground | The accessibility API and NSWorkspace | X11: EWMH. Wayland: differs by desktop, and some allow none of it |
| Apps and files | apps, launch, handlers, browsers, reveal, findFiles | Launch Services and Spotlight | .desktop files, xdg-mime, and the search of the desktop |
| Sound | talking, soundState, volume, outputs, output | Core Audio | PipeWire or PulseAudio |
| The PC itself | machine: lock, sleep, signout, empty, battery, theme, brightness | IOKit and system events | logind, UPower, and the settings of the desktop |
| Games | glance (the game as a small gray grid, and which of the named keys are held), play (a tiny net plays by itself), playCheck (what the net answers, to compare with `src/tiny-net.cjs`) | As above. `Play.cs` is plain arithmetic apart from looking and pressing | As above. Held keys cannot be read in other apps on Wayland |
| The rest | letters (outlines of a font), copied, cursor | Core Text, NSPasteboard | FreeType with fontconfig, the clipboard of X11 or Wayland |

When a helper stops by itself, WormDive starts it again with `again` as its second argument. It then lets go of keys and buttons that are still down.

The two rules that keep the user safe belong in every helper: it stops at once when the user moves the mouse or types, and it never acts in a window other than the one it was told about.

## What has to change in `src`

- `main.cjs` names the helper `WormDiveNative.exe` and calls `user32.dll` directly. `bridge.cjs` keeps its files in `LOCALAPPDATA`.
- `ai-clients.cjs` looks for Codex, Claude Code, and OpenCode in Windows folders, and opens their sign-in with `cmd.exe`.
- `browsers.cjs` and `desktop-plan.cjs` expect programs that end in `.exe`, and Explorer as the app for files.
- `pc.cjs` and `sound-access.cjs` open pages of Windows Settings and read the registry.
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
