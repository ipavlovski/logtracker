import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { cleanTags, isUnder, TAG_SEP } from '../../../shared/tags.ts'
import type { TagInfo } from '../../../shared/types.ts'
import { db } from '../db/client.ts'
import { tags, videoTags } from '../db/schema.ts'
import { bad } from './validate.ts'

// The tag set: slash-separated paths ("build/well/drilling") whose ancestors are implicit. A video's tags are in
// display order; tags no video carries any more are dropped.

/** Tag paths per video, in order. */
export function tagsFor(videoIds?: string[]): Map<string, string[]> {
  const map = new Map<string, string[]>()
  if (videoIds && !videoIds.length) return map
  const rows = db
    .select({ videoId: videoTags.videoId, path: tags.path })
    .from(videoTags)
    .innerJoin(tags, eq(tags.id, videoTags.tagId))
    .where(videoIds ? inArray(videoTags.videoId, videoIds) : undefined)
    .orderBy(asc(videoTags.position))
    .all()
  for (const r of rows) map.set(r.videoId, [...(map.get(r.videoId) ?? []), r.path])
  return map
}

/** Every tag with how many videos carry exactly that path. */
export function tagInfos(): TagInfo[] {
  return db
    .select({ path: tags.path, active: sql<number>`count(${videoTags.videoId})` })
    .from(tags)
    .leftJoin(videoTags, eq(videoTags.tagId, tags.id))
    .groupBy(tags.id)
    .orderBy(asc(tags.path))
    .all()
    .map((t) => ({ ...t, archived: 0 }))
}

export function ensureTag(path: string): number {
  db.insert(tags).values({ path, createdAt: Date.now() }).onConflictDoNothing().run()
  return db.select({ id: tags.id }).from(tags).where(eq(tags.path, path)).get()!.id
}

/** Replaces a video's tags; returns the stored (normalized) list. */
export function setVideoTags(videoId: string, paths: string[]): string[] {
  const clean = cleanTags(paths)
  db.delete(videoTags).where(eq(videoTags.videoId, videoId)).run()
  clean.forEach((p, position) => db.insert(videoTags).values({ videoId, tagId: ensureTag(p), position }).run())
  pruneTags()
  return clean
}

/** Drops tags no video uses any more (typos, removed tags). */
export function pruneTags() {
  db.delete(tags)
    .where(sql`${tags.id} not in (select ${videoTags.tagId} from ${videoTags})`)
    .run()
}

/** SQL condition: tag path is `root` or below it. */
function tagSubtree(root: string): SQL {
  return sql`(${tags.path} = ${root} or substr(${tags.path}, 1, ${root.length + 1}) = ${root + TAG_SEP})`
}

/** Moves `from` and its subtree under the path `to`; where the target path exists, the tags merge. Returns how many tags moved. */
export function moveTag(from: string, to: string): number {
  if (from === to) return 0
  if (isUnder(to, from)) bad('cannot move a tag into its own subtree')
  const rows = db.select().from(tags).where(tagSubtree(from)).all()
  if (!rows.length) bad(`tag ${from} not found`)
  db.transaction(() => {
    for (const row of rows) {
      const target = to + row.path.slice(from.length)
      const existing = db.select().from(tags).where(eq(tags.path, target)).get()
      if (!existing) {
        db.update(tags).set({ path: target }).where(eq(tags.id, row.id)).run()
        continue
      }
      // Merge: videos that already carry the target just lose the old tag.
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

/** Removes `path` and its subtree from every video. Returns how many tags went. */
export function deleteTag(path: string): number {
  const ids = db
    .select({ id: tags.id })
    .from(tags)
    .where(tagSubtree(path))
    .all()
    .map((r) => r.id)
  if (ids.length) db.delete(tags).where(inArray(tags.id, ids)).run()
  return ids.length
}

/** Re-tags the given videos from `from` to `to` (e.g. into a new sub-tag), keeping tag order. */
export function branchTag(from: string, to: string, videoIds: string[]): number {
  const src = db.select().from(tags).where(eq(tags.path, from)).get()
  if (!src || !videoIds.length) return 0
  let moved = 0
  db.transaction(() => {
    const targetId = ensureTag(to)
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
