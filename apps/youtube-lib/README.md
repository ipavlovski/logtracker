# youtube-lib

A local catalog of the YouTube videos in your playlists, with your own notes, the comments worth keeping, a
category per video and your own tags. It's a grid like YouTube's, grouped by the day each video was added, and each
video has a page with its thumbnail, notes and kept comments. Claude Desktop reads and categorizes the catalog through
an MCP server.

The catalog used to be Logcadence's YouTube tab, and the UI is the same:

- **Search**: words match the title, the channel, the category or the tags. `@name` matches a channel, `$path` the category, `#path` a tag.
- **Filters**: the tree on the left (All videos, Uncategorized, every category path, then every tag path, each with how many videos it shows; ☰ hides it), and the channel bar (click a channel's avatar).
- **Navigation**: Alt+←/→ walk back and forward, Ctrl+J jumps to a date, and Esc on a video goes back to the listing.
- **Categories and tags**: a video has one category (`$build/well`, set on its page) and any number of tags you add yourself (`#to-watch`). Both are paths like `build/well/drilling`, and a filter on `build` includes everything under it. On a category's or tag's listing, **Rename / merge** and **Delete** change it on every video.
- **Notes and comments**: click to write markdown. Images, gifs (stored as mp4) and screen recordings can be pasted or dropped in.
- **Import** (the **+** button): add a playlist by its link, import new videos now, set a YouTube Data API key (for real "added to playlist" dates), and turn the background import on or off.
  - The background import runs when the server starts, then every 3 hours.
  - Thumbnails are downloaded once, into `data/assets`.
- **Links**: `/?v=<id>` opens a video (the MCP tools hand these out). A reload comes back to where you were.

## Stack

It's laid out like `../ai-lib` (and `~/projects/jerb-applicator`):

- **Astro 7** (`output: 'server'`, `@astrojs/node`) serves `web/pages/index.astro`. The page is one React 19 island (`web/components/App.tsx`).
- **Server**: a Hono app in `web/server/app.ts`. It handles `/api/*` and serves the files under `data/assets` at `/assets/*`, reached through the catch-all `web/pages/[...hono].ts`.
- **Data**: SQLite (`data/app.db`) via better-sqlite3 and Drizzle, with the tables `playlists`, `videos`, `images`, `tags` (categories and tags, told apart by `kind`) and `video_tags`. The schema is in `web/server/db/schema.ts`, and migrations apply on startup.
- **Importer**: `web/server/lib/` reads the playlist page, or the Data API when a key is set. See `playlist.ts`, `dataApi.ts`, `library.ts` and `thumbs.ts`.
- **MCP server**: `mcp/server.ts` (stdio). It works on the same database through `web/server/lib`, whether or not the web app is running.
- **ffmpeg** converts animated gifs to mp4. It uses the one on `PATH`, or `FFMPEG_PATH`. Without it, gifs are kept as they are.

| Path | What |
|---|---|
| `data/app.db` | The catalog (git-ignored) |
| `data/assets/` | Thumbnails and pasted images (git-ignored) |
| `data/settings.json` | Background import on/off, the Data API key (git-ignored; the key never reaches the page) |

## Running

```sh
pnpm install             # at the repo root: one pnpm workspace
pnpm dev                 # here, in apps/youtube-lib: http://localhost:5200
```

`pnpm build && pnpm start` runs the built app on :5200. `pnpm test` and `pnpm typecheck` check the code.

## Install and releases

| Where | Branch | |
| --- | --- | --- |
| `~/apps/logtracker/apps/youtube-lib`, served at http://yt.localhost | `deploy` | The local install, the one you use. It's a worktree of this repo on the local `deploy` branch, shared with the other web app. The `youtube-lib` systemd user service runs the production build (`pnpm start`) on 127.0.0.1:4440 behind Caddy, and it starts with Windows. Its `data/` holds the real catalog, and Claude Desktop's MCP server uses it. |
| this checkout | `dev` | Development, `pnpm dev` on :5200. Its `data/` is its own. |

**`pnpm release:web`**, run at the repo root on `dev` (`scripts/release-web.ts`; `pnpm release:web youtube-lib` releases
only this app):

1. Runs the web apps' and `packages/*`' tests and typechecks.
2. Fast-forwards `deploy` to `dev` in the install, then installs and builds the apps there.
3. Backs up each app's database to `data/backups/app-<date>-<time>-<sha>.db`, keeping the last 10.
4. Restarts the services and waits until they answer.

It fails if the install has local changes, or if `deploy` has commits `dev` lacks.

**One-time setup** on a new machine is `pnpm setup:web` at the repo root (`ops/setup-web.sh`). It:

- Creates the `deploy` branch and the worktree, and builds both apps.
- Copies each app's `data/` from this checkout into it, if the install has none yet.
- Installs `ops/youtube-lib.service` (and the other app's) and makes sure a Windows startup shortcut keeps WSL running.
- With sudo: installs the Caddy sites, enables Caddy and turns on lingering.

Useful: `systemctl --user status youtube-lib`, `journalctl --user -u youtube-lib -f`.

## Claude Desktop (MCP)

Add this entry inside `"mcpServers"` in Claude Desktop's config, next to `jerb-applicator`. This machine's Microsoft
Store build keeps the config in `%LOCALAPPDATA%\Claude-Data\claude_pzs8sxrjxfjjc\claude_desktop_config.json`. Then
fully quit Claude Desktop from the tray icon and reopen it.

```json
"youtube-lib": {
  "command": "wsl.exe",
  "args": ["-d", "Arch", "--", "/home/ip/apps/logtracker/apps/youtube-lib/node_modules/.bin/tsx", "/home/ip/apps/logtracker/apps/youtube-lib/mcp/server.ts"],
  "env": { "YTLIB_WEB_URL": "http://yt.localhost" }
}
```

It replaced Logcadence's MCP extension for videos.

| Tool | Use |
|---|---|
| `list_categories` / `list_tags` | Every category or tag path with its video count |
| `list_videos` | Videos newest first, paged. Filter by uncategorized, category or tag subtree, channel, added date range or text, and pick the fields to return |
| `get_video` | One video with its notes and kept comments |
| `set_category` | Set (or clear) videos' category in bulk |
| `set_tags` | Tag videos in bulk (`add` to their tags, or `replace` them); tags are the user's own, so only on request |
| `move_tag` / `delete_tag` | Rename (merging) or remove a category or tag subtree on every video (`kind` says which) |
| `import_playlists` | Import new videos now |
