// Domain types shared by the server and the renderer.

/** A count for one day (heatmaps). */
export interface DayCount {
  date: string
  count: number
}

// ── Map tab (GPS) ───────────────────────────────────────────────────────────

/** GPS movement on one day: the A->B, B->B, B->A and A->A rows. */
export interface TravelDay {
  date: string
  distanceM: number
  movingMs: number
}

// ── Map canvas tab (GPS) ────────────────────────────────────────────────────

/** A = homebase, B = a place, X->Y = moving between them, A->A = a round trip from home, gap = no data. */
export type GpsKind = 'A' | 'B' | 'A->B' | 'B->B' | 'B->A' | 'A->A' | 'gap'
export const GPS_KINDS: GpsKind[] = ['A', 'B', 'A->B', 'B->B', 'B->A', 'A->A', 'gap']

export interface GpsPlaceDTO {
  id: string
  lat: number
  lon: number
  name: string | null
  /** What time spent here is for: a stay at a tagged place is accounted for by it. */
  tags: string[]
  area: string | null
}

/** A place with how much it was visited (the places list). */
export interface GpsPlaceInfo extends GpsPlaceDTO {
  /** Days with a stay here, and the time stayed in all. */
  days: number
  stayedMs: number
  lastDate: string | null
}

/** What a stretch of a day is corrected to: a stay at a place, travel, or no data. */
export type GpsCorrection = 'stay' | 'move' | 'gap'

/** How much of a day is accounted for (covered by a tagged or noted block, or spent at a tagged place). */
export interface GpsAccountedDay {
  date: string
  totalMs: number
  accountedMs: number
}

export interface GpsSegmentDTO {
  kind: GpsKind
  start: number
  end: number
  placeId: string | null
  fromPlaceId: string | null
  toPlaceId: string | null
  distanceM: number
  /** Movements: simplified [lon, lat, seconds since day start]. */
  path: [number, number, number][]
  /** Set by hand (a correction), not read from the GPS. */
  corrected?: boolean
  /** Begins where a row was cut in two by hand. */
  cut?: boolean
  /** Accounted for: in a block with tags or a note, or a stay at a tagged place. */
  accounted: boolean
}

/** Rows of the timetable grouped by hand (one row or several); a segment belongs to the block its midpoint falls in. */
export interface GpsTripDTO {
  id: string
  start: number
  end: number
  /** What it was for, in words. */
  note: string
  /** What it is tagged with and filed under (shared/taxonomy.ts). */
  tags: string[]
  area: string | null
}

export interface GpsDayDTO {
  date: string
  dayStart: number
  dayEnd: number
  /** Time accounted for, of dayEnd - dayStart. */
  accountedMs: number
  homebaseId: string | null
  homebaseOverride: boolean
  pointCount: number
  segments: GpsSegmentDTO[]
  /** Places referenced by the day's segments. */
  places: GpsPlaceDTO[]
  trips: GpsTripDTO[]
  /** ms per kind; sums to the day's length. */
  totals: Record<GpsKind, number>
}

/** GPS files imported from a Google Drive folder (server/lib/gps/drive.ts). */
export interface GpsDriveStatus {
  /** A Google OAuth client is set (GOOGLE_CLIENT_ID/SECRET or saved from the settings window). */
  configured: boolean
  connected: boolean
  /** Must be an authorized redirect URI when the OAuth client is a "Web application" (Desktop clients take any). */
  redirectUri: string
  folder: { id: string; name: string } | null
  /** New files are imported in the background. */
  auto: boolean
  /** Newest day imported; automatic imports take files from this day on (it may still have grown). */
  lastDate: string | null
  running: 'new' | 'range' | null
  progress: { done: number; total: number } | null
  lastSync: number | null
  error: string | null
  result: GpsDriveResult | null
}

export interface GpsDriveResult {
  downloaded: number
  unchanged: number
  /** Days classified by the scan after the download. */
  processed: number
  errors: string[]
  /** Files in the folder dated before lastDate that aren't here: import them with a date range. */
  older: { count: number; from: string; to: string } | null
}

// ── YouTube canvas tab ──────────────────────────────────────────────────────

// ── AI chats (Digital tab) ──────────────────────────────────────────────────

// The chats as the parsers make them: packages/ai-sources, shared with ai-lib.
export { CHAT_SOURCES, isChatSource, SOURCE_LABEL } from '@logtracker/ai-sources/types.ts'
export type { ChatAttachment, ChatMessage, ChatSource, ChatSourceInfo, ChatTool, ImportCounts, ImportReport } from '@logtracker/ai-sources/types.ts'
import type { ChatSource } from '@logtracker/ai-sources/types.ts'
import type { TaskWord } from './tasks.ts'

/** One prompt of an AI chat: when it was sent (epoch ms) and what it said, clipped. */
export interface AiPrompt {
  at: number
  text: string
}

