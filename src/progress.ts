import type { ProgressItem } from '../shared/types.ts'

// The Dashboard's Progress card: progress over time, one row per tag (a task's or note's first tag), one circle per
// day with tasks ticked or progress notes written.

/** tag ('' for untagged) → day → what was done that day (tasks, then notes). */
export type ProgressMap = Map<string, Map<string, ProgressItem[]>>

export function groupProgress(items: ProgressItem[]): ProgressMap {
  const map: ProgressMap = new Map()
  for (const i of [...items].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'task' ? -1 : 1))) {
    const key = i.tag ?? ''
    const days = map.get(key) ?? new Map<string, ProgressItem[]>()
    map.set(key, days)
    days.set(i.date, [...(days.get(i.date) ?? []), i])
  }
  return map
}

/** The rows, by name, the untagged one last. */
export function progressRows(map: ProgressMap): string[] {
  return [...map.keys()].sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b, undefined, { numeric: true }))
}
