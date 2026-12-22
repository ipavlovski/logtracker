# LOGTRACKER

- purpose: activity tracker and journal (the logs)
- history: logcadence (the journal) split into logtracker, ai-lib and youtube-lib (2026-10/11);
  merged back on 2026-12-03, with logtracker as the app and logcadence as its LOGS tab
- a desktop app that normally runs in the background
  closing the window minimizes it to the tray; quit from the tray menu
  recording and imports keep going while the window is closed
- ai-lib (ai.localhost) and youtube-lib (yt.localhost) stay web apps, in the same repo (apps/)
  for browsing AI chats and YouTube videos without the desktop app, or next to it
  the AI chat parsers are one package (packages/ai-sources), shared by the desktop app and ai-lib


## UI DESCRIPTION
- one window, tabs in the title bar, one tab at a time (ctrl+1 … ctrl+0)
- dashboard is the primary/default tab
- tab order: dashboard (the logo), logs, images, tasks, comms, digital, activity, map, calendar, finance


## PROJECTS
- what activities are for; managed in Settings → Projects, or made while adding a task
- tasks and progress notes belong to a project (deleted with it)
- tagged with a project (untagged when it is deleted): checklists, map trips (later: 2 levels of map groups),
  activity in 5-minute slots, digital activity (chrome, youtube, ai), comms, finance transactions, calendar events


## TABS

### DASHBOARD
- graphic charts only
  computer activity and travel for the last 7 days (bars)
  AI prompts, web pages, YouTube videos for up to a year (heatmaps)
  progress: one row per project, one circle per day with progress (tasks ticked, progress notes), last 4 weeks
  tasks done this week, upcoming events, this month's spending

### LOGS
- knowledge base, similar to logseq (logcadence, merged in)
- 2-pane journaling: canvas (days) / tags (queries)
- every item is an entry: a title, one category, any number of tags, a day, and child nodes that hold
  its content (text, images, gifs, videos); the canvas shows days, the tags pane shows entries by their metadata
- search, image mode and the logs' own settings sit in a bar above the panes

#### UI DESCRIPTION
- each pane can have multiple tabs; each has a primary tab that can't be closed
  - canvas: Today (always today), pinned days, and a preview day tab
    - opening a day shows it in the preview tab (replaced by the next day opened); double-click (or ctrl+click a date) pins it
    - tabs read "2026-11-08 Sun"; a day lists its entries under their categories
  - tags: the preview tab, then queries pinned in tabs of their own
    - any click on an entry's metadata (tag, category) retargets the preview; double-click (or ctrl+click) pins it
    - an empty preview is the browser: categories and the tag tree, with counts
    - a query shows as a list of entries, by day

#### SHORTCUTS
- they work while the logs tab is open; the app's own (ctrl+1 … ctrl+0, ctrl+, ctrl+/) win
- search/spotlight
  - ctrl+f -> search within pane
  - ctrl+shift+f -> search within all DB
  - ctl+k -> tag search (spotlight view)
  - ctrl+shift+k -> 
- editing
  - selection/editing/etc.
- navigation
  - ctrl+w -> clsoe tab
  - ctrl+shift+w -> close all tabs
  - ctrl+[] -> next/prev tab
  - alt+left/right -> back forward
  - ctrl+click -> open in new tab
- journal tab
  - ctrl+n -> new entry at the cursor
  - ctrl+shift+n -> new entry with UI popup
  - ctrl+[ / ctrl+] -> previous / next day
  - alt+left/right -> back / forward through the days shown
