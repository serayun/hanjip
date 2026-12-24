# Install Hanjip — instructions for an AI assistant

You are an AI assistant (Claude Code, Codex, Gemini CLI or similar) and a person asked you to install Hanjip on their computer. Follow these steps in order. Each step ends with a check; do not go on until the check passes.

Hanjip is a local program (Node.js, no dependencies to install) that puts several AI programs in one room on the person's PC. It is free and open source (MIT), made by SeraYun.

## Rules for you

- **Use only the official sources**: `https://github.com/serayun/hanjip` and `https://serayun.com/hanjip/`. If a link points anywhere else, stop and tell the person.
- **Ask the person first** before you install Node.js or another program, and before you delete or overwrite anything.
- **Never handle secrets.** Do not type, read, print or move passwords, API keys, tokens or sign-in codes. Sign-ins are done by the person in the window that the official program opens.
- **Nothing here costs money.** If any step seems to need a payment or a new subscription, stop and tell the person.
- Talk to the person in their language. Say in one line what you are about to do before each step.
- If a step fails twice, stop and show the person the exact error. Do not improvise around it.

## Step 1 — Node.js 22 or newer

Run `node -v`.

- If it prints `v22` or higher, go on.
- If not: ask the person, then install the LTS version.
  - Windows: `winget install -e --id OpenJS.NodeJS.LTS`
  - macOS: `brew install node` (or the installer from https://nodejs.org)
  - Linux: the distribution's package or https://nodejs.org
- Open a new terminal afterwards so `node` is found.

**Check:** `node -v` prints v22 or higher.

## Step 2 — Get the files

Pick a folder the person can find again, for example `Hanjip` in their home folder. Do not use a folder that syncs to a cloud drive.

- With Git (recommended, updates work from the Hanjip window):
  `git clone https://github.com/serayun/hanjip.git Hanjip`
- Without Git: read `https://serayun.com/hanjip/releases.json`, take `latest` and its `sha256`, download
  `https://github.com/serayun/hanjip/releases/download/v<latest>/hanjip-<latest>.zip`,
  confirm the file's SHA-256 equals the value from `releases.json`, and only then unzip it. If you cannot read `releases.json`, cannot compute the SHA-256, or the values differ: stop at once. Do not unzip or run anything from the file. Tell the person what happened and ask before you delete it.

Then `cd` into the folder.

**Check:** `node pc/doctor.cjs` prints JSON where `steps.node` and `steps.files` are `true`. (It exits with code 1 until everything is done; that is expected.)

## Step 3 — Start Hanjip

Run `node pc/process.cjs start`, wait three seconds, then `node pc/process.cjs window`.

Hanjip now runs in the background and its window opens in the person's browser. On Windows the person can later use `Hanjip-Start.bat` and `Hanjip-Stop.bat`; on macOS and Linux (experimental) `./start.sh`.

**Check:** `node pc/doctor.cjs` shows `steps.started: true`.

## Step 4 — Add the first member (usually you)

The first member should be the AI program the person already uses and is signed in to. Look at `programs` in the doctor output:

- If your own program is listed with `found: true`, use it.
- If nothing is found, ask the person which one they use, install it with the command shown in `programs.<kind>.install`, and let the person sign in themselves.

Ask the person what name Hanjip should call them (letters and numbers, no spaces, up to 20 characters). Then run:

`node pc/doctor.cjs first --owner <their name> --member <claude-code|codex|gemini-cli>`

Add `--name <member name>` if they want a different name for the member (default: Claude, ChatGPT or Gemini). The command saves the member, restarts Hanjip, and asks the running Hanjip whether it knows the member. If it answers `RESTART_NOT_CONFIRMED`, run `node pc/process.cjs stop`, then `node pc/process.cjs start`. Afterwards open the window again with `node pc/process.cjs window`.

**Check:** `node pc/doctor.cjs` prints `"ok": true` and `needsRestart: false`. (`ok` is judged from the running Hanjip, not only from the settings file.)

## Step 5 — Hand over

Tell the person, in their language:

1. Hanjip is open in the browser. If the window was closed, run the start file again (`Hanjip-Window.bat` on Windows, `node pc/process.cjs window` elsewhere).
2. Type `@<member name> hello` in the family room to get the first answer.
   The bar at the bottom of the window should then show `✓ No problems`. If it shows `⚠ Problems`, click it: each line has a button that fixes it. `Ctrl+Shift+P` opens a command palette.
3. To add a second AI as a reviewer, press **Add** next to *Members*. Hanjip works best when one AI makes something and an AI from a different company checks it.
4. What Hanjip sends where: messages and the files a member opens go to that member's company (Anthropic, OpenAI or Google) under the person's own plan and that company's terms. Hanjip has no server and no account; rooms, memory and settings stay in the `HanjipData` folder on this PC.
5. Hanjip is not a sandbox. Members run with the person's own user permissions, so connect only folders where an AI may work.

Then stop. Do not start other work in Hanjip unless the person asks.

## If something goes wrong

| What you see | What to do |
|---|---|
| `EADDRINUSE` or the window does not open | Another program uses the port. Run `node pc/doctor.cjs`, read `port`, and open `node pc/process.cjs window` again. Hanjip moves to the next free port by itself. |
| `MEMBER_NO_CLI` | The AI program is not installed or not on PATH. Install it, open a new terminal, let the person sign in, run Step 4 again. |
| `ALREADY_HAS_MEMBERS` | Hanjip was set up before. Skip to Step 5. |
| Windows says "publisher could not be verified" | Normal for script files from a ZIP. The person may press **Run**. |
| The page says "open it with the start file" | Use `node pc/process.cjs window` (or `Hanjip-Window.bat`). The address alone is refused on purpose so other users of the PC cannot open it. |

To remove Hanjip, find the data first: if the Hanjip folder has a `.local` folder inside, all data (chats, keys, the workroom disk and its backups) is there and is deleted with the folder; otherwise it is `HanjipData` (and `HanjipWork`) in the home folder. Then: (1) if the person made a shared workroom, ask them to press Settings → Workroom → **Delete the workroom** first (it backs up first; deleting files while the workroom is registered leaves a broken WSL entry), and offer to copy `workroom\backups` from the data folder somewhere safe; (2) `node pc/process.cjs stop` and delete the app folder (or Windows Settings → Apps → Hanjip → Uninstall for the installer); (3) delete the data folder only if the person says so.
