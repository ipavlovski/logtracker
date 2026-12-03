import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Where the app's files are. No side effects on import, so scripts and tests can read these before anything opens.

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

// The data folder holds every database plus their files:
//   db/tracker.db              activity, travel, tasks, finance, comms, digital
//   db/content.db, events.db   logs (entries, tags, the edit log)
//   journals/                  logs: a markdown mirror, one file per day
//   assets/                    logs: pasted media
//   gps/, media/, google.json  tracker files
export const DATA_DIR = process.env.LOGTRACKER_DATA_DIR ? path.resolve(process.env.LOGTRACKER_DATA_DIR) : path.join(ROOT, 'data')
export const DB_DIR = path.join(DATA_DIR, 'db')

export type DbKind = 'tracker' | 'content' | 'events'

// The desktop build ships the migrations as resources, outside the source tree. Read when used, so the desktop app
// can set it after this module has loaded.
export const migrationsDir = (kind: DbKind) =>
  path.join(process.env.LOGTRACKER_MIGRATIONS_DIR ? path.resolve(process.env.LOGTRACKER_MIGRATIONS_DIR) : path.join(ROOT, 'server/db/migrations'), kind)
