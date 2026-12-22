import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { bin, BIN_MS, dayBounds, daySessions, partOfDay, rollup, SESSION_PAD_MS, union, type ActivitySpansDTO, type Session, type Span } from '../../../shared/activity.ts'
import { formatJournalDate, shiftDate, today, weekday } from '../../../shared/dates.ts'
import { api, unwrap } from '../../api.ts'
import { useFetch, useTicker } from '../../hooks/useFetch.ts'
import { emitChange, useRevision } from '../../state/bus.ts'
import { useDay } from '../../state/day.ts'
import { useTagColor } from '../../state/taxonomy.ts'
import { notify } from '../../state/ui.ts'
import { TagLabel, TagPick } from '../Taxonomy/Taxonomy.tsx'
import { clock, duration } from '../Map/kinds.ts'
import { DayLanes } from './DayLanes.tsx'
import styles from './Activity.module.css'

// Days shown in the overview, ending on the day shown.
const OVERVIEW_DAYS = 14
const REFRESH_MS = 60_000

interface Day {
  date: string
  start: number
  end: number
  /** Input ms per 5-minute slot. */
  bins: number[]
  /** Whether each slot was recorded at all (idle vs. computer off or app closed). */
  tracked: boolean[]
  sessions: Session[]
  activeMs: number
  input: Span[]
  /** The tag each slot went to. */
  projects: (string | null)[]
  /** Time away from the computer put in by hand (counted in the input). */
  manual: ActivitySpansDTO['manual']
}

function buildDay(date: string, data: ActivitySpansDTO, tags: Map<number, string>): Day {
  const [start, end] = dayBounds(date)
  const input = union(data.input, start, end)
  const bins = bin(input, start, end)
  return {
    date,
    start,
    end,
    bins,
    tracked: bin(data.tracked, start, end).map((ms, i) => ms > 0 || bins[i]! > 0),
    sessions: daySessions(data.input, start, end),
    activeMs: bins.reduce((a, b) => a + b, 0),
    input,
    projects: bins.map((_, i) => tags.get(start + i * BIN_MS) ?? null),
    manual: data.manual.filter((m) => m.endAt > start && m.startAt < end),
  }
}

/** Tags the slots [from, to) touches (null untags them). */
const tagSlots = (from: number, to: number, tag: string | null) =>
  unwrap(api.taxonomy.activity.$put({ json: { from, to, tag } })).then(() => emitChange('activity'), (err: Error) => notify(err.message))

/** Input time per tag (tagged slots only), most first. */
function projectTotals(day: Day, i0 = 0, i1 = day.bins.length): [string, number][] {
  const m = new Map<string, number>()
  for (let i = i0; i < i1; i++) {
    const p = day.projects[i]
    if (p && day.bins[i]) m.set(p, (m.get(p) ?? 0) + day.bins[i]!)
  }
  return [...m].sort((a, b) => b[1] - a[1])
}

/** The tag most of a session's input went to, if any of it is tagged. */
function sessionProject(day: Day, s: Session): string | null {
  return projectTotals(day, Math.floor((s.startAt - day.start) / BIN_MS), Math.ceil((s.endAt - day.start) / BIN_MS))[0]?.[0] ?? null
}

/** The Activity tab: keyboard/mouse activity of a day in 5-minute slots, grouped into sessions. The day is shared with the Map tab.
 *  Slots are tagged: drag across the bars to pick a stretch, or tag a whole session. */
