# logtracker

Logtracker is an activity tracker and journal that runs in the background: the **logs** (a journaling knowledge base,
which used to be logcadence), computer activity, travel, daily checklists, tasks and their progress, a calendar,
finances, communications and digital activity (Chrome, YouTube, AI chats).

The repo is one pnpm workspace:

- the root: the desktop app (Electron), with the Logs MCP server (`mcp/`) and the capture extension (`extension/`)
- [`apps/ai-lib`](apps/ai-lib): every AI chat with its transcript, a web app at http://ai.localhost
- [`apps/youtube-lib`](apps/youtube-lib): the YouTube catalog, a web app at http://yt.localhost
- [`packages/ai-sources`](packages/ai-sources): where the AI apps keep their chats and the parsers for them, shared
  by the desktop app's Digital › AI and ai-lib

Logcadence split into logtracker, ai-lib and youtube-lib in October and November 2026 and was merged back on
2026-12-03, with the history of all four, and released as 0.4.0. The old logtracker repo is archived on GitHub as
`ipavlovski/logtracker-split`; this repo was `ipavlovski/logcadence`. Stack: TypeScript, React + CSS modules (Vite), Hono, SQLite via drizzle
(better-sqlite3), Electron; the web apps are Astro. See [PROJECT.md](PROJECT.md) for the product spec.

## Run

```sh
pnpm install
pnpm dev            # API on :3012, web on http://localhost:5175
pnpm test           # the desktop app; pnpm test:all and pnpm typecheck:all take in apps/ and packages/ too
pnpm lint           # eslint on the desktop app (correctness rules; layout is not linted)
pnpm dev:electron   # desktop app with the renderer from Vite, on the repo's data/ (restart it after electron/ or server changes)
pnpm preview        # builds LogtrackerDev and (re)starts it on Windows (see Desktop app)
pnpm seed           # optional: sample log entries, only into empty logs
```

Data lives in one folder (`data/` under `pnpm dev`; `Documents\Logtracker` in the desktop app, `Documents\LogtrackerDev`
for LogtrackerDev; `LOGTRACKER_DATA_DIR` overrides both):

| path | contents |
| --- | --- |
| `db/tracker.db` | the tracker's tabs |
| `db/content.db` | the logs: entries, nodes, tags, images |
| `db/events.db` | the logs: an append-only record of every change (`{node_id, op, payload}`) |
| `journals/YYYY_MM_DD.md` | the logs: a markdown mirror of each day, its notes and then its entries (the database is the source of truth) |
| `assets/` | the logs: pasted images, gifs and videos |
| `assets-removed/` | files no image points to any more (their image, node, entry or board was deleted): set aside at start, deleted 30 days later |
| `gps/`, `media/tasks/`, `google.json`, `gps-drive.json` | raw GPS days, task attachments, the Google Drive login and GPS folder |

Each database has its schema and migrations (`server/db/schema.ts` and `server/db/logs/{content,events}-schema.ts`;
`server/db/migrations/{tracker,content,events}`). After changing one: `pnpm db:generate`; migrations run on start.

## Tabs

`Ctrl+1` … `Ctrl+9` and `Ctrl+0` switch between them, in this order (the logo is the Dashboard).

`Ctrl+Shift+P` opens the **command palette**: type to go to a tab, run an action (Settings, themes, shortcuts, undo)
or search every tab at once: entries, tasks, events, transactions, messages, pages visited, videos, AI chats and
places. Enter opens what was found in its tab, on its day.

