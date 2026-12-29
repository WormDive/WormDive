# Macros

This plugin turns on macros in WormDive. It is also an example you can copy: it has no program code, only a `plugin.json` and one text file.

```text
macros/
  plugin.json               what the plugin is and what it adds
  README.md                 this page
  skills/writing-steps.md   advice the AI can read
```

What each field in `plugin.json` does here:

- `id` is the plugin's permanent name. It is the same as the folder name.
- `name`, `version`, and `description` are what people see in WormDive.
- `authors` are the people who made it, with their GitHub names. Put your own name there.
- `features` turns on parts of WormDive itself. `"macros"` is the ability to save, repeat, and schedule tasks. Without a plugin that asks for it, that part stays off.
- `macros` are ready-made tasks. `steps` are plain requests, carried out from first to last. These have no `schedule`, so they run only when someone starts them. Each could also have `"repeat": 3`, or a schedule such as `{ "every": 30 }` for every 30 minutes or `{ "at": "09:00", "days": [1, 2, 3, 4, 5] }` for weekdays at nine.
- `skills` are advice for the AI. It always sees the `name` and `description`, and reads the `file` when they fit the task.

To make your own version, copy this folder, give the folder and the `id` a new name, and change what you like. The guide in the folder above this one explains every field and limit.
