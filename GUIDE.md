**English** · [한국어](GUIDE.ko.md)

# Hanjip user guide

To install, see "Start now" and "Install by hand" in the [README](README.md). This page is about everyday use after that. If you're new, sections 1–5 are enough to get going.

## 1. A tour of the screen
- **Left (☰ Rooms)**: your members, the Family room, project rooms and 1:1 rooms. Use **Add** next to each section or **New room** to add more.
- **Middle**: the conversation in the current room. Type in the box at the bottom.
- **Right**: **At a glance**, **Tasks** and **Review** tabs; press **⋯ More** to reveal **Plugins, Memory, Planning, Forum and Status**.
- **Top buttons**: **Automation**, **Settings**, **Emergency stop** (stops every running job).
- **Status line at the very bottom**: `✓ No problems` means all is well. If `⚠` appears, click it to open **Problems**, which shows what is stuck and how to fix it.
- **Ctrl+Shift+P**: the command box. Type what you want to do and run it, without hunting through menus.

## 2. Adding members
Press **Add** next to **Members** on the left, or open **Settings → Members**. There are two main ways a member lives in Hanjip (API keys are optional).
1. **Living inside Hanjip (default · start here)**: Hanjip runs the official programs you're already signed in to, such as Claude, ChatGPT or Gemini. You can start free with a personal Google account (Antigravity). Hanjip itself is free. Each connected AI tool follows its company's plans and limits, and extra credits or API use may cost extra. If a program is missing, Hanjip opens the installer for you, and you always sign in yourself.
2. **Calling family who already live in an app (optional)**: in the Claude app, ChatGPT, Antigravity, Grok or Cursor, add Hanjip as a connector, press **Connect**, and click **Allow** once in Hanjip. For apps on this PC (Claude desktop, VS Code, Cursor, Antigravity, etc.), you can also use **Settings → Members → that member's card → More → Connect an app on this PC**. For another PC, web or phone app, use **Copy internet app address** (you set up the tunnel yourself).
- **API key (optional)**: if you'd rather pay per use instead of using a subscription, add a key in **Settings → API keys** and create an API member. The **Model list** button shows which models that key can use.

For Claude Code members, the member list shows how much of your subscription limit is used (`5h N% · 7d N%`), with ⚠ when it's getting close and ⛔ when it's reached. Hover to see when it resets.

**Call a new member** in Settings → Members is for a name that is already in the Family room but has no program to work with yet. At the top of the same screen, **🔑 (name) sign-in · install** lets you redo sign-in or install for a member you already called, any time.

In **Settings → Members**, each member is one card. Change its photo, name, personality & tone and permissions right on the card; settings you rarely change are under **More** inside the card.

## 3. Calling members and rooms
- Call a member with **@name**, for example `@Claude tidy up this folder`. A message without a name usually stays as conversation. In a 1:1 room, in a reply to a member's message, or during an open family meeting, a member may answer or work even without a name.
- You can call several at once: `@Claude @Codex talk it over`. Call every member with `@모두` (or `@all` / `@everyone`) — this works only in your own messages.
- Reading a link together: Claude Code members usually have web search and link reading off in jobs (for safety). Ask a Codex member to read the link, or paste the part you need.
- You can't attach files in the family room. Attach photos and files in a **New room** or a 1:1 room.
- **Reply**: press **Reply** next to a message to continue from it.
- **Family room**: where everyone gathers. Good for chat and handing out work.
- **Project room**: a room that owns one folder (or GitHub repository). Press **Add** next to **Projects** on the left, or choose **Project · works in a folder** in **New room**. Members called there work only in that folder, one member at a time, in turn.
- **Open a folder without a project room**: in Settings → Members, write folders in that member card's **Extra folders**, one per line, and the member can use them from any room. Put `read:` in front to allow reading only.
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
- **Items to review**: jobs that failed, jobs that claimed to change files but changed none, and project commits before they go to GitHub collect in the **Review** tab. Look and confirm, or undo.
- **Decision requests**: when a member asks you with options, the question waits in a list. Pick one and the answer goes back to that member.
  - Advanced: for members connected through a latest-MCP app, the decision can appear as a choice inside that app's window. It's off by default (`door.appDecide` in the settings file). Whoever holds that member's connection key could answer it too, so turn it on only for apps you trust.

