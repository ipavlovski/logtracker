import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { cleanTags, TAG_SEP } from '../../shared/logs/tags.ts'
import { ITEM_KINDS, RULE_FIELDS, type ItemKind, type TagChange, type Tagged, type TaggedItemDTO, type TagRuleDTO } from '../../shared/taxonomy.ts'
import { db as tracker } from '../db/client.ts'
import { db } from '../db/logs/client.ts'
import { categories, itemCategories, itemTags, tagRules, tags } from '../db/logs/content-schema.ts'
import { ensureTag, pruneTags, tagSubtree } from '../logs/lib/content.ts'
import { getSetting, setSetting } from './settings.ts'
import { noUndo } from './undo.ts'
import { bad, notFound } from './validate.ts'

// Tags and categories on what the other tabs hold. The tags and categories themselves are the Logs' (content.db);
// a row of tracker.db is linked to them by its kind and id (item_tags, item_categories). Renaming, merging or
// deleting a tag in Logs therefore carries to every tab.

const key = (id: string | number) => String(id)
const CHUNK = 500

function chunks<T>(list: T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK))
  return out
}

/** The tags of items of one kind (all of them when `ids` is left out), in each item's order. */
export function tagsFor(kind: ItemKind, ids?: (string | number)[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const read = (only?: string[]) =>
    db
      .select({ itemId: itemTags.itemId, path: tags.path })
      .from(itemTags)
      .innerJoin(tags, eq(tags.id, itemTags.tagId))
      .where(and(eq(itemTags.kind, kind), only ? inArray(itemTags.itemId, only) : undefined))
      .orderBy(asc(itemTags.position), asc(tags.path))
      .all()
  // A long list of ids costs more than reading the kind whole.
  const rows = !ids || ids.length > 4 * CHUNK ? read() : chunks(ids.map(key)).flatMap((c) => read(c))
  for (const r of rows) out.set(r.itemId, [...(out.get(r.itemId) ?? []), r.path])
  return out
}

export function areasFor(kind: ItemKind, ids?: (string | number)[]): Map<string, string> {
  const read = (only?: string[]) =>
    db
      .select({ itemId: itemCategories.itemId, category: itemCategories.category })
      .from(itemCategories)
      .where(and(eq(itemCategories.kind, kind), only ? inArray(itemCategories.itemId, only) : undefined))
      .all()
  const rows = !ids || ids.length > 4 * CHUNK ? read() : chunks(ids.map(key)).flatMap((c) => read(c))
  return new Map(rows.map((r) => [r.itemId, r.category]))
}

/** Rows with their tags and category. */
export function tagged<T extends { id: string | number }>(kind: ItemKind, rows: T[]): (T & Tagged)[] {
  if (!rows.length) return []
  const ids = rows.map((r) => r.id)
  const t = tagsFor(kind, ids)
  const a = areasFor(kind, ids)
  return rows.map((r) => ({ ...r, tags: t.get(key(r.id)) ?? [], area: a.get(key(r.id)) ?? null }))
}

export const taggedOne = <T extends { id: string | number }>(kind: ItemKind, row: T): T & Tagged => tagged(kind, [row])[0]!

/** Ids of the items of a kind tagged with `path` or anything under it. */
export function idsWithTag(kind: ItemKind, path: string): string[] {
  return db
    .selectDistinct({ itemId: itemTags.itemId })
    .from(itemTags)
    .innerJoin(tags, eq(tags.id, itemTags.tagId))
    .where(and(eq(itemTags.kind, kind), tagSubtree(path)))
    .all()
    .map((r) => r.itemId)
}

function setTags(kind: ItemKind, id: string, paths: string[]) {
  db.delete(itemTags).where(and(eq(itemTags.kind, kind), eq(itemTags.itemId, id))).run()
  paths.forEach((p, position) => db.insert(itemTags).values({ kind, itemId: id, tagId: ensureTag(p), position }).run())
}

function setArea(kind: ItemKind, id: string, area: string | null) {
  db.delete(itemCategories).where(and(eq(itemCategories.kind, kind), eq(itemCategories.itemId, id))).run()
  if (area) db.insert(itemCategories).values({ kind, itemId: id, category: area }).run()
}

/** Sets, adds or removes tags on items of one kind, and files them under a category; returns how many items. */
export function changeItems(c: TagChange): number {
  const ids = [...new Set(c.ids.map(key))]
  const set = c.set && cleanTags(c.set)
  const add = cleanTags(c.add ?? [])
  const remove = new Set(cleanTags(c.remove ?? []))
  if (c.area && !db.select({ name: categories.name }).from(categories).where(eq(categories.name, c.area)).get()) bad(`no category ${c.area}`)
  db.transaction(() => {
    const now = set || (!add.length && !remove.size) ? new Map<string, string[]>() : tagsFor(c.kind, ids)
    for (const id of ids) {
      if (set) setTags(c.kind, id, set)
      else if (add.length || remove.size) {
        const before = now.get(id) ?? []
        const after = [...before.filter((p) => !remove.has(p)), ...add.filter((p) => !before.includes(p))]
        if (after.join('\n') !== before.join('\n')) setTags(c.kind, id, after)
      }
      if (c.area !== undefined) setArea(c.kind, id, c.area)
    }
    pruneTags()
  })
  return ids.length
}

/** The tags and category of something just made. */
export function tagNew(kind: ItemKind, id: string | number, t: Partial<Tagged> | undefined) {
  if (t?.tags?.length || t?.area) changeItems({ kind, ids: [id], set: t.tags ?? [], ...(t.area ? { area: t.area } : {}) })
}

/** The tags and category sent with an edit of something: those given replace what it had. */
export function retag(kind: ItemKind, id: string | number, t: Partial<Tagged>) {
  if (t.tags !== undefined || t.area !== undefined) changeItems({ kind, ids: [id], ...(t.tags !== undefined && { set: t.tags }), ...(t.area !== undefined && { area: t.area }) })
}

/** A body without its tags and category (they are not columns), and those apart. */
export function untagged<T extends Partial<Tagged>>(b: T): [Omit<T, 'tags' | 'area'>, Partial<Tagged>] {
  const { tags, area, ...cols } = b
  return [cols, { ...(tags !== undefined && { tags }), ...(area !== undefined && { area }) }]
}

/** Unlinks items that are being deleted. */
export function dropItems(kind: ItemKind, ids: (string | number)[]) {
  for (const c of chunks(ids.map(key))) {
    db.delete(itemTags).where(and(eq(itemTags.kind, kind), inArray(itemTags.itemId, c))).run()
    db.delete(itemCategories).where(and(eq(itemCategories.kind, kind), inArray(itemCategories.itemId, c))).run()
  }
  if (ids.length) pruneTags()
}

// ── Activity: one tag per 5-minute slot, the slot's start (epoch ms) as its id ──────────────────────────────

// Epoch ms have 13 digits from 2001 to 2286, so their text sorts as the numbers do.
export function slotTagsBetween(from: number, to: number): { at: number; tag: string }[] {
  return db
    .select({ itemId: itemTags.itemId, path: tags.path })
    .from(itemTags)
    .innerJoin(tags, eq(tags.id, itemTags.tagId))
    .where(and(eq(itemTags.kind, 'activity'), sql`${itemTags.itemId} >= ${key(from)}`, sql`${itemTags.itemId} < ${key(to)}`))
    .orderBy(asc(itemTags.itemId))
    .all()
    .map((r) => ({ at: Number(r.itemId), tag: r.path }))
}

// ── The tags themselves ─────────────────────────────────────────────────────────────────────────────────────

const tagRow = (path: string) => db.select().from(tags).where(eq(tags.path, path)).get()

/** Makes a tag that stays though nothing carries it yet. */
export function createTag(raw: string, color: string | null = null): string {
  const [path] = cleanTags([raw])
  if (!path) bad('not a valid tag')
  const id = ensureTag(path)
  db.update(tags).set({ pinned: true, ...(color ? { color } : {}) }).where(eq(tags.id, id)).run()
  return path
}

export function updateTag(path: string, patch: { color?: string | null; hidden?: boolean; pinned?: boolean }) {
  // A tag that is only an ancestor of others ("project" of "project/house") comes to exist when it is given a colour.
  const row = tagRow(path) ?? (cleanTags([path])[0] === path ? { id: ensureTag(path) } : notFound('tag'))
  db.update(tags)
    .set({ ...(patch.color !== undefined && { color: patch.color }), ...(patch.hidden !== undefined && { archived: patch.hidden }), ...(patch.pinned !== undefined && { pinned: patch.pinned }), ...(patch.color && { pinned: true }) })
    .where(eq(tags.id, row.id))
    .run()
  pruneTags()
}

export function setCategoryColor(name: string, color: string | null) {
  const res = db.update(categories).set({ color }).where(eq(categories.name, name)).run()
  if (!res.changes) notFound('category')
}

// ── What carries a tag, across the tabs (the Logs' tags pane lists it under the entries) ────────────────────

// Each kind's table (in tracker.db, but for the boards): its id, what to show for it, and when it was (epoch ms, or a YYYY-MM-DD day).
const TABLES: Partial<Record<ItemKind, { table: string; id: string; title: string; at?: string; date?: string; /** In content.db, not tracker.db. */ logs?: true }>> = {
  task: { table: 'tasks', id: 'id', title: 'text', at: 'coalesce(done_at, created_at)' },
  note: { table: 'progress_notes', id: 'id', title: 'text', date: 'date' },
  checklist: { table: 'checklists', id: 'id', title: 'title' },
  event: { table: 'events', id: 'id', title: 'title', at: 'start_at' },
  transaction: { table: 'transactions', id: 'id', title: "payee || ' ' || printf('%.2f', amount / 100.0)", date: 'date' },
  message: { table: 'messages', id: 'id', title: "counterpart || case when subject <> '' then ': ' || subject else '' end", at: 'at' },
  web: { table: 'web_visits', id: 'id', title: "case when title <> '' then title else url end", at: 'at' },
  youtube: { table: 'yt_watches', id: 'id', title: 'title', at: 'at' },
  ai: { table: 'ai_chats', id: 'id', title: 'title', at: 'started_at' },
  trip: { table: 'gps_trips', id: 'id', title: "case when note <> '' then note else 'Trip' end", at: 'start_at' },
  place: { table: 'gps_places', id: 'id', title: "coalesce(name, 'Unnamed place')", at: 'created_at' },
  board: { table: 'boards', id: 'id', title: 'title', at: 'updated_at', logs: true },
}

const dayStart = (date: string) => new Date(`${date}T00:00:00`).getTime()

/** What the other tabs hold under a tag (and, with `sub`, under its descendants), newest first, `limit` per kind. */
export function itemsWithTag(path: string, sub = true, limit = 200): { items: TaggedItemDTO[]; counts: Partial<Record<ItemKind, number>> } {
  const links = db
    .select({ kind: itemTags.kind, itemId: itemTags.itemId })
    .from(itemTags)
    .innerJoin(tags, eq(tags.id, itemTags.tagId))
    .where(sub ? tagSubtree(path) : eq(tags.path, path))
    .all()
  const byKind = new Map<ItemKind, Set<string>>()
  for (const l of links) byKind.set(l.kind as ItemKind, (byKind.get(l.kind as ItemKind) ?? new Set()).add(l.itemId))
  const items: TaggedItemDTO[] = []
  const counts: Partial<Record<ItemKind, number>> = {}
  for (const [kind, set] of byKind) {
    counts[kind] = set.size
    const t = TABLES[kind]
    if (!t) continue // activity slots: counted, not listed
    const when = t.at ?? t.date ?? 'null'
    const rows: { id: string | number; title: string; at: number | string | null }[] = []
    for (const c of chunks([...set])) {
      // Chrome visits and videos have numeric ids.
      rows.push(...((t.logs ? db : tracker).$client.prepare(`SELECT ${t.id} AS id, ${t.title} AS title, ${when} AS at FROM ${t.table} WHERE CAST(${t.id} AS TEXT) IN (${c.map(() => '?').join(',')})`).all(...c) as typeof rows))
    }
    const found = rows.map((r) => ({ id: key(r.id), title: r.title, at: typeof r.at === 'string' ? dayStart(r.at) : r.at })).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
    const mine = tagsFor(kind, found.slice(0, limit).map((r) => r.id))
    for (const r of found.slice(0, limit)) items.push({ kind, ...r, tags: mine.get(r.id) ?? [] })
  }
  return { items, counts }
}

// ── Rules: tag what comes in ────────────────────────────────────────────────────────────────────────────────

export function listRules(): TagRuleDTO[] {
  return db
    .select({ id: tagRules.id, kind: tagRules.kind, field: tagRules.field, pattern: tagRules.pattern, tag: tags.path })
    .from(tagRules)
    .innerJoin(tags, eq(tags.id, tagRules.tagId))
    .orderBy(asc(tagRules.kind), asc(tagRules.id))
    .all() as TagRuleDTO[]
}

const like = (pattern: string) => `%${pattern.replace(/[\\%_]/g, (m) => `\\${m}`)}%`

/** Tags the rows a rule matches (those after `afterRowid`, or all); returns how many were newly tagged. */
function applyRule(rule: { kind: ItemKind; field: string; pattern: string; tagId: number }, afterRowid = 0): number {
  const t = TABLES[rule.kind]
  if (!t || !RULE_FIELDS[rule.kind]?.[rule.field]) return 0
  // Field names are the columns' own, and come from RULE_FIELDS, never from a request.
  const ids = tracker.$client.prepare(`SELECT ${t.id} AS id FROM ${t.table} WHERE rowid > ? AND ${rule.field} LIKE ? ESCAPE '\\'`).all(afterRowid, like(rule.pattern)) as { id: string | number }[]
  let added = 0
  db.transaction(() => {
    for (const r of ids) added += db.insert(itemTags).values({ kind: rule.kind, itemId: key(r.id), tagId: rule.tagId, position: 0 }).onConflictDoNothing().run().changes
  })
  return added
}

/** Adds a rule and applies it to what is already there. */
export function addRule(b: { kind: ItemKind; field: string; pattern: string; tag: string }): { rule: TagRuleDTO; tagged: number } {
  if (!ITEM_KINDS.includes(b.kind) || !RULE_FIELDS[b.kind]?.[b.field]) bad('this kind has no such field')
  const pattern = b.pattern.trim()
  if (!pattern) bad('a rule needs text to look for')
  const [tag] = cleanTags([b.tag])
  if (!tag) bad('not a valid tag')
  const tagId = ensureTag(tag)
  const row = { kind: b.kind, field: b.field, pattern, tagId, createdAt: Date.now() }
  const id = Number(db.insert(tagRules).values(row).run().lastInsertRowid)
  return { rule: { id, kind: b.kind, field: b.field, pattern, tag }, tagged: applyRule(row) }
}

export function deleteRule(id: number) {
  const res = db.delete(tagRules).where(eq(tagRules.id, id)).run()
  if (!res.changes) notFound('rule')
  pruneTags()
}

const markKey = (kind: ItemKind) => `rules.rowid.${kind}`

/** Applies the rules to what came in since the last time (after a scan or an import). Not an undo step. */
export function applyRulesToNew(...kinds: ItemKind[]): number {
  let added = 0
  noUndo(() => {
    for (const kind of kinds) {
      const t = TABLES[kind]
      if (!t) continue
      const max = (tracker.$client.prepare(`SELECT max(rowid) AS m FROM ${t.table}`).get() as { m: number | null }).m ?? 0
      const from = getSetting<number>(markKey(kind), 0)
      if (max <= from) continue
      const rules = db.select().from(tagRules).where(eq(tagRules.kind, kind)).all()
      for (const r of rules) added += applyRule({ ...r, kind }, from)
      setSetting(markKey(kind), max)
    }
  })
  return added
}

/** Applies every rule to everything. */
export function applyAllRules(): number {
  let added = 0
  for (const r of db.select().from(tagRules).all()) added += applyRule({ ...r, kind: r.kind as ItemKind })
  return added
}

export { TAG_SEP }
