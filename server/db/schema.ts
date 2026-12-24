import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { AiPrompt } from '../../shared/types.ts'

// tracker.db: everything logtracker records. What a row is tagged with and filed under is in content.db (item_tags,
// item_categories: server/lib/taxonomy.ts); projects became tags in 0009 (server/db/projectsToTags.ts).
// The GPS, activity and checklist tables have the same shape as they had in
// logcadence's content.db, so scripts/import-logcadence.ts copies their rows as they are.

// ── Map (GPS days, classified into stays and movements: server/lib/gps/classify.ts) ─────────────────────────

// Places stayed at (≥ 5 min within 120 m), shared across days so they can be named once.
export const gpsPlaces = sqliteTable('gps_places', {
  id: text('id').primaryKey(),
  lat: real('lat').notNull(),
  lon: real('lon').notNull(),
  name: text('name'),
  // Merged into another place: kept, so a stay here is still taken for that place when a day is read again.
  mergedInto: text('merged_into'),
  createdAt: integer('created_at').notNull(),
})

export const gpsDays = sqliteTable('gps_days', {
  date: text('date').primaryKey(), // YYYY-MM-DD
  // Source file fingerprint (mtime:size); an unchanged file is not processed again.
  sourceStamp: text('source_stamp').notNull(),
  dayStart: integer('day_start').notNull(), // local midnight, epoch ms
  homebaseId: text('homebase_id'),
  // Set when the homebase was picked by hand (e.g. a hotel while travelling).
  homebaseOverride: integer('homebase_override', { mode: 'boolean' }).notNull().default(false),
  pointCount: integer('point_count').notNull(),
  processedAt: integer('processed_at').notNull(),
})

// The day's timeline: rows tile the day (A, B, A->B, B->B, B->A, A->A, gap).
export const gpsSegments = sqliteTable(
  'gps_segments',
  {
    date: text('date')
      .notNull()
      .references(() => gpsDays.date, { onDelete: 'cascade' }),
    idx: integer('idx').notNull(),
    kind: text('kind').notNull(),
    startAt: integer('start_at').notNull(),
    endAt: integer('end_at').notNull(),
    placeId: text('place_id'),
    fromPlaceId: text('from_place_id'),
    toPlaceId: text('to_place_id'),
    distanceM: integer('distance_m').notNull(),
    // Movements: simplified [lon, lat, seconds since day start].
    path: text('path', { mode: 'json' }).$type<[number, number, number][]>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.date, t.idx] })],
)

// Trips: stretches of a day's timeline grouped by hand. Kept as times, not segment indexes, so they
// survive the day being classified again (a changed file or homebase).
export const gpsTrips = sqliteTable(
  'gps_trips',
  {
    id: text('id').primaryKey(),
    date: text('date')
      .notNull()
      .references(() => gpsDays.date, { onDelete: 'cascade' }),
    startAt: integer('start_at').notNull(),
    endAt: integer('end_at').notNull(),
    // What it was for, in words.
    note: text('note').notNull().default(''),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('gps_trips_date_idx').on(t.date)],
)

// Corrections made by hand to a day's timetable: what [start, end) really was. Laid over the classified segments
// when the day is read, so they survive the day being classified again.
export const gpsOverrides = sqliteTable(
  'gps_overrides',
  {
    id: text('id').primaryKey(),
    date: text('date')
      .notNull()
      .references(() => gpsDays.date, { onDelete: 'cascade' }),
    startAt: integer('start_at').notNull(),
    endAt: integer('end_at').notNull(),
    // 'split' cuts the row it falls in in two at start_at (= end_at), changing nothing else.
    kind: text('kind', { enum: ['stay', 'move', 'gap', 'split'] }).notNull(),
    placeId: text('place_id'), // a stay's place
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('gps_overrides_date_idx').on(t.date)],
)

// ── Activity (server/lib/activity.ts) ───────────────────────────────────────────────────────────────────────

