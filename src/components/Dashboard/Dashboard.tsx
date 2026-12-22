import { useMemo, type CSSProperties, type ReactNode } from 'react'
import { ChecklistsSection } from '../Checklists/Checklists.tsx'
import { dayBounds, union, type ActivitySpansDTO } from '../../../shared/activity.ts'
import { formatJournalDate, shiftDate, today, weekday } from '../../../shared/dates.ts'
import type { DayCount } from '../../../shared/types.ts'
import { api, unwrap } from '../../api.ts'
import { useFetch, useTicker } from '../../hooks/useFetch.ts'
import { groupProgress, progressRows } from '../../progress.ts'
import { openDay } from '../../state/day.ts'
import { useTagColor } from '../../state/taxonomy.ts'
import { openTab } from '../../state/ui.ts'
import { openDigital } from '../Digital/Digital.tsx'
import { Heatmap } from '../Heatmap/Heatmap.tsx'
import { duration, km } from '../Map/kinds.ts'
import { money, useCurrency } from '../../state/locale.ts'
import styles from './Dashboard.module.css'

// The dashboard: today's report, as charts. Computer activity and travel for today and the 6 days before it; up to a
// year of AI prompts, web pages and YouTube videos as heatmaps (as many weeks as fit); four weeks of progress per project
// (tasks ticked, progress notes); then tasks done this week, what's coming up in the calendar and this month's spending. Click a day to open it in Activity or Map. The day's checklists
// are their own tab.

