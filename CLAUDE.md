# Logtracker

One repo, one pnpm workspace:

- The root is the desktop app (Electron): the tracker's tabs plus the **Logs** tab (the journal and tags panes, which used to be Logcadence: `src/logs/`, `server/logs/`, `server/db/logs/`, `shared/logs/`), the Logs MCP server (`mcp/`) and the capture extension (`extension/`).
- `apps/ai-lib` (ai.localhost) and `apps/youtube-lib` (yt.localhost) are standalone web apps that run as systemd services in WSL. Each has its own CLAUDE.md.

## After changing code

When a turn changes the desktop app's code (`src/`, `server/`, `shared/`, `electron/`, `scripts/`, `mcp/`, `extension/`, migrations, styles), finish by running `pnpm preview` — once, at the end of the turn, after the typecheck and tests pass. It builds the working tree as LogtrackerDev and restarts it on Windows so the change can be tried right away; it closes a running LogtrackerDev first (cleanly), and takes a minute or two. Report if it fails.

Skip it when nothing the desktop app runs changed (docs only, notes, git operations, or changes only under `apps/`, which follow their own CLAUDE.md).

## Databases

The desktop app has three SQLite databases in one data folder (`server/db/paths.ts`): `tracker.db`, and the logs' `content.db` and `events.db`. Each has its own schema and migrations folder (`server/db/migrations/{tracker,content,events}`); `pnpm db:generate` generates all three.