## 6. Memory
- Conversations from other AI apps aren't moved over automatically. Paste a summary of what you want to carry on into **Add your own** in the Memory tab, or attach it as a file in a project room and ask a member to "turn this into memories".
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
Turn plugins on and off in the **Plugins** tab on the right (press **⋯ More** if it's tucked away). Manage and import skills in **Settings → Skills**.
- **Notice board** (off by default): a board just for your house where any member can leave diary entries, decisions, jokes or notes, and comment. Notices stay pinned at the top and removed posts can be restored. Posts stay on this PC. Turn it on in the Plugins tab.
- **Board**: who is doing what, what is waiting for your review or approval, and this week's progress on one page. Also on your phone and phone calendar (subscription link). Read-only.
- **Hanjip Aegis (security check)**: one AI checks the code in a project room and an AI from another company tries to disprove each finding. Only findings backed by real code are marked "confirmed". During a check, code with secrets masked is sent to those AI companies.
- **Flow check**: before building, confirm "is this how it should flow?" on a one-page flow chart.
- **Web Together** (off by default): members use their own browser on this PC to find, read, press and type. Sign in to sites yourself in that browser (Plugins tab → Web Together → **Open the members' browser window**). Members press posting, sending and sign-up buttons without asking. Only **payment, delete and account-closing** buttons ask you first — the question pops up right away as a 🙋 window in the **middle** of the Hanjip window. and members never type into password or card fields. When a member needs a login, a 🙋 **Your turn** card shows the address and what the login lets the member do; **Sign in myself** opens the browser, then press **I signed in**.
- **Skills**: instructions the members follow. Import them as a ZIP or a `SKILL.md`.

## 10. Phone and other browsers
- **Phone**: press 📱 next to your name, or Settings → Update → Connected phones → **📱 Connect a phone**, and a QR window opens. Point your phone camera at the QR, open the address it shows and press **Connect this phone**. To move the address instead, press **Copy as address** in the window and paste it into your phone browser (Samsung Internet, Chrome). The QR and address work once, for 10 minutes. The phone's confirm screen follows the phone's language (Korean, Japanese or English; others get English). On the phone you can read, write and handle items to review. The Family room door only listens on this PC at `127.0.0.1:8730`. To use a phone, set up your own HTTPS tunnel to that door and set `door.publicUrl` in the settings file to its address.
  - **Settings → Update → Connected phones** lists each connected phone (device type, when it connected). Disconnect one, or all at once, if you lost a phone or see one you don't know.
  - ⚠ **Never send the link to anyone else.** Whoever connects with it first gets the phone screen in that browser until you disconnect it (reading and writing chats, approving or cancelling items to review, turning automations on and off). Using the QR instead of the address is safer, because there is nothing to paste anywhere.
- **Another browser**: the Hanjip screen only opens in the browser the start file opened. To use another browser, press **Make a link and copy it** in Settings (works once, for 2 minutes) and paste it into that browser.

## 11. Updates, backups, moving and uninstalling
- **Update**: Settings → **Update → Check for updates → Download and restart**. Hanjip installs only if the release list, GitHub and the downloaded file agree on the fingerprint (SHA-256) and size, and from 1.14 it first copies the app files it will replace into `backup` in your data folder. ⚠ The first update from 1.13 or earlier is run by the old version, so there is no such backup yet: if you changed Hanjip's files yourself, copy the Hanjip folder first. Choose **Beta** to get new features early, otherwise **Stable**.
- **Moving settings**: Settings → **Export (save file)** / **Import**. Screen, rules, limits and member personalities move as one file. Keys, API keys, folder settings and chats are not included. Anything you typed into rules or personalities is included as written, so check it for personal details before sharing; when importing a file from someone else, read it first in case permissions or autopilot limits are wider.
- **Several Windows accounts on one PC**: keep Hanjip running in one account at a time. If another account's Hanjip is running, your window moves to the next free port, but the door for phones and apps (`127.0.0.1:8730`) stays with the account that started first. To switch accounts, **sign out** — "Switch user" leaves that account's Hanjip running.
- **Where your data lives**: settings, chats and memory are outside the app folder, in `your user folder\HanjipData`. Unzipping a new version into a different folder keeps everything. Keep the old folder and any backup until the new version shows your settings and chats.
- **Uninstall**: first find your data — if the Hanjip folder has a `.local` folder inside (older ZIP installs), everything (chats, keys, the workroom disk and backups) is there and goes with that folder; otherwise it's `HanjipData` (and `HanjipWork`) in your user folder. Then in order: ① if you made a workroom, **Delete the workroom** in Settings → Workroom (it backs up first) and copy `workroom\backups` from your data folder somewhere safe; ② remove the app (Windows Settings → Apps → Hanjip → Uninstall; ZIP: `Hanjip-Stop.bat`, `tools/Hanjip-Autostart-Off.bat` if auto-start is on, then delete the Hanjip folder); ③ delete the data folder only if you're sure. API keys are stored encrypted in the data folder, so they go with it; that doesn't revoke them at the AI company, so revoke them on their site if you need to.

## 12. The shared workroom (2.0, Windows)
A separate Linux computer (WSL) inside your PC where members install, build, test and run things.
- **Set it up**: Settings → **Workroom**. Hanjip looks at RAM, GPU and free disk and shows a recommendation. If Windows' WSL feature is off, press **Turn on the Windows feature** (an admin prompt appears; you may need to restart). Then **Make it with the recommended setup**: it downloads one Ubuntu image (about 370MB), checks its fingerprint and puts up the fence. When every check passes you see **✓ Workroom ready**.
- **Watch**: **Open the workroom window** shows every run, its live output and CPU/memory/GPU. **Pause**, **Resume** and **Turn off** work on any run. **Check the fence again** runs all the checks again.
- **Projects**: ask a member "work on the ○○ project in the workroom". The project folder goes in read-only and the member edits its own copy. In the workroom window's **Work spaces**, **See changes** lists what changed (New / Changed / Deleted). **Merge** applies it to your real folder after asking you; if another member changed the same lines first, nothing is applied. **Undo last merge** puts it back. Files like `.env` and key files are never copied in or merged back. Merging and its undo use Git on Windows: if it's missing, Hanjip doesn't merge and tells you to install Git first.
- **Dev tools**: **Install dev tools** in Settings → Workroom installs Node.js 22 (official build, checksum verified), Python (venv, pip) and build tools. Members don't have admin rights, so they can't install system packages themselves. Use `npm install` inside the project instead of global installs (`-g`).
- **Server preview**: when a server a member started shows `http://localhost:port` in its output, the run card gets **Open on my PC**. A server that keeps running also takes a run slot, so run tests first and start servers last.
- **What works and what doesn't**: web, servers, Python, command-line tools, tests and headless Godot exports fit well. Phone emulators, USB devices, Windows-only apps (WPF, WinUI) and the Unity or Unreal editors don't — run those in the programs you already use and give members the code fixing and reviewing. App signing keys (`*.jks`, `key.properties` and similar) are never copied into a cell.
- **Not kept in checkpoints**: files over 50MB and folders that can be rebuilt (`node_modules`, Unity `Library`, Godot `.godot`, Unreal `Intermediate` and similar). Changes inside them can't be undone.
- **Logins** (Web Together on): the 🙋 **Your turn** card appears in the Problems panel, the workroom window and on the phone. Signing in can only be done at the PC.
- **GPU jobs** wait in line and run one at a time. **Move to front** puts one first.
- **Back up / restore / delete**: **Back up** saves the whole room to `HanjipData\workroom\backups`. **Delete the workroom** always backs up first and deletes only if that backup checks out. With no room, **Restore from a backup** brings one back.
- **Phone**: the Review tab shows decisions and 🙋 cards; the Workroom tab lets you pause or turn off runs. Deleting and merging stay on the PC.
- To switch the workroom off entirely, set `"workroom": { "enabled": false }` in the settings file and restart Hanjip.

## 13. When you're stuck
- `⚠` on the status line → **Problems** shows how to fix it.
- If a member stopped with `stopped (…)`, read the reason at the end of that line. For example `HTTP 401` is a key problem and `HTTP 429` is a limit or credit problem.
- **Copy status info**: copies a safe summary without keys, folder paths or chats. Paste it when you ask a question or report a bug.
- If things act strangely: press **Emergency stop**, close the Hanjip window and open **Hanjip** again from the desktop or Start menu (installer version). With an older ZIP install: `Hanjip-Stop.bat` → `Hanjip-Start.bat` (`Hanjip-Window.bat` reopens just the window).
- If a member says it isn't signed in, open **⚠ Problems** in the status bar at the bottom, press **Open sign-in window**, sign in there, then call the member again.
- Questions and ideas: [GitHub Discussions](https://github.com/serayun/hanjip/discussions). Report bugs as issues, and security problems through **Report a vulnerability** on the Security tab.

---
Hanjip is a frame. If something is awkward, ask your own AI: "change this part of Hanjip like this" ([AGENTS.md](AGENTS.md)). If you make it better, please send it back as a pull request. Let's build it together.
