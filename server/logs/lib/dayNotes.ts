import { eq } from 'drizzle-orm'
import type { DayNoteDTO, DayNoteSaved } from '../../../shared/logs/types.ts'
import { db } from '../../db/logs/client.ts'
import { dayNotes } from '../../db/logs/content-schema.ts'
import { logEvent } from './events.ts'
import { touchDates } from './journalFiles.ts'

// A day's raw notes (day_notes): one text per journal day, saved whole by the editor every second or so while typing.

/** The text as stored: unix line ends. */
const clean = (text: string) => text.replace(/\r\n?/g, '\n')

export function getDayNote(date: string): DayNoteDTO {
  const row = db.select().from(dayNotes).where(eq(dayNotes.date, date)).get()
  return { date, content: row?.content ?? '', updatedAt: row?.updatedAt ?? null }
}

export const dayNoteDates = () => db.select({ date: dayNotes.date }).from(dayNotes).all().map((r) => r.date)

// Typing saves again and again: the event log gets one edit a minute per day at most.
const EDIT_LOG_MS = 60_000
const logged = new Map<string, number>()

/** Stores a day's notes whole; text that is empty or all blank removes them. */
export function setDayNote(date: string, text: string): DayNoteDTO {
  const content = clean(text)
  const before = getDayNote(date)
  if (content === before.content) return before
  const now = Date.now()
  if (!content.trim()) {
    db.delete(dayNotes).where(eq(dayNotes.date, date)).run()
    if (before.updatedAt !== null) logEvent('day-note', date, 'delete')
    logged.delete(date)
  } else {
    db.insert(dayNotes).values({ date, content, updatedAt: now }).onConflictDoUpdate({ target: dayNotes.date, set: { content, updatedAt: now } }).run()
    if (before.updatedAt === null) logEvent('day-note', date, 'create', { length: content.length })
    else if (now - (logged.get(date) ?? 0) > EDIT_LOG_MS) logEvent('day-note', date, 'edit', { length: content.length })
    logged.set(date, now)
  }
  touchDates(date)
  return getDayNote(date)
}

export interface ImportResult {
  /** Days whose notes were written. */
  imported: number
  /** Days that already had exactly this text. */
  unchanged: number
  /** Days left alone because they have other notes already. */
  skipped: string[]
}

/** Writes many days' notes at once (a year's journal file). Days that already have notes are kept unless `overwrite`. */
export function importDayNotes(days: { date: string; content: string }[], overwrite: boolean): ImportResult {
  const result: ImportResult = { imported: 0, unchanged: 0, skipped: [] }
  db.transaction(() => {
    for (const d of days) {
      const before = getDayNote(d.date).content
      if (before === clean(d.content) || !d.content.trim()) result.unchanged++
      else if (before && !overwrite) result.skipped.push(d.date)
      else {
        setDayNote(d.date, d.content)
        result.imported++
      }
    }
  })
  return result
}

const untrailed = (s: string) => s.replace(/\n+$/, '')

/**
 * Stores what the editor sends, which was typed on top of `base` (the notes as the editor last knew them). When the
 * notes were added to elsewhere meanwhile (the MCP server appends, an undo puts filed text back), that is kept: at
 * the end or the start, where it was added. Any other change elsewhere loses to what was typed (`replaced`).
 */
export function saveDayNote(date: string, text: string, base: string): DayNoteSaved {
  const now = getDayNote(date).content
  const known = untrailed(clean(base))
  if (untrailed(now) === known) return setDayNote(date, text)
  if (known && now.startsWith(known)) {
    const tail = now.slice(known.length)
    return { ...setDayNote(date, untrailed(clean(text)) + tail), added: { at: 'end', text: tail } }
  }
  if (known && untrailed(now).endsWith(known)) {
    const head = now.slice(0, untrailed(now).length - known.length)
    return { ...setDayNote(date, head + clean(text)), added: { at: 'start', text: head } }
  }
  return { ...setDayNote(date, text), replaced: true }
}

/** Adds text at the end of a day's notes, on a line of its own. */
export function appendDayNote(date: string, text: string): DayNoteDTO {
  const { content } = getDayNote(date)
  return setDayNote(date, content.trim() ? `${content.replace(/\n*$/, '')}\n${clean(text)}` : clean(text))
}

/** Takes text out of a day's notes, where it last stands; nothing when it is not there as given. */
export function removeFromDayNote(date: string, text: string) {
  const { content } = getDayNote(date)
  const at = content.lastIndexOf(clean(text))
  if (at < 0 || !clean(text)) return
  setDayNote(date, `${content.slice(0, at).replace(/\n+$/, '')}\n${content.slice(at + clean(text).length).replace(/^\n+/, '')}`.trim())
}
