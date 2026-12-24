# How Hanjip is put together

A one-page map for people who want to read or change the code. Hanjip is a single Node.js program (Node 22+, built-in modules only) that runs on your PC and serves a local web page.

## The pieces

```
your browser ──(127.0.0.1:8740, window cookie + page token)──▶ web.js ─┐
AI desktop apps ──(MCP, 127.0.0.1:8730, member key)──▶ door.js ─┤
                                                                ▼
                                    hall/  rooms, messages, to-dos (files on disk)
                                                                │  a message calls @member
                                                                ▼
                                    core/dispatcher.js ─▶ core/queue.js ─▶ core/workers/*
                                                                                │ runs the official CLI
                                                                                ▼
                                                   Claude Code · Codex · Gemini CLI
                                                   (Antigravity: the agy CLI when present, otherwise its app over MCP — door.js)
```

| Folder / file | What it does |
|---|---|
| `app.js` | Wires everything together and starts the two local servers. |
| `web.js` | The page's API. Every call needs the window cookie, the page token and a matching `Host`, so other sites, other PCs and other users of the same PC can't reach it. |
| `core/gate.js` | Who may open the page. Hanjip writes a one-time ticket to a file only your OS user can read; the start file opens the window with it; the server swaps it for an `HttpOnly`, `SameSite=Strict` cookie and throws the ticket away. Opening the address without a ticket shows a notice with no secrets. |
| `door.js` | The MCP door for AI apps that join as members. Each member has its own key and a rate limit. Speaks both MCP eras: the older `initialize` handshake and the 2026-07-28 per-request style (`server/discover`, `_meta` version check, `resultType`). With `door.appDecide` on, `ask_owner_decision` can return an in-app choice (elicitation); the retry carries an HMAC-sealed `requestState` bound to the member and the decision, and a decision can be made only once. |
| `hall/` | Rooms, messages, mentions, to-dos. Plain files under `HanjipData`. |
| `core/dispatcher.js`, `core/queue.js` | Turn an `@mention` into a job, one job per member at a time, with daily limits and the emergency stop. |
| `core/workers/` | Start the official command-line programs with a fixed set of allowed tools and a work folder. API-key members go through `core/providers/`. |
| `core/projects.js` | Project rooms: clone a GitHub repository, commit each job's files, push only after you approve. Commits are built from an isolated index so nothing unrelated slips in. |
| `core/autopilot.js` | Works through `PLAN.md` line by line: owner → a different member reviews → next line. |
| `core/finish.js`, `core/page-check.js`, `ui/finish-ui.js` | **Make it, start to finish.** Maker builds → Hanjip opens the page in a hidden browser with a throwaway profile → another member lists what to check → Hanjip presses the buttons → failures go back to the maker (up to 4 times). "Done" is only written for what Hanjip saw itself. |
| `core/reply-kind.js` | Tells a member's answer from a notice Hanjip wrote (limit, sign-in, stopped). Shared by autopilot and finish. |
| `core/cdp.js` | The one connection to a browser's remote-control protocol. Used by the web-together plugin, the SNS plugin and page-check. Rules about *which* browser and *what* may be pressed stay with the caller. |
| `core/checkpoints.js`, `core/trash.js` | Snapshot before and after each job, per-job undo, Recycle Bin instead of delete. |
| `core/update.js` | ZIP installs: the release list, GitHub and the downloaded file must agree on SHA-256 and size, and the app files it replaces are copied to `backup/` in the data folder first. Git installs: fast-forward only to the commit the release list names for that tag. Stable or beta channel; both are verified the same way. |
| `core/result-block.js` | Reads the `Result: success/partial/failed · files changed: N` line members must end work with; failed, partial or a file-count mismatch sends the job to review. |
| `core/workroom/` | The shared workroom (2.0). `room.js` builds the WSL commands and fence scripts (no admin for members, no Windows drives, no interop, an nftables rule set that blocks the Windows side, ten checks) and reads backups before importing them; `runner.js` creates, rechecks, backs up, deletes (only after a backup that would restore) and restores the room; `exec.js` runs member commands as one Linux user per member with output masking, the delete lock and the GPU line; `cells.js` keeps each member's copy of a project and turns its changes into a patch that only a person's Merge applies (with a checkpoint). |
| `core/gates.js` | Decision gates: a member asks the owner with 2–5 options; the choice is recorded with time and a version fingerprint and posted back to the member. Locked actions stay locked. |
| `core/app-connect.js` | Connect apps on the same PC without a tunnel: a `.mcpb` installer for Claude desktop (tiny stdio↔HTTP bridge), VS Code/Cursor install links, one-line commands for Claude Code, Gemini CLI and Codex. |
| `core/transfer.js` | Settings export/import: look, rules, limits and member tones in one file. Never keys, folder paths or chats. |
| `core/keys.js` | API keys and app passwords, encrypted for this Windows user (DPAPI). Never shown again, never logged. |
| `shared/secret-guard.js` | Finds things that look like keys or passwords before they are stored, sent to a member or pushed. |
| `plugins/` | Optional plugins, off until the owner turns them on: `board/` (status board), `aegis/` (cross-checked security review), `flow/` (flow diagrams). See below. |
| `skills/` | Short how-to documents that are attached to members' instructions. Users can add their own. |
| `ui/` | The page: `index.html` (desktop), `m.html` (phone), `lang/*.json` (translations). |
| `test/` | One file per area. Run each file on its own: `for f in test/*.test.js; do node "$f" || break; done`. |

## Rules the code keeps

1. **People decide money and deleting.** Web Together stops before a payment or delete button it recognizes, and a member can't turn that off. Commands on the PC are open only to members the owner set to Trusted; those run with the owner's permissions and are not checked.
2. **Nothing leaves the PC unless you send it.** Both servers listen on `127.0.0.1`. There is no Hanjip account and no tracking code.
3. **What you approved is what gets done.** Approvals are tied to the exact content you saw: a commit SHA for pushes, a version fingerprint for decisions. If anything changes in between, Hanjip stops and asks again.
4. **Secrets stay in the key store.** Not in config files, logs, error messages or API responses. Errors are short codes.
5. **Not a sandbox.** Members run with your Windows user's permissions. The checks above reduce mistakes; they don't isolate a program.

## Plugins

Each plugin has a `plugin.json` (name, what it uses, off by default), a server module wired in `app.js` and `web.js`, and a `*-ui.js` file that adds its buttons. `plugins/board/` is the smallest complete one to copy. Plugin rules are in `CONTRIBUTING.md`: off until turned on, people approve money, publishing and deleting, official APIs only, secrets in the key store.

## What is not here yet

- A plugin format that can be dropped in as a folder. Today a plugin's server code is wired in `app.js` and `web.js`, and its screen lives in `ui/`.
- macOS and Linux key storage, so API keys work there too.
- A split of `ui/index.html` into smaller files.