// `input` spans are stretches of keyboard/mouse input (pauses under a minute included); `tracked` spans are when the
// recorder was running with the machine awake, so idle time can be told apart from time that was not recorded.
export const activitySpans = sqliteTable(
  'activity_spans',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    device: text('device').notNull(), // host name
    // 'manual': time away from the computer put in by hand (device 'manual'); it counts as input.
    kind: text('kind', { enum: ['input', 'tracked', 'manual'] }).notNull(),
    startAt: integer('start_at').notNull(), // epoch ms
    endAt: integer('end_at').notNull(),
  },
  (t) => [index('activity_spans_end_idx').on(t.endAt)],
)

// ── Checklists (shared/checklists.ts, server/lib/checklists.ts) ─────────────────────────────────────────────

export const checklists = sqliteTable('checklists', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  position: real('position').notNull(),
  startDate: text('start_date').notNull(), // YYYY-MM-DD, first day it is due
  endDate: text('end_date'), // last day it is due; null runs on
  weekdays: integer('weekdays').notNull().default(127), // bit i = weekday i, Sunday first
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  archivedAt: integer('archived_at'), // epoch ms it was archived: the days before it keep showing it
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

// An item is part of its checklist on the days from addedDate up to (not including) removedDate, and on any earlier
// day it was ticked. Items with ticks are kept when removed, so past days still show what they had.
export const checklistItems = sqliteTable(
  'checklist_items',
  {
    id: text('id').primaryKey(),
    checklistId: text('checklist_id')
      .notNull()
      .references(() => checklists.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    target: integer('target').notNull().default(1), // 1 = a checkbox, more = a counter
    source: text('source'), // ChecklistSource: counts on its own from the app's data
    position: real('position').notNull(),
    addedDate: text('added_date').notNull(),
    removedDate: text('removed_date'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('checklist_items_list_idx').on(t.checklistId, t.position)],
)

// The weekdays a checklist was due on, from a day on: a row is written when they change, so the days before keep the
// schedule they had (the checklist's own `weekdays` is the one in force now).
export const checklistWeekdays = sqliteTable(
  'checklist_weekdays',
  {
    checklistId: text('checklist_id')
      .notNull()
      .references(() => checklists.id, { onDelete: 'cascade' }),
    fromDate: text('from_date').notNull(), // YYYY-MM-DD; '' for the days before the first change
    weekdays: integer('weekdays').notNull(),
  },
  (t) => [primaryKey({ columns: [t.checklistId, t.fromDate] })],
)

// What was done of an item on a day (by hand; a sourced item's automatic count is added when read).
export const checklistMarks = sqliteTable(
  'checklist_marks',
  {
    itemId: text('item_id')
      .notNull()
      .references(() => checklistItems.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    count: integer('count').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.date] }), index('checklist_marks_date_idx').on(t.date)],
)

// ── Tasks and progress ──────────────────────────────────────────────────────────────────────────────────────

export const tasks = sqliteTable(
  'tasks',
  {
    id: text('id').primaryKey(),
    text: text('text').notNull().default(''),
    doneAt: integer('done_at'), // epoch ms; null while open
    position: real('position').notNull(), // fractional order
    due: text('due'), // YYYY-MM-DD
    project: text('project'), // a project's path, as an entry's (content.db); none: what a `project/…` tag says
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('tasks_position_idx').on(t.position), index('tasks_done_idx').on(t.doneAt)],
)

// Pictures and videos attached to a task (pasted into the Tasks tab). The file is media/tasks/<file> in the data
// folder; server/lib/taskMedia.ts removes it at the start after its row went.
export const taskMedia = sqliteTable(
  'task_media',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    file: text('file').notNull(), // <id>.<ext>
    name: text('name').notNull(), // as pasted
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('task_media_task_idx').on(t.taskId)],
)

// A line of progress written on a day; the Dashboard shows them with the tasks done that day.
export const progressNotes = sqliteTable(
  'progress_notes',
  {
    id: text('id').primaryKey(),
    date: text('date').notNull(),
    text: text('text').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('progress_notes_date_idx').on(t.date)],
)

