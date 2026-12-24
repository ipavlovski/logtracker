import { and, eq, gte, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { isIsoDate } from '../../../shared/dates.ts'
import type { DayCount, JournalDay } from '../../../shared/logs/types.ts'
import { db } from '../../db/logs/client.ts'
import { entries } from '../../db/logs/content-schema.ts'
import { entriesForDate } from '../lib/content.ts'
import { dayNoteDates } from '../lib/dayNotes.ts'
import { bad } from '../../lib/validate.ts'

export const journalRoutes = new Hono()
  .get('/journal/:date', (c) => {
    const date = c.req.param('date')
    if (!isIsoDate(date)) bad('invalid date')
    return c.json({ date, entries: entriesForDate(date) })
  })
  // Days that have entries or raw notes, newest first, for date navigation.
  .get('/journal-dates', (c) => {
    const days = new Map<string, JournalDay>()
    const rows = db
      .select({ date: entries.date, entries: sql<number>`count(*)`, unassigned: sql<number>`sum(${entries.project} is null)` })
      .from(entries)
      .where(eq(entries.archived, false))
      .groupBy(entries.date)
      .all()
    for (const r of rows) days.set(r.date, { ...r, notes: false })
    for (const date of dayNoteDates()) days.set(date, { ...(days.get(date) ?? { date, entries: 0, unassigned: 0 }), notes: true })
    return c.json({ dates: [...days.values()].sort((a, b) => (a.date < b.date ? 1 : -1)) })
  })
  // Entries written per day from `from` on (for heatmaps).
  .get('/journal-activity', (c) => {
    const from = c.req.query('from') ?? ''
    if (!isIsoDate(from)) bad('from must be YYYY-MM-DD')
    const days: DayCount[] = db
      .select({ date: entries.date, count: sql<number>`count(*)` })
      .from(entries)
      .where(and(eq(entries.archived, false), gte(entries.date, from)))
      .groupBy(entries.date)
      .all()
    return c.json({ days })
  })
