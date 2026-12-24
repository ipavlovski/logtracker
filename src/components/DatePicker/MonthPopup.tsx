import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { formatJournalDate, shiftDate, today } from '../../../shared/dates.ts'
import { useWeekStart, weekdayNames } from '../../state/locale.ts'
import { useLayer } from '../Modal/Modal.tsx'
import { monthGrid, monthOf, shiftDateByMonths, shiftMonth } from './month.ts'
import styles from './MonthPopup.module.css'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** What a day's dot says; the colors are in MonthPopup.module.css. */
export type DotColor = 'green' | 'yellow' | 'orange' | 'red'

interface Props {
  /** The selected day; empty for none. */
  date: string
  /** What the popup opens under (or over, when there is no room below). */
  anchor: HTMLElement
  onClose: () => void
  /** `newTab`: picked with Ctrl held or the middle button. */
  onPick: (date: string, newTab: boolean) => void
  /** The first and last day that can be picked. */
  min?: string
  max?: string
  /** Opened from the keyboard: the selected day takes the focus. */
  focusDay?: boolean
  /** The color of a day's dot; none without one. */
  dot?: (date: string) => DotColor | undefined
  dayTitle?: (date: string) => string
  /** The buttons under the days. */
  children?: ReactNode
}

/** A month of days to pick from, for every date in the app: a date field's picker and a journal tab's calendar. */
export function MonthPopup({ date, anchor, onClose, onPick, min, max, focusDay, dot, dayTitle, children }: Props) {
  const now = today()
  const allowed = (d: string) => (!min || d >= min) && (!max || d <= max)
  // The day the arrow keys move from.
  const [cursor, setCursor] = useState(date || now)
  const [view, setView] = useState(() => monthOf(date || now))
  const [shown, setShown] = useState(date)
  // Typing in the field moves the calendar along.
  if (date !== shown) {
    setShown(date)
    if (date) {
      setCursor(date)
      setView(monthOf(date))
    }
  }
  const [pos, setPos] = useState({ left: 0, top: 0 })
  const ref = useRef<HTMLDivElement>(null)
  const moved = useRef(!!focusDay)
  const isTop = useLayer()
  const weekStart = useWeekStart()
  const days = monthGrid(view, weekStart)
  const stop = days.includes(cursor) ? cursor : days.find((d) => monthOf(d).month === view.month)!

  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.getBoundingClientRect()
      const { offsetWidth: width, offsetHeight: height } = ref.current!
      const below = r.bottom + 4
      const top = below + height + 8 <= window.innerHeight ? below : r.top - height - 4
      setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), top: Math.max(8, Math.min(top, window.innerHeight - height - 8)) })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [anchor])

  useEffect(() => {
    if (!moved.current) return
    moved.current = false
    ref.current?.querySelector<HTMLElement>(`[data-day="${cursor}"]`)?.focus()
  }, [cursor])

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node
      if (!ref.current?.contains(t) && !anchor.contains(t)) onClose()
    }
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || !isTop()) return
      e.preventDefault()
      // Immediate: a dialog under the popup listens on the window too, and stays open.
      e.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [anchor, onClose, isTop])

  const onKey = (e: KeyboardEvent) => {
    // The form the field is in doesn't take the popup's Enter for its own.
    if (e.key === 'Enter' || e.key === ' ') return e.stopPropagation()
    if (!(e.target as HTMLElement).dataset.day || e.ctrlKey || e.altKey || e.metaKey) return
    const months = e.shiftKey ? 12 : 1
    const to =
      e.key === 'ArrowLeft' ? shiftDate(stop, -1)
      : e.key === 'ArrowRight' ? shiftDate(stop, 1)
      : e.key === 'ArrowUp' ? shiftDate(stop, -7)
      : e.key === 'ArrowDown' ? shiftDate(stop, 7)
      : e.key === 'PageUp' ? shiftDateByMonths(stop, -months)
      : e.key === 'PageDown' ? shiftDateByMonths(stop, months)
      : null
    if (!to) return
    e.preventDefault()
    e.stopPropagation()
    if (to === cursor || !allowed(to)) return
    moved.current = true
    setCursor(to)
    setView(monthOf(to))
  }

  const step = (by: number, label: string, sign: string) => (
    <button type="button" onClick={() => setView((v) => shiftMonth(v, by))} aria-label={label} title={label}>
      {sign}
    </button>
  )

  return createPortal(
    // Pressing a button leaves the focus in the field.
    <div ref={ref} data-month-popup className={styles.calendar} style={pos} role="dialog" aria-label="Pick a day" onMouseDown={(e) => e.preventDefault()} onClick={(e) => e.stopPropagation()} onKeyDown={onKey}>
      <header className={styles.head}>
        {step(-12, 'Previous year', '«')}
        {step(-1, 'Previous month', '‹')}
        <span className={styles.month} aria-live="polite">
          {MONTHS[view.month]} {view.year}
        </span>
        {step(1, 'Next month', '›')}
        {step(12, 'Next year', '»')}
      </header>
      <div className={styles.grid}>
        {weekdayNames(weekStart, 2).map((w) => (
          <span key={w} className={styles.weekday}>
            {w}
          </span>
        ))}
        {days.map((d) => {
          const cls = [styles.day, monthOf(d).month !== view.month && styles.outside, d === date && styles.selected, d === now && styles.today]
          return (
            <button
              key={d}
              type="button"
              data-day={d}
              data-dot={dot?.(d)}
              className={cls.filter(Boolean).join(' ')}
              tabIndex={d === stop ? 0 : -1}
              disabled={!allowed(d)}
              aria-label={formatJournalDate(d)}
              aria-pressed={d === date}
              onClick={(e) => onPick(d, e.ctrlKey || e.metaKey)}
              onAuxClick={(e) => e.button === 1 && onPick(d, true)}
              title={dayTitle?.(d)}
            >
              {Number(d.slice(8))}
            </button>
          )
        })}
      </div>
      {children && <footer className={styles.foot}>{children}</footer>}
    </div>,
    document.body,
  )
}