**Tags and categories** are one list for the whole app (they are the Logs tab's own). An entry carries them, and so
does every row of the other tabs: tasks, progress notes, checklists, calendar events, transactions, messages, Chrome
visits, YouTube watches, AI chats, map trips, and computer time per 5-minute slot. A tag is a path (`project/house`);
a row can also be filed under one category. Untagged table rows show **+ tag** on hover; a click on a row's tags
edits them. In Communications, Digital activity and Finance, rows have a checkbox (Shift+click takes the rows
between; the header's takes everything listed, so everything a search or filter found): a bar then adds tags to
the picked rows, takes tags off them or files them under a category, as one step to undo. A tag opened in Logs lists its entries and, under them, what the other tabs hold under it. Settings →
Tags gives a tag its colour (what is under it follows), hides, renames, merges and deletes tags; Settings → Rules
tags what comes in (a visit whose address contains `github.com`, a payee, a channel…). Renaming, merging or deleting
a tag carries to everything that carried it. Projects (before 0.5) became tags `project/<title>`.

- **Dashboard**: charts. Computer activity and travel for the last 7 days; a year of AI prompts, web pages and YouTube
  videos as heatmaps; four weeks of progress (one row per tag, one dot per day with tasks ticked or progress notes
  written); tasks done this week, what's coming up in the calendar and this month's spending.
  Above them, the day's **checklists**, grouped by their first tag, with counters that can count on their own (AI
  prompts sent, YouTube videos watched, web pages visited, tasks done), each with its run of days and its share of
  the last 30. Changing a counter's target starts a new count from today: past days keep the target they had, and
  an archived list stays on the days before it was archived.
- **Logs**: the journal and its tags, below.
- **Images**: reference boards, in the manner of PureRef. Paste (`Ctrl+V`) or drop images, gifs and videos anywhere
  on a board, or pull in images that entries already hold (**From Logs…**: the same file, not a copy). The wheel
  zooms at the pointer, the middle button or Space pans; drag to move, the corner handle to size, a drag on empty
  board to select several. A right click packs, aligns and evens out a selection, rotates, flips, stacks and locks it,
  or files it as an entry in Logs: the day suggested is the one the images were added on, and they stay on the board
  unless you say otherwise. Several boards, as tabs above, each with its own tags. Everything is undone with `Ctrl+Z`.
  An image address dropped from a web page is fetched by the app, so sites that refuse other pages their images
  work too. In Logs, an image's **▦** sends it to a board.
- **Tasks**: every task is its own card with its tags (click them to change them), under a heading per day it
  was added: newest day first, each day's tasks in the order they were added (**by project** groups them by
  project instead). The projects at the left, those of the entries and of the tasks, show only one's tasks. An entry
  in Logs titled `TASK: …`, `NEXT: …` or `DONE: …` is a task here too: ticking, renaming or dating it changes the
  entry, and × only takes that word off its title. **TASK**, **NEXT** and **DONE** at the top show only those (pick
  several to see them together); a ticked task counts as DONE, and reopening a `DONE: …` entry titles it `TASK: …`. Enter adds another task with the same tags, kept once it has text; Backspace on an empty task deletes
  it, a click on the bullet ticks it. Pointing at a task shows its due date to set; one that has passed is red. The
  "progress today" line at the bottom logs a progress note under the chosen tag, and lists today's notes to reword or
  remove. **+ task**, or
  pasting (Ctrl+V) anywhere in the tab outside a text box, opens the new-task composer: pasted text fills it, pasted
  screenshots, GIFs and videos are attached, and its tags are typed there. Pasting a picture or video
  into a task attaches it to that task; thumbnails open full size, and × removes one.
- **Communications**: what was sent (and, toggled, received), by day: SMS Backup & Restore XML (texts and calls),
  picture, group and RCS messages included, for their text), WhatsApp "Export chat" `.txt` files and `.mbox` mail
  (Gmail Takeout; headers and the start of the body: the plain-text part of a multipart message, base64 and
  quoted-printable decoded), plus calls and messages logged by hand. Set your WhatsApp name and email addresses under
  **me** first, so outgoing can be told from incoming. A message is known again by its number or address, time and
  text, so a backup made after a contact was renamed adds nothing twice. The newest 500 are listed; **Show older**
  reads on. A click on a name opens everything exchanged with that person as a conversation, oldest first, yours on
  the right; **people** lists who the range's messages and calls were with, the most first. **merge…** there makes
  one contact of the names, numbers and addresses that are one person: the list then counts them as one, a
  conversation shows them all, and a search finds them by the contact's name. The contact's name and what it is
  made of are at the top of its conversation, where one can be taken out again. Exports are read as they are
  uploaded, not held in memory, up to 4 GB.
