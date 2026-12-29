# Dictionary

This plugin teaches WormDive slang and other everyday ways to say things, such as "fire up Chrome", "yeet this tab", or "grab a screenshot". Requests like these then run at once on this PC, without the AI.

- Slang only counts when the result is something WormDive can do by itself. Everything else goes to the AI exactly as you said it.
- Words you type, send, or search for are never changed.
- Add your own words under **Settings**, then **Plugins**, or say it: "When I say lab, I mean Visual Studio Code." A word can also stand for a whole request, such as "lights out" for "lock the PC".
- Your own words are in `words.json` in the WormDive data folder. They stay when you turn the plugin off, but are not used.

To add to the shared list, edit `words` in `plugin.json`. A `*` stands for a few words, as in `"fire up *"`. The test `dictionary` checks that every entry leads to something WormDive can do.
