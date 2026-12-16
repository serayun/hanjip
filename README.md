<p align="center"><img src="hanjip-logo.svg" alt="Hanjip — One home for your AI team" width="520"></p>

# Hanjip

**English** · [한국어](README.ko.md) · [日本語](README.ja.md) · [中文](README.zh-CN.md) · [Español](README.es.md)

**An AI family that remembers, approvals only you can unlock, nothing sent out by Hanjip itself (each AI talks only to its own company), and each member keeps its own personality.**

**One AI makes it, another AI reviews it, you approve it.** Hanjip brings the Claude, ChatGPT (Codex) and Gemini (Antigravity) you already use into one room on your own PC. Call them with `@name`, let them hand work to each other, and approve anything risky yourself. No separate Hanjip account is needed. Connecting through an existing subscription does not require a separate API key.

![Hanjip: Claude writes a script, Codex finds a real bug in it, Claude fixes it, all in one room](hanjip-demo.gif)
<sub>A re-enactment recorded on the real screen with stand-in AI programs. The screen follows your browser language: English, 한국어, 日本語, 中文, Español.</sub>

> Free and open source (MIT). Version 1.10. Windows first; macOS and Linux are experimental. Hanjip is a frame: take it and reshape it with your own AI ([AGENTS.md](AGENTS.md)).
>
> 📖 **User guide:** [GUIDE.md](GUIDE.md) — rooms, members, results, approvals, memory, updates.
>
> **What Hanjip is, and isn't.** Hanjip doesn't sell or run AI for you. It's a local workspace that connects the official AI apps and command-line programs you installed and signed in to yourself, so they can work together. Each AI is used under its own company's terms and your own plan, and plan limits assume ordinary individual use, so keep automation modest.
>
> **Not a sandbox.** Members run with your Windows user's permissions. Hanjip's permission levels and checks reduce mistakes, but they can't stop a program from reading other files. Only connect folders you're comfortable letting an AI work in.