// ── Calendar ────────────────────────────────────────────────────────────────────────────────────────────────

export const events = sqliteTable(
  'events',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    startAt: integer('start_at').notNull(), // epoch ms
    endAt: integer('end_at').notNull(),
    allDay: integer('all_day', { mode: 'boolean' }).notNull().default(false),
    location: text('location').notNull().default(''),
    notes: text('notes').notNull().default(''),
    recurrence: text('recurrence', { enum: ['none', 'daily', 'weekly', 'monthly', 'yearly'] }).notNull().default('none'),
    every: integer('every').notNull().default(1), // every nth day, week, month or year
    until: text('until'), // last day a recurring event repeats
    remindMin: integer('remind_min'), // a reminder this many minutes before each start; null for none
    // A repeat's occurrences that do not take place (deleted, or changed into an event of their own): their starts, epoch ms.
    skip: text('skip', { mode: 'json' }).$type<number[]>().notNull().default([]),
    uid: text('uid'), // the UID it has in the calendar file it was imported from
    batchId: text('batch_id'), // the import that brought it in (import_batches), if one did
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('events_start_idx').on(t.startAt), uniqueIndex('events_uid_idx').on(t.uid), index('events_batch_idx').on(t.batchId)],
)

// ── Finance ─────────────────────────────────────────────────────────────────────────────────────────────────

export const accounts = sqliteTable('accounts', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  currency: text('currency').notNull().default('CAD'),
  createdAt: integer('created_at').notNull(),
})

export const transactions = sqliteTable(
  'transactions',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    date: text('date').notNull(), // YYYY-MM-DD
    amount: integer('amount').notNull(), // cents; negative is money out
    payee: text('payee').notNull().default(''),
    category: text('category').notNull().default(''),
    notes: text('notes').notNull().default(''),
    // Money moved between one's own accounts: neither spent nor earned, so left out of the totals.
    transfer: integer('transfer', { mode: 'boolean' }).notNull().default(false),
    source: text('source', { enum: ['manual', 'csv', 'scheduled'] }).notNull(),
    // Statement lines: account + date + amount + description, so importing an overlapping statement adds nothing twice.
    importHash: text('import_hash'),
    batchId: text('batch_id'), // the import that brought it in (import_batches), if one did
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('transactions_date_idx').on(t.date), uniqueIndex('transactions_import_idx').on(t.importHash), index('transactions_batch_idx').on(t.batchId)],
)

export const scheduledPayments = sqliteTable('scheduled_payments', {
  id: text('id').primaryKey(),
  payee: text('payee').notNull(),
  amount: integer('amount').notNull(), // cents; negative is money out
  category: text('category').notNull().default(''),
  accountId: text('account_id').references(() => accounts.id, { onDelete: 'set null' }),
  cadence: text('cadence', { enum: ['weekly', 'monthly', 'quarterly', 'yearly'] }).notNull(),
  nextDue: text('next_due').notNull(), // YYYY-MM-DD
  // The day of the month it is due on: after February a payment due on the 31st goes back to the 31st.
  anchorDay: integer('anchor_day'),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull(),
})

// ── Communications ──────────────────────────────────────────────────────────────────────────────────────────

export const messages = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey(),
    channel: text('channel', { enum: ['email', 'sms', 'call', 'whatsapp'] }).notNull(),
    direction: text('direction', { enum: ['out', 'in'] }).notNull(),
    counterpart: text('counterpart').notNull(),
    subject: text('subject').notNull().default(''),
    snippet: text('snippet').notNull().default(''),
    at: integer('at').notNull(), // epoch ms
    durationS: integer('duration_s'),
    // channel + time + counterpart + text, so importing the same backup again adds nothing twice.
    importHash: text('import_hash').notNull(),
    batchId: text('batch_id'), // the import that brought it in (import_batches), if one did
  },
  (t) => [index('messages_at_idx').on(t.at), uniqueIndex('messages_import_idx').on(t.importHash), index('messages_batch_idx').on(t.batchId)],
)

