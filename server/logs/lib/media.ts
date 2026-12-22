import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { isNotNull, sql } from 'drizzle-orm'
import { ASSETS_DIR, db } from '../../db/logs/client.ts'
import { boardItems, dayNotes, entries, images, nodes } from '../../db/logs/content-schema.ts'
import { extension } from './content.ts'

const run = promisify(execFile)

/** The packaged app ships its own ffmpeg (electron/main.ts sets this); in development it is the one on PATH. */
const ffmpeg = () => process.env.LOGTRACKER_FFMPEG || 'ffmpeg'

/**
 * Whether a gif has more than one frame: walks its blocks (header, color tables, extensions, image descriptors)
 * without decoding them. Unreadable data counts as not animated.
 */
export function isAnimatedGif(b: Buffer): boolean {
  if (b.length < 13 || b.toString('latin1', 0, 3) !== 'GIF') return false
  const skipTable = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0)
  const skipSubBlocks = (i: number) => {
    while (i < b.length && b[i]! > 0) i += b[i]! + 1
    return i + 1
  }
  let i = 13 + skipTable(b[10]!)
  let frames = 0
  while (i < b.length) {
    const block = b[i]!
    if (block === 0x2c) {
      if (++frames > 1) return true
      i = skipSubBlocks(i + 10 + skipTable(b[i + 9] ?? 0) + 1) // descriptor, local table, LZW code size, data
    } else if (block === 0x21) i = skipSubBlocks(i + 2)
    else break // 0x3b trailer, or garbage
  }
  return false
}

/**
 * An animated gif as an H.264 mp4: every frame at its own delay, padded to even dimensions (yuv420p needs them),
 * `faststart` so it plays before it has fully loaded. Typically a tenth of the gif's size or less.
 */
export async function gifToMp4(src: string, dest: string): Promise<void> {
  const part = `${dest}.part`
  try {
    await run(
      ffmpeg(),
      ['-v', 'error', '-y', '-i', src, '-map', '0:v', '-fps_mode', 'vfr', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2:0:0:color=black',
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '24', '-tune', 'animation', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', '-f', 'mp4', part],
      { timeout: 10 * 60_000, windowsHide: true },
    )
    renameSync(part, dest)
  } catch (err) {
    rmSync(part, { force: true })
    throw err
  }
}

/**
 * An uploaded image or video, saved under assets/ as `<id>.<ext>`. An animated gif is stored as an mp4 instead
 * (the galleries and the board play it muted and looping, like a gif); without ffmpeg, or when it can't read
 * the gif, the gif is kept as it is.
 */
export async function saveUpload(id: string, file: File): Promise<{ file: string; mime: string }> {
  const data = Buffer.from(await file.arrayBuffer())
  const name = `${id}.${extension(file)}`
  const target = path.join(ASSETS_DIR, name)
  writeFileSync(target, data)
  if (file.type !== 'image/gif' || !isAnimatedGif(data)) return { file: name, mime: file.type }
  try {
    await gifToMp4(target, path.join(ASSETS_DIR, `${id}.mp4`))
  } catch (err) {
    console.warn(`gif kept as is (${name}): ${err instanceof Error ? err.message : String(err)}`)
    return { file: name, mime: file.type }
  }
  rmSync(target, { force: true })
  return { file: `${id}.mp4`, mime: 'video/mp4' }
}

// ── files nothing points to ────────────────────────────────────────────────

/** Where files no image points to any more wait before they are deleted. */
export const REMOVED_DIR = path.join(path.dirname(ASSETS_DIR), 'assets-removed')
const KEEP_REMOVED_MS = 30 * 86_400_000
// A file this new may belong to an upload whose row is not written yet.
const SETTLED_MS = 3_600_000

/**
 * Deleting an image (or a node, an entry, a board) removes its row and leaves its file, so an undo can bring it back.
 * At start, when nothing can be undone any more, the files no row points to are moved to assets-removed/ (next to assets/), and deleted
 * from there 30 days later (a backup restored in between still finds them: `restoreRemoved`). A file counts as
 * pointed to when an image of an entry or of a board names it, a captured page has it as its icon, or any text
 * does (a node, a day's notes, what was read from a captured page).
 */
export function sweepAssets(now = Date.now()): { moved: number; deleted: number } {
  const used = new Set<string>()
  for (const r of db.select({ file: images.file, thumb: images.thumb }).from(images).all()) used.add(r.file), r.thumb && used.add(r.thumb)
  for (const r of db.select({ file: boardItems.file, thumb: boardItems.thumb }).from(boardItems).all()) used.add(r.file), r.thumb && used.add(r.thumb)
  // A captured page's favicon.
  for (const r of db.selectDistinct({ icon: entries.icon }).from(entries).where(isNotNull(entries.icon)).all()) used.add(r.icon!)
  const result = { moved: 0, deleted: 0 }
  const orphans = readdirSync(ASSETS_DIR, { withFileTypes: true }).filter((f) => f.isFile() && !used.has(f.name) && now - statSync(path.join(ASSETS_DIR, f.name)).mtimeMs > SETTLED_MS)
  if (orphans.length) {
    // Named in some text (a link written by hand): left alone. Asked once for all of them.
    // So is one named in what a captured page's handler read from it.
    const text = [
      ...db.select({ t: nodes.content }).from(nodes).where(sql`${nodes.content} like '%assets/%'`).all(),
      ...db.select({ t: dayNotes.content }).from(dayNotes).where(sql`${dayNotes.content} like '%assets/%'`).all(),
      ...db.select({ t: sql<string>`CAST(${entries.fields} AS TEXT)` }).from(entries).where(sql`${entries.fields} <> '{}'`).all(),
    ]
      .map((r) => r.t)
      .join('\n')
    mkdirSync(REMOVED_DIR, { recursive: true })
    for (const f of orphans) {
      if (text.includes(f.name)) continue
      const to = path.join(REMOVED_DIR, f.name)
      renameSync(path.join(ASSETS_DIR, f.name), to)
      // Counted from now, not from when the file was made.
      utimesSync(to, new Date(now), new Date(now))
      result.moved++
    }
  }
  if (existsSync(REMOVED_DIR))
    for (const name of readdirSync(REMOVED_DIR)) {
      const file = path.join(REMOVED_DIR, name)
      if (now - statSync(file).mtimeMs > KEEP_REMOVED_MS) rmSync(file, { force: true }), result.deleted++
    }
  return result
}

/** Puts back the removed files that rows point to again (after a backup was restored). */
export function restoreRemoved(): number {
  if (!existsSync(REMOVED_DIR)) return 0
  const waiting = new Set(readdirSync(REMOVED_DIR))
  if (!waiting.size) return 0
  let restored = 0
  const want = [...db.select({ file: images.file, thumb: images.thumb }).from(images).all(), ...db.select({ file: boardItems.file, thumb: boardItems.thumb }).from(boardItems).all()]
  const icons = db.selectDistinct({ icon: entries.icon }).from(entries).where(isNotNull(entries.icon)).all().map((r) => r.icon)
  for (const name of new Set([...want.flatMap((r) => [r.file, r.thumb]), ...icons])) {
    if (!name || !waiting.has(name) || existsSync(path.join(ASSETS_DIR, name))) continue
    renameSync(path.join(REMOVED_DIR, name), path.join(ASSETS_DIR, name))
    restored++
  }
  return restored
}
