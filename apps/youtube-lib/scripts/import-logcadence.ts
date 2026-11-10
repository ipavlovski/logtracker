/**
 * Copies the YouTube catalog out of a Logcadence library, where it lived before youtube-lib:
 *
 *   pnpm import:logcadence [path/to/Logcadence]
 *
 * Defaults to the Windows library (C:\Users\<you>\Documents\Logcadence). It copies:
 * - the playlists and the videos (notes, comments, dates, thumbnails), with their pasted images;
 * - each video's tags, minus the `youtube/` prefix Logcadence gave them when every type's tags were merged
 *   (before that merge they were in yt_tags, which is read the same way): the first becomes its category, the rest tags;
 * - the importer's settings (youtube.json: the background import switch and the Data API key);
 * - the thumbnail and image files under assets/.
 *
 * The database is copied first (with its -wal file), so Logcadence can stay open. A video already here is only
 * updated from Logcadence when Logcadence's copy is newer, so running it again is harmless.
 */
import Database from 'better-sqlite3'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PREFIX = 'youtube/'

export interface LcImport {
  playlists: number
  created: number
  updated: number
  unchanged: number
  images: number
  files: number
  missingFiles: number
  settings: boolean
}

function openCopy(file: string): { db: Database.Database; done(): void } {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lc-import-'))
  const copy = path.join(dir, 'content.db')
  copyFileSync(file, copy)
  if (existsSync(file + '-wal')) copyFileSync(file + '-wal', copy + '-wal')
  const db = new Database(copy)
  return {
    db,
    done() {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

const hasTable = (db: Database.Database, name: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)

/** Tag paths per video id, in order, without the `youtube/` prefix. */
function readTags(db: Database.Database): Map<string, string[]> {
  // Before Logcadence's 0016_unified_entries the videos had a tag set of their own; after it, they are entries.
  const rows = (
    hasTable(db, 'yt_video_tags')
      ? db.prepare('SELECT vt.video_id AS id, t.path FROM yt_video_tags vt JOIN yt_tags t ON t.id = vt.tag_id ORDER BY vt.position')
      : db.prepare("SELECT v.id, t.path FROM yt_videos v JOIN entry_tags et ON et.entry_id = v.entry_id JOIN tags t ON t.id = et.tag_id ORDER BY et.position")
  ).all() as { id: string; path: string }[]
  const out = new Map<string, string[]>()
  for (const r of rows) {
    const p = r.path.startsWith(PREFIX) ? r.path.slice(PREFIX.length) : r.path
    if (p) out.set(r.id, [...(out.get(r.id) ?? []), p])
  }
  return out
}

export async function importLogcadence(libraryDir: string): Promise<LcImport> {
  const { ASSETS_DIR, DATA_DIR, db: target } = await import('../web/server/db/client.ts')
  const { ytImages, ytPlaylists, ytVideos } = await import('../web/server/db/schema.ts')
  const { setVideoTags } = await import('../web/server/lib/tags.ts')
  const { eq } = await import('drizzle-orm')
  const src = openCopy(path.join(libraryDir, 'db', 'content.db'))
  const out: LcImport = { playlists: 0, created: 0, updated: 0, unchanged: 0, images: 0, files: 0, missingFiles: 0, settings: false }
  const files = new Set<string>()
  const changed = new Set<string>()
  try {
    const db = src.db
    const playlists = db.prepare('SELECT * FROM yt_playlists').all() as Record<string, unknown>[]
    const videos = db.prepare('SELECT rowid AS _rowid, * FROM yt_videos ORDER BY rowid').all() as Record<string, unknown>[]
    const images = db.prepare('SELECT * FROM yt_images').all() as Record<string, unknown>[]
    const tags = readTags(db)

    target.transaction((tx) => {
      for (const p of playlists) {
        tx.insert(ytPlaylists)
          .values({
            id: p.id as string,
            title: p.title as string,
            channel: (p.channel as string | null) ?? null,
            createdAt: p.created_at as number,
            lastImportAt: (p.last_import_at as number | null) ?? null,
            lastImportCount: (p.last_import_count as number | null) ?? null,
            lastError: (p.last_error as string | null) ?? null,
          })
          .onConflictDoNothing()
          .run()
        out.playlists++
      }

      // In Logcadence's row order, so videos imported together keep their playlist order (the listing's tiebreak).
      for (const v of videos) {
        const row = {
          title: v.title as string,
          channel: (v.channel as string) ?? '',
          channelUrl: (v.channel_url as string | null) ?? null,
          channelAvatar: (v.channel_avatar as string | null) ?? null,
          channelId: (v.channel_id as string | null) ?? null,
          duration: (v.duration as string | null) ?? null,
          views: (v.views as string | null) ?? null,
          published: (v.published as string | null) ?? null,
          publishedAt: (v.published_at as number | null) ?? null,
          addedAt: v.added_at as number,
          addedDate: v.added_date as string,
          importedAt: (v.imported_at as number) ?? 0,
          notes: (v.notes as string) ?? '',
          activeImageId: (v.active_image_id as string | null) ?? null,
          comments: (v.comments as string) ?? '',
          commentsActiveImageId: (v.comments_active_image_id as string | null) ?? null,
          thumb: (v.thumb as string | null) ?? null,
          thumbSmall: (v.thumb_small as string | null) ?? null,
          thumbSize: (v.thumb_size as 'maxres' | 'sd' | 'hq' | 'none' | null) ?? null,
          updatedAt: v.updated_at as number,
        }
        const id = v.id as string
        const existing = tx.select({ updatedAt: ytVideos.updatedAt }).from(ytVideos).where(eq(ytVideos.id, id)).get()
        if (!existing) {
          tx.insert(ytVideos).values({ id, ...row }).run()
          out.created++
        } else if (row.updatedAt > existing.updatedAt) {
          tx.update(ytVideos).set(row).where(eq(ytVideos.id, id)).run()
          out.updated++
        } else {
          out.unchanged++
          continue
        }
        changed.add(id)
        if (row.thumb) files.add(row.thumb)
        if (row.thumbSmall) files.add(row.thumbSmall)
        // The first Logcadence tag is the video's category; any others become its tags.
        const [category, ...rest] = tags.get(id) ?? []
        setVideoTags(id, 'category', category ? [category] : [])
        setVideoTags(id, 'tag', rest)
      }

      for (const img of images) {
        if (!changed.has(img.video_id as string)) continue
        tx.insert(ytImages)
          .values({
            id: img.id as string,
            videoId: img.video_id as string,
            section: ((img.section as string) ?? 'notes') as 'notes' | 'comments',
            file: img.file as string,
            mime: img.mime as string,
            position: img.position as number,
            createdAt: img.created_at as number,
          })
          .onConflictDoNothing()
          .run()
        files.add(img.file as string)
        out.images++
      }
    })

    // The importer's settings, unless this library has its own already.
    const settings = path.join(libraryDir, 'youtube.json')
    const mine = path.join(DATA_DIR, 'settings.json')
    if (existsSync(settings) && !existsSync(mine)) {
      copyFileSync(settings, mine)
      out.settings = true
    }

    for (const f of files) {
      const from = path.join(libraryDir, 'assets', f)
      const to = path.join(ASSETS_DIR, f)
      if (existsSync(to)) continue
      if (!existsSync(from)) {
        out.missingFiles++
        continue
      }
      copyFileSync(from, to)
      out.files++
    }

    // A thumbnail whose file didn't come along is downloaded again by the next import.
    for (const id of changed) {
      const v = target.select({ thumb: ytVideos.thumb, small: ytVideos.thumbSmall }).from(ytVideos).where(eq(ytVideos.id, id)).get()!
      const missing = (f: string | null) => !!f && !existsSync(path.join(ASSETS_DIR, f))
      if (missing(v.thumb) || missing(v.small)) target.update(ytVideos).set({ thumb: null, thumbSmall: null, thumbSize: null }).where(eq(ytVideos.id, id)).run()
    }
  } finally {
    src.done()
  }
  return out
}

/** C:\Users\<user>\Documents\Logcadence, for the one Windows user that has it. */
function defaultLibrary(): string | null {
  const users = '/mnt/c/Users'
  if (!existsSync(users)) return null
  for (const u of readdirSync(users)) {
    const dir = path.join(users, u, 'Documents', 'Logcadence')
    if (existsSync(path.join(dir, 'db', 'content.db'))) return dir
  }
  return null
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? defaultLibrary()
  if (!dir || !existsSync(path.join(dir, 'db', 'content.db'))) {
    console.error('usage: pnpm import:logcadence <path/to/Logcadence library folder (the one with db/ and assets/)>')
    process.exit(1)
  }
  console.log(`Importing the YouTube catalog from ${dir}`)
  const r = await importLogcadence(dir)
  console.log(`✓ ${r.created} new videos, ${r.updated} updated, ${r.unchanged} already here; ${r.playlists} playlists, ${r.images} images`)
  console.log(`  ${r.files} files copied${r.missingFiles ? `, ${r.missingFiles} missing in the library (the next import downloads missing thumbnails)` : ''}`)
  if (r.settings) console.log('  settings copied (background import, API key)')
}
