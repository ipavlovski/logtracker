import { toIsoDate } from '../../../shared/dates.ts'
import type { BoardItemDTO } from '../../../shared/logs/types.ts'

/** The days images were added on, each with how many: the oldest first. */
export function addedDays(items: Pick<BoardItemDTO, 'addedAt'>[]): { date: string; count: number }[] {
  const by = new Map<string, number>()
  for (const i of items) {
    const date = toIsoDate(new Date(i.addedAt))
    by.set(date, (by.get(date) ?? 0) + 1)
  }
  return [...by].map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date))
}

/** The day to file images under: the one most of them were added on; of equals, the latest. */
export function suggestedDay(items: Pick<BoardItemDTO, 'addedAt'>[]): string | undefined {
  return addedDays(items).reduce<{ date: string; count: number } | undefined>((best, d) => (!best || d.count >= best.count ? d : best), undefined)?.date
}