- **Digital activity**:
  - **Chrome**: timestamp, title, url, read from each Chrome profile's `History` file (on a copy, as Chrome keeps it
    locked) under every Windows profile and the WSL home, incrementally from the last visit seen. Chrome keeps about 90
    days, so regular scans keep the whole history. A profile that was reset (its visits numbered from 1 again) is read
    from its start, without adding what is here already.
  - **YouTube**: timestamp, channel, title, url: watch pages from the Chrome history (channels looked up through
    YouTube's oEmbed, no API key) and Google Takeout's watch history (drop it on the tab), which has channels and other
    devices. Visits to one video within 30 minutes are one watch.
  - **AI**: timestamp, AI/model, title, url: Claude Code, Antigravity, claude.ai exports or live sync in the desktop
    app, Gemini Takeout, read with ai-lib's parsers (`packages/ai-sources`). What each chat was and its prompts (up to
    1,000 characters each) are kept, not the replies; **prompts** shows them under each chat, and the search matches
    them too. The title and each prompt open the chat in its desktop app: claude.ai chats with
    `claude://claude.ai/chat/<id>` (Claude Desktop); Claude Code sessions in Claude Desktop's Code tab, with
    `claude://code/continue?session=local_…` for one it started and `claude://resume?session=<id>` (which imports
    it on the first open) for one from VS Code or a terminal; Antigravity chats with `antigravity://open`, which only
    brings the app forward (it has no link to one conversation). Gemini web chats have no link: Takeout keeps no
    conversation id. **transcript** opens the chat in ai-lib (both key chats as `source:externalId`).
  Chrome and AI are scanned 10 s after start and every 15 minutes; **Scan** does it now. A day, the **week** or the
  **month** up to it is listed. Above the Chrome and YouTube lists are the range's most visited sites and most
  watched channels with their counts; a click lists only that one.
- **Activity**, **Map**: below.
- **Calendar**: a **month**, a **week** or a **day** of events, and the picked day's agenda. Week and day show the
  hours: drag an event to another time or day, its lower edge to make it longer or shorter, and double-click an
  hour to add one there. In the month, drag an event to another day; double-click a day to add an event. A repeat's
  occurrence can be changed, moved or deleted **on its own** (the editor asks: every occurrence, or only this one;
  dragging moves only the one dragged): it leaves the series, which keeps the rest. An event can
  repeat every day, week, month or year, or every so many of them (every 2 weeks); a monthly one on the 31st skips
  shorter months, a yearly one on February 29th falls in leap years only, and an all-day repeat stays on its days when
  the clocks change. Events are coloured by their first tag, and the month can show one tag's events only. Tasks show
  on the day they are due. An event can **remind**: at the start, or minutes, hours or days before, as a desktop
  notification and a notice in the window, while the app runs (in the tray too). **Import…** adds the events of an
  `.ics` file (Google Calendar, Outlook; importing the same file again brings its events up to date and adds nothing
  twice; repeats the app has no form for, such as "the second Tuesday", come in as their first occurrence only) and
  **Export** writes every event as one.
- **Finance**: transactions by month with totals by category and by tag; expenses logged by hand; bank statements
  imported from CSV or OFX/QFX (a bank's "Quicken" or "Money" download, which needs no columns set; in a CSV, date, description and amount, or debit + credit columns, are detected; a preview shows what's new,
  and lines imported before are left out); scheduled payments, which log a transaction and move to their next due date
  when marked paid (a monthly one due on the 31st falls on the 28th in February and on the 31st again in March).
  Imported lines take the category their payee last had, whichever way it got it; the same shop under another branch
  or reference number counts as the same payee. In the import dialog the columns, the order of day and month, and
  whether spending is written as positive can be set; an account's next statement with the same columns is read the
  same way. The month can be narrowed to one account or to a search, and the totals follow. A click on a payee edits
  the transaction, or the scheduled payment. A transaction marked **a transfer between my accounts** (paying off the
  card, moving to savings) counts as neither spent nor earned. **Budgets…** gives a category what it may cost a
  month: its bar then shows what was spent of that, red once over. **Twelve months** shows money out and in for the
  year up to the month shown; a click opens a month. A category is a tag, `spend/<category>`: it has a colour, can
  be renamed or merged in Settings → Tags, and shows in Logs with everything else under it. Each account has its
  currency; totals are in the default currency (Settings), with what was spent in others listed beside them, not
  added in.

