import { and, asc, desc, eq, gte, inArray, isNotNull, lt, lte, or, sql } from 'drizzle-orm'
import { shiftDate, toIsoDate } from '../../shared/dates.ts'
import { between, newId } from '../../shared/id.ts'
import { isUnder, normalizeTag } from '../../shared/logs/tags.ts'
import type { ProjectInfo } from '../../shared/logs/types.ts'
import { projectOfTags, TASK_WORDS, taskText, taskTitle, taskWord, withoutProjectTags } from '../../shared/tasks.ts'
import type { Tagged } from '../../shared/taxonomy.ts'
import type { ProgressItem, ProgressNoteDTO, TaskDTO } from '../../shared/types.ts'
import { db } from '../db/client.ts'
import { db as logs } from '../db/logs/client.ts'
import { entries, nodes } from '../db/logs/content-schema.ts'
import { progressNotes, tasks } from '../db/schema.ts'
import { listProjects, projectName, tagsFor as entryTagsFor } from '../logs/lib/content.ts'
import { updateEntry } from '../logs/lib/entries.ts'
import { mediaByTask } from './taskMedia.ts'
import { changeItems, dropItems, idsWithTag, tagged, taggedOne, tagNew, tagsFor } from './taxonomy.ts'
import { describeStep } from './undo.ts'
import { defined, notFound } from './validate.ts'

// Tasks, listed in the order they were added; what a task is for is its project and its tags (server/lib/taxonomy.ts).
// A task is done once ticked (doneAt); the Dashboard shows, per tag and day, the tasks done that day and the progress
// notes written.
// Entries of the Logs titled "TASK: …", "NEXT: …" or "DONE: …" (shared/tasks.ts) are tasks too. They are not copied: they are read from
// content.db, under the id `entry:<entry id>`, and changing one here changes the entry.

type TaskRow = typeof tasks.$inferSelect

const ENTRY = 'entry:'
const entryIdOf = (id: string) => (id.startsWith(ENTRY) ? id.slice(ENTRY.length) : null)

const toTask = (t: TaskRow & Tagged, media: TaskDTO['media'] = [], spell = projectName): TaskDTO => ({
  id: t.id,
  tags: t.tags,
  area: t.area,
  project: t.project ?? spell(projectOfTags(t.tags)),
  entry: null,
  text: t.text,
  word: 'TASK',
  done: t.doneAt != null,
  doneAt: t.doneAt,
  createdAt: t.createdAt,
  position: t.position,
  due: t.due,
  media,
})

/** The entries that are tasks: all, or one. */
function entryTasks(id?: string): TaskDTO[] {
  // GLOB, unlike LIKE, minds the case; the title is looked at properly after.
  const rows = logs
    .select()
    .from(entries)
    .where(and(or(...TASK_WORDS.map((w) => sql`${entries.title} glob ${w + ':*'}`)), id ? eq(entries.id, id) : undefined))
    .all()
    .flatMap((e) => {
      const word = taskWord(e.title)
      return word ? [{ ...e, word }] : []
    })
  if (!rows.length) return []
  const ids = rows.map((e) => e.id)
  const tagMap = entryTagsFor(ids)
  const notes = new Map<string, string[]>()
  const content = logs.select({ entryId: nodes.entryId, content: nodes.content }).from(nodes).where(and(inArray(nodes.entryId, ids), eq(nodes.archived, false))).orderBy(asc(nodes.position)).all()
  for (const n of content) if (n.content.trim()) notes.set(n.entryId, [...(notes.get(n.entryId) ?? []), n.content.trimEnd()])
  return rows.map((e) => ({
    id: ENTRY + e.id,
    tags: tagMap.get(e.id) ?? [],
    area: e.category,
    project: e.project,
    entry: { id: e.id, date: e.date, note: (notes.get(e.id) ?? []).join('\n'), archived: e.archived },
    text: taskText(e.title),
    word: e.word,
    done: e.word === 'DONE' || e.doneAt != null,
    doneAt: e.doneAt,
    createdAt: e.createdAt,
    position: e.position,
    due: e.due,
    media: [],
  }))
}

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
  // The tags' projects, each looked up once.
  const spelled = new Map<string | null | undefined, string | null>()
  const spell = (p: string | null | undefined) => spelled.get(p) ?? (spelled.set(p, projectName(p)), spelled.get(p)!)
  const own = tagged('task', rows).map((t) => toTask(t, media.get(t.id), spell))
  const root = tag && normalizeTag(tag)
  const fromLogs = entryTasks().filter((t) => !root || t.tags.some((x) => isUnder(x, root)))
  return fromLogs.length ? [...own, ...fromLogs].sort((a, b) => a.createdAt - b.createdAt) : own
}

