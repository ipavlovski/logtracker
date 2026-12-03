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
  - **Claude**: a live sync of claude.ai with your session key, which Logtracker provides (see below), plus Claude exports (`data-….zip`, `conversations….zip`) left in Downloads or dropped on the page.
  - **Gemini**: Google Takeout zips (My Activity → Gemini Apps, format JSON) left in Downloads or dropped on the page.
- **When it scans**: the server scans every 10 minutes (Settings can turn that off). The page also scans when opened, and the **Scan** button scans now. An unchanged file is skipped by its fingerprint, so scans are quick.
- **Links**: `/?chat=<id>&turn=<n>` opens a chat at prompt *n*, and `/?source=claude-code&q=word` opens the list filtered. Back works, and the page refetches when its tab regains focus.

### claude.ai (session key)

claude.ai keeps nothing on disk, so ai-lib asks claude.ai directly, the way its own page does, with claude.ai's
session cookie. ai-lib is a web app and can't sign in itself, so the key comes from
[Logtracker](../logtracker): its **Connect claude.ai** sign-in (Digital → AI) saves its key in ai-lib's settings
(`PATCH /api/settings`) when it starts and whenever claude.ai sets the cookie again, as long as claude.ai still
accepts the key. ai-lib has to be running at http://ai.localhost for that; Logtracker retries hourly.

Without Logtracker, paste a key by hand:

1. Open claude.ai, then the developer tools (F12) → Application → Cookies → `https://claude.ai`.
2. Copy the value of `sessionKey` (`sk-ant-sid…`).
3. Paste it in ai-lib's **Settings**.

The key is stored in `data/settings.json` and never sent back to the page. It lasts until you sign out of claude.ai.
When it expires, the scan reports "session expired" and **Connect claude.ai** reappears; paste a new key. You can also
set `CLAUDE_SESSION_KEY` in place of the setting.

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
| `data/settings.json` | Background scan on/off, claude.ai session key (git-ignored) |

## Running

```sh
pnpm install
pnpm import:logcadence   # once: copy the chats out of Logcadence (C:\Users\<you>\Documents\Logcadence)
pnpm dev                 # http://localhost:5190
```

`pnpm build && pnpm start` runs the built app on :5190. `pnpm test` and `pnpm typecheck` check the code.
`AILIB_HOMES` (path-delimited) replaces the list of home directories that are scanned.

## Branches and releases

| Branch | Where it runs | |
| --- | --- | --- |
| `main` | `~/apps/ai-lib`, served at http://ai.localhost | The local install, the one you use. The `ai-lib` systemd user service runs the production build (`pnpm start`) on 127.0.0.1:4430 behind Caddy, and it starts with Windows. Its `data/` holds the real library, and Claude Desktop's MCP server reads it. |
| `dev` | this checkout, `pnpm dev` on :5190 | Development. Its `data/` is its own. |

**`pnpm release`**, run from `dev`:

1. Runs the tests and the typecheck.
2. Merges `dev` into `main` in the install, then installs and builds there.
3. Backs up the install's database to `data/backups/app-<date>-<time>-<sha>.db`, keeping the last 10.
4. Restarts the service and waits until it answers.

It fails if the install has local changes, and it aborts a merge that conflicts. In that case, run `git merge main` here,
resolve the conflicts and release again.

**One-time setup** on a new machine is `pnpm setup:local` (`ops/setup-local.sh`). Run `pnpm import:logcadence`
before it, so the install starts with your chats. The script:

- Creates the worktree and builds it.
- Copies `data/` into it.
- Installs `ops/ai-lib.service` and makes sure a Windows startup shortcut keeps WSL running.
- With sudo: installs `ops/ai-lib.caddy`, enables Caddy and turns on lingering.

Useful: `systemctl --user status ai-lib`, `journalctl --user -u ai-lib -f`.

## Claude Desktop (MCP)

Add this entry inside `"mcpServers"` in Claude Desktop's config, next to `jerb-applicator`. This machine's Microsoft
Store build keeps the config in `%LOCALAPPDATA%\Claude-Data\claude_pzs8sxrjxfjjc\claude_desktop_config.json`. Then
fully quit Claude Desktop from the tray icon and reopen it.

```json
"ai-lib": {
  "command": "wsl.exe",
  "args": ["-d", "Arch", "--", "/home/ip/apps/ai-lib/node_modules/.bin/tsx", "/home/ip/apps/ai-lib/mcp/server.ts"],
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