The **Activity** tab shows computer use for a day. While the desktop app runs it polls the OS's time since the last keyboard/mouse input every 5 s (Electron's `powerMonitor.getSystemIdleTime`, so no native hooks; it can't tell the mouse from the keyboard) and stores spans of input in `activity_spans`: input less than a minute apart is one span, a locked screen doesn't count, and sleep ends the spans. It also stores when it was recording, so idle time reads differently from time the app was closed. The tab bins the day into 5-minute slots (input minutes per slot), groups input into sessions (pauses under 20 min stay inside a session, sessions with under 10 min of input are dropped, one that runs over midnight being judged on the whole of it; named morning/afternoon/evening/night by their midpoint; click a session's band or table row to zoom the chart into it at 48 slots, or 4 hours, across, scrolling sideways when it's longer), and shows the last 14 days as strips. Drag across the bars to select slots and tag them (or untag them), or tag a whole session from its row; the slots take the tag's colour, with a tag lane under the bars and the day's input totalled per tag. **By tag** adds it up over the 7 or 30 days up to the day shown: time per tag, its share, and what was left untagged. **+ time away from the computer** puts in work done elsewhere (a meeting, a site visit) by hand, under a tag: it counts as activity. Under the chart, **the day across the tabs** draws the day on one timeline, a lane each: at the computer, where (the Map's stays and trips), calendar events, and pages, videos, AI prompts and messages as marks at their minute; a lane's name opens its tab on that day. `pnpm dev` doesn't record; the tray menu can pause recording.

The **Map** tab turns a day of GPS into a timetable of stays and trips (the day is shared with Activity). Drop GPSLogger files (`YYYYMMDD.zip` or `.gpx`) into the data folder's `gps/` (`LOGTRACKER_GPS_DIR` overrides), or connect a Google Drive folder with the ⚙ button: the server classifies new and changed files at startup and on **Scan**. Staying within 120 m for 5+ minutes is a place; the place slept at (around 03:00) is the homebase **A**, others are **B**; trips between them are **A→B**, **B→B**, **B→A**, or **A→A** for a round trip without a stop, and missing data shows as gaps, except where the logger went quiet and came back at the same place (a phone indoors overnight): that is a stay there. Rows tile the day, so the durations sum to 24 h (23 or 25 on the days the clocks change). Places are shared across days and can be named by clicking them; a place can be made the day's homebase (a hotel while travelling). Rows can be grouped into trips: click a row, Shift+click another to select the rows between, and press the **+** that appears in the unlabelled first column; the trip shows as a bracket there (overlapping trips merge). Click a bracket to select its trip and **×** to remove it, or tag it next to the legend (the bracket takes its first tag's colour; merged trips keep their tags). Trips are stored as time ranges, so they survive the day being classified again. A block can run over several days (**through** a later date: a holiday, a work trip), and shows on each of them. A selected row can be **split** at a time (the drive there and the walk after it, read as one trip), and the halves labelled apart; **join** undoes it. The aim is that every block of time is accounted for: a block (one row or several) counts once it has a tag or a note, and a stay counts when its place has a tag (a place's tags, set under **Places**, say what time there is for: home, work, the gym). The **For** column shows what each row is filed under, the header how much of the day is; ‹ **open** › jumps to the nearest day with time still open, and **Year** draws every day of a year by its share accounted for. What the classifier got wrong can be put right for a stretch of rows with **This was really…**: a stay at a place, a trip, or no data; corrections are kept as time ranges (marked `?`→ corrected in the table, removable), so they hold when the day is read again. **Places** lists every place with its visits and time, to name, tag, merge into another (a place found twice) or delete. The map uses free OpenFreeMap tiles with deck.gl layers on MapLibre (kept on 5.x until deck.gl supports MapLibre 6).

## The Logs tab

The logs are a journaling knowledge base with two panes, **canvas | tags** (`src/logs/`, `server/logs/`, the API at
`/api/logs`). The journal is the canvas's first tab: today, pinned days and a preview day. A day is its **notes** (a
text editor) with its entries under them. The tags pane shows entries by their metadata. While the tab is open, the app's top bar holds search (`Ctrl+Shift+F`), image mode (`Ctrl+I`), the
logs' shortcut list (`Shift+?`) and the **Logs settings**.

