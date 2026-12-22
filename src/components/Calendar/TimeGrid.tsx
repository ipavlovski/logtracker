import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { toIsoDate, today } from '../../../shared/dates.ts'
import type { OccurrenceDTO } from '../../../shared/types.ts'
import { useTicker } from '../../hooks/useFetch.ts'
import { placeDay, shiftTime, snap } from './grid.ts'
import styles from './Calendar.module.css'

// The week and day views: a column per day with the hours down it. All-day events and due tasks sit above the
// columns. An event is dragged to another time or day, or by its lower edge to make it longer or shorter; a click
// opens it, a double-click on an empty hour starts a new one there.

const HOUR_PX = 44
const DAY_PX = 24 * HOUR_PX
const midnight = (date: string) => new Date(date + 'T00:00:00').getTime()
const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
const keyOf = (o: OccurrenceDTO) => `${o.eventId}|${o.startAt}`

interface Drag {
  o: OccurrenceDTO
  mode: 'move' | 'resize'
  x: number
  y: number
  /** What it would become if let go now; null until it has moved. */
  to: { startAt: number; endAt: number } | null
}

export function TimeGrid({
  days,
  occurrences,
  due,
  color,
  picked,
  onPick,
  onOpen,
  onCreate,
  onMove,
  onTasks,
}: {
  days: string[]
  occurrences: OccurrenceDTO[]
  due: Map<string, { id: string; text: string }[]>
  color: (o: OccurrenceDTO) => string
  picked: string
  onPick: (date: string) => void
  onOpen: (o: OccurrenceDTO) => void
  /** A new event starting then (an hour long). */
  onCreate: (startAt: number) => void
  onMove: (o: OccurrenceDTO, startAt: number, endAt: number) => void
  onTasks: () => void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const columns = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  useTicker(60_000) // the line of now moves
  const now = Date.now()
  const t = today()

  // Opens on the morning, not on midnight.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 7 * HOUR_PX
  }, [])

  const timed = useMemo(() => occurrences.filter((o) => !o.allDay), [occurrences])
  const allDay = useMemo(() => occurrences.filter((o) => o.allDay), [occurrences])
  // Each with where it is drawn: the one being dragged shows where it would land (it stays the same element, so
  // the pointer keeps hold of it).
  const shown = useMemo(() => timed.map((o) => ({ o, ...(drag?.to && keyOf(drag.o) === keyOf(o) ? drag.to : { startAt: o.startAt, endAt: o.endAt }) })), [timed, drag])

  const down = (e: ReactPointerEvent, o: OccurrenceDTO, mode: Drag['mode']) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ o, mode, x: e.clientX, y: e.clientY, to: null })
  }
  const move = (e: ReactPointerEvent) => {
    if (!drag) return
    const dy = e.clientY - drag.y
    const dx = e.clientX - drag.x
    if (!drag.to && Math.abs(dy) < 4 && Math.abs(dx) < 4) return
    const minutes = snap((dy / HOUR_PX) * 60)
    const width = (columns.current?.getBoundingClientRect().width ?? 0) / days.length
    const dayDelta = drag.mode === 'move' && width ? Math.round(dx / width) : 0
    const { o } = drag
    const to = drag.mode === 'move' ? { startAt: shiftTime(o.startAt, dayDelta, minutes), endAt: shiftTime(o.endAt, dayDelta, minutes) } : { startAt: o.startAt, endAt: Math.max(o.startAt + 15 * 60_000, shiftTime(o.endAt, 0, minutes)) }
    setDrag({ ...drag, to })
  }
  const up = () => {
    if (!drag) return
    setDrag(null)
    if (!drag.to) onOpen(drag.o)
    else if (drag.to.startAt !== drag.o.startAt || drag.to.endAt !== drag.o.endAt) onMove(drag.o, drag.to.startAt, drag.to.endAt)
  }

  return (
    <div className={styles.timeGrid} style={{ '--days': days.length } as CSSProperties}>
      <div className={styles.tgHead}>
        <span />
        {days.map((d) => (
          <button key={d} className={`${styles.tgDay} ${d === t ? styles.today : ''} ${d === picked ? styles.picked : ''}`} onClick={() => onPick(d)}>
            {new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short' })} <b>{Number(d.slice(8))}</b>
          </button>
        ))}
      </div>
      <div className={styles.tgAllDay}>
        <span className={styles.tgHourLabel}>all day</span>
        {days.map((d) => {
          const start = midnight(d)
          const end = shiftTime(start, 1)
          return (
            <div key={d}>
              {allDay
                .filter((o) => o.startAt < end && o.endAt > start)
                .map((o) => (
                  <button key={keyOf(o)} className={styles.chip} style={{ '--c': color(o) } as CSSProperties} title={o.title} onClick={() => onOpen(o)}>
                    {o.title}
                  </button>
                ))}
              {(due.get(d) ?? []).map((task) => (
                <button key={task.id} className={`${styles.chip} ${styles.due} ${d < t ? styles.overdue : ''}`} title={`Due: ${task.text}`} onClick={onTasks}>
                  ☐ {task.text}
                </button>
              ))}
            </div>
          )
        })}
      </div>
      <div className={styles.tgScroll} ref={scroller}>
        <div className={styles.tgBody} style={{ height: DAY_PX }}>
          <div className={styles.tgHours}>
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className={styles.tgHourLabel} style={{ top: h * HOUR_PX }}>
                {h ? new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' }) : ''}
              </span>
            ))}
          </div>
          <div className={styles.tgColumns} ref={columns}>
            {days.map((d) => {
              const start = midnight(d)
              const end = shiftTime(start, 1)
              return (
                <div
                  key={d}
                  className={`${styles.tgColumn} ${d === t ? styles.tgToday : ''}`}
                  onDoubleClick={(e) => {
                    if (e.target !== e.currentTarget) return
                    const y = e.clientY - e.currentTarget.getBoundingClientRect().top
                    onCreate(shiftTime(start, 0, Math.floor(((y / HOUR_PX) * 60) / 30) * 30))
                  }}
                  title="Double-click an hour to add an event there"
                >
                  {placeDay(shown, start, end).map(({ item: { o, startAt, endAt }, top, height, lane, lanes }) => (
                    <div
                      key={keyOf(o)}
                      className={`${styles.tgEvent} ${drag?.to && keyOf(drag.o) === keyOf(o) ? styles.tgDragging : ''}`}
                      style={{ '--c': color(o), top: `${top * 100}%`, height: `${height * 100}%`, left: `${(lane / lanes) * 100}%`, width: `${100 / lanes}%` } as CSSProperties}
                      title={`${o.title}\n${clock(startAt)}–${clock(endAt)}${o.location ? `\n${o.location}` : ''}${o.recurring ? '\nRepeats: dragging moves this one only' : ''}`}
                      onPointerDown={(e) => down(e, o, 'move')}
                      onPointerMove={move}
                      onPointerUp={up}
                      onPointerCancel={() => setDrag(null)}
                      onDoubleClick={(e) => e.stopPropagation()}
                    >
                      <b>{o.title}</b>
                      <span>
                        {clock(startAt)}–{clock(endAt)}
                        {o.recurring ? ' ↻' : ''}
                      </span>
                      {endAt <= end && <i className={styles.tgResize} onPointerDown={(e) => down(e, o, 'resize')} onPointerMove={move} onPointerUp={up} />}
                    </div>
                  ))}
                  {now >= start && now < end && <hr className={styles.tgNow} style={{ top: `${((now - start) / (end - start)) * 100}%` }} />}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

/** The days of the week `date` is in. */
export function weekOf(date: string, weekStart: 0 | 1): string[] {
  const d = new Date(date + 'T12:00:00')
  d.setDate(d.getDate() - ((d.getDay() - weekStart + 7) % 7))
  return Array.from({ length: 7 }, (_, i) => {
    const x = new Date(d)
    x.setDate(d.getDate() + i)
    return toIsoDate(x)
  })
}
