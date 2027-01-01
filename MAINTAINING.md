# Maintaining WormDive

How a change gets from an idea into WormDive, and what maintainers do. [REVIEWING.md](REVIEWING.md) has the rules for decisions.

## The loop

| Step | What happens by itself | Who decides |
| --- | --- | --- |
| 1. Somebody reports a fault or has an idea | A form asks for what we need. The issue gets `needs decision` | |
| 2. It is approved or declined | `approved` offers it to everybody. `declined` closes it | A maintainer, or their AI |
| 3. Somebody writes `/take` | It is theirs. Nobody holds more than two. Without news for three weeks it is free again | |
| 4. They send a pull request | The tests run on a clean Windows. The CLA is checked. Risky files get `sensitive` | |
| 5. It is reviewed | `waiting for author` is taken off when they answer, and closes the pull request after three weeks without one | A maintainer or their AI. `sensitive`: a maintainer in person |
| 6. It is merged | The issue closes | The same |
| 7. A release is built | It is tested, built, and made a draft with notes | A maintainer starts and publishes it |

The parts are in `.github`: `loop.cjs` for the issues, `cla.cjs` for the signatures, and the files in `workflows`. Who has signed is written down in the issue **CLA signatures**. Do not delete it. When CLA.md changes so that everybody has to sign again, raise `VERSION` in `cla.cjs`.

## Settings on GitHub

These keep the project safe, so they have to stay on:

- **Settings > Rules:** `main` cannot be deleted or overwritten. Every change needs a pull request, one approval of a code owner, and the checks **Tests** and **CLA**. A new push takes the approval away. Only owners of the organization can go around this.
- **Settings > Actions > General:** workflows of everybody from outside wait for approval before they run. Look at changes in `.github`, `scripts`, `package.json`, and `test` before you allow it. The token of workflows can only read, unless a workflow asks for more.
- **Settings > General:** only **Squash and merge**. Branches are deleted after the merge.
- **Settings > Security:** private reports of security problems, warnings about packages, and the search for keys, also before a push.

Give people the **Triage** role first. They can sort issues, but cannot merge. Write access is for people who have shown over several changes that they can be trusted. Every owner uses two-factor sign-in.

GitHub can add lines with co-authors to the text of a merge. Take out those that name no person.

## A release

1. Raise **version** in package.json and package-lock.json, for example to 0.2.0, and merge that.
2. Under **Actions**, open **Build a release** and choose **Run workflow**. It takes a while and makes a draft.
3. Download the .zip from the draft, and try it on a real PC.
4. Put the notes into plain words: what is new, what was fixed, and what was not tried much yet.
5. Publish it. Every WormDive then offers it, so there is no way back except a newer version.

To build one on your own PC, run `npm run release` and attach `dist/WormDive-0.2.0-win.zip` to a release with the tag **v0.2.0**.