const WEEK = 7
const PROGRESS_DAYS = 28
const YEAR_DAYS = 371 // 53 weeks, the most a heatmap shows
const REFRESH_MS = 60_000

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`
const countMap = (days: DayCount[] | undefined) => new Map(days?.map((d) => [d.date, d.count]))

export function Dashboard() {
  const tick = useTicker(REFRESH_MS)
  // A new day rolls the report over (the ticker re-renders, today() moves on).
  const end = today()
  const first = shiftDate(end, -(WEEK - 1))
  const week = useMemo(() => Array.from({ length: WEEK }, (_, i) => shiftDate(first, i)), [first])

  return (
    <div className={styles.frame}>
      <header className={styles.header}>
        <h2>Today</h2>
        <span className={styles.muted}>
          {weekday(end)}, {formatJournalDate(end)}
        </span>
      </header>
      {/* The week bar charts on top, the year heatmaps under them (they narrow down to a few weeks), then the rest. */}
      <div className={styles.checklists}>
        <ChecklistsSection tick={tick} />
      </div>
      <div className={styles.grid}>
        <ActivityCard week={week} tick={tick} />
        <TravelCard week={week} tick={tick} />
      </div>
      <div className={styles.grid3}>
        <Heatmaps end={end} tick={tick} />
      </div>
      <div className={styles.grid1}>
        <ProgressCard end={end} tick={tick} />
      </div>
      <div className={styles.grid3}>
        <TasksCard week={week} tick={tick} />
        <UpcomingCard tick={tick} />
        <SpendingCard end={end} tick={tick} />
      </div>
    </div>
  )
}

function ActivityCard({ week, tick }: { week: string[]; tick: number }) {
  const from = dayBounds(week[0]!)[0]
  const to = dayBounds(week.at(-1)!)[1]
  const { data, error } = useFetch<ActivitySpansDTO>(`dash-activity|${from}|${to}|${tick}`, (signal) =>
    unwrap(api.activity.spans.$get({ query: { from: String(from), to: String(to) } }, { init: { signal } })),
  )
  const values = useMemo(
    () =>
      week.map((date) => {
        const [start, end] = dayBounds(date)
        return union(data?.input ?? [], start, end).reduce((n, s) => n + s.endAt - s.startAt, 0)
      }),
    [data, week],
  )
  const empty = !!data && !values.some(Boolean)

  return (
    <Card
      title="Computer activity"
      note={data && !data.recording ? 'not recording' : undefined}
      value={data ? duration(values.at(-1)!) : '—'}
      sub={data ? `${duration(values.reduce((a, b) => a + b, 0))} in 7 days` : ''}
      error={error?.message}
      empty={empty ? 'No activity recorded this week. The desktop app records keyboard and mouse activity while it runs.' : undefined}
    >
      {data && <WeekBars week={week} values={values} label={(ms) => (ms ? duration(ms) : 'none')} onPick={(d) => openDay(d, 'activity')} />}
    </Card>
  )
}

function TravelCard({ week, tick }: { week: string[]; tick: number }) {
  const { data, error } = useFetch(`dash-travel|${week[0]}|${tick}`, (signal) =>
    unwrap(api.gps.travel.$get({ query: { from: week[0]!, to: week.at(-1)! } }, { init: { signal } })),
  )
  const byDate = new Map(data?.days.map((d) => [d.date, d]))
  const todays = byDate.get(week.at(-1)!)
  const total = data?.days.reduce((n, d) => n + d.distanceM, 0) ?? 0

  return (
    <Card
      title="Travel"
      value={!data ? '—' : todays ? km(todays.distanceM) : 'no GPS'}
      sub={data ? `${todays ? `${duration(todays.movingMs)} moving · ` : ''}${km(total)} in 7 days` : ''}
      error={error?.message}
      empty={data && !data.days.length ? 'No GPS data this week. GPS files are imported in the Map tab.' : undefined}
    >
      {data && (
        <WeekBars
          week={week}
          values={week.map((d) => byDate.get(d)?.distanceM ?? 0)}
          onPick={(d) => openDay(d, 'map')}
          label={(m, date) => {
            const d = byDate.get(date)
            return !d ? 'no GPS data' : `${km(m)} · ${duration(d.movingMs)} moving`
          }}
        />
      )}
    </Card>
  )
}

function Heatmaps({ end, tick }: { end: string; tick: number }) {
  const from = shiftDate(end, -(YEAR_DAYS - 1))
  const prompts = useFetch(`dash-prompts|${from}|${tick}`, (signal) => unwrap(api.digital.ai['prompt-days'].$get({ query: { from } }, { init: { signal } })))
  const pages = useFetch(`dash-pages|${from}|${tick}`, (signal) => unwrap(api.digital.chrome.days.$get({ query: { from } }, { init: { signal } })))
  const videos = useFetch(`dash-videos|${from}|${tick}`, (signal) => unwrap(api.digital.youtube.days.$get({ query: { from } }, { init: { signal } })))
  const promptCounts = useMemo(() => countMap(prompts.data?.days), [prompts.data])
  const pageCounts = useMemo(() => countMap(pages.data?.days), [pages.data])
  const videoCounts = useMemo(() => countMap(videos.data?.days), [videos.data])

  return (
    <>
      <section className={styles.card}>
        {prompts.error ? (
          <p className={styles.error}>AI prompts: {prompts.error.message}</p>
        ) : (
          <Heatmap title="AI prompts" tone="pink" counts={promptCounts} end={end} describe={(n) => plural(n, 'prompt')} onSelect={(date) => openDigital('ai', date)} hint="Hover a day; click for the AI history" />
        )}
      </section>
      <section className={styles.card}>
        {pages.error ? (
          <p className={styles.error}>Web pages: {pages.error.message}</p>
        ) : (
          <Heatmap title="Web pages" tone="green" counts={pageCounts} end={end} describe={(n) => plural(n, 'page')} onSelect={(date) => openDigital('chrome', date)} hint="Hover a day; click for the Chrome history" />
        )}
      </section>
      <section className={styles.card}>
        {videos.error ? (
          <p className={styles.error}>YouTube: {videos.error.message}</p>
        ) : (
          <Heatmap title="YouTube videos" tone="pink" counts={videoCounts} end={end} describe={(n) => plural(n, 'video')} onSelect={(date) => openDigital('youtube', date)} hint="Hover a day; click for the YouTube history" />
        )}
      </section>
    </>
  )
}


function TasksCard({ week, tick }: { week: string[]; tick: number }) {
  const { data, error } = useFetch(`dash-tasks|${week[0]}|${tick}`, (signal) => unwrap(api.progress.$get({ query: { from: week[0]!, to: week.at(-1)! } }, { init: { signal } })))
  const done = data?.items.filter((i) => i.kind === 'task') ?? []
  const today_ = done.filter((i) => i.date === week.at(-1)).length
  return (
    <Card title="Tasks done" value={data ? String(today_) : '—'} sub={data ? `${plural(done.length, 'task')} in 7 days` : ''} error={error?.message} empty={data && !done.length ? 'No tasks ticked this week.' : undefined}>
      {data && <WeekBars week={week} values={week.map((d) => done.filter((i) => i.date === d).length)} label={(n) => plural(n, 'task')} onPick={() => openTab('tasks')} />}
    </Card>
  )
}

/** One row per tag with progress in the last four weeks, one dot per day (bigger with more done that day). */
function ProgressCard({ end, tick }: { end: string; tick: number }) {
  const from = shiftDate(end, -(PROGRESS_DAYS - 1))
  const days = useMemo(() => Array.from({ length: PROGRESS_DAYS }, (_, i) => shiftDate(from, i)), [from])
  const color = useTagColor()
  const { data, error } = useFetch(`dash-progress|${from}|${tick}`, (signal) => unwrap(api.progress.$get({ query: { from, to: end } }, { init: { signal } })))
  const progress = useMemo(() => groupProgress(data?.items ?? []), [data])
  const rows = progressRows(progress)
  const total = data?.items.length ?? 0

  return (
    <section className={styles.card}>
      <header>
        <h3>Progress</h3>
        <span className={styles.muted}>{data ? `${plural(total, 'thing')} done in 4 weeks` : ''}</span>
        <button className={styles.more} onClick={() => openTab('tasks')}>
          tasks →
        </button>
      </header>
      {error ? (
        <p className={styles.error}>{error.message}</p>
      ) : data && !rows.length ? (
        <p className={styles.empty}>No progress in the last four weeks. Tick tasks or write a progress note in the Tasks tab: each tag gets a row, each day with something done a dot.</p>
      ) : (
        <div className={styles.progress} style={{ '--days': PROGRESS_DAYS } as CSSProperties}>
          <span />
          {days.map((d) => (
            <span key={d} className={`${styles.progressDay} ${d === end ? styles.today : ''}`}>
              {d === end || weekday(d) === 'Monday' ? (d === end ? 'today' : d.slice(5).replace('-', '/')) : ''}
            </span>
          ))}
          {rows.map((tag) => (
            <ProgressRow key={tag} title={tag || 'untagged'} color={color(tag || null)} days={days} byDay={progress.get(tag)!} />
          ))}
        </div>
      )}
    </section>
  )
}

function ProgressRow({ title, color, days, byDay }: { title: string; color: string; days: string[]; byDay: Map<string, { id: string; kind: 'task' | 'note'; text: string }[]> }) {
  return (
    <>
      <span className={styles.progressName} style={{ '--c': color } as CSSProperties} title={title}>
        <i />
        {title}
      </span>
      {days.map((d) => {
        const items = byDay.get(d)
        return (
          <span key={d} className={styles.progressCell} style={{ '--c': color } as CSSProperties}>
            {items && (
              <button
                style={{ '--s': `${Math.min(14, 6 + items.length * 2)}px` } as CSSProperties}
                onClick={() => openTab('tasks')}
                title={`${title} · ${formatJournalDate(d)}\n${items.map((i) => `${i.kind === 'task' ? '✓' : '✎'} ${i.text || 'untitled'}`).join('\n')}`}
                aria-label={`${title}: ${items.length} done on ${formatJournalDate(d)}`}
              />
            )}
          </span>
        )
      })}
    </>
  )
}

function UpcomingCard({ tick }: { tick: number }) {
  const { data, error } = useFetch(`dash-upcoming|${tick}`, (signal) => unwrap(api.events.upcoming.$get({ query: { limit: '5' } }, { init: { signal } })))
  return (
    <section className={styles.card}>
      <header>
        <h3>Coming up</h3>
        <button className={styles.more} onClick={() => openTab('calendar')}>
          calendar →
        </button>
      </header>
      {error ? (
        <p className={styles.error}>{error.message}</p>
      ) : data && !data.occurrences.length ? (
        <p className={styles.empty}>Nothing in the next 60 days.</p>
      ) : (
        <ul className={styles.list}>
          {data?.occurrences.map((o) => (
            <li key={`${o.eventId}|${o.startAt}`}>
              <span className={styles.when}>{new Date(o.startAt).toLocaleString(undefined, o.allDay ? { weekday: 'short', month: 'short', day: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
              {o.title}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function SpendingCard({ end, tick }: { end: string; tick: number }) {
  const cur = useCurrency() // amounts redraw when the currency changes
  const month = end.slice(0, 7)
  const { data, error } = useFetch(`dash-spending|${month}|${cur}|${tick}`, (signal) => unwrap(api.finance.summary.$get({ query: { month, currency: cur } }, { init: { signal } })))
  // Accounts kept in another currency: their spending beside the total, not in it.
  const others = data?.others.filter((o) => o.spent).map((o) => money(o.spent, o.currency)) ?? []
  const top = data?.byCategory.slice(0, 4) ?? []
  return (
    <Card title="Spent this month" value={data ? money(data.spent) : '—'} sub={data ? `${money(data.income)} in${others.length ? ` · also ${others.join(', ')} out` : ''}` : ''} error={error?.message} empty={data && !data.spent && !others.length ? 'No spending logged this month.' : undefined}>
      <ul className={styles.list}>
        {top.map((c) => (
          <li key={c.category}>
            <span className={styles.when}>{money(c.amount)}</span>
            {c.category}
          </li>
        ))}
      </ul>
    </Card>
  )
}

function Card(props: { title: string; note?: string; value: string; sub: string; error?: string; empty?: string; children?: ReactNode }) {
  return (
    <section className={styles.card}>
      <header>
        <h3>{props.title}</h3>
        {props.note && <span className={styles.muted}>{props.note}</span>}
      </header>
      {props.error ? (
        <p className={styles.error}>{props.error}</p>
      ) : (
        <>
          <div className={styles.value}>
            <b>{props.value}</b>
            <span>today</span>
          </div>
          <p className={styles.sub}>{props.sub}</p>
          {props.empty ? <p className={styles.empty}>{props.empty}</p> : props.children}
        </>
      )}
    </section>
  )
}

/** One bar per day, today on the right; click a day to open it. */
function WeekBars({ week, values, label, onPick }: { week: string[]; values: number[]; label: (v: number, date: string) => string; onPick: (date: string) => void }) {
  const max = Math.max(...values)
  return (
    <div className={styles.bars}>
      {week.map((date, i) => {
        const v = values[i]!
        return (
          <button key={date} className={i === week.length - 1 ? styles.today : ''} onClick={() => onPick(date)} title={`${formatJournalDate(date)}: ${label(v, date)}`}>
            <span className={styles.track}>{v > 0 && <span style={{ height: `${Math.max(4, (v / max) * 100)}%` }} />}</span>
            <span className={styles.day}>{weekday(date).slice(0, 1)}</span>
          </button>
        )
      })}
    </div>
  )
}
