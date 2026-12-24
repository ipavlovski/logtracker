import type { JournalDay } from '../../shared/logs/types.ts'
import type { DotColor } from '../components/DatePicker/MonthPopup.tsx'

/** How far a day is processed: its notes all filed, and every entry of it in a project. */
export function dayStatus({ entries, unassigned, notes }: JournalDay): { dot: DotColor; text: string } {
  const dot = notes ? (unassigned ? 'red' : 'orange') : unassigned ? 'yellow' : 'green'
  const parts = [
    entries > 0 && `${entries} ${entries === 1 ? 'entry' : 'entries'}`,
    unassigned > 0 && `${unassigned} without a project`,
    notes && 'notes left to file',
  ]
  return { dot, text: parts.filter(Boolean).join(', ') }
}
