# Working on Hanjip — notes for AI assistants

Hanjip is a frame, not a finished product. People are expected to reshape it with their own AI. If someone asked you to change Hanjip, this page tells you where things are and how to check your work. `CLAUDE.md` and `GEMINI.md` point here.

To install Hanjip for someone, read `INSTALL_FOR_AI.md` instead.

## Ground rules of the code

1. **Node.js 22+, built-in modules only.** No `npm install`, no build step. Do not add dependencies.
2. **People decide money and deleting.** Never add a path where a member can spend or delete for good without the owner's click. Posting and sending are allowed when the owner asked for the job.
3. **Nothing leaves the PC unless the owner sends it.** Servers listen on `127.0.0.1`. No telemetry.
4. **Secrets stay in the key store** (`core/keys.js`). Not in config, logs, errors or API responses.
5. **Text on screen is written in Korean in the source** and translated through `ui/lang/*.json` (page) and `i18n/*.json` (messages from the server). After you change screen text run `node pc/i18n-extract.cjs`, then add the new keys to every language file. `node test/i18n.test.js` fails if one is missing.

The map of folders is in `ARCHITECTURE.md`.

## Try a small change first

A safe first change that shows the whole loop:

1. Open `ui/index.html`, find the text `첫 멤버로 누구를 부를까요?` and change the sentence.
2. Run `node pc/i18n-extract.cjs`. Add the new sentence to `ui/lang/en.json`, `ja.json`, `zh.json`, `es.json` and remove the old key.
3. Run `node test/i18n.test.js`.
4. Restart Hanjip (`node pc/process.cjs stop`, `start`, `window`) and look at the first screen.

## Where to change what

| I want to… | Look at |
|---|---|
| change how a member is started or what it may do | `core/workers/cli-agent.js` (official programs), `core/providers/` (API-key members), `core/permissions.js` |
| change the instructions every member gets | `guideFor` in `core/workers/cli-agent.js`, and `skills/*.md` |
| add a screen or a button | `ui/index.html` (desktop), `ui/m.html` (phone) |
| add an API call for the page | `web.js` — GET routes in the `p === '…'` block, POST routes in the `switch` |
| add a tool for AI apps that join over MCP | `hall/tools.js`, served by `door.js` |
| add a plugin | copy `plugins/board/` (smallest complete one): `plugin.json`, server module wired in `app.js` and `web.js`, a `*-ui.js` file listed in `web.js` |
| change the shared workroom (WSL room, member spaces, merge, GPU line) | `core/workroom/` — keep `test/workroom*.test.js` passing; the fence and the delete/restore checks are safety code |
| add an AI company for API-key members | `config/providers.json` |
| change limits (jobs per day, minutes per job) | Settings in the window, stored in `HanjipData/hanjip.json` |

## Check your work

- Run the test file for the area you touched, each file on its own: `node --test test/<area>.test.js`.
- Before you say it is done, run them all: `for f in test/*.test.js; do node --test "$f" || break; done` (PowerShell: `Get-ChildItem test\*.test.js | % { node --test $_.FullName; if ($LASTEXITCODE) { break } }`).
- `node pc/doctor.cjs` tells you whether the running Hanjip is healthy.
- Say what you verified and what you did not. Do not report a check as passed without running it.

## Things that bite

- Hanjip does not watch its settings file. Change settings in the window (Settings → Save and restart); if you edit `HanjipData/hanjip.json` by hand, restart Hanjip yourself (`node pc/process.cjs stop`, then `start`). Do not edit it while a job is running.
- Project folders: one member works in a folder at a time, and each job is snapshotted before and after. Do not bypass `core/checkpoints.js`.
- `core/gate.js` (who may open the page) and `shared/secret-guard.js` (finding keys before they are stored or sent) are safety code. Change them only when asked to, and keep their tests passing.
- `core/workroom/room.js` (the fence, backup checks) is safety code too, and WSL is not a complete security boundary — say so.
- Members run with the owner's user permissions. Hanjip is not a sandbox; do not describe it as one.