- panes
  - alt+1 / alt+2 -> focus canvas / tags (ctrl+1 … ctrl+0 switch the app's tabs)
  - ctrl+t -> minimize / restore the tags pane (the canvas is always shown)
- tags pane
  - delete -> archive (toggle)
  - shift+delete -> delete

#### JOURNAL
- the main editing view: the canvas's first tab
- every entry has at most one category (design, build, fabrication, dev, notes…) and any number of tags
- tags are hierarchical and separated by '/' - e.g. system/windows/powertoys, design/davinci-resolve/til
- journal entries are 2-level: entry (title, category, tags) and children nodes
- a day groups its entries by category
- depending on the location of active cursor/button -> inherit properties (e.g. tags)
- image handling -> images only live in nodes
  pasting an image into a node creates a large preview of an image
  pasting with nothing being edited creates a new entry (at the cursor) whose node holds it
  pasting more images keeps large preview 
  there is always an 'active' image
  first image in the gallery acts as the 'thumbnail' image

#### TAGS
- tags pane has an option to show archived entries
  by default -> can't see 
- filter by archived/archived
- easily archive/unarchive nodes
  archived nodes are greyed out when archived=true is on
- should be able to 
  rename/delete/merge/branch tags
- hierarchical tags (e.g. tidewater/blog/a, tidewater/blog/b)
- not editable, but the UI contains dated stamps (linkified, easily open date in journal)
- ctrl+click opens up the node in the journal
- shift+click allows multiple selection of nodes
- easily archive -> show only 'unarchived' listings
  duplication is staleness -> need to have a 'fresh' view by actively archiving
  when re-writing sometinh, archive previous entries
  the current listing always shows 'up to date' view
  historical view is when 'show achived' option is toggled

#### ENTRIES AND SOURCES
- there are no entry types: a bookmark, a pasted image, a note are all entries with nodes
- bookmarking a page with the browser extension (extension/) creates an entry of today:
  its title links to the page, its first node holds the screenshot, and its source line shows the site
  and what the site's handler read (shared/logs/handlers.ts: Reddit's author and score, a listing's price and seller)
  - Reddit posts are tagged reddit/<subreddit>, Marketplace listings marketplace
  - capturing the same page again adds the new screenshot as a new node of the same entry
  - "add as comment" (Reddit) adds what's on screen as a new node too
- videos and AI chats moved out to youtube-lib and ai-lib (migration 0017_split_ai_youtube)
- the rest of the old canvas (map, activity, progress, dashboard, checklists) became logtracker's tabs
- bookmarks and the image board became entries in migration 0018_entries_only

#### APP SHORTCUTS
- entry type: tagged shortcuts/<app>
- visualizes hotkeys from a node
- shows keyboard, also using modifiers activates keys visually
- actively archive old shortcuts, show warning sign by clashes

#### IMPLEMENTATION
- db structure -> 2 sqlite databases
  - content.db -> all the notes
  - events.db -> all the events
- its share of the data folder
  - journals: collection of .md files
  - db: content.db, events.db
  - assets: images/gifs, videos, pdfs
- events: {node_id: '', op: create|edit|delete, payload: {}}
- stack: typescript, react, css-modules
  - canvas tabs are plugin-based
- editing journal node: takes place in memory
  entries and nodes -> nodes are children of entries
  when node editing is finished -> gets pushed to DB
  create/update/delete/archive operations -> pushed as events
- basic db structue
  journals table -> contain entries
  entry table -> id, entry_id, type 
- plugins -> new types and canvas renderings 
  fundamental 

### IMAGES
- reference boards like PureRef: paste / drop images, gifs, videos; pan, zoom, move, size, rotate, flip, lock
- pack / align / same height for a selection; greyscale; several boards
- images of logs entries can be put on a board (same file), from the board or from the entry; boards carry tags

### CHECKLISTS
- on the dashboard (were a tab until 0.5), grouped by their first tag
- streak and share of the last 30 days per list
- checkboxes and counters with a target; past days keep the items, targets and weekdays they had
- counters can count on their own: AI prompts, YouTube watched, web pages visited, tasks done

### TASKS
- bullet point overview of tasks, organized into projects
- progress notes per project per day
- new task: "+ task" or pasting (ctrl+v) into the tab; the project is picked (or made) as it is added
- tasks carry pasted media: screenshots, gifs, videos

### COMMUNICATIONS
- email, sms, calls, whatsapp messages
- a person's whole exchange as a conversation; who the range was with
- contacts: the names, numbers and addresses that are one person, merged under one name
- focus on 'outgoing': emails written, sms conversations, calls made
- imports: SMS Backup & Restore xml (sms + calls), WhatsApp chat export txt, mbox (Gmail Takeout)
- to do: live sources (Gmail API, phone sync) instead of exports

### DIGITAL ACTIVITY
- chrome history: timestamp, title, url (read from Chrome's History db directly)
- youtube history: timestamp, channel-title, video-title, url (Chrome visits + Takeout watch history)
- ai history: timestamp, ai/model, title, url (the transcript in ai-lib: ai.localhost/?chat=<chat id>)
- top sites and channels of the day, week or month; click one to list only it

### ACTIVITY
- keyboard/mouse activity in 5-minute slots, grouped into sessions (recorded by the desktop app)
- slots tagged; time per tag over a day, 7 days or 30 days
- time away from the computer put in by hand
- the day across the tabs on one timeline: computer, places, events, pages, videos, prompts, messages

### MAP
- a day of GPS (GPSLogger files, Google Drive sync) as a timetable of stays and trips
- A=homebase, B=place, A->B, B->B, B->A, A->A
- every block of time accounted for: a tag or note on the block, or a tag on its place; a year view of what is still open
- corrections (really a stay / a trip / no data) kept as time ranges; places named, tagged, merged, deleted
- blocks over several days; a row split in two at a time

### CALENDAR
- event scheduling: month view, agenda, repeats (every n days/weeks/months/years); coloured and filtered by tag
- reminders (desktop notifications), .ics import and export, tasks on their due day
- week and day views with the hours; events dragged to another time or day; one occurrence of a repeat changed or deleted on its own

### FINANCE
- expenditure tracker
- pull in bank statements (CSV), expenditure logs (by hand), scheduled payments
- transfers between own accounts left out of totals; budgets per category; twelve-month view
- statements in OFX/QFX too; categories are spend/<category> tags; a currency per account
- to do: recurring-payment detection from statements


## IMPLEMENTATION
- stack: typescript, react, css-modules, hono, sqlite (drizzle), electron
- three databases, each with its own migrations: tracker.db, and the logs' content.db and events.db
- one data folder (Documents\Logtracker): db/, journals/, assets/, gps/, media/, google.json, gps-drive.json
  the merged app's first start copied logtracker's data folder and the logcadence library into it


## FOR LATER DEVELOPMENT
- links from the tracker's tabs into the logs (a day, an entry)
- more sources per tab (see the to-do lines above)
- logs, from logcadence's plans:
  - will develop for 3 platforms simultaneously - web, desktop, mobile
    web/browser (cloudflare-hosted/self-hosted) - honojs
    desktop (windows/mac/linux) - electron
    mobile (android/iphone) - react native
  - optional constraint -> make web read-only
    just upload static code and data
  - syncable
    sync devices over wifi on home nework
  - optional 'remote' (paid plan)
