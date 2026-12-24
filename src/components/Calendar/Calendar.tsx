import { useMemo, useState, type CSSProperties } from 'react'
import { formatJournalDate, shiftDate, toIsoDate, today } from '../../../shared/dates.ts'
import type { EventBody, EventDTO, OccurrenceDTO, Recurrence } from '../../../shared/types.ts'
import { api, unwrap } from '../../api.ts'
import { useFetch } from '../../hooks/useFetch.ts'
import { matchesTag, tagsOf, useTagColor } from '../../state/taxonomy.ts'
import { inform, notify, openTab } from '../../state/ui.ts'
import { useRevision } from '../../state/bus.ts'
import { DateInput } from '../DatePicker/DateInput.tsx'
import { TagCell, TagSelect, TagsField } from '../Taxonomy/Taxonomy.tsx'
import { Modal, ModalActions } from '../Modal/Modal.tsx'
import tab from '../Tab/Tab.module.css'
import { dayOfWeek, useWeekStart, weekdayNames } from '../../state/locale.ts'
import { shiftTime } from './grid.ts'
import { TimeGrid, weekOf } from './TimeGrid.tsx'
import styles from './Calendar.module.css'

// The Calendar tab: a month of events (recurring ones expanded by the server), the picked day's agenda next to it,
// and an editor for adding, changing and deleting events. Double-click a day to add an event on it. Events are filed
// under tags: coloured by their first, and the month can show one tag's events only. Tasks show on the day they are
// due. Events come in from and go out to other calendars as .ics files; an event can remind (reminders.ts).
// Week and Day show the hours (TimeGrid.tsx): events are dragged to another time or day there, and to another day
// in the month. One occurrence of a repeat can be changed, moved or deleted on its own: it leaves the series.

const DRAG_TYPE = 'application/x-logtracker-occurrence'
const midnight = (date: string) => new Date(date + 'T00:00:00').getTime()
const time = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

/** The six weeks shown for a month. */
function monthGrid(month: string, weekStart: 0 | 1): string[] {
  const first = `${month}-01`
  const offset = dayOfWeek(new Date(first + 'T12:00:00'), weekStart)
  const start = shiftDate(first, -offset)
  return Array.from({ length: 42 }, (_, i) => shiftDate(start, i))
}

