import { Hono } from 'hono'
import { validator } from 'hono/validator'
import { isIsoDate } from '../../../shared/dates.ts'
import type { DayNoteSaved } from '../../../shared/logs/types.ts'
import { appendDayNote, getDayNote, importDayNotes, saveDayNote, setDayNote } from '../lib/dayNotes.ts'
import { bumpRevision } from '../lib/revision.ts'
import { bad, date, defined, obj, optBool, optStr, str } from '../../lib/validate.ts'

const dateOf = (v: string) => (isIsoDate(v) ? v : bad('invalid date'))

// A day's raw notes: the text edited above the day's entries.
export const dayNoteRoutes = new Hono()
  .get('/day-notes/:date', (c) => c.json(getDayNote(dateOf(c.req.param('date')))))
  // Stores the day's notes. `notify` is for writers other than the app's window (an import): the open app reloads.
  .put(
    '/day-notes/:date',
    validator('json', (v): { content: string; base?: string; notify?: boolean } => {
      const o = obj(v)
      return defined({ content: str(o, 'content'), base: optStr(o, 'base'), notify: optBool(o, 'notify') })
    }),
    (c) => {
      const b = c.req.valid('json')
      const date = dateOf(c.req.param('date'))
      // With `base` (the editor): what was added elsewhere since is kept. Without: the notes are replaced.
      const note: DayNoteSaved = b.base === undefined ? setDayNote(date, b.content) : saveDayNote(date, b.content, b.base)
      if (b.notify) bumpRevision()
      return c.json(note)
    },
  )
  // Many days at once: a year's journal file, split by the Logs settings (shared/logs/yearJournal.ts).
  .post(
    '/day-notes/import',
    validator('json', (v): { days: { date: string; content: string }[]; overwrite?: boolean } => {
      const o = obj(v)
      if (!Array.isArray(o.days)) bad('days must be an array')
      return defined({ days: o.days.map((d) => ({ date: date(obj(d), 'date'), content: str(obj(d), 'content') })), overwrite: optBool(o, 'overwrite') })
    }),
    (c) => {
      const b = c.req.valid('json')
      const result = importDayNotes(b.days, b.overwrite ?? false)
      if (result.imported) bumpRevision()
      return c.json(result)
    },
  )
  // Adds text at the end (the MCP server); the open app reloads.
  .post(
    '/day-notes/:date/append',
    validator('json', (v) => {
      const text = str(obj(v), 'text')
      return { text: text.trim() ? text : bad('text is empty') }
    }),
    (c) => {
      const note = appendDayNote(dateOf(c.req.param('date')), c.req.valid('json').text)
      bumpRevision()
      return c.json(note)
    },
  )
