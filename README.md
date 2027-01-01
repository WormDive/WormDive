# WormDive

![WormDive](assets/wormdive.png)

WormDive lets an AI see and control a Windows PC. Ask by voice or text, in your own words. It opens apps, clicks, types, draws, finds files, searches the web, and tells you when it is done.

**[Download](https://github.com/WormDive/WormDive/releases/latest)** · **[Guides](https://wormdive.github.io/docs/)** · **[Everything it can do](GUIDE.md)** · **[Contribute](CONTRIBUTING.md)**

## What it does

- **Works in the apps you have.** It finds buttons by what they are called, what they mean, or how they look, so nothing is set up per app. It checks its clicks and learns from your corrections.
- **Does everyday things without an AI.** Apps, windows, sound, displays, Wi-Fi, printers, timers, files, and questions about your PC run on the PC itself. They are quick and cost nothing.
- **Uses the AI you choose.** A ChatGPT or Claude plan, an API key of OpenAI, Claude, Google, Grok, DeepSeek, Meta, or Nous Portal, OpenCode, or a model on your own PC.
- **Listens and talks.** Hands-free, push to talk, and a natural reply voice. Speech becomes text on your PC.
- **Learns tasks.** Say “watch me”, do something once, and it can do it again with other words.
- **Waits for you.** “Tell me when my download is done.”
- **Plays games.** Your AI says what to go for. The PC reacts by itself and gets better with each round.
- **Leaves you in control.** It waits while you use the mouse or keyboard, and asks before it sends, buys, or deletes something unless you turn that off.

Some parts are new and have been used little so far. The [release notes](https://github.com/WormDive/WormDive/releases) say which.

## Start

1. Download the .zip from [Releases](https://github.com/WormDive/WormDive/releases/latest) and extract all of it to a folder of your own, such as Documents.
2. Run **WormDive.exe**. WormDive is not code-signed yet, so Windows may show “Windows protected your PC”. If you downloaded it from the Releases page of this repository, choose **More info > Run anyway**.
3. Open the window with the gear, and connect an AI under **AI**. **Set it up step by step** leads you through it.
4. Click the microphone and say “WormDive, open Notepad”, or type in the bar.

It needs Windows 10 or 11 with a 64-bit processor, and it understands English best. There is no version for Mac or Linux yet.

## Help to make it better

Bug reports, ideas, and code are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). It says what fits, how a change gets in, and what you get for it.

| File | What is in it |
| --- | --- |
| [GUIDE.md](GUIDE.md) | Everything WormDive can do, its privacy, and its limits |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to help, from the first idea to the merge |
| [DEVELOPING.md](DEVELOPING.md) | How to run it from source, where things are, and how to test |
| [plugins/README.md](plugins/README.md) | How to write a plugin, also without code |
| [native/PORTING.md](native/PORTING.md) | What Mac and Linux need |
| [SECURITY.md](SECURITY.md) | How to report a security problem in private |
| [REVIEWING.md](REVIEWING.md), [MAINTAINING.md](MAINTAINING.md) | How changes are judged, and how the project is run |

## License

WormDive is free for personal and educational use, and anyone may try it out, test it, and change its code. Using it for real work in a business or any other organization needs a commercial license. People who contribute can use it in their own small business for 12 months. Each version becomes available under the Apache License 2.0 four years after it is published.

- [LICENSE](LICENSE): Business Source License 1.1, which decides if this summary differs
- [CONTRIBUTING.md](CONTRIBUTING.md) and [CLA.md](CLA.md): how to contribute and what you get for it
- [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md): the work of others that WormDive uses

You may share changed copies under the same license, but not under the WormDive name or logo.

WormDive acts on a real computer and an AI can make mistakes. As far as the law allows, it comes without warranty, and its makers are not liable for damage from using it.