- **Notes**: each day has one raw text, written in an editor above its entries (CodeMirror: several carets, `Ctrl+D`,
  moving and duplicating lines, find and replace with `Ctrl+F`, lists that continue). It saves by itself a moment
  after typing stops, and keeps its undo history while the app runs. `Ctrl+E` puts the caret in it and `Ctrl+M`
  maximizes it; the bar under it resizes it. **Filing** (`Ctrl+Shift+E`, or *File as entry*) turns the selected text,
  or the paragraph at the caret, into an entry: first line as the title, then category and tags; the text leaves the
  notes. Search (`Ctrl+Shift+F`) finds notes too, from an index of every title, node and note (words of three
  letters or more; shorter ones are looked for the slow way). Notes have no category, tags or images, and aren't in
  the tags pane.
- **Calendar**: a click on the open day's tab. A day's dot says how far it is processed: green when its notes are all
  filed and every entry has a project, yellow when entries are missing projects, orange when notes are left, red when
  both. Archived entries don't count.
- **Entry**: belongs to a day, has a title, at most one category and any number of tags. Its content is in child
  **nodes** (markdown and an image gallery); edits are saved a moment after typing stops and when editing ends (one
  undo step per stretch of typing).
- **Tag**: a `/`-separated path (`system/windows/powertoys`); ancestors are implicit, and tags no entry uses are pruned.
- **Project**: a path too (`tidewater/quote-request`), at most one per entry. In the tags pane, a project lists its
  sub-projects under its name, each depth on a line of its own (`project [1]` has one project nested in it): a click
  shows only that one's entries, and a second click (or *All*) the whole project. **rename**, **merge**, **move** (the
  selected entries, to another project or a new one) and **delete** act on the project shown, and a right-click on a
  sub-project has them too. They carry its sub-projects along, and its tasks; renaming onto a project that exists
  merges the two, and deleting one keeps its entries and tasks. `Ctrl+Z` takes any of them back.
- **Archive**: entries and nodes can be archived; the tags pane hides them unless “archived” is on.
- **App shortcuts** (`Ctrl+Shift+?`) draws an app's hotkeys on a keyboard, from entries tagged `shortcuts/<app>`, one
  per line: `- ctrl+shift+s -> save as`.

**Keyboard**: the logs' shortcuts work while the tab is open; the app's own (`Ctrl+1` … `Ctrl+0`, `Ctrl+,`, `Ctrl+/`)
win. `Alt+1` / `Alt+2` focus the canvas / tags pane and `Ctrl+T` minimizes or restores the tags pane. On the journal,
`Ctrl+[` / `Ctrl+]` step the day, `Alt+←` / `Alt+→` go back and forward through the days shown, and `Ctrl+.` folds or
unfolds the day's entries.

**Export / import**: an export is one zip of the logs: `manifest.json`, one NDJSON file per table under `tables/`, and
the media under `assets/` (format in `server/logs/lib/transfer/format.ts`; zip64, so many GB are fine; the journal
mirror is rebuilt on start). Logs settings → Data exports (or `GET /api/logs/export`, `?assets=0` without media;
`pnpm export:data`). An export imports only into empty logs: Logs settings → Import (built in the data folder's
`.logs-import`, moved in when the app restarts; logs files it replaces are moved aside into `logs-before-import-…`),
or `pnpm import:data <export.zip> [--data-dir <dir>]` with the app not running on that folder. Exports made by
logcadence import as they are.

