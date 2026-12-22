import { toIsoDate } from '../../shared/dates.ts'
import type { Recurrence } from '../../shared/types.ts'

// Calendar files (.ics, RFC 5545), as far as this calendar goes: events with a start and an end (or whole days), a
// place, notes, one reminder, and a repeat every nth day, week, month or year up to a day. What a file has beyond
// that (repeats on several weekdays, exceptions, a count of repeats, attendees) is left out, and events that cannot
// be read at all are counted as skipped. Times with a time zone name are read as this computer's local time, times
// ending in Z as UTC.

export interface FileEvent {
  uid: string | null
  title: string
  startAt: number
  endAt: number
  allDay: boolean
  location: string
  notes: string
  recurrence: Recurrence
  every: number
  until: string | null
  remindMin: number | null
  /** A repeat's occurrences that do not take place (written as EXDATE; not read back). */
  skip?: number[]
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
const escapeText = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1')
const unescapeText = (s: string) => s.replace(/\\([nN,;\\])/g, (_m, c: string) => (c === 'n' || c === 'N' ? '\n' : c))
const day = (t: number) => {
  const d = new Date(t)
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`
}
const utc = (t: number) => new Date(t).toISOString().replace(/[-:]|\.\d{3}/g, '')

/** Lines no longer than 75 bytes, the rest on lines that start with a space. */
function fold(line: string): string {
  const out: string[] = []
  let rest = line
  while (Buffer.byteLength(rest) > 75) {
    let cut = 74
    while (Buffer.byteLength(rest.slice(0, cut)) > 74) cut--
    out.push(rest.slice(0, cut))
    rest = ` ${rest.slice(cut)}`
  }
  out.push(rest)
  return out.join('\r\n')
}

const FREQ: Record<Exclude<Recurrence, 'none'>, string> = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' }

export function writeCalendar(events: FileEvent[], now = Date.now()): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Logtracker//Calendar//EN', 'CALSCALE:GREGORIAN']
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${utc(now)}`)
    if (e.allDay) lines.push(`DTSTART;VALUE=DATE:${day(e.startAt)}`, `DTEND;VALUE=DATE:${day(e.endAt)}`)
    else lines.push(`DTSTART:${utc(e.startAt)}`, `DTEND:${utc(e.endAt)}`)
    lines.push(`SUMMARY:${escapeText(e.title)}`)
    if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`)
    if (e.notes) lines.push(`DESCRIPTION:${escapeText(e.notes)}`)
    if (e.recurrence !== 'none') {
      const until = e.until ? `;UNTIL=${e.until.replace(/-/g, '')}${e.allDay ? '' : 'T235959'}` : ''
      lines.push(`RRULE:FREQ=${FREQ[e.recurrence]}${e.every > 1 ? `;INTERVAL=${e.every}` : ''}${until}`)
    }
    for (const t of e.recurrence !== 'none' ? (e.skip ?? []) : []) lines.push(e.allDay ? `EXDATE;VALUE=DATE:${day(t)}` : `EXDATE:${utc(t)}`)
    if (e.remindMin != null) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(e.title)}`, `TRIGGER:-PT${e.remindMin}M`, 'END:VALARM')
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}

interface Prop {
  name: string
  params: Record<string, string>
  value: string
}

function prop(line: string): Prop | null {
  // The name and its parameters end at the first colon outside quotes.
  let quoted = false
  let at = -1
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted
    else if (line[i] === ':' && !quoted) {
      at = i
      break
    }
  }
  if (at < 0) return null
  const [name, ...rest] = line.slice(0, at).split(';')
  const params: Record<string, string> = {}
  for (const p of rest) {
    const eq = p.indexOf('=')
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '')
  }
  return { name: name!.toUpperCase(), params, value: line.slice(at + 1) }
}

/** A DATE or DATE-TIME value → epoch ms, and whether it is a whole day. */
function time(p: Prop): { t: number; allDay: boolean } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(p.value.trim())
  if (!m) return null
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4] ?? '0', m[5] ?? '0', m[6] ?? '0'].map(Number) as [number, number, number, number, number, number]
  if (m[4] === undefined) return { t: new Date(y, mo - 1, d).getTime(), allDay: true }
  return { t: m[7] ? Date.UTC(y, mo - 1, d, h, mi, s) : new Date(y, mo - 1, d, h, mi, s).getTime(), allDay: false }
}