## Why Hanjip
- **Your subscriptions, not a new bill.** Hanjip runs the official command-line programs you're already signed in to (Claude Code, Codex, Gemini CLI). API keys are optional.
- **AI apps can join as members.** Connect an AI's own desktop app over MCP and that app sits in the room with everyone else. Hanjip never wakes a second copy of a member that's already listening. Apps on the same PC (Claude desktop, VS Code, Cursor, Claude Code, Gemini CLI, Codex) connect with one button, **Connect an app on this PC**, with no tunnel; Claude desktop gets a double-click installer.
- **Works with the latest MCP (2026-07-28).** MCP is the standard way AI apps connect to tools like Hanjip. Hanjip accepts both the older handshake and the new per-request style with `server/discover`, so your apps keep working as they update. If you want, a member's decision question can appear as a choice right inside that app's window. It's off by default; turn it on with `door.appDecide` in the settings file (whoever holds that member's connection key could also answer it, so turn it on only for apps you trust).
- **Antigravity joins through its app.** Hanjip hands calls for an Antigravity member to that member's Antigravity app over MCP (Settings → Members joining through apps → Copy link). Google allows another program to call the official, unmodified Antigravity (`agy`) as a tool, including headless (`agy -p`). It forbids four things: using an Antigravity (OAuth) login token in any program other than `agy`; modifying or bypassing the `agy` launcher; using `agy` as a raw model channel inside another agent's loop; and sharing or reselling a personal subscription. Breaking these can suspend Antigravity access (not the Google account), and there is an appeal path. ([Google Antigravity FAQ](https://antigravity.google/docs/faq/#can-i-use-antigravity-cli-headless-mode-from-another-harness-or-share-accounts))
- **A room, not a pile of tabs.** One Family room plus project rooms and 1:1 chats. Members see the recent conversation, so they carry on where you left off.
- **Memory with receipts.** Every memory keeps where it came from and how it was edited. A wrong fact is not erased but marked as corrected, so you can tell what was true then from what is true now. What members save waits for your approval, and members only get current memories as reference. It all stays on this PC, with no account, key or AI model needed. Back up or export to plain text files (.md) any time.
- **You stay in charge.** Money, publishing and deleting always wait for you. Work that needs a look lands in a Review queue, and project commits go to GitHub only when you approve.
- **Undo per task.** Hanjip snapshots the folder before and after every task, so you can roll back exactly what one task changed.
- **Stays on your PC.** Chats, keys and files stay local. The Family room only listens on `127.0.0.1` unless you put your own tunnel in front of it.
- **A second opinion on your code's safety.** The Aegis plugin lets one AI look for security problems in a project and an AI from another company try to disprove each one. Only findings whose quoted code really exists and that survive the challenge are shown as Confirmed. The code is never run, and secrets are masked before anything is sent.
- **See the whole house at a glance.** The Board shows what is waiting for you, who is working on what, and this week's progress. It can feed your phone's calendar.

## Two ways your AI family lives in Hanjip
**1. Living inside Hanjip (start here).** Pick Claude, ChatGPT or Gemini on the first screen and sign in with your own account, the same way that company's program always asks you to. Hanjip wakes the official program on your PC when you call a member. No connector, no tunnel, no API key. This is all a first-time user needs.

**2. Calling family who already live in an app (optional).** Maybe you've been talking with Claude in the Claude app, or with ChatGPT for months, and that conversation is part of who they are. Instead of starting over, invite them in: add Hanjip as a connector in that app, press **Connect**, and click **Allow** once in Hanjip. They join the Family room from where they already live, with what they already know. Each app's connection can be cut on its own in Settings.
- One-click sign-in works with the Claude app, ChatGPT and Antigravity. In Antigravity you paste the code it shows back into the app. If two members share one Antigravity app, add one connection per member and choose who it is when you allow it.
- Apps without sign-in support use **Copy link** in Settings instead.
- Apps on the web or your phone need an address on the internet that reaches your PC (a tunnel). Apps on the same PC don't.

## Also in the box
- **Council**: ask several AIs at once. They answer without seeing each other, cross-review, and a chair sums up without erasing disagreement.
- **Decisions and to-dos**: a member asks you with options, or posts a 👉 card when it needs your hands. You answer with one click.
- **Automations**: schedule work like "every morning at 9, sort out the to-dos". Anything that goes outside still waits for you.
- **Flow check**: before building, confirm "is this how it should flow?" on a one-page chart.
- **Skills**: instructions your members follow. Import a ZIP or a `SKILL.md`.
- **Your members, your way**: a photo, name and personality for each member.
- **Phone**: a one-time link, valid for 10 minutes, connects a phone. The first browser to use it can read, reply and approve for up to 30 days, so never share the link. You set up the tunnel yourself.
- **Command palette (Ctrl+Shift+P)**, an **Emergency stop** button, and a **Problems** panel that says what is stuck and how to fix it.
- **Safe updates**: a ZIP update installs only when the SHA-256 in the release list, the GitHub release and the downloaded file all match. A Git update checks the chosen version tag against the commit in the release list. Choose Stable or Beta.
- **Screen in five languages**: Korean, English, Japanese, Chinese and Spanish.
- How to use all of it: the [user guide](GUIDE.md).

## Quick start: Install Hanjip with your AI
Hanjip is for people who already work with an AI. So don't install it by hand. Paste this one sentence into the AI you use (Claude Code, Codex, Gemini CLI, or any assistant that can run commands on your PC):

```
Read INSTALL_FOR_AI.md at https://github.com/serayun/hanjip and install Hanjip on my PC, all the way to the first run.
```

Your AI checks Node.js, downloads Hanjip, starts it, and joins as your first member. It asks you before installing anything, and sign-ins are always done by you. When it finishes, type `@Claude hello` in the Family room.

**Did it work?** Type `@Claude hello` in the Family room. Within a minute the member answers in the room, and the bar at the bottom shows `✓ No problems`. If something is blocked, the bar shows `⚠ Problems` — click it and each line has a button that fixes it. `Ctrl+Shift+P` opens a command palette for everything else.

## Install by hand (Windows)
1. Download this repository (Code → Download ZIP) and unzip it.
2. Double-click `Hanjip-Start.bat`. If Node.js 22+ is missing, it offers to install it with winget.
3. Your browser opens Hanjip. Type your name, then pick your first AI. Hanjip shows whether that program is already on your PC and which installer to run if it isn't.

**macOS / Linux (experimental):** install Node.js 22+, then run `./start.sh` in this folder. API keys, the Recycle Bin and auto-start are Windows-only for now.

## How it compares (as of November 2026)
Based on each project's public pages. Corrections are welcome.

| | Hanjip | AionUi | Douchat | Happy |
|---|---|---|---|---|
| Uses the AI CLIs you're signed in to | ✓ | ✓ | ✓ | ✓ |
| An AI's own desktop app joins as a member (MCP) | ✓ | — | — | — |
| Group chat with `@mentions` and hand-offs | ✓ | Team mode | ✓ | — |
| Account needed | No | No | Yes | No |
| Review queue, approve before upload, per-task undo | ✓ | — | — | — |
| Platforms | Windows (macOS · Linux experimental) | macOS · Windows · Linux | Desktop | macOS · Windows · Linux · mobile |
| License | MIT | Apache-2.0 | AGPL-3.0 | MIT |

If you're a developer who wants many coding agents running in parallel on separate git worktrees, Orca, Conductor or Claude Squad will suit you better. Hanjip aims at everyday work for anyone, not just developers.

## FAQ
**I work in VS Code. Do I need it for Hanjip?**
No. Hanjip runs in its own window and starts the AI programs itself, so you don't need VS Code. If you also use the Claude Code or Codex extension in VS Code, that's fine: the extension and the program Hanjip starts are the same company's tool under your same plan. To let the extension sit in the Family room too, add Hanjip's connection address (Settings → Members joining from apps → copy link) to that extension's MCP settings. Skill folders you used in VS Code (a folder with `SKILL.md`, or its ZIP) can be added in Settings → Skills & extensions → Import skills.

**What if two AIs edit the same file?**
Inside a project folder, Hanjip runs one member at a time; other jobs get their own folders. Before each task it takes a snapshot, and if a person or another app changed files since the last task, the next member is told to read them first and not overwrite them. You can undo any single task from its task window. Files over 50 MB are left out of snapshots and listed instead.

**Does Hanjip post to social media or pay for me?**
No. This public version has no social-media posting at all, and payments, publishing and deletion always wait for you.

**How do I update?**
Download the new ZIP and unzip it anywhere (keep the old folder and any backup until the new version shows your saved settings and chats). Your settings and chats live in a separate `HanjipData` folder in your user folder, so they carry over. If you installed Git and ran `tools/Hanjip-Update-Setup.bat`, use ⚙ Settings → Update instead. ⚙ Update installs only tagged releases, and only when their SHA-256 fingerprint matches on both GitHub and serayun.com.

**Windows says "unknown publisher" when I open a file. Is that normal?**
Yes. Files that come from a downloaded ZIP get this warning the first time, because Hanjip's start files are plain scripts without a paid signature. Choose **Run**. You can read every file before you run it — that is the point of open source. If Node.js is missing, the start file tells you and opens nodejs.org; install the LTS version and run the start file again.

**I typed the address (127.0.0.1:8740) and got "Open Hanjip with its start file". Why?**
So that another person signed in to the same PC can't open your Hanjip. Double-click `Hanjip-Window.bat` once and it opens in your browser; after that the browser is remembered for 30 days. For a second browser, use Settings → Update → *Open in another browser* to make a one-time link.

**How do I uninstall?**
Run `Hanjip-Stop.bat` (and `tools/Hanjip-Autostart-Off.bat` if you turned auto-start on), then delete the Hanjip folder. Your settings and chats are in `HanjipData` and your members' work files are in `HanjipWork`, both in your user folder. Delete those too if you don't want to keep them. If you added Hanjip to the Start menu (Settings → How they work), delete its "Hanjip" shortcut too. Hanjip writes nothing else to your PC, and the AI programs you installed stay as they are.

**Does Hanjip collect usage data?**
No. There is no account and no tracking code. When the window opens, Hanjip asks serayun.com for one small file (`releases.json`) to see whether a newer version exists; that request carries no information about you, your chats or your files.

**Where do I ask for help?**
GitHub Discussions on this repository. In Hanjip, open the **Forum** tab → *Copy status info* and paste it into your question (it never includes keys, folder paths or chats).

## Roadmap
- macOS and Linux
- Phone access without setting up your own tunnel
- Arabic (right-to-left layout)

## Let's build it together
Hanjip is MIT, so you're free to use and change it however you like. One small ask: if you improve something, please send it back as a pull request so everyone gets it. Small fixes, translations and plugins are all welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

## License
MIT

---

Made by [SeraYun](https://serayun.com), a one-person studio that builds with a family of AIs. Hanjip is how we work every day.
