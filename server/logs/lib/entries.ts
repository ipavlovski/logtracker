import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { CreateEntryBody, UpdateEntryBody } from '../../../shared/logs/types.ts'
import { db } from '../../db/logs/client.ts'
import { entries, nodes } from '../../db/logs/content-schema.ts'
import { entryPositionAfter, projectName, setEntryCategory, setEntryTags } from './content.ts'
import { logEvent } from './events.ts'
import { notFound } from '../../lib/validate.ts'
import { touchDates } from './journalFiles.ts'

/** Makes an entry with its nodes (one empty node when none are given), and logs it. */
export function createEntry(b: Omit<CreateEntryBody, 'filed'>): { id: string; nodeIds: string[] } {
  const id = b.id ?? randomUUID()
  const now = Date.now()
  const nodeList = (b.nodes ?? [{ content: '' }]).map((n) => ({ id: n.id ?? randomUUID(), content: n.content }))
  const project = projectName(b.project)
  const tagList = db.transaction(() => {
    const position = entryPositionAfter(b.date, b.afterEntryId)
    db.insert(entries)
      .values({ id, date: b.date, title: b.title ?? '', project, position, createdAt: now, updatedAt: now })
      .run()
    nodeList.forEach((n, i) =>
      db
        .insert(nodes)
        .values({ id: n.id, entryId: id, content: n.content, position: i + 1, createdAt: now, updatedAt: now })
        .run(),
    )
    if (b.category) setEntryCategory(id, b.category)
    return setEntryTags(id, b.tags ?? [])
  })
  logEvent('entry', id, 'create', { date: b.date, title: b.title ?? '', tags: tagList, ...(b.category && { category: b.category }), ...(project && { project }) })
  for (const n of nodeList) logEvent('node', n.id, 'create', { entryId: id, content: n.content })
  touchDates(b.date)
  return { id, nodeIds: nodeList.map((n) => n.id) }
}

/** Changes an entry, and logs it. `doneAt` and `due` are those of one that is a task (server/lib/tasks.ts). */
export function updateEntry(id: string, b: UpdateEntryBody & { doneAt?: number | null; due?: string | null }) {
  const before = db.select().from(entries).where(eq(entries.id, id)).get() ?? notFound('entry')
  // The project as it is stored (projectName), in the log too.
  const project = b.project === undefined ? undefined : projectName(b.project)
  const payload: Record<string, unknown> = { ...b, ...(project !== undefined && { project }) }
  db.transaction(() => {
    const { tags: tagList, category, project: _typed, ...cols } = b
    db.update(entries)
      .set({ ...cols, ...(project !== undefined && { project }), updatedAt: Date.now() })
      .where(eq(entries.id, id))
      .run()
    // The category first: the tags are stored without it (withoutCategory).
    if (category !== undefined) setEntryCategory(id, category)
    if (tagList) payload.tags = setEntryTags(id, tagList)
  })
  const onlyArchive = Object.keys(b).length === 1 && b.archived !== undefined
  logEvent('entry', id, onlyArchive ? (b.archived ? 'archive' : 'unarchive') : 'edit', payload)
  touchDates(before.date, b.date ?? before.date)
}
