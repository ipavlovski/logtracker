import Database from 'better-sqlite3'
import { existsSync, mkdirSync } from 'node:fs'
import { cp } from 'node:fs/promises'
import path from 'node:path'

// Bringing the data of the apps that were merged into this one into its data folder, once (electron/main.ts runs it
// on the first start of the merged app). Logtracker kept tracker.db in its userData; Logcadence kept a library
// folder (content.db, events.db, journals/, assets/). Sources are only read: nothing is moved or deleted.
// Pure Node (no Electron), so it can be tested.

export interface MergeSources {
  /** Logtracker's data folder: db/tracker.db, gps/, media/, google.json, gps-drive.json. */
  tracker?: string
  /** Logcadence's library: db/content.db, db/events.db, journals/, assets/. */
  logs?: string
}

export interface MergeStep {
  what: string
}

export interface MergeResult {
  copied: string[]
  /** Parts already in the target (kept as they are) or missing from the sources. */
  skipped: string[]
}

const TRACKER_DBS = ['tracker.db']
const TRACKER_FILES = ['gps', 'media', 'google.json', 'gps-drive.json']
const LOGS_DBS = ['content.db', 'events.db']
// The library's leftovers from features that moved to Logtracker or to the web apps (gps/, google.json, spotify.json,
// youtube.json) are not taken: Logtracker's own copies are the current ones.
const LOGS_FILES = ['journals', 'assets']

/** Copies the sources' parts into `target`, each part only when the target doesn't have it yet. */
export async function mergeInto(target: string, sources: MergeSources, onStep: (s: MergeStep) => void = () => {}): Promise<MergeResult> {
  const result: MergeResult = { copied: [], skipped: [] }
  mkdirSync(path.join(target, 'db'), { recursive: true })

  const parts: { from?: string; dbs: string[]; files: string[] }[] = [
    { from: sources.tracker, dbs: TRACKER_DBS, files: TRACKER_FILES },
    { from: sources.logs, dbs: LOGS_DBS, files: LOGS_FILES },
  ]
  for (const { from, dbs, files } of parts) {
    for (const name of dbs) {
      const src = from && path.join(from, 'db', name)
      const dest = path.join(target, 'db', name)
      if (!src || !existsSync(src) || existsSync(dest)) {
        result.skipped.push(`db/${name}`)
        continue
      }
      onStep({ what: `db/${name}` })
      await backupDb(src, dest)
      result.copied.push(`db/${name}`)
    }
    for (const name of files) {
      const src = from && path.join(from, name)
      const dest = path.join(target, name)
      if (!src || !existsSync(src) || existsSync(dest)) {
        result.skipped.push(name)
        continue
      }
      onStep({ what: name })
      await cp(src, dest, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true })
      result.copied.push(name)
    }
  }
  return result
}

/** A consistent copy of a database, even while the app it belongs to has it open (SQLite's online backup). */
async function backupDb(src: string, dest: string) {
  const db = new Database(src, { readonly: true, fileMustExist: true })
  try {
    await db.backup(dest)
  } finally {
    db.close()
  }
}