/** The projects of the entries, and those only tasks have (without entries, so counted as none). */
export function allProjects(): ProjectInfo[] {
  const list = listProjects()
  const known = new Set(list.map((p) => p.name.toLowerCase()))
  const names = [
    ...db.selectDistinct({ project: tasks.project }).from(tasks).where(isNotNull(tasks.project)).all().map((r) => r.project),
    ...[...tagsFor('task').values()].map((t) => projectName(projectOfTags(t))),
  ]
  for (const name of names) if (name && !known.has(name.toLowerCase())) known.add(name.toLowerCase()), list.push({ name, active: 0, archived: 0 })
  return list
}

const taskRow = (id: string) => db.select().from(tasks).where(eq(tasks.id, id)).get() ?? notFound('task')

/** A new task, after every other one. */
export function createTask(b: { text: string; due?: string | null; project?: string | null; tags?: string[]; area?: string | null }): TaskDTO {
  const last = db.select({ position: tasks.position }).from(tasks).orderBy(desc(tasks.position)).limit(1).get()
  const now = Date.now()
  const row = { id: newId(), text: b.text, doneAt: null, position: between(last?.position, undefined), due: b.due ?? null, project: projectName(b.project), createdAt: now, updatedAt: now }
  db.insert(tasks).values(row).run()
  tagNew('task', row.id, b)
  return toTask(taggedOne('task', row))
}

export function updateTask(id: string, patch: { text?: string; done?: boolean; due?: string | null; project?: string | null; position?: number }): TaskDTO {
  const { done, ...cols } = patch
  const doneAt = (before: number | null) => (done === undefined ? before : done ? (before ?? Date.now()) : null)
  const entryId = entryIdOf(id)
  if (entryId) {
    const before = entryTasks(entryId)[0] ?? notFound('task')
    const { text, due, project } = cols
    // One titled "DONE: …" is open again only once its title says so.
    const word = done === false && before.word === 'DONE' ? 'TASK' : before.word
    const title = text === undefined && word === before.word ? undefined : taskTitle(text ?? before.text, word)
    updateEntry(entryId, defined({ title, due, project, doneAt: done === undefined ? undefined : doneAt(before.doneAt) }))
    return entryTasks(entryId)[0]!
  }
  const before = taskRow(id)
  if (cols.project !== undefined) {
    cols.project = projectName(cols.project)
    // What a tag said until now: the project takes over from it.
    const had = tagsFor('task', [id]).get(id) ?? []
    const kept = withoutProjectTags(had)
    if (kept.length < had.length) changeItems({ kind: 'task', ids: [id], set: kept })
  }
  db.update(tasks)
    .set({ ...cols, doneAt: doneAt(before.doneAt), updatedAt: Date.now() })
    .where(eq(tasks.id, id))
    .run()
  return toTask(taggedOne('task', taskRow(id)), mediaByTask([id]).get(id))
}

/** Deletes a task. One that is an entry stays in Logs: only its title stops saying "TASK:" (or "NEXT:", "DONE:"). */
export function deleteTask(id: string) {
  const entryId = entryIdOf(id)
  if (entryId) {
    const task = entryTasks(entryId)[0] ?? notFound('task')
    updateEntry(entryId, { title: task.text })
    return describeStep({ label: 'Take the entry off Tasks' })
  }
  taskRow(id)
  db.delete(tasks).where(eq(tasks.id, id)).run()
  dropItems('task', [id])
}

/** When the tasks that are entries were ticked, within [start, end). */
export const entryTasksDone = (start: number, end: number): TaskDTO[] => entryTasks().filter((t) => t.doneAt != null && t.doneAt >= start && t.doneAt < end)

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
  const entriesDone = entryTasksDone(from ? localMidnight(from) : -Infinity, to ? localMidnight(shiftDate(to, 1)) : Infinity)
  const taskTags = tagsFor('task', done.map((t) => t.id))
  const noteTags = tagsFor('note', notes.map((n) => n.id))
  return [
    ...done.map((t): ProgressItem => ({ tag: taskTags.get(t.id)?.[0] ?? null, date: toIsoDate(new Date(t.doneAt!)), kind: 'task', id: t.id, text: t.text })),
    ...entriesDone.map((t): ProgressItem => ({ tag: t.tags[0] ?? null, date: toIsoDate(new Date(t.doneAt!)), kind: 'task', id: t.id, text: t.text })),
    ...notes.map((n): ProgressItem => ({ tag: noteTags.get(n.id)?.[0] ?? null, date: n.date, kind: 'note', id: n.id, text: n.text })),
  ]
}
