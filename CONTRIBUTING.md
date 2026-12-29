# Contributing to WormDive

Help making WormDive faster, smarter, and more capable is welcome.

**Core maintainers:** [ro0ti](https://github.com/ro0ti), [NeuralBinary](https://github.com/NeuralBinary), [Deadshot420710](https://github.com/Deadshot420710)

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

## Sending a pull request

1. Fork the repository and make a branch for your change.
2. Make sure you may submit the work. If your employer could own it, get their written permission first.
3. Run `npm test`. If you changed how WormDive uses the desktop, also run `npm run verify:desktop`.
4. Open a pull request that says what the change solves and how you tested it. Name any code that came from elsewhere, and any substantial part made with an AI tool.
5. Sign the CLA when the check on your pull request asks for it. Nothing is merged before that.
6. For a plugin or a trained game, name yourself in its `authors`. WormDive shows it next to the version.
7. After the merge, a maintainer adds a Qualifying Contribution to [APPROVED_CONTRIBUTORS.md](APPROVED_CONTRIBUTORS.md).

Report security problems privately through **Security > Report a vulnerability** on GitHub, not in a public issue.
