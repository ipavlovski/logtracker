import { newBatchId, recordBatch } from './batches.ts'
import { and, asc, eq, gt, gte, inArray, isNull, lt, ne, or } from 'drizzle-orm'
import { toIsoDate } from '../../shared/dates.ts'
import { newId } from '../../shared/id.ts'
import type { EventBody, EventDTO, OccurrenceDTO, Recurrence } from '../../shared/types.ts'
import { parseCalendar, writeCalendar, type FileEvent } from './calendarFile.ts'
import { db } from '../db/client.ts'
import { events } from '../db/schema.ts'
import type { Tagged } from '../../shared/taxonomy.ts'
import { dropItems, retag, tagged, taggedOne, tagNew, untagged } from './taxonomy.ts'
import { bad, notFound } from './validate.ts'

// Calendar events. A recurring event is stored once and expanded into its occurrences when a range is read: every
// nth day, week, month or year from its start (a monthly one on the 31st skips months without one, a yearly one on
// Feb 29th the years without), up to `until` if set. Events come from and go to other calendars as .ics files
// (calendarFile.ts).

type Row = typeof events.$inferSelect

const toDTO = ({ createdAt: _c, updatedAt: _u, uid: _i, batchId: _b, ...r }: Row & Tagged): EventDTO => r

/** Steps a local time by `n` periods of the recurrence, keeping the wall-clock time across DST. */
function step(t: number, recurrence: Recurrence, n: number): number {
  const d = new Date(t)
  if (recurrence === 'daily') d.setDate(d.getDate() + n)
  else if (recurrence === 'weekly') d.setDate(d.getDate() + 7 * n)
  else if (recurrence === 'monthly' || recurrence === 'yearly') {
    const day = d.getDate()
    d.setDate(1)
    d.setMonth(d.getMonth() + (recurrence === 'yearly' ? 12 * n : n))
    // A month without that day (Feb 30th; Feb 29th in most years): no occurrence.
    if (new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() < day) return NaN
    d.setDate(day)
  }
  return d.getTime()
}

/** How many periods of the recurrence fit before `t`, at least: where to start looking, instead of at the first. */
function periodsBefore(e: EventDTO, t: number): number {
  const days = { daily: 1, weekly: 7, monthly: 31, yearly: 366, none: 1 }[e.recurrence] * Math.max(1, e.every)
  return Math.max(0, Math.floor((t - e.endAt) / (days * 86_400_000)) - 1)
}

// Enough for a few years of daily repeats in one view.
const MAX_OCCURRENCES = 2000

/** The occurrences of an event that overlap [from, to). */
export function occurrences(e: EventDTO, from: number, to: number): OccurrenceDTO[] {
  const length = e.endAt - e.startAt
  // An all-day event covers whole days, which are 23 or 25 hours long when the clocks change: its end is counted in
  // days from its start, not in hours, or it would spill into the next day (or stop short of its last).
  const days = Math.max(1, Math.round(length / 86_400_000))
  const endOf = (startAt: number) => {
    if (!e.allDay) return startAt + length
    const d = new Date(startAt)
    d.setDate(d.getDate() + days)
    return d.getTime()
  }
  const occ = (startAt: number): OccurrenceDTO => ({ eventId: e.id, title: e.title, startAt, endAt: endOf(startAt), allDay: e.allDay, location: e.location, recurring: e.recurrence !== 'none', remindMin: e.remindMin, tags: e.tags, area: e.area })
  if (e.recurrence === 'none') return e.startAt < to && e.endAt > from ? [occ(e.startAt)] : []
  const until = e.until ? new Date(e.until + 'T00:00:00').getTime() + 86_400_000 : Infinity
  const out: OccurrenceDTO[] = []
  const every = Math.max(1, e.every)
  const skip = new Set(e.skip)
  // Tried, not found: a yearly Feb 29th has most of its years empty.
  for (let i = periodsBefore(e, from), tried = 0; out.length < MAX_OCCURRENCES && tried < 20_000; i++, tried++) {
    const start = step(e.startAt, e.recurrence, i * every)
    if (Number.isNaN(start)) continue
    if (start >= to || start >= until) break
    if (endOf(start) > from && !skip.has(start)) out.push(occ(start))
  }
  return out
}

export function listEvents(): EventDTO[] {
  return tagged('event', db.select().from(events).orderBy(asc(events.startAt)).all()).map(toDTO)
}

