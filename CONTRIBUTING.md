# Contributing to WormDive

Help making WormDive faster, smarter, and more capable is welcome. This page says what fits and how a change gets in.

**Core maintainers:** [ro0ti](https://github.com/ro0ti), [NeuralBinary](https://github.com/NeuralBinary), [Deadshot420710](https://github.com/Deadshot420710)

## Ways to help

- **Report a bug.** Say what you asked for, what happened, and what should have happened. That is worth a lot, also without code.
- **Suggest an idea.** Tell us which problem it solves for you.
- **Fix or build something.** Issues marked **help wanted** are ready to be taken. **good first issue** marks the small ones.
- **Write a plugin.** That needs no permission from us. See [plugins/README.md](plugins/README.md).

Report security problems only in private, as [SECURITY.md](SECURITY.md) says.

## What gets merged

WormDive controls real computers, so a change has to earn its place. We merge a change that:

- solves a real problem that somebody has, and shows it
- works in general, and not only for one app, game, website, or PC
- does one thing and leaves the rest as it is
- has a test that fails without it
- keeps the user in control and their data private
- is understood by the person who sends it

We close these, usually without a long discussion:

- large rewrites, new frameworks, or style changes that nobody asked for
- many unrelated changes in one pull request
- generated code that its sender has not read, run, and cannot explain
- anything that weakens approvals, hides what WormDive does, or sends data somewhere new without the user's choice
- typo fixes in bulk, and dependency updates without a reason

A closed pull request is no judgment about you. You may always share your own changed copy under the [license](LICENSE), without the WormDive name or logo.

## How a change gets in

1. **Talk first.** For anything larger than a small fix, open an issue. A maintainer marks it **approved** or says why not. This protects you from work that cannot be merged. To do an approved one, write a comment with only `/take`, and `/drop` to give it back. Without news for three weeks it becomes free again.
2. **Make sure you may submit the work.** If your employer could own it, get their written permission first.
3. **Fork the repository and make a branch.** [DEVELOPING.md](DEVELOPING.md) explains how to run WormDive, where things are, and the rules for the code.
4. **Keep it small.** A few hundred changed lines can be reviewed well. Split larger work and say what comes next.
5. **Test it.** Run `npm test`. If you changed how WormDive uses the desktop, also run `npm run verify:desktop`, and try it in real apps.
6. **Open a pull request** and fill in the form. Name any code that came from elsewhere, and any substantial part made with an AI tool.
7. **Sign the [CLA](CLA.md)** once, with the comment that the **CLA** check asks for. Nothing is merged before that. If you are under 18, a parent or guardian also has to agree in writing.
8. **Answer the review.** Maintainers decide by the rules in [REVIEWING.md](REVIEWING.md), often with the help of an AI, and a person decides about everything sensitive. After three weeks without an answer, the pull request is closed. Write a comment when you have time again, and a maintainer opens it. To answer, push a change or write a normal comment in the pull request.

For a plugin or a trained game, name yourself in its `authors`. WormDive shows it next to the version.

After the merge, a maintainer adds a Qualifying Contribution to [APPROVED_CONTRIBUTORS.md](APPROVED_CONTRIBUTORS.md).

## What you get

WormDive is free for personal and educational use. Anyone, including a business, may also try it out, test it, and change its code. Using it for real work in a business or any other organization needs a paid commercial license, unless you contribute.

Sign the [CLA](CLA.md) and have a Qualifying Contribution merged, and you may use WormDive commercially for 12 months. This covers projects that you alone own and one small business of which you own at least half and which you run, together with 10 or fewer people and under US$1,000,000 a year in revenue. Each new Qualifying Contribution starts the 12 months again.

Only a person can get this, not a company. It does not cover your employer, work for clients, or reselling. [CLA.md](CLA.md) has the exact terms and decides if this summary differs.

The source is public, but WormDive is not open source yet. Each version becomes available under the Apache License 2.0 four years after its release.

### What qualifies

A substantial improvement to the code that a core maintainer merges, such as:

- fixing a confirmed bug or a performance problem
- a working, documented plugin that ships with WormDive
- meaningful tests, or better security or compatibility

Plugins that you publish yourself stay yours and need no CLA. Running WormDive with them still follows the WormDive license.

Typo fixes, formatting, dependency updates, and documentation-only changes are appreciated but do not qualify. Neither does fixing a problem you caused. If you are unsure, ask in an issue before you start.

## How we treat each other

Be friendly and talk about the work, not the person. Insults, harassment, spam, and publishing private details of others are not accepted. Maintainers may remove such posts and block whoever wrote them. If something happens to you here, tell a core maintainer.