/** One chat in the AI history: what it was and its prompts, not its transcript (that is in ai-lib). */
export interface AiChatDTO {
  id: string
  source: ChatSource
  model: string | null
  title: string
  startedAt: number
  updatedAt: number
  /** Number of prompts. */
  turns: number
  /** Where the chat lives at its source (claude.ai), when it has a web address. */
  url: string | null
  /** Opens the chat in its desktop app (Claude Desktop, Antigravity), when the app has a link for it. */
  appUrl: string | null
  /** The prompts, in order; empty until a chat imported before prompts were kept is scanned again. */
  prompts: AiPrompt[]
  /** The same chat in ai-lib (ai.localhost), with its transcript. */
  aiLibUrl: string
  /** What it is tagged with and filed under (shared/taxonomy.ts). */
  tags: string[]
  area: string | null
}

// ── Digital tab: browsing and YouTube ───────────────────────────────────────

export interface WebVisitDTO {
  id: number
  at: number
  title: string
  url: string
  /** Chrome profile the visit came from ("Default", "Profile 1"…). */
  profile: string
  /** What it is tagged with and filed under (shared/taxonomy.ts). */
  tags: string[]
  area: string | null
}

export interface YtWatchDTO {
  id: number
  at: number
  videoId: string
  title: string
  /** Null until known: Takeout has it, a Chrome visit is filled in from YouTube's oEmbed. */
  channel: string | null
  url: string
  source: 'chrome' | 'takeout'
  /** What it is tagged with and filed under (shared/taxonomy.ts). */
  tags: string[]
  area: string | null
}

export interface ScanReport {
  added: number
  errors: string[]
}

// ── Tags on computer time ───────────────────────────────────────────────────

/** A 5-minute slot of computer activity and the tag it went to. */
export interface ActivityTagDTO {
  /** Start of the slot, epoch ms. */
  at: number
  tag: string
}

// ── Backups (server/db/backup.ts) ───────────────────────────────────────────

export type BackupReason = 'manual' | 'daily' | 'before-update' | 'before-restore'

export interface BackupDTO {
  /** The folder's name under backups/: `<YYYYMMDD-HHMMSS>-<reason>`. */
  name: string
  createdAt: number
  reason: BackupReason
  /** Bytes, all database files together. */
  size: number
}

// ── Tasks and progress ──────────────────────────────────────────────────────

export interface TaskDTO {
  id: string
  /** What it is tagged with and filed under (shared/taxonomy.ts); the Tasks tab groups by the first tag. */
  tags: string[]
  area: string | null
  /** The project it is part of, a path as an entry's is. */
  project: string | null
  /** The entry it is, when it is one titled "TASK: …", "NEXT: …" or "DONE: …" in Logs (shared/tasks.ts): its day, and its text. */
  entry: { id: string; date: string; note: string; archived: boolean } | null
  text: string
  /** The word its entry's title starts with; TASK for one that is no entry. */
  word: TaskWord
  done: boolean
  /** Epoch ms it was ticked; null while open, and for an entry titled "DONE: …" that never was (nothing says when). */
  doneAt: number | null
  /** Epoch ms it was added; the Tasks tab lists tasks by it, under a heading per day. */
  createdAt: number
  position: number
  /** YYYY-MM-DD, optional. */
  due: string | null
  /** Pictures and videos attached to it, oldest first. */
  media: TaskMediaDTO[]
}

/** A picture or video attached to a task; served at /api/tasks/media/:id. */
export interface TaskMediaDTO {
  id: string
  taskId: string
  name: string
  mime: string
  size: number
}

/** A line of progress written for a day, under a tag. */
export interface ProgressNoteDTO {
  id: string
  tags: string[]
  area: string | null
  date: string
  text: string
}

/** A day's progress: a task done that day or a note written for it, under its first tag. */
export interface ProgressItem {
  tag: string | null
  date: string
  kind: 'task' | 'note'
  id: string
  text: string
}

// ── Calendar ────────────────────────────────────────────────────────────────

export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'

export interface EventDTO {
  id: string
  title: string
  /** Epoch ms; an all-day event spans local midnights. */
  startAt: number
  endAt: number
  allDay: boolean
  location: string
  notes: string
  recurrence: Recurrence
  /** Every nth day, week, month or year (1: each one). */
  every: number
  /** Last day a recurring event repeats (YYYY-MM-DD); null runs on. */
  until: string | null
  /** A reminder this many minutes before each start (0: at the start); null for none. */
  remindMin: number | null
  /** A repeat's occurrences that do not take place (deleted or changed on their own): their starts. */
  skip: number[]
  /** What it is tagged with and filed under (shared/taxonomy.ts). */
  tags: string[]
  area: string | null
}

/** One showing of an event in a range: recurring events have one per repeat. */
export interface OccurrenceDTO {
  eventId: string
  title: string
  startAt: number
  endAt: number
  allDay: boolean
  location: string
  recurring: boolean
  remindMin: number | null
  tags: string[]
  area: string | null
}

