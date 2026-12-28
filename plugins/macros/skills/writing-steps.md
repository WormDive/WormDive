# Writing macro steps

A macro is a list of steps. WormDive carries out each step as its own request, and nobody may be watching when it runs.

- Make each step stand alone. Name the app, page, or file every time. Do not write "it" or "that window" about something in an earlier step.
- Give each step one result that can be seen, such as "Open Notepad with a new, empty document". Two or three small actions that belong together can share a step.
- Name buttons and fields by the words on the screen, not by their position.
- Say what must not happen when it matters: "Do not close anything."
- Say what to do when something is missing: "If there is no new mail, stop and say so."
- Describe days in relative words, such as "today" or "the last 7 days", so that the macro still works next month.
- Never put passwords, card numbers, or codes in a step.
- A step that sends, buys, or deletes will still ask the user first, so it is a poor choice for a scheduled macro.

Weak: "Do the usual with the report."

Better: "Open the newest file in my downloads folder whose name contains report. Do not change it."