/** "P1DT2H30M", "-PT15M", "P1W" → ms. */
function durationMs(v: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim())
  if (!m) return null
  const ms = ((Number(m[2] ?? 0) * 7 + Number(m[3] ?? 0)) * 86_400 + Number(m[4] ?? 0) * 3600 + Number(m[5] ?? 0) * 60 + Number(m[6] ?? 0)) * 1000
  return m[1] === '-' ? -ms : ms
}

const RECURRENCE: Record<string, Recurrence> = { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' }

export function parseCalendar(text: string): { events: FileEvent[]; skipped: number } {
  // Unfold: a line that starts with a space or a tab continues the one before.
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const events: FileEvent[] = []
  let skipped = 0
  let cur: Prop[] | null = null
  let alarm: Prop[] | null = null
  let reminder: number | null = null
  for (const line of lines) {
    const p = prop(line)
    if (!p) continue
    if (p.name === 'BEGIN' && p.value.toUpperCase() === 'VEVENT') {
      cur = []
      reminder = null
    } else if (p.name === 'BEGIN' && p.value.toUpperCase() === 'VALARM' && cur) alarm = []
    else if (p.name === 'END' && p.value.toUpperCase() === 'VALARM' && alarm) {
      const trigger = alarm.find((a) => a.name === 'TRIGGER')
      const ms = trigger && trigger.params.RELATED !== 'END' ? durationMs(trigger.value) : null
      // The earliest reminder before the start.
      if (ms != null && ms <= 0) reminder = Math.max(reminder ?? 0, Math.round(-ms / 60_000))
      alarm = null
    } else if (p.name === 'END' && p.value.toUpperCase() === 'VEVENT' && cur) {
      const e = toEvent(cur, reminder)
      if (e) events.push(e)
      else skipped++
      cur = null
    } else if (alarm) alarm.push(p)
    else if (cur) cur.push(p)
  }
  return { events, skipped }
}

function toEvent(props: Prop[], remindMin: number | null): FileEvent | null {
  const get = (name: string) => props.find((p) => p.name === name)
  const start = get('DTSTART') && time(get('DTSTART')!)
  // An occurrence moved or changed on its own (RECURRENCE-ID) has no place here: the series is taken as it is.
  if (!start || get('RECURRENCE-ID')) return null
  const endProp = get('DTEND')
  const dur = get('DURATION') && durationMs(get('DURATION')!.value)
  let endAt = (endProp && time(endProp)?.t) || (dur ? start.t + dur : 0)
  if (!endAt || endAt < start.t) endAt = start.allDay ? new Date(new Date(start.t).setDate(new Date(start.t).getDate() + 1)).getTime() : start.t
  let recurrence: Recurrence = 'none'
  let every = 1
  let until: string | null = null
  const rule = get('RRULE')
  if (rule) {
    const parts = Object.fromEntries(rule.value.split(';').map((kv) => kv.split('=') as [string, string]))
    recurrence = RECURRENCE[(parts.FREQ ?? '').toUpperCase()] ?? 'none'
    every = Math.max(1, Number(parts.INTERVAL) || 1)
    const u = parts.UNTIL && time({ name: 'UNTIL', params: {}, value: parts.UNTIL })
    if (u) until = toIsoDate(new Date(u.t))
    // A number of repeats: turned into the day of the last one, as near as the rule allows.
    else if (recurrence !== 'none' && Number(parts.COUNT) > 0) {
      const n = (Number(parts.COUNT) - 1) * every
      const d = new Date(start.t)
      if (recurrence === 'daily') d.setDate(d.getDate() + n)
      else if (recurrence === 'weekly') d.setDate(d.getDate() + 7 * n)
      else if (recurrence === 'monthly') d.setMonth(d.getMonth() + n)
      else d.setFullYear(d.getFullYear() + n)
      until = toIsoDate(d)
    }
  }
  return {
    uid: get('UID')?.value.trim() || null,
    title: unescapeText(get('SUMMARY')?.value ?? '').trim() || '(no title)',
    startAt: start.t,
    endAt,
    allDay: start.allDay,
    location: unescapeText(get('LOCATION')?.value ?? ''),
    notes: unescapeText(get('DESCRIPTION')?.value ?? ''),
    recurrence,
    every,
    until,
    remindMin,
  }
}