**A journal kept in a text file** (one file per year, each day under a line of dashes and its date, `Sep 1, 2026`)
becomes the days' notes with Logs settings → *Import a year's journal file*: it shows what it found first (days,
dates that appear twice, date lines without the dashes), keeps notes a day already has unless told to replace them, and
leaves the file alone. A date that appears twice gets both texts.

**Capture extension** (`extension/`, Manifest V3, no build step): sends a screenshot of the page with its url, title
and favicon to the running app, which makes it an entry of today; capturing a page again adds the new screenshot.
Sites with a **handler** (`shared/logs/handlers.ts`, and the extension's `common.js` / `background.js`) are captured
their own way: a Reddit post scrolled and stitched with its subreddit, author and points; a Facebook Marketplace
listing with its price and seller. YouTube, TikTok and Instagram pages go to SEO Dashboard (`../seo-dashboard`) instead.

1. `pnpm preview` copies `extension/` to `%LOCALAPPDATA%\LogtrackerChromeExtension` (Chrome on Windows doesn't load an
   unpacked extension reliably from a WSL path).
2. In Chrome, `chrome://extensions` → **Developer mode** → **Load unpacked**, and pick that folder. After a change,
   its reload button picks it up.
3. In the popup, **Send to** picks Logtracker (port 3012) or LogtrackerDev (3013).

`Alt+Shift+S` opens the popup; `Alt+Shift+D` captures right away. It POSTs to `http://127.0.0.1:<port>/api/logs/capture`
with an `x-logcadence-capture` header (the protocol's name, which SEO Dashboard checks too), which a web page can't add
to a request to another origin.

**MCP server** (`mcp/`): Claude Desktop can list the logs' tags and categories, rename tags, and read or add to a
day's notes (`list_tags`, `list_categories`, `move_tag`, `get_day_notes`, `append_day_notes`) through the running app. `pnpm build:mcp` packs it as `release/logtracker-logs.mcpb`,
installed in Claude Desktop (Settings → Extensions) as **Logtracker logs**; its port setting is 3012 (Logtracker) or
3013 (LogtrackerDev). After a change to `mcp/`, build it again and reinstall it there.

## Desktop app

The desktop app (Windows) is Electron around the same code: the main process runs the API server in-process on
`127.0.0.1:3012` (LogtrackerDev: 3013) and the window shows the web app from it.

- **Tray**: closing the window hides it; the app keeps running in the tray, recording and importing. The tray menu opens
  the window, pauses activity recording, turns **Start with Windows** on or off (it then starts hidden) and quits. A
  second launch brings the window back.
- **Data folder**: `Documents\Logtracker` (Settings shows it; `%APPDATA%\Logtracker\config.json` records it). On a
  first start the app creates it, and if it finds the split apps' data (`%APPDATA%\Logtracker\data`, a Logcadence
  library) it copies that in once, leaving the originals as they were (`electron/firstRun.ts`,
  `electron/mergeData.ts`). On this machine that ran on 2026-12-03, and the old folders have since been deleted.
- **Backups**: the three databases are copied to the data folder's `backups/<time>-<reason>/` once a day while the app
  runs and before a new version migrates them (`server/db/backup.ts`); the newest 14 of those are kept, and ones made
  by hand (Settings → Backups → **Back up now**) stay. **Restore…** there restarts the app into a backup; the
  databases it replaces become a "before a restore" backup. Pasted media, GPS files and journals are not in a backup.
- **Local API only**: the server answers requests addressed to `127.0.0.1`/`localhost` that come from the app's own
  page, a browser extension, or a program (the MCP server, `curl`); requests from other web pages are refused
  (`server/lib/guard.ts`). The Google Drive tokens in `google.json` are encrypted with the Windows account's key.
- **Imports off the main thread**: big files (an SMS backup, an mbox, a Takeout, a Claude export, Chrome's History)
  are read on a worker thread (`server/lib/jobs/`), so the window and the activity recorder keep going; the rows are
  written back on the main thread. If the worker can't start, the same code runs on the main thread.
- **Themes**: eight built in (`src/themes/themes.ts`), "follow the system", and your own: a `.json` per theme in the
  data folder's `themes/` (its `README.txt` lists the colours). Ctrl+Shift+T opens the picker, which tries a theme on
  as you move through the list. A theme is a set of CSS variables; `data-theme` on `<html>` is its kind (dark/light).
- **Undo and redo**: Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y) undo and redo the last change in the open tab; a delete shows
  a toast with Undo instead of asking first. The server records the inverse of each change the window sends with SQLite
  triggers (`server/lib/undo.ts`, `server/routes/undo.ts`), one step per request, one stack per tab, kept until the app
  closes. Imports, scans, backups and typing in a day's notes (the editor has its own history) are not steps.
- **Imports**: every file brought in (a statement, a message backup, a Takeout, a calendar file) is listed under
  Settings → Imports with what it added; **Remove** takes out what is still there of it (rows changed or tagged
  since go too), and can be undone.
- **Log**: what the app does in the background goes to `%APPDATA%\Logtracker\logs\main.log` (Settings → Data shows it).
- **ai-lib**: claude.ai answers only browsers, so while signed in to claude.ai (Digital → AI) the app fetches claude.ai
  for [ai-lib](apps/ai-lib)'s live sync: it long-polls ai-lib (`127.0.0.1:4430/api/claude-relay/next`) for requests,
  fetches each through its session (GETs of claude.ai's `/api/` paths only) and posts the answers back
  (`electron/claudeWeb.ts`). ai-lib not running is looked for again every 30 s.
- **Dev previews**: `pnpm preview` (from WSL or Windows) builds the working tree as **LogtrackerDev** into
  `%LOCALAPPDATA%\Programs\LogtrackerDev`, closing a running one first (gracefully, so the database is closed), and
  starts it, and copies the capture extension (see the Logs tab). It has its own settings (`%APPDATA%\LogtrackerDev`),
  data folder (`Documents\LogtrackerDev`), port 3013 and no auto-update.
- **Versions**: releases are `X.Y.Z`; dev builds are numbered after the release they follow (with main at 0.5.0 they are
  0.5.0.1, 0.5.0.2, …; `shared/versions.ts`). Previews are labelled with the dev build they lead up to (`0.5.0.1-preview`).
- **Releases**: `pnpm release:dev` tags dev builds (GitHub pre-releases), `pnpm release` tags releases (fast-forwarding
  `main` to `dev`), and a pushed tag runs `.github/workflows/release.yml`, which builds the installer and publishes it
  to the GitHub Releases of `ipavlovski/logtracker`. Installed apps update from there (dev builds only from the
  Updates window). The installer is unsigned, so SmartScreen asks for "More info → Run anyway" on first install.

## The web apps

[ai-lib](apps/ai-lib) and [youtube-lib](apps/youtube-lib) run in WSL as systemd user services behind Caddy, from one
install: `~/apps/logtracker`, a worktree on the local `deploy` branch (`main` stays the desktop app's release branch).

| app | url | service port | dev |
| --- | --- | --- | --- |
| ai-lib | http://ai.localhost | 4430 | `pnpm -C apps/ai-lib dev` (5190) |
| youtube-lib | http://yt.localhost | 4440 | `pnpm -C apps/youtube-lib dev` (5200) |

`pnpm release:web [ai-lib|youtube-lib]` (on `dev`, committed) runs the apps' tests, fast-forwards `deploy` to `dev` in
the install, installs and builds, backs up the databases (`data/backups/`, the last 10) and restarts the services.
Each app's data (`~/apps/logtracker/apps/<app>/data/`) stays in the install and is never committed. The services and
Caddy sites come from each app's `ops/`; `pnpm setup:web` (`ops/setup-web.sh`) sets the whole install up on a new
machine. Useful: `systemctl --user status ai-lib youtube-lib`, `journalctl --user -u ai-lib -f`.

Each app has an MCP server for Claude Desktop, entered by hand in `mcpServers` of its config (this machine's Microsoft
Store build: `%LOCALAPPDATA%\Claude-Data\claude_pzs8sxrjxfjjc\claude_desktop_config.json`). They run from the install
through `wsl.exe`:

```json
"ai-lib": {
  "command": "wsl.exe",
  "args": ["-d", "Arch", "--", "/home/ip/apps/logtracker/apps/ai-lib/node_modules/.bin/tsx", "/home/ip/apps/logtracker/apps/ai-lib/mcp/server.ts"],
  "env": { "AILIB_WEB_URL": "http://ai.localhost" }
},
"youtube-lib": {
  "command": "wsl.exe",
  "args": ["-d", "Arch", "--", "/home/ip/apps/logtracker/apps/youtube-lib/node_modules/.bin/tsx", "/home/ip/apps/logtracker/apps/youtube-lib/mcp/server.ts"],
  "env": { "YTLIB_WEB_URL": "http://yt.localhost" }
}
```

Their tools are listed in each app's README. Claude Desktop picks up a change after it is quit from the tray and
reopened.

## On this machine

| What | Where |
| --- | --- |
| Logtracker (release, auto-updates) | `%LOCALAPPDATA%\Programs\Logtracker`, port 3012, data `Documents\Logtracker` |
| LogtrackerDev (`pnpm preview`) | `%LOCALAPPDATA%\Programs\LogtrackerDev`, port 3013, data `Documents\LogtrackerDev` |
| Capture extension | Chrome, loaded unpacked from `%LOCALAPPDATA%\LogtrackerChromeExtension` |
| Web apps | `~/apps/logtracker` (branch `deploy`): http://ai.localhost (4430), http://yt.localhost (4440) |
| Claude Desktop MCP | the **Logtracker logs** extension; `ai-lib` and `youtube-lib` in its config |
| This checkout | `~/projects/logtracker`, branch `dev`; GitHub `ipavlovski/logtracker` |

## Layout

```
electron/        desktop app: main process (runs the server, records activity), tray, preload bridge, updater,
                 claude.ai sign-in, the first start's data merge; logs/: logs export, import and its worker
shared/          domain types, dates, ids, activity binning, checklists, desktop bridge types, versions
  logs/          the logs' types, tag paths, queries, capture handlers
server/
  db/            paths.ts (the data folder), the tracker schema, logs/ (the logs' schemas), migrations/ per database
  lib/           activity recorder, taxonomy (tags and categories on every tab's rows, rules), undo, checklists, tasks, calendar, settings
  lib/gps/       GPS classification and Google Drive import (lib/gdrive/)
  lib/finance/   statements (csv.ts) and the ledger
  lib/comms/     message importers (parsers.ts) and storage
  lib/digital/   Chrome history and YouTube watches
  lib/ai/        AI history importer and claude.ai live sync (parsers in packages/ai-sources)
  logs/          the logs' API (/api/logs) and its lib: queries, tag operations, event log, markdown mirror, transfer
  routes/        Hono routes; `AppType` feeds the typed `hc` client
src/
  components/    one folder per tab; Tab/ holds the shared tab layout, Taxonomy/ the tag cell, field and filter
  state/         small stores: open tab and prefs, the day shared by Activity and Map, taxonomy, history (undo), updates
  logs/          the Logs tab: Logs.tsx, its components, stores and shortcuts
mcp/             the Logs MCP server
extension/       the capture extension
scripts/         build, dev, preview, release (desktop and web), logs data export / import / seed, ffmpeg fetch
apps/            ai-lib, youtube-lib (web apps)
packages/        ai-sources (AI chat sources and parsers)
docs/logs/       logcadence's README from before the merge (its history: the splits, the old library)
```
