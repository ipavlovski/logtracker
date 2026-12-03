import type { ProgressItem, ProjectDTO } from '../shared/types.ts'

// The Dashboard's Progress card: project progress over time, one row per project (Tasks), one circle per day with tasks
// ticked or progress notes written.

/** project id → day → what was done that day (tasks, then notes). */
export type ProgressMap = Map<string, Map<string, ProgressItem[]>>

export function groupProgress(items: ProgressItem[]): ProgressMap {
  const map: ProgressMap = new Map()
  for (const i of [...items].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'task' ? -1 : 1))) {
    const days = map.get(i.projectId) ?? new Map<string, ProgressItem[]>()
    map.set(i.projectId, days)
    days.set(i.date, [...(days.get(i.date) ?? []), i])
  }
  return map
}

/** Projects in the order of the Tasks tab, archived ones last. */
export function sortProjects(projects: ProjectDTO[]): ProjectDTO[] {
  return [...projects].sort((a, b) => Number(a.archived) - Number(b.archived) || a.position - b.position)
}