export function Activity() {
  const [date, setDate] = useDay()
  const isToday = date === today()
  const tick = useTicker(REFRESH_MS)
  const first = shiftDate(date, -(OVERVIEW_DAYS - 1))
  const from = dayBounds(first)[0]
  const to = dayBounds(date)[1]
  const rev = useRevision()
  const { data, error } = useFetch<ActivitySpansDTO>(`activity|${from}|${to}|${isToday ? tick : 0}|${rev}`, (signal) =>
    // Past both ends: a session over midnight is judged on the whole of it.
    unwrap(api.activity.spans.$get({ query: { from: String(from - SESSION_PAD_MS), to: String(to + SESSION_PAD_MS) } }, { init: { signal } })),
  )

  const dayFrom = dayBounds(date)[0]
  const tagged = useFetch(`activity-projects|${dayFrom}|${to}|${rev}`, (signal) => unwrap(api.taxonomy.activity.$get({ query: { from: String(dayFrom), to: String(to) } }, { init: { signal } })))
  const tags = useMemo(() => new Map(tagged.data?.slots.map((s) => [s.at, s.tag])), [tagged.data])
  const days = useMemo(
    () => (data ? Array.from({ length: OVERVIEW_DAYS }, (_, i) => buildDay(shiftDate(first, i), data, tags)).reverse() : []),
    [data, first, tags],
  )
  const day = days[0]?.date === date ? days[0] : undefined
  const anyData = days.some((d) => d.tracked.some(Boolean))

  return (
    <div className={styles.frame}>
      <header className={styles.header}>
        <h2>Activity</h2>
        <span className={styles.muted}>{formatJournalDate(date)}</span>
        {data && (
          <span className={styles.status} title={data.recording ? 'Recording keyboard and mouse activity' : 'Only the desktop app records activity'}>
            <i className={data.recording ? styles.live : ''} /> {data.recording ? 'recording' : 'not recording'}
          </span>
        )}
        <div className={styles.actions}>
          <button onClick={() => setDate(shiftDate(date, -1))} title="Previous day">
            ‹
          </button>
          <button onClick={() => setDate(shiftDate(date, 1))} disabled={isToday} title="Next day">
            ›
          </button>
        </div>
      </header>
      {error ? (
        <p className={styles.empty}>{error.message}</p>
      ) : !data ? (
        <div className={styles.placeholder} />
      ) : !anyData ? (
        <p className={styles.empty}>
          No activity recorded {OVERVIEW_DAYS} days up to {formatJournalDate(date)}. Activity is recorded while the desktop app is running: keyboard and
          mouse input, in 5-minute slots.
        </p>
      ) : (
        <>
          {day && <DayView day={day} />}
          <Away date={date} manual={day?.manual ?? []} />
          <DayLanes date={date} sessions={day?.sessions ?? []} />
          <Totals date={date} tick={isToday ? tick : 0} />
          <Overview days={days} onDate={setDate} />
        </>
      )}
    </div>
  )
}

