import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { cleanTags, isUnder, TAG_SEP, type TagKind } from '../../../shared/tags.ts'
import type { TagInfo } from '../../../shared/types.ts'
import { db } from '../db/client.ts'
import { tags, videoTags } from '../db/schema.ts'
import { bad } from './validate.ts'

// Two sets of slash-separated paths ("build/well/drilling") whose ancestors are implicit: categories (one per video)
// and the user's own tags. A video's tags are in display order; paths no video carries any more are dropped.

const NOUN: Record<TagKind, string> = { category: 'category', tag: 'tag' }

/** Paths of one kind per video, in order. */
export function tagsFor(kind: TagKind, videoIds?: string[]): Map<string, string[]> {
  const map = new Map<string, string[]>()
  if (videoIds && !videoIds.length) return map
  const rows = db
    .select({ videoId: videoTags.videoId, path: tags.path })
    .from(videoTags)
    .innerJoin(tags, eq(tags.id, videoTags.tagId))
    .where(and(eq(tags.kind, kind), videoIds ? inArray(videoTags.videoId, videoIds) : undefined))
    .orderBy(asc(videoTags.position))
    .all()
  for (const r of rows) map.set(r.videoId, [...(map.get(r.videoId) ?? []), r.path])
  return map
}

/** Every path of one kind with how many videos carry exactly that path. */
export function tagInfos(kind: TagKind): TagInfo[] {
  return db
    .select({ path: tags.path, active: sql<number>`count(${videoTags.videoId})` })
    .from(tags)
    .leftJoin(videoTags, eq(videoTags.tagId, tags.id))
    .where(eq(tags.kind, kind))
    .groupBy(tags.id)
    .orderBy(asc(tags.path))
    .all()
    .map((t) => ({ ...t, archived: 0 }))
}

export function ensureTag(kind: TagKind, path: string): number {
  db.insert(tags).values({ kind, path, createdAt: Date.now() }).onConflictDoNothing().run()
  return db
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.kind, kind), eq(tags.path, path)))
    .get()!.id
}

/** Replaces a video's paths of one kind (a category: just the first); returns the stored (normalized) list. */
export function setVideoTags(videoId: string, kind: TagKind, paths: string[]): string[] {
  const clean = cleanTags(paths).slice(0, kind === 'category' ? 1 : undefined)
  db.delete(videoTags)
    .where(and(eq(videoTags.videoId, videoId), sql`${videoTags.tagId} in (select ${tags.id} from ${tags} where ${tags.kind} = ${kind})`))
    .run()
  clean.forEach((p, position) => db.insert(videoTags).values({ videoId, tagId: ensureTag(kind, p), position }).run())
  pruneTags()
  return clean
}

/** Drops paths no video uses any more (typos, removed tags). */
export function pruneTags() {
  db.delete(tags)
    .where(sql`${tags.id} not in (select ${videoTags.tagId} from ${videoTags})`)
    .run()
}

/** SQL condition: a path of `kind` that is `root` or below it. */
function tagSubtree(kind: TagKind, root: string): SQL {
  return sql`(${tags.kind} = ${kind} and (${tags.path} = ${root} or substr(${tags.path}, 1, ${root.length + 1}) = ${root + TAG_SEP}))`
}

/** Moves `from` and its subtree under the path `to`; where the target path exists, they merge. Returns how many paths moved. */
export function moveTag(kind: TagKind, from: string, to: string): number {
  if (from === to) return 0
  if (isUnder(to, from)) bad(`cannot move a ${NOUN[kind]} into its own subtree`)
  const rows = db.select().from(tags).where(tagSubtree(kind, from)).all()
  if (!rows.length) bad(`${NOUN[kind]} ${from} not found`)
  db.transaction(() => {
    for (const row of rows) {
      const target = to + row.path.slice(from.length)
      const existing = db
        .select()
        .from(tags)
        .where(and(eq(tags.kind, kind), eq(tags.path, target)))
        .get()
      if (!existing) {
        db.update(tags).set({ path: target }).where(eq(tags.id, row.id)).run()
        continue
      }
      // Merge: videos that already carry the target just lose the old one.
      const already = db
        .select({ videoId: videoTags.videoId })
        .from(videoTags)
        .where(eq(videoTags.tagId, existing.id))
        .all()
        .map((r) => r.videoId)
      if (already.length)
        db.delete(videoTags)
          .where(and(eq(videoTags.tagId, row.id), inArray(videoTags.videoId, already)))
          .run()
      db.update(videoTags).set({ tagId: existing.id }).where(eq(videoTags.tagId, row.id)).run()
      db.delete(tags).where(eq(tags.id, row.id)).run()
    }
  })
  return rows.length
}

/** Removes `path` and its subtree from every video. Returns how many paths went. */
export function deleteTag(kind: TagKind, path: string): number {
  const ids = db
    .select({ id: tags.id })
    .from(tags)
    .where(tagSubtree(kind, path))
    .all()
    .map((r) => r.id)
  if (ids.length) db.delete(tags).where(inArray(tags.id, ids)).run()
  return ids.length
}

/** Moves the given videos from `from` to `to` (e.g. into a new sub-path), keeping their order. */
export function branchTag(kind: TagKind, from: string, to: string, videoIds: string[]): number {
  const src = db
    .select()
    .from(tags)
    .where(and(eq(tags.kind, kind), eq(tags.path, from)))
    .get()
  if (!src || !videoIds.length) return 0
  let moved = 0
  db.transaction(() => {
    const targetId = ensureTag(kind, to)
    const rows = db
      .select()
      .from(videoTags)
      .where(and(eq(videoTags.tagId, src.id), inArray(videoTags.videoId, videoIds)))
      .all()
    const has = new Set(
      db
        .select({ videoId: videoTags.videoId })
        .from(videoTags)
        .where(eq(videoTags.tagId, targetId))
        .all()
        .map((r) => r.videoId),
    )
    for (const r of rows) {
      const where = and(eq(videoTags.videoId, r.videoId), eq(videoTags.tagId, src.id))
      if (has.has(r.videoId)) db.delete(videoTags).where(where).run()
      else db.update(videoTags).set({ tagId: targetId }).where(where).run()
    }
    moved = rows.length
    pruneTags()
  })
  return moved
}
