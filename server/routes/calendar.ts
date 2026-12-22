import { Hono } from 'hono'
import { validator } from 'hono/validator'
import { isIsoDate } from '../../shared/dates.ts'
import type { EventBody, Recurrence } from '../../shared/types.ts'
import { createEvent, deleteEvent, exportCalendar, importCalendar, listEvents, occurrencesBetween, upcoming, updateEvent, exceptOccurrence } from '../lib/calendar.ts'
import { bad, defined, num, obj, optBool, optStr, str, taggedBody, type Obj } from '../lib/validate.ts'

const RECURRENCES: Recurrence[] = ['none', 'daily', 'weekly', 'monthly', 'yearly']
const MAX_FILE = 20 * 1024 * 1024
const DAY_MS = 86_400_000

function recurrence(o: Obj): Recurrence | undefined {
  const v = o.recurrence
  if (v === undefined) return undefined
  if (!RECURRENCES.includes(v as Recurrence)) bad(`recurrence is one of ${RECURRENCES.join(', ')}`)
  return v as Recurrence
}

function until(o: Obj): string | null | undefined {
  const v = o.until
  if (v === undefined || v === null) return v
  if (typeof v !== 'string' || !isIsoDate(v)) bad('until must be a YYYY-MM-DD date or null')
  return v
}

function every(o: Obj): number | undefined {
  if (o.every === undefined) return undefined
  const n = num(o, 'every')
  if (!Number.isInteger(n) || n < 1 || n > 999) bad('every is a whole number from 1')
  return n
}

function remindMin(o: Obj): number | null | undefined {
  const v = o.remindMin
  if (v === undefined || v === null) return v
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 60 * 24 * 60) bad('remindMin is a number of minutes, or null')
  return v
}

function body(o: Obj, partial: boolean): Partial<EventBody> {
  const b = defined({
    title: o.title === undefined && partial ? undefined : str(o, 'title').trim() || bad('An event needs a title'),
    startAt: o.startAt === undefined && partial ? undefined : num(o, 'startAt'),
    endAt: o.endAt === undefined && partial ? undefined : num(o, 'endAt'),
    allDay: optBool(o, 'allDay'),
    location: optStr(o, 'location'),
    notes: optStr(o, 'notes'),
    recurrence: recurrence(o),
    every: every(o),
    until: until(o),
    remindMin: remindMin(o),
    ...taggedBody(o),
  })
  if (b.startAt !== undefined && b.endAt !== undefined && b.endAt < b.startAt) bad('An event ends after it starts')
  return b
}

export const calendarRoutes = new Hono()
  .get('/events', (c) => c.json({ events: listEvents() }))
  // Occurrences overlapping [from, to) (epoch ms), recurring events expanded.
  .get('/events/occurrences', (c) => {
    const from = Number(c.req.query('from'))
    const to = Number(c.req.query('to'))
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) bad('from and to must be epoch ms, from < to')
    if (to - from > 400 * DAY_MS) bad('range too long')
    return c.json({ occurrences: occurrencesBetween(from, to) })
  })
  .get('/events/upcoming', (c) => c.json({ occurrences: upcoming(Math.min(50, Number(c.req.query('limit')) || 5)) }))
  .post(
    '/events',
    validator('json', (v) => ({ allDay: false, location: '', notes: '', recurrence: 'none', every: 1, until: null, remindMin: null, tags: [], area: null, ...body(obj(v), false) }) as EventBody),
    (c) => c.json(createEvent(c.req.valid('json'))),
  )
  .patch(
    '/events/:id',
    validator('json', (v) => body(obj(v), true)),
    (c) => c.json(updateEvent(c.req.param('id'), c.req.valid('json'))),
  )
  // One occurrence of a repeat apart from the rest: left out (deleted), or replaced by an event of its own.
  .post(
    '/events/:id/except',
    validator('json', (v) => {
      const o = obj(v)
      const replace = o.replace === undefined || o.replace === null ? undefined : ({ allDay: false, location: '', notes: '', recurrence: 'none', every: 1, until: null, remindMin: null, tags: [], area: null, ...body(obj(o.replace), false) } as EventBody)
      return defined({ startAt: num(o, 'startAt'), replace }) as { startAt: number; replace?: EventBody }
    }),
    (c) => {
      const b = c.req.valid('json')
      return c.json(exceptOccurrence(c.req.param('id'), b.startAt, b.replace))
    },
  )
  // Every event as a calendar file (.ics).
  .get('/events/export', (c) => c.body(exportCalendar(), 200, { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'attachment; filename="logtracker.ics"' }))
  // The events of a calendar file; one imported before is brought up to date.
  .post(
    '/events/import',
    validator('form', (v) => {
      const file = v.file
      if (!(file instanceof File)) bad('file is required')
      if (file.size > MAX_FILE) bad('file too large')
      return { file }
    }),
    async (c) => {
      const { file } = c.req.valid('form')
      const text = await file.text()
      if (!/BEGIN:VCALENDAR/i.test(text)) bad('Not a calendar file (.ics)')
      return c.json(importCalendar(text, file.name))
    },
  )
  .delete('/events/:id', (c) => {
    deleteEvent(c.req.param('id'))
    return c.json({ ok: true })
  })
