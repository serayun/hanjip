**English** · [한국어](GUIDE.ko.md)

# Hanjip user guide

To install, see "Quick start" in the [README](README.md). This page is about everyday use after that. If you're new, sections 1–5 are enough to get going.

## 1. A tour of the screen
- **Left (☰ Rooms)**: the Family room, project rooms and 1:1 rooms. **New room** at the bottom adds more.
- **Middle**: the conversation in the current room. Type in the box at the bottom.
- **Top buttons**: **Automation**, **Settings**, **Emergency stop** (stops every running job).
- **Status line at the very bottom**: `✓ No problems` means all is well. If `⚠` appears, click it to open **Problems**, which shows what is stuck and how to fix it.
- **Ctrl+Shift+P**: the command box. Type what you want to do and run it, without hunting through menus.

## 2. Adding members
Go to **Settings → Members → + Add member**. A member can join in three ways.
1. **Your existing subscription (recommended)**: Hanjip runs the official programs you're already signed in to, such as Claude Code, Codex or Gemini CLI. No new bill. If a program is missing, Hanjip tells you which installer to run. You always sign in yourself.
2. **API key**: put a key in **Settings → API key** and make the member an API member. You pay per use. The **Model list** button shows which models that key can use.
3. **Connect an AI app (MCP)**: apps such as Claude desktop, VS Code or Cursor join the room as they are. In Settings → Members, press **Connect an app on this PC** for that member. Claude desktop needs only a double-click installer. For another PC or an internet app, use **Copy internet app address** (you set up the tunnel yourself).

For Claude Code members, the member list shows how much of your subscription limit is used (`5h N% · 7d N%`), with ⚠ when it's getting close and ⛔ when it's reached. Hover to see when it resets.

Each member can have its own photo, name and personality. Click the member, then **Open member settings**.

## 3. Calling members and rooms
- Call a member with **@name**, for example `@Claude tidy up this folder`. A message without a name usually stays as conversation. In a 1:1 room, in a reply to a member's message, or during an open family meeting, a member may answer or work even without a name.
- You can call several at once: `@Claude @Codex talk it over`
- **Reply**: press **Reply** next to a message to continue from it.
- **Family room**: where everyone gathers. Good for chat and handing out work.
- **Project room**: a room that owns one folder (or GitHub repository). New room → **📁 Connect a project**. Members called there work only in that folder, one member at a time, in turn.
- **1:1 room**: talk with a single member.
- **Room settings**: open it at the top of the room to change its name and settings.

## 4. Giving work and checking results
- When you call a member, the work appears as a **job**. While it runs, a one-line "what I'm doing now" keeps updating.
- **Activity log**: open the job to see its steps as they happen: what the member said, its plan (done/total and the current step), commands, files and web pages. It stays there after the job ends.
- Each job can be **Paused**, **Stopped** or **Tried again**.
- When it finishes, the member ends its answer with a **result line**: success, partial or failed, what was done, what's left, and how many files changed.
- **View changes (diff)**: see exactly what the job changed, line by line. Click a changed line to add a note, then press **Send back with N notes**. The notes go into the message box addressed to that member, so you can read them once more before sending.
- **Undo this task**: Hanjip snapshots the folder before and after each job, so you can undo just what that one job changed.
- Not happy with an answer? Use **Edit & resend** on your message.

