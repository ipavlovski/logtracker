import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { backupBeforeMigrating } from '../backup.ts'
import { migrationsDir, ROOT } from '../paths.ts'
import { ensureSearchIndex } from './searchIndex.ts'
import * as contentSchema from './content-schema.ts'
import * as eventsSchema from './events-schema.ts'

// Opening (and migrating) the two databases, without side effects on import, so a data folder other than the
// running one can be opened too (the data importer builds a fresh one next to it).

export { ROOT }

function openSqlite(file: string) {
  const sqlite = new Database(file)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.pragma('busy_timeout = 5000')
  return sqlite
}

export function openContentDb(dbDir: string) {
  const sqlite = openSqlite(path.join(dbDir, 'content.db'))
  backupBeforeMigrating(sqlite, 'content', dbDir)
  const db = drizzle(sqlite, { schema: contentSchema })
  migrate(db, { migrationsFolder: migrationsDir('content') })
  ensureSearchIndex(sqlite)
  return db
}

export function openEventsDb(dbDir: string) {
  const sqlite = openSqlite(path.join(dbDir, 'events.db'))
  backupBeforeMigrating(sqlite, 'events', dbDir)
  const db = drizzle(sqlite, { schema: eventsSchema })
  migrate(db, { migrationsFolder: migrationsDir('events') })
  return db
}

export type ContentDb = ReturnType<typeof openContentDb>
export type EventsDb = ReturnType<typeof openEventsDb>

/** Tag of the newest migration of a database ("content" | "events"): the schema version this build writes. */
export function schemaTag(kind: 'content' | 'events'): string {
  const journal = JSON.parse(readFileSync(path.join(migrationsDir(kind), 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string }[] }
  return journal.entries.at(-1)?.tag ?? ''
}