/** Every occurrence overlapping [from, to), in time order. */
export function occurrencesBetween(from: number, to: number): OccurrenceDTO[] {
  // Only what can fall in the range: a one-off that has not ended before it, a repeat that has not run out.
  const rows = db
    .select()
    .from(events)
    .where(and(lt(events.startAt, to), or(and(eq(events.recurrence, 'none'), gt(events.endAt, from)), and(ne(events.recurrence, 'none'), or(isNull(events.until), gte(events.until, toIsoDate(new Date(from - 86_400_000))))))))
    .all()
  return tagged('event', rows)
    .flatMap((r) => occurrences(toDTO(r), from, to))
    .sort((a, b) => a.startAt - b.startAt)
}

const row = (id: string) => db.select().from(events).where(eq(events.id, id)).get() ?? notFound('event')

export function createEvent(b: EventBody, uid: string | null = null, batchId: string | null = null): EventDTO {
  const now = Date.now()
  const [cols, tags] = untagged(b)
  const r = { id: newId(), ...cols, skip: [], uid, batchId, createdAt: now, updatedAt: now }
  db.insert(events).values(r).run()
  tagNew('event', r.id, tags)
  return toDTO(taggedOne('event', r))
}

export function updateEvent(id: string, b: Partial<EventBody>): EventDTO {
  const before = row(id)
  const [cols, tags] = untagged(b)
  // The occurrences left out are told by their start: they move with the series when its time of day does.
  const moved = cols.startAt !== undefined && cols.startAt !== before.startAt && before.skip.length ? { skip: before.skip.map((t) => t + cols.startAt! - before.startAt) } : {}
  db.update(events)
    .set({ ...cols, ...moved, updatedAt: Date.now() })
    .where(eq(events.id, id))
    .run()
  retag('event', id, tags)
  return toDTO(taggedOne('event', row(id)))
}

/**
 * One occurrence of a repeat, apart from the rest: it is left out of the series, and with `replace` an event of its
 * own takes its place (moved, renamed…), with the series' tags unless it brings its own.
 */
export function exceptOccurrence(id: string, startAt: number, replace?: EventBody): { event: EventDTO | null } {
  const e = toDTO(taggedOne('event', row(id)))
  if (e.recurrence === 'none') bad('that event does not repeat')
  if (!occurrences(e, startAt, startAt + 1).some((o) => o.startAt === startAt)) bad('the event has no occurrence then')
  let made: EventDTO | null = null
  db.transaction(() => {
    db.update(events).set({ skip: [...e.skip, startAt], updatedAt: Date.now() }).where(eq(events.id, id)).run()
    if (replace) made = createEvent({ ...replace, recurrence: 'none', every: 1, until: null })
  })
  return { event: made }
}

export function deleteEvent(id: string) {
  row(id)
  db.delete(events).where(eq(events.id, id)).run()
  dropItems('event', [id])
}

/** The next `limit` occurrences from now (the dashboard's "coming up"). */
export function upcoming(limit: number, now = Date.now()): OccurrenceDTO[] {
  return occurrencesBetween(now, now + 60 * 86_400_000).slice(0, limit)
}

/** Local day of an occurrence's start, for grouping. */
export const dayOf = (o: OccurrenceDTO) => toIsoDate(new Date(o.startAt))

// ── calendar files ─────────────────────────────────────────────────────────

/** Every event as an .ics file other calendars read. */
export function exportCalendar(): string {
  const rows = db.select().from(events).orderBy(asc(events.startAt)).all()
  return writeCalendar(rows.map((r): FileEvent => ({ uid: r.uid ?? `${r.id}@logtracker`, title: r.title, startAt: r.startAt, endAt: r.endAt, allDay: r.allDay, location: r.location, notes: r.notes, recurrence: r.recurrence, every: r.every, until: r.until, remindMin: r.remindMin, skip: r.skip })))
}

/** Adds the events of an .ics file; one imported before (the same UID) is brought up to date instead. */
export function importCalendar(text: string, name = 'calendar.ics'): { added: number; updated: number; skipped: number } {
  const batchId = newBatchId()
  const { events: found, skipped } = parseCalendar(text)
  const uids = found.map((e) => e.uid).filter((u): u is string => !!u)
  const have = new Map<string, string>()
  for (let i = 0; i < uids.length; i += 500) for (const r of db.select({ id: events.id, uid: events.uid }).from(events).where(inArray(events.uid, uids.slice(i, i + 500))).all()) have.set(r.uid!, r.id)
  let added = 0
  let updated = 0
  db.transaction(() => {
    for (const { uid, ...e } of found) {
      const id = uid ? have.get(uid) : undefined
      if (id) {
        db.update(events).set({ ...e, updatedAt: Date.now() }).where(eq(events.id, id)).run()
        updated++
      } else {
        const made = createEvent({ ...e, tags: [], area: null }, uid, batchId)
        if (uid) have.set(uid, made.id)
        added++
      }
    }
  })
  recordBatch(batchId, 'calendar', name, added)
  return { added, updated, skipped }
}
