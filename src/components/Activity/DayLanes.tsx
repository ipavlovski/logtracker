import { type CSSProperties, type ReactNode } from 'react'
import { dayBounds, type Session } from '../../../shared/activity.ts'
import type { GpsDayDTO } from '../../../shared/types.ts'
import { api, unwrap } from '../../api.ts'
import { useFetch } from '../../hooks/useFetch.ts'
import { useRevision } from '../../state/bus.ts'
import { openDay } from '../../state/day.ts'
import { useTagColor } from '../../state/taxonomy.ts'
import { openTab, type TabId } from '../../state/ui.ts'
import { useThemeKind } from '../../themes/state.ts'
import { clock, duration, KIND_LABEL, kindColor, placeNamer } from '../Map/kinds.ts'
import styles from './Activity.module.css'

// The day on one timeline, a lane per tab: at the computer, where (the Map's stays and trips), what was planned
// (events), and what was done on screen and said (pages, videos, AI prompts, messages) as marks at their minute.
// A lane opens its tab on this day. Each lane is drawn only when the day has something in it.

const HOURS = [0, 3, 6, 9, 12, 15, 18, 21, 24]

interface Bar {
  start: number
  end: number
  color: string
  title: string
  label?: string
}

export function DayLanes({ date, sessions }: { date: string; sessions: Session[] }) {
  const [start, end] = dayBounds(date)
  const rev = useRevision()
  const theme = useThemeKind()
  const tagColor = useTagColor()
  const range = { from: String(start), to: String(end) }
  const key = `${date}|${rev}`
  // A day without GPS answers 404: no lane then.
  const gps = useFetch(`lanes-gps|${key}`, (signal) => unwrap(api.gps.day[':date'].$get({ param: { date } }, { init: { signal } })).catch(() => null as GpsDayDTO | null))
  const events = useFetch(`lanes-events|${key}`, (signal) => unwrap(api.events.occurrences.$get({ query: range }, { init: { signal } })))
  const visits = useFetch(`lanes-visits|${key}`, (signal) => unwrap(api.digital.chrome.visits.$get({ query: range }, { init: { signal } })))
  const watches = useFetch(`lanes-watches|${key}`, (signal) => unwrap(api.digital.youtube.watches.$get({ query: range }, { init: { signal } })))
  const chats = useFetch(`lanes-ai|${key}`, (signal) => unwrap(api.digital.ai.chats.$get({ query: range }, { init: { signal } })))
  const messages = useFetch(`lanes-comms|${key}`, (signal) => unwrap(api.comms.messages.$get({ query: { ...range, limit: '2000' } }, { init: { signal } })))

  const pct = (t: number) => `${((Math.min(end, Math.max(start, t)) - start) / (end - start)) * 100}%`
  const bars = (list: Bar[]) =>
    list.map((b, i) => (
      <span key={i} className={styles.laneBar} style={{ left: pct(b.start), width: `calc(${pct(b.end)} - ${pct(b.start)})`, '--c': b.color } as CSSProperties} title={b.title}>
        {b.label}
      </span>
    ))
  const marks = (times: number[], color: string) => {
    // One mark per minute at most: a busy hour is a block of them, not thousands of elements.
    const minutes = [...new Set(times.filter((t) => t >= start && t < end).map((t) => Math.floor(t / 60_000)))]
    return minutes.map((m) => <i key={m} className={styles.laneMark} style={{ left: pct(m * 60_000), '--c': color } as CSSProperties} />)
  }

  const day = gps.data
  const name = day ? placeNamer(day.places, day.homebaseId, day.segments.flatMap((s) => [s.placeId, s.fromPlaceId, s.toPlaceId])) : () => ''
  const prompts = (chats.data?.chats ?? []).flatMap((c) => (c.prompts.length ? c.prompts.map((p) => p.at) : [c.startedAt]))
  const timed = (events.data?.occurrences ?? []).filter((o) => !o.allDay)
  const allDay = (events.data?.occurrences ?? []).filter((o) => o.allDay)
  const sent = messages.data?.messages ?? []

  const lanes: { label: string; tab: TabId; count: string; body: ReactNode }[] = []
  if (sessions.length)
    lanes.push({
      label: 'Computer',
      tab: 'activity',
      count: duration(sessions.reduce((n, s) => n + s.activeMs, 0)),
      body: bars(sessions.map((s) => ({ start: s.startAt, end: s.endAt, color: 'var(--accent)', title: `At the computer ${clock(s.startAt)} – ${clock(s.endAt)} · ${duration(s.activeMs)} of input` }))),
    })
  if (day?.segments.some((s) => s.kind !== 'gap'))
    lanes.push({
      label: 'Where',
      tab: 'map',
      count: `${day.segments.filter((s) => s.placeId).length} stays`,
      body: bars(
        day.segments
          .filter((s) => s.kind !== 'gap')
          .map((s) => ({ start: s.start, end: s.end, color: kindColor(s.kind, theme), label: s.placeId ? name(s.placeId) : '', title: `${s.placeId ? name(s.placeId) : KIND_LABEL[s.kind]} ${clock(s.start)} – ${clock(s.end)} · ${duration(s.end - s.start)}` })),
      ),
    })
  if (timed.length || allDay.length)
    lanes.push({
      label: 'Calendar',
      tab: 'calendar',
      count: allDay.length ? allDay.map((o) => o.title).join(', ') : String(timed.length),
      body: bars(timed.map((o) => ({ start: o.startAt, end: o.endAt, color: o.tags[0] ? tagColor(o.tags[0]) : 'var(--series-3)', label: o.title, title: `${o.title} ${clock(o.startAt)} – ${clock(o.endAt)}${o.location ? ` · ${o.location}` : ''}` }))),
    })
  if (visits.data?.visits.length) lanes.push({ label: 'Pages', tab: 'digital', count: `${visits.data.visits.length}${visits.data.more ? '+' : ''}`, body: marks(visits.data.visits.map((v) => v.at), 'var(--series-1)') })
  if (watches.data?.watches.length) lanes.push({ label: 'Videos', tab: 'digital', count: String(watches.data.watches.length), body: marks(watches.data.watches.map((w) => w.at), 'var(--series-4)') })
  if (prompts.some((t) => t >= start && t < end)) lanes.push({ label: 'AI prompts', tab: 'digital', count: String(prompts.filter((t) => t >= start && t < end).length), body: marks(prompts, 'var(--series-5)') })
  if (sent.length) lanes.push({ label: 'Messages', tab: 'comms', count: `${sent.filter((m) => m.direction === 'out').length} out, ${sent.filter((m) => m.direction === 'in').length} in`, body: marks(sent.map((m) => m.at), 'var(--series-2)') })

  if (lanes.length < 2) return null
  return (
    <section className={styles.lanes} aria-label="The day across the tabs">
      <h3>The day across the tabs</h3>
      <div className={styles.laneHours}>
        <span />
        <div>
          {HOURS.map((h) => (
            <span key={h} style={{ left: `${(h / 24) * 100}%` }}>
              {h}
            </span>
          ))}
        </div>
        <span />
      </div>
      {lanes.map((l) => (
        <div key={l.label} className={styles.lane}>
          <button onClick={() => (l.tab === 'activity' ? undefined : l.tab === 'calendar' || l.tab === 'comms' ? openTab(l.tab) : openDay(date, l.tab))} title={l.tab === 'activity' ? undefined : `Open ${l.label.toLowerCase()} for this day`}>
            {l.label}
          </button>
          <div className={styles.laneTrack}>{l.body}</div>
          <span className={styles.laneCount} title={l.count}>
            {l.count}
          </span>
        </div>
      ))}
    </section>
  )
}