export type EventBody = Omit<EventDTO, 'id' | 'skip'>

// ── Finance ─────────────────────────────────────────────────────────────────

export interface AccountDTO {
  id: string
  name: string
  currency: string
}

export interface TransactionDTO {
  id: string
  accountId: string | null
  date: string
  /** Cents; negative is money out. */
  amount: number
  payee: string
  category: string
  notes: string
  /** Money moved between your own accounts: left out of what was spent and earned. */
  transfer: boolean
  source: 'manual' | 'csv' | 'scheduled'
  /** What it is tagged with and filed under (shared/taxonomy.ts). */
  tags: string[]
  area: string | null
}

export type Cadence = 'weekly' | 'monthly' | 'quarterly' | 'yearly'

export interface ScheduledPaymentDTO {
  id: string
  payee: string
  /** Cents; negative is money out. */
  amount: number
  category: string
  accountId: string | null
  cadence: Cadence
  /** YYYY-MM-DD of the next payment. */
  nextDue: string
  /** Day of the month it falls on (monthly and longer), so a short month does not move it for good. */
  anchorDay: number | null
  archived: boolean
}

/** How a bank statement's columns were read (Finance → Import). */
export interface CsvMapping {
  date: number
  description: number
  /** One signed amount column, or separate debit/credit columns. */
  amount: number | null
  debit: number | null
  credit: number | null
  /** How dates written with slashes read: month first or day first. Left out: told from the column. */
  order?: 'mdy' | 'dmy'
  /** The bank writes money out as positive (a credit card statement): signs are turned over. */
  flip?: boolean
  /** Whether the first row is a header. Left out: told from the row. */
  header?: boolean
}

export interface CsvPreview {
  headers: string[]
  mapping: CsvMapping
  /** The first rows as they are in the file, to pick columns by. */
  sample: string[][]
  /** True when the mapping is the one this account's last statement was read with. */
  remembered: boolean
  /** An OFX/QFX file: it says itself what is what, so there are no columns to pick. */
  ofx?: boolean
  rows: { date: string; payee: string; amount: number; category: string; duplicate: boolean }[]
  /** Lines that could not be read (no date or amount). */
  skipped: number
}

/** A file imported by hand, and what it added. */
export interface ImportBatchDTO {
  id: string
  kind: 'comms' | 'finance' | 'youtube' | 'calendar'
  /** The file's name. */
  name: string
  at: number
  /** Rows it added, and how many of them are still there. */
  added: number
  left: number
}

/** What a category may cost a month, in cents, by category name. */
export type Budgets = Record<string, number>

export interface MonthSummary {
  month: string // YYYY-MM
  income: number
  spent: number
  byCategory: { category: string; amount: number }[]
  /** Money out and in on accounts kept in another currency than the one asked for: not part of the figures above. */
  others: { currency: string; income: number; spent: number }[]
}

// ── Communications ──────────────────────────────────────────────────────────

export type Channel = 'email' | 'sms' | 'call' | 'whatsapp'
export const CHANNELS: Channel[] = ['email', 'sms', 'call', 'whatsapp']

export interface MessageDTO {
  id: string
  channel: Channel
  direction: 'out' | 'in'
  /** Who it was to (or from): a name, number or address. */
  counterpart: string
  subject: string
  /** The text, or the start of it. */
  snippet: string
  at: number
  /** Calls only. */
  durationS: number | null
  /** What it is tagged with and filed under (shared/taxonomy.ts). */
  tags: string[]
  area: string | null
  /** The name of the contact the counterpart was put in, if it was (the People panel merges identities). */
  contact: string | null
}

/** One person: the counterparts (names, numbers, addresses, as messages have them) that are them. */
export interface ContactDTO {
  id: string
  name: string
  identities: string[]
}

/** Who a range's messages were with: a contact (all its identities together) or one counterpart on its own. */
export interface PersonDTO {
  /** The contact's name, or the counterpart. */
  name: string
  /** One of their counterparts: opens the conversation, and stands for them in a merge. */
  identity: string
  contactId: string | null
  /** How many different counterparts of theirs the range has. */
  identities: number
  out: number
  in: number
  /** When the last one was (epoch ms). */
  last: number
}

export interface CommsImportResult {
  added: number
  duplicates: number
  errors: string[]
}

// ── Search across the tabs (the command palette) ────────────────────────────

export interface SearchResult {
  /** An entry of the Logs, or what a tab holds (the kinds of shared/taxonomy.ts). */
  kind: 'entry' | 'task' | 'note' | 'checklist' | 'event' | 'transaction' | 'message' | 'web' | 'youtube' | 'ai' | 'trip' | 'place'
  id: string
  title: string
  sub: string
  /** When, epoch ms (noon of its day, for what has only a day). */
  at: number | null
  /** Its day, for what is kept by day. */
  date: string | null
}
