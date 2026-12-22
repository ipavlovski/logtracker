import { asc, eq, inArray } from 'drizzle-orm'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { newId } from '../../shared/id.ts'
import type { TaskMediaDTO } from '../../shared/types.ts'
import { DATA_DIR, db } from '../db/client.ts'
import { taskMedia, tasks } from '../db/schema.ts'
import { bad, notFound } from './validate.ts'

// Pictures and videos attached to tasks (pasted into the Tasks tab). Each is a file in media/tasks/ of the data
// folder, named by its id, with a task_media row. Rows go with their task (cascade); the files are deleted here, so a
// task's or project's deletion goes through deleteMediaOf first.

export const MEDIA_DIR = path.join(DATA_DIR, 'media', 'tasks')
/** Screen recordings can be large; the whole upload is held in memory, so keep it bounded. */
export const MAX_MEDIA = 500 * 1024 * 1024

// What a pasted file is stored as: by its type, or by its extension when the clipboard gives none.
const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/ogg': 'ogv',
}
const MIME = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m])) as Record<string, string>
MIME.jpeg = 'image/jpeg'

type MediaRow = typeof taskMedia.$inferSelect
const toMedia = (r: MediaRow): TaskMediaDTO => ({ id: r.id, taskId: r.taskId, name: r.name, mime: r.mime, size: r.size })

/** Each task's media, by task id. */
export function mediaByTask(taskIds?: string[]): Map<string, TaskMediaDTO[]> {
  const rows = db
    .select()
    .from(taskMedia)
    .where(taskIds ? inArray(taskMedia.taskId, taskIds) : undefined)
    .orderBy(asc(taskMedia.createdAt))
    .all()
  const out = new Map<string, TaskMediaDTO[]>()
  for (const r of rows) out.set(r.taskId, [...(out.get(r.taskId) ?? []), toMedia(r)])
  return out
}

/** The stored type of a picture or video, from its declared type or its name; anything else is refused. */
export function mediaType(name: string, declared: string): string {
  const type = declared.split(';')[0]!.trim().toLowerCase()
  if (EXT[type]) return type
  const ext = path.extname(name).slice(1).toLowerCase()
  if (MIME[ext] && (!type || type === 'application/octet-stream')) return MIME[ext]!
  return bad(`${name || 'That file'} is not a picture or a video`)
}

export function addMedia(taskId: string, name: string, declared: string, bytes: Buffer): TaskMediaDTO {
  db.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, taskId)).get() ?? notFound('task')
  if (bytes.length > MAX_MEDIA) bad(`${name} is over ${MAX_MEDIA / 1024 / 1024} MB`)
  const mime = mediaType(name, declared)
  const id = newId()
  const row = { id, taskId, file: `${id}.${EXT[mime]}`, name: name || `pasted.${EXT[mime]}`, mime, size: bytes.length, createdAt: Date.now() }
  mkdirSync(MEDIA_DIR, { recursive: true })
  writeFileSync(path.join(MEDIA_DIR, row.file), bytes)
  db.insert(taskMedia).values(row).run()
  return toMedia(row)
}

/** A media file's path, type and size, for serving it. */
export function mediaFile(id: string): { path: string; mime: string; size: number } {
  const r = db.select().from(taskMedia).where(eq(taskMedia.id, id)).get() ?? notFound('media')
  const p = path.join(MEDIA_DIR, r.file)
  try {
    return { path: p, mime: r.mime, size: statSync(p).size }
  } catch {
    return notFound('media file')
  }
}

// Deleting media removes its row only: undo (server/lib/undo.ts) can bring the row back, and the file must still be
// there then. Files no row points to are removed at the next start (sweepMedia).

export function deleteMedia(id: string) {
  const res = db.delete(taskMedia).where(eq(taskMedia.id, id)).run()
  if (!res.changes) notFound('media')
}

/** Removes the files left behind by deleted media and tasks. Called once at start, when nothing can be undone. */
export function sweepMedia(): number {
  if (!existsSync(MEDIA_DIR)) return 0
  const kept = new Set(db.select({ file: taskMedia.file }).from(taskMedia).all().map((r) => r.file))
  let removed = 0
  for (const f of readdirSync(MEDIA_DIR)) {
    if (kept.has(f)) continue
    rmSync(path.join(MEDIA_DIR, f), { force: true })
    removed++
  }
  return removed
}
