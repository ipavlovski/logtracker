import { and, asc, eq, gte, isNotNull, lt, lte } from 'drizzle-orm'
import { shiftDate, toIsoDate } from '../../shared/dates.ts'
import { between, newId } from '../../shared/id.ts'
import type { ProgressItem, ProgressNoteDTO, TaskDTO } from '../../shared/types.ts'
import { db } from '../db/client.ts'
import { progressNotes, tasks } from '../db/schema.ts'
import { projectRow } from './projects.ts'
import { deleteMediaOf, mediaByTask } from './taskMedia.ts'
import { notFound } from './validate.ts'

// Tasks: bullet lists of tasks, one per project. A task is done once ticked (doneAt); Progress shows, per project and
// day, the tasks done that day and the progress notes written for it.

type TaskRow = typeof tasks.$inferSelect

const toTask = (t: TaskRow, media: TaskDTO['media'] = []): TaskDTO => ({ id: t.id, projectId: t.projectId, text: t.text, done: t.doneAt != null, doneAt: t.doneAt, indent: t.indent, position: t.position, due: t.due, media })

export function listTasks(projectId?: string): TaskDTO[] {
  const rows = db
    .select()
    .from(tasks)
    .where(projectId ? eq(tasks.projectId, projectId) : undefined)
    .orderBy(asc(tasks.projectId), asc(tasks.position))
    .all()
  const media = mediaByTask(projectId ? rows.map((t) => t.id) : undefined)
  return rows.map((t) => toTask(t, media.get(t.id)))
}

const taskRow = (id: string) => db.select().from(tasks).where(eq(tasks.id, id)).get() ?? notFound('task')

/** A task at the end of its project, or right after `afterId` (taking its indent unless given). */
export function createTask(b: { projectId: string; text: string; afterId?: string; indent?: number; due?: string | null }): TaskDTO {
  projectRow(b.projectId)
  const siblings = listTasks(b.projectId)
  const i = b.afterId ? siblings.findIndex((t) => t.id === b.afterId) : -1
  const prev = i >= 0 ? siblings[i] : siblings.at(-1)
  const next = i >= 0 ? siblings[i + 1] : undefined
  const now = Date.now()
  const row = { id: newId(), projectId: b.projectId, text: b.text, doneAt: null, indent: b.indent ?? (i >= 0 ? prev!.indent : 0), position: between(prev?.position, next?.position), due: b.due ?? null, createdAt: now, updatedAt: now }
  db.insert(tasks).values(row).run()
  return toTask(row)
}

export function updateTask(id: string, patch: { text?: string; done?: boolean; indent?: number; due?: string | null; projectId?: string; position?: number }): TaskDTO {
  const before = taskRow(id)
  const { done, ...cols } = patch
  const doneAt = done === undefined ? before.doneAt : done ? (before.doneAt ?? Date.now()) : null
  db.update(tasks)
    .set({ ...cols, doneAt, updatedAt: Date.now() })
    .where(eq(tasks.id, id))
    .run()
  return toTask(taskRow(id), mediaByTask([id]).get(id))
}

export function deleteTask(id: string) {
  taskRow(id)
  deleteMediaOf([id])
  db.delete(tasks).where(eq(tasks.id, id)).run()
}

// ── progress ───────────────────────────────────────────────────────────────

export function addProgressNote(projectId: string, date: string, text: string): ProgressNoteDTO {
  projectRow(projectId)
  const row = { id: newId(), projectId, date, text, createdAt: Date.now() }
  db.insert(progressNotes).values(row).run()
  return { id: row.id, projectId, date, text }
}

export function deleteProgressNote(id: string) {
  db.select({ id: progressNotes.id }).from(progressNotes).where(eq(progressNotes.id, id)).get() ?? notFound('progress note')
  db.delete(progressNotes).where(eq(progressNotes.id, id)).run()
}

const localMidnight = (date: string) => new Date(date + 'T00:00:00').getTime()

/** Everything done in [from, to] (or ever, without a range): tasks by the day they were ticked, notes by their day. */
export function progressItems(from?: string, to?: string): ProgressItem[] {
  const done = db
    .select()
    .from(tasks)
    .where(and(isNotNull(tasks.doneAt), from ? gte(tasks.doneAt, localMidnight(from)) : undefined, to ? lt(tasks.doneAt, localMidnight(shiftDate(to, 1))) : undefined))
    .all()
  const notes = db
    .select()
    .from(progressNotes)
    .where(and(from ? gte(progressNotes.date, from) : undefined, to ? lte(progressNotes.date, to) : undefined))
    .all()
  return [
    ...done.map((t): ProgressItem => ({ projectId: t.projectId, date: toIsoDate(new Date(t.doneAt!)), kind: 'task', id: t.id, text: t.text })),
    ...notes.map((n): ProgressItem => ({ projectId: n.projectId, date: n.date, kind: 'note', id: n.id, text: n.text })),
  ]
}
