import { toIsoDate } from '../../../shared/dates.ts'
import { dayOfWeek } from '../../state/locale.ts'

export interface Month {
  year: number
  /** 0 for January. */
  month: number
}

export const monthOf = (iso: string): Month => ({ year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)) - 1 })

export function shiftMonth({ year, month }: Month, by: number): Month {
  const m = month + by
  return { year: year + Math.floor(m / 12), month: ((m % 12) + 12) % 12 }
}

/** The same day of another month, or that month's last day when it is shorter. */
export function shiftDateByMonths(iso: string, by: number): string {
  const { year, month } = shiftMonth(monthOf(iso), by)
  const last = new Date(year, month + 1, 0, 12).getDate()
  return toIsoDate(new Date(year, month, Math.min(Number(iso.slice(8, 10)), last), 12))
}

/** The month's grid: six weeks of days, the neighbouring months' ones included. */
export function monthGrid({ year, month }: Month, weekStart: 0 | 1): string[] {
  const lead = dayOfWeek(new Date(year, month, 1, 12), weekStart)
  return Array.from({ length: 42 }, (_, i) => toIsoDate(new Date(year, month, 1 - lead + i, 12)))
}
