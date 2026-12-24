import { useMemo } from 'react'
import { formatJournalDate, shiftDate, today } from '../../../../shared/dates.ts'
import { MonthPopup } from '../../../components/DatePicker/MonthPopup.tsx'
import { useFetch } from '../../../hooks/useFetch.ts'
import { api, unwrap } from '../../api.ts'
import { dayStatus } from '../../dayStatus.ts'
import { useRevision } from '../../state/bus.ts'
import { openDate } from '../../state/panes.ts'

/**
 * A day tab's calendar, under the tab (`anchor`): picks the journal's day; ctrl+click opens it in a tab of its own.
 * Days with entries or notes carry a dot, colored by how far they are processed (dayStatus).
 */
export function Calendar({ date, anchor, onClose }: { date: string; anchor: HTMLElement; onClose: () => void }) {
  const rev = useRevision()
  const dates = useFetch(`journal-dates|${rev}`, (signal) => unwrap(api['journal-dates'].$get({}, { init: { signal } })))
  const statuses = useMemo(() => new Map((dates.data?.dates ?? []).map((d) => [d.date, dayStatus(d)])), [dates.data])
  const pick = (d: string, newTab = false) => {
    openDate(d, { newTab, focus: true })
    onClose()
  }
  const title = (d: string) => {
    const status = statuses.get(d)
    return `${formatJournalDate(d)}${status ? ` · ${status.text}` : ''} (Ctrl+click: a tab of its own)`
  }

  return (
    <MonthPopup date={date} anchor={anchor} onClose={onClose} onPick={pick} dot={(d) => statuses.get(d)?.dot} dayTitle={title}>
      <button onClick={() => pick(shiftDate(date, -1))} title="Previous day (Ctrl+[)">
        ‹ day
      </button>
      <button onClick={() => pick(today())}>Today</button>
      <button onClick={() => pick(shiftDate(date, 1))} title="Next day (Ctrl+])">
        day ›
      </button>
    </MonthPopup>
  )
}