// People (server/lib/comms/contacts.ts): one person's numbers, addresses and names under one name. An identity is a
// message's counterpart, exactly as stored.
export const contacts = sqliteTable('contacts', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
})

export const contactIdentities = sqliteTable(
  'contact_identities',
  {
    identity: text('identity').primaryKey(),
    contactId: text('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
  },
  (t) => [index('contact_identities_contact_idx').on(t.contactId)],
)

// ── Digital activity ────────────────────────────────────────────────────────────────────────────────────────

// Chrome history visits (server/lib/digital/chrome.ts).
export const webVisits = sqliteTable(
  'web_visits',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profile: text('profile').notNull(), // which History file: "<windows user>/<chrome profile>"
    chromeVisitId: integer('chrome_visit_id').notNull(),
    at: integer('at').notNull(), // epoch ms
    title: text('title').notNull(),
    url: text('url').notNull(),
  },
  (t) => [uniqueIndex('web_visits_source_idx').on(t.profile, t.chromeVisitId), index('web_visits_at_idx').on(t.at)],
)

// YouTube videos watched: from Chrome visits to youtube.com/watch and from Takeout's watch history.
export const ytWatches = sqliteTable(
  'yt_watches',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    at: integer('at').notNull(), // epoch ms
    videoId: text('video_id').notNull(),
    title: text('title').notNull(),
    channel: text('channel'), // null until known (oEmbed fills it in for Chrome visits)
    source: text('source', { enum: ['chrome', 'takeout'] }).notNull(),
    batchId: text('batch_id'), // the import that brought it in (import_batches), if one did
  },
  (t) => [uniqueIndex('yt_watches_video_at_idx').on(t.videoId, t.at), index('yt_watches_at_idx').on(t.at), index('yt_watches_batch_idx').on(t.batchId)],
)

// A file imported by hand (a bank statement, a message backup, a Takeout, a calendar file) and how many rows it
// added: Settings lists them, and one can be taken out again with everything it brought in.
export const importBatches = sqliteTable('import_batches', {
  id: text('id').primaryKey(),
  kind: text('kind', { enum: ['comms', 'finance', 'youtube', 'calendar'] }).notNull(),
  name: text('name').notNull(), // the file's name
  at: integer('at').notNull(), // epoch ms
  added: integer('added').notNull(),
})

// AI chats (server/lib/ai/): what each chat was and when its prompts were sent; the transcripts stay in logcadence.
export const aiChats = sqliteTable(
  'ai_chats',
  {
    id: text('id').primaryKey(), // `${source}:${externalId}`, as ai-lib keys them
    source: text('source').notNull(),
    externalId: text('external_id').notNull(),
    model: text('model'),
    title: text('title').notNull(),
    startedAt: integer('started_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    turns: integer('turns').notNull(),
    // When each prompt was sent (epoch ms; a prompt without a time counts on the chat's start).
    promptTimes: text('prompt_times', { mode: 'json' }).$type<number[]>().notNull(),
    // What each prompt said (clipped), in order; null for chats imported before prompts were kept, until re-read.
    prompts: text('prompts', { mode: 'json' }).$type<AiPrompt[]>(),
    // Opens the chat in its desktop app (claude://, antigravity://), when the app has a link for it.
    appUrl: text('app_url'),
    // Source file fingerprint (mtime:size), or the claude.ai sync stamp; an unchanged source is not parsed again.
    sourceStamp: text('source_stamp'),
    importedAt: integer('imported_at').notNull(),
  },
  (t) => [index('ai_chats_started_idx').on(t.startedAt)],
)

// ── Settings ────────────────────────────────────────────────────────────────────────────────────────────────

// Small values: where each Chrome profile's import got to, the user's own names and addresses for Communications…
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
})
