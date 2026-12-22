import { and, desc, eq, gte, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { isIsoDate } from '../../../shared/dates.ts'
import type { DayCount } from '../../../shared/logs/types.ts'
import { db } from '../../db/logs/client.ts'
import { dayNotes, entries } from '../../db/logs/content-schema.ts'
import { entriesForDate } from '../lib/content.ts'
import { bad } from '../../lib/validate.ts'

export const journalRoutes = new Hono()
  .get('/journal/:date', (c) => {
    const date = c.req.param('date')
    if (!isIsoDate(date)) bad('invalid date')
    return c.json({ date, entries: entriesForDate(date) })
  })
  // Days that have entries or raw notes (the notes count as one), newest first, for date navigation.
  .get('/journal-dates', (c) => {
    const counts = new Map(db.select({ date: dayNotes.date }).from(dayNotes).all().map((r) => [r.date, 1]))
    const rows = db
      .select({ date: entries.date, count: sql<number>`count(*)` })
      .from(entries)
      .where(eq(entries.archived, false))
      .groupBy(entries.date)
      .orderBy(desc(entries.date))
      .all()
    for (const r of rows) counts.set(r.date, (counts.get(r.date) ?? 0) + r.count)
    const dates = [...counts].map(([date, count]) => ({ date, count })).sort((a, b) => (a.date < b.date ? 1 : -1))
    return c.json({ dates })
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