function DayView({ day }: { day: Day }) {
  const totals = projectTotals(day)
  // The zoomed session, by its start (the live session's end moves on every refresh).
  const [zoomAt, setZoomAt] = useState<number | null>(null)
  const zoom = day.sessions.find((s) => s.startAt === zoomAt)
  const toggleZoom = (s: Session) => setZoomAt(s.startAt === zoom?.startAt ? null : s.startAt)
  const firstInput = day.input[0]?.startAt
  const lastInput = day.input.at(-1)?.endAt

  return (
    <>
      <section className={styles.stats}>
        <Stat label="Active" value={duration(day.activeMs)} />
        <Stat label="Sessions" value={String(day.sessions.length)} />
        <Stat label="In sessions" value={duration(day.sessions.reduce((n, s) => n + s.endAt - s.startAt, 0))} />
        <Stat label="First – last input" value={firstInput != null && lastInput != null ? `${clock(firstInput)} – ${clock(lastInput)}` : '—'} />
      </section>
      {totals.length > 0 && (
        <section className={styles.projectTotals} aria-label="Input per tag">
          {totals.map(([id, ms]) => (
            <span key={id}>
              <TagLabel tag={id} /> <b>{duration(ms)}</b>
            </span>
          ))}
          <span className={styles.muted}>untagged {duration(day.activeMs - totals.reduce((n, [, ms]) => n + ms, 0))}</span>
        </section>
      )}

      <Chart key={zoom?.startAt ?? 'day'} day={day} zoom={zoom} onBand={toggleZoom} onUnzoom={() => setZoomAt(null)} />

      {day.sessions.length > 0 && (
        <section className={styles.sessions}>
          <table>
            <thead>
              <tr>
                <th>Session</th>
                <th>Time</th>
                <th className={styles.num}>Length</th>
                <th className={styles.num}>Input</th>
                <th>Tag</th>
              </tr>
            </thead>
            <tbody>
              {day.sessions.map((s) => (
                <tr key={s.startAt} className={s.startAt === zoom?.startAt ? styles.zoomed : ''} onClick={() => toggleZoom(s)} title="Zoom into this session">

                  <td>{partOfDay(s)}</td>
                  <td>
                    {clock(s.startAt)} – {clock(s.endAt)}
                  </td>
                  <td className={styles.num}>{duration(s.endAt - s.startAt)}</td>
                  <td className={styles.num}>
                    {duration(s.activeMs)} <span className={styles.muted}>{Math.round((s.activeMs / (s.endAt - s.startAt)) * 100)}%</span>
                  </td>
                  <td>
                    <TagPick value={sessionProject(day, s)} onChange={(tag) => tagSlots(s.startAt, s.endAt, tag)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  )
}

/** Slots a zoomed view fits across the chart's width (4 hours); longer sessions scroll sideways. */
const ZOOM_BINS = 48
/** Narrowest a zoomed slot gets: two slots (one 10-minute mark) leave the slanted labels clear of each other; narrower panes scroll. */
const ZOOM_SLOT_PX = 9

/** Slot range [i0, i1) of a zoomed session: the session plus a slot either side, widened around it to at least ZOOM_BINS. */
function zoomRange(day: Day, s: Session): [number, number] {
  const n = day.bins.length
  let i0 = Math.max(0, Math.floor((s.startAt - day.start) / BIN_MS) - 1)
  let i1 = Math.min(n, Math.ceil((s.endAt - day.start) / BIN_MS) + 1)
  const short = ZOOM_BINS - (i1 - i0)
  if (short > 0) {
    i0 = Math.max(0, i0 - Math.floor(short / 2))
    i1 = Math.min(n, i0 + ZOOM_BINS)
    i0 = Math.max(0, i1 - ZOOM_BINS)
  }
  return [i0, i1]
}

/** Bars, tag lane, session lane and time axis of the whole day, or of the slots around one session (`zoom`).
 *  Dragging across the bars selects slots, to tag. */
function Chart({ day, zoom, onBand, onUnzoom }: { day: Day; zoom?: Session; onBand: (s: Session) => void; onUnzoom: () => void }) {
  const [hover, setHover] = useState<number | null>(null)
  // Selected slots, by index: the slot the drag started on and the one it is over.
  const [sel, setSel] = useState<{ a: number; b: number } | null>(null)
  const dragging = useRef(false)
  useEffect(() => {
    const up = () => (dragging.current = false)
    window.addEventListener('mouseup', up)
    return () => window.removeEventListener('mouseup', up)
  }, [])
  const s0 = sel ? Math.min(sel.a, sel.b) : -1
  const s1 = sel ? Math.max(sel.a, sel.b) + 1 : -1
  const selFrom = day.start + s0 * BIN_MS
  const selTo = Math.min(day.end, day.start + s1 * BIN_MS)
  const selProjects = sel ? new Set(day.projects.slice(s0, s1)) : null
  const selValue = selProjects?.size === 1 ? [...selProjects][0]! : null
  const tagColor = useTagColor()
  const colorOf = (tag: string | null) => (tag ? tagColor(tag) : undefined)
  const lane = useRef<HTMLDivElement>(null)
  const laneWidth = useWidth(lane)
  const [i0, i1] = zoom ? zoomRange(day, zoom) : [0, day.bins.length]
  const from = day.start + i0 * BIN_MS
  const to = Math.min(day.end, day.start + i1 * BIN_MS)
  const frac = (t: number) => (Math.min(to, Math.max(from, t)) - from) / (to - from)
  const ticks: { t: number; label: string; hour?: boolean }[] = zoom
    ? // Every 10 minutes, slanted; labels end at their mark, so none within two slots of the left edge where it'd be cut off.
      Array.from({ length: i1 - i0 - 2 }, (_, k) => day.start + (i0 + k + 2) * BIN_MS)
        .filter((t) => new Date(t).getMinutes() % 10 === 0)
        .map((t) => ({ t, label: clock(t), hour: new Date(t).getMinutes() === 0 }))
    : [0, 3, 6, 9, 12, 15, 18, 21].map((h) => {
        const d = new Date(day.start)
        d.setHours(h)
        return { t: d.getTime(), label: String(h).padStart(2, '0') }
      })

  return (
    <section className={styles.chart}>
      <div className={styles.readout}>
        {zoom && (
          <button className={styles.unzoom} onClick={onUnzoom} title="Back to the whole day">
            ‹ Day
          </button>
        )}
        {sel ? (
          <span className={styles.selection}>
            <b>
              {clock(selFrom)}–{clock(selTo)}
            </b>{' '}
            {duration(day.bins.slice(s0, s1).reduce((a, b) => a + b, 0))} of input ·
            <TagPick always value={selValue} onChange={(tag) => (setSel(null), tagSlots(selFrom, selTo, tag))} />
            {selProjects!.size > 1 && <span className={styles.muted}>several tags</span>}
            {[...selProjects!].some(Boolean) && (
              <button className={styles.unzoom} onClick={() => (void tagSlots(selFrom, selTo, null), setSel(null))} title="Untag these slots">
                untag
              </button>
            )}
            <button className={styles.unzoom} onClick={() => setSel(null)} title="Clear the selection (Esc)">
              ×
            </button>
          </span>
        ) : hover != null ? (
          <span>
            <b>
              {clock(day.start + hover * BIN_MS)}–{clock(Math.min(day.end, day.start + (hover + 1) * BIN_MS))}
            </b>{' '}
            {day.tracked[hover] ? `${duration(day.bins[hover]!)} of input` : 'not recorded'}
            {day.projects[hover] && <> · {day.projects[hover]}</>}
          </span>
        ) : zoom ? (
          <span>
            <b>
              {partOfDay(zoom)} {clock(zoom.startAt)} – {clock(zoom.endAt)}
            </b>{' '}
            {duration(zoom.activeMs)} of input in {duration(zoom.endAt - zoom.startAt)}
          </span>
        ) : (
          <span className={styles.muted}>Input per 5-minute slot · blank: not recorded · click a session to zoom in · drag across the bars to tag them</span>
        )}
      </div>
      <div className={zoom ? styles.scroll : ''}>
        <div style={zoom ? { width: `${(Math.max(ZOOM_BINS, i1 - i0) / ZOOM_BINS) * 100}%`, minWidth: (i1 - i0) * ZOOM_SLOT_PX } : undefined}>
          <div
            className={styles.bars}
            style={{ '--n': i1 - i0 } as CSSProperties}
            onMouseLeave={() => setHover(null)}
            onKeyDown={(e) => e.key === 'Escape' && setSel(null)}
            tabIndex={-1}
          >
            {day.bins.slice(i0, i1).map((ms, k) => {
              const i = i0 + k
              return (
                <div
                  key={i}
                  className={`${styles.slot} ${day.tracked[i] ? '' : styles.untracked} ${hover === i ? styles.hovered : ''} ${i >= s0 && i < s1 ? styles.picked : ''} ${day.projects[i] ? styles.tagged : ''}`}
                  style={{ '--c': colorOf(day.projects[i]!) } as CSSProperties}
                  onMouseDown={(e) => {
                    if (e.button !== 0) return
                    e.preventDefault()
                    e.currentTarget.parentElement?.focus()
                    dragging.current = true
                    setSel(sel && s1 - s0 === 1 && s0 === i ? null : { a: i, b: i })
                  }}
                  onMouseEnter={() => {
                    setHover(i)
                    if (dragging.current) setSel((s) => s && { ...s, b: i })
                  }}
                >
                  {ms > 0 && <span style={{ height: `${Math.max(4, (ms / BIN_MS) * 100)}%` }} />}
                </div>
              )
            })}
          </div>
          <div className={styles.projectLane} style={{ '--n': i1 - i0 } as CSSProperties} aria-hidden>
            {day.projects.slice(i0, i1).map((p, k) => (
              <i key={k} style={p ? ({ '--c': colorOf(p) } as CSSProperties) : undefined} />
            ))}
          </div>
          <div className={`${styles.axis} ${zoom ? styles.slanted : ''}`}>
            {ticks.map(({ t, label, hour }) => (
              <Fragment key={t}>
                {zoom && <i className={hour ? styles.hour : ''} style={{ left: `${frac(t) * 100}%` }} />}
                <span className={`${t === from ? styles.edge : ''} ${hour ? styles.hour : ''}`} style={{ left: `${frac(t) * 100}%` }}>
                  {label}
                </span>
              </Fragment>
            ))}
          </div>
          <div className={styles.lane} ref={lane}>
            {day.sessions
              .filter((s) => s.endAt > from && s.startAt < to)
              .map((s) => (
                <SessionBand
                  key={s.startAt}
                  s={s}
                  start={frac(s.startAt)}
                  size={frac(s.endAt) - frac(s.startAt)}
                  laneWidth={laneWidth}
                  zoomed={s.startAt === zoom?.startAt}
                  onClick={() => onBand(s)}
                />
              ))}
          </div>
        </div>
      </div>
    </section>
  )
}

function SessionBand({ s, start, size, laneWidth, zoomed, onClick }: { s: Session; start: number; size: number; laneWidth: number; zoomed: boolean; onClick: () => void }) {
  const long = `${partOfDay(s)} · ${duration(s.endAt - s.startAt)}`
  // As much of "Morning · 3 h 05" as fits the band (~7 px per character).
  const px = size * laneWidth - 14
  const label = px >= long.length * 7 ? long : px >= duration(s.endAt - s.startAt).length * 7 ? duration(s.endAt - s.startAt) : ''
  return (
    <button
      className={`${styles.band} ${zoomed ? styles.zoomed : ''}`}
      style={{ left: `${start * 100}%`, width: `${size * 100}%` }}
      onClick={onClick}
      title={`${long} (${clock(s.startAt)} – ${clock(s.endAt)}, ${duration(s.activeMs)} of input) · ${zoomed ? 'click for the whole day' : 'click to zoom in'}`}
    >
      <em>{label}</em>
    </button>
  )
}

function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(e!.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return w
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.stat}>
      <span>{label}</span>
      <b>{value}</b>
    </div>
  )
}

/** Time away from the computer, put in by hand: it counts as activity, under its tag (a meeting, a site visit). */
function Away({ date, manual }: { date: string; manual: ActivitySpansDTO['manual'] }) {
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState('09:00')
  const [to, setTo] = useState('10:00')
  const [tag, setTag] = useState<string | null>(null)
  const at = (hhmm: string) => new Date(`${date}T${hhmm}:00`).getTime()
  const done = () => emitChange('activity')
  const add = () =>
    unwrap(api.activity.manual.$post({ json: { from: at(from), to: at(to), tag } })).then(() => (setOpen(false), done()), (err: Error) => notify(err.message))
  const remove = (id: number) => unwrap(api.activity.manual[':id'].$delete({ param: { id: String(id) } })).then(done, (err: Error) => notify(err.message))
  return (
    <section className={styles.away}>
      {manual.map((m) => (
        <span key={m.id} className={styles.awayItem} title="Put in by hand: counted as activity">
          away {clock(m.startAt)} – {clock(m.endAt)}
          <button onClick={() => void remove(m.id)} aria-label="Remove this time" title="Remove (its slots keep their tag until untagged)">
            ×
          </button>
        </span>
      ))}
      {open ? (
        <span className={styles.awayForm} onKeyDown={(e) => e.key === 'Enter' && void add()}>
          from <input type="time" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" /> to <input type="time" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
          <TagPick value={tag} onChange={(t) => setTag(t)} always />
          <button onClick={() => void add()}>Add</button>
          <button onClick={() => setOpen(false)}>Cancel</button>
        </span>
      ) : (
        <button onClick={() => setOpen(true)} title="Work done away from the computer (a meeting, a site visit, reading on paper): counted as activity, under a tag">
          + time away from the computer
        </button>
      )}
    </section>
  )
}

/** Where the week's or the month's time went: input time per tag over the 7 or 30 days up to the day shown. */
function Totals({ date, tick }: { date: string; tick: number }) {
  const [span, setSpan] = useState<7 | 30>(() => (localStorage.getItem('activity.totals') === '30' ? 30 : 7))
  const rev = useRevision()
  const from = dayBounds(shiftDate(date, 1 - span))[0]
  const to = dayBounds(date)[1]
  const spans = useFetch<ActivitySpansDTO>(`activity-totals|${from}|${to}|${tick}`, (signal) => unwrap(api.activity.spans.$get({ query: { from: String(from), to: String(to) } }, { init: { signal } })))
  const slots = useFetch(`activity-total-tags|${from}|${to}|${rev}`, (signal) => unwrap(api.taxonomy.activity.$get({ query: { from: String(from), to: String(to) } }, { init: { signal } })))
  const r = useMemo(() => (spans.data && slots.data ? rollup(spans.data.input, new Map(slots.data.slots.map((s) => [s.at, s.tag])), from, to) : null), [spans.data, slots.data, from, to])
  const pick = (n: 7 | 30) => (localStorage.setItem('activity.totals', String(n)), setSpan(n))
  return (
    <section className={styles.totals}>
      <h3>
        By tag, last
        {([7, 30] as const).map((n) => (
          <button key={n} className={span === n ? styles.on : ''} onClick={() => pick(n)}>
            {n} days
          </button>
        ))}
        {r && r.activeMs > 0 && (
          <span className={styles.muted}>
            {duration(r.activeMs)} active · {duration(r.activeMs / Math.max(1, r.activeDays))} a day over {r.activeDays} day{r.activeDays === 1 ? '' : 's'}
          </span>
        )}
      </h3>
      {r && !r.activeMs && <p className={styles.muted}>Nothing recorded in these days.</p>}
      {r && r.activeMs > 0 && (
        <ul>
          {r.byTag.map(([tag, ms]) => (
            <TotalRow key={tag} tag={tag} ms={ms} of={r.activeMs} />
          ))}
          {r.untaggedMs > 0 && <TotalRow tag={null} ms={r.untaggedMs} of={r.activeMs} />}
        </ul>
      )}
    </section>
  )
}

function TotalRow({ tag, ms, of }: { tag: string | null; ms: number; of: number }) {
  const color = useTagColor()(tag)
  return (
    <li>
      <span>{tag ? <TagLabel tag={tag} /> : <i className={styles.muted}>untagged</i>}</span>
      <span className={styles.totalBar}>
        <span style={{ width: `${(ms / of) * 100}%`, background: color }} />
      </span>
      <b>{duration(ms)}</b>
      <span className={styles.muted}>{Math.round((ms / of) * 100)}%</span>
    </li>
  )
}

/** One strip per day: slot shade is input time, the line under it the sessions. Click a day to show it. */
function Overview({ days, onDate }: { days: Day[]; onDate: (date: string) => void }) {
  return (
    <section className={styles.overview}>
      <h3>Last {days.length} days</h3>
      {days.map((d) => (
        <button key={d.date} className={styles.row} onClick={() => onDate(d.date)} title={`${formatJournalDate(d.date)}: ${duration(d.activeMs)} active`}>
          <span className={styles.rowDate}>
            {weekday(d.date).slice(0, 3)} {d.date.slice(5)}
          </span>
          <span className={styles.strip}>
            <svg viewBox={`0 0 ${d.bins.length} 1`} preserveAspectRatio="none" shapeRendering="crispEdges" aria-hidden>
              {runs(d.tracked).map(([a, b]) => (
                <rect key={`t${a}`} className={styles.tracked} x={a} width={b - a} height={1} />
              ))}
              {d.bins.map((ms, i) => ms > 0 && <rect key={i} x={i} width={1} height={1} fillOpacity={0.2 + 0.8 * (ms / BIN_MS)} />)}
            </svg>
            {d.sessions.map((s) => (
              <u key={s.startAt} style={{ left: `${((s.startAt - d.start) / (d.end - d.start)) * 100}%`, width: `${((s.endAt - s.startAt) / (d.end - d.start)) * 100}%` }} />
            ))}
          </span>
          <span className={styles.rowTotal}>{d.activeMs ? duration(d.activeMs) : ''}</span>
        </button>
      ))}
    </section>
  )
}

/** [start, end) index ranges where `flags` is true. */
function runs(flags: boolean[]): [number, number][] {
  const out: [number, number][] = []
  flags.forEach((f, i) => {
    if (!f) return
    const last = out.at(-1)
    if (last && last[1] === i) last[1] = i + 1
    else out.push([i, i + 1])
  })
  return out
}