const shiftMonth = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const d = new Date(y, m - 1 + n, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** Days an occurrence covers (an all-day event ends at a midnight, which isn't its day). */
function daysOf(o: OccurrenceDTO): string[] {
  const out: string[] = []
  const last = toIsoDate(new Date(Math.max(o.startAt, o.endAt - 1)))
  for (let d = toIsoDate(new Date(o.startAt)); d <= last && out.length < 62; d = shiftDate(d, 1)) out.push(d)
  return out
}

type View = 'month' | 'week' | 'day'
const VIEW_KEY = 'calendar.view'
/** What the editor opens on: an event (and, for a repeat, the occurrence that was clicked), or a new one's start. */
type Editing = { event: EventDTO; occurrence?: OccurrenceDTO } | { date: string; startAt?: number }

export function Calendar() {
  const [view, setViewState] = useState<View>(() => (['week', 'day'].includes(localStorage.getItem(VIEW_KEY) ?? '') ? (localStorage.getItem(VIEW_KEY) as View) : 'month'))
  const setView = (v: View) => (localStorage.setItem(VIEW_KEY, v), setViewState(v))
  const [picked, setPickedState] = useState(today())
  const [month, setMonth] = useState(today().slice(0, 7))
  // The month shown follows the day picked in the other views.
  const setPicked = (d: string) => (setPickedState(d), setMonth(d.slice(0, 7)))
  const [editing, setEditing] = useState<Editing | null>(null)
  const [dropDay, setDropDay] = useState<string | null>(null)
  const [bump, setBump] = useState(0)
  // '' = every event, 'none' = events without a tag.
  const [only, setOnly] = useState('')
  const tagColor = useTagColor()
  const weekStart = useWeekStart()
  const days = useMemo(() => (view === 'month' ? monthGrid(month, weekStart) : view === 'week' ? weekOf(picked, weekStart) : [picked]), [view, month, picked, weekStart])
  const from = midnight(days[0]!)
  const to = midnight(shiftDate(days.at(-1)!, 1))
  const occ = useFetch(`occ|${from}|${to}|${bump}`, (signal) => unwrap(api.events.occurrences.$get({ query: { from: String(from), to: String(to) } }, { init: { signal } })))
  const all = useFetch(`events|${bump}`, (signal) => unwrap(api.events.$get({}, { init: { signal } })))
  // Open tasks with a due date, on their day.
  const rev = useRevision()
  const tasks = useFetch(`cal-tasks|${rev}`, (signal) => unwrap(api.tasks.$get({ query: {} }, { init: { signal } })))
  const dueByDay = useMemo(() => {
    const m = new Map<string, { id: string; text: string }[]>()
    for (const t of tasks.data?.tasks ?? []) if (t.due && !t.done) m.set(t.due, [...(m.get(t.due) ?? []), t])
    return m
  }, [tasks.data])
  const importFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const r = await unwrap(api.events.import.$post({ form: { file } }))
      inform(`${file.name}: ${r.added} event(s) added${r.updated ? `, ${r.updated} brought up to date` : ''}${r.skipped ? `, ${r.skipped} could not be read` : ''}`)
      setBump((n) => n + 1)
    } catch (err) {
      notify((err as Error).message)
    }
  }

  const byDay = useMemo(() => {
    const m = new Map<string, OccurrenceDTO[]>()
    const shown = (occ.data?.occurrences ?? []).filter((o) => matchesTag(o.tags, only))
    for (const o of shown) for (const d of daysOf(o)) m.set(d, [...(m.get(d) ?? []), o])
    return m
  }, [occ.data, only])
  const color = (o: OccurrenceDTO) => (o.tags[0] ? tagColor(o.tags[0]) : 'var(--accent)')
  const eventOf = (o: OccurrenceDTO) => all.data?.events.find((x) => x.id === o.eventId)
  const edit = (o: OccurrenceDTO) => {
    const event = eventOf(o)
    if (event) setEditing({ event, occurrence: o })
  }
  /** An occurrence dragged to another time: the event moves, or, of a repeat, this one occurrence only. */
  const move = (o: OccurrenceDTO, startAt: number, endAt: number) => {
    const e = eventOf(o)
    if (!e) return
    const { id: _id, skip: _skip, ...rest } = e
    const done = o.recurring
      ? unwrap(api.events[':id'].except.$post({ param: { id: e.id }, json: { startAt: o.startAt, replace: { ...rest, startAt, endAt, recurrence: 'none', every: 1, until: null } } }))
      : unwrap(api.events[':id'].$patch({ param: { id: e.id }, json: { startAt, endAt } }))
    done.then(() => setBump((n) => n + 1), (err: Error) => notify(err.message))
  }
  /** A chip dropped on another day of the month: moved by whole days. */
  const dropOn = (day: string, data: string) => {
    setDropDay(null)
    const o = (occ.data?.occurrences ?? []).find((x) => `${x.eventId}|${x.startAt}` === data)
    if (!o) return
    const by = Math.round((midnight(day) - midnight(toIsoDate(new Date(o.startAt)))) / 86_400_000)
    if (by) move(o, shiftTime(o.startAt, by), shiftTime(o.endAt, by))
  }
  const step = (n: number) => (view === 'month' ? setMonth(shiftMonth(month, n)) : setPicked(shiftDate(picked, n * (view === 'week' ? 7 : 1))))
  const heading =
    view === 'month'
      ? new Date(month + '-01T12:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
      : view === 'day'
        ? formatJournalDate(picked)
        : `${new Date(days[0] + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${new Date(days[6] + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
  const t = today()

  return (
    <div className={tab.frame}>
      <header className={tab.header}>
        <h2>Calendar</h2>
        <div className={tab.row}>
          <button onClick={() => step(-1)} aria-label={`Previous ${view}`}>
            ‹
          </button>
          <b className={styles.month}>{heading}</b>
          <button onClick={() => step(1)} aria-label={`Next ${view}`}>
            ›
          </button>
          <button onClick={() => setPicked(t)}>Today</button>
        </div>
        <div className={tab.row}>
          {(['month', 'week', 'day'] as const).map((v) => (
            <button key={v} className={view === v ? tab.on : ''} onClick={() => setView(v)}>
              {v}
            </button>
          ))}
        </div>
        <span className={tab.spacer} />
        <TagSelect value={only} onChange={setOnly} choices={tagsOf(all.data?.events ?? [])} withUntagged label="Show the events under a tag" />
        <label className={styles.file} title="Add the events of a calendar file (.ics) from Google Calendar, Outlook…">
          Import…
          <input type="file" accept=".ics,text/calendar" hidden onChange={(e) => (void importFile(e.target.files?.[0]), (e.target.value = ''))} />
        </label>
        <a className={styles.file} href="/api/events/export" download="logtracker.ics" title="Every event as a calendar file (.ics)">
          Export
        </a>
        <button className={tab.primary} onClick={() => setEditing({ date: picked })}>
          + event
        </button>
      </header>
      <div className={`${tab.body} ${tab.columns}`}>
        <div>
          {occ.error && <p className={tab.error}>{occ.error.message}</p>}
          {view !== 'month' && (
            <TimeGrid
              days={days}
              occurrences={(occ.data?.occurrences ?? []).filter((o) => matchesTag(o.tags, only))}
              due={dueByDay}
              color={color}
              picked={picked}
              onPick={setPicked}
              onOpen={edit}
              onCreate={(startAt) => setEditing({ date: toIsoDate(new Date(startAt)), startAt })}
              onMove={move}
              onTasks={() => openTab('tasks')}
            />
          )}
          <div className={styles.grid} hidden={view !== 'month'}>
            {weekdayNames(weekStart, 3).map((w) => (
              <div key={w} className={styles.weekday}>
                {w}
              </div>
            ))}
            {days.map((d) => (
              <button
                key={d}
                className={`${styles.day} ${d.slice(0, 7) !== month ? styles.other : ''} ${d === t ? styles.today : ''} ${d === picked ? styles.picked : ''} ${d === dropDay ? styles.dropDay : ''}`}
                onClick={() => setPickedState(d)}
                onDoubleClick={() => setEditing({ date: d })}
                onDragOver={(e) => e.dataTransfer.types.includes(DRAG_TYPE) && (e.preventDefault(), setDropDay(d))}
                onDragLeave={() => setDropDay((x) => (x === d ? null : x))}
                onDrop={(e) => (e.preventDefault(), dropOn(d, e.dataTransfer.getData(DRAG_TYPE)))}
              >
                <span className={styles.num}>{Number(d.slice(8))}</span>
                {(byDay.get(d) ?? []).slice(0, 3).map((o) => (
                  <span
                    key={`${o.eventId}|${o.startAt}`}
                    className={styles.chip}
                    style={{ '--c': color(o) } as CSSProperties}
                    title={`${o.title} (drag to another day)`}
                    draggable
                    onDragStart={(e) => (e.dataTransfer.setData(DRAG_TYPE, `${o.eventId}|${o.startAt}`), (e.dataTransfer.effectAllowed = 'move'))}
                    onDragEnd={() => setDropDay(null)}
                  >
                    {!o.allDay && <i>{time(o.startAt)}</i>} {o.title}
                  </span>
                ))}
                {(byDay.get(d)?.length ?? 0) > 3 && <span className={styles.more}>+{byDay.get(d)!.length - 3} more</span>}
                {(dueByDay.get(d) ?? []).slice(0, 2).map((t) => (
                  <span key={t.id} className={`${styles.chip} ${styles.due} ${d < today() ? styles.overdue : ''}`} title={`Due: ${t.text}`}>
                    ☐ {t.text}
                  </span>
                ))}
              </button>
            ))}
          </div>
        </div>
        <section className={tab.card}>
          <h3>{formatJournalDate(picked)}</h3>
          {(dueByDay.get(picked) ?? []).length > 0 && (
            <ul className={styles.agenda}>
              {dueByDay.get(picked)!.map((t) => (
                <li key={t.id}>
                  <button className={styles.item} onClick={() => openTab('tasks')} title="Open Tasks">
                    <span className={styles.when}>due</span>
                    <span>{t.text}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!(byDay.get(picked) ?? []).length ? (
            (dueByDay.get(picked) ?? []).length ? null : <p className={tab.empty}>Nothing on this day. Double-click a day to add an event.</p>
          ) : (
            <ul className={styles.agenda}>
              {byDay.get(picked)!.map((o) => (
                <li key={`${o.eventId}|${o.startAt}`} style={{ '--c': color(o) } as CSSProperties}>
                  <button className={styles.item} onClick={() => edit(o)}>
                    <span className={styles.when}>{o.allDay ? 'all day' : `${time(o.startAt)}–${time(o.endAt)}`}</span>
                    <span>
                      {o.title}
                      {o.recurring && <span className={tab.muted}> ↻</span>}
                      {o.remindMin != null && (
                        <span className={tab.muted} title={o.remindMin ? `Reminds ${remindLabel(o.remindMin)} before` : 'Reminds when it starts'}>
                          {' '}
                          🔔
                        </span>
                      )}
                      {o.location && <span className={tab.muted}> · {o.location}</span>}
                    </span>
                  </button>
                  <TagCell kind="event" id={o.eventId} tags={o.tags} area={o.area} onChanged={() => setBump((n) => n + 1)} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      {editing && <EventEditor initial={editing} onClose={() => setEditing(null)} onSaved={() => setBump((n) => n + 1)} />}
    </div>
  )
}

/** Reminders offered: minutes before the start. */
const REMINDERS = [0, 5, 10, 30, 60, 120, 1440, 2880, 10080]
const remindLabel = (min: number) => (min >= 1440 ? `${min / 1440} day${min === 1440 ? '' : 's'}` : min >= 60 ? `${min / 60} hour${min === 60 ? '' : 's'}` : `${min} minutes`)
const UNIT: Record<Recurrence, string> = { none: '', daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }

const pad = (n: number) => String(n).padStart(2, '0')
const localInput = (t: number) => {
  const d = new Date(t)
  return `${toIsoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function EventEditor({ initial, onClose, onSaved }: { initial: Editing; onClose: () => void; onSaved: () => void }) {
  const existing = 'event' in initial ? initial.event : null
  // The occurrence of a repeat that was clicked: it can be changed or deleted on its own.
  const occurrence = 'event' in initial && initial.event.recurrence !== 'none' ? (initial.occurrence ?? null) : null
  const [scope, setScopeState] = useState<'all' | 'one'>('all')
  const one = !!occurrence && scope === 'one'
  const startDefault = existing ? existing.startAt : ((initial as { startAt?: number }).startAt ?? midnight((initial as { date: string }).date) + 9 * 3_600_000)
  const [title, setTitle] = useState(existing?.title ?? '')
  const [allDay, setAllDay] = useState(existing?.allDay ?? false)
  const [start, setStart] = useState(localInput(startDefault))
  // An all-day event ends at the midnight after its last day: shown as that last day (save adds the day back).
  const endInput = (endAt: number, wholeDays: boolean) => localInput(endAt - (wholeDays ? 1 : 0))
  const [end, setEnd] = useState(existing ? endInput(existing.endAt, existing.allDay) : localInput(startDefault + 3_600_000))
  // The times shown are the occurrence's when only it is changed, the series' first otherwise.
  const setScope = (s: 'all' | 'one') => {
    setScopeState(s)
    const from = s === 'one' ? occurrence! : existing!
    setStart(localInput(from.startAt))
    setEnd(endInput(from.endAt, allDay))
  }
  const [location, setLocation] = useState(existing?.location ?? '')
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [recurrence, setRecurrence] = useState<Recurrence>(existing?.recurrence ?? 'none')
  const [until, setUntil] = useState(existing?.until ?? '')
  const [every, setEvery] = useState(existing?.every ?? 1)
  const [remindMin, setRemindMin] = useState<number | null>(existing?.remindMin ?? null)
  const [tags, setTags] = useState(existing?.tags ?? [])
  const [area, setArea] = useState(existing?.area ?? null)
  const [busy, setBusy] = useState(false)

  const save = async () => {
    let startAt = new Date(start).getTime()
    let endAt = new Date(end).getTime()
    if (allDay) {
      startAt = midnight(start.slice(0, 10))
      endAt = midnight(shiftDate(end.slice(0, 10), 1))
    }
    const body: EventBody = { title, startAt, endAt, allDay, location, notes, recurrence, every: recurrence === 'none' ? 1 : Math.max(1, Math.round(every) || 1), until: recurrence !== 'none' && until ? until : null, remindMin, tags, area }
    setBusy(true)
    try {
      if (one) await unwrap(api.events[':id'].except.$post({ param: { id: existing!.id }, json: { startAt: occurrence!.startAt, replace: { ...body, recurrence: 'none', every: 1, until: null } } }))
      else if (existing) await unwrap(api.events[':id'].$patch({ param: { id: existing.id }, json: body }))
      else await unwrap(api.events.$post({ json: body }))
      onSaved()
      onClose()
    } catch (err) {
      notify((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const del = async () => {
    if (!existing) return
    const gone = one ? unwrap(api.events[':id'].except.$post({ param: { id: existing.id }, json: { startAt: occurrence!.startAt } })) : unwrap(api.events[':id'].$delete({ param: { id: existing.id } }))
    await gone.then(onSaved, (err: Error) => notify(err.message))
    onClose()
  }

  return (
    <Modal title={existing ? 'Edit event' : 'New event'} onClose={onClose}>
      <div className={`${tab.form} ${styles.editor}`}>
        {occurrence && (
          <label className={styles.scope}>
            Change
            <select value={scope} onChange={(e) => setScope(e.target.value as 'all' | 'one')}>
              <option value="all">every occurrence (the whole series)</option>
              <option value="one">only the one on {new Date(occurrence.startAt).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</option>
            </select>
          </label>
        )}
        <label className={tab.wide}>
          Title
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void save()} />
        </label>
        <label>
          <span>
            <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /> all day
          </span>
        </label>
        <label>
          Starts
          <input type={allDay ? 'date' : 'datetime-local'} value={allDay ? start.slice(0, 10) : start} onChange={(e) => setStart(allDay ? `${e.target.value}T09:00` : e.target.value)} />
        </label>
        <label>
          Ends
          <input type={allDay ? 'date' : 'datetime-local'} value={allDay ? end.slice(0, 10) : end} onChange={(e) => setEnd(allDay ? `${e.target.value}T10:00` : e.target.value)} />
        </label>
        <label hidden={one}>
          Repeats
          <select value={recurrence} onChange={(e) => setRecurrence(e.target.value as Recurrence)}>
            <option value="none">never</option>
            <option value="daily">daily</option>
            <option value="weekly">weekly</option>
            <option value="monthly">monthly</option>
            <option value="yearly">yearly</option>
          </select>
        </label>
        {recurrence !== 'none' && !one && (
          <>
            <label>
              Every
              <span>
                <input type="number" min={1} max={999} value={every} onChange={(e) => setEvery(Number(e.target.value))} style={{ width: '4.5em' }} /> {UNIT[recurrence]}
                {every > 1 ? 's' : ''}
              </span>
            </label>
            <label>
              Until
              <DateInput clearable value={until} onChange={(e) => setUntil(e.target.value)} />
            </label>
          </>
        )}
        <label>
          Remind
          <select value={remindMin ?? ''} onChange={(e) => setRemindMin(e.target.value === '' ? null : Number(e.target.value))}>
            <option value="">never</option>
            {[...new Set([...REMINDERS, ...(remindMin != null ? [remindMin] : [])])]
              .sort((a, b) => a - b)
              .map((m) => (
                <option key={m} value={m}>
                  {m ? `${remindLabel(m)} before` : 'when it starts'}
                </option>
              ))}
          </select>
        </label>
        <label className={tab.wide}>
          Tags
          <TagsField tags={tags} onTags={setTags} area={area} onArea={setArea} />
        </label>
        <label className={tab.wide}>
          Location
          <input value={location} onChange={(e) => setLocation(e.target.value)} />
        </label>
        <label className={styles.notes}>
          Notes
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
      </div>
      <ModalActions>
        {existing && (
          <button onClick={del} data-danger>
            {one ? 'Delete this one' : 'Delete'}
          </button>
        )}
        <button onClick={onClose}>Cancel</button>
        <button data-primary onClick={save} disabled={busy || !title.trim()}>
          {existing ? 'Save' : 'Add'}
        </button>
      </ModalActions>
    </Modal>
  )
}
