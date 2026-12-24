import { useMemo } from 'react'
import { formatJournalDate, shiftDate, today } from '../../../../shared/dates.ts'
import { MonthPopup } from '../../../components/DatePicker/MonthPopup.tsx'
import { useFetch } from '../../../hooks/useFetch.ts'
import { api, unwrap } from '../../api.ts'
import { openDate } from '../../state/panes.ts'

/**
 * A day tab's calendar, under the tab (`anchor`): picks the journal's day; ctrl+click opens it in a tab of its own.
 * Days with entries carry a dot.
 */
export function Calendar({ date, anchor, onClose }: { date: string; anchor: HTMLElement; onClose: () => void }) {
  const dates = useFetch('journal-dates', (signal) => unwrap(api['journal-dates'].$get({}, { init: { signal } })))
  const counts = useMemo(() => new Map((dates.data?.dates ?? []).map((d) => [d.date, d.count])), [dates.data])
  const pick = (d: string, newTab = false) => {
    openDate(d, { newTab, focus: true })
    onClose()
  }
  const title = (d: string) => {
    const count = counts.get(d)
    return `${formatJournalDate(d)}${count ? ` · ${count} ${count === 1 ? 'entry' : 'entries'}` : ''} (Ctrl+click: a tab of its own)`
  }

  return (
    <MonthPopup date={date} anchor={anchor} onClose={onClose} onPick={pick} dotted={(d) => !!counts.get(d)} dayTitle={title}>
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
