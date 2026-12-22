import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import path from 'node:path'
import { backupBeforeMigrating } from './backup.ts'
import { openContentDb } from './logs/open.ts'
import { hasProjects, moveProjectsToTags } from './projectsToTags.ts'
import { migrationsDir, ROOT } from './paths.ts'
import * as schema from './schema.ts'

// Opening (and migrating) tracker.db, without side effects on import, so tests can build one in a folder other
// than the running app's.

export { ROOT }

/**
 * Runs migrations with foreign keys off. A migration that rebuilds a table drops the old one, and with foreign keys
 * on SQLite first deletes its rows, which cascades to the rows of other tables that point at it. (The migrator runs
 * in a transaction, where the PRAGMA lines drizzle writes into such a migration do nothing.)
 */
export function migrateWithoutForeignKeys(sqlite: Database.Database, run: () => void) {
  sqlite.pragma('foreign_keys = OFF')
  try {
    run()
  } finally {
    sqlite.pragma('foreign_keys = ON')
  }
}

export function openTrackerDb(dbDir: string) {
  const sqlite = new Database(path.join(dbDir, 'tracker.db'))
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.pragma('busy_timeout = 5000')
  backupBeforeMigrating(sqlite, 'tracker', dbDir)
  // Projects became tags: what they said goes to content.db before 0007 drops them (projectsToTags.ts).
  if (hasProjects(sqlite)) {
    const content = openContentDb(dbDir).$client
    try {
      const moved = moveProjectsToTags(sqlite, content)
      if (moved.tags) console.log(`tracker: ${moved.tags} project(s) became tags, ${moved.links} link(s)`)
    } finally {
      content.close()
    }
  }
  const db = drizzle(sqlite, { schema })
  migrateWithoutForeignKeys(sqlite, () => migrate(db, { migrationsFolder: migrationsDir('tracker') }))
  return db
}

export type TrackerDb = ReturnType<typeof openTrackerDb>
