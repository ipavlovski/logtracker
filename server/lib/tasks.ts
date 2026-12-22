import { and, asc, desc, eq, gte, isNotNull, lt, lte, sql } from 'drizzle-orm'
import { shiftDate, toIsoDate } from '../../shared/dates.ts'
import { between, newId } from '../../shared/id.ts'
import type { Tagged } from '../../shared/taxonomy.ts'
import type { ProgressItem, ProgressNoteDTO, TaskDTO } from '../../shared/types.ts'
import { db } from '../db/client.ts'
import { progressNotes, tasks } from '../db/schema.ts'
import { mediaByTask } from './taskMedia.ts'
import { dropItems, idsWithTag, tagged, taggedOne, tagNew, tagsFor } from './taxonomy.ts'
import { notFound } from './validate.ts'

// Tasks, listed in the order they were added; what a task is for is its tags (server/lib/taxonomy.ts). A task is done
// once ticked (doneAt); the Dashboard shows, per tag and day, the tasks done that day and the progress notes written.

type TaskRow = typeof tasks.$inferSelect

const toTask = (t: TaskRow & Tagged, media: TaskDTO['media'] = []): TaskDTO => ({ id: t.id, tags: t.tags, area: t.area, text: t.text, done: t.doneAt != null, doneAt: t.doneAt, createdAt: t.createdAt, position: t.position, due: t.due, media })

/** Every task, or those under a tag. */
export function listTasks(tag?: string): TaskDTO[] {
  const only = tag ? new Set(idsWithTag('task', tag)) : null
  const rows = db
    .select()
    .from(tasks)
    .orderBy(asc(tasks.createdAt), sql`rowid`) // rowid: tasks added in the same millisecond keep their order
    .all()
    .filter((t) => !only || only.has(t.id))
  const media = mediaByTask(only ? rows.map((t) => t.id) : undefined)
  return tagged('task', rows).map((t) => toTask(t, media.get(t.id)))
}

const taskRow = (id: string) => db.select().from(tasks).where(eq(tasks.id, id)).get() ?? notFound('task')

/** A new task, after every other one. */
export function createTask(b: { text: string; due?: string | null; tags?: string[]; area?: string | null }): TaskDTO {
  const last = db.select({ position: tasks.position }).from(tasks).orderBy(desc(tasks.position)).limit(1).get()
  const now = Date.now()
  const row = { id: newId(), text: b.text, doneAt: null, position: between(last?.position, undefined), due: b.due ?? null, createdAt: now, updatedAt: now }
  db.insert(tasks).values(row).run()
  tagNew('task', row.id, b)
  return toTask(taggedOne('task', row))
}

export function updateTask(id: string, patch: { text?: string; done?: boolean; due?: string | null; position?: number }): TaskDTO {
  const before = taskRow(id)
  const { done, ...cols } = patch
  const doneAt = done === undefined ? before.doneAt : done ? (before.doneAt ?? Date.now()) : null
  db.update(tasks)
    .set({ ...cols, doneAt, updatedAt: Date.now() })
    .where(eq(tasks.id, id))
    .run()
  return toTask(taggedOne('task', taskRow(id)), mediaByTask([id]).get(id))
}

export function deleteTask(id: string) {
  taskRow(id)
  db.delete(tasks).where(eq(tasks.id, id)).run()
  dropItems('task', [id])
}

// ── progress ───────────────────────────────────────────────────────────────

export function addProgressNote(b: { date: string; text: string; tags?: string[]; area?: string | null }): ProgressNoteDTO {
  const row = { id: newId(), date: b.date, text: b.text, createdAt: Date.now() }
  db.insert(progressNotes).values(row).run()
  tagNew('note', row.id, b)
  const t = taggedOne('note', row)
  return { id: row.id, tags: t.tags, area: t.area, date: b.date, text: b.text }
}

export function updateProgressNote(id: string, text: string): ProgressNoteDTO {
  const row = db.select().from(progressNotes).where(eq(progressNotes.id, id)).get() ?? notFound('progress note')
  db.update(progressNotes).set({ text }).where(eq(progressNotes.id, id)).run()
  const t = taggedOne('note', row)
  return { id, tags: t.tags, area: t.area, date: row.date, text }
}

export function deleteProgressNote(id: string) {
  db.select({ id: progressNotes.id }).from(progressNotes).where(eq(progressNotes.id, id)).get() ?? notFound('progress note')
  db.delete(progressNotes).where(eq(progressNotes.id, id)).run()
  dropItems('note', [id])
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
  const taskTags = tagsFor('task', done.map((t) => t.id))
  const noteTags = tagsFor('note', notes.map((n) => n.id))
  return [
    ...done.map((t): ProgressItem => ({ tag: taskTags.get(t.id)?.[0] ?? null, date: toIsoDate(new Date(t.doneAt!)), kind: 'task', id: t.id, text: t.text })),
    ...notes.map((n): ProgressItem => ({ tag: noteTags.get(n.id)?.[0] ?? null, date: n.date, kind: 'note', id: n.id, text: n.text })),
  ]
}
