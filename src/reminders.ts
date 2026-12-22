import { useEffect } from 'react'
import type { OccurrenceDTO } from '../shared/types.ts'
import { api, unwrap } from './api.ts'
import { inform, openTab } from './state/ui.ts'

// Reminders of calendar events: while the app runs (in the tray too), each event that asks for one is announced
// that many minutes before it starts, as a desktop notification and as a notice in the window. Checked every half
// minute against the next two weeks of events; one that came due while the computer slept is announced on waking if
// the event has not started more than a quarter of an hour ago.

const CHECK_MS = 30_000
const AHEAD_MS = 15 * 86_400_000
const LATE_MS = 15 * 60_000
const KEY = 'reminders.done'

const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

/** The reminders that are due at `now` and have not been announced (`done` holds the announced ones' keys). */
export function dueReminders(occurrences: OccurrenceDTO[], now: number, done: Set<string>): { key: string; occurrence: OccurrenceDTO }[] {
  const out: { key: string; occurrence: OccurrenceDTO }[] = []
  for (const o of occurrences) {
    if (o.remindMin == null) continue
    const at = o.startAt - o.remindMin * 60_000
    const key = `${o.eventId}|${o.startAt}`
    if (at <= now && now < o.startAt + LATE_MS && !done.has(key)) out.push({ key, occurrence: o })
  }
  return out
}

function announce(o: OccurrenceDTO) {
  const when = o.allDay ? new Date(o.startAt).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }) : `${clock(o.startAt)}${o.location ? ` · ${o.location}` : ''}`
  inform(`${o.title}: ${when}`, { label: 'Calendar', run: () => openTab('calendar') })
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(o.title, { body: when, tag: `${o.eventId}|${o.startAt}` }).onclick = () => (window.focus(), openTab('calendar'))
  } catch {
    // The notice in the window is the reminder then.
  }
}

export function useReminders() {
  useEffect(() => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission().catch(() => {})
    let stopped = false
    const check = async () => {
      const now = Date.now()
      try {
        const { occurrences } = await unwrap(api.events.occurrences.$get({ query: { from: String(now - LATE_MS), to: String(now + AHEAD_MS) } }))
        if (stopped) return
        const done = new Set<string>(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[])
        const due = dueReminders(occurrences, now, done)
        for (const d of due) {
          announce(d.occurrence)
          done.add(d.key)
        }
        // Only the ones still ahead need remembering.
        if (due.length) localStorage.setItem(KEY, JSON.stringify([...done].filter((k) => Number(k.split('|')[1]) > now - 2 * LATE_MS)))
      } catch {
        // The server is not up yet, or is restarting: the next check will do.
      }
    }
    void check()
    const timer = setInterval(() => void check(), CHECK_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [])
}
