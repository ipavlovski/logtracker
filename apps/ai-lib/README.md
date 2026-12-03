# ai-lib

A local library of every chat with the four AIs: **Claude** (claude.ai and Claude Desktop), **Claude Code**,
**Gemini** and **Antigravity** (`claude-chat`, `claude-code`, `gemini-chat` and `gemini-code`). It has one page that lists
every chat newest first, grouped by day, and each chat opens to its full transcript. Claude Desktop reads the library
through an MCP server.

The chats used to be Logcadence's AI tab. The UI is the same: filter by source or by title, Scan, and
drop an export onto the page.

- **Where chats come from** (the scan reads all of them; the list at the bottom of the page shows the paths):
  - **Claude Code**: `~/.claude/projects/*/*.jsonl`, in WSL and in the Windows profile. That covers the VS Code extension, the CLI and the desktop app's Code tab.
  - **Antigravity**: `~/.gemini/antigravity` in the Windows profile.
  - **Claude**: a live sync of claude.ai through Logtracker (see below), plus Claude exports (`data-….zip`, `conversations….zip`) left in Downloads or dropped on the page.
  - **Gemini**: Google Takeout zips (My Activity → Gemini Apps, format JSON) left in Downloads or dropped on the page.
- **When it scans**: the server scans every 10 minutes (Settings can turn that off). The page also scans when opened, and the **Scan** button scans now. An unchanged file is skipped by its fingerprint, so scans are quick.
- **Links**: `/?chat=<id>&turn=<n>` opens a chat at prompt *n*, and `/?source=claude-code&q=word` opens the list filtered. Back works, and the page refetches when its tab regains focus.

### claude.ai (through Logtracker)

claude.ai keeps nothing on disk, so the chats come from claude.ai's internal API, the way its own page gets them.
claude.ai sits behind Cloudflare, which answers only browsers: this server's own requests get a browser check,
whatever session key they carry. So [Logtracker](../..), a desktop app that is signed in to claude.ai in its
own browser session (Digital → AI → **Connect claude.ai**), fetches for ai-lib:

- Logtracker can reach ai-lib (WSL forwards Windows' localhost), but ai-lib can't reach Logtracker. So Logtracker
  long-polls `GET /api/claude-relay/next` for the requests a scan queues, fetches each from claude.ai, and posts the
  answer to `POST /api/claude-relay/result` (`web/server/lib/ai/claudeRelay.ts`).
- Logtracker polls only while it is signed in, so ai-lib counts as connected while polls keep coming. Settings shows
  the state. Without Logtracker, claude.ai chats come only from exports.

## Stack

It's laid out like `../jerb-applicator`:

- **Astro 7** (`output: 'server'`, `@astrojs/node`) serves `web/pages/index.astro`. The page is one React 19 island (`web/components/App.tsx`).
- **API**: a Hono app in `web/server/app.ts` under `/api/*`, reached through the catch-all `web/pages/[...hono].ts`. The page calls it with Hono's typed client (`web/client/api.ts`).
- **Data**: SQLite (`data/app.db`, one `chats` row per chat with its whole transcript) via better-sqlite3 and Drizzle. The schema is in `web/server/db/schema.ts`, and migrations apply on startup.
- **Importers**: in `web/server/lib/ai/`, one parser per source. `importer.ts` adds and updates chats, and `sources.ts` finds the files.
- **MCP server**: `mcp/server.ts` (stdio). It reads the same database through `web/server/lib`, so it works whether or not the web app is running.

| Path | What |
|---|---|
| `data/app.db` | The chats (git-ignored) |
| `data/settings.json` | Background scan on/off (git-ignored) |

## Running

```sh
pnpm install             # at the repo root: one pnpm workspace
pnpm dev                 # here, in apps/ai-lib: http://localhost:5190
```

`pnpm build && pnpm start` runs the built app on :5190. `pnpm test` and `pnpm typecheck` check the code.
`AILIB_HOMES` (or `AI_HOMES`; path-delimited) replaces the list of home directories that are scanned. The parsers are
`packages/ai-sources`, shared with the desktop app's Digital tab.

## Install and releases

| Where | Branch | |
| --- | --- | --- |
| `~/apps/logtracker/apps/ai-lib`, served at http://ai.localhost | `deploy` | The local install, the one you use. It's a worktree of this repo on the local `deploy` branch, shared with the other web app. The `ai-lib` systemd user service runs the production build (`pnpm start`) on 127.0.0.1:4430 behind Caddy, and it starts with Windows. Its `data/` holds the real library, and Claude Desktop's MCP server uses it. |
| this checkout | `dev` | Development, `pnpm dev` on :5190. Its `data/` is its own. |

**`pnpm release:web`**, run at the repo root on `dev` (`scripts/release-web.ts`; `pnpm release:web ai-lib` releases
only this app):

1. Runs the web apps' and `packages/*`' tests and typechecks.
2. Fast-forwards `deploy` to `dev` in the install, then installs and builds the apps there.
3. Backs up each app's database to `data/backups/app-<date>-<time>-<sha>.db`, keeping the last 10.
4. Restarts the services and waits until they answer.

It fails if the install has local changes, or if `deploy` has commits `dev` lacks.

**One-time setup** on a new machine is `pnpm setup:web` at the repo root (`ops/setup-web.sh`). It:

- Creates the `deploy` branch and the worktree, and builds both apps.
- Copies each app's `data/` from this checkout into it, if the install has none yet.
- Installs `ops/ai-lib.service` (and the other app's) and makes sure a Windows startup shortcut keeps WSL running.
- With sudo: installs the Caddy sites, enables Caddy and turns on lingering.

Useful: `systemctl --user status ai-lib`, `journalctl --user -u ai-lib -f`.

## Claude Desktop (MCP)

Add this entry inside `"mcpServers"` in Claude Desktop's config, next to `jerb-applicator`. This machine's Microsoft
Store build keeps the config in `%LOCALAPPDATA%\Claude-Data\claude_pzs8sxrjxfjjc\claude_desktop_config.json`. Then
fully quit Claude Desktop from the tray icon and reopen it.

```json
"ai-lib": {
  "command": "wsl.exe",
  "args": ["-d", "Arch", "--", "/home/ip/apps/logtracker/apps/ai-lib/node_modules/.bin/tsx", "/home/ip/apps/logtracker/apps/ai-lib/mcp/server.ts"],
  "env": { "AILIB_WEB_URL": "http://ai.localhost" }
}
```

| Tool | Use |
|---|---|
| `list_chats` | Chats newest first, filtered by source, date range or title words, each with a link |
| `search_chats` | Chats whose transcript has every word, each with a snippet and a link to the prompt that matched |
| `get_chat` | One transcript, a page of prompts at a time (`fromPrompt`, `prompts`), with the chat's details (cwd, branch, model) |
| `prompt_activity` | Prompts per day from a date on, and chats per source |
| `scan_sources` | Import new chats now instead of waiting for the background scan |
