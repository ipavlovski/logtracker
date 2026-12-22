import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import path from 'node:path'
import { backupBeforeMigrating } from './backup.ts'
import { migrationsDir, ROOT } from './paths.ts'
import * as schema from './schema.ts'

// Opening (and migrating) tracker.db, without side effects on import, so tests can build one in a folder other
// than the running app's.

export { ROOT }

export function openTrackerDb(dbDir: string) {
  const sqlite = new Database(path.join(dbDir, 'tracker.db'))
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.pragma('busy_timeout = 5000')
  backupBeforeMigrating(sqlite, 'tracker', dbDir)
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: migrationsDir('tracker') })
  return db
}

export type TrackerDb = ReturnType<typeof openTrackerDb>
