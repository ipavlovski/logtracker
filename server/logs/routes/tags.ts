import { and, asc, desc, eq, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { validator } from 'hono/validator'
import { normalizeTag } from '../../../shared/logs/tags.ts'
import type { TagInfo } from '../../../shared/logs/types.ts'
import { db } from '../../db/logs/client.ts'
import { entries, entryTags, itemTags, tags } from '../../db/logs/content-schema.ts'
import { branchTag, createCategory, deleteCategory, deleteTag, listCategories, loadEntries, moveTag, orderCategories, renameCategory, tagSubtree } from '../lib/content.ts'
import { logEvent } from '../lib/events.ts'
import { touchDates } from '../lib/journalFiles.ts'
import { assignProject, deleteProject, moveProject } from '../../lib/projects.ts'
import { allProjects } from '../../lib/tasks.ts'
import { bad, obj, optStrArr, str, type Obj } from '../../lib/validate.ts'

function tagField(o: Obj, k: string): string {
  const t = normalizeTag(str(o, k))
  if (!t) bad(`${k} is not a valid tag`)
  return t
}

const parseMove = (v: unknown) => {
  const o = obj(v)
  return { from: tagField(o, 'from'), to: tagField(o, 'to') }
}

const parseProjectMove = (v: unknown) => {
  const o = obj(v)
  return { from: str(o, 'from'), to: str(o, 'to') }
}

function tagInfos(): TagInfo[] {
  return db
      .select({
        path: tags.path,
        active: sql<number>`coalesce(sum(${entries.archived} = 0), 0)`,
        archived: sql<number>`coalesce(sum(${entries.archived} = 1), 0)`,
        items: sql<number>`(select count(*) from ${itemTags} where ${itemTags.tagId} = ${tags.id})`,
        color: tags.color,
        hidden: tags.archived,
        pinned: tags.pinned,
      })
      .from(tags)
      // Every tag: those only the other tabs use, and the pinned ones nothing carries yet.
      .leftJoin(entryTags, eq(entryTags.tagId, tags.id))
      .leftJoin(entries, eq(entries.id, entryTags.entryId))
      .groupBy(tags.id)
      .orderBy(asc(tags.path))
      .all()
}

export const tagRoutes = new Hono()
  .get('/tags', (c) => c.json({ tags: tagInfos() }))
  .get('/projects', (c) => c.json({ projects: allProjects() }))
  // Rename also moves the sub-projects; renaming onto an existing project merges into it.
  .post('/projects/rename', validator('json', parseProjectMove), (c) => c.json({ project: moveProject(c.req.valid('json').from, c.req.valid('json').to) }))
  .post('/projects/merge', validator('json', parseProjectMove), (c) => c.json({ project: moveProject(c.req.valid('json').from, c.req.valid('json').to) }))
  .post(
    '/projects/delete',
    validator('json', (v) => ({ project: str(obj(v), 'project') })),
    (c) => {
      deleteProject(c.req.valid('json').project)
      return c.json({ ok: true })
    },
  )
  // Puts selected entries in a project (typically a new sub-project).
  .post(
    '/projects/assign',
    validator('json', (v) => ({ to: str(obj(v), 'to'), entryIds: optStrArr(obj(v), 'entryIds') ?? [] })),
    (c) => c.json({ project: assignProject(c.req.valid('json').entryIds, c.req.valid('json').to) }),
  )
  // ── categories ──
  .get('/categories', (c) => c.json({ categories: listCategories() }))
  .post(
    '/categories',
    validator('json', (v) => ({ name: str(obj(v), 'name') })),
    (c) => c.json({ name: createCategory(c.req.valid('json').name) }, 201),
  )
  .post(
    '/categories/rename',
    validator('json', (v) => {
      const o = obj(v)
      return { from: str(o, 'from'), to: str(o, 'to') }
    }),
    (c) => {
      const { from, to } = c.req.valid('json')
      touchDates(...db.transaction(() => renameCategory(from, to)))
      return c.json({ ok: true })
    },
  )
  .post(
    '/categories/delete',
    validator('json', (v) => ({ name: str(obj(v), 'name') })),
    (c) => {
      touchDates(...db.transaction(() => deleteCategory(c.req.valid('json').name)))
      return c.json({ ok: true })
    },
  )
  .post(
    '/categories/order',
    validator('json', (v) => ({ names: optStrArr(obj(v), 'names') ?? bad('names is required') })),
    (c) => {
      orderCategories(c.req.valid('json').names)
      return c.json({ ok: true })
    },
  )
  // Entries under a tag, newest day first. `sub=0` excludes descendant tags; `archived=1` includes archived items.
  .get(
    '/tags/entries',
    validator('query', (v) => ({ tag: String(v.tag ?? ''), archived: String(v.archived ?? '0'), sub: String(v.sub ?? '1') })),
    (c) => {
      const q = c.req.valid('query')
      const tag = normalizeTag(q.tag)
      if (!tag) bad('tag is required')
      const withArchived = q.archived === '1'
      const withSub = q.sub !== '0'
      const rows = db
        .selectDistinct({ id: entries.id, date: entries.date, position: entries.position })
        .from(entries)
        .innerJoin(entryTags, eq(entryTags.entryId, entries.id))
        .innerJoin(tags, eq(tags.id, entryTags.tagId))
        .where(and(withSub ? tagSubtree(tag) : eq(tags.path, tag), withArchived ? undefined : eq(entries.archived, false)))
        .orderBy(desc(entries.date), asc(entries.position))
        .all()
      const list = loadEntries(rows.map((r) => r.id))
      return c.json({ tag, entries: withArchived ? list : list.map((e) => ({ ...e, nodes: e.nodes.filter((n) => !n.archived) })) })
    },
  )
  // Rename also moves the subtree; renaming onto an existing tag merges into it.
  .post('/tags/rename', validator('json', parseMove), (c) => {
    const { from, to } = c.req.valid('json')
    const dates = db.transaction(() => moveTag(from, to))
    logEvent('tag', from, 'edit', { renameTo: to })
    touchDates(...dates)
    return c.json({ tag: to })
  })
  .post('/tags/merge', validator('json', parseMove), (c) => {
    const { from, to } = c.req.valid('json')
    const dates = db.transaction(() => moveTag(from, to))
    logEvent('tag', from, 'edit', { mergeInto: to })
    touchDates(...dates)
    return c.json({ tag: to })
  })
  .post(
    '/tags/delete',
    validator('json', (v) => ({ tag: tagField(obj(v), 'tag') })),
    (c) => {
      const { tag } = c.req.valid('json')
      const dates = db.transaction(() => deleteTag(tag))
      logEvent('tag', tag, 'delete')
      touchDates(...dates)
      return c.json({ ok: true })
    },
  )
  // Moves selected entries from a tag into another (typically a new sub-tag).
  .post(
    '/tags/branch',
    validator('json', (v) => ({ ...parseMove(v), entryIds: optStrArr(obj(v), 'entryIds') ?? [] })),
    (c) => {
      const { from, to, entryIds } = c.req.valid('json')
      const dates = db.transaction(() => branchTag(from, to, entryIds))
      logEvent('tag', from, 'edit', { branchTo: to, entryIds })
      touchDates(...dates)
      return c.json({ tag: to })
    },
  )
