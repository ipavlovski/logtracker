import { and, asc, eq, gte, inArray, lt, sql } from 'drizzle-orm'
import { BIN_MS } from '../../shared/activity.ts'
import { newId } from '../../shared/id.ts'
import type { ActivityProjectDTO, ProjectDTO, ProjectKind } from '../../shared/types.ts'
import { db } from '../db/client.ts'
import { activityProjects, aiChats, checklists, events, gpsTrips, messages, projects, tasks, transactions, webVisits, ytWatches } from '../db/schema.ts'
import { deleteMediaOf } from './taskMedia.ts'
import { notFound } from './validate.ts'

// Projects: what activities are for. Tasks and progress notes belong to a project; everything else can be tagged
// with one: by id (checklists, trips, visits, videos, chats, messages, transactions, events) or, for computer
// activity, per 5-minute slot.

export function listProjects(): ProjectDTO[] {
  return db.select({ id: projects.id, title: projects.title, color: projects.color, archived: projects.archived, position: projects.position }).from(projects).orderBy(asc(projects.position)).all()
}

export const projectRow = (id: string) => db.select().from(projects).where(eq(projects.id, id)).get() ?? notFound('project')

export function createProject(title: string, color: string | null = null): ProjectDTO {
  const last = db.select({ p: sql<number | null>`max(${projects.position})` }).from(projects).get()
  const row = { id: newId(), title, color, archived: false, position: (last?.p ?? 0) + 1, createdAt: Date.now() }
  db.insert(projects).values(row).run()
  return { id: row.id, title, color, archived: false, position: row.position }
}

export function updateProject(id: string, patch: Partial<Pick<ProjectDTO, 'title' | 'color' | 'archived' | 'position'>>): ProjectDTO {
  projectRow(id)
  if (Object.keys(patch).length) db.update(projects).set(patch).where(eq(projects.id, id)).run()
  return listProjects().find((p) => p.id === id)!
}

/** Deletes a project with its tasks and progress notes; whatever else was tagged with it is untagged. */
export function deleteProject(id: string) {
  projectRow(id)
  // Its tasks go with it (cascade); their media files are deleted here.
  deleteMediaOf(db.select({ id: tasks.id }).from(tasks).where(eq(tasks.projectId, id)).all().map((t) => t.id))
  db.delete(projects).where(eq(projects.id, id)).run()
}

// Each kind's table and how its ids are typed (Chrome visits and YouTube watches have numeric ids).
const TAGGABLE = {
  checklist: { table: checklists, id: checklists.id, numeric: false },
  trip: { table: gpsTrips, id: gpsTrips.id, numeric: false },
  web: { table: webVisits, id: webVisits.id, numeric: true },
  youtube: { table: ytWatches, id: ytWatches.id, numeric: true },
  ai: { table: aiChats, id: aiChats.id, numeric: false },
  message: { table: messages, id: messages.id, numeric: false },
  transaction: { table: transactions, id: transactions.id, numeric: false },
  event: { table: events, id: events.id, numeric: false },
} as const

/** Tags the items of one kind with a project (null untags them); returns how many were changed. */
export function assignProject(kind: ProjectKind, ids: (string | number)[], projectId: string | null): number {
  if (projectId) projectRow(projectId)
  const t = TAGGABLE[kind]
  const keys = t.numeric ? ids.map(Number).filter(Number.isInteger) : ids.map(String)
  let changed = 0
  db.transaction(() => {
    for (let i = 0; i < keys.length; i += 500)
      changed += db
        .update(t.table)
        .set({ projectId })
        .where(inArray(t.id, keys.slice(i, i + 500) as never[]))
        .run().changes
  })
  return changed
}

/** Slots tagged in [from, to). */
export function activityProjectsBetween(from: number, to: number): ActivityProjectDTO[] {
  return db
    .select({ at: activityProjects.slotAt, projectId: activityProjects.projectId })
    .from(activityProjects)
    .where(and(gte(activityProjects.slotAt, from), lt(activityProjects.slotAt, to)))
    .orderBy(asc(activityProjects.slotAt))
    .all()
}

/** Tags every 5-minute slot that [from, to) touches with a project, or untags them (null). */
export function setActivityProject(from: number, to: number, projectId: string | null): number {
  if (projectId) projectRow(projectId)
  const first = Math.floor(from / BIN_MS) * BIN_MS
  const end = Math.ceil(to / BIN_MS) * BIN_MS
  db.transaction(() => {
    if (!projectId) {
      db.delete(activityProjects).where(and(gte(activityProjects.slotAt, first), lt(activityProjects.slotAt, end))).run()
      return
    }
    for (let at = first; at < end; at += BIN_MS)
      db.insert(activityProjects).values({ slotAt: at, projectId }).onConflictDoUpdate({ target: activityProjects.slotAt, set: { projectId } }).run()
  })
  return (end - first) / BIN_MS
}
