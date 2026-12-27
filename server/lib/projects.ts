import { eq, inArray, isNotNull } from 'drizzle-orm'
import { cleanProject, isUnderProject, moveProjectPath, spellProject } from '../../shared/logs/projects.ts'
import { db as tracker } from '../db/client.ts'
import { db as logs } from '../db/logs/client.ts'
import { entries } from '../db/logs/content-schema.ts'
import { logEvent } from '../logs/lib/events.ts'
import { updateEntry } from '../logs/lib/entries.ts'
import { touchDates } from '../logs/lib/journalFiles.ts'
import { allProjects, listTasks, updateTask } from './tasks.ts'
import { bad } from './validate.ts'

// Operations on a whole project. A project is only a path that entries (content.db) and tasks (tracker.db) carry, so
// renaming, merging or removing one rewrites the path on everything that has it or one of its sub-projects.

/** Rewrites the path of all that is under `from`: `fn` gives a path's new one, or null for no project. */
function rewrite(from: string, fn: (path: string) => string | null) {
  const paths = logs.selectDistinct({ project: entries.project }).from(entries).where(isNotNull(entries.project)).all().map((r) => r.project!).filter((p) => isUnderProject(p, from))
  // The tasks that are entries follow their entry. The others may say their project with a tag (updateTask drops it).
  const tasks = listTasks().filter((t) => !t.entry && t.project && isUnderProject(t.project, from))
  if (!paths.length && !tasks.length) bad(`no project ${from}`)
  const dates = paths.length ? logs.selectDistinct({ date: entries.date }).from(entries).where(inArray(entries.project, paths)).all().map((r) => r.date) : []
  // Which entries have which path, before any changes: a new path can be another's old one.
  const idsOf = paths.map((p) => ({ to: fn(p), ids: logs.select({ id: entries.id }).from(entries).where(eq(entries.project, p)).all().map((r) => r.id) }))
  logs.transaction(() =>
    tracker.transaction(() => {
      for (const { to, ids } of idsOf) for (const id of ids) logs.update(entries).set({ project: to }).where(eq(entries.id, id)).run()
      for (const t of tasks) updateTask(t.id, { project: fn(t.project!) })
    }),
  )
  touchDates(...dates)
}

const named = (raw: string) => cleanProject(raw) || bad('project name is empty')

/**
 * Moves the project `from`, with its sub-projects, to the path `to`; where there are projects already, they merge.
 * Returns the path as it is spelled: as the other projects spell it, so only `from` itself can change its case.
 */
export function moveProject(rawFrom: string, rawTo: string): string {
  const from = named(rawFrom)
  const wanted = named(rawTo)
  if (wanted.toLowerCase() !== from.toLowerCase() && isUnderProject(wanted, from)) bad('cannot move a project into itself')
  const others = allProjects().map((p) => p.name).filter((p) => !isUnderProject(p, from))
  const to = spellProject(wanted, others)
  rewrite(from, (path) => spellProject(moveProjectPath(path, from, to), others))
  logEvent('project', from, 'edit', { moveTo: to })
  return to
}

/** Takes a project and its sub-projects off everything that has them; the entries and tasks stay. */
export function deleteProject(raw: string) {
  const path = named(raw)
  rewrite(path, () => null)
  logEvent('project', path, 'delete')
}

/** Puts the given entries in a project, a new one or not. Returns its path as stored. */
export function assignProject(entryIds: string[], raw: string): string {
  const to = spellProject(named(raw), allProjects().map((p) => p.name))
  logs.transaction(() => entryIds.forEach((id) => updateEntry(id, { project: to })))
  return to
}