## 5. Things only you decide
Inside Hanjip, steps that go through its checks (spending money, publishing, deleting) wait for your approval. Members still run with your Windows user's permissions, so Hanjip can't stop payments, posts or deletions done outside Hanjip (it isn't a sandbox). Also, if you link a repository to a project and turn on **Autopilot**, commits that pass review can be pushed without asking you each time.
- **👉 To-do cards**: when a member needs your hands (signing in, adding a file), it posts a card. When you're done press **✅ Done · continue**; to just carry on press **▶ Continue**; if unsure press **❓ Ask what I need to do**.
- **Items to review**: jobs that failed, jobs that claimed to change files but changed none, and project commits before they go to GitHub collect here. Look and confirm, or undo.
- **Decision requests**: when a member asks you with options, the question waits in a list. Pick one and the answer goes back to that member.
  - Advanced: for members connected through a latest-MCP app, the decision can appear as a choice inside that app's window. It's off by default (`door.appDecide` in the settings file). Whoever holds that member's connection key could answer it too, so turn it on only for apps you trust.

## 6. Memory
- Press **📌 Remember** next to a message to keep it. Members use it on later jobs.
- Memories a member wants to keep start as **To review**. They become **Current** only after you approve.
- Wrong memories aren't deleted, they're **corrected**, so both what was true then and what is true now are kept.
- **Show only inside the room**: keep a room's or project's memories from leaking into other rooms.
- **Keep my memory safe**: **Back up now** (one file) and **Export as text files** (.md). The export also includes `MEMORY.md`, one page with every current memory and those waiting for review grouped by room or project, and a file per writer in `by-writer/`. Memory files aren't encrypted, so protect them with your Windows account and disk encryption.

## 7. Council (ask several at once)
Use it when you don't want one AI alone to decide something important. Press 🏛 (**Ask the Council**) at the top of the room.
1. Each member answers without seeing the others.
2. They cross-review each other's answers.
3. A chair sums up, without erasing disagreement.
- Before it starts, Hanjip shows how many AI calls it will make. With only one member, it calls that member three times in fresh sessions (and labels the result as the same model).

## 8. Automation (on a schedule)
Use **Automation → ＋ New automation** for things like "every morning at 9, sort out the to-dos". Results go to the room; anything published outside always waits for your approval. **Once now** runs it right away as a test.

## 9. Plugins
Turn them on and off in **Settings → Skills & extensions**.
- **Board**: who is doing what, what is waiting for your review or approval, and this week's progress on one page. Also on your phone and phone calendar (subscription link). Read-only.
- **Hanjip Aegis (security check)**: one AI checks the code in a project room and an AI from another company tries to disprove each finding. Only findings backed by real code are marked "confirmed". During a check, code with secrets masked is sent to those AI companies.
- **Flow check**: before building, confirm "is this how it should flow?" on a one-page flow chart.
- **Skills**: instructions the members follow. Import them as a ZIP or a `SKILL.md`.

## 10. Phone and other browsers
- **Phone**: press 📱 (**Phone link**) next to your name to copy a link that works once, for 10 minutes. Paste it into your phone browser (Samsung Internet, Chrome) and confirm to connect that phone. On the phone you can read, write and handle items to review. The Family room door only listens on this PC at `127.0.0.1:8730`. To use a phone, set up your own HTTPS tunnel to that door and set `door.publicUrl` in the settings file to its address.
  - **Settings → Connected phones** lists each connected phone (device type, when it connected, when it expires). Disconnect one, or all at once, if you lost a phone or see one you don't know.
  - ⚠ **Never send the link to anyone else.** Whoever connects with it first gets the phone screen in that browser until you disconnect it (reading and writing chats, approving or cancelling items to review, turning automations on and off). Settings → Connected phones → **Connect a phone** does the same with a QR code.
- **Another browser**: the Hanjip screen only opens in the browser the start file opened. To use another browser, press **Make a link and copy it** in Settings (works once, for 2 minutes) and paste it into that browser.

## 11. Updates, backups, moving and uninstalling
- **Update**: Settings → **Update → Check for updates → Download and restart**. Hanjip installs only if the release list, GitHub and the downloaded file agree on the fingerprint (SHA-256) and size, and from 1.14 it first copies the app files it will replace into `backup` in your data folder. ⚠ The first update from 1.13 or earlier is run by the old version, so there is no such backup yet: if you changed Hanjip's files yourself, copy the Hanjip folder first. Choose **Beta** to get new features early, otherwise **Stable**.
- **Moving settings**: Settings → **Export (save file)** / **Import**. Screen, rules, limits and member personalities move as one file. Keys, API keys, folder paths and chats are not included.
- **Where your data lives**: settings, chats and memory are outside the app folder, in `your user folder\HanjipData`. Unzipping a new version into a different folder keeps everything. Keep the old folder and any backup until the new version shows your settings and chats.
- **Uninstall**: stop Hanjip with `Hanjip-Stop.bat`; if you turned on autostart, run `tools\Hanjip-Autostart-Off.bat`; then delete the Hanjip folder and `HanjipData`. By default, API keys are stored encrypted for your Windows user inside `HanjipData`, so they go with it. That doesn't revoke the key at the AI company, so revoke it on their site if you need to.

## 12. When you're stuck
- `⚠` on the status line → **Problems** shows how to fix it.
- If a member stopped with `stopped (…)`, read the reason at the end of that line. For example `HTTP 401` is a key problem and `HTTP 429` is a limit or credit problem.
- **Copy status info**: copies a safe summary without keys, folder paths or chats. Paste it when you ask a question or report a bug.
- If things act strangely: **Emergency stop** → `Hanjip-Stop.bat` → `Hanjip-Start.bat`.
- Questions and ideas: [GitHub Discussions](https://github.com/serayun/hanjip/discussions). Report bugs as issues, and security problems through **Report a vulnerability** on the Security tab.

---
Hanjip is a frame. If something is awkward, ask your own AI: "change this part of Hanjip like this" ([AGENTS.md](AGENTS.md)). If you make it better, please send it back as a pull request. Let's build it together.
